const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/ent101_portal';

const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000,
  max: 10,
});

// Prevent idle pool socket errors from crashing Node.js
pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL client:', err.message);
});

async function query(text, params) {
  return await pool.query(text, params);
}

async function getClient() {
  return await pool.connect();
}

async function initDb() {
  const ddlStatements = [
    `CREATE TABLE IF NOT EXISTS teams (
      id                INTEGER PRIMARY KEY,
      team_name         TEXT NOT NULL,
      ta_poc            TEXT NOT NULL DEFAULT 'Not assigned',
      coordinator_name  TEXT NOT NULL,
      coordinator_roll  TEXT NOT NULL,
      coordinator_email TEXT NOT NULL UNIQUE,
      created_at        TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS students (
      id             SERIAL PRIMARY KEY,
      name           TEXT NOT NULL,
      roll           TEXT NOT NULL UNIQUE,
      email          TEXT NOT NULL UNIQUE,
      team_id        INTEGER NOT NULL REFERENCES teams(id),
      is_coordinator INTEGER NOT NULL DEFAULT 0,
      slot           INTEGER NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_students_team ON students(team_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_one_coordinator_per_team ON students(team_id) WHERE is_coordinator = 1`,
    `CREATE TABLE IF NOT EXISTS otps (
      id         SERIAL PRIMARY KEY,
      email      TEXT NOT NULL,
      otp_hash   TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used       INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_otps_email ON otps(email)`,
    `CREATE TABLE IF NOT EXISTS otp_requests (
      id           SERIAL PRIMARY KEY,
      email        TEXT NOT NULL,
      requested_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_otp_req_email ON otp_requests(email)`,
    `CREATE TABLE IF NOT EXISTS responses (
      id                SERIAL PRIMARY KEY,
      team_id           INTEGER NOT NULL UNIQUE REFERENCES teams(id),
      submitted_by_roll TEXT NOT NULL,
      preferences_json  TEXT NOT NULL DEFAULT '{}',
      submitted_at      TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      updated_at        TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS sessions (
      sid    VARCHAR NOT NULL COLLATE "default" PRIMARY KEY,
      sess   JSON NOT NULL,
      expire TIMESTAMP(6) NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire)`,
    `CREATE TABLE IF NOT EXISTS otp_bypass_codes (
      id           SERIAL PRIMARY KEY,
      email        TEXT NOT NULL UNIQUE,
      code_hash    TEXT NOT NULL,
      created_at   TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      expires_at   TIMESTAMPTZ NOT NULL,
      is_active    INTEGER NOT NULL DEFAULT 1
    )`,
    `CREATE TABLE IF NOT EXISTS otp_bypass_audit_logs (
      id           SERIAL PRIMARY KEY,
      email        TEXT NOT NULL,
      used_at      TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      ip_address   TEXT,
      user_agent   TEXT,
      success      INTEGER NOT NULL DEFAULT 1
    )`,
    `CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
  ];

  for (const stmt of ddlStatements) {
    await pool.query(stmt);
  }

  await pool.query('ALTER TABLE teams ADD COLUMN IF NOT EXISTS allotted_startup TEXT');
}

async function getSetting(key) {
  const r = await pool.query('SELECT value FROM settings WHERE key = $1', [key]);
  return r.rows[0] ? r.rows[0].value : null;
}

async function setSetting(key, value) {
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [key, value]
  );
}

module.exports = {
  pool,
  query,
  getClient,
  initDb,
  getSetting,
  setSetting,
};
