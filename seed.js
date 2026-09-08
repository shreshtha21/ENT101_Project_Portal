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

const insertTeam = db.prepare(`
  INSERT INTO teams (id, team_name, ta_poc, coordinator_name, coordinator_roll, coordinator_email)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    team_name = excluded.team_name,
    coordinator_name = excluded.coordinator_name,
    coordinator_roll = excluded.coordinator_roll,
    coordinator_email = excluded.coordinator_email
`); // ta_poc deliberately not overwritten — assignments made later survive a re-seed

const insertStudent = db.prepare(`
  INSERT INTO students (name, roll, email, team_id, is_coordinator, slot)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(roll) DO UPDATE SET
    name = excluded.name, email = excluded.email,
    team_id = excluded.team_id, is_coordinator = excluded.is_coordinator, slot = excluded.slot
`);

let teamCount = 0, studentCount = 0;
const warnings = [];
const seenRoll = new Map();

db.transaction(() => {
  for (const line of rows) {
    const f = splitCsvLine(line);
    const id = parseInt(f[0], 10);
    if (!Number.isInteger(id)) { warnings.push(`Skipped malformed row: ${line.slice(0, 60)}`); continue; }

    const coordName = f[1];
    const coordRoll = cleanRoll(f[2]);
    if (!coordName || !coordRoll) { warnings.push(`Team ${id}: missing coordinator, skipped`); continue; }

    insertTeam.run(id, `Team ${id}`, 'Not assigned', coordName, coordRoll, emailOf(coordRoll));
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
      insertStudent.run(p.name, p.roll, emailOf(p.roll), id, p.coord, p.slot);
      studentCount++;
    }
  }
})();

console.log(`Seeded ${teamCount} teams and ${studentCount} students.`);
if (warnings.length) {
  console.log(`\n${warnings.length} warning(s):`);
  warnings.forEach((w) => console.log('  - ' + w));
}
const t = db.prepare('SELECT COUNT(*) c FROM teams').get().c;
const s = db.prepare('SELECT COUNT(*) c FROM students').get().c;
const c = db.prepare('SELECT COUNT(*) c FROM students WHERE is_coordinator = 1').get().c;
console.log(`\nIn DB: ${t} teams, ${s} students, ${c} coordinators.`);
