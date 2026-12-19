// language: JavaScript, file: db.js, runtime: Node 22+ (node:sqlite), target: VNHAX verify system
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'verify.db'));

db.exec(`
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS settings (
  guild_id TEXT PRIMARY KEY,
  member_role_id TEXT,
  verify_channel_id TEXT,
  backup_guild_id TEXT,
  require_captcha INTEGER NOT NULL DEFAULT 1,
  min_account_age_days INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS accounts (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  username TEXT,
  global_name TEXT,
  email TEXT,
  avatar TEXT,
  access_token TEXT NOT NULL,
  refresh_token TEXT,
  token_expires_at INTEGER NOT NULL,
  verified_at INTEGER NOT NULL,
  last_pull_at INTEGER,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  guild_id TEXT,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  username TEXT,
  avatar TEXT,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS captchas (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  answer TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
`);

// migrate older verify.db files that predate the unverified role column
const setting_columns = db.prepare('PRAGMA table_info(settings)').all().map((c) => c.name);
if (!setting_columns.includes('unverified_role_id')) {
  db.exec('ALTER TABLE settings ADD COLUMN unverified_role_id TEXT');
}

// ---------- settings ----------

function default_settings(guild_id) {
  return {
    guild_id,
    member_role_id: null,
    unverified_role_id: null,
    verify_channel_id: null,
    backup_guild_id: null,
    require_captcha: 0,
    min_account_age_days: 0,
  };
}

function get_settings(guild_id) {
  const row = db.prepare('SELECT * FROM settings WHERE guild_id = ?').get(guild_id);
  return row ?? default_settings(guild_id);
}

function save_settings(s) {
  db.prepare(`
    INSERT INTO settings (guild_id, member_role_id, unverified_role_id, verify_channel_id, backup_guild_id, require_captcha, min_account_age_days, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      member_role_id = excluded.member_role_id,
      unverified_role_id = excluded.unverified_role_id,
      verify_channel_id = excluded.verify_channel_id,
      backup_guild_id = excluded.backup_guild_id,
      require_captcha = excluded.require_captcha,
      min_account_age_days = excluded.min_account_age_days,
      updated_at = excluded.updated_at
  `).run(
    s.guild_id,
    s.member_role_id || null,
    s.unverified_role_id || null,
    s.verify_channel_id || null,
    s.backup_guild_id || null,
    s.require_captcha ? 1 : 0,
    Math.max(0, Number(s.min_account_age_days) || 0),
    Date.now(),
  );
}

// ---------- accounts ----------

function upsert_account(a) {
  db.prepare(`
    INSERT INTO accounts (guild_id, user_id, username, global_name, email, avatar, access_token, refresh_token, token_expires_at, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, user_id) DO UPDATE SET
      username = excluded.username,
      global_name = excluded.global_name,
      email = excluded.email,
      avatar = excluded.avatar,
      access_token = excluded.access_token,
      refresh_token = excluded.refresh_token,
      token_expires_at = excluded.token_expires_at,
      verified_at = excluded.verified_at
  `).run(
    a.guild_id,
    a.user_id,
    a.username ?? null,
    a.global_name ?? null,
    a.email ?? null,
    a.avatar ?? null,
    a.access_token,
    a.refresh_token ?? null,
    a.token_expires_at,
    a.verified_at ?? Date.now(),
  );
}

function get_account(guild_id, user_id) {
  return db.prepare('SELECT * FROM accounts WHERE guild_id = ? AND user_id = ?').get(guild_id, user_id) ?? null;
}

function list_accounts(guild_id) {
  return db.prepare('SELECT * FROM accounts WHERE guild_id = ? ORDER BY verified_at DESC').all(guild_id);
}

function list_oldest_pulled(guild_id, limit = 25) {
  return db.prepare(`
    SELECT * FROM accounts WHERE guild_id = ?
    ORDER BY COALESCE(last_pull_at, 0) ASC, verified_at DESC LIMIT ?
  `).all(guild_id, limit);
}

function count_accounts(guild_id) {
  return db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE guild_id = ?').get(guild_id)?.n ?? 0;
}

function update_tokens(guild_id, user_id, access_token, refresh_token, token_expires_at) {
  db.prepare(`
    UPDATE accounts SET access_token = ?, refresh_token = ?, token_expires_at = ?
    WHERE guild_id = ? AND user_id = ?
  `).run(access_token, refresh_token, token_expires_at, guild_id, user_id);
}

function mark_pull(guild_id, user_id) {
  db.prepare('UPDATE accounts SET last_pull_at = ? WHERE guild_id = ? AND user_id = ?').run(Date.now(), guild_id, user_id);
}

function delete_account(guild_id, user_id) {
  db.prepare('DELETE FROM accounts WHERE guild_id = ? AND user_id = ?').run(guild_id, user_id);
}

// ---------- oauth states ----------

function create_state(state, kind, guild_id, ttl_ms = 10 * 60_000) {
  db.prepare('DELETE FROM oauth_states WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO oauth_states (state, kind, guild_id, expires_at) VALUES (?, ?, ?, ?)')
    .run(state, kind, guild_id ?? null, Date.now() + ttl_ms);
}

function pop_state(state) {
  const row = db.prepare('SELECT * FROM oauth_states WHERE state = ?').get(state);
  if (!row) return null;
  db.prepare('DELETE FROM oauth_states WHERE state = ?').run(state);
  if (row.expires_at < Date.now()) return null;
  return row;
}

// ---------- sessions ----------

function create_session(sid, user_id, username, avatar, ttl_ms = 7 * 24 * 60 * 60_000) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions (sid, user_id, username, avatar, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(sid, user_id, username ?? null, avatar ?? null, Date.now() + ttl_ms);
}

function get_session(sid) {
  const row = db.prepare('SELECT * FROM sessions WHERE sid = ?').get(sid);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
    return null;
  }
  return row;
}

function delete_session(sid) {
  db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
}

// ---------- captchas ----------

function create_captcha(id, guild_id, answer, ttl_ms = 5 * 60_000) {
  db.prepare('DELETE FROM captchas WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO captchas (id, guild_id, answer, expires_at) VALUES (?, ?, ?, ?)')
    .run(id, guild_id, answer.toLowerCase(), Date.now() + ttl_ms);
}

function check_captcha(id, guild_id, answer) {
  const row = db.prepare('SELECT * FROM captchas WHERE id = ?').get(id);
  if (!row) return false;
  db.prepare('DELETE FROM captchas WHERE id = ?').run(id);
  if (row.guild_id !== guild_id || row.expires_at < Date.now()) return false;
  return row.answer === String(answer ?? '').trim().toLowerCase();
}

module.exports = {
  get_settings,
  save_settings,
  upsert_account,
  get_account,
  list_accounts,
  list_oldest_pulled,
  count_accounts,
  update_tokens,
  mark_pull,
  delete_account,
  create_state,
  pop_state,
  create_session,
  get_session,
  delete_session,
  create_captcha,
  check_captcha,
};
