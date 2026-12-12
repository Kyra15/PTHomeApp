# Kinetic Constitution

Kinetic is an iPhone app (React Native / Expo) that tracks at-home physical therapy exercises with the
phone's motion sensors, plus a clinician web portal (React + Vite) and a Flask API on Supabase
(Postgres + Row Level Security). This constitution is binding on every change to this repository,
whether a person or an AI coding agent writes it. Specs, plans and task lists produced with Spec Kit
MUST be checked against it.

## Core Principles

### I. Architecture: Thin Clients, One Validating Server

- The system has exactly three deployable parts: the patient app (repo root, `src/`), the clinician
  portal (`admin-web/`) and the API (`backend/`). A new deployable part requires a constitution
  amendment.
- Every write to clinical data (programs, plans, sessions, check-offs, invitations, care links,
  accounts) MUST go through the Flask API. Clients MAY read through Supabase only where Row Level
  Security allows it, and MUST NOT write clinical tables directly.
- Roles are assigned on the server. A client MUST never choose or send its own role.
- A change that writes more than one row as one logical action (for example a program save or a
  sign-up) MUST be all-or-nothing: one SQL function/transaction, or explicit rollback of partial work.
- Uploads from the phone MUST be idempotent (a client-generated id such as `client_session_id`) and
  saved on the phone first, so a dropped connection never loses or duplicates a session.
- Backend routes live in one Flask blueprint per area (`backend/app/routes/`). Helpers used by more
  than one blueprint go in `backend/app/common.py`; blueprints MUST NOT import each other's private
  names.
- Logic that can be pure MUST be pure and kept out of UI code: rep detection stays in
  `src/engine/` with no React or sensor imports, so it can be tested by replaying traces.
- `shared/exercise-library.json` is the single source for the exercise library. The app, the seed
  migration and the tests MUST read from it rather than keep their own copies.

Rationale: the Nov 22 code review (`docs/code-review/`) found that direct client writes and
multi-step writes let bad data in. One validating server and atomic writes closed those holes.

### II. Code Quality and Conventions

- TypeScript in the app and portal MUST type-check with no errors (`npm run typecheck`,
  `npx tsc -b` in `admin-web/`). `any` and lint-suppression comments MUST NOT be added without a
  comment explaining why.
- Python MUST pass `ruff check .` with the repo's config (`backend/pyproject.toml`), and the portal
  MUST pass `npx oxlint --deny-warnings`. New warnings fail CI and MUST be fixed, not silenced.
- Names say what things are: React components and screens in PascalCase files
  (`ExerciseScreen.tsx`), hooks as `useX.ts`, Python modules and functions in snake_case.
- Each backend module starts with a docstring that lists its endpoints, request shapes and the rules
  it enforces (see `backend/app/routes/care.py`). Comments explain *why*, not what the line does.
- A file that grows past roughly 500 lines SHOULD be split by responsibility before new features are
  added to it (code review L9).
- Messages shown to users are written for people, in plain language, and tell them what to do next.

### III. Testing Requirements (NON-NEGOTIABLE)

- Every backend change MUST come with pytest tests in `backend/tests/`, using the fakes in
  `tests/fakes.py` rather than a live Supabase. CI enforces at least 90% line coverage of `app/`
  (`--cov-fail-under=90`); coverage MUST NOT be lowered to make a change pass.
- Every bug fix MUST add a test that fails without the fix.
- Every database migration MUST keep `backend/supabase/tests_rls.sql` passing on Postgres 16, and any
  new table or policy MUST add RLS checks to it (including that clients cannot write it directly).
- Changes to rep detection (`src/engine/`) MUST add or update trace-replay tests in
  `src/engine/__tests__/`.
- Behavior that cannot be automated (sensor feel on a real iPhone, backgrounding, audio/haptics) MUST
  be listed as a manual check in the PR and, for demo-critical flows, in `docs/demo-checklist.md`.
- All four CI jobs (backend, database, app, portal in `.github/workflows/ci.yml`) MUST be green before
  merge.

### IV. Security and Privacy

- Kinetic is **not cleared for real patient health information**. Only synthetic demo accounts may be
  used until every item in `docs/compliance.md` is done. No change may remove the portal's demo-only
  notice while that is true.
- Secrets MUST NOT be committed. The Supabase secret key (`sb_secret_...`) exists only on the server;
  the app and portal use only the publishable key. Configuration comes from environment variables,
  documented in the matching `.env.example` and in `backend/render.yaml`.
- Every API route MUST check authentication (`require_role`), the caller's role, and (for patient
  data) an active care link. A patient outside the caller's caseload returns 404, not 403, so other
  clinics' patients cannot be probed.
- Staff accounts MUST have a confirmed email before they can act; offices are joined only with a join
  code.
