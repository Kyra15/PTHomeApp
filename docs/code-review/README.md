# Code review (Nov 22, 2026) and fixes (Nov 30, 2026)

The review covered the patient app, the clinician portal, the Flask backend, the Supabase schema, docs and
repository hygiene. It found 28 issues: 5 high, 12 medium, 11 low. All were fixed on Nov 30. Each line below
says what changed and how it's checked.

## High

| ID | Finding | Fix | Checked by |
|---|---|---|---|
| H1 | Clinician sign-up was open and the email was auto-confirmed | Accounts start unconfirmed (Supabase emails the link); staff API calls return `403 email_not_confirmed` until it's clicked; sign-up refuses to run if Supabase's "Confirm email" is off; 8+ character passwords | `tests/test_admin.py`, `test_linking.py::test_unconfirmed_clinician_is_locked_out` |
| H2 | Anyone could join an office by typing its name | Offices have join codes (migration 0009); joining needs the code, a taken name returns 409; members see the code on the Patients page | `test_admin.py` office tests, `test_linking.py::test_colleagues_only_same_office` |
| H3 | Patients could log sessions for any date | `local_date` (sessions, check-offs) and program `start_date` must be the server's UTC date ±1 day; `received_at` server timestamp added | `test_program.py::test_session_dates_must_be_today`, `test_care.py::test_program_start_date_must_be_today` |
| H4 | RLS still allowed direct writes that skipped validation | Insert/update/delete policies on `plans` and `exercise_logs` dropped; CHECK constraints mirror the API limits | `tests_rls.sql` (new direct-write checks), run in CI |
| H5 | No plan for health data | `docs/compliance.md`; "demo accounts only" banner in the portal | — |

## Medium

| ID | Finding | Fix | Checked by |
|---|---|---|---|
| M1 | Multi-step writes weren't atomic | Program saves go through one `save_program()` SQL transaction; a failed clinician sign-up deletes the half-made account and office | `test_care.py::test_save_is_all_or_nothing`, `test_admin.py::test_rolls_back_when_promotion_fails`, SQL tested on Postgres 16 |
| M2 | Duplicate session / check-off rows | `client_session_id` (unique) makes uploads idempotent; one manual check-off per plan per day (unique index; existing duplicates removed by 0009) | `test_program.py::test_session_upload_is_idempotent`, `test_care.py::test_manual_double_tap_race_logs_once` |
| M3 | A failed upload lost the session | Sessions are saved on the phone first (`src/lib/sessionQueue.ts`) and retried when Today opens | type-check; manual test |
| M4 | No request timeouts against a sleeping server | 60 s timeouts in the app and portal; "Waking up the server…" after 5 s | type-check; manual test |
| M5 | Motion tracking could be fooled and didn't judge form | Rep math moved to `src/engine/motion.ts`: calibration must be still; after the first rep, tilting in another direction doesn't count; rotation only counts turning around the main axis and ignores shaking; a 0–100 form score is saved and shown to patient and clinician | `src/engine/__tests__/motion.test.ts` (10 trace-replay tests) |
| M6 | Backgrounding during a rest didn't pause | Pausing freezes the rest countdown; Resume continues it | manual test |
| M7 | Stale closures hidden by a lint suppression | Sensor listeners call the latest callbacks through refs; suppressions removed | type-check |
| M8 | No rate limiting | Flask-Limiter: sign-up 5/h per IP, invites 30/h per clinician, invite codes 10/min | `test_linking.py::test_invites_and_codes_are_rate_limited`, `test_admin.py::test_signup_is_rate_limited` |
| M9 | No front-end tests | Rep-detection trace tests (`npm test`) | CI `app` job |
| M10 | No CI | `.github/workflows/ci.yml`: backend, database (migrations + RLS on Postgres 16), app, portal | — |
| M11 | Migrations applied by hand with no record | `schema_migrations` table; `/health` reports the version and warns when behind; CI applies every migration | `test_health.py::test_health_warns_when_a_migration_is_missing` |
| M12 | Extra round-trips per request | Verified tokens cached 60 s (profile still read fresh); N+1 lookup in `/patient/invitations` batched | `test_linking.py::test_auth_lookups_are_cached` |

## Low

| ID | Finding | Fix |
|---|---|---|
| L1 | Push code still live | Push endpoints, sender and `device_push_tokens` removed; docs updated |
| L2 | Dead schema | `health_profiles`, `users.assigned_therapist_id`, `is_therapist()` dropped (0009) |
| L3 | Config drift | Invite email uses `INVITE_TTL_DAYS`; `render.yaml` lists every env var; `requirements.txt` pinned, dev tools moved to `requirements-dev.txt` |
| L4 | App identity | Named Kinetic, bundle ID `com.kyramovva.kinetic`, iPhone only, Local Network permission only for builds that use a server on your Wi-Fi (`app.config.js`) |
| L5 | Thresholds bundled in the app | Kept on purpose (one JSON file feeds app, seed and tests); documented |
| L6 | Portal sign-up error mapping | The portal shows the server's own messages, which are written for people |
| L7 | Error text leaks | Raw exceptions are logged, not returned; invite responses no longer reveal whether an email has an account or is staff |
| L8 | Private cross-module imports | Shared helpers live in `backend/app/common.py` |
| L9 | Very large modules | Patient page split into `programDraft.ts`, `AddExerciseModal`, `ManualActivityModal` (692 → 471 lines); rep math out of the engine hook |
| L10 | Dashboard double load | Foreground reload skipped right after a focus load |
| L11 | Lint/audit noise | Ruff config added, 0 findings; oxlint 0 warnings (CI fails on new ones). The npm audit items are inside Expo's build tools, not the app |

## Repository hygiene

Removed `todo.md` and `docs/mockups/exercise-figures-preview.png`; moved dev-only SQL to `backend/scripts/dev/`;
fixed the README's status and folder names; fixed the project plan's broken reference and the task graph in
`tasks.csv` (self-dependency, a cycle, a missing task); `.gitignore` deduplicated and now ignores `*.patch`.
