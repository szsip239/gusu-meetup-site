import { demoPhone } from './demo-phone.mjs';
import {webHeaders} from './http.mjs';
import { watchGuestEvents } from './guest-events.mjs';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { appearanceFor, makeRecoveryCode } from '../store.mjs';
import { credential } from './accounts.mjs';
import { app, offline } from './app.mjs';
import { dressFinish } from './bot-finish.mjs';
import { Unavailable } from './db.mjs';
import { apiRoot, broadcast, handleHttp, socketDevice, socketPath } from './http.mjs';
import { versions } from './inputs.mjs';
import { createQueue } from './queue.mjs';
import { additions, schema } from './schema.mjs';
import { backupAddress, sourceKey } from './source.mjs';
import { serveStatic } from './static.mjs';
import { visibleUpload } from './publication.mjs';

// 从 SQL 语句中提取命名的 :param 键并过滤绑定对象（适配 Node 24 node:sqlite 严格绑定）
function pickNamed(sql, params) {
  const picked = {};
  for (const match of sql.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g)) {
    const key = match[1];
    if (Object.hasOwn(params, key)) picked[key] = params[key] ?? null;
  }
  return picked;
}

// 创建基于本机 SQLite 的单机数据库适配器（仅用于隔离预览与单测，复用正式 SQL 语义）
export function createLocalDb(filePath, { outageFile } = {}) {
  const sqlite = new DatabaseSync(filePath);
  sqlite.exec('PRAGMA busy_timeout = 1000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;');
  const ensureOnline = () => {
    if (outageFile && existsSync(outageFile)) {
      throw new Unavailable('模拟数据库暂不可用。');
    }
  };
  const runOne = entry => {
    const [sql, ...rest] = entry;
    const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql);
    const stmt = sqlite.prepare(sql);
    const hasNamed = rest.length === 1 && rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]);
    if (isSelect) {
      const rows = hasNamed ? stmt.all(pickNamed(sql, rest[0])) : stmt.all(...rest);
      return { rows };
    }
    const info = hasNamed ? stmt.run(pickNamed(sql, rest[0])) : stmt.run(...rest);
    return { rows_affected: Number(info.changes ?? 0) };
  };
  return {
    sqlite,
    async read(sql, ...params) {
      ensureOnline();
      return runOne([sql, ...params]).rows;
    },
    async write(statements, id = randomUUID()) {
      ensureOnline();
      const all = [
        ...statements,
        ['INSERT INTO site_writes VALUES (?) ON CONFLICT DO NOTHING', id],
      ];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        const results = all.map(runOne);
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    async confirm() {
      ensureOnline();
    },
    close() {
      sqlite.close();
    },
  };
}

