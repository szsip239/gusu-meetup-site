import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { appearanceFor, makeRecoveryCode } from '../store.mjs';
import { credential } from './accounts.mjs';
import { dressFinish } from './bot-finish.mjs';
import { versions } from './inputs.mjs';
import { connect } from './db.mjs';

const demos = "(SELECT id FROM site_guests WHERE phone LIKE 'demo:%')";
const clear = [
  [`DELETE FROM site_connections WHERE sender IN ${demos} OR recipient IN ${demos}`],
  ...['matches','recommendations'].map(t=>[`DELETE FROM site_${t} WHERE viewer IN ${demos} OR guest IN ${demos}`]),
  ...['consents','guest_directions','registration','checkins','otp','detail_limits'].map(t=>[`DELETE FROM site_${t} WHERE guest IN ${demos}`]),
  [`DELETE FROM site_guests WHERE id IN ${demos}`],
  [`UPDATE site_guests SET profile=json_patch(profile,(
    SELECT json_group_object(j.key,NULL) FROM site_demo d,json_each(d.fields) j
    WHERE d.guest=site_guests.id AND json_extract(profile,'$.'||j.key)=j.value))
    WHERE id IN (SELECT guest FROM site_demo)`],
  ['DELETE FROM site_demo'],
];

export async function samples(db, action, viewer) {
  if (action === 'clear' && !viewer) return db.write(clear);
  if (action !== 'import' || !/^bot-[a-f0-9-]{36}$/.test(viewer) ||
      !(await db.read(`SELECT 1 FROM site_guests WHERE id=? AND id NOT IN ${demos}`, viewer)).length)
    throw Error('用法：node samples.mjs import 来宾编号 或 node samples.mjs clear');
  const { guests, test } = JSON.parse(await readFile(new URL('./samples.json', import.meta.url)));
  const ids = guests.map(()=> 'bot-' + randomUUID());
  const statements = [...clear];
  const now = new Date().toISOString();
  for (const [i, {profile}] of guests.entries()) {
    const id = ids[i];
    const look = dressFinish(JSON.parse(appearanceFor(i%2?'flower':'hat')), id);
    statements.push([
      'INSERT INTO site_guests(id,phone,profile,recovery,ticket,appearance) VALUES(?,?,?,?,?,?)',
      id,'demo:'+id,JSON.stringify(profile),makeRecoveryCode(),credential(),JSON.stringify(look)
    ],['INSERT INTO site_consents(guest,kind,version,agreed_at) VALUES(?,?,?,?)',id,'public',versions.public,now],
    ['INSERT INTO site_registration VALUES(?,?,1,?)',id,JSON.stringify(profile),now]);
  }
  statements.push([`INSERT INTO site_demo SELECT id,(
    SELECT json_group_object(j.key,j.value) FROM json_each(?) j
    WHERE coalesce(json_extract(g.profile,'$.'||j.key),'')='')
    FROM site_guests g WHERE id=?`, JSON.stringify(test.profile),viewer]);
  for (const [i, {cards}] of [...guests,test].entries()) {
    for (const [rank,[peer,type,reason]] of cards.entries()) {
      statements.push(['INSERT INTO site_matches VALUES(?,?,?,?,?)',ids[i]??viewer,ids[peer-1],
        'card:'+JSON.stringify([type,reason]),100-rank,'sample-509']);
    }
  }
  return db.write(statements);
}

if (import.meta.main) {
  const dir=process.env.GUSU_SITE_PREVIEW_DIR;
  const db=dir?(await import('./preview.mjs')).createLocalDb(join(dir,'site.sqlite')):connect();
  const args=process.argv.slice(2);
  if (args.length>2) throw Error('只接受来宾编号');
  await samples(db,...args);
  db.close?.();
  console.log(args[0]==='import'?'已导入 24 位虚拟来宾和测试资料。':'已清除示范来宾、测试预填和关联名帖。');
}
