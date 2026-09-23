const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db');
const requireAdmin = require('../middleware/requireAdmin');

const router = express.Router();

const ALLOWED_BYPASS_EMAIL = '26b2477@iitb.ac.in';

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  const okUser = safeEqual(username || '', process.env.ADMIN_USERNAME || '');
  const okPass = safeEqual(password || '', process.env.ADMIN_PASSWORD || '');
  if (!okUser || !okPass) return res.status(401).json({ error: 'Invalid credentials.' });

  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Session error' });
    req.session.role = 'admin';
    req.session.email = 'admin';
    delete req.session.adminAuth;
    req.session.save(() => res.json({ ok: true, redirect: '/admin.html' }));
  });
});

// Admin preview as any student (coordinator or non-coordinator)
router.post('/impersonate', requireAdmin, async (req, res) => {
  const identifier = String(req.body.email || req.body.roll || '').toLowerCase().trim();
  if (!identifier) return res.status(400).json({ error: 'Student email or roll is required.' });

  const studentRes = await db.query(
    'SELECT name, roll, email, team_id, is_coordinator FROM students WHERE lower(email) = $1 OR upper(roll) = upper($1)',
    [identifier]
  );
  const student = studentRes.rows[0];
  if (!student) return res.status(404).json({ error: 'Student not found in class list.' });

  req.session.role = 'student';
  req.session.email = student.email;
  req.session.adminAuth = true;
  req.session.save(() => res.json({ ok: true, redirect: '/index.html' }));
});

// Exit preview mode and return to admin console
router.get('/exit-preview', (req, res) => {
  if (req.session) {
    req.session.role = 'admin';
    req.session.email = 'admin';
    delete req.session.adminAuth;
    return req.session.save(() => res.redirect('/admin.html'));
  }
  res.redirect('/admin-login.html');
});
router.post('/exit-preview', (req, res) => {
  if (req.session) {
    req.session.role = 'admin';
    req.session.email = 'admin';
    delete req.session.adminAuth;
    return req.session.save(() => res.json({ ok: true, redirect: '/admin.html' }));
  }
  res.json({ ok: true, redirect: '/admin-login.html' });
});

// Static Emergency Access Password Audit & Status for 26b2477@iitb.ac.in
router.get('/api/bypass-status', requireAdmin, async (req, res) => {
  const studentRes = await db.query(
    'SELECT name, roll, email, is_coordinator FROM students WHERE lower(email) = $1',
    [ALLOWED_BYPASS_EMAIL]
  );
  const student = studentRes.rows[0];

  const logsRes = await db.query(
    'SELECT used_at, ip_address, user_agent, success FROM otp_bypass_audit_logs WHERE lower(email) = $1 ORDER BY id DESC LIMIT 15',
    [ALLOWED_BYPASS_EMAIL]
  );

  res.json({
    targetEmail: ALLOWED_BYPASS_EMAIL,
    studentFound: !!student,
    studentName: student ? student.name : '',
    studentRoll: student ? student.roll : '',
    isCoordinator: student ? !!student.is_coordinator : false,
    auditLogs: logsRes.rows,
  });
});

