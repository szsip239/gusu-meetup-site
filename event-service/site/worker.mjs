import { DurableObject } from 'cloudflare:workers';
import { apiRoot, bridgePath, broadcast, handleHttp, socketDevice, socketPath } from './http.mjs';
import { createQueue } from './queue.mjs';
import { sourceKey } from './source.mjs';
import { serveMedia } from './production/cos/worker-media.mjs';
import { macIds } from './public/wire.mjs';

const unavailable = () => ({ status: 503, body: { code: 'OFFLINE', error: '活动服务暂不可用。' } });
const encode = input => new TextEncoder().encode(input);
const notFound = () => new Response(null, { status: 404 });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === socketPath && request.headers.get('Origin') !== url.origin) return new Response(null,{status:403});
    if (url.pathname === bridgePath) {
      const id = url.searchParams.get('node');
      const secret = encode(env['GUSU_SITE_SECRET_' + id?.toUpperCase()] ?? '');
      const header = request.headers.get('Authorization') ?? '';
      const auth = encode(header.startsWith('Bearer ') ? header.slice(7) : '');
      if (!macIds.includes(id) || secret.length < 32 || auth.length !== secret.length ||
          !crypto.subtle.timingSafeEqual(auth, secret)) {
        return new Response(null, { status: 401 });
      }
    }
    if (/^\/(uploads|portraits)\//.test(url.pathname)) {
      return serveMedia(request, env, url.pathname.slice(1));
    }
    if (!url.pathname.startsWith(apiRoot + '/')) return notFound();
    return env.SITE_RELAY.getByName('gusu-suzhou-2027').fetch(request);
  },
};

export class SiteRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.keySource = sourceKey(env.GUSU_SITE_RATE_SECRET);
    this.waiting = new Map();
    this.queue = createQueue({
      run: (statement, ...args) => sql.exec(statement, ...args),
      all: (statement, ...args) => sql.exec(statement, ...args).toArray(),
    }, checkIn => this.relay({ checkIn }), () => this.wake());
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async wake() {
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 800);
  }

  async alarm() {
    if (await this.queue.drain()) await this.ctx.storage.setAlarm(Date.now() + 1500);
  }

  peers() {
    return this.ctx.getWebSockets('mac').filter(socket => socket.readyState === WebSocket.OPEN)
      .sort((a, b) => macIds.indexOf(a.deserializeAttachment().node) - macIds.indexOf(b.deserializeAttachment().node));
  }

  async relay(payload) {
    for (const socket of this.peers()) {
      const id = crypto.randomUUID();
      const result = await new Promise(resolve => {
        const done = result => {
          clearTimeout(timeout);
          this.waiting.delete(id);
          resolve(result);
        };
        const timeout = setTimeout(() => done(unavailable()), 5500);
        this.waiting.set(id, { socket, done });
        try { socket.send(JSON.stringify({ id, ...payload })); }
        catch { done(unavailable()); }
      });
      if (result.status !== 503 || (payload.call && payload.call.method !== 'GET')) return result;
    }
    return unavailable();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if ([bridgePath, socketPath].includes(url.pathname)) {
      const node = url.pathname === bridgePath ? url.searchParams.get('node') : null;
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 });
      if (node) {
        for (const previous of this.peers()) {
          if (previous.deserializeAttachment().node === node) previous.close(1012, 'replaced');
        }
      } else if (this.ctx.getWebSockets('phone').length >= 1500) {
        return new Response(null, { status: 429 });
      }
      const [client, server] = Object.values(new WebSocketPair());
      const device = await socketDevice(request.headers.get('Cookie'));
      this.ctx.acceptWebSocket(server, node ? ['mac'] : device ? ['phone', device] : ['phone']);
      if (node) {
        server.serializeAttachment({ node });
        await this.wake();
      }
      server.send('ready');
      return new Response(null, { status: 101, webSocket: client });
    }
    return handleHttp(request, {
      onChange: (event, device) => broadcast(this.ctx.getWebSockets(device || 'phone'), event),
      handle: call => this.relay({ call }), queue: this.queue,
      getSource: () => this.keySource(request.headers.get('CF-Connecting-IP')),
    });
  }

  webSocketMessage(socket, message) {
    if (!socket.deserializeAttachment()?.node || typeof message !== 'string') return;
    if (message === 'content' || /^(stop|remove|unbind):/.test(message)) {
      if (socket === this.peers()[0]) broadcast(this.ctx.getWebSockets('phone'), message);
      return;
    }
    if (message.startsWith('portrait:')) return broadcast(this.ctx.getWebSockets('phone'), message);
    const { id, result } = JSON.parse(message);
    const pending = this.waiting.get(id);
    if (pending?.socket === socket) pending.done(result);
  }

  webSocketClose(socket) {
    for (const pending of this.waiting.values()) {
      if (pending.socket === socket) pending.done(unavailable());
    }
  }
}
