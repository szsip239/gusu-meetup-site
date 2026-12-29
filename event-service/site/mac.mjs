import {webHeaders} from './http.mjs';
import {requireKey} from './sms.mjs';
import { watchGuestEvents } from './guest-events.mjs';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket, WebSocketServer } from 'ws';
import { app, offline } from './app.mjs';
import { connect, Unavailable } from './db.mjs';
import { apiRoot, bridgePath, broadcast, handleHttp, socketDevice, socketPath } from './http.mjs';
import { createQueue } from './queue.mjs';
import { maintainLimits } from './limits.mjs';
import { backupAddress, nginxSourceHeader, normalizeAddress, sourceKey } from './source.mjs';
import { serveStatic } from './static.mjs';
import { visibleUpload } from './publication.mjs';
import { firstDelay, macIds, reconnectDelay } from './public/wire.mjs';

const env = process.env;
requireKey(env);
const id = env.GUSU_SITE_NODE;
const host = env.GUSU_SITE_BIND ?? '127.0.0.1';
const port = Number(env.GUSU_SITE_PORT ?? 18841);
const spool = env.GUSU_SITE_SPOOL;
const origin = env.GUSU_SITE_ORIGIN;
const proxy = normalizeAddress(env.GUSU_SITE_NGINX_PEER);
if ((origin || env.GUSU_SITE_NGINX_PEER) && !proxy) throw new Error('请设置可信 nginx 的私网地址 GUSU_SITE_NGINX_PEER。');
const keySource = sourceKey(env.GUSU_SITE_RATE_SECRET);
const edge = env.GUSU_SITE_RELAY && new URL(env.GUSU_SITE_RELAY);
const secret = env.GUSU_SITE_RELAY_SECRET;
const relayAddress = env.GUSU_SITE_RELAY_IP;
if (relayAddress && !isIP(relayAddress)) throw new Error('中继指定地址必须是 IP。');
// 仅供新域名的本地负缓存未到期时使用，SNI 与证书仍校验域名。
const lookup = relayAddress && ((_name, options, callback) => {
  const family = isIP(relayAddress);
  if (options.all) callback(null, [{ address: relayAddress, family }]);
  else callback(null, relayAddress, family);
});
if (!macIds.includes(id) || !spool) throw new Error('请设置节点名称和独立的签到队列文件。');
if (edge && (!secret || secret.length < 32 || (!(edge.protocol === 'wss:' && ['', '443'].includes(edge.port)) &&
    !(env.GUSU_SITE_TEST === '1' && ['wss:', 'ws:'].includes(edge.protocol))))) {
  throw new Error('活动中继需要 WSS 443 和节点密钥。');
}
if (edge) {
  edge.pathname = bridgePath;
  edge.search = new URLSearchParams({ node: id });
}

const internal = { status: 500, body: { code: 'INTERNAL_ERROR', error: '活动服务暂不可用。' } };
const db = connect();
const service = app(db, env.GUSU_SITE_BLOCKLIST ? await readFile(env.GUSU_SITE_BLOCKLIST, 'utf8') : '');
await mkdir(dirname(spool), { recursive: true, mode: 0o700 });
const local = new DatabaseSync(spool);
local.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
const apply = async checkIn => {
  try { return await service.checkIn(checkIn); }
  catch (error) {
    if (error instanceof Unavailable) return offline();
    console.error('服务请求未完成');
    return internal;
  }
};
const queue = createQueue({
  all: (statement, ...args) => local.prepare(statement).all(...args),
  run: (statement, ...args) => local.prepare(statement).run(...args),
}, apply);

let drain;
const every = setInterval(() => {
  drain ??= queue.drain().catch(error => console.error('服务请求未完成')).finally(() => { drain = null; });
}, 1100);

const { prune, cleanupMs } = maintainLimits(db);
const cleanup = setInterval(() => prune().catch(error => {
  if (!(error instanceof Unavailable)) console.error('服务请求未完成');
}), cleanupMs);

const server = createServer(async (incoming, outgoing) => {
  try {
    for(const [k,v] of Object.entries(webHeaders(env)))outgoing.setHeader(k,v);
    const url = new URL(incoming.url, origin ?? `http://${incoming.headers.host}`);
    if (!url.pathname.startsWith(apiRoot + '/')) {
      await serveStatic(url.pathname, incoming.method, outgoing, { portraitCacheDir: env.PORTRAIT_CACHE, mediaDir: await visibleUpload(db,env,url.pathname), range: incoming.headers.range });
      return;
    }
    const body = ['GET', 'HEAD'].includes(incoming.method) ? undefined : Readable.toWeb(incoming);
    const request = new Request(url, { method: incoming.method, headers: incoming.headers, body, duplex: 'half' });
    const response = await handleHttp(request, {
      handle: service.handle, queue, onChange,
      getSource: () => keySource(backupAddress(incoming.socket.remoteAddress, proxy, incoming.headers[nginxSourceHeader])),
    }, origin);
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
let bridge, beat, timer, attempts = 0, stopping = false;
function forward(event) {
  onChange(event);
  if (bridge?.readyState === WebSocket.OPEN) bridge.send(event);
}
const watcher = await service.portraitQueue?.watchReady(forward);
const stopEvents = await watchGuestEvents(db, forward);
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, origin ?? `http://${request.headers.host}`);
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

function dial() {
  bridge = new WebSocket(edge, { headers: { Authorization: 'Bearer ' + secret }, handshakeTimeout: 5000, ...(lookup ? { lookup } : {}) });
  let last = Date.now();
  bridge.on('open', () => {
    console.log(`${id} 中继已连接`);
    beat = setInterval(() => {
      if (Date.now() - last > 9000) bridge.terminate();
      else bridge.send('ping');
    }, 3000);
  });
  bridge.on('message', async text => {
    last = Date.now();
    if (text.toString() === 'pong') { attempts = 0; return; }
    if (text.toString() === 'ready') return;
    const { id: request, call, checkIn } = JSON.parse(text);
    const socket = bridge;
    try {
      const result = checkIn ? await apply(checkIn) : await service.handle(call);
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: request, result }));
    } catch (error) {
      console.error('服务请求未完成');
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: request, result: internal }));
    }
  });
  bridge.on('error', () => {});
  bridge.on('close', () => {
    clearInterval(beat);
    if (!stopping) timer = setTimeout(dial, reconnectDelay(attempts++));
  });
}

server.listen(port, host, () => {
  console.log(`${id} 私网入口 ${host}:${port}`);
  if (edge) timer = setTimeout(dial, firstDelay());
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stopping = true;
    stopEvents();
    watcher?.close();
    clearInterval(every);
    clearInterval(cleanup);
    clearInterval(beat);
    clearTimeout(timer);
    bridge?.terminate();
    for (const phone of phones.clients) phone.terminate();
    server.close(async () => {
      await drain;
      local.close();
    });
  });
}
