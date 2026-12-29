import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parse } from 'csv-parse/sync';
import { makeRecoveryCode } from '../store.mjs';
import { credential } from './accounts.mjs';
import { invalid, blockedWords, phoneNumber, profileKeys, profileValues } from './inputs.mjs';

export function decodeCsv(bytes) {
  for (const encoding of ['utf-8', 'gb18030']) {
    try {
      const csv = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      if (!csv.includes('\0') && !csv.includes('�')) return csv;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  }
  invalid('请另存为 CSV UTF-8');
}

export function columnOptions(csv) {
  const [heading] = parse(csv, { bom: true, skip_empty_lines: true, to: 1 });
  if (!heading) invalid('报名表为空。');
  const patterns = {
    phone: /手机号|电话|手机|phone|mobile|telnumber|^tel$/,
    nickname: /昵称|称呼|nickname|displayname/,
    doing: /公司|学校|角色|近况|在做|从事|what.*do|workingon|occupation|^jobtitle$/,
    offer: /分享主题|能分享|可以分享|能提供|分享什么|offer|can.*share/,
    want: /想认识|希望认识|想结识|want|lookingfor|meet|connectwith/,
    agents: /agent|智能体/,
    goal: /诉求|参会目的|期待|expectation|goal/,
    soul: /soul|灵魂/,
    wechat: /微信号|wechatid|^wechat$/,
    website: /网站|主页|网址|website|homepage|^url$/,
  };
  const names = heading.map((name) => name.toLowerCase().replace(/[\s_-]/g, ''));
  const guesses = Object.fromEntries(
    Object.entries(patterns).map(([key, re]) => [key, names.findIndex((n) => re.test(n))]),
  );
  return { heading, guesses };
}

export async function previewGuests(db, csv, columns) {
  const records = parse(csv, { bom: true, skip_empty_lines: true, info: true, relax_column_count: true });
  const heading = records.shift()?.record ?? [];
  const index = Object.fromEntries(
    ['phone', ...profileKeys].map((key) => {
      const col = columns[key];
      return [key, Number.isInteger(col) ? col : col ? heading.indexOf(col) : -1];
    }),
  );
  if (index.phone < 0 || Object.values(index).some((i) => i >= heading.length)) invalid('请选择手机号列。');
  const terms = blockedWords(
    process.env.GUSU_SITE_BLOCKLIST ? await readFile(process.env.GUSU_SITE_BLOCKLIST, 'utf8') : '',
  );
  const existing = new Map((await db.read(`SELECT g.phone,g.id,
    EXISTS(SELECT 1 FROM site_imported WHERE guest=g.id) AS imported
    FROM site_guests g`)).map(row=>[row.phone,row]));
  const supplements = new Map();
  const guests = new Map();
  const warnings = [];
  let skipped = 0;
  const errors = [];
  for (const { record, info } of records) {
    if (record.length !== heading.length) {
      errors.push(`第 ${info.lines} 行列数不符。`);
      continue;
    }
    try {
      const phone = phoneNumber(record[index.phone]);
      const prior=existing.get(phone);
      const supplement=prior && !prior.imported && profileKeys.some(k=>k!=='nickname' && index[k]>=0 && record[index[k]]?.trim());
      if (prior && !supplement) {
        skipped++;
        continue;
      }
      const target=supplement?supplements:guests;
      if (target.has(phone)) {
        errors.push(`第 ${info.lines} 行手机号与第 ${target.get(phone).line} 行重复。`);
        continue;
      }
      const profile = profileValues(
        Object.fromEntries(
          profileKeys.map((key) => [
            key,
            /^(姓名|真实姓名|手机号码?|电话|邮箱|电子邮箱|(?:first|last|full)?name|email|phone(?:number)?)$/i.test(
              heading[index[key]]?.replace(/[\s_-]/g, ''),
            )
              ? ''
              : record[index[key]],
          ]),
        ),
        terms,
        true,
      );
      if (!profile.nickname) warnings.push(`第 ${info.lines} 行没有昵称，来宾登录后可自己填`);
      target.set(phone, { profile, line: info.lines, id:prior?.id });
    } catch (error) {
      errors.push(`第 ${info.lines} 行：${error.message}`);
    }
  }
  return { errors, guests, skipped, warnings, supplements };
}

export function insertGuests(guests, imported = true, supplements = new Map()) {
  const values = [...guests].map(([phone, { profile }]) => [
    'bot-' + randomUUID(),
    phone,
    '{}',
    makeRecoveryCode(),
    credential(),
    JSON.stringify(profile),
  ]);
  const statements = [
    [
      `INSERT INTO site_guests(id,phone,profile,recovery,ticket)
    SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4 FROM json_each(?) WHERE true ON CONFLICT(phone) DO NOTHING`,
      JSON.stringify(values),
    ],
    [
      `INSERT INTO site_registration(guest,fields) SELECT value->>0,value->>5 FROM json_each(?) WHERE value->>0 IN (SELECT id FROM site_guests)`,
      JSON.stringify(values),
    ],
  ];
  if (imported) statements.push([
    `INSERT INTO site_imported SELECT value->>0 FROM json_each(?) WHERE value->>0 IN (SELECT id FROM site_guests)`,
    JSON.stringify(values),
  ]);
  for (const {id,profile} of supplements.values()) {
    statements.push([`INSERT INTO site_registration(guest,fields) SELECT ?,? WHERE NOT EXISTS
      (SELECT 1 FROM site_imported WHERE guest=?)
      ON CONFLICT(guest) DO UPDATE SET fields=excluded.fields`,id,JSON.stringify(profile),id],
      ['INSERT OR IGNORE INTO site_imported VALUES (?)',id]);
  }
  return statements;
}
