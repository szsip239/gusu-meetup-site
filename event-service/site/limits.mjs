export const limits = {
  minuteMs: 60_000,
  devicePerMinute: 12,
  phonePerMinute: 6,
  failures: 120,
  failureMs: 60_000,
  firstBindings: 300,
  firstBindingMs: 5 * 60_000,
  firstBindingUntil: Date.parse('2027-01-09T12:00:00+08:00'),
  cleanupMs: 15_000,
};

// 429 限频提示：活动前无现场签到台，改提示过几分钟再试；活动日 12:00 起提示可找现场签到台
export const limitedBeforeEvent = ['TRY_LATER', '尝试次数太多，请过几分钟再试。'];
export const limitedOnSite = ['TRY_LATER', '尝试次数太多，请稍等几分钟再试；如着急入场，请找现场签到台协助。'];
export const limitedFor = (now = Date.now()) => (now < limits.firstBindingUntil ? limitedBeforeEvent : limitedOnSite);
export const limited = limitedBeforeEvent;
export const credentialsRejected = ['SIGN_IN_FAILED', '请核对报名手机号和验证码，或联系签到台。'];
export const limitTables = [
  `CREATE TABLE IF NOT EXISTS site_source_limits (
    source TEXT NOT NULL, kind TEXT NOT NULL, item TEXT NOT NULL, expires_at INTEGER NOT NULL,
    PRIMARY KEY(source, kind, item)
  )`,
  'CREATE INDEX IF NOT EXISTS site_source_limits_expiry ON site_source_limits(expires_at)',
];

const count = kind => `(SELECT count(*) FROM site_source_limits WHERE source = :source AND kind = '${kind}' AND expires_at > :now)`;
const bindAvailable = `(${count('bind')} < :bindCap OR EXISTS (
  SELECT 1 FROM site_source_limits WHERE source = :source AND kind = 'bind' AND item = site_guests.id AND expires_at > :now
))`;
const insufficient = `EXISTS (SELECT 1 FROM site_limits WHERE slot = :minute
  AND ((key = :deviceKey AND count > :deviceCap) OR (key = :phoneKey AND count > :phoneCap)))`;

export function loginLimits({ source, device, phone, code, item, now }) {
  const args = {
    source: source ?? null, device, deviceKey: 'device:' + device, phoneKey: phone && 'phone:' + phone,
    phone, code, item, now, minute: Math.floor(now / limits.minuteMs),
    deviceCap: limits.devicePerMinute, phoneCap: limits.phonePerMinute,
    failCap: limits.failures, failUntil: now + limits.failureMs,
    bindCap: limits.firstBindings, bindUntil: now + limits.firstBindingMs,
    bindActive: Number(Boolean(source) && now < limits.firstBindingUntil),
  };
  const fresh = 'NOT EXISTS (SELECT 1 FROM site_receipts WHERE id = :item)';
  const attempt = key => [`INSERT INTO site_limits SELECT :key, :minute, 1 WHERE :key IS NOT NULL AND ${fresh}
    ON CONFLICT(key, slot) DO UPDATE SET count = count + 1`, { ...args, key }];
  const identity = 'phone = :phone AND EXISTS (SELECT 1 FROM site_otp WHERE guest=site_guests.id AND nonce=:code AND failures<5 AND expires>:now)';
  const recorded = `EXISTS (SELECT 1 FROM site_source_limits WHERE source = :source AND kind = 'bind'
    AND item = site_guests.id AND expires_at > :now)`;
  const statements = [
    attempt(args.deviceKey), attempt(args.phoneKey),
    [`INSERT INTO site_source_limits
      SELECT :source, 'fail', :item, :failUntil WHERE :source IS NOT NULL AND ${fresh}
        AND ${count('fail')} < :failCap AND NOT EXISTS (SELECT 1 FROM site_guests WHERE ${identity})
      ON CONFLICT DO NOTHING`, args],
  ];
  statements.push([`INSERT INTO site_source_limits
    SELECT :source, 'bind', id, :bindUntil FROM site_guests
    WHERE :bindActive AND ${identity} AND device IS NULL AND ${fresh}
      AND NOT ${insufficient} AND ${bindAvailable}
    ON CONFLICT(source, kind, item) DO UPDATE SET expires_at = excluded.expires_at
    WHERE site_source_limits.expires_at <= :now`, args]);
  const allowed = `${identity} AND ${fresh} AND NOT ${insufficient}` +
    ` AND (device IS NOT NULL OR NOT :bindActive OR ${recorded})`;
  const failure = `CASE WHEN ${insufficient} OR ${count('fail')} >= :failCap
    OR (:bindActive AND ${count('bind')} >= :bindCap) THEN 429 ELSE 401 END`;
  return { args, statements, allowed, failure };
}

export function maintainLimits(db) {
  const expired = 'SELECT 1 FROM site_source_limits WHERE expires_at <= ? LIMIT 1';
  async function prune() {
    const now = Date.now();
    const minute = Math.floor(now / limits.minuteMs);
    if ((await db.read(expired, now)).length ||
        (await db.read('SELECT 1 FROM site_limits WHERE slot < ? LIMIT 1', minute)).length) {
      await db.write([
        ['DELETE FROM site_source_limits WHERE expires_at <= ?', now],
        ['DELETE FROM site_limits WHERE slot < ?', minute],
      ]);
    }
  }
  return { prune, cleanupMs: limits.cleanupMs };
}
