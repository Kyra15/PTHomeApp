---
description: "Task list for the Patient Progress Screen"
---

# Tasks: Patient Progress Screen

**Input**: Design documents from `specs/001-patient-progress/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/patient-progress.md

**Tests**: Required by the constitution (Principle III): pytest for every backend change, Node tests for pure
app helpers, manual checks for what can't be automated.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependencies)
- **[Story]**: US1 = sessions + adherence, US2 = range-of-motion trend, US3 = periods + form score

---

## Phase 1: Setup

- [ ] T001 Move `LOG_COLUMNS` from `backend/app/routes/care.py` to `backend/app/common.py` and import it in
      `care.py` (Principle I: shared helpers live in `common.py`); run `pytest` to confirm no behavior change

---

## Phase 2: Foundational (blocks all stories)

- [ ] T002 Create `backend/app/progress.py` with the period rules from data-model.md (`Period.range`,
      `Period.from`, `Period.days`, `Period.bucket_days`): `RANGES`, `MAX_HISTORY_DAYS = 365`,
      `MAX_POINTS = 12`, `period_start()`, `bucket_days()`, `buckets()`
- [ ] T003 [P] Write pure tests for T002 in `backend/tests/test_progress.py`: week/month/all starts, 12-month cap,
      start never after today, bucket counts (7 / 5 / ≤ 12), oldest bucket clipped at `from`
- [ ] T004 Add `GET /patient/progress` to `backend/app/routes/program.py`: `@require_role("patient")`, validate
      `date` and `range` (400s from the contract), load the caller's plans, logs since today − 364 with
      `LOG_COLUMNS`, exercise names and a `has_history` check; return `date`, `range`, `from`, `days`,
      `has_history`; update the module docstring
- [ ] T005 [P] Add `ProgressRange`, `ProgressResponse` (and nested) types and `getProgress(range)` to
      `src/lib/api.ts`, matching contracts/patient-progress.md
- [ ] T006 [P] Add the `Progress` route to `src/navigation/types.ts` and `src/navigation/RootNavigator.tsx`
- [ ] T007 Route tests in `backend/tests/test_progress.py`: 401 without a token, 403 for a therapist, 400 for a
      bad `range` and a bad `date`, another patient's logs never counted, database unchanged after the call

**Checkpoint**: endpoint answers with the period; the app can navigate to an empty Progress screen.

---

## Phase 3: User Story 1 - Sessions and consistency (P1) 🎯 MVP

**Goal**: adherence for the period and the session list, with the empty state.
**Independent test**: a demo patient's adherence and list match what was done (spec US1).

- [ ] T008 [US1] In `backend/app/progress.py` add `session_rows()` (data-model.md `Session row`: newest first,
      max 50, `target_reps_total`, `manual`, `completed`) and include `adherence_pct` (via
      `schedule.adherence_pct` with `window=days`), `sessions` and `sessions_total` in the response
- [ ] T009 [P] [US1] Tests in `backend/tests/test_progress.py`: 8 of 10 scheduled → 80% for the week;
      unfinished today doesn't count; nothing scheduled → `null`; ended-early and manual rows flagged;
      newest first; limit of 50 with the right `sessions_total`; sessions from two clinicians both
      counted; empty patient → `has_history: false`
- [ ] T010 [P] [US1] Create `src/lib/progressFormat.ts` (pure, no React imports): `sessionDayLabel()`
      (Today / Yesterday / weekday + date), `formatDuration()`, `repsLabel()`, `percentLabel()`
- [ ] T011 [P] [US1] Tests in `src/lib/__tests__/progressFormat.test.ts` for T010
- [ ] T012 [US1] Create `src/screens/ProgressScreen.tsx`: header with back button, adherence tile, session list
      (Completed / Ended early / Checked off, never color alone), empty state, loading with `useSlowHint`,
      error with **Try again** and `CheckConnectionLink`, pull to refresh; upload queued sessions
      (`flushQueue`) before loading (FR-013)
- [ ] T013 [US1] Add a "Your Progress" `BigButton` to `src/screens/DashboardScreen.tsx` that navigates to
      `Progress` (keep the change minimal; see plan Complexity Tracking)

**Checkpoint**: US1 works on its own (spec US1 acceptance 1–5).

---

## Phase 4: User Story 2 - Range-of-motion trend (P2)

**Goal**: per-exercise trend with gaps and the change in degrees.
**Independent test**: rising measurements show a rising line and the right change; a skipped stretch is a gap.

- [ ] T014 [US2] In `backend/app/progress.py` add `rom_trends()` (data-model.md `ROM trend` and `Trend point`:
      bucket means rounded to 1 decimal, `null` gaps, `change_deg` last − first by date and time, `null` under
      two sessions, sorted by `measured_sessions` then name) and add `rom_trends` to the response
- [ ] T015 [P] [US2] Tests in `backend/tests/test_progress.py`: 95° → 110° gives +15; two-week break gives
      `null` buckets; one session gives `change_deg: null`; manual activities never appear; most-measured
      exercise first
- [ ] T016 [P] [US2] Add `trendSegments()` (split points into runs of non-null values) and `changeLabel()`
      to `src/lib/progressFormat.ts`, with tests in `src/lib/__tests__/progressFormat.test.ts`
- [ ] T017 [US2] Create `src/components/TrendChart.tsx` on `react-native-svg`: one polyline per segment, dots
      for every point, first/last date labels, `accessibilityLabel` with the change in words
- [ ] T018 [US2] Add the range-of-motion card to `ProgressScreen.tsx`: exercise chips when there's more than one
      trend, the chart, the change in text, and "No measurements yet" when there are none

**Checkpoint**: US2 acceptance 1–4 pass.

---

## Phase 5: User Story 3 - Periods and form score (P3)

**Goal**: Week / Month / All time switching and the average form score.
**Independent test**: switching periods changes numbers and list; form scores 70 and 90 → 80.

- [ ] T019 [US3] In `backend/app/progress.py` add `form_score_avg()` (data-model.md `Summary numbers`) and add
      it to the response
- [ ] T020 [P] [US3] Tests in `backend/tests/test_progress.py`: 70 and 90 → 80; only manual check-offs →
      `null`; a 45-day-old session appears for `all` and not for `month`
- [ ] T021 [US3] Add the Week / Month / All time segmented control (Month default, ≥ 72 px targets,
      `accessibilityState.selected`) and the form-score tile to `ProgressScreen.tsx`; keep each period's last
      response so switching back is instant

**Checkpoint**: all three stories work together.

---

## Phase 6: Polish & cross-cutting

- [ ] T022 [P] Docs: README status, F08 status in `docs/features.md` (form-score trend deferred), Flow 4 in
      `docs/user-flows.md` (button instead of tab), task 3.6 in `docs/project-plan/tasks.csv`, a Progress step
      in `docs/demo-checklist.md`
- [ ] T023 Run every CI check locally: `pytest -q --cov=app --cov-fail-under=90`, `ruff check .`,
      `npm run typecheck`, `npm test`
- [ ] T024 Manual check on an iPhone following quickstart.md; take the screenshot for the PR

---

## Dependencies & execution order

- T001 → T002 → T004 → T007; T003 after T002; T005, T006 independent of the backend.
- US1 (T008–T013) needs Phase 2. US2 (T014–T018) and US3 (T019–T021) need US1's screen (T012) for their UI
  tasks, but their backend tasks only need T004.
- Polish after all stories.

## Parallel examples

- After T002: T003 (backend tests) ‖ T005 (API types) ‖ T006 (navigation).
- Within US1: T009 ‖ T010 ‖ T011 while T008 is reviewed.
- Within US2: T015 ‖ T016.

## Implementation strategy

MVP = Phases 1–3 (US1): already gives patients their history and consistency. Then US2 (the motivation piece),
then US3. Commit after each phase with `Backend:` / `App:` / `Docs:` messages.
