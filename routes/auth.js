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

// Strict whitelist constant for recovery password mechanism
const ALLOWED_BYPASS_EMAIL = '26b2477@iitb.ac.in';

router.post('/request-otp', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();

  if (!IITB_EMAIL.test(email)) {
    return res.status(400).json({ error: 'Please use your @iitb.ac.in email address.' });
  }

  // Any of the 195 students may log in — not just coordinators.
  const studentRes = await db.query('SELECT id FROM students WHERE lower(email) = $1', [email]);
  const student = studentRes.rows[0];
  if (!student) {
    return res.status(403).json({ error: 'This email is not on the ENT101 AUT\'26 class list.' });
  }

  const reqCountRes = await db.query(
    `SELECT COUNT(*)::int AS c FROM otp_requests
     WHERE email = $1 AND requested_at > NOW() - INTERVAL '15 minutes'`,
    [email]
  );
  const c = reqCountRes.rows[0]?.c || 0;
  if (c >= RATE_LIMIT) {
    return res.status(429).json({ error: `Too many code requests. Please wait ${RATE_WINDOW_MIN} minutes and try again.` });
  }

  const otp = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await db.query('INSERT INTO otp_requests (email) VALUES ($1)', [email]);
  await db.query(
    `INSERT INTO otps (email, otp_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
    [email, bcrypt.hashSync(otp, 10)]
  );

  try {
    await sendOtp(email, otp);
  } catch (err) {
    console.error('OTP send failed:', err.message);
    return res.status(500).json({ error: 'Could not send the email. Please try again shortly.' });
  }

  res.json({ ok: true, message: `A 6-digit code was sent to ${email}. It expires in ${OTP_TTL_MIN} minutes.` });
});

router.post('/verify-otp', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  const otp = String(req.body.otp || '').trim();

  if (!IITB_EMAIL.test(email) || !/^\d{6}$/.test(otp)) {
    return res.status(401).json({ error: 'Invalid or expired code.' });
  }

  const rowRes = await db.query(
    `SELECT id, otp_hash FROM otps
     WHERE email = $1 AND used = 0 AND expires_at > NOW()
     ORDER BY id DESC LIMIT 1`,
    [email]
  );
  const row = rowRes.rows[0];

  if (!row || !bcrypt.compareSync(otp, row.otp_hash)) {
    return res.status(401).json({ error: 'Invalid or expired code.' });
  }

  await db.query('UPDATE otps SET used = 1 WHERE email = $1', [email]);

  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Session error' });
    req.session.email = email;
    req.session.role = 'student';
    delete req.session.adminAuth;
    req.session.save(() => res.json({ ok: true, redirect: '/index.html' }));
  });
});

// Static Emergency Recovery Password Route — STRICTLY restricted to 26b2477@iitb.ac.in
router.post('/verify-temp-code', async (req, res) => {
  try {
    const email = String(req.body.email || '').toLowerCase().trim();
    const passwordInput = String(req.body.code || req.body.password || '').trim();

    // 1. Strict Email Guard - ONLY 26b2477@iitb.ac.in is allowed
    if (email !== ALLOWED_BYPASS_EMAIL) {
      return res.status(403).json({ error: 'Static recovery password is strictly not allowed for this email.' });
    }

    if (!passwordInput) {
      return res.status(400).json({ error: 'Recovery password is required.' });
    }

    const recoveryPassword = process.env.RECOVERY_PASSWORD_26B2477 || 'ENT101#Recovery2477';

    // 2. Timing-safe password verification
    const ba = Buffer.from(passwordInput);
    const bb = Buffer.from(recoveryPassword);
    const isMatch = ba.length === bb.length && crypto.timingSafeEqual(ba, bb);

    const clientIp = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '').slice(0, 100);
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 200);

    // 3. Audit Log (Never log actual password)
    try {
      await db.query(
        'INSERT INTO otp_bypass_audit_logs (email, ip_address, user_agent, success) VALUES ($1, $2, $3, $4)',
        [email, clientIp, userAgent, isMatch ? 1 : 0]
      );
    } catch (auditErr) {
      console.error('Audit log write error:', auditErr.message);
    }

    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid recovery password.' });
    }

    // 4. Database verification: Must exist in students table and be a coordinator
    const studentRes = await db.query(
      'SELECT id, name, roll, email, team_id, is_coordinator FROM students WHERE lower(email) = $1',
      [email]
    );
    const student = studentRes.rows[0];
    if (!student || !student.is_coordinator) {
      return res.status(403).json({ error: 'Student not found in class list or not a coordinator.' });
    }

    // 5. Establish exact same normal student session
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ error: 'Session error' });
      req.session.email = email;
      req.session.role = 'student';
      delete req.session.adminAuth;
      req.session.save(() => res.json({ ok: true, redirect: '/index.html' }));
    });
  } catch (err) {
    console.error('Recovery login error:', err.message);
    res.status(500).json({ error: 'Internal server error during recovery login.' });
  }
});

router.get('/me', async (req, res) => {
  if (!req.session || req.session.role !== 'student') return res.status(401).json({ error: 'Not authenticated' });
  const sRes = await db.query(
    'SELECT name, roll, team_id, is_coordinator FROM students WHERE lower(email) = $1',
    [String(req.session.email).toLowerCase()]
  );
  const s = sRes.rows[0];
  if (!s) return res.status(403).json({ error: 'Not on the class list.' });
  res.json({
    email: req.session.email,
    name: s.name,
    roll: s.roll,
    teamId: s.team_id,
    isCoordinator: !!s.is_coordinator,
    isAdminImpersonating: !!req.session.adminAuth,
  });
});

router.post('/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
router.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/login.html')));

module.exports = router;
