import {ticketDigest} from './http.mjs';
import { guestEvent } from './guest-events.mjs';
import { previewCode, digest, verifyCode } from './sms.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { blockedWords, invalid, registeredPhone, pickProfile, profileValues, reject, versions } from './inputs.mjs';

import { credentialsRejected, limitedFor, loginLimits } from './limits.mjs';
import { normalizeDirection, serverNow } from './meta.mjs';

export const credential = () => randomBytes(24).toString('base64url');
const clock = () => new Date().toISOString();
export const response = (body, status = 200, cookies) => ({ status, body, cookies });
export const auth = 'id = ? AND device = ? AND session = ?';
const consentTexts = {
  public: '开启后，其他已公开资料的来宾能看到你的昵称和确认公开的资料，微信号仅双方同意交换名帖后可见。',
};
export function publicAppearance(raw){
  const item=JSON.parse(raw);
  return Object.fromEntries(['accent','finish','finishSeed','body','headwear','accessory','buckle','pendant','version'].map(k=>[k,item[k]]));
}
export function accountState(row) {
  if (!row) return { guest: null };
  const profile=pickProfile(JSON.parse(row.profile),true);
  return {
    guest: {
      id: row.id,
      profile,
      sync: row.public ? 'public' : row.choice === 1 ? 'pending' : row.revoked || row.choice === -1 ? 'revoked' : row.choice === 0 ? 'declined' : 'new',
      bot: row.appearance && { botId: row.id, appearance: publicAppearance(row.appearance) },
      progress: { met: Boolean(row.met), checkedInAt: row.checked_at ?? null, heardAt: row.heard_at, sharedAt: row.shared_at },
      consents: Object.fromEntries(Object.entries(versions).map(([kind, version]) => [kind, {
        version, text: consentTexts[kind], agreedAt: row[kind] ?? null, enabled: Boolean(row[kind]),
      }])),
    },
  };
}

const bindings = (row, call) => [row.id, call.device, call.session];

export function registrationChoice(owner, choice, stamp = clock()) {
  return [`INSERT INTO site_registration(guest,fields,choice,chosen_at)
    SELECT id,'{}',?,? FROM site_guests WHERE ${auth}
    ON CONFLICT(guest) DO UPDATE SET choice=excluded.choice,chosen_at=excluded.chosen_at`,
    choice,stamp,...owner];
}

