# ENT101 AUT'26 — Startup Preference Portal

All **195 students** sign in with an emailed one-time code and can browse all 39 teams,
their members, and each team's TA point of contact. Within each team, **only the designated
coordinator** can submit that team's **three startup preferences**.

## Architecture

- **Runtime**: Node.js + Express
- **Database**: PostgreSQL (Neon Free / local PostgreSQL)
- **Session Store**: `connect-pg-simple` (PostgreSQL)
- **Email Delivery**: Brevo HTTPS Transactional Email API (`POST https://api.brevo.com/v3/smtp/email`)
- **Deployment Target**: Render Free Web Service (stateless, no persistent disk required)

## Setup

1. `npm install`
2. `cp .env.example .env` and fill in `DATABASE_URL` and `BREVO_API_KEY`.
3. `npm run seed` — creates database schema if missing and seeds the 39 teams from CSV (idempotent).
4. `npm start` — http://localhost:3000

## Environment Variables

| Variable | Notes |
|---|---|
| `DATABASE_URL` | PostgreSQL connection URL (e.g., `postgres://user:pass@ep-xyz.neon.tech/neondb?sslmode=require`) |
| `BREVO_API_KEY` | Brevo HTTPS API key (`xkeysib-...`) |
| `BREVO_SENDER_EMAIL` | Verified sender email address (e.g. `ent101.portal@gmail.com`) |
| `SESSION_SECRET` | Long random string for session encryption |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Admin console credentials |
| `CSV_PATH` | Path to the teams CSV (seeding only) |
| `DEV_OTP_CONSOLE` | `1` prints OTPs to terminal instead of calling Brevo API — **local testing only** |

## Pages

| Path | Who |
|---|---|
| `/login.html` | student sign-in (email → 6-digit code) — any of the 195 |
| `/index.html` | all 39 teams with members + TA POC; submit button only for your own team, only if you're its coordinator |
| `/form.html?teamId=N` | the three-preference form — coordinators only (editable after submission) |
| `/admin-login.html` → `/admin.html` | response table, live counts, CSV export |
| `/healthz` | health check returning HTTP 200 OK |

## Security model

- No IITB password is ever collected; the only credential is a one-time code sent to `<roll>@iitb.ac.in`.
- OTPs are bcrypt-hashed, single-use, expire in 10 minutes; max 3 requests per email per 15 minutes.
- Only emails present in the `students` table can request a code (all 195 students).
- Submit rights resolve **server-side** as `session email → students row → team_id → is_coordinator`
  (`middleware/requireCoordinator.js`). A non-coordinator gets 403 on their own team's form,
  both GET and POST. A client-supplied `teamId`, email, or role is never trusted.
- The `canSubmit` flag the UI uses to show/hide the button is computed by the server and
  is decoration only — the API enforces the rule independently.
- A partial unique index (`WHERE is_coordinator = 1`) guarantees at most one coordinator per team at the DB level.
- Admin is a separate role; a student session gets 403 on admin routes and an admin
  session gets 401 on student routes. No escalation path either way.
- Sessions are httpOnly + sameSite=lax, stored server-side in PostgreSQL. Set `NODE_ENV=production`
  behind HTTPS to add the `secure` flag.

## TA POC

Every team starts as **"Not assigned"**. In the admin console, type a TA name in the TA POC
column and press Enter. Assignments survive a re-seed (`npm run seed` refreshes team and
student data but never overwrites `ta_poc`).

## Data Schema

- `teams` — 39 rows: team name, TA POC, coordinator details
- `students` — 195 rows: name, roll, derived IITB email, team, `is_coordinator`
- `responses` — one row per team (`UNIQUE(team_id)`), holding the three ranked preferences,
  who submitted them, and both timestamps. Editing updates the row; it never duplicates.
- `sessions` — PostgreSQL session store table managed by `connect-pg-simple`.
