# Feature Specification: Patient Progress Screen

**Feature Branch**: `feat/patient-progress`

**Created**: 2026-12-13

**Status**: Ready for planning

**Input**: User description: "Patients can only see today's program and a 30-day adherence number on the
home screen, so they can't tell whether they're actually getting better or keeping up over time. Add a
Progress screen to the patient app that shows, for the last week, month, or all time: how much of their
assigned program they completed, how their range of motion has changed for each exercise, their average
form score, and a list of their past sessions. Seeing real improvement keeps patients motivated to keep
doing their exercises at home, which is the whole point of Kinetic. This is feature F08 in docs/features.md
and Flow 4 in docs/user-flows.md."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See my recent sessions and how consistent I've been (Priority: P1)

A patient opens their progress from the home screen and sees, for the selected period, the percentage of
their scheduled exercises they completed and a list of their past sessions (newest first), each with the
exercise, the day, how long it took and how many reps they did out of the target.

**Why this priority**: Consistency is what drives recovery at home, and this is the part a patient can act
on right away ("I missed three days, I need to catch up"). It also works for every patient, including ones
whose program only has check-off activities with no motion measurements.

**Independent Test**: Sign in as a demo patient with a few logged sessions, open Progress, and check the
adherence number and the session list against what was actually done.

**Acceptance Scenarios**:

1. **Given** a patient who was scheduled 10 exercises in the last 7 days and completed 8, **When** they open
   Progress with "Week" selected, **Then** they see 80% adherence for the week.
2. **Given** a patient with logged sessions, **When** they open Progress, **Then** the sessions in the selected
   period are listed newest first with exercise name, day, duration and reps done out of the target.
3. **Given** a session the patient ended early, **When** it appears in the list, **Then** it is marked as ended
   early rather than shown as complete.
4. **Given** a check-off activity the patient ticked off, **When** it appears in the list, **Then** it is shown
   as checked off, with no duration, reps or measurements.
5. **Given** a patient with no sessions at all, **When** they open Progress, **Then** they see a friendly
   message that their history will appear after their first completed exercise, not empty charts or zeros.

---

### User Story 2 - See whether my range of motion is improving (Priority: P2)

For each motion-tracked exercise they've done in the selected period, the patient can see a simple trend of
their range of motion over time and how much it changed from the start of the period to the end.

**Why this priority**: This is the "am I getting better?" answer and the main motivation boost, but it only
applies once a patient has several measured sessions, so it builds on Story 1.

**Independent Test**: Use a demo patient with measured sessions of one exercise on several different days
whose range of motion increases, open Progress, and confirm the trend goes up and the change matches the
first and last measurements.

**Acceptance Scenarios**:

1. **Given** measured sessions of Shoulder Flexion at 95° early in the month and 110° at the end, **When** the
   patient selects "Month", **Then** the Shoulder Flexion trend rises and shows a change of about +15°.
2. **Given** measured sessions of more than one exercise, **When** the patient views the trend, **Then** they
   can switch between exercises, and the exercise with the most measured sessions is shown first.
3. **Given** a stretch of the period with no measured sessions (for example two weeks off), **When** the trend
   is shown, **Then** that stretch appears as a gap, not as a made-up line joining the points on either side.
4. **Given** fewer than two measured sessions of an exercise in the period, **When** the trend is shown,
   **Then** no change number is shown for it (there is nothing to compare yet).

---

### User Story 3 - Switch the time period and see my form (Priority: P3)

The patient can switch between Week, Month and All time, and everything on the screen updates to that
period, including their average form score for motion-tracked sessions.

**Why this priority**: Comparing periods and seeing form quality add context, but the screen is already
useful with a single default period.

**Independent Test**: With a demo patient who has sessions older than 30 days, switch between the three
periods and confirm the numbers and the session list change to match.

**Acceptance Scenarios**:

1. **Given** the Progress screen, **When** it first opens, **Then** "Month" is selected.
2. **Given** sessions both 3 days ago and 45 days ago, **When** the patient switches from "Week" to
   "All time", **Then** the older session appears in the list and the numbers are recalculated.
3. **Given** motion-tracked sessions with form scores of 70 and 90 in the period, **When** the patient views
   Progress, **Then** the average form score shows 80.
4. **Given** a period with only check-off activities, **When** the patient views Progress, **Then** the form
   score and range-of-motion areas say there are no measurements yet instead of showing 0.

---

### Edge Cases

- **Today not finished yet**: exercises due today that aren't done yet don't count against adherence until the
  day is over, so the number doesn't drop every morning (same rule as the home screen).
