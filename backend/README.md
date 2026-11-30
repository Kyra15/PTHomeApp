# backend (Flask)

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt   # requirements.txt alone is what Render installs
cp .env.example .env        # then fill in SUPABASE_URL and SUPABASE_SECRET_KEY
set -a; source .env; set +a   # load the variables into this terminal
flask --app wsgi run        # http://127.0.0.1:5000/health
pytest && ruff check .
```

- `GET /health` – 200 whenever the server is up; body reports the Supabase status, the database's migration
  number (`schema_version`) and a `warning` if a migration is missing.
- `GET /health/db` – 200 only if Supabase is reachable and fully migrated, otherwise 503.
- `POST /admin/therapists` – clinician sign-up (what the portal's "Create account" form calls):
  `first_name, last_name, email, password` (8+ chars) and optionally `office_code` (join an existing office) **or**
  `office_name` (create a new one; the response includes its `join_code`). The account starts **unconfirmed**:
  Supabase emails a confirmation link, and until it's clicked the API answers `403 email_not_confirmed`. Typing an
  existing office's name never joins it (409). Limited to 5 sign-ups per hour per IP. Example:
  ```bash
  curl -X POST http://127.0.0.1:5000/admin/therapists -H "Content-Type: application/json" \
    -d '{"email":"pt@example.com","password":"a-strong-password","first_name":"Grace","last_name":"Hopper","office_name":"Rehab Partners"}'
  ```
- Database schema lives in `supabase/migrations/`; `supabase/tests_rls.sql` checks the RLS policies. CI runs both
  against a real Postgres with `supabase/ci/auth_stub.sql` standing in for Supabase's `auth` schema.

### Hardening (migration `0009_hardening.sql`, code review Nov 30)

- **Clients only read.** The app and portal can't insert/update `plans` or `exercise_logs` directly any more; every
  write goes through this API, which validates it. CHECK constraints repeat the same limits in the database.
- **Dates must be today.** A session's / check-off's `local_date` and a program's `start_date` must be the server's
  UTC date ±1 day (covers every time zone), so nobody can backfill days and change streaks or adherence.
- **No double saves.** `POST /patient/sessions` takes a `client_session_id` (UUID made on the phone); a retry returns
  the first save (`200, duplicate: true`). A manual activity can be checked off once per plan per day.
- **All-or-nothing program saves.** `PUT /therapist/patients/<id>/program` works out every change, then applies it in
  one transaction through the `save_program()` SQL function.
- **Offices have join codes.** `GET /therapist/colleagues` returns `office: {id, name, join_code}` for members.
- **Rate limits** (Flask-Limiter, in memory: fine for one worker): sign-up 5/hour per IP; creating or re-sending
  invites 30/hour per clinician; typing invite codes 10/minute per patient.
- **Fewer round-trips.** A verified sign-in token is remembered for `AUTH_CACHE_SECONDS` (default 60); the profile is
  still read every request, so deactivating an account works immediately.
- Push notification code and the unused `device_push_tokens`, `health_profiles`, `users.assigned_therapist_id` and
  `is_therapist()` are gone. `schema_migrations` records which migrations ran.

### Invitations + linking (weekly sprint, migration `0005_invitations_linking.sql`)

All of these need `Authorization: Bearer <Supabase access token>`; the account's email must be confirmed.

Therapist (admin-web):
- `POST /therapist/invitations` `{email, patient_name?}` – creates an invite (8-char code, `INVITE_TTL_DAYS` expiry),
  emails it (Resend), and for emails that already have an app account also shows an in-app invitation. The response
  is the same whether or not the email has an account, so it can't be used to look people up.
- `GET /therapist/invitations` – every invite with `display_status`: `pending | expired | declined | revoked | accepted`.
- `POST /therapist/invitations/<id>/resend` · `POST /therapist/invitations/<id>/revoke`
- `GET /therapist/colleagues` – my office (name + join code) and the other active therapists in it.
- `POST /therapist/patients/<id>/transfer` `{to_therapist_id}` – atomic hand-off within the office (`transfer_patient()` SQL fn).

Patient (iPhone app):
- `GET /patient/invitations` – pending in-app invitations addressed to the signed-in, confirmed email.
- `POST /patient/invitations/accept` `{code}` · `POST /patient/invitations/<id>/accept` · `POST /patient/invitations/<id>/decline`

Env vars: `RESEND_API_KEY`, `EMAIL_FROM`, `PORTAL_URL` (link target in emails), optional `INVITE_TTL_DAYS`.
Therapists in the same office (joined with its code at sign-up) can transfer patients between each other.
Supabase dashboard: Authentication → Sign In / Providers → Email → **Confirm email must be ON** (patients and
clinicians both have to verify; clinician sign-up refuses to run while it's off).


### Library, schedule & sessions (catch-up sprint, migrations `0006` + `0007`)

Run in the Supabase SQL editor, in order:

1. `supabase/migrations/0006_exercise_library_schedule.sql` — library columns on `exercises`
   (slug, instructions, positioning tip, sensor settings, tags), `plans.status` (active/paused/ended),
   and `exercise_logs.local_date` / sets / completed.
2. `supabase/migrations/0007_seed_exercise_library.sql` — the 20-exercise library. **Generated** from
   `shared/exercise-library.json` by `python backend/scripts/gen_exercise_seed.py`; edit the JSON, re-run
   the script, re-run the SQL (it upserts on slug).
3. (dev only) `scripts/dev/dev_seed_test_program.sql` — put your test patient + therapist emails in, run it,
   and that patient gets a 4-exercise program so the dashboard has real data.

| Endpoint | Who | What |
|---|---|---|
| `GET /exercises?body_area=&q=` (also `/therapist/exercises`) | patient, therapist | Library, A→Z, filter by body area, search name/description/tags |
| `GET /exercises/body-areas` | patient, therapist | Body areas + counts |
| `GET /patient/schedule?date=YYYY-MM-DD` | patient | Exercises due that day (task 2.2) |
| `GET /patient/today?date=YYYY-MM-DD` | patient | Dashboard payload: status, today's exercises with done flags, week strip, streak, adherence %, ROM change, up next (task 2.1) |
| `POST /patient/sessions` | patient | Save a finished or ended-early session to `exercise_logs` (send `client_session_id`) |
| `POST /patient/manual/<plan_id>` | patient | `{local_date, done}` — tick / untick a manual activity for today |

### Manual activities (migration `0008`)

Run `supabase/migrations/0008_manual_activities.sql`. A clinician can add a **manual activity** to a
patient's program — anything the app can't motion-track ("Walk 10 minutes", "Theraband rows"). It's
stored as a private `exercises` row (`sensor_mode = 'manual'`, `created_by` = the clinician) that never
appears in the library, scheduled with a normal `plans` row, and checked off with a normal
`exercise_logs` row, so streaks and adherence count it like any other exercise. In
`PUT /therapist/patients/<id>/program`, send it as
`{"manual": {"name", "instructions"}, "days_of_week": [...]}` (add `"exercise_id"` to keep/edit an existing one).

`date` is always the **phone's** local date, so "today" follows the patient's time zone. Scheduling
rules live in `app/schedule.py` (pure functions, tested in `tests/test_schedule.py` against 3 schedules).


### Programs & roster (Flow 5/6 — portal program editor, `app/routes/care.py`)

No new migration: uses `plans` (0001 + 0006) and `exercise_logs`. Therapist token required; the patient must be on
the therapist's caseload (active `care_links`), otherwise 404.

| Endpoint | What |
|---|---|
| `GET /therapist/patients?date=YYYY-MM-DD` | Roster: per patient, my program summary, 30-day adherence, last session, status `on-track \| missed \| none` |
| `GET /therapist/patients/<id>/program?date=…` | Patient detail: my exercises, other clinicians' exercises (read-only), stats, today's due list, last 15 sessions |
| `PUT /therapist/patients/<id>/program` | Save my program: `{"start_date": "YYYY-MM-DD", "items": [{"exercise_id", "sets", "reps", "days_of_week"}]}` |

Saving rules: non-empty; each exercise once; sets 1–10, reps 1–50; ≥1 day each (0 = Sunday). Kept exercises are
updated in place (history stays attached), removed ones get `end_date = start_date − 1` (kept, no longer due), new
ones start on `start_date` (today). Other therapists' plans are never changed. The whole save is one transaction.

### Demo accounts (`scripts/demo_setup.py`)

Creates (or reuses) an already-confirmed doctor + patient, links them, and assigns a short 4-exercise program
(2 tilt + 2 rotation, every day). `--no-program` links only, so you can assign live in the portal.

```bash
export SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SECRET_KEY=sb_secret_...
python scripts/demo_setup.py --doctor dr.lee@example.com --patient jordan@example.com --password demo-pass-123
```
