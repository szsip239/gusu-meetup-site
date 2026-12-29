import { webHeaders } from './http.mjs';
import { issueCode, newCode, digest, requireKey, quota } from './sms.mjs';
import { guestEvent } from './guest-events.mjs';
import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { buffer, text } from 'node:stream/consumers';
import { CsvError } from 'csv-parse/sync';
import { makeRecoveryCode } from '../store.mjs';
import { credential } from './accounts.mjs';
import { connect } from './db.mjs';
import { InputError, invalid, reject } from './inputs.mjs';
import { ingest,ensureMediaIndex,mediaState,reviewMedia,saveWithVisibility } from './ingest.mjs';
import { publisher, upload, limit } from './media.mjs';
import { serveStatic } from './static.mjs';
import { matchTypes } from './social.mjs';
import { audit, edit, readContent, saveContent } from './publication.mjs';
import { columnOptions, decodeCsv, insertGuests, previewGuests } from './import-rows.mjs';

const samePassword = (supplied, password, env) =>
  timingSafeEqual(Buffer.from(digest(String(supplied), env)), Buffer.from(digest(password, env)));
const routes = {
  '/': ['index.html', 'text/html'],
  '/ui.mjs': ['ui.mjs', 'text/javascript'],
  '/ui.css': ['ui.css', 'text/css'],
};
const guestList = `SELECT g.id, substr(g.phone,-4) AS tail, coalesce(g.profile ->> 'nickname',r.fields ->> 'nickname','') AS name,
  g.device IS NOT NULL AS bound, c.checked_at AS checked, p.guest IS NOT NULL AS visible
  FROM site_guests g LEFT JOIN site_registration r ON r.guest=g.id LEFT JOIN site_checkins c ON c.guest=g.id LEFT JOIN site_public p ON p.guest=g.id
  ORDER BY checked DESC, name`;

