# ENT101 AUT'26 — Startup Preference Portal

All **195 students** sign in with an emailed one-time code and can browse all 39 teams,
their members, and each team's TA point of contact. Within each team, **only the designated
coordinator** can submit that team's **three startup preferences** — but **every member of that
team can read the submission**, locked, so they can see what was entered on their behalf.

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
| `/form.html?teamId=N` | the three-preference form plus the coordinator's mandatory phone number. Coordinators edit it; the other four members of the same team see the identical page read-only. Students from other teams get 403 |
| `/admin-login.html` → `/admin.html` | **Responses** tab (response table, live counts, CSV export) and **Students** tab (all 195 students, role filter, students CSV) |
| `/admin-preview.html?roll=XXX` | admin-only, read-only "view as student" preview of the portal from any student's seat |
| `/healthz` | health check returning HTTP 200 OK |

## Security model

- No IITB password is ever collected; the only credential is a one-time code sent to `<roll>@iitb.ac.in`.
- OTPs are bcrypt-hashed, single-use, expire in 10 minutes; max 3 requests per email per 15 minutes.
- Only emails present in the `students` table can request a code (all 195 students).
- Read and write rights are separate, and both resolve **server-side** from
  `session email → students row → team_id`, never from a client-supplied `teamId`, email, or role.
  - `middleware/requireTeamMember.js` gates **reading** a team's form: you must be one of that
    team's five students. `GET /api/teams/:id/form` for any other team is 403.
  - `middleware/requireCoordinator.js` gates **writing** it: `POST` additionally requires
    `is_coordinator`. A team member reading their own team's page still gets 403 on POST.
- The `canSubmit` and `canEdit` flags the UI uses to show or lock controls are computed by the
  server and are decoration only — the API enforces both rules independently. Removing `readonly`
  in devtools or hand-rolling a `fetch` gets a non-coordinator nowhere.
- A partial unique index (`WHERE is_coordinator = 1`) guarantees at most one coordinator per team at the DB level.
- Admin is a separate role; a student session gets 403 on admin routes and an admin
  session gets 401 on student routes. No escalation path either way.
- The "view as student" preview is a **read-only projection**: `/admin/api/preview/:roll` returns data
  only and never grants submit rights, so an admin can see a coordinator's form but cannot submit it.
  Both the student list and the preview build their teams payload from `lib/teamsView.js`, the same
  module `/api/teams` uses, so the preview cannot drift from what the student actually sees.
- Sessions are httpOnly + sameSite=lax, stored server-side in PostgreSQL. Set `NODE_ENV=production`
  behind HTTPS to add the `secure` flag.

## TA POC

Every team starts as **"Not assigned"**. In the admin console, type a TA name in the TA POC
column and press Enter. Assignments survive a re-seed (`npm run seed` refreshes team and
student data but never overwrites `ta_poc`).

## Admin student view

The admin console has two tabs:

- **Responses** — the per-team table, inline TA POC assignment, the coordinator's phone number, and CSV export.
- **Students** — every one of the 195 students, coordinators and team members alike, with name, roll,
  IITB email, team, role, phone (coordinators) and TA POC. Search across any of those fields, filter by
  role, and export `ent101-students.csv`.

Either tab's **View as** button opens `/admin-preview.html?roll=…` in a new tab, showing the portal
exactly as that student sees it — the same 39-team list with the same server-computed `canSubmit`
flag, plus a read-only copy of the preference form when the student is their team's coordinator.

## Who sees what

| | Own team's preferences | Other teams' preferences | Submit / edit |
|---|---|---|---|
| Coordinator | read + write | no | own team only |
| Team member | read (locked form) | no | never |
| Admin | read (all 39) | read (all 39) | never — admin cannot submit for a team |

A team member opening `/form.html?teamId=<their team>` gets the same page as their coordinator with
every field `readonly`, the save button removed, and a note naming who submitted it and when — or,
before submission, saying the coordinator has not filled it in yet. Preferences are never exposed
across teams: the all-teams grid shows only a *submitted / pending* pill for other teams.

## Coordinator phone number

Each team's coordinator must supply a contact number before their preferences can be saved. It is
validated on both sides (`lib/phone.js`): an Indian 10-digit mobile, optionally written with a `+91`
or `0` prefix and any spacing, stored normalised to 10 digits on the coordinator's `students` row.
A `POST /api/teams/:id/form` with a missing or malformed number is rejected with HTTP 400 and
`{ field: 'phone' }`, independently of the page. The number appears in the admin Responses table,
the Students tab, and both CSV exports. Like `ta_poc`, collected phone numbers survive a re-seed —
`npm run seed` refreshes names, rolls and teams but never overwrites `students.phone`.

## Closing submissions

The admin console has a **Preference form: Open / Closed** toggle. Closing it immediately stops
all coordinators from submitting or editing preferences — `POST /api/teams/:id/form` returns
HTTP 403 regardless of who calls it — and every student sees a "submissions are closed" note on
`/index.html` and a read-only `/form.html` showing whatever was last submitted. It's backed by a
single `settings` row (`submissions_closed`), so it survives restarts and `npm run seed`. Reopen
it the same way.

## Final startup allotment

Once the final startup is decided for a team, type it into the **Startup Allocated** column in
the admin Responses table (press Enter to save), the same way `ta_poc` is assigned. As soon as a
team has an allotment, every student sees it: a highlighted "🚀 Your team's startup" reveal at the
top of `/index.html` and `/form.html?teamId=N` for that team's own members, and a `🚀 Startup: …`
line on that team's card in the all-teams grid (visible to everyone, like the TA POC). It's stored
in `teams.allotted_startup`, included in the CSV export, and — like `ta_poc` and `phone` — survives
`npm run seed`.

## Data Schema

- `teams` — 39 rows: team name, TA POC, allotted startup, coordinator details
- `students` — 195 rows: name, roll, derived IITB email, team, `is_coordinator`, `phone`
- `responses` — one row per team (`UNIQUE(team_id)`), holding the three ranked preferences,
  who submitted them, and both timestamps. Editing updates the row; it never duplicates.
- `settings` — key/value store; currently just `submissions_closed`.
- `sessions` — PostgreSQL session store table managed by `connect-pg-simple`.
