const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const requireAdmin = require('../middleware/requireAdmin');
const { buildTeamsView } = require('../lib/teamsView');

const router = express.Router();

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
    req.session.save(() => res.json({ ok: true, redirect: '/admin.html' }));
  });
});

async function allRows() {
  const membersRes = await db.query('SELECT team_id, name, roll, phone, is_coordinator FROM students ORDER BY team_id, slot');
  const members = {};
  const coordPhone = {};
  for (const m of membersRes.rows) {
    (members[m.team_id] ||= []).push({ name: m.name, roll: m.roll, coordinator: !!m.is_coordinator });
    if (m.is_coordinator) coordPhone[m.team_id] = m.phone || '';
  }

  const teamsRes = await db.query(`
    SELECT t.id AS team_id, t.team_name, t.ta_poc,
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
      coordinator_name: t.coordinator_name,
      coordinator_roll: t.coordinator_roll,
      coordinator_email: t.coordinator_email,
      coordinator_phone: coordPhone[t.team_id] || '',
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

// Assign / change a team's TA POC.
router.post('/api/teams/:id/ta', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const ta = String(req.body.ta_poc == null ? '' : req.body.ta_poc).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid team id' });
  const r = await db.query('UPDATE teams SET ta_poc = $1 WHERE id = $2', [ta || 'Not assigned', id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Team not found' });
  res.json({ ok: true, ta_poc: ta || 'Not assigned' });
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
    phones: rows.filter((r) => r.coordinator_phone).length,
    rows,
  });
});

router.get('/api/export.csv', requireAdmin, async (req, res) => {
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = [
    'Team ID', 'Team Name', 'TA POC', 'Coordinator Name', 'Coordinator Roll', 'Coordinator Email', 'Coordinator Phone',
    'Members', 'Submitted', 'Preference 1', 'Reason 1', 'Preference 2', 'Reason 2',
    'Preference 3', 'Reason 3', 'Submitted By', 'Submitted At (UTC)', 'Updated At (UTC)',
  ];
  const lines = [header.map(q).join(',')];
  const rows = await allRows();
  for (const r of rows) {
    lines.push([
      r.team_id, r.team_name, r.ta_poc, r.coordinator_name, r.coordinator_roll, r.coordinator_email, r.coordinator_phone,
      r.members.map((m) => `${m.name} (${m.roll})${m.coordinator ? ' [coordinator]' : ''}`).join('; '),
      r.submitted ? 'Yes' : 'No',
      r.preference1, r.reason1, r.preference2, r.reason2, r.preference3, r.reason3,
      r.submitted_by_roll, r.submitted_at, r.updated_at,
    ].map(q).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ent101-startup-preferences.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

// ---------------------------------------------------------------------------
// Student view — the full class list, coordinators and team members alike.
// ---------------------------------------------------------------------------

async function allStudents() {
  const r = await db.query(`
    SELECT s.id, s.name, s.roll, s.email, s.phone, s.slot, s.is_coordinator,
           t.id AS team_id, t.team_name, t.ta_poc,
           CASE WHEN resp.id IS NULL THEN 0 ELSE 1 END AS team_submitted
    FROM students s
    JOIN teams t ON t.id = s.team_id
    LEFT JOIN responses resp ON resp.team_id = s.team_id
    ORDER BY s.team_id, s.slot
  `);
  return r.rows.map((s) => ({
    id: s.id,
    name: s.name,
    roll: s.roll,
    email: s.email,
    phone: s.phone || '',
    team_id: s.team_id,
    team_name: s.team_name,
    ta_poc: s.ta_poc,
    role: s.is_coordinator ? 'coordinator' : 'member',
    team_submitted: Number(s.team_submitted) === 1,
  }));
}

router.get('/api/students', requireAdmin, async (req, res) => {
  const students = await allStudents();
  res.json({
    total: students.length,
    coordinators: students.filter((s) => s.role === 'coordinator').length,
    members: students.filter((s) => s.role === 'member').length,
    withPhone: students.filter((s) => s.phone).length,
    students,
  });
});

router.get('/api/students.csv', requireAdmin, async (req, res) => {
  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = ['Name', 'Roll', 'Email', 'Phone', 'Team ID', 'Team Name', 'Role', 'TA POC', 'Team Submitted'];
  const lines = [header.map(q).join(',')];
  for (const s of await allStudents()) {
    lines.push([
      s.name, s.roll, s.email, s.phone, s.team_id, s.team_name, s.role, s.ta_poc,
      s.team_submitted ? 'Yes' : 'No',
    ].map(q).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ent101-students.csv"');
  res.send('\uFEFF' + lines.join('\r\n'));
});

// ---------------------------------------------------------------------------
// View-as-student preview — renders the student portal from one student's seat.
// Read-only: this returns data only, and never grants an admin submit rights.
// ---------------------------------------------------------------------------

router.get('/api/preview/:roll', requireAdmin, async (req, res) => {
  const roll = String(req.params.roll || '').replace(/\s+/g, '').toUpperCase();
  const sRes = await db.query(
    'SELECT id, name, roll, email, phone, team_id, is_coordinator FROM students WHERE upper(roll) = $1',
    [roll]
  );
  const student = sRes.rows[0];
  if (!student) return res.status(404).json({ error: 'Student not found' });

  const view = await buildTeamsView(student);

  // Their team's form as they would see it. Every student can read their own
  // team's submission now, so this is shown for members too — with canEdit
  // false, matching the locked form they actually get.
  const rowRes = await db.query(
    'SELECT preferences_json, submitted_by_roll, submitted_at, updated_at FROM responses WHERE team_id = $1',
    [student.team_id]
  );
  const row = rowRes.rows[0];
  const coordRes = await db.query(
    'SELECT phone FROM students WHERE team_id = $1 AND is_coordinator = 1',
    [student.team_id]
  );
  const form = {
    canEdit: !!student.is_coordinator,
    phone: (coordRes.rows[0] && coordRes.rows[0].phone) || '',
    response: row
      ? {
          ...JSON.parse(row.preferences_json),
          submitted_by_roll: row.submitted_by_roll,
          submitted_at: row.submitted_at,
          updated_at: row.updated_at,
        }
      : null,
  };

  res.json({
    student: {
      name: student.name,
      roll: student.roll,
      email: student.email,
      phone: student.phone || '',
      role: student.is_coordinator ? 'coordinator' : 'member',
    },
    ...view,
    form,
  });
});

router.get('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin-login.html'));
});

module.exports = router;
