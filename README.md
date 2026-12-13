# Kinetic

Kinetic is an iPhone app that helps people recovering from a musculoskeletal (MSK) injury do
their prescribed physical therapy exercises correctly and consistently at home. It uses the
iPhone's built-in accelerometer and gyroscope — no camera, no extra hardware — to track a
patient's movement in real time during an exercise: counting reps, measuring range of motion,
and flagging form issues as they happen (moving too fast, or in a different direction than the
first rep). A companion admin portal lets nurses and other clinical
staff assign exercise programs on a schedule and monitor how each patient is doing remotely.

## Problem & Who It's For

People recovering from MSK injuries (shoulder, knee, back, neck) often do worse than they
should because home exercise programs — tracked only on paper or from memory — are done
inconsistently and sometimes with the wrong form, and clinicians have no visibility into any of
it between visits. Kinetic gives patients real-time feedback and gentle accountability at home,
and gives admins a way to assign, schedule, and monitor exercise programs remotely without extra
hardware or a webcam.

The two primary users are:
- **Patients** — people recovering from an MSK injury who do assigned exercises at home.
- **Admins** — nurses, physical therapists, or other clinical staff who assign programs and
  monitor patients.

See [`docs/features.md`](./docs/features.md) for the full feature set.

## MVP Overview

The first release focuses on: a patient completing an admin-assigned, scheduled exercise
program with real-time motion tracking and a streak system to encourage adherence (push
reminders were cut: see below); and an admin assigning/adjusting programs and reviewing patient progress
remotely.

See [`docs/mvp.md`](./docs/mvp.md) for the full MVP scope, the complete feature list, and what
is explicitly excluded from this first release.

## Tech Stack

| Piece | Choice | Status |
|---|---|---|
| Patient app | React Native (Expo), iOS-only for the MVP | Sign-in, doctor invites, today's program, live motion tracking, session saving, Progress screen |
| Backend | Flask (Python), deployed on Render | Accounts, invitations/linking, programs, schedule, sessions |
| Database & auth | Supabase (Postgres + Row Level Security) | 9 migrations; clients can only read, every write goes through the API |
| Admin portal | React + Vite web app (`admin-web/`) | Sign-up/in, roster, invitations, transfers, exercise library, program editor |
| Push notifications | — | Cut: a free Apple ID can't use the push capability. Invitations show in-app instead |

Kinetic is **not ready for real patient health information** yet: use demo accounts only. What would be
needed is listed in [`docs/compliance.md`](./docs/compliance.md), and the portal shows a banner saying so.

## Project Status

As of Nov 30, 2026: milestones 1–3 are done (foundation, the patient exercise experience, and the clinician
portal), plus extras beyond the plan (email invitations, multi-clinician care teams, transfers, manual
activities). Push reminders (2.7) were cut. Milestone 4 (polish, Dec 4–8) is next, then the demo the week of
Dec 14. The plan, task list and the record of what changed are in [`docs/project-plan/`](./docs/project-plan/).
Dec 13: the patient Progress screen (F08) was added through Spec Kit; its spec, plan and tasks are in
[`specs/001-patient-progress/`](./specs/001-patient-progress/), and the project's rules are in
[`.specify/memory/constitution.md`](./.specify/memory/constitution.md).

A full code review was done on Nov 22 and every finding was fixed on Nov 30; see
[`docs/code-review/`](./docs/code-review/).

## Development Setup

### Patient app (iOS)

Requires Node.js and npm. Building for the iOS simulator also needs a Mac with Xcode.

```bash
npm install
cp .env.example .env.local   # then fill in your Supabase URL and publishable key
npx expo start --clear       # dev server (restart it after changing .env.local)
npx expo run:ios             # build and launch in the iOS simulator (Mac + Xcode only)
npm run ios:clean            # fresh native build on a plugged-in iPhone (fixes most Xcode build errors)
npm test                     # rep-detection tests (replays sensor traces; no phone needed)
npm run typecheck
```

The app uses the Supabase **publishable** key (`sb_publishable_...`), which is safe to ship in the app.
Never put the `sb_secret_...` key in the app.

### Admin / clinician web portal

See [`admin-web/README.md`](./admin-web/README.md).

### Backend (Flask)

Requires Python 3.12. Full details in [`backend/README.md`](./backend/README.md).

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env      # fill in SUPABASE_URL and SUPABASE_SECRET_KEY
set -a; source .env; set +a
flask --app wsgi run      # http://127.0.0.1:5000/health
pytest && ruff check .
```

`SUPABASE_SECRET_KEY` is the `sb_secret_...` key from your Supabase project. Keep it private:
never commit it or put it in the app.

### Database (Supabase)

Run each file in `backend/supabase/migrations/` in order (`0001` through `0009`) in the Supabase SQL Editor (or
`supabase db push` with the Supabase CLI), then run `backend/supabase/tests_rls.sql` to check the access rules.
Every row it returns should show `passed = true`. `GET /health` on the backend reports the database's migration
number and warns if one is missing.

In the Supabase dashboard, **Authentication → Sign In / Providers → Email → "Confirm email" must be ON**. Patients
and clinicians both have to confirm their email; the server refuses clinician sign-ups while it's off.

Every push runs the same checks in GitHub Actions (`.github/workflows/ci.yml`), including the migrations and RLS
tests against a real Postgres.

## Demo

Build failing in Xcode ("PhaseScriptExecution failed")? See the troubleshooting steps in
[`docs/demo-checklist.md`](./docs/demo-checklist.md#if-the-build-fails-with-command-phasescriptexecution-failed-with-a-nonzero-exit-code).


[`docs/demo-checklist.md`](./docs/demo-checklist.md) walks through the core demo — create a doctor and a patient
account, link them, assign a varied exercise program, and complete it on the iPhone — plus a pre-demo checklist
and a backup script (`backend/scripts/demo_setup.py`) that creates ready-to-go demo accounts.

## Repository Structure

```
.
├── App.tsx, index.ts, app.json, app.config.js, package.json   # React Native (Expo) patient app
├── src/                    # app screens, components, hooks, navigation, theme
│   └── engine/             #   rep detection (pure functions) + its tests
├── assets/                 # icons and sounds
├── backend/                # Flask API
│   ├── app/                #   app factory, config, routes
│   ├── supabase/           #   SQL migrations, RLS tests, CI stub of Supabase's auth schema
│   ├── scripts/            #   demo setup, seed generator, dev/ SQL helpers (never run on real data)
│   ├── tests/              #   pytest tests
│   └── render.yaml         #   Render deployment config
├── admin-web/              # clinician web portal (React + Vite)
├── shared/                 # exercise-library.json: one source for the app, seed migration and tests
├── .github/workflows/      # CI
└── docs/
    ├── mvp.md              # MVP scope, feature list, and what's excluded
    ├── features.md         # full spec for every MVP feature
    ├── user-flows.md       # step-by-step user journeys
    ├── compliance.md       # what real patient data would require
    ├── code-review/        # the Nov 22 review and what was fixed
    ├── system-architecture/
    ├── mockups/
    ├── pitch/
    └── project-plan/       # plan, tasks.csv, availability, tracking setup
```
