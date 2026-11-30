/**
 * Pure rep-detection math for the exercise engine — no React, no sensors, so it can be tested by replaying
 * sensor traces (see src/engine/__tests__/). useExerciseEngine feeds it live samples.
 *
 * Tilt exercises (accelerometer): progress is the angle between the phone's current orientation and the
 * one it had during calibration. The FIRST rep that reaches the target also records which way the limb
 * moved (the tilt axis). After that, movement in a different direction (e.g. sideways instead of forward)
 * stops counting toward the rep, so waving the phone around can't fake reps, and it lowers the form score.
 *
 * Rotation exercises (gyroscope): instead of adding up ALL spinning, the tracker learns the main axis the
 * patient is turning around (principal axis of recent angular velocity) and only counts rotation around
 * it. Back-and-forth movements (trunk twists, external rotation) still count; random shaking or flipping
 * the phone mostly doesn't. Very fast spins (over SHAKE_DEG_PER_SEC) never count.
 */

export type Vector = { x: number; y: number; z: number };

// ---------- vector helpers ----------
export const magnitude = (v: Vector) => Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
export const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vector, b: Vector): Vector => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export function normalize(v: Vector): Vector | null {
  const m = magnitude(v);
  return m > 1e-9 ? { x: v.x / m, y: v.y / m, z: v.z / m } : null;
}
export function vectorAngleDeg(a: Vector, b: Vector): number {
  const magA = magnitude(a);
  const magB = magnitude(b);
  if (magA === 0 || magB === 0) return 0;
  const cos = Math.max(-1, Math.min(1, dot(a, b) / (magA * magB)));
  return (Math.acos(cos) * 180) / Math.PI;
}
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const RAD_TO_DEG = 180 / Math.PI;

// ---------- calibration ----------
/** How much the phone may wobble while "holding still" (max angle of any sample from the average). */
export const CALIBRATION_MAX_SPREAD_DEG = 8;
/** |accel| must stay near 1 g: otherwise the phone was being moved, not held. */
export const CALIBRATION_MAX_G_ERROR = 0.15;

export interface CalibrationResult {
  ok: boolean;
  baseline: Vector;
  spreadDeg: number;
}

export function assessCalibration(samples: Vector[]): CalibrationResult {
  if (samples.length < 5) return { ok: false, baseline: { x: 0, y: 0, z: 1 }, spreadDeg: Infinity };
  const n = samples.length;
  const baseline = samples.reduce((acc, s) => ({ x: acc.x + s.x / n, y: acc.y + s.y / n, z: acc.z + s.z / n }), { x: 0, y: 0, z: 0 });
  const spreadDeg = Math.max(...samples.map((s) => vectorAngleDeg(s, baseline)));
  const ok = spreadDeg <= CALIBRATION_MAX_SPREAD_DEG && Math.abs(magnitude(baseline) - 1) <= CALIBRATION_MAX_G_ERROR;
  return { ok, baseline, spreadDeg };
}

// ---------- tilt ----------
/** Low-pass filter strength for the accelerometer (0–1; lower = smoother). 0.25 at 50 Hz ≈ 6 Hz cutoff. */
export const ACCEL_SMOOTHING = 0.25;
/** Below this tilt the direction is too noisy to judge. */
const DIRECTION_MIN_DEG = 15;
/** cos of the angle between this rep's tilt direction and the first rep's: ≥ ON = same plane, ≤ OFF = wrong way. */
const ON_PLANE_COS = 0.7; // ~45°
const OFF_PLANE_COS = 0.3; // ~73°

export interface TiltConfig {
  targetDeg: number;
  returnDeg: number;
}

export interface TiltState {
  baseline: Vector;
  filtered: Vector;
  leg: 'outbound' | 'inbound';
  /** Tilt axis recorded when the first rep reached the target; null until then. */
  referenceAxis: Vector | null;
  repPeak: number;
  /** Samples in this rep that were tilted enough to judge, and how many were off-plane. */
  judged: number;
  offPlane: number;
}

export interface TiltStep {
  /** Raw angle from the start position (degrees). */
  angle: number;
  /** Angle that counts toward the rep (lower when moving in the wrong direction). */
  effectiveAngle: number;
  progress: number;
  leg: 'outbound' | 'inbound';
  reachedTarget: boolean;
  /** Set when this sample completed a rep. */
  rep: { romDeg: number; formScore: number } | null;
  offPlane: boolean;
}

export function newTiltState(baseline: Vector): TiltState {
  return { baseline, filtered: baseline, leg: 'outbound', referenceAxis: null, repPeak: 0, judged: 0, offPlane: 0 };
}

/** Next rep starts: keep the baseline and learned direction, reset the per-rep counters. */
export function resetTiltRep(s: TiltState): void {
  s.leg = 'outbound';
  s.repPeak = 0;
  s.judged = 0;
  s.offPlane = 0;
}

