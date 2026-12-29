import { guestEvent } from './guest-events.mjs';
import { randomInt, randomUUID } from 'node:crypto';
import { appearanceFor } from '../store.mjs';
import { accountState, auth, response, publicAppearance } from './accounts.mjs';
import { dressFinish } from './bot-finish.mjs';
import { invalid, reject, pickProfile } from './inputs.mjs';
import { inferDirection, normalizeDirection } from './meta.mjs';

const publicIds = 'SELECT guest FROM site_public';

const active = guest => `${guest} IN (${publicIds})`;
const owner = call => [call.device, call.session];
const notPublic = () => reject(403, 'PUBLIC_REQUIRED', '请先公开自己的资料。');
const notFound = () => reject(404, 'NOT_FOUND', '没有找到这项内容。');
const photo = row => ({ photoId: row.id, people: JSON.parse(row.snapshot), createdAt: row.created_at });
const card = (row,detail=false) => {
  const full=pickProfile(JSON.parse(row.profile));
  const profile=detail?full:{nickname:full.nickname||'来宾',doing:[...(full.doing||full.soul||'')].slice(0,72).join('')};
  return {
    id: row.id,
    profile,

    bot: row.appearance && { botId: row.id, appearance: publicAppearance(row.appearance) },
  };
};

export const matchTypes = ['搭把手','同路人','相似的取舍','同好','意外相遇','破冰'];
function matchText(raw) {
  if (raw.startsWith('card:')) {
    const [type,reason] = JSON.parse(raw.slice(5));
    return {type,reason};
  }
  return {reason:raw};
}

