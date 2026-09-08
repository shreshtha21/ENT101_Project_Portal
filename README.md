# ENT101 AUT'26 — Startup Preference Portal

All **195 students** sign in with an emailed one-time code and can browse all 39 teams,
their members, and each team's TA point of contact. Within each team, **only the designated
coordinator** can submit that team's **three startup preferences**.

## Setup

1. `npm install`
2. `cp .env.example .env` and fill in the values (see below).
3. `npm run seed` — loads the 39 teams from the CSV (idempotent, safe to re-run).
4. `npm start` — http://localhost:3000

Requires **Node 22.5+** (uses the built-in `node:sqlite`; no native build step).

## .env

| Variable | Notes |
|---|---|
| `SMTP_HOST` / `SMTP_PORT` | `smtp.gmail.com` / `587` |
| `SMTP_USER` / `SMTP_PASS` | Gmail address + 16-char **App Password** (not the account password) |
| `SMTP_FROM` | e.g. `ENT101 Portal <sender@gmail.com>` |
| `SESSION_SECRET` | long random string — `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | admin console credentials |
| `CSV_PATH` | path to the teams CSV (seeding only) |
| `DEV_OTP_CONSOLE` | `1` prints OTPs to the terminal instead of emailing — **local testing only** |

Gmail App Password: Google Account → Security → 2-Step Verification → App passwords.

## Pages

| Path | Who |
|---|---|
| `/login.html` | student sign-in (email → 6-digit code) — any of the 195 |
| `/index.html` | all 39 teams with members + TA POC; submit button only for your own team, only if you're its coordinator |
| `/form.html?teamId=N` | the three-preference form — coordinators only (editable after submission) |
| `/admin-login.html` → `/admin.html` | response table, live counts, CSV export |

## Security model

- No IITB password is ever collected; the only credential is a one-time code sent to `<roll>@iitb.ac.in`.
- OTPs are bcrypt-hashed, single-use, expire in 10 minutes; max 3 requests per email per 15 minutes.
- Only emails present in the `students` table can request a code (all 195 students).
- Submit rights resolve **server-side** as `session email → students row → team_id → is_coordinator`
  (`middleware/requireCoordinator.js`). A non-coordinator gets 403 on their own team's form,
  both GET and POST. A client-supplied `teamId`, email, or role is never trusted.
- The `canSubmit` flag the UI uses to show/hide the button is computed by the server and
  is decoration only — the API enforces the rule independently.
- A partial unique index guarantees at most one coordinator per team at the DB level.
- Admin is a separate role; a student session gets 403 on admin routes and an admin
  session gets 401 on student routes. No escalation path either way.
- Sessions are httpOnly + sameSite=lax, stored server-side in SQLite. Set `NODE_ENV=production`
  behind HTTPS to add the `secure` flag.

## Optional: curated startup list

`startups.json` is an empty array, so the form takes free text. Put startup names in it
to turn the three fields into autocomplete inputs:

```json
["Zerodha", "Zepto", "Ather Energy", "Razorpay"]
```

## TA POC

Every team starts as **"Not assigned"**. In the admin console, type a TA name in the TA POC
column and press Enter. Assignments survive a re-seed (`npm run seed` refreshes team and
student data but never overwrites `ta_poc`).

## Data

One SQLite file: `data/portal.db` (git-ignored).

- `teams` — 39 rows: team name, TA POC, coordinator details
- `students` — 195 rows: name, roll, derived IITB email, team, `is_coordinator`
- `responses` — one row per team (`UNIQUE(team_id)`), holding the three ranked preferences,
  who submitted them, and both timestamps. Editing updates the row; it never duplicates.
