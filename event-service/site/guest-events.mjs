import { randomUUID } from 'node:crypto';
import { Unavailable } from './db.mjs';

export function guestEvent(action, id) {
  return [
    'INSERT INTO site_writes(id) SELECT ? WHERE changes()>0',
    action + ':' + id.slice(-24) + ':' + randomUUID(),
  ];
}

// 每台网关按提交顺序读共享写入标记，只转发状态变更标记。
export async function watchGuestEvents(db, send) {
  let cursor;
  let timer;
  let stopped = false;
  async function read() {
    try {
      if (cursor === undefined) {
        const [row] = await db.read('SELECT coalesce(max(rowid),0) AS seq FROM site_writes');
        cursor = row.seq;
      } else {
        const rows = await db.read(
          `SELECT rowid AS seq, id FROM site_writes
          WHERE rowid > ? AND (id LIKE 'stop:%' OR id LIKE 'content:%' OR id LIKE 'remove:%' OR id LIKE 'unbind:%'
            OR rowid=(SELECT max(rowid) FROM site_writes)) ORDER BY rowid`,
          cursor,
        );
        for (const { seq, id } of rows) {
          if (/^(content|stop|remove|unbind):/.test(id)) send(id.slice(0, id.lastIndexOf(':')));
          cursor = seq;
        }
      }
    } catch (error) {
      if (!(error instanceof Unavailable)) throw error;
    }
    if (!stopped) timer = setTimeout(read, 800);
  }
  await read();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
