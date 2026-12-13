# Implementation Plan: Patient Progress Screen

**Branch**: `feat/patient-progress` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-patient-progress/spec.md`

## Summary

Add a read-only `GET /patient/progress` endpoint to the Flask API that returns, for one period
(week / month / all), the patient's adherence, average form score, a range-of-motion trend per exercise and
their session list. The math lives in a new pure module, `backend/app/progress.py`, next to the existing
`schedule.py` (whose `adherence_pct` it reuses so the home screen and Progress agree). The iPhone app gets a
new `ProgressScreen` opened from a "Your Progress" button on the home dashboard, a small SVG `TrendChart`
that draws gaps as gaps, and pure formatting helpers with Node tests. This closes task 3.6 / feature F08
(form-score trend deferred, see research.md).

## Technical Context

**Language/Version**: Python 3.12 (backend), TypeScript 6 / React Native 0.86 with Expo SDK 57 (app)

**Primary Dependencies**: Flask 3, supabase-py 2 (backend); React Navigation 7, react-native-svg 15,
lucide-react-native (app). No new dependencies.

**Storage**: Supabase Postgres, existing tables `plans`, `exercise_logs`, `exercises`. Read-only; no migration.

**Testing**: pytest with the in-memory `tests/fakes.py` (CI: ruff + 90% coverage gate); Node's built-in test
runner for pure app helpers (`npm test`); `npm run typecheck`; manual check on an iPhone.

**Target Platform**: iPhone (iOS) app; Linux server on Render for the API.

**Project Type**: Mobile app + web service (plus the clinician portal, untouched by this change).

**Performance Goals**: Progress readable within 3 s on an awake server (SC-001): one request, at most four
small queries (plans, logs for ≤ 365 days, exercise names, a 1-row history check).

**Constraints**: Free Render server sleeps, so the 60 s client timeout and "waking up" hint apply; the
patient's own calendar day is "today"; accessibility tokens in `src/theme/theme.ts` (≥ 20 px text, ≥ 72 px
touch targets, color never the only signal).

**Scale/Scope**: Demo scale (a handful of patients, ≤ a few hundred sessions each). One endpoint, one screen,
one chart component, one helper module.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design (below).*

| Principle | How this plan complies | Status |
|---|---|---|
| I. Thin clients, one validating server | Progress is computed on the server from existing tables; the app makes one authenticated API call and does not query Supabase for it. Nothing is written (FR-012). Pure math in `backend/app/progress.py`, no Flask imports, like `schedule.py`. `LOG_COLUMNS` moves from `care.py` to `common.py` because two blueprints now need it. App formatting helpers are pure and live outside React. | PASS |
| II. Code quality | Type-checked TS, ruff-clean Python, PascalCase screen/component files, module docstring with the endpoint and rules. `DashboardScreen.tsx` is already 553 lines (over the ~500 SHOULD); this change adds only a button and a navigation call to it; see Complexity Tracking. | PASS (justified SHOULD) |
| III. Testing | New `backend/tests/test_progress.py` covers the pure functions and the route (auth, role, own data only, read-only, empty state, each period, gaps, limits). New `src/lib/__tests__/progressFormat.test.ts` for the app helpers. Coverage gate stays at 90%. Chart look and navigation are listed as manual checks in quickstart.md and the PR. | PASS |
| IV. Security & privacy | `@require_role("patient")`; every query filters on the caller's own id; therapists get 403, no token 401. Errors are generic (`date must be YYYY-MM-DD`, `range must be week, month or all`). No new secrets or env vars. Demo accounts only. A rate limit isn't added: it's a read like `/patient/today`, which isn't rate limited either. | PASS |
| V. Dependencies | None added; the chart uses the already-installed `react-native-svg`. | PASS |
| VI. Documentation | Update the `program.py` docstring, README status, F08 status in `docs/features.md`, Flow 4 in `docs/user-flows.md` (button, not a tab), task 3.6 in `docs/project-plan/tasks.csv`, and the demo checklist. No migration, so no schema version bump. | PASS |
| VII. Version control | Work on `feat/patient-progress`; separate `spec:`, `plan:`, `tasks:` commits, then `Backend: …` / `App: …` / `Docs: …` commits; PR to `main` with testing notes and screenshot. | PASS |

**Post-design re-check (after Phase 1)**: still PASS. The contract only exposes the caller's own rows; the
data model introduces no stored entity; the only file over the size guideline is touched minimally.

## Project Structure

### Documentation (this feature)

```text
specs/001-patient-progress/
├── spec.md
├── plan.md              # this file
├── research.md          # Phase 0
├── data-model.md        # Phase 1
├── quickstart.md        # Phase 1
├── contracts/
│   └── patient-progress.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
backend/
├── app/
│   ├── common.py              # + LOG_COLUMNS (moved from routes/care.py)
│   ├── progress.py            # NEW: pure period / bucket / trend / session-row functions
│   └── routes/
│       ├── care.py            # import LOG_COLUMNS from common
│       └── program.py         # + GET /patient/progress
└── tests/
    └── test_progress.py       # NEW

src/
├── lib/
│   ├── api.ts                 # + ProgressResponse types, getProgress()
│   ├── progressFormat.ts      # NEW: pure helpers (gap segments, labels, durations)
│   └── __tests__/progressFormat.test.ts   # NEW
├── components/TrendChart.tsx  # NEW: SVG line chart with gaps
├── screens/
│   ├── ProgressScreen.tsx     # NEW
│   └── DashboardScreen.tsx    # + "Your Progress" button
└── navigation/
    ├── types.ts               # + Progress route
    └── RootNavigator.tsx      # + Progress screen

docs/  (README.md, features.md, user-flows.md, demo-checklist.md, project-plan/tasks.csv)
```

**Structure Decision**: Uses the existing three-part layout (patient app at the repo root, `backend/`,
`admin-web/`). The clinician portal is not changed.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Adding to `DashboardScreen.tsx` (553 lines, over the ~500-line SHOULD in Principle II) | The home screen is where patients start, and F08 needs an entry point there | Splitting the dashboard first would double the size of this change and touch unrelated code; the addition is ~5 lines. Follow-up: split the dashboard's care-team and stats sections into components in a separate `refactor/` PR. |