- **Nothing scheduled in the period** (new patient, or program paused): adherence shows "no data yet" instead
  of 0% or 100%.
- **Sessions waiting on the phone** (saved offline and not uploaded yet): they are uploaded before progress is
  loaded, so a just-finished session appears.
- **No connection or the server is waking up**: the patient sees the usual "waking up" hint after a few
  seconds and a clear error with a way to retry, never an endless spinner.
- **Practice runs** from the exercise library: these are not saved today, so they never appear.
- **Exercises from more than one clinician**: all of the patient's own sessions are included.
- **Very long history**: "All time" covers at most the last 12 months, and the session list shows at most the
  50 most recent sessions in the period.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Patients MUST be able to open a Progress screen from the home screen.
- **FR-002**: The Progress screen MUST offer three periods: Week (last 7 days), Month (last 30 days) and All
  time (since the patient's first scheduled day or first session, whichever is earlier, up to the last 12
  months). Month MUST be selected by default.
- **FR-003**: For the selected period the screen MUST show adherence: completed scheduled exercises divided by
  scheduled exercises, as a whole percentage, using the same rules as the home screen (today counts only once
  it's complete; ended-early sessions don't count as done).
- **FR-004**: The screen MUST show the patient's average form score over motion-tracked sessions in the
  period, as a whole number out of 100.
- **FR-005**: For each motion-tracked exercise with measurements in the period, the screen MUST show a
  range-of-motion trend made of points grouped by time (by day for Week, by week otherwise, never more than
  12 points), where a group with no measurements is a visible gap.
- **FR-006**: Each range-of-motion trend MUST show the change in degrees between the first and last measured
  session in the period, or no change if there are fewer than two.
- **FR-007**: When there is more than one exercise with measurements, the patient MUST be able to choose which
  exercise's trend to view; the one with the most measured sessions is shown first.
- **FR-008**: The screen MUST list the patient's sessions in the period, newest first, at most 50, each showing
  exercise name, day, duration, reps done out of the target, and whether it was completed, ended early, or a
  checked-off activity.
- **FR-009**: When the patient has never logged a session, the screen MUST show an empty state explaining that
  history appears after the first completed exercise.
- **FR-010**: Where a number can't be calculated (nothing scheduled, nothing measured), the screen MUST say so
  in words rather than show 0.
- **FR-011**: A patient MUST only ever see their own progress. Clinicians cannot use this screen's data source,
  and nothing about another patient is ever returned.
- **FR-012**: Viewing progress MUST NOT change any data.
- **FR-013**: Sessions saved on the phone but not yet uploaded MUST be uploaded before progress is loaded.
- **FR-014**: The screen MUST follow the app's accessibility rules: large text, large touch targets, and
  meaning never shown by color or a chart alone (every chart has its key number in text).
- **FR-015**: If progress can't be loaded, the patient MUST see a plain-language error and be able to retry,
  with the "server waking up" hint after a few seconds of waiting.

### Key Entities

- **Session**: one time the patient did (or checked off) an assigned exercise on a given day; has the exercise,
  day, duration, reps done and target, range of motion and form score when measured, and whether it was
  completed or ended early.
- **Scheduled exercise**: an exercise assigned to the patient on certain days of the week between a start and
  optional end date; used to work out what was due on each day.
- **Progress summary**: what the screen shows for one period: adherence, average form score, a range-of-motion
  trend per exercise, and the session list. Calculated each time; never stored.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A patient can go from the home screen to their progress in one tap, and the screen is readable
  within 3 seconds when the server is awake.
- **SC-002**: For a prepared demo patient, adherence, average form score, range-of-motion change and the
  session list match hand-calculated values exactly for all three periods.
- **SC-003**: In a test where a patient skips two weeks, the trend for that period shows a visible gap in 100%
  of cases.
- **SC-004**: Requests for progress by a clinician account or without signing in are refused 100% of the time,
  and no response ever contains another patient's data.
- **SC-005**: During the class demo, a viewer can answer "is this patient improving and keeping up?" from the
  Progress screen alone, without the clinician portal.

## Assumptions

- Applies to the iPhone patient app only; the clinician portal already has its own patient detail view (F12).
- The screen opens from a button on the home screen. A bottom tab bar (as in the mockup) is not part of this
  change because the app has no tab bar yet.
- Form score is shown as one average for the period (as in mockup p6); a separate form-score trend chart is
  out of scope for this change.
- Ranges are counted in the patient's own calendar days, like the rest of the app.
- Practice runs are not saved, so they cannot appear here.
- Demo accounts only: Kinetic is not cleared for real patient data (see `docs/compliance.md`).
