/**
 * Replays synthetic 50 Hz sensor traces through the rep detector. Run: npm test
 * (Node's built-in test runner; no device needed.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assessCalibration, formLabel, newRotationState, newTiltState, sessionFormScore, stepRotation, stepTilt,
  type Vector,
} from '../motion.ts';

const HZ = 50;
const DT = 1 / HZ;
const rad = (d: number) => (d * Math.PI) / 180;

// Phone hanging at the side, screen facing the body: gravity points down the phone's -y axis.
const START: Vector = { x: 0, y: -1, z: 0 };
/** Arm raised forward by θ (rotation about the phone's x axis). */
const forward = (deg: number): Vector => ({ x: 0, y: -Math.cos(rad(deg)), z: -Math.sin(rad(deg)) });
/** Arm raised out to the side by θ (rotation about the phone's z axis). */
const sideways = (deg: number): Vector => ({ x: Math.sin(rad(deg)), y: -Math.cos(rad(deg)), z: 0 });

/** One rep: 0 → peak → 0 over `seconds`, as accelerometer samples. */
function rep(pose: (deg: number) => Vector, peakDeg: number, seconds = 2): Vector[] {
  const n = Math.round(seconds * HZ);
  return Array.from({ length: n + 10 }, (_, i) => pose(peakDeg * Math.sin(Math.PI * Math.min(1, i / n))));
}

function runTilt(samples: Vector[]) {
  const s = newTiltState(START);
  const reps: { romDeg: number; formScore: number }[] = [];
  for (const sample of samples) {
    const step = stepTilt(s, sample, { targetDeg: 70, returnDeg: 20 });
    if (step.rep) reps.push(step.rep);
  }
  return reps;
}

// seeded random, so the test is the same every run
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
}

test('clean forward raises count once each, with the range of motion', () => {
  const reps = runTilt([...rep(forward, 85), ...rep(forward, 80), ...rep(forward, 90)]);
  assert.equal(reps.length, 3);
  for (const r of reps) {
    assert.ok(r.romDeg >= 75 && r.romDeg <= 91, `rom ${r.romDeg}`);
    assert.equal(r.formScore, 100);
  }
});

test('a raise that stops short of the target does not count', () => {
  assert.equal(runTilt(rep(forward, 60)).length, 0);
});

test('after the first rep, tilting sideways instead does not count', () => {
  const reps = runTilt([...rep(forward, 85), ...rep(sideways, 85), ...rep(sideways, 85), ...rep(forward, 85)]);
  assert.equal(reps.length, 2, 'only the two forward raises count');
});

/** A raise in a direction `offDeg` away from straight forward (0 = forward, 90 = straight out to the side). */
const diagonal = (offDeg: number) => (deg: number): Vector => ({
  x: Math.sin(rad(offDeg)) * Math.sin(rad(deg)),
  y: -Math.cos(rad(deg)),
  z: -Math.cos(rad(offDeg)) * Math.sin(rad(deg)),
});

test('a rep that wanders a bit off-plane counts but scores lower; one far off-plane does not count', () => {
  const slightly = runTilt([...rep(forward, 85), ...rep(diagonal(50), 100)]);
  assert.equal(slightly.length, 2);
  assert.ok(slightly[1].formScore < 100 && slightly[0].formScore === 100, `scores ${slightly.map((r) => r.formScore)}`);
  const farOff = runTilt([...rep(forward, 85), ...rep(diagonal(70), 100)]);
  assert.equal(farOff.length, 1);
  const smallWobble = runTilt([...rep(forward, 85), ...rep(diagonal(20), 85)]);
  assert.deepEqual(smallWobble.map((r) => r.formScore), [100, 100]); // natural variation isn't punished
});

test('calibration accepts a still phone and rejects one that is moving', () => {
  const r = rng(1);
  const still = Array.from({ length: 250 }, () => ({ x: (r() - 0.5) * 0.02, y: -1 + (r() - 0.5) * 0.02, z: (r() - 0.5) * 0.02 }));
  const result = assessCalibration(still);
  assert.ok(result.ok, `spread ${result.spreadDeg}`);
  assert.ok(Math.abs(result.baseline.y + 1) < 0.01);

  const moving = Array.from({ length: 250 }, (_, i) => forward(20 * Math.sin(i / 20)));
  assert.equal(assessCalibration(moving).ok, false);
  assert.equal(assessCalibration([]).ok, false);
});

function runRotation(gyro: Vector[], targetDeg: number) {
  const s = newRotationState();
  const scores: number[] = [];
  for (const w of gyro) {
    const step = stepRotation(s, w, DT, targetDeg);
    if (step.rep) scores.push(step.rep.formScore);
  }
  return { reps: scores.length, scores, leftover: s.cumulativeDeg };
}

test('steady circles count one rep per lap', () => {
  // 3 rad/s ≈ 172°/s for 6.5 s ≈ 1117° → 3 laps of 360°
  const gyro = Array.from({ length: Math.round(6.5 * HZ) }, () => ({ x: 0.1, y: 0.05, z: 3 }));
  const { reps, scores } = runRotation(gyro, 360);
  assert.equal(reps, 3);
  assert.ok(scores.every((s) => s >= 95), `scores ${scores}`);
});

test('back-and-forth twists still count (trunk rotation, external rotation)', () => {
  const gyro = Array.from({ length: 3 * HZ }, (_, i) => ({ x: 0, y: Math.sign(Math.sin((i / HZ) * 2 * Math.PI)) * 1.5, z: 0.05 }));
  const { reps } = runRotation(gyro, 70); // 1.5 rad/s * 3 s ≈ 258° → 3 reps of 70°
  assert.equal(reps, 3);
});

test('random tumbling counts far less than the old "add up all spinning" method', () => {
  const r = rng(7);
  const gyro = Array.from({ length: 6 * HZ }, () => {
    const v = { x: r() - 0.5, y: r() - 0.5, z: r() - 0.5 };
    const m = Math.hypot(v.x, v.y, v.z);
    return { x: (v.x / m) * 3, y: (v.y / m) * 3, z: (v.z / m) * 3 };
  });
  const oldMethodReps = Math.floor((3 * 57.3 * 6) / 360); // what the previous engine counted
  const { reps, scores } = runRotation(gyro, 360);
  assert.ok(oldMethodReps >= 2);
  assert.ok(reps < oldMethodReps, `new ${reps} vs old ${oldMethodReps}`);
  for (const s of scores) assert.ok(s < 70, `form ${s}`);
});

test('violent shaking never counts', () => {
  const gyro = Array.from({ length: 4 * HZ }, (_, i) => ({ x: 0, y: 0, z: i % 2 ? 9 : -9 })); // ~515°/s
  assert.equal(runRotation(gyro, 100).reps, 0);
});

test('session form score and label', () => {
  assert.equal(sessionFormScore([]), null);
  assert.equal(sessionFormScore([100, 90, 80]), 90);
  assert.equal(formLabel(null), null);
  assert.equal(formLabel(92), 'Smooth and steady');
  assert.match(formLabel(50) ?? '', /slower/);
});
