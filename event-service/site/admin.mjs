import { createInterface } from 'node:readline/promises';
import { readFile } from 'node:fs/promises';
import { decodeCsv, previewGuests, insertGuests } from './import-rows.mjs';
import { makeRecoveryCode } from '../store.mjs';
import { credential } from './accounts.mjs';
import { connect } from './db.mjs';
import { registeredPhone } from './inputs.mjs';
import { limitTables } from './limits.mjs';
import { schema } from './schema.mjs';

const [action, first, second] = process.argv.slice(2);
const db = connect();

if (action === 'init') {
  const source = first ?? new URL('../data/seats.json', import.meta.url);
  const { seats } = JSON.parse(await readFile(source, 'utf8'));
  await db.write(schema.map(text => [text]));
  await db.write([[`INSERT INTO site_seats
    SELECT value ->> '$.id', key, value FROM json_each(?) WHERE true
    ON CONFLICT(id) DO UPDATE SET ordinal = excluded.ordinal, seat = excluded.seat`,
    JSON.stringify(seats)]]);
  console.log(`已载入 ${seats.length} 个席位。`);
} else if (action === 'purge-guests' && first === '--confirm-event-ended') {
  const tables=['matches','recommendations','connections','checkins','receipts','consents','guest_directions',
    'demo','registration','imported','owner','otp','sms','detail_limits','source_limits','limits','guests','writes'];
  await db.write(tables.map(table=>['DELETE FROM site_'+table]));
  console.log('来宾资料已清除。');
} else if (action === 'migrate-limits') {
  await db.write(limitTables.map(text => [text]));
  console.log('已更新限频表。');
} else if (action === 'import' && first && second) {
  const columns = JSON.parse(await readFile(second, 'utf8'));
  const { guests, errors, skipped, warnings, supplements } = await previewGuests(db, decodeCsv(await readFile(first)), columns);
  for (const message of [...errors, ...warnings]) console.log(message);
  const [result] = await db.write([...insertGuests(guests,true,supplements)]);
  console.log(`新增 ${result.rows_affected} 人，补录报名资料 ${supplements.size} 人，已在库里跳过 ${skipped} 人，问题行 ${errors.length} 条。`);
} else if (action === 'unbind' && !first) {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  let phone;
  try { phone = await registeredPhone(db, await input.question('核对本人后，输入报名手机号：')); }
  finally { input.close(); }
  const [result] = await db.write([[`UPDATE site_guests SET device = NULL, session = NULL, ticket = ?, recovery = ?
    WHERE phone = ? AND device IS NOT NULL`, credential(), makeRecoveryCode(), phone],
    ['DELETE FROM site_otp WHERE guest IN (SELECT id FROM site_guests WHERE phone=?)',phone]]);
  if (!result.rows_affected) throw new Error('未找到已绑定的报名者。');
  console.log('已解除绑定，旧会话和签到票据已失效。请来宾在本人手机上用报名手机号登录。');
} else if (action === 'transfer' && ['node1', 'node2', 'node3'].includes(first)) {
  await db.transfer(first);
  console.log(JSON.stringify(await db.leader(), null, 2));
} else if (action === 'nodes') {
  console.log(JSON.stringify(await db.nodes(), null, 2));
} else {
  throw new Error('用法：admin.mjs init [SEATS_JSON] | migrate-limits | import CSV COLUMNS_JSON | unbind | nodes | transfer NODE');
}
