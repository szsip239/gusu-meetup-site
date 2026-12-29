import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectBrowserSocket } from './browser-socket.mjs';

function harness() {
  let now = 0;
  let id = 0;
  const work = new Map();
  const sockets = [];
  class Socket {
    readyState = 0;
    messages = [];
    constructor() { sockets.push(this); }
    send(message) { this.messages.push({ message, at: now }); }
    close() { this.readyState = 2; }
    ready() { this.readyState = 1; this.onmessage({ data: 'ready' }); }
  }
  function tick() {
    const [key, job] = [...work].sort((a, b) => a[1].at - b[1].at)[0];
    work.delete(key);
    now = job.at;
    job.fn();
    return now;
  }
  return { work, sockets, tick, options: {
    Socket, now: () => now, random: () => 1,
    later: (fn, ms) => { work.set(++id, { fn, at: now + ms }); return id; },
    cancel: key => work.delete(key),
  }};
}

test('missing pong closes the stale connection and retries without waiting for a close event', () => {
  const h = harness();
  const states = [];
  const stop = connectBrowserSocket('wss://example.invalid', state => states.push(state), undefined, h.options);
  const readyAt = h.tick();
  const socket = h.sockets[0];
  socket.ready();
  assert.equal(h.tick() - readyAt, 19_000);
  assert.equal(socket.messages[0].message, 'ping');
  assert.equal(h.tick() - readyAt, 25_000);
  assert.equal(socket.readyState, 2);
  assert.deepEqual(states, [true, false]);
  assert(h.tick() - readyAt <= 25_600);
  assert.equal(h.sockets.length, 2);
  stop();
  assert.equal(h.work.size, 0);
});

test('matching pongs keep the original connection and preserve the heartbeat cadence', () => {
  const h = harness();
  const stop = connectBrowserSocket('wss://example.invalid', () => {}, undefined, h.options);
  h.tick();
  const socket = h.sockets[0];
  socket.ready();
  const first = h.tick();
  socket.onmessage({ data: 'pong' });
  assert.equal(h.tick() - first, 19_000);
  socket.onmessage({ data: 'pong' });
  assert.equal(h.sockets.length, 1);
  stop();
  assert.equal(h.work.size, 0);
});
