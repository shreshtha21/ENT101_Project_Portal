// End-to-end cross-check of the ENT101 portal, driven through the real UI.
// Run with the server up on :3000 and DEV_OTP_CONSOLE=1 (OTPs are read from the DB).
const { test, expect } = require('@playwright/test');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../db');

const COORD = { email: '26b1075@iitb.ac.in', name: 'Shreeja Hemant Soyantar', roll: '26B1075' };
const MEMBER = { email: '26b0421@iitb.ac.in', name: 'Yashas Agrawal', roll: '26B0421' };
const OTHER_COORD = { email: '26b3004@iitb.ac.in' }; // Team 2

// Plant a known OTP directly so the test never depends on reading server stdout.
async function plantOtp(email) {
  const otp = '424242';
  await db.query('UPDATE otps SET used = 1 WHERE email = $1', [email]);
  await db.query(
    `INSERT INTO otps (email, otp_hash, expires_at) VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
    [email, bcrypt.hashSync(otp, 10)]
  );
  await db.query('DELETE FROM otp_requests WHERE email = $1', [email]); // keep rate limit out of the way
  return otp;
}

async function login(page, email) {
  await page.goto('/login.html');
  await page.fill('#email', email);
  await page.click('#sendBtn');
  await expect(page.locator('#step2')).toBeVisible();
  const otp = await plantOtp(email); // planted after send, so it is the newest unused row
  await page.fill('#otp', otp);
  await page.click('#verifyBtn');
  await page.waitForURL('**/index.html');
}

// The form guards against losing unsaved edits; let navigation through in tests.
test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => d.accept());
});

test.beforeEach(async () => {
  await db.query('DELETE FROM responses');
  await db.query('DELETE FROM sessions');
  await db.query("UPDATE students SET phone = ''");
});

test('unauthenticated pages redirect to login', async ({ page }) => {
  for (const url of ['/index.html', '/form.html?teamId=1', '/']) {
    await page.goto(url);
    await expect(page).toHaveURL(/login\.html/);
  }
  await page.goto('/admin.html');
  await expect(page).toHaveURL(/admin-login\.html/);
});

test('non-IITB and non-class emails are rejected server-side', async ({ page }) => {
  await page.goto('/login.html');
  await page.fill('#email', 'someone@gmail.com');
  await page.click('#sendBtn');
  await expect(page.locator('#msg')).toContainText('@iitb.ac.in');

  await page.fill('#email', 'randomprof@iitb.ac.in');
  await page.click('#sendBtn');
  await expect(page.locator('#msg')).toContainText('class list');
  await expect(page.locator('#step2')).toBeHidden();
});

test('wrong OTP is refused', async ({ page }) => {
  await page.goto('/login.html');
  await page.fill('#email', COORD.email);
  await plantOtp(COORD.email);
  await page.click('#sendBtn');
  await page.fill('#otp', '000000');
  await page.click('#verifyBtn');
  await expect(page.locator('#msg')).toContainText(/Invalid or expired/i);
  await expect(page).toHaveURL(/login\.html/);
});

test('every student sees all 39 teams, members and TA POC', async ({ page }) => {
  await login(page, MEMBER.email);
  await expect(page.locator('.team')).toHaveCount(39);
  await expect(page.locator('#who')).toContainText(MEMBER.roll);
  const first = page.locator('.team').first();
  await expect(first).toContainText('TA POC:');
  await expect(first).toContainText('Not assigned');
  await expect(first.locator('ul.members li')).toHaveCount(5);
  await expect(first.locator('.tag')).toHaveText('coordinator');
});

test('search filters the grid', async ({ page }) => {
  await login(page, MEMBER.email);
  await page.fill('#q', 'Team 12');
  await expect(page.locator('.team')).toHaveCount(1);
  await page.fill('#q', '26B0421');
  await expect(page.locator('.team')).toHaveCount(1);
  await expect(page.locator('.team').first()).toContainText('Team 1');
  await page.fill('#q', 'zzzznotathing');
  await expect(page.locator('.team')).toHaveCount(0);
});

test('non-coordinator can read the team form but never write to it', async ({ page }) => {
  await login(page, MEMBER.email);
  await expect(page.locator('#banner')).toContainText('Your coordinator');
  await expect(page.locator('#banner')).toContainText(COORD.name);

  // Their own team's card now opens the form instead of being a dead end.
  const mine = page.locator('.team.mine');
  await expect(mine.locator('button')).toBeEnabled();
  await expect(mine.locator('button')).toContainText('form');

  // The form opens, locked: fields are readonly and there is no save button.
  await page.goto('/form.html?teamId=1');
  await expect(page.locator('#form')).toBeVisible();
  await expect(page.locator('#viewOnly')).toContainText('has not submitted');
  await expect(page.locator('#p1')).toHaveAttribute('readonly', '');
  await expect(page.locator('#phone')).toHaveAttribute('readonly', '');
  await expect(page.locator('#save')).toHaveCount(0);

  // A hand-rolled API call from the authenticated page still gets nowhere.
  const status = await page.evaluate(async () => (await fetch('/api/teams/1/form', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preference1: 'X', preference2: 'Y', preference3: 'Z', phone: '9876543210' }),
  })).status);
  expect(status).toBe(403);
  const res = await db.query('SELECT COUNT(*)::int c FROM responses');
  expect(res.rows[0].c).toBe(0);
});

test('a team member sees exactly what their coordinator submitted', async ({ page }) => {
  // The coordinator submits first.
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');
  await page.fill('#phone', '9876543210');
  await page.fill('#p1', 'Zerodha'); await page.fill('#r1', 'fintech');
  await page.fill('#p2', 'Zepto'); await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');
  await page.click('text=Log out');

  // Their teammate reads it back, unchanged and uneditable.
  await login(page, MEMBER.email);
  await expect(page.locator('.team.mine button')).toContainText('View your team');
  await page.locator('.team.mine button').click();
  await page.waitForURL('**/form.html?teamId=1');

  await expect(page.locator('#title')).toContainText('your team');
  await expect(page.locator('#viewOnly')).toContainText('Submitted by your coordinator');
  await expect(page.locator('#viewOnly')).toContainText(COORD.name);
  await expect(page.locator('#p1')).toHaveValue('Zerodha');
  await expect(page.locator('#r1')).toHaveValue('fintech');
  await expect(page.locator('#p2')).toHaveValue('Zepto');
  await expect(page.locator('#p3')).toHaveValue('Ather Energy');
  await expect(page.locator('#phone')).toHaveValue('9876543210');
  await expect(page.locator('#save')).toHaveCount(0);
});

test("a student cannot read another team’s form", async ({ page }) => {
  await login(page, MEMBER.email);            // team 1
  await page.goto('/form.html?teamId=2');
  await expect(page.locator('#title')).toHaveText('Access denied');
  await expect(page.locator('#msg')).toContainText('not a member of this team');
  await expect(page.locator('#form')).toBeHidden();

  const status = await page.evaluate(async () => (await fetch('/api/teams/2/form')).status);
  expect(status).toBe(403);
});

test('coordinator submits three preferences, stored against the team', async ({ page }) => {
  await login(page, COORD.email);
  await expect(page.locator('#banner')).toContainText('You are the coordinator');

  await page.locator('.team.mine button').click();
  await page.waitForURL('**/form.html?teamId=1');
  await expect(page.locator('#title')).toContainText('Team 1');
  await expect(page.locator('#teamInfo')).toContainText('TA POC: Not assigned');

  await page.fill('#phone', '9876543210');
  await page.fill('#p1', 'Zerodha');
  await page.fill('#r1', 'fintech');
  await page.fill('#p2', 'Zepto');
  await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('Preferences saved');

  const res = await db.query('SELECT * FROM responses');
  const row = res.rows[0];
  expect(row.team_id).toBe(1);
  expect(row.submitted_by_roll).toBe(COORD.roll);
  const p = JSON.parse(row.preferences_json);
  expect([p.preference1, p.preference2, p.preference3]).toEqual(['Zerodha', 'Zepto', 'Ather Energy']);
  expect(p.reason1).toBe('fintech');
});

test('editing updates the same row instead of duplicating', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');
  await page.fill('#phone', '9876543210');
  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', 'Zepto'); await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');

  await page.reload();
  await expect(page.locator('#phone')).toHaveValue('9876543210'); // phone persists too
  await expect(page.locator('#p1')).toHaveValue('Zerodha');       // values persist
  await expect(page.locator('#save')).toHaveText('Update preferences');

  await page.fill('#p1', 'Razorpay');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');

  const cRes = await db.query('SELECT COUNT(*)::int c FROM responses');
  expect(cRes.rows[0].c).toBe(1);
  const pRes = await db.query('SELECT preferences_json p FROM responses');
  expect(JSON.parse(pRes.rows[0].p).preference1).toBe('Razorpay');
});

test('form rejects blanks and duplicate startups', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');

  await page.fill('#phone', '9876543210');
  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', ''); await page.fill('#p3', 'Ather');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('Preference 2 is required');

  await page.fill('#p2', 'zerodha');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('must be different');

  const cRes = await db.query('SELECT COUNT(*)::int c FROM responses');
  expect(cRes.rows[0].c).toBe(0);
});

test('coordinator cannot touch another team', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=2');
  await expect(page.locator('#title')).toHaveText('Access denied');
  await expect(page.locator('#msg')).toContainText('not a member of this team');

  const status = await page.evaluate(async () => (await fetch('/api/teams/2/form', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preference1: 'A', preference2: 'B', preference3: 'C' }),
  })).status);
  expect(status).toBe(403);
});

test('back navigation works from the form', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');
  await page.click('a.back');
  await expect(page).toHaveURL(/index\.html/);
  await expect(page.locator('.team')).toHaveCount(39);
});

test('admin sees responses, assigns a TA POC, exports CSV', async ({ page }) => {
  // A coordinator submits first so there is something to see.
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');
  await page.fill('#phone', '9876543210');
  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', 'Zepto'); await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');

  await page.goto('/admin-login.html');
  await page.fill('#u', 'admin');
  await page.fill('#p', 'wrong-password');
  await page.click('#go');
  await expect(page.locator('#msg')).toContainText('Invalid credentials');

  await page.fill('#p', process.env.ADMIN_PASSWORD || 'change-me-now');
  await page.click('#go');
  await page.waitForURL('**/admin.html');

  await expect(page.locator('#tbl tbody tr')).toHaveCount(39);
  await expect(page.locator('.stat').nth(0)).toContainText('39');
  await expect(page.locator('.stat').nth(1)).toContainText('1');    // submitted
  await expect(page.locator('.stat').nth(3)).toContainText('195');  // students
  await expect(page.locator('#tbl tbody tr').first()).toContainText('Zerodha');

  // Assign a TA POC inline.
  const ta = page.locator('.ta-input').first();
  await ta.fill('Rahul Verma');
  await ta.press('Enter');
  await expect.poll(async () => (await db.query('SELECT ta_poc FROM teams WHERE id = 1')).rows[0]?.ta_poc)
    .toBe('Rahul Verma');

  const download = await Promise.race([
    page.waitForEvent('download'),
    page.click('text=Export CSV').then(() => page.waitForEvent('download')),
  ]);
  expect(download.suggestedFilename()).toBe('ent101-startup-preferences.csv');

  await db.query("UPDATE teams SET ta_poc = 'Not assigned' WHERE id = 1");
});

test('assigned TA POC becomes visible to students', async ({ page }) => {
  await db.query("UPDATE teams SET ta_poc = 'Rahul Verma' WHERE id = 12");
  await login(page, MEMBER.email);
  await page.fill('#q', 'Rahul Verma');
  await expect(page.locator('.team')).toHaveCount(1);
  await expect(page.locator('.team').first()).toContainText('Team 12');
  await expect(page.locator('.team').first()).toContainText('Rahul Verma');
  await db.query("UPDATE teams SET ta_poc = 'Not assigned' WHERE id = 12");
});

test('logout ends the session', async ({ page }) => {
  await login(page, COORD.email);
  await page.click('text=Log out');
  await expect(page).toHaveURL(/login\.html/);
  await page.goto('/index.html');
  await expect(page).toHaveURL(/login\.html/);
});

test('a second coordinator submits independently', async ({ page }) => {
  await login(page, OTHER_COORD.email);
  await page.locator('.team.mine button').click();
  await page.waitForURL('**/form.html?teamId=2');
  await page.fill('#phone', '+91 98765 43211');
  await page.fill('#p1', 'Meesho'); await page.fill('#p2', 'Groww'); await page.fill('#p3', 'CRED');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');
  const res = await db.query('SELECT team_id FROM responses ORDER BY team_id');
  expect(res.rows.map((r) => r.team_id)).toEqual([2]);
});

test('coordinator phone is mandatory and validated, client and server', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');

  // Blank phone is caught before anything is sent.
  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', 'Zepto'); await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('valid 10-digit');
  expect((await db.query('SELECT COUNT(*)::int c FROM responses')).rows[0].c).toBe(0);

  // A malformed number is rejected too.
  await page.fill('#phone', '12345');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('valid 10-digit');

  // The API enforces it independently of the page.
  const bad = await page.evaluate(async () => {
    const r = await fetch('/api/teams/1/form', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preference1: 'A', preference2: 'B', preference3: 'C', phone: '' }),
    });
    return { status: r.status, body: await r.json() };
  });
  expect(bad.status).toBe(400);
  expect(bad.body.field).toBe('phone');
  expect((await db.query('SELECT COUNT(*)::int c FROM responses')).rows[0].c).toBe(0);

  // A valid number saves, stored normalised against the coordinator.
  await page.fill('#phone', '+91 98765-43210');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');
  const pRes = await db.query('SELECT phone FROM students WHERE roll = $1', [COORD.roll]);
  expect(pRes.rows[0].phone).toBe('9876543210');
});

async function adminLogin(page) {
  await page.goto('/admin-login.html');
  await page.fill('#u', 'admin');
  await page.fill('#p', process.env.ADMIN_PASSWORD || 'change-me-now');
  await page.click('#go');
  await page.waitForURL('**/admin.html');
}

test('admin students tab lists coordinators and members, filters, and exports', async ({ page }) => {
  await db.query('UPDATE students SET phone = $1 WHERE roll = $2', ['9876543210', COORD.roll]);
  await adminLogin(page);

  await page.click('#tab-students');
  await expect(page.locator('#stbl tbody tr')).toHaveCount(195);
  await expect(page.locator('#sstats .stat').nth(1)).toContainText('39');   // coordinators
  await expect(page.locator('#sstats .stat').nth(2)).toContainText('156');  // team members

  await page.selectOption('#srole', 'coordinator');
  await expect(page.locator('#stbl tbody tr')).toHaveCount(39);
  await page.selectOption('#srole', 'member');
  await expect(page.locator('#stbl tbody tr')).toHaveCount(156);
  await page.selectOption('#srole', '');

  // Both a coordinator and a plain member are findable, with the right role pill.
  await page.fill('#sq', COORD.roll);
  await expect(page.locator('#stbl tbody tr')).toHaveCount(1);
  await expect(page.locator('#stbl tbody tr').first()).toContainText('coordinator');
  await expect(page.locator('#stbl tbody tr').first()).toContainText('9876543210');

  await page.fill('#sq', MEMBER.roll);
  await expect(page.locator('#stbl tbody tr')).toHaveCount(1);
  await expect(page.locator('#stbl tbody tr').first()).toContainText('member');

  await page.fill('#sq', '');
  const download = await Promise.all([
    page.waitForEvent('download'),
    page.click('#export'),
  ]).then(([d]) => d);
  expect(download.suggestedFilename()).toBe('ent101-students.csv');
});

test('admin can view the portal as a coordinator and as a team member', async ({ page }) => {
  await db.query('UPDATE students SET phone = $1 WHERE roll = $2', ['9876543210', COORD.roll]);
  await db.query(
    `INSERT INTO responses (team_id, submitted_by_roll, preferences_json) VALUES (1, $1, $2)`,
    [COORD.roll, JSON.stringify({ preference1: 'Zerodha', reason1: 'fintech', preference2: 'Zepto', reason2: '', preference3: 'Ather Energy', reason3: '' })]
  );
  await adminLogin(page);

  // As the coordinator: their team is highlighted, the submit button is live, and
  // the read-only copy of their form shows what they filled in.
  await page.goto(`/admin-preview.html?roll=${COORD.roll}`);
  await expect(page.locator('#banner')).toContainText('coordinator');
  await expect(page.locator('#banner')).toContainText(COORD.name);
  await expect(page.locator('.team')).toHaveCount(39);
  await expect(page.locator('.team.mine button')).not.toBeDisabled();
  await expect(page.locator('.card input').first()).toHaveValue('9876543210');
  await expect(page.locator('.card input').first()).toHaveAttribute('readonly', '');
  await expect(page.locator('.card')).toContainText('Zerodha');

  // As a plain member: the same submission, framed as read-only.
  await page.goto(`/admin-preview.html?roll=${MEMBER.roll}`);
  await expect(page.locator('#banner')).toContainText('team member');
  await expect(page.locator('.team.mine button')).toContainText('View your team');
  await expect(page.locator('h2').last()).toContainText('What their coordinator submitted');
  await expect(page.locator('.card')).toContainText('Zerodha');
});

test('the student preview is admin-only', async ({ page }) => {
  await page.goto(`/admin-preview.html?roll=${COORD.roll}`);
  await expect(page).toHaveURL(/admin-login\.html/);

  // A student session gets no preview either.
  await login(page, COORD.email);
  const status = await page.evaluate(async (roll) =>
    (await fetch(`/admin/api/preview/${roll}`)).status, COORD.roll);
  expect(status).toBe(403);
});
