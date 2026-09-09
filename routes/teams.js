const express = require('express');
const db = require('../db');
const requireStudent = require('../middleware/requireStudent');
const { buildTeamsView } = require('../lib/teamsView');

const router = express.Router();

// Visible to all 195 students: every team, its members, and its TA POC.
router.get('/teams', requireStudent, async (req, res) => {
  const meRes = await db.query(
    'SELECT team_id, is_coordinator, phone FROM students WHERE lower(email) = $1',
    [String(req.session.email).toLowerCase()]
  );
  const me = meRes.rows[0];
  if (!me) return res.status(403).json({ error: 'Not on the class list.' });

  res.json(await buildTeamsView(me));
});

module.exports = router;
