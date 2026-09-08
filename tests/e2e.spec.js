// End-to-end cross-check of the ENT101 portal, driven through the real UI.
// Run with the server up on :3000 and DEV_OTP_CONSOLE=1 (OTPs are read from the DB).
const { test, expect } = require('@playwright/test');
const path = require('path');
const bcrypt = require(path.join(__dirname, '..', 'node_modules', 'bcryptjs'));
const db = require(path.join(__dirname, '..', 'db'));

const COORD = { email: '26b1075@iitb.ac.in', name: 'Shreeja Hemant Soyantar', roll: '26B1075' };
const MEMBER = { email: '26b0421@iitb.ac.in', name: 'Yashas Agrawal', roll: '26B0421' };
const OTHER_COORD = { email: '26b3004@iitb.ac.in' }; // Team 2

// Plant a known OTP directly so the test never depends on reading server stdout.
function plantOtp(email) {
  const otp = '424242';
  db.prepare('UPDATE otps SET used = 1 WHERE email = ?').run(email);
  db.prepare(`INSERT INTO otps (email, otp_hash, expires_at) VALUES (?, ?, datetime('now','+10 minutes'))`)
    .run(email, bcrypt.hashSync(otp, 10));
  db.prepare('DELETE FROM otp_requests WHERE email = ?').run(email); // keep rate limit out of the way
  return otp;
}

async function login(page, email) {
  await page.goto('/login.html');
  await page.fill('#email', email);
  await page.click('#sendBtn');
  await expect(page.locator('#step2')).toBeVisible();
  const otp = plantOtp(email); // planted after send, so it is the newest unused row
  await page.fill('#otp', otp);
  await page.click('#verifyBtn');
  await page.waitForURL('**/index.html');
}

// The form guards against losing unsaved edits; let navigation through in tests.
test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => d.accept());
});

test.beforeEach(() => {
  db.prepare('DELETE FROM responses').run();
  db.prepare('DELETE FROM sessions').run();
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
  plantOtp(COORD.email);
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

test('non-coordinator gets view-only and is blocked from the form', async ({ page }) => {
  await login(page, MEMBER.email);
  await expect(page.locator('#banner')).toContainText('Your coordinator');
  await expect(page.locator('#banner')).toContainText(COORD.name);

  const mine = page.locator('.team.mine');
  await expect(mine.locator('button')).toBeDisabled();
  await expect(mine.locator('button')).toContainText('Coordinator submits');

  // Direct URL manipulation must not help.
  await page.goto('/form.html?teamId=1');
  await expect(page.locator('#title')).toHaveText('Access denied');
  await expect(page.locator('#msg')).toContainText('Only your team coordinator');
  await expect(page.locator('#form')).toBeHidden();

  // And neither must a hand-rolled API call from the authenticated page.
  const status = await page.evaluate(async () => (await fetch('/api/teams/1/form', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ preference1: 'X', preference2: 'Y', preference3: 'Z' }),
  })).status);
  expect(status).toBe(403);
  expect(db.prepare('SELECT COUNT(*) c FROM responses').get().c).toBe(0);
});

test('coordinator submits three preferences, stored against the team', async ({ page }) => {
  await login(page, COORD.email);
  await expect(page.locator('#banner')).toContainText('You are the coordinator');

  await page.locator('.team.mine button').click();
  await page.waitForURL('**/form.html?teamId=1');
  await expect(page.locator('#title')).toContainText('Team 1');
  await expect(page.locator('#teamInfo')).toContainText('TA POC: Not assigned');

  await page.fill('#p1', 'Zerodha');
  await page.fill('#r1', 'fintech');
  await page.fill('#p2', 'Zepto');
  await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('Preferences saved');

  const row = db.prepare('SELECT * FROM responses').get();
  expect(row.team_id).toBe(1);
  expect(row.submitted_by_roll).toBe(COORD.roll);
  const p = JSON.parse(row.preferences_json);
  expect([p.preference1, p.preference2, p.preference3]).toEqual(['Zerodha', 'Zepto', 'Ather Energy']);
  expect(p.reason1).toBe('fintech');
});

test('editing updates the same row instead of duplicating', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');
  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', 'Zepto'); await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');

  await page.reload();
  await expect(page.locator('#p1')).toHaveValue('Zerodha');       // values persist
  await expect(page.locator('#save')).toHaveText('Update preferences');

  await page.fill('#p1', 'Razorpay');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');

  expect(db.prepare('SELECT COUNT(*) c FROM responses').get().c).toBe(1);
  expect(JSON.parse(db.prepare('SELECT preferences_json p FROM responses').get().p).preference1).toBe('Razorpay');
});

test('form rejects blanks and duplicate startups', async ({ page }) => {
  await login(page, COORD.email);
  await page.goto('/form.html?teamId=1');

  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', ''); await page.fill('#p3', 'Ather');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('Preference 2 is required');

  await page.fill('#p2', 'zerodha');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('must be different');
  expect(db.prepare('SELECT COUNT(*) c FROM responses').get().c).toBe(0);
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
  await expect.poll(() => db.prepare('SELECT ta_poc FROM teams WHERE id = 1').get().ta_poc)
    .toBe('Rahul Verma');

  const download = await Promise.race([
    page.waitForEvent('download'),
    page.click('text=Export CSV').then(() => page.waitForEvent('download')),
  ]);
  expect(download.suggestedFilename()).toBe('ent101-startup-preferences.csv');

  db.prepare("UPDATE teams SET ta_poc = 'Not assigned' WHERE id = 1").run();
});

test('assigned TA POC becomes visible to students', async ({ page }) => {
  db.prepare("UPDATE teams SET ta_poc = 'Rahul Verma' WHERE id = 12").run();
  await login(page, MEMBER.email);
  await page.fill('#q', 'Rahul Verma');
  await expect(page.locator('.team')).toHaveCount(1);
  await expect(page.locator('.team').first()).toContainText('Team 12');
  await expect(page.locator('.team').first()).toContainText('Rahul Verma');
  db.prepare("UPDATE teams SET ta_poc = 'Not assigned' WHERE id = 12").run();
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
  await page.fill('#p1', 'Meesho'); await page.fill('#p2', 'Groww'); await page.fill('#p3', 'CRED');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');
  const rows = db.prepare('SELECT team_id FROM responses ORDER BY team_id').all();
  expect(rows.map((r) => r.team_id)).toEqual([2]);
});