- Errors returned to clients MUST NOT include raw exceptions, stack traces, or whether an email has an
  account. Details go to server logs.
- Dates a client claims as "today" MUST be validated against the server's UTC date ±1 day.
- Endpoints that can be abused (sign-up, invitations, invite codes) MUST be rate limited.
- Data collection follows least exposure: collect and return only the fields a screen needs, and keep
  health details out of emails and notifications.

### V. Dependency Management

- Lock files are committed and used: `package-lock.json` (root and `admin-web/`) with `npm ci` in CI.
  Python production dependencies in `backend/requirements.txt` MUST have an upper bound below the next
  major version; dev-only tools go in `requirements-dev.txt`.
- Expo SDK packages MUST stay on the versions the current Expo SDK expects (`npx expo install`), not
  upgraded one by one.
- A new dependency MUST be justified in the PR description (what it does, why existing code or the
  standard library isn't enough) and SHOULD be actively maintained and widely used. Prefer no new
  dependency for small helpers.
- Major-version upgrades are their own PR, never mixed with feature work.
- Services stay on the current hosting choices (Supabase, Render, Resend) unless an amendment or a
  recorded decision in `docs/project-plan/decisions/` changes them.

### VI. Documentation Requirements

- The README's setup, status and repository-structure sections MUST be updated in the same PR as any
  change that makes them wrong (new env var, new script, new folder, new migration).
- Every SQL migration starts with a header comment saying what it changes and why, and is numbered
  in order (`0001_…`, `0002_…`). Migrations are append-only: a merged migration is never edited; fix it
  with a new one. Each migration MUST record itself in `schema_migrations`, and
  `EXPECTED_SCHEMA_VERSION` MUST be bumped to match.
- API changes MUST update the endpoint list in the module docstring and, where users see the
  change, `docs/features.md` or `docs/user-flows.md`.
- Significant technical choices (a library, an algorithm, a cut feature) are recorded in
  `docs/project-plan/decisions/`, with the reason and the alternatives considered.
- Each Spec Kit feature keeps its `spec.md`, `plan.md` and `tasks.md` in the repo so the reasoning
  behind a change can be found later.

### VII. Version Control and Code Review

- `main` is always deployable. All work happens on a short-lived branch named
  `<type>/<short-description>` (types: `feat`, `fix`, `chore`, `docs`, `refactor`, `test`) and
  reaches `main` only through a pull request. No direct pushes to `main`.
- Commit messages are short and imperative and name the area changed, matching the repo's history
  (for example `Backend: idempotent session saves`, `Portal: …`, `App: …`, `Database: …`).
- Each PR covers one feature or fix, describes what changed and how it was tested (including manual
  checks), and links its Spec Kit spec when one exists.
- Every PR is reviewed before merge, by a teammate or instructor where available, and always by the
  author re-reading the full diff. AI-generated code gets the same review as human code: the author
  MUST understand and be able to explain every line merged.
- Generated scratch files (`*.patch`, `*.diff`, local agent settings) MUST NOT be committed.

## Technology Constraints

- Patient app: React Native with Expo, iOS (iPhone) only for the MVP, built with a free Apple ID
  personal team. Features needing paid Apple capabilities (for example push notifications) are out
  of scope.
- Motion tracking uses only the phone's accelerometer and gyroscope. No camera, no extra hardware.
- Portal: React + Vite + React Router. Backend: Flask on Python 3.12 behind gunicorn, deployed on
  Render. Database and auth: Supabase.
- The free Render server sleeps when idle, so client requests MUST use a timeout (60 s today) and show
  a "waking up" hint instead of hanging.

## Development Workflow

1. For a new feature or substantial change: `/speckit-specify` → (optional `/speckit-clarify`) →
   `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`. Small fixes MAY skip the spec but still
   follow every principle above.
2. Every plan includes a Constitution Check that names any principle the change touches and how it
   complies. A violation MUST be justified in the plan or the plan changed.
3. Before opening a PR, run locally: `pytest && ruff check .` (backend), `npm run typecheck && npm test`
   (app), `npx tsc -b && npx oxlint --deny-warnings && npm run build` (portal), and the RLS tests when
   SQL changed.
4. Merge only with green CI and a completed review.

## Governance

- This constitution overrides other practices and docs in this repo. Where a doc disagrees with it,
  the doc is fixed.
- Amendments are made by PR that edits this file, explains the reason, and updates the version:
  MAJOR for removing or redefining a principle, MINOR for adding a principle or materially expanding
  one, PATCH for wording and clarifications.
- Every PR review checks compliance. Exceptions MUST be written down in the PR with the reason and a
  follow-up task to remove them.
- The constitution is reviewed at the end of each milestone and after any code review, and amended if
  the project has changed.

**Version**: 1.0.0 | **Ratified**: 2026-12-12 | **Last Amended**: 2026-12-12