async function manage(db, session, path, body, env, password) {
  const { actor } = session;
  if (path === '/state')
    return {
      ...(await readContent(db, env)),
      ...(await mediaState(db)),
      actor,
      site: env.SITE_PUBLIC_URL,
      preview: Boolean(env.GUSU_SITE_PREVIEW_DIR),
    };
  if (path === '/limits') {
    const { start, cap } = quota(env);
    const [stats] = await db.read('SELECT count(*) AS sent FROM site_sms WHERE at>=? AND sent=1', start);
    const paused = await db.read(
      'SELECT substr(phone,-4) AS tail, until_ms FROM site_detail_limits JOIN site_guests ON id=guest WHERE views>60 AND until_ms>?',
      Date.now(),
    );
    return { cap, sent: stats.sent, paused };
  }
  if (path === '/phone' || path === '/export') {
    const reveal = path === '/phone';
    if (!reveal && !samePassword(body.password, password, env)) invalid('口令不正确。');
    const [result] = await db.write(
      [
        reveal
          ? ['SELECT phone FROM site_guests WHERE id=? AND id NOT IN (SELECT guest FROM site_owner)', body.id]
          : [guestList.replace('ORDER BY', 'WHERE checked_at IS NOT NULL ORDER BY')],
        [
          'INSERT INTO site_audit(actor,action,at) VALUES (?,?,?)',
          actor,
          reveal ? '查看来宾手机号' : '导出签到名单',
          new Date().toISOString(),
        ],
      ],
      undefined,
      true,
    );
    return reveal
      ? { phone: result.rows?.[0]?.phone || '仅显示尾号' }
      : (result.rows || []).map(({ tail, name, checked }) => ({ tail, name, checked }));
  }
  if (path === '/matches') {
    const { viewer, people } = body;
    if (
      !Array.isArray(people) ||
      people.some(
        (p) => (p.type && !matchTypes.includes(p.type)) || typeof p.id !== 'string' || p.id === viewer || !Number.isFinite(p.score) || !p.reason || !p.version,
      )
    )
      invalid('请核对匹配结果。');
    await db.write([
      ['DELETE FROM site_matches WHERE viewer=?', viewer],
      [
        `INSERT INTO site_matches SELECT ?,value->>'id',value->>'reason',value->>'score',value->>'version'
        FROM json_each(?) WHERE ? IN (SELECT guest FROM site_public) AND value->>'id' IN (SELECT guest FROM site_public)`,
        viewer,
        JSON.stringify(people.map(p=>({...p, reason:'card:'+JSON.stringify([p.type||'',p.reason])}))),
        viewer,
      ],
      audit(actor, '更新匹配结果'),
    ]);
    return {};
  }
  if (path === '/code') {
    const code = newCode();
    const [result] = await db.write([issueCode(body.id, code, Date.now(), env), audit(actor, '生成一次性验证码')]);
    if (!result.rows_affected) invalid('来宾不存在。');
    return { code };
  }
  if (path === '/guests') return db.read(guestList);
  if (path === '/history') return db.read('SELECT actor,action,at FROM site_audit ORDER BY id DESC');
  if (path === '/edit') {
    const { data,revision } = await readContent(db, env);
    if (revision!==body.revision) reject(409,'STALE','内容已更新，请刷新后再操作。');
    if (body.section==='media' && body.value.cover) {
      const {path,thumb,id}=body.value.cover;
      if (id!==body.value.note?.id || !/^uploads\/[a-f0-9-]+\.webp$/.test(path) ||
          thumb!==path.replace('.webp','-thumb.webp')) invalid('请重新上传封面。');
    }
    const previous=structuredClone(data);
    const action = edit(data, body);
    const extra=body.section==='media'?await reviewMedia(db,env,previous,body.value):[];
    const saved=await saveWithVisibility(env,previous,data,()=>saveContent(db, actor, body.revision, data, action,extra));
    return {...saved,...await mediaState(db)};
  }
  if (path === '/preview' || path === '/add') {
    session.pending = null;
    const { guests, errors, skipped, warnings, supplements } = await previewGuests(db, body.csv ?? session.csv, body.columns);
    session.csv = null;
    if (path === '/preview') {
      if (guests.size || supplements.size) session.pending = {guests,supplements};
      return { count: guests.size, skipped, errors, warnings, supplements:supplements.size };
    }
    if (skipped || supplements.size) invalid('该手机号已在库里。');
    if (errors.length || guests.size !== 1) invalid(errors[0] || '请填写一位来宾。');
    await db.write([...insertGuests(guests, false), audit(actor, '新增来宾')]);
    return {};
  }
  if (path === '/confirm') {
    if (!session.pending) invalid('请先预览有效的报名表。');
    const [result] = await db.write([...insertGuests(session.pending.guests,true,session.pending.supplements), audit(actor, '导入报名表')]);
    const supplements=session.pending.supplements.size;
    session.pending = null;
    return { count: result.rows_affected, supplements };
  }
  const now = new Date().toISOString();
  const operations = {
    '/unbind': [
      '解除绑定',
      () => [
        'UPDATE site_guests SET device=NULL,session=NULL,ticket=?,recovery=? WHERE id=? AND device IS NOT NULL',
        credential(),
        makeRecoveryCode(),
        body.id,
      ],
    ],
    '/checkin': [
      '代为签到',
      () => ['INSERT OR IGNORE INTO site_checkins SELECT id,? FROM site_guests WHERE id=?', now, body.id],
    ],
    '/withdraw': [
      '撤回公开名帖',
      () => [
        "UPDATE site_consents SET revoked_at=? WHERE guest=? AND kind='public' AND revoked_at IS NULL",
        now,
        body.id,
      ],
    ],
  };
  if (!operations[path]) reject(404, 'NOT_FOUND', '操作不存在。');
  const [action, statement] = operations[path];
  const statements = [statement(), audit(actor, action)];
  if (path === '/withdraw' || path === '/unbind') {
    statements.push(guestEvent(path === '/withdraw' ? 'remove' : 'unbind', body.id));
  }
  if (path === '/unbind') statements.push(['DELETE FROM site_otp WHERE guest=?', body.id]);
  const [result] = await db.write(statements);
  if (!result.rows_affected) invalid('来宾状态已改变，请刷新。');
  return {};
}

