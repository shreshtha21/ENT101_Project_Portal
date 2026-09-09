const db = require('../db');

// logged-in email -> student record -> their team -> is_coordinator
// Nothing here reads the request body or any client-supplied identity.
module.exports = async function requireCoordinator(req, res, next) {
  try {
    const teamId = parseInt(req.params.id, 10);
    if (!Number.isInteger(teamId)) return res.status(400).json({ error: 'Invalid team id' });

    const teamRes = await db.query('SELECT id FROM teams WHERE id = $1', [teamId]);
    const team = teamRes.rows[0];
    if (!team) return res.status(404).json({ error: 'Team not found' });

    const studentRes = await db.query(
      'SELECT id, name, roll, phone, team_id, is_coordinator FROM students WHERE lower(email) = $1',
      [String(req.session.email || '').toLowerCase().trim()]
    );
    const student = studentRes.rows[0];

    if (!student) return res.status(403).json({ error: 'You are not on the ENT101 class list.' });

    if (student.team_id !== teamId) {
      return res.status(403).json({ error: 'You are not a member of this team.' });
    }
    if (!student.is_coordinator) {
      return res.status(403).json({ error: 'Only your team coordinator can submit the startup preferences.' });
    }

    req.student = student;
    req.teamId = teamId;
    next();
  } catch (err) {
    next(err);
  }
};
