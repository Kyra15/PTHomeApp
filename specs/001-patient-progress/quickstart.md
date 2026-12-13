# Quickstart: validating the Progress screen

## Automated checks

```bash
cd backend && pytest -q --cov=app --cov-fail-under=90 && ruff check .   # includes tests/test_progress.py
cd .. && npm run typecheck && npm test                                  # includes progressFormat tests
```

Expected: all green; coverage stays ≥ 90%.

## API check (backend running locally or on Render)

1. Sign in as a demo patient in the app (or get a patient access token).
2. `curl -H "Authorization: Bearer $TOKEN" "$API/patient/progress?range=week"` → 200 with the fields in
   [contracts/patient-progress.md](./contracts/patient-progress.md).
3. Same call with a clinician token → 403; with no token → 401; with `range=year` → 400.

## Manual check on an iPhone

Prerequisite: a demo patient with an assigned program (`backend/scripts/demo_setup.py` or the steps in
`docs/demo-checklist.md`) and a few completed sessions, including one ended early and one manual check-off.

1. Home screen → tap **Your Progress**. Month is selected.
2. Adherence and form score show numbers (or "No data yet" for a brand-new patient, never 0%).
3. The range-of-motion card shows a line for the most-practised exercise with a change in degrees; tapping
   another exercise chip switches the line.
4. Switch to **Week** and **All time**: numbers and the list update.
5. The session list shows newest first; the ended-early session says "Ended early"; the check-off says
   "Checked off" with no reps.
6. A new patient with no sessions sees the empty-state message instead of charts.
7. Turn on Airplane Mode and pull to refresh: a plain error with **Try again** appears.
8. With VoiceOver on, the adherence, form score and ROM change are read out as text.
