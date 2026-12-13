/**
 * Pure helpers for the Progress screen (F08): labels, durations and splitting a trend into drawable runs.
 * No React or React Native imports, so `npm test` can run them in plain Node (see __tests__/).
 */

export type Range = 'week' | 'month' | 'all';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Indexes of the points to join with a line: one run per stretch of consecutive measured points. A null
 * (no measurements) ends the run, so a break shows as a gap instead of a line across it.
 */
export function trendSegments(values: (number | null)[]): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  values.forEach((v, i) => {
    if (v === null) {
      if (run.length) runs.push(run);
      run = [];
    } else {
      run.push(i);
    }
  });
  if (run.length) runs.push(run);
  return runs;
}

/** "Nov 30" */
export function shortDate(iso: string): string {
  const d = parseDay(iso);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** "Today", "Yesterday", or "Mon, Nov 30" (both dates are the phone's local YYYY-MM-DD). */
export function sessionDayLabel(iso: string, todayIso: string): string {
  const diff = Math.round((parseDay(todayIso).getTime() - parseDay(iso).getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return `${WEEKDAYS[parseDay(iso).getDay()]}, ${shortDate(iso)}`;
}

/** "45 sec", "17 min"; null when unknown. */
export function formatDuration(seconds: number | null): string | null {
  if (seconds === null || seconds <= 0) return null;
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  return `${Math.round(seconds / 60)} min`;
}

/** "30/30 reps", "12 reps"; null when no reps were counted. */
export function repsLabel(done: number | null, target: number | null): string | null {
  if (done === null) return null;
  return target ? `${done}/${target} reps` : `${done} reps`;
}

/** The period in words, for sentences like "+12° this month". */
export function periodWord(range: Range): string {
  return range === 'week' ? 'this week' : range === 'month' ? 'this month' : 'overall';
}

/** "+12° this month", "−3° this week", "No change this month"; null when there's nothing to compare. */
export function changeLabel(deg: number | null, range: Range): string | null {
  if (deg === null) return null;
  const rounded = Math.round(deg);
  if (rounded === 0) return `No change ${periodWord(range)}`;
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}° ${periodWord(range)}`;
}

/** The session's state in words (never color alone, per the theme rules). */
export function sessionStatus(s: { completed: boolean; manual: boolean }): 'Checked off' | 'Completed' | 'Ended early' {
  if (s.manual) return 'Checked off';
  return s.completed ? 'Completed' : 'Ended early';
}
