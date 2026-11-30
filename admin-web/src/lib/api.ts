import { supabase } from './supabase';

/** Base URL of the Flask backend (same one the iOS app's health checks hit). */
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';

const OFFLINE = "We couldn't reach the server. Check your connection and try again.";
const TOO_SLOW = 'The server is taking too long to answer. It may be waking up — please try again in a minute.';
/** The free Render server sleeps when idle and can take up to about a minute to wake; never wait forever. */
const REQUEST_TIMEOUT_MS = 60_000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    throw new Error(ctrl.signal.aborted ? TOO_SLOW : OFFLINE, { cause: e });
  } finally {
    clearTimeout(timer);
  }
}

export interface SignUpInput {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  /** join = an existing office (needs its code), create = a new office, none = skip for now. */
  officeMode: 'join' | 'create' | 'none';
  officeCode: string;
  officeName: string;
}

export interface SignUpResult {
  error: string | null;
  /** Set when a new office was created: share its join code with colleagues. */
  office?: { name: string; join_code: string } | null;
}

/**
 * Create a clinician account. It starts unconfirmed: Supabase emails a confirmation link, and the account
 * can't sign in until it's clicked (code review H1). The server's error messages are written for people.
 */
export async function provisionTherapist(input: SignUpInput): Promise<SignUpResult> {
  if (!API_BASE) return { error: 'The portal is not connected to the server yet.' };
  try {
    const resp = await fetchWithTimeout(`${API_BASE}/admin/therapists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: input.email.trim(),
        password: input.password,
        first_name: input.firstName.trim(),
        last_name: input.lastName.trim(),
        office_code: input.officeMode === 'join' ? input.officeCode.trim() : undefined,
        office_name: input.officeMode === 'create' ? input.officeName.trim() : undefined,
      }),
    });
    const body = await resp.json().catch(() => ({}));
    if (resp.status === 201) return { error: null, office: body.office ?? null };
    return { error: typeof body.error === 'string' ? body.error : 'Something went wrong creating your account. Please try again.' };
  } catch (e) {
    return { error: e instanceof Error ? e.message : OFFLINE };
  }
}

// ---------- Authenticated calls (invitations + transfers) ----------

export type InviteDisplayStatus = 'pending' | 'expired' | 'declined' | 'revoked' | 'accepted';

export interface Invitation {
  id: string;
  email: string;
  patient_name: string | null;
  code: string;
  status: string;
  display_status: InviteDisplayStatus;
  email_sent_at: string | null;
  created_at: string;
  expires_at: string;
  responded_at: string | null;
}

export interface DeliveryInfo {
  email_sent: boolean;
  /** null when sent; "not_configured" when the server has no RESEND_API_KEY; otherwise why sending failed. */
  email_error: string | null;
  invite_link: string;
}

export interface Colleague {
  id: string;
  name: string;
}

export interface Office {
  id: string;
  name: string | null;
  /** Colleagues enter this when they create their account to join the office. */
  join_code: string | null;
}

type ApiResult<T> = { data: T | null; error: string | null };

async function authed<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  if (!API_BASE) return { data: null, error: 'The portal is not connected to the server yet.' };
  try {
    const { data: s } = await supabase.auth.getSession();
    const token = s.session?.access_token;
    if (!token) return { data: null, error: 'Your session expired. Please sign in again.' };
    const resp = await fetchWithTimeout(`${API_BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { data: null, error: typeof body.error === 'string' ? body.error : 'Something went wrong. Please try again.' };
    }
    return { data: body as T, error: null };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : OFFLINE };
  }
}

export const listInvitations = () => authed<{ invitations: Invitation[] }>('/therapist/invitations');

export const createInvitation = (email: string, patientName: string) =>
  authed<{ invitation: Invitation } & DeliveryInfo>('/therapist/invitations', {
    method: 'POST',
    body: JSON.stringify({ email, patient_name: patientName }),
  });

export const resendInvitation = (id: string) =>
  authed<{ invitation: Invitation } & DeliveryInfo>(`/therapist/invitations/${id}/resend`, { method: 'POST' });

export const revokeInvitation = (id: string) =>
  authed<{ invitation: Invitation }>(`/therapist/invitations/${id}/revoke`, { method: 'POST' });