export function createAccounts(db, extraWords, env = process.env, preview = false) {
  const terms = blockedWords(extraWords);
  async function signedIn(call) {
    if (!call.session) return null;
    const [row] = await db.read(`SELECT g.*, s.seat AS seatData, c.checked_at,
      (SELECT agreed_at FROM site_consents WHERE guest = g.id AND kind = 'public' AND revoked_at IS NULL) AS public,
      r.choice,d.direction,
      EXISTS(SELECT 1 FROM site_connections m WHERE kind='card' AND
        ((m.sender=g.id AND state IN ('pending','accepted')) OR (m.recipient=g.id AND state='accepted'))) AS met,
      EXISTS(SELECT 1 FROM site_consents WHERE guest=g.id AND kind='public' AND revoked_at IS NOT NULL) AS revoked
      FROM site_guests g LEFT JOIN site_checkins c ON c.guest=g.id LEFT JOIN site_seats s ON s.id=g.seat
      LEFT JOIN site_registration r ON r.guest=g.id LEFT JOIN site_guest_directions d ON d.guest=g.id
      WHERE g.device = ? AND g.session = ?`, call.device, call.session);
    return row ?? null;
  }

  async function login(call) {
    const phone = await registeredPhone(db, call.body.phone);
    const submitted = String(call.body.code ?? '');
    const candidate = /^\d{6}$/.test(submitted) && (preview || submitted !== previewCode) ? submitted : '';
    const rawSession=credential(), rawTicket=credential();
    const session=digest(rawSession,env);
    const now = Date.now();
    const {code,nonce}=await verifyCode(db,phone,candidate,env,now);
    const { args, statements, allowed, failure } = loginLimits({
      source: call.source, device: call.device, phone, code, item: randomUUID(), now,
    });
    const results = await db.write([
      ['UPDATE site_otp SET failures=failures+1 WHERE nonce=? AND ?=0',nonce,Number(Boolean(code))],
      ...statements,
      [`INSERT INTO site_writes SELECT 'unbind:' || substr(id,-24) || ':' || :item
        FROM site_guests WHERE session IS NOT NULL AND ${allowed}`,args],
      [`UPDATE site_guests SET device = :device, session = :session, ticket=:ticket WHERE ${allowed}`, { ...args, session, ticket:await ticketDigest(rawTicket) }],
      ['DELETE FROM site_otp WHERE guest IN (SELECT id FROM site_guests WHERE session=?)', session],
      [`SELECT (SELECT profile FROM site_guests WHERE session = :session) AS profile,
        (SELECT ticket FROM site_guests WHERE session = :session) AS ticket, ${failure} AS failure`, { ...args, session }],
    ], undefined, true);
    const { profile, ticket, failure: status } = results.at(-2).rows[0];
    if (!profile) reject(status, ...(status === 429 ? limitedFor(now) : credentialsRejected));
    return response({ profile: {nickname: JSON.parse(profile).nickname||''} }, 200, { session:rawSession, ticket:rawTicket });
  }

  async function logout(call, row) {
    await db.write([[`UPDATE site_guests SET session = NULL,ticket=? WHERE ${auth}`, credential(), ...bindings(row, call)]]);
    return response({ ok: true }, 200, { session: '', ticket: '' });
  }

  async function save(call, row) {
    const { profile, consents, direction } = call.body;
    if (consents !== undefined && (!consents || typeof consents !== 'object' || Array.isArray(consents))) {
      invalid('请选择授权状态。');
    }
    const normalizedDirection = direction !== undefined ? normalizeDirection(direction) : undefined;
    const selection = consents ?? {};
    for (const kind of Object.keys(selection)) {
      if (!Object.hasOwn(versions, kind)) invalid('未知的授权选项。');
      const value = selection[kind];
      if (value !== false && value !== versions[kind]) {
        reject(409, 'CONSENT_CHANGED', '授权说明已更新，请重新确认。');
      }
    }
    const stamp = clock();
    const owner = bindings(row, call);
    const statements = [];
    if (profile !== undefined) {
      const cleaned=profileValues(profile,terms);
      statements.push([`UPDATE site_guests SET profile = ? WHERE ${auth}`,
        JSON.stringify(cleaned), ...owner]);
    }
    if (normalizedDirection !== undefined) {
      statements.push([`INSERT INTO site_guest_directions(guest, direction)
        SELECT id, ? FROM site_guests WHERE ${auth}
        ON CONFLICT(guest) DO UPDATE SET direction = excluded.direction`,
        normalizedDirection, ...owner]);
    }
    const allowed = `guest IN (SELECT id FROM site_guests WHERE ${auth})`;
    if (selection.public === false) {
      statements.push(registrationChoice(owner,call.path === '/registration' ? 0 : -1,stamp));
    }
    for (const [kind, version] of Object.entries(versions)) {
      if (selection[kind] === undefined) continue;
      if (selection[kind] === false) {
        statements.push([`UPDATE site_consents SET revoked_at = ? WHERE kind = ? AND revoked_at IS NULL AND ${allowed}`,
          stamp, kind, ...owner]);
        if (kind === 'public') statements.push(guestEvent('remove',row.id));
      } else {
        statements.push([`INSERT INTO site_consents(guest,kind,version,agreed_at)
          SELECT id, ?, ?, ? FROM site_guests WHERE ${auth} ON CONFLICT DO NOTHING`,
          kind, version, stamp, ...owner]);
      }
    }
    if (statements.length) await db.write(statements);
    const current = await signedIn(call);
    if (!current) reject(401, 'SIGN_IN_REQUIRED', '请重新登录。');
    return response(accountState(current));
  }

  async function checkIn({ device, ticket, phone, id, received, source }) {
    const now = serverNow(env);
    const [old] = await db.read('SELECT * FROM site_receipts WHERE id = ?', id);
    if (old) {
      if (old.device !== device) return response({ code: 'NOT_FOUND' }, 404);
      await db.confirm('checkin:' + id);
      return checkInResult(old, now);
    }
    const when = new Date(received).toISOString();
    const fresh = 'NOT EXISTS (SELECT 1 FROM site_receipts WHERE id = :item)';
    const match = 'ticket = :ticket AND device=:device AND session IS NOT NULL';
    const denied = '401';
    const args = { device, ticket, item: id, when };
    const statements = [];
    statements.push(
      [`INSERT INTO site_checkins SELECT id, :when FROM site_guests
        WHERE ${match} AND ${fresh} ON CONFLICT DO NOTHING`, args],
      [`INSERT INTO site_receipts
        SELECT :item, :device, CASE WHEN EXISTS (SELECT 1 FROM site_guests WHERE ${match}) THEN 200 ELSE ${denied} END,
          (SELECT checked_at FROM site_checkins c JOIN site_guests ON site_guests.id = c.guest WHERE ${match})
        WHERE ${fresh}`, args],
    );
    await db.write(statements, 'checkin:' + id);
    const [result] = await db.read('SELECT * FROM site_receipts WHERE id = ? AND device = ?', id, device);
    return result ? checkInResult(result, now) : response({ code: 'NOT_FOUND' }, 404);
  }
  return { signedIn, login, logout, save, checkIn, bindings };
}

function checkInResult(row, now = serverNow()) {
  if (row.status === 200) return response({ status: 'confirmed', checkedInAt: row.checked_at });
  const status = row.status === 409 ? 401 : row.status;
  const [code, error] = status === 429 ? limitedFor(now) : credentialsRejected;
  return response({ status: 'rejected', code, error }, status);
}
