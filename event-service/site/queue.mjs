import { limitedFor, limits } from './limits.mjs';

export const queueSchema = `CREATE TABLE IF NOT EXISTS pending_checkins (
  id TEXT PRIMARY KEY, device TEXT NOT NULL, ticket TEXT, phone TEXT, received INTEGER NOT NULL, reply TEXT, source TEXT
)`;
export function initQueue(sql) {
  sql.run(queueSchema);
  if (!sql.all('PRAGMA table_info(pending_checkins)').some(column => column.name === 'source')) {
    sql.run('ALTER TABLE pending_checkins ADD COLUMN source TEXT');
  }
}
const terminal = result => [200, 401, 404, 409, 429].includes(result.status);
const pending = id => ({ status: 202, body: { id, status: 'pending', message: '已收到，稍后确认。' } });

export function createQueue(sql, process, wake = () => {}) {
  initQueue(sql);
  const running = new Map();
  const record = id => sql.all('SELECT * FROM pending_checkins WHERE id = ?', id)[0];
  const nextBatch = () => sql.all('SELECT id,device,ticket,phone,received,source FROM pending_checkins WHERE reply IS NULL ORDER BY received LIMIT 16');
  const status = (id, device) => {
    const row = record(id);
    if (!row || row.device !== device) return { status: 404, body: { code: 'NOT_FOUND' } };
    return row.reply ? JSON.parse(row.reply) : pending(id);
  };

  function deliver(request) {
    if (running.has(request.id)) return running.get(request.id);
    const run = process(request).then(result => {
      if (terminal(result)) {
        sql.run('UPDATE pending_checkins SET reply = ?, phone = NULL, ticket = NULL, source = NULL WHERE id = ?',
          JSON.stringify(result), request.id);
      }
      return result;
    }).finally(() => running.delete(request.id));
    running.set(request.id, run);
    return run;
  }

  return {
    status,
    async submit(request) {
      let row = record(request.id);
      if (!row) {
        const count = sql.all('SELECT count(*) AS n FROM pending_checkins WHERE device = ? AND received >= ?',
          request.device, request.received - limits.minuteMs)[0].n;
        if (count >= limits.devicePerMinute) {
          const [code, error] = limitedFor(request.received);
          return { status: 429, body: { code, error } };
        }
        sql.run('INSERT INTO pending_checkins(id,device,ticket,phone,received,source) VALUES (?,?,?,?,?,?)',
          request.id, request.device, request.ticket ?? null, request.phone ?? null, request.received, request.source ?? null);
        row = record(request.id);
      }
      if (row.device !== request.device || row.reply) return status(request.id, request.device);
      await wake();
      const result = await deliver(row);
      return terminal(result) ? result : pending(request.id);
    },
    async drain() {
      const rows = nextBatch();
      await Promise.all(rows.map(deliver));
      return nextBatch().length > 0;
    },
  };
}