// 初始化预览数据库并写入虚拟测试来宾数据（全部为虚构号码与资料）
export async function seedPreviewDb(db) {
  const seatsPath = fileURLToPath(new URL('../data/seats.json', import.meta.url));
  const { seats } = JSON.parse(await readFile(seatsPath, 'utf8'));
  await db.write(schema.map(text => [text]));
  await db.write([[`INSERT INTO site_seats
    SELECT value ->> '$.id', key, value FROM json_each(?) WHERE true
    ON CONFLICT(id) DO UPDATE SET ordinal = excluded.ordinal, seat = excluded.seat`,
    JSON.stringify(seats)]]);

  const nowIso = new Date().toISOString();
  const virtualGuests = [
    {
      phone: demoPhone(1),
      profile: { nickname: '示例1', doing: '写代码', offer: '前后端架构与开源工具', want: '认识做 Bot 硬件和交互的朋友', website: 'https://example.com/demo' },
      direction: '写代码', pub: true, rec: true, style: 'hat',
    },
    {
      phone: demoPhone(2),
      profile: { nickname: '示例2', doing: '做产品', offer: '社区运营与活动策划', want: '寻找能一起落地 AI 硬件产品的伙伴', website: '' },
      direction: '做产品', pub: true, rec: true, style: 'flower',
    },
    {
      phone: demoPhone(3),
      profile: { nickname: '示例3', doing: '做设计', offer: '视觉系统与三维小景建模', want: '聊聊古风与科技融合的设计方法', website: '' },
      direction: '做设计', pub: true, rec: true, style: 'flower',
    },
    {
      phone: demoPhone(4),
      profile: { nickname: '示例4', doing: '做内容', offer: '科技短片剪辑与播客制作', want: '想记录苏州站独立开发者的故事', website: '' },
      direction: '做内容', pub: true, rec: false, style: 'hat',
    },
    {
      phone: demoPhone(5),
      profile: { nickname: '示例5', doing: '社区共创与孵化', offer: '早期项目资源对接', want: '认识苏州本地做 OPC 的创作者', website: '' },
      direction: '其他', pub: true, rec: false, style: 'hat',
    },
    {
      phone: demoPhone(6),
      profile: { nickname: '示例6', doing: '写代码', offer: 'Agent 记忆与语音交互实践', want: '一起交流离线部署与低延迟方案', website: '' },
      direction: '写代码', pub: true, rec: true, style: 'flower',
    },
    // 以下为未绑定、未公开的虚拟测试账号，用于多端完整流程验收
    {
      phone: demoPhone(11),
      profile: { nickname: '示例7', doing: '做产品', offer: '', want: '', website: '' },
      direction: '做产品', pub: false, rec: false, style: null,
    },
    {
      phone: demoPhone(12),
      profile: { nickname: '示例8', doing: '写代码', offer: '', want: '', website: '' },
      direction: '写代码', pub: false, rec: false, style: null,
    },
    {
      phone: demoPhone(13),
      profile: { nickname: '示例9', doing: '做内容', offer: '', want: '', website: '' },
      direction: '做内容', pub: false, rec: false, style: null,
    },
  ];

  const statements = [];
  for (let i = 0; i < virtualGuests.length; i++) {
    const item = virtualGuests[i];
    const id = 'bot-' + randomUUID();
    const appearance = item.style ? JSON.stringify(dressFinish(JSON.parse(appearanceFor(item.style)), id)) : null;
    const seatId = item.style && seats[i] ? seats[i].id : null;
    statements.push([
      `INSERT INTO site_guests(id,phone,profile,recovery,ticket,seat,appearance) VALUES (?,?,?,?,?,?,?)`,
      id, item.phone, JSON.stringify(item.profile), makeRecoveryCode(), credential(), seatId, appearance,
    ]);
    statements.push([
      `INSERT INTO site_guest_directions(guest,direction) VALUES (?,?)`,
      id, item.direction,
    ]);
    if (item.pub) {
      statements.push([
        `INSERT INTO site_consents(guest,kind,version,agreed_at) VALUES (?,?,?,?)`,
        id, 'public', versions.public, nowIso,
      ]);
    }
  }
  await db.write(statements);
}

