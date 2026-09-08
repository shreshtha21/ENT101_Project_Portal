const session = require('express-session');
const db = require('./db');

// Minimal express-session store backed by the same node:sqlite database.
class SqliteStore extends session.Store {
  constructor() {
    super();
    this.getStmt = db.prepare('SELECT data, expires_at FROM sessions WHERE sid = ?');
    this.setStmt = db.prepare('INSERT INTO sessions (sid, data, expires_at) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at');
    this.delStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this.touchStmt = db.prepare('UPDATE sessions SET expires_at = ? WHERE sid = ?');
    this.sweepStmt = db.prepare('DELETE FROM sessions WHERE expires_at < ?');

    this.sweep();
    this.timer = setInterval(() => this.sweep(), 15 * 60 * 1000);
    this.timer.unref();
  }

  sweep() { try { this.sweepStmt.run(Date.now()); } catch (_) {} }

  expiryOf(sess) {
    const ms = (sess && sess.cookie && sess.cookie.maxAge) || 8 * 60 * 60 * 1000;
    return Date.now() + ms;
  }

  get(sid, cb) {
    try {
      const row = this.getStmt.get(sid);
      if (!row) return cb(null, null);
      if (Number(row.expires_at) < Date.now()) { this.delStmt.run(sid); return cb(null, null); }
      cb(null, JSON.parse(row.data));
    } catch (e) { cb(e); }
  }

  set(sid, sess, cb) {
    try { this.setStmt.run(sid, JSON.stringify(sess), this.expiryOf(sess)); cb(null); }
    catch (e) { cb(e); }
  }

  touch(sid, sess, cb) {
    try { this.touchStmt.run(this.expiryOf(sess), sid); cb(null); }
    catch (e) { cb(e); }
  }

  destroy(sid, cb) {
    try { this.delStmt.run(sid); cb(null); }
    catch (e) { cb(e); }
  }
}

module.exports = SqliteStore;
