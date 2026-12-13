import { supabase } from './supabase';

/** Base URL of the Flask backend, e.g. https://kinetic-backend.onrender.com (no trailing slash). */
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? '';

export interface PendingInvitation {
  id: string;
  therapist_name: string;
  created_at: string | null;
  expires_at: string | null;
}

/** status: the HTTP status, or 0 when the server couldn't be reached / didn't answer in time. */
type ApiResult<T> = { data: T | null; error: string | null; code?: string; status?: number };

const OFFLINE = "We couldn't reach the server. Check your connection and try again.";
const TOO_SLOW = 'The server is taking too long to answer. It may be waking up — please try again in a minute.';
/**
 * The free Render server sleeps when idle and can take up to about a minute to wake, so requests wait a
 * while, but never forever (code review M4). Screens show "waking up" after SLOW_HINT_MS.
 */
export const REQUEST_TIMEOUT_MS = 60_000;
export const SLOW_HINT_MS = 5_000;

async function authed<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  if (!API_BASE) return { data: null, error: 'The app is not connected to the server yet.', status: 0 };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const { data: s } = await supabase.auth.getSession();
    const token = s.session?.access_token;
    if (!token) return { data: null, error: 'Please sign in again.', status: 401 };
    const resp = await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });
    const body = await resp.json().catch(() => ({}));
    if (resp.status === 401) {
      // The backend couldn't verify the sign-in: almost always the backend (e.g. on Render) is set to a different
      // Supabase project than the app, or its SUPABASE_URL / SUPABASE_SECRET_KEY aren't set.
      return {
        data: null,
        error: "The app server didn't accept your sign-in. Its Supabase settings probably don't match the app's — tap \"Check connection\" below.",
        code: 'unauthorized',
        status: 401,
      };
    }
    if (!resp.ok) {
      return {
        data: null,
        error: typeof body.error === 'string' ? body.error : 'Something went wrong. Please try again.',
        code: typeof body.code === 'string' ? body.code : undefined,
        status: resp.status,
      };
    }
    return { data: body as T, error: null, status: resp.status };
  } catch {
    return { data: null, error: ctrl.signal.aborted ? TOO_SLOW : OFFLINE, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export const getMyInvitations = () =>
  authed<{ invitations: PendingInvitation[]; email_confirmed: boolean }>('/patient/invitations');

export const acceptInvitation = (id: string) =>
  authed<{ linked: boolean; therapist_name: string }>(`/patient/invitations/${id}/accept`, { method: 'POST' });

export const declineInvitation = (id: string) =>
  authed<{ declined: boolean }>(`/patient/invitations/${id}/decline`, { method: 'POST' });

export const acceptByCode = (code: string) =>
  authed<{ linked: boolean; therapist_name: string }>('/patient/invitations/accept', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

// ---------- Today / schedule / sessions (tasks 1.7, 2.1–2.4) ----------

export interface LibraryExercise {
  id: string;
  slug: string;
  name: string;
  body_area: string;
  description: string | null;
  /** 'manual' = a custom activity from the care team that the patient just checks off (no motion tracking). */
  sensor_mode: 'tilt' | 'rotation' | 'manual';
  est_minutes: number | null;
  accent_color: string | null;
}

export const isManual = (item: { exercise: Pick<LibraryExercise, 'sensor_mode'> }) => item.exercise.sensor_mode === 'manual';

export interface TodayItem {
  plan_id: string;
  sets: number;
  reps: number;
  therapist_id: string;
  therapist_name: string;
  done: boolean;
  attempted: boolean;
  exercise: LibraryExercise;
}

export type DayState = 'done' | 'missed' | 'today' | 'upcoming' | 'rest';

export interface WeekDay {
  date: string;
  scheduled: number;
  done: number;
  complete: boolean;
  state: DayState;
  is_today: boolean;
}

export type TodayStatus = 'no_program' | 'paused' | 'ended' | 'rest_day' | 'due' | 'complete';

export interface TodayResponse {
  date: string;
  status: TodayStatus;
  exercises: TodayItem[];
  remaining_minutes: number;
  up_next: { date: string; exercises: TodayItem[] } | null;
  week: WeekDay[];
  streak: number;
  next_milestone: number | null;
  stats: { adherence_pct: number | null; rom_change_deg: number | null };
}

/** The phone's own calendar day (YYYY-MM-DD) — "today" follows the patient's time zone (F04). */
export function localDateString(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const getToday = () => authed<TodayResponse>(`/patient/today?date=${localDateString()}`);

export interface SessionUpload {
  /** Made on the phone; lets the server ignore a retry of an upload that already worked. */
  client_session_id: string;
  plan_id: string;
  local_date: string;
  reps_completed: number;
  sets_completed: number;
  target_sets: number;
  target_reps: number;
  duration_seconds: number;
  avg_rom_degrees: number | null;
  form_score: number | null;
  completed: boolean;
  summary: Record<string, unknown>;
}

/** Tick (done = true) or untick a manual activity for today. */
export const checkManualActivity = (planId: string, done: boolean) =>
  authed<{ plan_id: string; local_date: string; done: boolean }>(`/patient/manual/${planId}`, {
    method: 'POST',
    body: JSON.stringify({ local_date: localDateString(), done }),
  });

export const saveSession = (body: SessionUpload) =>
  authed<{ session: { id: string; local_date: string; completed: boolean }; duplicate?: boolean }>('/patient/sessions', {
    method: 'POST',
    body: JSON.stringify(body),
  });

// ---------- Progress (F08, specs/001-patient-progress) ----------

export type ProgressRange = 'week' | 'month' | 'all';

export interface TrendPoint {
  start: string;
  end: string;
  /** null = no measurements in this stretch: drawn as a gap, never filled in. */
  avg_rom_deg: number | null;
}

export interface RomTrend {
  exercise_id: string;
  exercise_name: string;
  measured_sessions: number;
  /** Last measured session minus the first in the period; null with fewer than two. */
  change_deg: number | null;
  points: TrendPoint[];
}

export interface ProgressSession {
  id: string;
  local_date: string;
  completed_at: string | null;
  exercise_name: string;
  duration_seconds: number | null;
  reps_completed: number | null;
  target_reps_total: number | null;
  /** false = ended early. */
  completed: boolean;
  /** A check-off activity from the care team (no motion tracking). */
  manual: boolean;
}

export interface ProgressResponse {
  date: string;
  range: ProgressRange;
  from: string;
  days: number;
  has_history: boolean;
  adherence_pct: number | null;
  form_score_avg: number | null;
  rom_trends: RomTrend[];
  sessions: ProgressSession[];
  sessions_total: number;
}

export const getProgress = (range: ProgressRange) =>
  authed<ProgressResponse>(`/patient/progress?date=${localDateString()}&range=${range}`);