// 启动隔离私网预览服务（供本机调试、单测与独立验收）
export async function startPreview(options = {}) {
  const env = options.env ?? process.env;
  const host = options.host ?? env.GUSU_SITE_BIND ?? '127.0.0.1';
  const port = Number(options.port ?? env.GUSU_SITE_PORT ?? 18861);
  const workDir = options.dataDir ?? env.GUSU_SITE_PREVIEW_DIR ?? await mkdtemp(join(tmpdir(), 'gusu-site-preview-'));
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  const dbPath = join(workDir, 'site.sqlite');
  const spoolPath = join(workDir, 'spool.sqlite');
  const outageFile = options.outageFile ?? env.GUSU_SITE_OUTAGE_FILE ?? '';
  const rateSecret = env.GUSU_SITE_RATE_SECRET ?? randomUUID();
  const keySource = sourceKey(rateSecret);

  const isFresh = !existsSync(dbPath);
  const db = createLocalDb(dbPath, { outageFile });
  if (isFresh && options.seed !== false) {
    await seedPreviewDb(db);
  }
  if (!isFresh) await db.write(additions.map(sql=>[sql]));
  const service = app(db, '', env, true);
  // 若配置了 Bot 外观图缓存目录，启动时把已认领的虚拟来宾批量入队，便于预览开箱即有真实外观图
  if (service.portraitQueue) {
    try {
      const claimed = await db.read('SELECT id, appearance FROM site_guests WHERE appearance IS NOT NULL');
      for (const row of claimed) {
        await service.portraitQueue.request({ botId: row.id, appearance: JSON.parse(row.appearance) });
      }
    } catch (error) {
      console.error('服务请求未完成');
    }
  }

  await mkdir(dirname(spoolPath), { recursive: true, mode: 0o700 });
  const spool = new DatabaseSync(spoolPath);
  spool.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
  const internal = { status: 500, body: { code: 'INTERNAL_ERROR', error: '活动服务暂不可用。' } };
  const apply = async checkIn => {
    try { return await service.checkIn(checkIn); }
    catch (error) {
      if (error instanceof Unavailable) return offline();
      console.error('服务请求未完成');
      return internal;
    }
  };
  const queue = createQueue({
    all: (statement, ...args) => spool.prepare(statement).all(...args),
    run: (statement, ...args) => spool.prepare(statement).run(...args),
  }, apply);

  let drain;
  const timer = setInterval(() => {
    drain ??= queue.drain().catch(error => console.error('服务请求未完成')).finally(() => { drain = null; });
  }, 800);

  const server = createServer(async (incoming, outgoing) => {
    try {
      for(const [k,v] of Object.entries(webHeaders(env)))outgoing.setHeader(k,v);
    const url = new URL(incoming.url, `http://${incoming.headers.host}`);
      if (!url.pathname.startsWith(apiRoot + '/')) {
        await serveStatic(url.pathname, incoming.method, outgoing, { portraitCacheDir: env.PORTRAIT_CACHE, mediaDir: await visibleUpload(db,env,url.pathname), range: incoming.headers.range });
        return;
      }
      const body = ['GET', 'HEAD'].includes(incoming.method) ? undefined : Readable.toWeb(incoming);
      const request = new Request(url, { method: incoming.method, headers: incoming.headers, body, duplex: 'half' });
      const response = await handleHttp(request, {
        handle: service.handle, queue, onChange,
        getSource: () => keySource(backupAddress(incoming.socket.remoteAddress, null, null)),
      });
      for (const [name, value] of response.headers) {
        if (name !== 'set-cookie') outgoing.setHeader(name, value);
      }
      outgoing.setHeader('set-cookie', response.headers.getSetCookie());
      outgoing.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error('服务请求未完成');
      outgoing.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        .end(JSON.stringify(internal.body));
    }
  });

  const phones = new WebSocketServer({ noServer: true, maxPayload: 256 });
  const onChange = (event, device) => broadcast(phones.clients, event, device);
  const stopEvents = await watchGuestEvents(db, onChange);
  const watcher = await service.portraitQueue?.watchReady(onChange);
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname !== socketPath || request.headers.origin !== url.origin ||
        phones.clients.size >= 1500) {
      socket.destroy();
      return;
    }
    phones.handleUpgrade(request, socket, head, async phone => {
      phone.device = await socketDevice(request.headers.cookie);
      phone.send('ready');
      phone.on('error', () => {});
      phone.on('message', message => { if (message.toString() === 'ping') phone.send('pong'); });
    });
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, host, resolvePromise);
  });
  const addr = server.address();
  const baseUrl = `http://${addr.address}:${addr.port}`;

  async function stop() {
    stopEvents();
    watcher?.close();
    clearInterval(timer);
    for (const phone of phones.clients) phone.terminate();
    await new Promise(done => server.close(done));
    await drain;
    spool.close();
    db.close();
  }

  return { server, baseUrl, workDir, db, stop };
}

// 命令行直接运行时启动常驻私网预览
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const instance = await startPreview();
  console.log(`官网隔离预览已启动：${instance.baseUrl}`);
  console.log(`临时数据目录：${instance.workDir}`);
  console.log('虚拟测试账号（未绑定）：尾号 0011（示例7）、0012（示例8）、0013（示例9）');
  console.log('虚拟已公开来宾：尾号 0001–0006');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      console.log('正在停止官网隔离预览...');
      await instance.stop();
      process.exit(0);
    });
  }
}
