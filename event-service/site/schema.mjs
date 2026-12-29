import { limitTables } from './limits.mjs';

export const additions = [
  `CREATE TABLE IF NOT EXISTS site_demo (guest TEXT PRIMARY KEY, fields TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS site_owner (guest TEXT PRIMARY KEY)`,
  `CREATE TABLE IF NOT EXISTS site_imported (guest TEXT PRIMARY KEY)`,
  `CREATE TRIGGER IF NOT EXISTS site_forget_cards AFTER UPDATE OF device ON site_guests
   WHEN OLD.device IS NOT NULL AND NEW.device IS NULL BEGIN
     UPDATE site_connections SET state='stopped',snapshot=NULL WHERE NEW.id IN(sender,recipient) AND state IN ('pending','accepted');
     UPDATE site_registration SET choice=0,chosen_at=datetime('now') WHERE guest=NEW.id;
   END`,
  `CREATE TABLE IF NOT EXISTS site_detail_limits (guest TEXT PRIMARY KEY, until_ms INTEGER, views INTEGER)`,
  `DROP TABLE IF EXISTS site_codes`,
  `CREATE TABLE IF NOT EXISTS site_otp (guest TEXT PRIMARY KEY, nonce TEXT, digest TEXT, expires INTEGER, failures INTEGER)`,
  `CREATE TABLE IF NOT EXISTS site_registration (guest TEXT PRIMARY KEY, fields TEXT, choice INTEGER, chosen_at TEXT)`,
  `INSERT OR IGNORE INTO site_registration(guest,fields) SELECT id,profile->'registration' FROM site_guests WHERE json_type(profile,'$.registration')='object'`,
  `UPDATE site_guests SET profile=json_remove(profile,'$.registration') WHERE json_type(profile,'$.registration')='object'`,
  `CREATE TRIGGER IF NOT EXISTS site_hide_registration AFTER UPDATE OF revoked_at ON site_consents
    WHEN NEW.kind='public' AND NEW.revoked_at IS NOT NULL BEGIN
      UPDATE site_registration SET choice=0,chosen_at=NEW.revoked_at WHERE guest=NEW.guest;
    END`,
  `CREATE TABLE IF NOT EXISTS site_sms (id TEXT PRIMARY KEY, recipient TEXT, source TEXT, at INTEGER, sent INTEGER)`,
  `CREATE INDEX IF NOT EXISTS site_sms_time ON site_sms(at)`,
  `UPDATE site_guests SET session=NULL,ticket=hex(randomblob(32)) WHERE length(session)=32`,
  `CREATE TABLE IF NOT EXISTS site_matches (viewer TEXT, guest TEXT, reason TEXT, score REAL, version TEXT, PRIMARY KEY(viewer,guest))`,
  `CREATE TRIGGER IF NOT EXISTS site_clear_matches AFTER UPDATE OF revoked_at ON site_consents
   WHEN NEW.kind='public' AND NEW.revoked_at IS NOT NULL BEGIN
     DELETE FROM site_matches WHERE NEW.guest IN (viewer,guest);
   END`,
];
export const schema = [
  `CREATE TABLE IF NOT EXISTS site_content (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS site_audit (id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL)`,
  ...limitTables,
  `CREATE TABLE IF NOT EXISTS site_writes (id TEXT PRIMARY KEY)`,
  `CREATE TABLE IF NOT EXISTS site_seats (
    id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, seat TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_guests (
    id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, profile TEXT NOT NULL,
    recovery TEXT NOT NULL UNIQUE, ticket TEXT NOT NULL UNIQUE,
    device TEXT, session TEXT UNIQUE,
    seat TEXT UNIQUE REFERENCES site_seats, appearance TEXT,
    heard_at TEXT, shared_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS site_guest_directions (
    guest TEXT PRIMARY KEY REFERENCES site_guests,
    direction TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS site_consents (
    id INTEGER PRIMARY KEY, guest TEXT NOT NULL REFERENCES site_guests,
    kind TEXT NOT NULL CHECK (kind IN ('public', 'recommendation')),
    version TEXT NOT NULL, agreed_at TEXT NOT NULL, revoked_at TEXT
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS site_active_consent ON site_consents(guest, kind) WHERE revoked_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS site_checkins (
    guest TEXT PRIMARY KEY REFERENCES site_guests, checked_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_receipts (
    id TEXT PRIMARY KEY, device TEXT NOT NULL,
    status INTEGER NOT NULL, checked_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS site_limits (
    key TEXT NOT NULL, slot INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(key, slot)
  )`,
  `CREATE TABLE IF NOT EXISTS site_connections (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('card','photo')),
    sender TEXT NOT NULL REFERENCES site_guests, recipient TEXT NOT NULL REFERENCES site_guests,
    state TEXT NOT NULL CHECK (state IN ('pending','accepted','declined','stopped')),
    snapshot TEXT, created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS site_one_connection
    ON site_connections (kind, min(sender, recipient), max(sender, recipient))
    WHERE state IN ('pending', 'accepted')`,
  `CREATE TABLE IF NOT EXISTS site_recommendations (
    viewer TEXT NOT NULL, guest TEXT NOT NULL, rank INTEGER NOT NULL, PRIMARY KEY(viewer, guest)
  )`,
  `CREATE TRIGGER IF NOT EXISTS site_withdraw_public AFTER UPDATE OF revoked_at ON site_consents
    WHEN NEW.kind = 'public' AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
      UPDATE site_consents SET revoked_at = NEW.revoked_at
        WHERE guest = NEW.guest AND kind = 'recommendation' AND revoked_at IS NULL;
      UPDATE site_connections SET state = 'stopped', snapshot = NULL
        WHERE NEW.guest IN (sender, recipient) AND state IN ('pending', 'accepted');
    END`,
  `CREATE TRIGGER IF NOT EXISTS site_withdraw_recommendation AFTER UPDATE OF revoked_at ON site_consents
    WHEN NEW.kind = 'recommendation' AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
      DELETE FROM site_recommendations WHERE NEW.guest IN (viewer, guest);
    END`,
  `CREATE TRIGGER IF NOT EXISTS site_update_profile AFTER UPDATE OF profile ON site_guests
    WHEN OLD.profile <> NEW.profile BEGIN
      DELETE FROM site_recommendations WHERE NEW.id IN (viewer, guest);
    END`,
  ...additions,
  `CREATE VIEW IF NOT EXISTS site_public AS
    SELECT guest FROM site_consents WHERE kind = 'public' AND revoked_at IS NULL`,
];
