const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite'); // built into Node >= 22.5 — no native build step

const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const sqlite = new DatabaseSync(path.join(dataDir, 'portal.db'));
sqlite.exec('PRAGMA journal_mode = WAL');
sqlite.exec('PRAGMA foreign_keys = ON');

sqlite.exec(`
CREATE TABLE IF NOT EXISTS teams (
  id                INTEGER PRIMARY KEY,
  team_name         TEXT NOT NULL,
  ta_poc            TEXT NOT NULL DEFAULT 'Not assigned',
  coordinator_name  TEXT NOT NULL,
  coordinator_roll  TEXT NOT NULL,
  coordinator_email TEXT NOT NULL UNIQUE,
  created_at TEXT DEFAULT (datetime('now'))
);

-- One row per student (all 195). is_coordinator drives submit permission.
CREATE TABLE IF NOT EXISTS students (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  roll           TEXT NOT NULL UNIQUE,
  email          TEXT NOT NULL UNIQUE,
  team_id        INTEGER NOT NULL,
  is_coordinator INTEGER NOT NULL DEFAULT 0,
  slot           INTEGER NOT NULL,
  FOREIGN KEY (team_id) REFERENCES teams(id)
);
CREATE INDEX IF NOT EXISTS idx_students_team ON students(team_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_coordinator_per_team
  ON students(team_id) WHERE is_coordinator = 1;

CREATE TABLE IF NOT EXISTS otps (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT NOT NULL,
  otp_hash   TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_otps_email ON otps(email);

CREATE TABLE IF NOT EXISTS otp_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  email        TEXT NOT NULL,
  requested_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_otp_req_email ON otp_requests(email);

-- One final response per team (UNIQUE team_id). Editing updates this row in place.
CREATE TABLE IF NOT EXISTS responses (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id           INTEGER NOT NULL UNIQUE,
  submitted_by_roll TEXT NOT NULL,
  preferences_json  TEXT NOT NULL DEFAULT '{}',
  submitted_at      TEXT DEFAULT (datetime('now')),
  updated_at        TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (team_id) REFERENCES teams(id)
);

CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT PRIMARY KEY,
  data       TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
`);

// node:sqlite returns integers as BigInt in run() results; normalise to Number.
function prepare(sql) {
  const stmt = sqlite.prepare(sql);
  return {
    run: (...args) => {
      const r = stmt.run(...args);
      return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
    },
    get: (...args) => stmt.get(...args),
    all: (...args) => stmt.all(...args),
  };
}

module.exports = {
  prepare,
  exec: (sql) => sqlite.exec(sql),
  transaction: (fn) => (...args) => {
    sqlite.exec('BEGIN');
    try { const out = fn(...args); sqlite.exec('COMMIT'); return out; }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
  },
};
