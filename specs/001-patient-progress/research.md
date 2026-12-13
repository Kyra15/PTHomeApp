# Research: Patient Progress Screen

No `NEEDS CLARIFICATION` items were left in the Technical Context. These are the design decisions made while
planning.

## 1. Where the numbers are calculated

- **Decision**: On the server, in a new pure module `backend/app/progress.py`, reusing
  `schedule.adherence_pct` with the period length as its window.
- **Rationale**: Principle I (one validating server, pure logic). The home screen's adherence already comes from
  `schedule.py`; reusing it guarantees the Month number on Progress equals the 30-day number on the home screen,
  with the same "today only counts once complete" rule (spec edge case).
- **Alternatives considered**: Computing in the app from a raw log download (duplicates schedule rules in
  TypeScript, sends more data than the screen needs, against least exposure); reading `exercise_logs`
  directly from Supabase in the app (allowed by RLS for reads, but the adherence rules would still have to be
  copied).

## 2. Periods and trend buckets

- **Decision**: Week = last 7 days, one point per day. Month = last 30 days, points per 7 days counted back
  from today (5 points; the oldest covers 2 days). All time = from the earliest plan start or session date,
  no more than 365 days back; 7-day points while that's ≤ 12 points, otherwise the bucket length grows to
  `ceil(days / 12)` so there are never more than 12 points.
- **Rationale**: Matches the spec (FR-002, FR-005); counting back from today keeps the newest point complete
  and current; 12 points fit an iPhone width at the app's large type sizes.
- **Alternatives considered**: Calendar weeks (Mon–Sun) leave a partial newest point that looks like a drop;
  monthly buckets for All time give too few points for a new patient.

## 3. Gaps in the trend

- **Decision**: A bucket with no measured sessions has `avg_rom_deg: null`. The chart splits the line at nulls
  and draws each run separately (a single point is drawn as a dot).
- **Rationale**: F08 and SC-003 forbid interpolating across breaks. The split logic is a pure helper
  (`trendSegments`) so it is unit-tested without a phone.

## 4. Range-of-motion trend per exercise

- **Decision**: One trend per motion-tracked exercise, ordered by number of measured sessions (then name); the
  app shows chips to switch. Change = last measured session − first measured session in the period, by date
  and time; `null` with fewer than two.
- **Rationale**: Different exercises have very different angles (a neck rotation vs. a knee extension), so
  averaging them into one line would be meaningless.

## 5. Form score

- **Decision**: One average for the period over sessions that have a form score, rounded to a whole number.
  No form-score trend chart in this change.
- **Rationale**: Mockup p6 shows a single form-score ring; keeps scope to a few days. F08's form-score trend is
  recorded as deferred in `docs/features.md`.

## 6. Session list

- **Decision**: Newest first, at most 50 within the period, with a total count. Manual check-offs are flagged
  `manual` and carry no duration/reps; ended-early sessions have `completed: false`.
- **Rationale**: FR-008; 50 rows is plenty for a month and keeps the response small.

## 7. Entry point

- **Decision**: A "Your Progress" button on the home dashboard, next to "Exercise Library".
- **Rationale**: The app is a native stack with no tab bar; adding a tab bar is a larger navigation change and
  out of scope (spec Assumptions).

## 8. Charting

- **Decision**: A small `TrendChart` component built on `react-native-svg` (already a dependency, also used by
  `Sparkline`).
- **Alternatives considered**: A chart library (victory-native, react-native-chart-kit): new dependency
  (Principle V) for one simple line chart.