export function createSocial(db, accounts) {
  const publicActor = `SELECT id FROM site_guests WHERE device = ? AND session = ? AND ${active('id')}`;

  async function guests(call, row) {
    if (!row.public) notPublic();
    const { path, changed } = call;
    const individual = path.startsWith('/guests/');
    const target = individual && path.slice('/guests/'.length);
    if(individual){
      const now=Date.now();
      const [,count]=await db.write([[`INSERT INTO site_detail_limits VALUES (?,?,1) ON CONFLICT(guest)
        DO UPDATE SET views=CASE WHEN until_ms<=? THEN 1 ELSE views+1 END,
        until_ms=CASE WHEN until_ms<=? THEN excluded.until_ms ELSE until_ms END`,
        row.id,now+600000,now,now],['SELECT views FROM site_detail_limits WHERE guest=?',row.id]],undefined,true);
      if(count.rows[0].views>60)reject(429,'DETAIL_LIMIT','查看过于频繁，请稍后再试。');
    }
    const recommended = path === '/recommendations';
    if (recommended) {
      const rows = await db.read(`SELECT g.id,g.profile,g.appearance,d.direction,m.reason
        FROM site_matches m JOIN site_guests g ON g.id=m.guest
        LEFT JOIN site_guest_directions d ON d.guest=g.id
        WHERE m.viewer IN (${publicActor}) AND ${active('g.id')} ORDER BY m.score DESC LIMIT 3`,...owner(call));
      return response({people:rows.map(r=>{
        const person=card(r);
        if (person.bot) delete person.bot.appearance.version;
        return {...person,...matchText(r.reason)};
      })});
    }
    const filter=individual ? 'AND g.id = ?' : changed ? 'AND substr(g.id,-24) IN (SELECT value FROM json_each(?))' : '';
    const entries = await db.read(`SELECT g.id, g.profile, g.appearance, d.direction FROM site_guests g
      JOIN (${publicActor}) viewer ON g.id <> viewer.id
      LEFT JOIN site_guest_directions d ON d.guest = g.id
      WHERE ${active('g.id')} ${filter} ORDER BY g.id LIMIT 21 OFFSET ?`,
      ...owner(call), ...(individual ? [target] : changed ? [JSON.stringify(changed.split(','))] : []),call.offset||0);
    if (individual) return entries.length ? response({ person: card(entries[0],true) }) : notFound();
    return response({people:entries.slice(0,20).map(r=>card(r)),more:entries.length>20});
  }

  async function connections(call, row, kind, id) {
    const { method, body } = call;
    if (!row.public) notPublic();
    const context = `FROM site_connections rel JOIN (${publicActor}) viewer ON viewer.id IN (sender, recipient)
      JOIN site_guests g ON g.id = CASE WHEN sender = viewer.id THEN recipient ELSE sender END
      LEFT JOIN site_guest_directions d ON d.guest = g.id
      WHERE rel.kind = ? AND ${active('g.id')}`;
    if (method === 'GET') {
      const list = await db.read(`SELECT rel.id, rel.sender, rel.state, rel.snapshot, rel.created_at,
        g.id AS peer, g.profile, g.appearance, d.direction ${context}
        ${id ? 'AND rel.id = ?' : ''}
        AND rel.state IN ('pending','accepted') ORDER BY rel.created_at DESC`,
        ...owner(call), kind, ...(id ? [id] : []));
      if (id) {
        if (kind !== 'photo' || list[0]?.state !== 'accepted') notFound();
        return response(photo(list[0]));
      }
      return response({ items: list.map(item => ({
        id: item.id, direction: row.id === item.sender ? 'sent' : 'received', status: item.state,
        person: card({ ...item, id: item.peer }),
        ...(kind==='card' && item.state==='accepted' && {wechat:JSON.parse(item.profile).wechat || ''}),
        ...(kind === 'photo' && item.state === 'accepted' && { photoId: item.id }),
      })) });
    }
    async function writeConnection(statement, connectionId, status) {
      const statements = [statement];
      if (kind === 'card' && status === 'stopped') statements.push(guestEvent('stop', connectionId));
      statements.push([`SELECT device FROM site_guests WHERE id = (
        SELECT CASE WHEN sender = ? THEN recipient ELSE sender END FROM site_connections WHERE id = ?
      )`, row.id, connectionId]);
      const results = await db.write(statements, randomUUID(), true);
      const result = results[0];
      const peer = results[statements.length-1];
      if (!result.rows_affected) reject(409, 'CONNECTION_CHANGED', '对方资料或邀请已更新。');
      return {
        ...response(status ? { id: connectionId, status } : { id: connectionId }, status ? 200 : 201),
        peerDevice: peer.rows[0].device,
      };
    }
    if (!id) {
      if (typeof body.to !== 'string') invalid('请选择来宾。');
      const created = randomUUID();
      return writeConnection([`INSERT INTO site_connections
        SELECT ?, ?, viewer.id, peer.id, 'pending', NULL, ?
        FROM (${publicActor}) viewer CROSS JOIN site_guests peer
        WHERE peer.id = ? AND peer.id <> viewer.id AND ${active('peer.id')}
        ${kind === 'photo' ? 'AND peer.appearance IS NOT NULL AND EXISTS (SELECT 1 FROM site_guests WHERE id = viewer.id AND appearance IS NOT NULL)' : ''}
        ON CONFLICT DO NOTHING`, created, kind, new Date().toISOString(), ...owner(call), body.to], created);
    }
    const transitions = {
      accept: ['accepted', 'pending', 'rel.recipient = viewer.id'],
      decline: ['declined', 'pending', 'rel.recipient = viewer.id'],
      stop: ['stopped', 'accepted', '1'],
      withdraw: ['stopped', 'pending', 'rel.sender = viewer.id'],
    };
    if (!Object.hasOwn(transitions, body.action)) invalid('请选择有效的操作。');
    const [next, prior, role] = transitions[body.action];
    const snapshot = `(SELECT json_group_array(json_object('id', id, 'name',
      json_extract(profile, '$.nickname'), 'appearance', json(appearance)))
      FROM site_guests WHERE id IN (site_connections.sender, site_connections.recipient))`;
    return writeConnection([`UPDATE site_connections SET state = ?,
        snapshot = ${kind === 'photo' && next === 'accepted' ? snapshot : 'NULL'}
      WHERE id IN (SELECT rel.id ${context} AND rel.id = ? AND rel.state = ? AND ${role})`,
      next, ...owner(call), kind, id, prior], id, next);
  }

  async function claim(call, row) {
    const style = call.body.style ?? 'hat';
    if (!['hat', 'flower'].includes(style)) invalid('请选择有效的 Bot 外观。');
    const current = row.appearance && JSON.parse(row.appearance);
    const dress = JSON.parse(appearanceFor(style));
    if (current) {
      dress.finish = current.finish;
      dress.finishSeed = current.finishSeed;
    }
    const appearance = JSON.stringify(dressFinish(dress, row.id));
    const bound = accounts.bindings(row, call);
    if (call.path === '/claim') {
      const selectSeat = `SELECT s.id FROM site_seats s
        WHERE NOT EXISTS (SELECT 1 FROM site_guests WHERE seat = s.id)
        ORDER BY json_extract(s.seat, '$.status') <> 'verified',
          (s.ordinal + ?) % (SELECT count(*) FROM site_seats) LIMIT 1`;
      await db.write([[`UPDATE site_guests SET seat = (${selectSeat}), appearance = COALESCE(appearance, ?)
        WHERE ${auth} AND seat IS NULL`, randomInt(1000), appearance, ...bound]]);
    } else if (current) {
      await db.write([[`UPDATE site_guests SET appearance = ? WHERE ${auth}`, appearance, ...bound]]);
    } else {
      reject(409, 'CLAIM_REQUIRED', '请先认领 Bot。');
    }
    const guest = await accounts.signedIn(call);
    if (!guest) reject(401, 'SIGN_IN_REQUIRED', '请重新登录。');
    return response(accountState(guest));
  }

  async function progress(call, row) {
    const field = call.path === '/heard' ? 'heard_at' : 'shared_at';
    await db.write([[`UPDATE site_guests SET ${field} = COALESCE(${field}, ?) WHERE ${auth}`,
      new Date().toISOString(), ...accounts.bindings(row, call)]]);
    return response(accountState(await accounts.signedIn(call)));
  }

  // 读取来宾的方向字段（未显式设置时按「在做什么」自动归类）
  async function guestDirection(row) {
    const rawDirection = row.direction ?? '';
    const profile = JSON.parse(row.profile);
    return { direction: inferDirection(profile.doing, rawDirection), rawDirection };
  }

  // 保存来宾选定的方向标签
  async function setDirection(call, row) {
    const direction = normalizeDirection(call.body.direction);
    await db.write([[`INSERT INTO site_guest_directions(guest, direction)
      SELECT id, ? FROM site_guests WHERE ${auth}
      ON CONFLICT(guest) DO UPDATE SET direction = excluded.direction`,
      direction, ...accounts.bindings(row, call)]]);
    const current = await accounts.signedIn(call);
    if (!current) reject(401, 'SIGN_IN_REQUIRED', '请重新登录。');
    const profile = JSON.parse(current.profile);
    return { ...response({ direction: inferDirection(profile.doing, direction), rawDirection: direction }), publicId: current.public && current.id };
  }

  return { guests, connections, claim, progress, guestDirection, setDirection };
}
