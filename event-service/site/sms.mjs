import { setTimeout as sleep } from 'node:timers/promises';
import { randomInt, randomUUID, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { registeredPhone, reject, invalid } from './inputs.mjs';

export const previewCode = '246810';
export function newCode() {
  const n = randomInt(100000, 999999);
  return String(n >= Number(previewCode) ? n + 1 : n);
}

const ephemeral = randomBytes(32);
export function digest(value, env = process.env) {
  return createHmac('sha256', env.GUSU_SITE_AUTH_KEY || ephemeral)
    .update(value)
    .digest('hex');
}
export function requireKey(env) {
  if (!env.GUSU_SITE_AUTH_KEY || env.GUSU_SITE_AUTH_KEY.length < 32)
    throw Error('请配置共享的 GUSU_SITE_AUTH_KEY。');
}
export function issueCode(id, code, now, env) {
  const nonce = randomUUID();
  return [
    `INSERT OR REPLACE INTO site_otp SELECT id,?,?,?,0 FROM site_guests WHERE id=?`,
    nonce,
    digest(nonce + ':' + code, env),
    now + 300000,
    id,
  ];
}
export async function verifyCode(db, phone, submitted, env, now) {
  const [row] = await db.read(
    `SELECT nonce,digest FROM site_otp WHERE guest=(SELECT id FROM site_guests WHERE phone=?) AND expires>? AND failures<5`,
    phone,
    now,
  );
  const computed = digest((row?.nonce || '') + ':' + submitted, env);
  const valid = timingSafeEqual(Buffer.from(computed), Buffer.from(row?.digest || '0'.repeat(64)));
  return { nonce: row?.nonce ?? null, code: valid ? row.nonce : '' };
}
export function quota(env, now = Date.now()) {
  const day = 86400000;
  const cap = Number(env.SMS_DAILY_LIMIT || 3000);
  if (!Number.isSafeInteger(cap) || cap < 0) throw Error('短信上限无效');
  return { start: Math.floor((now + 28800000) / day) * day - 28800000, cap };
}

export async function sendSms(phone, code, env) {
  const { default: sdk } = await import('@alicloud/dypnsapi20170525');
  const { Config } = await import('@alicloud/openapi-client');
  const client = new sdk.default(
    new Config({
      accessKeyId: env.ALIBABA_CLOUD_ACCESS_KEY_ID,
      accessKeySecret: env.ALIBABA_CLOUD_ACCESS_KEY_SECRET,
      endpoint: 'dypnsapi.aliyuncs.com',
    }),
  );
  const { body } = await client.sendSmsVerifyCode(
    new sdk.SendSmsVerifyCodeRequest({
      phoneNumber: phone,
      signName: env.SMS_SIGN_NAME,
      templateCode: env.SMS_TEMPLATE_CODE,
      templateParam: JSON.stringify({ code, min: '5' }),
      validTime: 300,
      interval: 60,
    }),
  );
  if (body.code !== 'OK') reject(503, 'SMS_FAILED', '暂时无法发送，请联系签到台。');
}

export async function requestCode(db, call, env, preview, deliver = sendSms) {
  const started = performance.now();
  const phone = await registeredPhone(db, call.body.phone);
  if (!phone) invalid('请输入有效的报名手机号。');
  if (
    !preview &&
    (phone.startsWith('+') ||
      !env.SMS_TEMPLATE_CODE ||
      !env.SMS_SIGN_NAME ||
      !env.ALIBABA_CLOUD_ACCESS_KEY_ID ||
      !env.ALIBABA_CLOUD_ACCESS_KEY_SECRET)
  )
    reject(503, 'DESK', '请联系签到台领取一次性验证码。');
  const now = Date.now();
  const { start, cap } = quota(env, now);
  const id = randomUUID(),
    recipient = digest('sms:' + phone, env);
  const [, info, attemptResult] = await db.write(
    [
      ['DELETE FROM site_sms WHERE at<?', Math.min(start, now - 3600000)],
      [
        `INSERT INTO site_sms SELECT :id,:recipient,:source,:now,EXISTS(
        SELECT 1 FROM site_guests WHERE phone=:phone AND
          (:preview OR id IN (SELECT guest FROM site_owner UNION ALL SELECT guest FROM site_imported)))
      WHERE (SELECT count(*) FROM site_sms WHERE source=:source AND at>:minute)<1200
      AND (SELECT count(*) FROM site_sms WHERE recipient=:recipient AND at>:minute)=0
      AND (SELECT count(*) FROM site_sms WHERE recipient=:recipient AND at>:hour)<5
      AND (SELECT count(*) FROM site_sms WHERE recipient=:recipient AND at>=:start)<10
      AND (SELECT count(*) FROM site_sms WHERE sent=1 AND at>=:start)<:cap`,
        { id, recipient, preview: Number(preview), source: call.source, now, phone, minute: now - 60000, hour: now - 3600000, start, cap },
      ],
      [`SELECT g.id FROM site_guests g JOIN site_sms s ON s.id=? AND s.sent=1 WHERE g.phone=?`, id, phone],
    ],
    undefined,
    true,
  );
  if (!info.rows_affected) reject(429, 'TRY_LATER', '短信发送已达上限，请稍后再试或联系签到台。');
  const guest = attemptResult.rows?.[0]?.id;
  const code = preview ? previewCode : newCode();
  await db.write([issueCode(guest ?? null, code, now, env)]);
  if (!preview) await sleep(Math.max(0, 300 - (performance.now() - started)));
  if (guest && !preview) setImmediate(() => deliver(phone, code, env).catch(() => console.error('短信发送失败')));
  return {
    status: 200,
    body: { message: preview ? '虚拟来宾验证码 246810' : '已报名的手机号将收到验证码，5 分钟内有效。' },
  };
}
