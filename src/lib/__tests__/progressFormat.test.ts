/** Progress screen helpers (F08). Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeLabel, formatDuration, periodWord, repsLabel, sessionDayLabel, sessionStatus, shortDate, trendSegments,
} from '../progressFormat.ts';

test('a break in the trend splits the line instead of joining across it', () => {
  assert.deepEqual(trendSegments([90, null, null, null, 99]), [[0], [4]]);
  assert.deepEqual(trendSegments([null, 95, 100, 104, 110]), [[1, 2, 3, 4]]);
  assert.deepEqual(trendSegments([80, 82, null, 85]), [[0, 1], [3]]);
  assert.deepEqual(trendSegments([null, null]), []);
  assert.deepEqual(trendSegments([]), []);
});

test('day labels', () => {
  assert.equal(sessionDayLabel('2026-11-30', '2026-11-30'), 'Today');
  assert.equal(sessionDayLabel('2026-11-29', '2026-11-30'), 'Yesterday');
  assert.equal(sessionDayLabel('2026-11-24', '2026-11-30'), 'Tue, Nov 24');
  assert.equal(sessionDayLabel('2026-12-31', '2027-01-02'), 'Thu, Dec 31'); // across a year
  assert.equal(shortDate('2026-03-08'), 'Mar 8');
});

test('durations and reps', () => {
  assert.equal(formatDuration(1020), '17 min');
  assert.equal(formatDuration(45), '45 sec');
  assert.equal(formatDuration(null), null);
  assert.equal(formatDuration(0), null);
  assert.equal(repsLabel(30, 30), '30/30 reps');
  assert.equal(repsLabel(12, null), '12 reps');
  assert.equal(repsLabel(null, 30), null);
});

test('change in range of motion, in words', () => {
  assert.equal(changeLabel(12.4, 'month'), '+12° this month');
  assert.equal(changeLabel(-3, 'week'), '−3° this week');
  assert.equal(changeLabel(0.2, 'all'), 'No change overall');
  assert.equal(changeLabel(null, 'month'), null);
  assert.equal(periodWord('all'), 'overall');
});

test('session status is always spelled out', () => {
  assert.equal(sessionStatus({ completed: true, manual: false }), 'Completed');
  assert.equal(sessionStatus({ completed: false, manual: false }), 'Ended early');
  assert.equal(sessionStatus({ completed: true, manual: true }), 'Checked off');
});
