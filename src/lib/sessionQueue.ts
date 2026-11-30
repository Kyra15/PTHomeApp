import AsyncStorage from '@react-native-async-storage/async-storage';
import { saveSession, type SessionUpload } from './api';

/**
 * Finished sessions waiting to reach the server (code review M3). A session is written to the phone
 * BEFORE the upload starts, so leaving the summary screen or losing signal never loses the work; the
 * Today screen retries whatever is still here. Each session carries a client_session_id, so a retry of
 * an upload that actually went through is ignored by the server instead of counted twice.
 *
 * The server only accepts sessions dated the phone's real today (±1 day), so one that couldn't be sent
 * for longer than that is dropped with a message instead of retried forever.
 */
const KEY = 'kinetic.pendingSessions.v1';
const MAX_QUEUED = 50;

export type QueuedSession = SessionUpload & { queued_at: string };

/** RFC 4122 v4. Uses the platform's crypto when present; the fallback is fine for an idempotency key. */
export function newSessionId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function load(): Promise<QueuedSession[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

async function store(list: QueuedSession[]): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(list.slice(-MAX_QUEUED)));
  } catch {
    // Storage full or unavailable: the in-memory upload still runs.
  }
}

export async function enqueue(upload: SessionUpload): Promise<void> {
  const list = await load();
  if (!list.some((q) => q.client_session_id === upload.client_session_id)) {
    list.push({ ...upload, queued_at: new Date().toISOString() });
    await store(list);
  }
}

export async function pendingCount(): Promise<number> {
  return (await load()).length;
}

/** A refusal that retrying can't fix (bad data, plan gone, date no longer today). */
const isPermanent = (status?: number) => status === 400 || status === 404 || status === 409 || status === 413;

export interface UploadResult {
  ok: boolean;
  /** Still on the phone, will retry later. */
  queued: boolean;
  error: string | null;
}

/** Try to send one session now. It stays queued unless the server took it (or refused it for good). */
export async function upload(id: string): Promise<UploadResult> {
  const item = (await load()).find((q) => q.client_session_id === id);
  if (!item) return { ok: true, queued: false, error: null };
  const { queued_at: _queuedAt, ...body } = item;
  const res = await saveSession(body);
  if (!res.error || isPermanent(res.status)) {
    await store((await load()).filter((q) => q.client_session_id !== id));
    return { ok: !res.error, queued: false, error: res.error };
  }
  return { ok: false, queued: true, error: res.error };
}

let flushing: Promise<number> | null = null;

/** Send everything still queued (called when the Today screen loads). Returns how many are left. */
export function flushQueue(): Promise<number> {
  if (!flushing) {
    flushing = (async () => {
      for (const item of await load()) {
        const r = await upload(item.client_session_id);
        if (r.queued) break; // still offline / server asleep: try again next time
      }
      return pendingCount();
    })().finally(() => {
      flushing = null;
    });
  }
  return flushing;
}