export const listColleagues = () => authed<{ colleagues: Colleague[]; office: Office | null }>('/therapist/colleagues');

export const transferPatient = (patientId: string, toTherapistId: string) =>
  authed<{ ok: boolean }>(`/therapist/patients/${patientId}/transfer`, {
    method: 'POST',
    body: JSON.stringify({ to_therapist_id: toTherapistId }),
  });

export function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

// ---------- Patients + programs (Flow 5 roster, Flow 6 program editor) ----------

/** The browser's own calendar day (YYYY-MM-DD), so "today" follows the clinician's time zone. */
export function localDateString(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export type RosterStatus = 'on-track' | 'missed' | 'none';

export interface RosterPatient {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  email: string | null;
  program: { exercise_count: number; body_areas: string[]; days_of_week: number[] };
  adherence_pct: number | null;
  last_session_date: string | null;
  status: RosterStatus;
}

export interface ProgramExercise {
  id: string;
  slug: string;
  name: string;
  body_area: string;
  description: string | null;
  /** 'manual' = a custom activity this clinician wrote; the patient just checks it off. */
  sensor_mode: 'tilt' | 'rotation' | 'manual';
  default_sets: number;
  default_reps: number;
  est_minutes: number | null;
  difficulty: string | null;
  accent_color: string | null;
  tags: string[] | null;
}

export interface ProgramPlan {
  plan_id: string;
  sets: number;
  reps: number;
  days_of_week: number[];
  start_date: string | null;
  status: string;
  sort_order: number;
  exercise: ProgramExercise;
}

export interface RecentSession {
  id: string;
  local_date: string;
  completed_at: string | null;
  exercise_name: string;
  reps_completed: number | null;
  target_reps_total: number | null;
  avg_rom_degrees: number | null;
  /** 0–100 (sessions recorded before form scoring have none). */
  form_score?: number | null;
  duration_seconds: number | null;
  completed: boolean;
  /** A manual activity the patient checked off (no reps / range / time). */
  manual: boolean;
}

export interface PatientProgram {
  date: string;
  patient: { id: string; name: string; email: string | null };
  program: ProgramPlan[];
  other_programs: (ProgramPlan & { therapist_name: string })[];
  today: ProgramPlan[];
  stats: {
    adherence_pct: number | null;
    streak: number;
    rom_change_deg: number | null;
    last_session_date: string | null;
    status: RosterStatus;
  };
  recent_sessions: RecentSession[];
}

export interface ProgramItemInput {
  /** Library exercise, or an existing manual activity being kept/edited. Omit for a new manual activity. */
  exercise_id?: string;
  sets: number;
  reps: number;
  days_of_week: number[];
  /** Set for a manual (check-off) activity. */
  manual?: { name: string; instructions: string };
}

export const isManualExercise = (ex: { sensor_mode: string } | null | undefined) => ex?.sensor_mode === 'manual';
export const MANUAL_NAME_MAX = 80;
export const MANUAL_INSTRUCTIONS_MAX = 500;

export const listPatients = () =>
  authed<{ date: string; patients: RosterPatient[] }>(`/therapist/patients?date=${localDateString()}`);

export const getPatientProgram = (patientId: string) =>
  authed<PatientProgram>(`/therapist/patients/${patientId}/program?date=${localDateString()}`);

export const savePatientProgram = (patientId: string, items: ProgramItemInput[]) =>
  authed<PatientProgram>(`/therapist/patients/${patientId}/program`, {
    method: 'PUT',
    body: JSON.stringify({ start_date: localDateString(), items }),
  });

export const listLibrary = () => authed<{ exercises: ProgramExercise[]; count: number }>('/therapist/exercises');

/** Sun..Sat, matching days_of_week (0 = Sunday). */
export const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatDays(days: number[]): string {
  const set = [...new Set(days)].sort();
  if (set.length === 7) return 'Every day';
  if (set.join() === '1,2,3,4,5') return 'Weekdays';
  if (set.length === 0) return 'No days';
  // list in Mon→Sun order
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => set.includes(d)).map((d) => DAY_NAMES[d]).join(' · ');
}

export function formatShortDate(iso: string | null): string {
  if (!iso) return 'Never';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yest.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
