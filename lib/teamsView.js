const db = require('../db');

// The teams list exactly as one student sees it. Used by the student API and by
// the admin "view as student" preview, so both can never drift apart.
async function buildTeamsView(student) {
  const teamsRes = await db.query(`
    SELECT t.id, t.team_name, t.ta_poc, t.allotted_startup, t.coordinator_name, t.coordinator_roll,
           CASE WHEN r.id IS NULL THEN 0 ELSE 1 END AS submitted
    FROM teams t LEFT JOIN responses r ON r.team_id = t.id
    ORDER BY t.id
  `);

  const membersRes = await db.query(
    'SELECT team_id, name, roll, is_coordinator FROM students ORDER BY team_id, slot'
  );
  const byTeam = {};
  for (const m of membersRes.rows) {
    (byTeam[m.team_id] ||= []).push({ name: m.name, roll: m.roll, coordinator: !!m.is_coordinator });
  }

  const submissionsClosed = (await db.getSetting('submissions_closed')) === '1';

  return {
    me: { teamId: student.team_id, isCoordinator: !!student.is_coordinator, phone: student.phone || '' },
    submissionsClosed,
    teams: teamsRes.rows.map((t) => ({
      id: t.id,
      team_name: t.team_name,
      ta_poc: t.ta_poc,
      allotted_startup: t.allotted_startup || '',
      coordinator_name: t.coordinator_name,
      coordinator_roll: t.coordinator_roll,
      members: byTeam[t.id] || [],
      submitted: Number(t.submitted) === 1,
      isMyTeam: t.id === student.team_id,
      // Submit rights are decided server-side; the UI only mirrors this flag.
      canSubmit: t.id === student.team_id && !!student.is_coordinator,
      // Every student may read their own team's submission, coordinator or not.
      canViewResponse: t.id === student.team_id,
    })),
  };
}

module.exports = { buildTeamsView };
