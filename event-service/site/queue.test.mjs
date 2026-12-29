import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createQueue, queueSchema } from './queue.mjs';

test('换主期间出现内部错误，已接收的签到仍能补写', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(queueSchema);
    let status = 500;
    const queue = createQueue({
      all: (statement, ...args) => db.prepare(statement).all(...args),
      run: (statement, ...args) => db.prepare(statement).run(...args),
    }, async () => ({ status, body: { status: 'confirmed' } }));
    const receipt = { id: 'example', device: 'device', ticket: 'ticket', received: Date.now() };
    assert.equal((await queue.submit(receipt)).status, 202);
    assert.equal(queue.status(receipt.id, receipt.device).status, 202);
    assert.equal(db.prepare('SELECT ticket FROM pending_checkins').get().ticket, 'ticket');
    status = 200;
    assert.equal(await queue.drain(), false);
    assert.equal(queue.status(receipt.id, receipt.device).status, 200);
    assert.equal(db.prepare('SELECT ticket FROM pending_checkins').get().ticket, null);
  } finally {
    db.close();
  }
});

test('rqlite 恢复期间 store not open 不中止轮询，原连接能继续读写', async t => {
  const { connect, Unavailable } = await import('./db.mjs');
  const db = connect({ GUSU_SITE_DB_NODES: 'http://a,http://b,http://c', GUSU_SITE_DB_USER: 'test', GUSU_SITE_DB_PASSWORD: 'test' });
  let open = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json(open
    ? { results: [{ rows: [{ id: 'ok' }] }] } : { error: 'store not open' }));
  await assert.rejects(db.read('SELECT 1'), Unavailable);
  await assert.rejects(db.write([], 'checkin:test'), Unavailable);
  open = true;
  await db.write([], 'checkin:test');
  assert.deepEqual(await db.read('SELECT 1'), [{ id: 'ok' }]);
});