async function allRows() {
  const membersRes = await db.query('SELECT team_id, name, roll, email, is_coordinator FROM students ORDER BY team_id, slot');
  const members = {};
  for (const m of membersRes.rows) {
    (members[m.team_id] ||= []).push({ name: m.name, roll: m.roll, email: m.email, coordinator: !!m.is_coordinator });
  }

  const teamsRes = await db.query(`
    SELECT t.id AS team_id, t.team_name, t.ta_poc, t.allotted_startup,
           t.coordinator_name, t.coordinator_roll, t.coordinator_email,
           r.preferences_json, r.submitted_by_roll, r.submitted_at, r.updated_at
    FROM teams t LEFT JOIN responses r ON r.team_id = t.id
    ORDER BY t.id
  `);

  return teamsRes.rows.map((t) => {
    const p = t.preferences_json ? JSON.parse(t.preferences_json) : {};
    return {
      team_id: t.team_id,
      team_name: t.team_name,
      ta_poc: t.ta_poc,
      allotted_startup: t.allotted_startup || '',
      coordinator_name: t.coordinator_name,
      coordinator_roll: t.coordinator_roll,
      coordinator_email: t.coordinator_email,
      members: members[t.team_id] || [],
      submitted: !!t.submitted_at,
      submitted_by_roll: t.submitted_by_roll || '',
      preference1: p.preference1 || '', reason1: p.reason1 || '',
      preference2: p.preference2 || '', reason2: p.reason2 || '',
      preference3: p.preference3 || '', reason3: p.reason3 || '',
      submitted_at: t.submitted_at || '',
      updated_at: t.updated_at || '',
    };
  });
}

// Whether the startup-preference form is open to new/edited submissions.
router.get('/api/settings', requireAdmin, async (req, res) => {
  const closed = (await db.getSetting('submissions_closed')) === '1';
  res.json({ submissionsClosed: closed });
});

router.post('/api/settings/submissions', requireAdmin, async (req, res) => {
  const closed = !!req.body.closed;
  await db.setSetting('submissions_closed', closed ? '1' : '0');
  res.json({ ok: true, submissionsClosed: closed });
});

// Assign / change a team's TA POC.
router.post('/api/teams/:id/ta', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const ta = String(req.body.ta_poc == null ? '' : req.body.ta_poc).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid team id' });
  const r = await db.query('UPDATE teams SET ta_poc = $1 WHERE id = $2', [ta || 'Not assigned', id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Team not found' });
  res.json({ ok: true, ta_poc: ta || 'Not assigned' });
});

// Assign / change a team's final allotted startup.
router.post('/api/teams/:id/startup', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const startup = String(req.body.allotted_startup == null ? '' : req.body.allotted_startup).replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid team id' });
  const r = await db.query('UPDATE teams SET allotted_startup = $1 WHERE id = $2', [startup || null, id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Team not found' });
  res.json({ ok: true, allotted_startup: startup });
});

router.get('/api/responses', requireAdmin, async (req, res) => {
  const rows = await allRows();
  const countRes = await db.query('SELECT COUNT(*)::int AS c FROM students');
  const studentCount = countRes.rows[0]?.c || 0;
  res.json({
    total: rows.length,
    submitted: rows.filter((r) => r.submitted).length,
    students: studentCount,
    taAssigned: rows.filter((r) => r.ta_poc && r.ta_poc !== 'Not assigned').length,
    startupsAllotted: rows.filter((r) => r.allotted_startup).length,
    rows,
  });
});

router.get('/api/export.csv', requireAdmin, async (req, res) => {
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = [
    'Team ID', 'Team Name', 'TA POC', 'Coordinator Name', 'Coordinator Roll', 'Coordinator Email',
    'Members', 'Submitted', 'Preference 1', 'Reason 1', 'Preference 2', 'Reason 2',
    'Preference 3', 'Reason 3', 'Submitted By', 'Submitted At (UTC)', 'Updated At (UTC)', 'Allotted Startup',
  ];
  const lines = [header.map(q).join(',')];
  const rows = await allRows();
  for (const r of rows) {
    lines.push([
      r.team_id, r.team_name, r.ta_poc, r.coordinator_name, r.coordinator_roll, r.coordinator_email,
      r.members.map((m) => `${m.name} (${m.roll})${m.coordinator ? ' [coordinator]' : ''}`).join('; '),
      r.submitted ? 'Yes' : 'No',
      r.preference1, r.reason1, r.preference2, r.reason2, r.preference3, r.reason3,
      r.submitted_by_roll, r.submitted_at, r.updated_at, r.allotted_startup,
    ].map(q).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ent101-startup-preferences.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

router.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin-login.html'));
});

module.exports = router;
