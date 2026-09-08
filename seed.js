require('dotenv').config();
const fs = require('fs');
const path = require('path');
const db = require('./db');

const csvPath = process.env.CSV_PATH || path.join(__dirname, "ENT101 AUT'26 Teams - Sheet1.csv");

// Minimal RFC4180-ish line splitter (handles quoted fields containing commas).
function splitCsvLine(line) {
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const cleanRoll = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
const emailOf = (roll) => `${roll.toLowerCase()}@iitb.ac.in`;

if (!fs.existsSync(csvPath)) {
  console.error(`CSV not found at: ${csvPath}\nSet CSV_PATH in .env`);
  process.exit(1);
}

const lines = fs.readFileSync(csvPath, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
const rows = lines.slice(1); // drop header

const insertTeamQuery = `
  INSERT INTO teams (id, team_name, ta_poc, coordinator_name, coordinator_roll, coordinator_email)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT(id) DO UPDATE SET
    team_name = EXCLUDED.team_name,
    coordinator_name = EXCLUDED.coordinator_name,
    coordinator_roll = EXCLUDED.coordinator_roll,
    coordinator_email = EXCLUDED.coordinator_email
`; // ta_poc deliberately not overwritten — assignments made later survive a re-seed

const insertStudentQuery = `
  INSERT INTO students (name, roll, email, team_id, is_coordinator, slot)
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT(roll) DO UPDATE SET
    name = EXCLUDED.name, email = EXCLUDED.email,
    team_id = EXCLUDED.team_id, is_coordinator = EXCLUDED.is_coordinator, slot = EXCLUDED.slot
`;

(async () => {
  try {
    await db.initDb();

    let teamCount = 0, studentCount = 0;
    const warnings = [];
    const seenRoll = new Map();

    const client = await db.getClient();
    try {
      await client.query('BEGIN');

      for (const line of rows) {
        const f = splitCsvLine(line);
        const id = parseInt(f[0], 10);
        if (!Number.isInteger(id)) { warnings.push(`Skipped malformed row: ${line.slice(0, 60)}`); continue; }

        const coordName = f[1];
        const coordRoll = cleanRoll(f[2]);
        if (!coordName || !coordRoll) { warnings.push(`Team ${id}: missing coordinator, skipped`); continue; }

        await client.query(insertTeamQuery, [id, `Team ${id}`, 'Not assigned', coordName, coordRoll, emailOf(coordRoll)]);
        teamCount++;

        // slot 0 = coordinator, slots 1-4 = the other members
        const people = [{ name: coordName, roll: coordRoll, coord: 1, slot: 0 }];
        for (let n = 1; n <= 4; n++) {
          const name = f[1 + n * 2];
          const roll = cleanRoll(f[2 + n * 2]);
          if (name && roll) people.push({ name, roll, coord: 0, slot: n });
          else warnings.push(`Team ${id}: member ${n} missing name or roll number`);
        }

        for (const p of people) {
          if (seenRoll.has(p.roll)) {
            warnings.push(`Roll ${p.roll} appears in team ${seenRoll.get(p.roll)} and team ${id} — kept team ${id}`);
          }
          seenRoll.set(p.roll, id);
          await client.query(insertStudentQuery, [p.name, p.roll, emailOf(p.roll), id, p.coord, p.slot]);
          studentCount++;
        }
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    console.log(`Seeded ${teamCount} teams and ${studentCount} students.`);
    if (warnings.length) {
      console.log(`\n${warnings.length} warning(s):`);
      warnings.forEach((w) => console.log('  - ' + w));
    }
    const t = (await db.query('SELECT COUNT(*)::int c FROM teams')).rows[0].c;
    const s = (await db.query('SELECT COUNT(*)::int c FROM students')).rows[0].c;
    const c = (await db.query('SELECT COUNT(*)::int c FROM students WHERE is_coordinator = 1')).rows[0].c;
    console.log(`\nIn DB: ${t} teams, ${s} students, ${c} coordinators.`);
    process.exit(0);
  } catch (err) {
    console.error('Seeding failed:', err);
    process.exit(1);
  }
})();
