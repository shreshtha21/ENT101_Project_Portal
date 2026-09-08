const express = require('express');
const db = require('../db');
const requireStudent = require('../middleware/requireStudent');

const router = express.Router();

function membersOf(teamId) {
  return db.prepare(
    'SELECT name, roll, is_coordinator FROM students WHERE team_id = ? ORDER BY slot'
  ).all(teamId).map((m) => ({ name: m.name, roll: m.roll, coordinator: !!m.is_coordinator }));
}

// Visible to all 195 students: every team, its members, and its TA POC.
router.get('/teams', requireStudent, (req, res) => {
  const me = db.prepare('SELECT team_id, is_coordinator FROM students WHERE lower(email) = ?')
    .get(String(req.session.email).toLowerCase());
  if (!me) return res.status(403).json({ error: 'Not on the class list.' });

  const teams = db.prepare(`
    SELECT t.id, t.team_name, t.ta_poc, t.coordinator_name, t.coordinator_roll,
           CASE WHEN r.id IS NULL THEN 0 ELSE 1 END AS submitted
    FROM teams t LEFT JOIN responses r ON r.team_id = t.id
    ORDER BY t.id
  `).all();

  const byTeam = {};
  for (const m of db.prepare('SELECT team_id, name, roll, is_coordinator FROM students ORDER BY team_id, slot').all()) {
    (byTeam[m.team_id] ||= []).push({ name: m.name, roll: m.roll, coordinator: !!m.is_coordinator });
  }

  res.json({
    me: { teamId: me.team_id, isCoordinator: !!me.is_coordinator },
    teams: teams.map((t) => ({
      id: t.id,
      team_name: t.team_name,
      ta_poc: t.ta_poc,
      coordinator_name: t.coordinator_name,
      coordinator_roll: t.coordinator_roll,
      members: byTeam[t.id] || [],
      submitted: !!t.submitted,
      isMyTeam: t.id === me.team_id,
      // Submit rights are decided server-side; the UI only mirrors this flag.
      canSubmit: t.id === me.team_id && !!me.is_coordinator,
    })),
  });
});

module.exports = router;
