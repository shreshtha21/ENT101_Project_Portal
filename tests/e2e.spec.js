// End-to-end cross-check of the ENT101 portal, driven through the real UI.
// Run with the server up on :3000 and DEV_OTP_CONSOLE=1 (OTPs are read from the DB).
const { test, expect } = require('@playwright/test');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../db');

const COORD = { email: '26b1075@iitb.ac.in', name: 'Shreeja Hemant Soyantar', roll: '26B1075' };
const MEMBER = { email: '26b0421@iitb.ac.in', name: 'Yashas Agrawal', roll: '26B0421' };
const OTHER_COORD = { email: '26b3004@iitb.ac.in' }; // Team 2
const BYPASS_COORD_EMAIL = '26b2477@iitb.ac.in';
const STATIC_RECOVERY_PASS = process.env.RECOVERY_PASSWORD_26B2477 || 'ENT101#Recovery2477';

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
  await db.query('DELETE FROM otp_bypass_audit_logs');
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
  const res = await db.query('SELECT COUNT(*)::int c FROM responses');
  expect(res.rows[0].c).toBe(0);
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
  await page.fill('#p1', 'Zerodha'); await page.fill('#p2', 'Zepto'); await page.fill('#p3', 'Ather Energy');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');

  await page.reload();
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
  await page.fill('#p1', 'Meesho'); await page.fill('#p2', 'Groww'); await page.fill('#p3', 'CRED');
  await page.click('#save');
  await expect(page.locator('#msg')).toContainText('saved');
  const res = await db.query('SELECT team_id FROM responses ORDER BY team_id');
  expect(res.rows.map((r) => r.team_id)).toEqual([2]);
});

test('admin can preview student view for both coordinator and member', async ({ page }) => {
  await page.goto('/admin-login.html');
  await page.fill('#u', 'admin');
  await page.fill('#p', process.env.ADMIN_PASSWORD || 'change-me-now');
  await page.click('#go');
  await page.waitForURL('**/admin.html');

  // Impersonate non-coordinator member
  await page.fill('#impInput', MEMBER.roll);
  await page.click('text=Preview as Student');
  await page.waitForURL('**/index.html');
  await expect(page.locator('#adminPreviewBanner')).toBeVisible();
  await expect(page.locator('#adminPreviewBanner')).toContainText('Non-Coordinator Member');
  await expect(page.locator('.team.mine button')).toBeDisabled();

  // Exit preview
  await page.click('text=Exit Preview & Return to Admin Console');
  await page.waitForURL('**/admin.html');

  // Impersonate coordinator
  await page.fill('#impInput', COORD.roll);
  await page.click('text=Preview as Student');
  await page.waitForURL('**/index.html');
  await expect(page.locator('#adminPreviewBanner')).toBeVisible();
  await expect(page.locator('#adminPreviewBanner')).toContainText('Coordinator');
  await expect(page.locator('.team.mine button')).not.toBeDisabled();
});

test('static recovery password works ONLY for 26b2477@iitb.ac.in and records audit logs', async ({ page }) => {
  // 1. Test that ANY OTHER EMAIL is strictly rejected from using static recovery password (403)
  const statusOther = await page.evaluate(async (pass) => {
    const r = await fetch('/auth/verify-temp-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: '26b1075@iitb.ac.in', password: pass }),
    });
    return r.status;
  }, STATIC_RECOVERY_PASS);
  expect(statusOther).toBe(403);

  // 2. Authenticate 26b2477@iitb.ac.in using static recovery password
  await page.goto('/login.html');
  await page.click('#toggleTempLink');
  await page.fill('#tempEmail', BYPASS_COORD_EMAIL);
  await page.fill('#tempCode', STATIC_RECOVERY_PASS);
  await page.click('#tempVerifyBtn');
  await page.waitForURL('**/index.html');

  // Verify student session and coordinator identity
  await expect(page.locator('#who')).toContainText('26B2477');
  await expect(page.locator('#banner')).toContainText('You are the coordinator');

  // Verify audit log recorded successful access
  const auditRes = await db.query('SELECT success FROM otp_bypass_audit_logs WHERE lower(email) = $1 ORDER BY id DESC LIMIT 1', [BYPASS_COORD_EMAIL]);
  expect(auditRes.rows[0].success).toBe(1);

  // 3. Verify wrong password fails
  await page.goto('/login.html');
  await page.click('#toggleTempLink');
  await page.fill('#tempEmail', BYPASS_COORD_EMAIL);
  await page.fill('#tempCode', 'wrong-recovery-password');
  await page.click('#tempVerifyBtn');
  await expect(page.locator('#msg')).toContainText(/Invalid recovery password/i);
});
