const express = require('express');
const db = require('../db');
const requireStudent = require('../middleware/requireStudent');
const requireCoordinator = require('../middleware/requireCoordinator');

const router = express.Router();

const MAX_LEN = 200;
const MAX_NOTE = 1000;
const normalize = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

function teamPayload(teamId) {
  const t = db.prepare('SELECT id, team_name, ta_poc, coordinator_name, coordinator_roll FROM teams WHERE id = ?').get(teamId);
  const members = db.prepare('SELECT name, roll, is_coordinator FROM students WHERE team_id = ? ORDER BY slot').all(teamId);
  return { ...t, members: members.map((m) => ({ name: m.name, roll: m.roll, coordinator: !!m.is_coordinator })) };
}

// Only the team's coordinator may open the form.
router.get('/teams/:id/form', requireStudent, requireCoordinator, (req, res) => {
  const row = db.prepare('SELECT preferences_json, submitted_at, updated_at FROM responses WHERE team_id = ?')
    .get(req.teamId);
  res.json({
    team: teamPayload(req.teamId),
    response: row
      ? { ...JSON.parse(row.preferences_json), submitted_at: row.submitted_at, updated_at: row.updated_at }
      : null,
  });
});

// Only the team's coordinator may submit or edit. Stored against the team, not the student.
router.post('/teams/:id/form', requireStudent, requireCoordinator, (req, res) => {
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

  const existing = db.prepare('SELECT id FROM responses WHERE team_id = ?').get(req.teamId);
  if (existing) {
    db.prepare(`UPDATE responses SET preferences_json = ?, submitted_by_roll = ?, updated_at = datetime('now') WHERE team_id = ?`)
      .run(payload, req.student.roll, req.teamId);
  } else {
    db.prepare('INSERT INTO responses (team_id, submitted_by_roll, preferences_json) VALUES (?, ?, ?)')
      .run(req.teamId, req.student.roll, payload);
  }
  res.json({ ok: true, updated: !!existing });
});

// Read-only team detail — any logged-in student may view any team.
router.get('/teams/:id', requireStudent, (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid team id' });
  const team = teamPayload(id);
  if (!team.id) return res.status(404).json({ error: 'Team not found' });
  const submitted = !!db.prepare('SELECT id FROM responses WHERE team_id = ?').get(id);
  res.json({ team, submitted });
});

router.get('/startups', requireStudent, (req, res) => {
  let list = [];
  try { list = require('../startups.json'); } catch (_) {}
  res.json(Array.isArray(list) ? list : []);
});

module.exports = router;
