const { Pool } = require('pg');

let connectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/ent101_portal';

const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');

if (isLocal) {
  // For local development, remove sslmode from URL so local Postgres works without SSL
  connectionString = connectionString.replace(/([?&])sslmode=[^&]*/, '');
} else if (connectionString.includes('sslmode=require')) {
  // Normalize sslmode=require to sslmode=verify-full to suppress pg v9 deprecation warnings
  connectionString = connectionString.replace('sslmode=require', 'sslmode=verify-full');
}

const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

async function query(text, params) {
  return await pool.query(text, params);
}

async function getClient() {
  return await pool.connect();
}

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS teams (
      id                INTEGER PRIMARY KEY,
      team_name         TEXT NOT NULL,
      ta_poc            TEXT NOT NULL DEFAULT 'Not assigned',
      coordinator_name  TEXT NOT NULL,
      coordinator_roll  TEXT NOT NULL,
      coordinator_email TEXT NOT NULL UNIQUE,
      created_at        TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS students (
      id             SERIAL PRIMARY KEY,
      name           TEXT NOT NULL,
      roll           TEXT NOT NULL UNIQUE,
      email          TEXT NOT NULL UNIQUE,
      team_id        INTEGER NOT NULL REFERENCES teams(id),
      is_coordinator INTEGER NOT NULL DEFAULT 0,
      slot           INTEGER NOT NULL,
      phone          TEXT NOT NULL DEFAULT ''
    );

    -- Added after the first deploy: coordinators must supply a contact number.
    ALTER TABLE students ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';

    CREATE INDEX IF NOT EXISTS idx_students_team ON students(team_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_one_coordinator_per_team
      ON students(team_id) WHERE is_coordinator = 1;

    CREATE TABLE IF NOT EXISTS otps (
      id         SERIAL PRIMARY KEY,
      email      TEXT NOT NULL,
      otp_hash   TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used       INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_otps_email ON otps(email);

    CREATE TABLE IF NOT EXISTS otp_requests (
      id           SERIAL PRIMARY KEY,
      email        TEXT NOT NULL,
      requested_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_otp_req_email ON otp_requests(email);

    CREATE TABLE IF NOT EXISTS responses (
      id                SERIAL PRIMARY KEY,
      team_id           INTEGER NOT NULL UNIQUE REFERENCES teams(id),
      submitted_by_roll TEXT NOT NULL,
      preferences_json  TEXT NOT NULL DEFAULT '{}',
      submitted_at      TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
      updated_at        TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      sid    VARCHAR NOT NULL COLLATE "default" PRIMARY KEY,
      sess   JSON NOT NULL,
      expire TIMESTAMP(6) NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions(expire);
  `);
}

module.exports = {
  pool,
  query,
  getClient,
  initDb,
};
