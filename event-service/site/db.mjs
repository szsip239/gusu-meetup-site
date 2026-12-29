import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export class Unavailable extends Error {}
class Unreachable extends Unavailable {}

export function connect(env = process.env) {
  const urls = env.GUSU_SITE_DB_NODES?.split(',').map(value => new URL(value));
  if (urls?.length !== 3 || new Set(urls.map(url => url.origin)).size !== 3) {
    throw new Error('GUSU_SITE_DB_NODES 需要三个不同的 rqlite HTTP 地址。');
  }
  const user = env.GUSU_SITE_DB_USER;
  const password = env.GUSU_SITE_DB_PASSWORD;
  if (!user || !password) throw new Error('请设置 rqlite 帐号和密码。');
  const authorization = 'Basic ' + Buffer.from(user + ':' + password).toString('base64');

  async function send(node, path, statements) {
    let response;
    try {
      response = await fetch(new URL(path, node), {
        method: statements ? 'POST' : 'GET',
        body: statements && JSON.stringify(statements),
        headers: { authorization, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(path === '/leader?wait' ? 10_000 : 1250),
      });
    } catch (error) {
      if (error.cause?.code === 'ECONNREFUSED') throw new Unreachable('活动数据库暂不可达。');
      throw new Unavailable('活动数据库暂不可达。', { cause: error });
    }
    if ([502, 503, 504].includes(response.status)) throw new Unavailable('活动数据库正在切换。');
    if (path === '/leader?wait' && response.ok) return;
    const result = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : {};
    const error = result.error || result.results?.find(item => item.error)?.error;
    if (error && /store not open|not leader|leader not found|leadership lost|quorum|timeout|unavailable|^dial tcp|^read protobuf length:|^write tcp/i.test(error)) {
      throw new Unavailable('活动数据库正在切换。');
    }
    if (error) throw new Error('rqlite: ' + error);
    if (!response.ok) throw new Error('rqlite HTTP ' + response.status);
    return result.results ?? result;
  }

  async function through(path, statements, replay = true) {
    for (const node of urls) {
      try {
        return await send(node, path, statements);
      } catch (error) {
        if (!(error instanceof Unavailable) || (!replay && !(error instanceof Unreachable))) throw error;
      }
    }
    throw new Unavailable('活动数据库暂不可达。');
  }

  const query = '/db/query?level=linearizable&associative';
  const anyReplica = '/db/query?level=none&associative';
  const read = async (...statement) => (await through(query, [statement]))[0].rows ?? [];

  async function confirm(id) {
    const deadline = Date.now() + 1800;
    do {
      const votes = await Promise.allSettled(urls.map(node =>
        send(node, anyReplica, [['SELECT id FROM site_writes WHERE id = ?', id]])));
      if (votes.filter(vote => vote.status === 'fulfilled' && vote.value[0].rows?.length).length >= 2) return;
      await sleep(40);
    } while (Date.now() < deadline);
    throw new Unavailable('尚未取得两台 Mac 的落盘确认。');
  }

  return {
    read, confirm,
    async write(statements, id = randomUUID(), readback = false) {
      const path = readback ? '/db/request?transaction&associative' : '/db/execute?transaction';
      const results = await through(path, [
        ...statements,
        ['INSERT INTO site_writes VALUES (?) ON CONFLICT DO NOTHING', id],
      ], id.startsWith('checkin:'));
      await confirm(id);
      return results;
    },
    nodes: () => through('/nodes'),
    leader: () => through('/leader'),
    async transfer(id) {
      const leader = await through('/leader');
      if (leader.id !== id) await send(new URL(leader.api_addr), '/leader?wait', { id });
    },
  };
}
