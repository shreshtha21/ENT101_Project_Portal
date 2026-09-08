const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const { sendOtp } = require('../mailer');

const router = express.Router();

const IITB_EMAIL = /^[a-z0-9._%+-]+@iitb\.ac\.in$/i;
const RATE_LIMIT = 3;
const RATE_WINDOW_MIN = 15;
const OTP_TTL_MIN = 10;

router.post('/request-otp', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();

  if (!IITB_EMAIL.test(email)) {
    return res.status(400).json({ error: 'Please use your @iitb.ac.in email address.' });
  }

  // Any of the 195 students may log in — not just coordinators.
  const student = db.prepare('SELECT id FROM students WHERE lower(email) = ?').get(email);
  if (!student) {
    return res.status(403).json({ error: 'This email is not on the ENT101 AUT\'26 class list.' });
  }

  const { c } = db.prepare(
    `SELECT COUNT(*) c FROM otp_requests
     WHERE email = ? AND requested_at > datetime('now', ?)`
  ).get(email, `-${RATE_WINDOW_MIN} minutes`);
  if (c >= RATE_LIMIT) {
    return res.status(429).json({ error: `Too many code requests. Please wait ${RATE_WINDOW_MIN} minutes and try again.` });
  }

  const otp = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  db.prepare('INSERT INTO otp_requests (email) VALUES (?)').run(email);
  db.prepare(`INSERT INTO otps (email, otp_hash, expires_at) VALUES (?, ?, datetime('now', ?))`)
    .run(email, bcrypt.hashSync(otp, 10), `+${OTP_TTL_MIN} minutes`);

  try {
    await sendOtp(email, otp);
  } catch (err) {
    console.error('SMTP send failed:', err.message);
    return res.status(500).json({ error: 'Could not send the email. Please try again shortly.' });
  }

  res.json({ ok: true, message: `A 6-digit code was sent to ${email}. It expires in ${OTP_TTL_MIN} minutes.` });
});

router.post('/verify-otp', (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  const otp = String(req.body.otp || '').trim();

  if (!IITB_EMAIL.test(email) || !/^\d{6}$/.test(otp)) {
    return res.status(401).json({ error: 'Invalid or expired code.' });
  }

  const row = db.prepare(
    `SELECT id, otp_hash FROM otps
     WHERE email = ? AND used = 0 AND expires_at > datetime('now')
     ORDER BY id DESC LIMIT 1`
  ).get(email);

  if (!row || !bcrypt.compareSync(otp, row.otp_hash)) {
    return res.status(401).json({ error: 'Invalid or expired code.' });
  }

  db.prepare('UPDATE otps SET used = 1 WHERE email = ?').run(email);

  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Session error' });
    req.session.email = email;
    req.session.role = 'student';
    req.session.save(() => res.json({ ok: true, redirect: '/index.html' }));
  });
});

router.get('/me', (req, res) => {
  if (!req.session || req.session.role !== 'student') return res.status(401).json({ error: 'Not authenticated' });
  const s = db.prepare(
    'SELECT name, roll, team_id, is_coordinator FROM students WHERE lower(email) = ?'
  ).get(req.session.email);
  if (!s) return res.status(403).json({ error: 'Not on the class list.' });
  res.json({
    email: req.session.email,
    name: s.name,
    roll: s.roll,
    teamId: s.team_id,
    isCoordinator: !!s.is_coordinator,
  });
});

router.post('/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
router.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/login.html')));

module.exports = router;
