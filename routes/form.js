const express = require('express');
const db = require('../db');
const requireStudent = require('../middleware/requireStudent');
const requireCoordinator = require('../middleware/requireCoordinator');

const router = express.Router();

const MAX_LEN = 200;
const MAX_NOTE = 1000;
const normalize = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

async function teamPayload(teamId) {
  const tRes = await db.query('SELECT id, team_name, ta_poc, coordinator_name, coordinator_roll FROM teams WHERE id = $1', [teamId]);
  const t = tRes.rows[0];
  if (!t) return {};
  const mRes = await db.query('SELECT name, roll, is_coordinator FROM students WHERE team_id = $1 ORDER BY slot', [teamId]);
  return { ...t, members: mRes.rows.map((m) => ({ name: m.name, roll: m.roll, coordinator: !!m.is_coordinator })) };
}

// Only the team's coordinator may open the form.
router.get('/teams/:id/form', requireStudent, requireCoordinator, async (req, res) => {
  const rowRes = await db.query('SELECT preferences_json, submitted_at, updated_at FROM responses WHERE team_id = $1', [req.teamId]);
  const row = rowRes.rows[0];
  const team = await teamPayload(req.teamId);
  res.json({
    team,
    response: row
      ? { ...JSON.parse(row.preferences_json), submitted_at: row.submitted_at, updated_at: row.updated_at }
      : null,
  });
});

// Only the team's coordinator may submit or edit. Stored against the team, not the student.
router.post('/teams/:id/form', requireStudent, requireCoordinator, async (req, res) => {
  const prefs = [1, 2, 3].map((n) => normalize(req.body[`preference${n}`], MAX_LEN));
  const notes = [1, 2, 3].map((n) => normalize(req.body[`reason${n}`], MAX_NOTE));

  for (let i = 0; i < 3; i++) {
    if (!prefs[i]) return res.status(400).json({ error: `Preference ${i + 1} is required.` });
  }
  if (new Set(prefs.map((p) => p.toLowerCase())).size !== 3) {
    return res.status(400).json({ error: 'The three preferences must be different startups.' });
  }

  const payload = JSON.stringify({
    preference1: prefs[0], reason1: notes[0],
    preference2: prefs[1], reason2: notes[1],
    preference3: prefs[2], reason3: notes[2],
  });

  const existingRes = await db.query('SELECT id FROM responses WHERE team_id = $1', [req.teamId]);
  const existing = existingRes.rows[0];

  if (existing) {
    await db.query(
      `UPDATE responses SET preferences_json = $1, submitted_by_roll = $2, updated_at = NOW() WHERE team_id = $3`,
      [payload, req.student.roll, req.teamId]
    );
  } else {
    await db.query(
      'INSERT INTO responses (team_id, submitted_by_roll, preferences_json) VALUES ($1, $2, $3)',
      [req.teamId, req.student.roll, payload]
    );
  }
  res.json({ ok: true, updated: !!existing });
});

// Read-only team detail — any logged-in student may view any team.
router.get('/teams/:id', requireStudent, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid team id' });
  const team = await teamPayload(id);
  if (!team.id) return res.status(404).json({ error: 'Team not found' });
  const submittedRes = await db.query('SELECT id FROM responses WHERE team_id = $1', [id]);
  res.json({ team, submitted: submittedRes.rows.length > 0 });
});

router.get('/startups', requireStudent, (req, res) => {
  let list = [];
  try { list = require('../startups.json'); } catch (_) {}
  res.json(Array.isArray(list) ? list : []);
});

module.exports = router;