export function stepTilt(s: TiltState, sample: Vector, cfg: TiltConfig): TiltStep {
  const f = s.filtered;
  s.filtered = {
    x: f.x + ACCEL_SMOOTHING * (sample.x - f.x),
    y: f.y + ACCEL_SMOOTHING * (sample.y - f.y),
    z: f.z + ACCEL_SMOOTHING * (sample.z - f.z),
  };
  const angle = vectorAngleDeg(s.filtered, s.baseline);

  // Which way is it tilting? The rotation axis that takes the baseline to the current orientation.
  let alignment = 1;
  let offPlane = false;
  const axis = angle >= DIRECTION_MIN_DEG ? normalize(cross(s.baseline, s.filtered)) : null;
  if (axis && s.referenceAxis) {
    const c = dot(axis, s.referenceAxis);
    alignment = clamp((c - OFF_PLANE_COS) / (ON_PLANE_COS - OFF_PLANE_COS), 0, 1);
    s.judged += 1;
    if (c < ON_PLANE_COS) {
      s.offPlane += 1;
      offPlane = true;
    }
  } else if (axis) {
    s.judged += 1;
  }
  const effectiveAngle = angle * alignment;
  s.repPeak = Math.max(s.repPeak, effectiveAngle);

  let reachedTarget = false;
  let rep: TiltStep['rep'] = null;
  let progress: number;
  if (s.leg === 'outbound') {
    progress = clamp(effectiveAngle / cfg.targetDeg, 0, 1);
    if (effectiveAngle >= cfg.targetDeg) {
      s.leg = 'inbound';
      reachedTarget = true;
      if (!s.referenceAxis && axis) s.referenceAxis = axis; // the first rep defines the direction
    }
  } else {
    const span = Math.max(1, cfg.targetDeg - cfg.returnDeg);
    progress = clamp((cfg.targetDeg - angle) / span, 0, 1);
    // Returning is judged on the raw angle: the limb has to actually come back.
    if (angle <= cfg.returnDeg) {
      rep = { romDeg: s.repPeak, formScore: planeScore(s.judged, s.offPlane) };
      resetTiltRep(s);
    }
  }
  return { angle, effectiveAngle, progress, leg: s.leg, reachedTarget, rep, offPlane };
}

function planeScore(judged: number, off: number): number {
  return judged ? Math.round(100 * (1 - off / judged)) : 100;
}

// ---------- rotation ----------
export const GYRO_NOISE_FLOOR_RAD_S = 0.06;
/** Faster than this is shaking, not exercising; it never counts. */
export const SHAKE_DEG_PER_SEC = 400;
/** How quickly the learned axis follows changes (seconds for old motion to fade to ~37%). */
const AXIS_MEMORY_SEC = 3;
/** Degrees of motion needed before the learned axis is trusted (until then all rotation counts). */
const AXIS_WARMUP_DEG = 45;

export interface RotationState {
  /** Decaying sum of ω ωᵀ (3×3, row-major): its main eigenvector is the axis being turned around. */
  scatter: number[];
  axis: Vector | null;
  warmupDeg: number;
  cumulativeDeg: number;
  /** Per-rep: degrees of motion seen, and how much of it was around the main axis. */
  totalDeg: number;
  onAxisDeg: number;
}

export interface RotationStep {
  degPerSec: number;
  progress: number;
  rep: { formScore: number } | null;
  counted: boolean;
}

export function newRotationState(): RotationState {
  return { scatter: [0, 0, 0, 0, 0, 0, 0, 0, 0], axis: null, warmupDeg: 0, cumulativeDeg: 0, totalDeg: 0, onAxisDeg: 0 };
}

export function resetRotationRep(s: RotationState): void {
  s.cumulativeDeg = 0;
  s.totalDeg = 0;
  s.onAxisDeg = 0;
}

function principalAxis(m: number[], guess: Vector | null): Vector | null {
  let v = guess ?? { x: 0.577, y: 0.577, z: 0.577 };
  for (let i = 0; i < 8; i++) {
    const next = normalize({
      x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
      y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
      z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
    });
    if (!next) return guess;
    v = next;
  }
  return v;
}

export function stepRotation(s: RotationState, w: Vector, dtSec: number, targetDeg: number): RotationStep {
  const radS = magnitude(w);
  const degPerSec = radS * RAD_TO_DEG;
  let counted = false;
  if (dtSec > 0 && radS > GYRO_NOISE_FLOOR_RAD_S) {
    const decay = Math.exp(-dtSec / AXIS_MEMORY_SEC);
    const c = [w.x, w.y, w.z];
    for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) s.scatter[r * 3 + k] = s.scatter[r * 3 + k] * decay + c[r] * c[k] * dtSec;
    s.axis = principalAxis(s.scatter, s.axis);

    const deg = degPerSec * dtSec;
    s.warmupDeg += deg;
    if (degPerSec <= SHAKE_DEG_PER_SEC) {
      const onAxis = s.axis && s.warmupDeg >= AXIS_WARMUP_DEG ? Math.abs(dot(w, s.axis)) * RAD_TO_DEG * dtSec : deg;
      s.cumulativeDeg += onAxis;
      s.totalDeg += deg;
      s.onAxisDeg += onAxis;
      counted = true;
    } else {
      s.totalDeg += deg; // shaking: hurts the form score, adds nothing to the rep
    }
  }
  let rep: RotationStep['rep'] = null;
  if (s.cumulativeDeg >= targetDeg) {
    const formScore = s.totalDeg ? Math.round((100 * s.onAxisDeg) / s.totalDeg) : 100;
    const carry = s.cumulativeDeg - targetDeg;
    resetRotationRep(s);
    s.cumulativeDeg = carry;
    rep = { formScore: clamp(formScore, 0, 100) };
  }
  return { degPerSec, progress: clamp(s.cumulativeDeg / targetDeg, 0, 1), rep, counted };
}

// ---------- session form score ----------
/** Points taken off a rep for each "too fast" warning during it. */
export const TOO_FAST_PENALTY = 15;

/** 0–100 average over the reps (null when no reps were counted). */
export function sessionFormScore(repScores: number[]): number | null {
  if (!repScores.length) return null;
  return Math.round(repScores.reduce((a, b) => a + b, 0) / repScores.length);
}

export function formLabel(score: number | null): string | null {
  if (score === null) return null;
  if (score >= 85) return 'Smooth and steady';
  if (score >= 65) return 'Good — try to keep each rep in the same direction';
  return 'Try slower, steadier reps in the same direction';
}