export async function startConsole(db, env = process.env) {
  const host = env.GUSU_SITE_BIND;
  if (!/^(127\.0\.0\.1|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)$/.test(host))
    throw Error('请绑定本机或 Tailscale 私网地址。');
  const file = env.SITE_ADMIN_PASSWORD_FILE;
  if (((await stat(file)).mode & 0o777) !== 0o600) throw Error('口令文件权限须为 600。');
  const password = (await readFile(file, 'utf8')).trim();
  if (!password) throw Error('请设置后台口令。');
  await ensureMediaIndex(db);
  const publish = await publisher(env);
  const sessions = new Map();
  const failures = new Map();
  const server = createServer(async (req, res) => {
    for (const [k, v] of Object.entries(webHeaders(env))) res.setHeader(k, v);
    const path = req.url;
    const cookieName = 'gusu_media_' + server.address().port;
    const setMediaCookie = (value) => res.setHeader('Set-Cookie',
      cookieName + '=' + value + '; Path=/media/; HttpOnly; SameSite=Strict; Max-Age=' + (value ? 28800 : 0));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const send = (value) => res.end(JSON.stringify(value));
    try {
      if (req.method === 'GET' && Object.hasOwn(routes, path)) {
        const [name, type] = routes[path];
        res.setHeader('Content-Type', type + '; charset=utf-8');
        return res.end(await readFile(new URL('./console/' + name, import.meta.url)));
      }
      if (['GET','HEAD'].includes(req.method) && path.startsWith('/media/')) {
        const raw = req.headers.cookie?.split(/; */).find(c=>c.startsWith(cookieName+'='))?.slice(cookieName.length+1);
        const session = raw && sessions.get('media:' + digest(raw, env));
        if (!session || session.until < Date.now()) reject(401,'LOGIN','请重新登录。');
        const original = /^\/media\/originals\/(a-[a-f0-9-]+)$/.exec(path);
        if (original) {
          const [row]=await db.read('SELECT info FROM site_media_index WHERE id=? AND removed=0',original[1]);
          const name=row?.info && JSON.parse(row.info).original;
          if (!name) reject(404,'NOT_FOUND','原文件不存在。');
          const file=join(env.SITE_MEDIA_DIR,'originals',name);
          res.setHeader('Content-Type','application/octet-stream');
          res.setHeader('Content-Disposition','attachment; filename="'+name+'"');
          res.setHeader('Content-Length',(await stat(file)).size);
          res.setHeader('Cross-Origin-Resource-Policy','same-origin');
          if (req.method==='HEAD') return res.end();
          const stream=createReadStream(file);
          res.once('close',()=>stream.destroy());
          return stream.on('error',()=>res.destroy()).pipe(res);
        }
        const key = path.slice('/media'.length);
        if (!/^\/(?:uploads\/[a-f0-9-]+(?:-thumb)?|assets\/[a-zA-Z0-9_/-]+)\.(?:webp|jpg|jpeg|png|mp4)$/.test(key))
          reject(404,'NOT_FOUND','素材不存在。');
        res.setHeader('Cross-Origin-Resource-Policy','same-origin');
        return await serveStatic(key,req.method,res,{mediaDir:env.SITE_MEDIA_DIR,range:req.headers.range,privateMedia:true});
      }
      if (req.method !== 'POST' || req.headers.origin !== 'http://' + host + ':' + server.address().port)
        reject(403, 'ORIGIN', '请从后台操作。');
      if (path === '/login') {
        const ip = req.socket.remoteAddress;
        const attempts = (failures.get(ip) || []).filter((t) => Date.now() - t < 60000);
        if (attempts.length >= 5) reject(429, 'LIMIT', '尝试过多，请一分钟后再试。');
        const { actor, password: supplied } = JSON.parse(await text(req));
        if (!samePassword(supplied, password, env)) {
          failures.set(ip, [...attempts, Date.now()]);
          reject(401, 'LOGIN', '口令不正确。');
        }
        if (!/^[\p{L}_-]{1,20}$/u.test(actor)) invalid('请填写操作人称呼，仅限文字。');
        const token = credential();
        const media = digest('media:' + token, env);
        const entry = { actor, until: Date.now() + 8 * 3600000, mediaKey:'media:' + digest(media,env) };
        sessions.set(digest(token,env),entry);
        sessions.set(entry.mediaKey,entry);
        setMediaCookie(media);
        return send({ token });
      }
      const token = digest(req.headers.authorization?.slice(7) || '', env);
      const session = sessions.get(token);
      if (!session || session.until < Date.now()) {
        sessions.delete(token);
        reject(401, 'LOGIN', '请重新登录。');
      }
      if (path === '/logout') {
        sessions.delete(token);
        sessions.delete(session.mediaKey);
        setMediaCookie('');
        return send({});
      }
      if (path === '/state') setMediaCookie(digest('media:' + req.headers.authorization.slice(7),env));
      if (path === '/columns') {
        session.pending = session.csv = null;
        session.csv = decodeCsv(await buffer(req));
        return send(columnOptions(session.csv));
      }
      if (path === '/upload' || path === '/picture') {
        if (Number(req.headers['content-length']) > limit) reject(413, 'SIZE', '单个文件不能超过 600 MB。');
        // 长片转码期间定期发 JSON 前导空白，让手机连接保持活跃。
        const pulse = setInterval(() => res.write(' '), 15000);
        res.once('close', () => clearInterval(pulse));
        if (path === '/picture') return send(await upload(req, publish, true));
        const result = await ingest(db,env,req,publish,{
          actor:session.actor,title:decodeURIComponent(req.headers['x-title']||''),
          note:decodeURIComponent(req.headers['x-note']||'')
        });
        return send(result.duplicate ? result : {...result,...await mediaState(db)});
      }
      send(await manage(db, session, path, JSON.parse(await text(req)), env, password));
    } catch (error) {
      if (error instanceof CsvError) error = new InputError(400, 'CSV', `第 ${error.lines} 行 CSV 格式错误。`);
      if (!(error instanceof InputError)) console.error('服务请求未完成');
      res.statusCode = error.status || 500;
      send({ error: error instanceof InputError ? error.message : '操作失败，请检查服务。' });
    }
  });
  server.requestTimeout = 0;
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(Number(env.SITE_ADMIN_PORT), host, resolve),
  );
  return server;
}

if (import.meta.main) {
  requireKey(process.env);
  const db = process.env.GUSU_SITE_PREVIEW_DIR
    ? (await import('./preview.mjs')).createLocalDb(join(process.env.GUSU_SITE_PREVIEW_DIR, 'site.sqlite'))
    : connect();
  await startConsole(db);
}
