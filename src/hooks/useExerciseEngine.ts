import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { Accelerometer, Gyroscope } from 'expo-sensors';
import { Exercise, EnginePhase, SessionSummary, TiltLeg } from '../types/exercise';
import {
  assessCalibration, newRotationState, newTiltState, resetRotationRep, resetTiltRep, sessionFormScore, stepRotation, stepTilt,
  TOO_FAST_PENALTY, magnitude, type RotationState, type TiltState, type Vector,
} from '../engine/motion';
import { playSound } from '../utils/sound';
import { speak } from '../utils/speech';
import { hapticLight, hapticSuccess, hapticWarning } from '../utils/haptics';

/**
 * Task 2.4: sensor capture. Both the accelerometer and the gyroscope stream for the whole session at
 * SENSOR_HZ (50 Hz — the low end of the plan's 50–100 Hz target, and what expo-sensors sustains
 * comfortably on iPhone; see docs/project-plan/decisions/2.4-sensor-library.md). The achieved rate is
 * measured every second and saved with the session, so the library decision is backed by real data.
 *
 * React state is only updated ~12×/s (UI_INTERVAL_MS) even though samples arrive at 50 Hz, so the
 * screen doesn't re-render on every sample. Rep/flash/phase events are pushed immediately.
 *
 * The rep-counting math lives in src/engine/motion.ts (pure functions, tested by replaying traces).
 * This hook owns timing, sensors, sound/speech/haptics and React state.
 *
 * Sensor listeners are subscribed once per screen and call the LATEST callbacks through refs, so a
 * change in sets/reps can never leave them running stale logic.
 */
export const SENSOR_HZ = 50;
const SAMPLE_INTERVAL_MS = Math.round(1000 / SENSOR_HZ);
const UI_INTERVAL_MS = 80;
const CALIBRATION_SECONDS = 5;
const REST_SECONDS = 30;
const TOO_FAST_DEG_PER_SEC = 220;
const TOO_FAST_COOLDOWN_MS = 4500;
/** Re-run calibration at most this many times if the phone wasn't held still (then accept it). */
const MAX_CALIBRATION_RETRIES = 2;
/** Consecutive off-direction samples (~0.6 s) before the "same direction" cue. */
const OFF_PLANE_CUE_SAMPLES = 30;
const FORM_CUE_COOLDOWN_MS = 6000;
/** Live sparkline: one point every ~100 ms, last ~6 s. */
const TRACE_POINTS = 60;
const TRACE_EVERY_N_SAMPLES = Math.max(1, Math.round(SENSOR_HZ / 10));
const LOG_SENSOR_RATE = __DEV__;

export type FlashKind = 'target' | 'rep' | 'complete' | null;
export type PauseReason = 'user' | 'background' | null;

export interface EngineState {
  phase: EnginePhase;
  calibrationCountdown: number;
  restCountdown: number;
  /** Reps in the current set. */
  reps: number;
  targetReps: number;
  /** 1-based current set. */
  set: number;
  targetSets: number;
  totalReps: number;
  /** 0–1 progress through the current leg/lap — drives the color wash + diagram. */
  progress: number;
  leg: TiltLeg | null;
  /** Degrees used to pose the live diagram; meaning depends on the exercise's diagram kind. */
  diagramAngle: number;
  /** Peak angle of the last counted rep (tilt exercises). */
  lastRepRom: number | null;
  flash: FlashKind;
  tooFastNotice: boolean;
  /** Moving in a different direction than the first rep (tilt exercises). */
  formNotice: boolean;
  /** Calibration restarted because the phone moved. */
  calibrationRetry: boolean;
  pausedReason: PauseReason;
  /** Measured sample rates over the last second. */
  accelHz: number;
  gyroHz: number;
  /** Recent |accel| (g, gravity removed) and |gyro| (deg/s) for the live chart. */
  traceAccel: number[];
  traceGyro: number[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function pushTrace(arr: number[], v: number): number[] {
  const next = arr.length >= TRACE_POINTS ? arr.slice(arr.length - TRACE_POINTS + 1) : arr.slice();
  next.push(v);
  return next;
}

const REP_WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen', 'Twenty'];

function speakRepCount(rep: number): void {
  speak(REP_WORDS[rep - 1] ?? String(rep));
}

export interface EngineOptions {
  sets?: number;
  reps?: number;
}

export function useExerciseEngine(exercise: Exercise, options: EngineOptions = {}) {
  const targetSets = Math.max(1, options.sets ?? 1);
  const targetReps = Math.max(1, options.reps ?? exercise.targetReps);

  const [state, setState] = useState<EngineState>({
    phase: 'checking-sensors',
    calibrationCountdown: CALIBRATION_SECONDS,
    restCountdown: REST_SECONDS,
    reps: 0,
    targetReps,
    set: 1,
    targetSets,
    totalReps: 0,
    progress: 0,
    leg: exercise.sensorMode === 'tilt' ? 'outbound' : null,
    diagramAngle: 0,
    lastRepRom: null,
    flash: null,
    tooFastNotice: false,
    formNotice: false,
    calibrationRetry: false,
    pausedReason: null,
    accelHz: 0,
    gyroHz: 0,
    traceAccel: [],
    traceGyro: [],
  });

  // Latest exercise + targets, read by the long-lived sensor listeners.
  const configRef = useRef({ exercise, targetSets, targetReps });
  configRef.current = { exercise, targetSets, targetReps };

  // Mutable engine state the sensor callbacks read/write synchronously (never stale between renders).
  const engineRef = useRef({
    phase: 'checking-sensors' as EnginePhase,
    calibrationSamples: [] as Vector[],
    calibrationRetries: 0,
    needsCalibration: true,
    tilt: null as TiltState | null,
    rotation: newRotationState() as RotationState,
    reps: 0,
    set: 1,
    totalReps: 0,
    romPerRep: [] as number[],
    formPerRep: [] as number[],
    tooFastThisRep: 0,
    offPlaneRun: 0,
    lastFormCueAt: 0,
    lastAngle: 0,
    lastSampleTime: 0,
    lastGyroTime: 0,
    speedEma: 0,
    lastTooFastAt: 0,
    activeMs: 0,
    activeSince: 0,
    pauses: 0,
    restLeft: 0,
    /** What to go back to on Resume: an interrupted rest resumes its countdown. */
    pausedFrom: null as 'active' | 'rest' | null,
    // rate measurement
    rateWindowStart: 0,
    accelCount: 0,
    gyroCount: 0,
    accelRates: [] as number[],
    gyroRates: [] as number[],
    traceCounter: 0,
    gyroTraceCounter: 0,
    traceAccel: [] as number[],
    traceGyro: [] as number[],
    // throttled UI
    pendingUi: {} as Partial<EngineState>,
    lastUiEmit: 0,
  });

  const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tooFastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const formTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /** Push state now (events) — also flushes any throttled values. */
  const emit = useCallback((partial: Partial<EngineState>) => {
    const eng = engineRef.current;
    const merged = { ...eng.pendingUi, ...partial };
    eng.pendingUi = {};
    eng.lastUiEmit = Date.now();
    setState((prev) => ({ ...prev, ...merged }));
  }, []);

  /** Queue continuous values (progress, angle, traces); flushed at most every UI_INTERVAL_MS. */
  const emitThrottled = useCallback(
    (partial: Partial<EngineState>) => {
      const eng = engineRef.current;
      Object.assign(eng.pendingUi, partial);
      if (Date.now() - eng.lastUiEmit >= UI_INTERVAL_MS) emit({});
    },
    [emit],
  );

  const triggerFlash = useCallback(
    (kind: FlashKind, durationMs: number) => {
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
      emit({ flash: kind });
      flashTimeoutRef.current = setTimeout(() => emit({ flash: null }), durationMs);
    },
    [emit],
  );

  const maybeWarnTooFast = useCallback(
    (degPerSec: number) => {
      const eng = engineRef.current;
      eng.speedEma = eng.speedEma * 0.8 + degPerSec * 0.2; // smooth out single noisy samples
      const now = Date.now();
      if (eng.speedEma < TOO_FAST_DEG_PER_SEC) return;
      if (now - eng.lastTooFastAt < TOO_FAST_COOLDOWN_MS) return;
      eng.lastTooFastAt = now;
      eng.tooFastThisRep += 1;
      hapticWarning();
      speak('Try moving a little slower and steadier.');
      emit({ tooFastNotice: true });
      if (tooFastTimeoutRef.current) clearTimeout(tooFastTimeoutRef.current);
      tooFastTimeoutRef.current = setTimeout(() => emit({ tooFastNotice: false }), 2500);
    },
    [emit],
  );

  /** "Same direction as your first rep" cue, when the patient keeps moving off-plane. */
  const maybeCueDirection = useCallback(
    (offPlane: boolean) => {
      const eng = engineRef.current;
      eng.offPlaneRun = offPlane ? eng.offPlaneRun + 1 : 0;
      const now = Date.now();
      if (eng.offPlaneRun < OFF_PLANE_CUE_SAMPLES || now - eng.lastFormCueAt < FORM_CUE_COOLDOWN_MS) return;
      eng.lastFormCueAt = now;
      eng.offPlaneRun = 0;
      hapticWarning();
      speak('Try to move the same way as your first rep.');
      emit({ formNotice: true });
      if (formTimeoutRef.current) clearTimeout(formTimeoutRef.current);
      formTimeoutRef.current = setTimeout(() => emit({ formNotice: false }), 3000);
    },
    [emit],
  );

  const stopActiveClock = useCallback(() => {
    const eng = engineRef.current;
    if (eng.activeSince) eng.activeMs += Date.now() - eng.activeSince;
    eng.activeSince = 0;
  }, []);

  const beginActive = useCallback(() => {
    const eng = engineRef.current;
    eng.lastSampleTime = 0;
    eng.lastGyroTime = 0;
    eng.speedEma = 0;
    eng.activeSince = Date.now();
    eng.phase = 'active';
    eng.pausedFrom = null;
    emit({ phase: 'active', calibrationCountdown: 0, pausedReason: null, calibrationRetry: false });
  }, [emit]);

  const runCalibration = useCallback(() => {
    const eng = engineRef.current;
    eng.calibrationSamples = [];
    eng.phase = 'calibrating';
    let secondsLeft = CALIBRATION_SECONDS;
    emit({ phase: 'calibrating', calibrationCountdown: secondsLeft, pausedReason: null });

    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    countdownIntervalRef.current = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        emit({ calibrationCountdown: secondsLeft });
        return;
      }
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      if (configRef.current.exercise.sensorMode === 'tilt') {
        const result = assessCalibration(eng.calibrationSamples);
        if (!result.ok && eng.calibrationRetries < MAX_CALIBRATION_RETRIES) {
          // The phone moved while it should have been still, so the start position would be wrong.
          eng.calibrationRetries += 1;
          hapticWarning();
          speak("Let's try that again. Hold the phone still until the count ends.");
          emit({ calibrationRetry: true });
          runCalibrationRef.current();
          return;
        }
        eng.tilt = newTiltState(result.baseline);
      }
      eng.needsCalibration = false;
      beginActive();
    }, 1000);
  }, [beginActive, emit]);
  const runCalibrationRef = useRef(runCalibration);
  runCalibrationRef.current = runCalibration;

  const finish = useCallback(() => {
    const eng = engineRef.current;
    stopActiveClock();
    eng.phase = 'finished';
    emit({ reps: eng.reps, totalReps: eng.totalReps, phase: 'finished', progress: 0 });
    playSound('exerciseComplete');
    speak('Great job! Exercise complete.');
    triggerFlash('complete', 1600);
  }, [emit, stopActiveClock, triggerFlash]);

  const startNextSet = useCallback(() => {
    const eng = engineRef.current;
    if (restIntervalRef.current) clearInterval(restIntervalRef.current);
    eng.set += 1;
    eng.reps = 0;
    if (eng.tilt) resetTiltRep(eng.tilt);
    resetRotationRep(eng.rotation);
    eng.tooFastThisRep = 0;
    speak(`Set ${eng.set}. Begin when you're ready.`);
    emit({
      set: eng.set, reps: 0, progress: 0, leg: configRef.current.exercise.sensorMode === 'tilt' ? 'outbound' : null,
      restCountdown: REST_SECONDS,
    });
    beginActive();
  }, [beginActive, emit]);

  /** Count down the rest between sets from `seconds` (also used to resume an interrupted rest). */
  const runRest = useCallback(
    (seconds: number) => {
      const eng = engineRef.current;
      eng.phase = 'rest';
      eng.restLeft = seconds;
      emit({ phase: 'rest', restCountdown: seconds, pausedReason: null });
      if (restIntervalRef.current) clearInterval(restIntervalRef.current);
      restIntervalRef.current = setInterval(() => {
        eng.restLeft -= 1;
        if (eng.restLeft > 0) emit({ restCountdown: eng.restLeft });
        else startNextSet();
      }, 1000);
    },
    [emit, startNextSet],
  );

  const completeRep = useCallback(
    (rom: number | null, planeScore: number) => {
      const eng = engineRef.current;
      const { targetReps: repsGoal, targetSets: setsGoal } = configRef.current;
      eng.reps += 1;
      eng.totalReps += 1;
      if (rom !== null) eng.romPerRep.push(Math.round(rom));
      eng.formPerRep.push(Math.max(0, planeScore - eng.tooFastThisRep * TOO_FAST_PENALTY));
      eng.tooFastThisRep = 0;
      hapticSuccess();
      playSound('repComplete');
      triggerFlash('rep', 600);

      if (eng.reps < repsGoal) {
        speakRepCount(eng.reps);
        emit({ reps: eng.reps, totalReps: eng.totalReps, progress: 0, lastRepRom: rom === null ? null : Math.round(rom) });
        return;
      }
      if (eng.set >= setsGoal) {
        emit({ lastRepRom: rom === null ? null : Math.round(rom) });
        finish();
        return;
      }
      // set done -> rest
      stopActiveClock();
      speak(`Set ${eng.set} done. Take a short rest.`);
      emit({ reps: eng.reps, totalReps: eng.totalReps, progress: 0 });
      runRest(REST_SECONDS);
    },
    [emit, finish, runRest, stopActiveClock, triggerFlash],
  );

  // The listeners below live for the whole screen; they always call the newest versions of these.
  const handlersRef = useRef({ completeRep, maybeWarnTooFast, maybeCueDirection, emitThrottled, triggerFlash });
  handlersRef.current = { completeRep, maybeWarnTooFast, maybeCueDirection, emitThrottled, triggerFlash };

  // 1. Check sensor availability once per exercise.
  const sensorMode = exercise.sensorMode;
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const available = sensorMode === 'tilt' ? await Accelerometer.isAvailableAsync() : await Gyroscope.isAvailableAsync();
        if (!mounted) return;
        const phase: EnginePhase = available ? 'intro' : 'sensors-unavailable';
        engineRef.current.phase = phase;
        emit({ phase });
      } catch {
        if (!mounted) return;
        engineRef.current.phase = 'sensors-unavailable';
        emit({ phase: 'sensors-unavailable' });
      }
    })();
    return () => {
      mounted = false;
    };
  }, [emit, sensorMode]);

  // 2. Stream both sensors for the lifetime of the screen; behavior branches on the phase in engineRef.
  useEffect(() => {
    Accelerometer.setUpdateInterval(SAMPLE_INTERVAL_MS);
    Gyroscope.setUpdateInterval(SAMPLE_INTERVAL_MS);
    const eng = engineRef.current;
    eng.rateWindowStart = Date.now();

    const tickRate = (now: number) => {
      const elapsed = now - eng.rateWindowStart;
      if (elapsed < 1000) return;
      const aHz = Math.round((eng.accelCount * 1000) / elapsed);
      const gHz = Math.round((eng.gyroCount * 1000) / elapsed);
      if (eng.phase === 'active') {
        eng.accelRates.push(aHz);
        eng.gyroRates.push(gHz);
      }
      if (LOG_SENSOR_RATE && (eng.phase === 'active' || eng.phase === 'calibrating')) {
        console.log(`[sensors] accel ${aHz} Hz, gyro ${gHz} Hz (requested ${SENSOR_HZ} Hz)`);
      }
      eng.accelCount = 0;
      eng.gyroCount = 0;
      eng.rateWindowStart = now;
      handlersRef.current.emitThrottled({ accelHz: aHz, gyroHz: gHz });
    };

    const handleAccel = (sample: Vector) => {
      const h = handlersRef.current;
      const { exercise: ex, targetReps: repsGoal } = configRef.current;
      const now = Date.now();
      eng.accelCount += 1;
      tickRate(now);

      if (++eng.traceCounter % TRACE_EVERY_N_SAMPLES === 0 && (eng.phase === 'active' || eng.phase === 'calibrating')) {
        eng.traceAccel = pushTrace(eng.traceAccel, Math.abs(magnitude(sample) - 1));
        h.emitThrottled({ traceAccel: eng.traceAccel, traceGyro: eng.traceGyro });
      }
      if (ex.sensorMode !== 'tilt') return;

      if (eng.phase === 'calibrating') {
        eng.calibrationSamples.push(sample);
        return;
      }
      if (eng.phase !== 'active' || !eng.tilt) return;

      const step = stepTilt(eng.tilt, sample, { targetDeg: ex.targetAngleDeg ?? 60, returnDeg: ex.returnAngleDeg ?? 20 });
      const dtSec = eng.lastSampleTime ? (now - eng.lastSampleTime) / 1000 : 0;
      if (dtSec > 0) h.maybeWarnTooFast(Math.abs(step.angle - eng.lastAngle) / dtSec);
      eng.lastAngle = step.angle;
      eng.lastSampleTime = now;
      h.maybeCueDirection(step.offPlane);

      const diagramAngle = clamp(step.effectiveAngle, 0, ex.diagram === 'dial' ? 180 : 90);
      h.emitThrottled({ progress: step.progress, leg: step.leg, diagramAngle });
      if (step.reachedTarget) {
        hapticLight();
        playSound('ready');
        if (eng.reps === 0 && eng.set === 1) speak('Great. Now slowly bring it back.');
        h.triggerFlash('target', 400);
      }
      if (step.rep && eng.reps < repsGoal) h.completeRep(step.rep.romDeg, step.rep.formScore);
    };

    const handleGyro = (sample: Vector) => {
      const h = handlersRef.current;
      const { exercise: ex } = configRef.current;
      const now = Date.now();
      eng.gyroCount += 1;
      const degPerSec = (magnitude(sample) * 180) / Math.PI;
      if (++eng.gyroTraceCounter % TRACE_EVERY_N_SAMPLES === 0 && (eng.phase === 'active' || eng.phase === 'calibrating')) {
        eng.traceGyro = pushTrace(eng.traceGyro, degPerSec);
      }
      if (ex.sensorMode !== 'rotation' || eng.phase !== 'active') return;

      const dtSec = eng.lastGyroTime ? Math.min(0.25, (now - eng.lastGyroTime) / 1000) : 0;
      eng.lastGyroTime = now;
      h.maybeWarnTooFast(degPerSec);
      const step = stepRotation(eng.rotation, sample, dtSec, ex.targetRotationDeg ?? 360);
      h.emitThrottled({ progress: step.progress, diagramAngle: (eng.rotation.cumulativeDeg % 360 + 360) % 360 });
      if (step.rep) h.completeRep(null, step.rep.formScore);
    };

    const accelSub = Accelerometer.addListener(handleAccel);
    const gyroSub = Gyroscope.addListener(handleGyro);

    return () => {
      accelSub.remove();
      gyroSub.remove();
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
      if (tooFastTimeoutRef.current) clearTimeout(tooFastTimeoutRef.current);
      if (formTimeoutRef.current) clearTimeout(formTimeoutRef.current);
      if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
      if (restIntervalRef.current) clearInterval(restIntervalRef.current);
    };
  }, []);

  const start = useCallback(() => {
    const eng = engineRef.current;
    Object.assign(eng, {
      tilt: null, rotation: newRotationState(), reps: 0, set: 1, totalReps: 0, romPerRep: [], formPerRep: [],
      tooFastThisRep: 0, offPlaneRun: 0, lastAngle: 0, activeMs: 0, activeSince: 0, pauses: 0, calibrationRetries: 0,
      accelRates: [], gyroRates: [], traceAccel: [], traceGyro: [], needsCalibration: true, pausedFrom: null,
    });
    emit({
      reps: 0, set: 1, totalReps: 0, progress: 0, leg: configRef.current.exercise.sensorMode === 'tilt' ? 'outbound' : null,
      diagramAngle: 0, flash: null, tooFastNotice: false, formNotice: false, calibrationRetry: false, lastRepRom: null,
      traceAccel: [], traceGyro: [],
    });
    runCalibration();
  }, [emit, runCalibration]);

  /** Pause live tracking (Pause button, or automatically when the app is backgrounded — F05). */
  const pause = useCallback(
    (reason: Exclude<PauseReason, null> = 'user') => {
      const eng = engineRef.current;
      if (eng.phase === 'calibrating') {
        if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
        eng.needsCalibration = true;
        eng.pausedFrom = 'active';
      } else if (eng.phase === 'rest') {
        // Freeze the rest countdown too, so the next set never starts while the app is in the background.
        if (restIntervalRef.current) clearInterval(restIntervalRef.current);
        eng.pausedFrom = 'rest';
      } else if (eng.phase === 'active') {
        stopActiveClock();
        eng.pausedFrom = 'active';
      } else {
        return;
      }
      eng.pauses += 1;
      eng.phase = 'paused';
      emit({ phase: 'paused', pausedReason: reason, tooFastNotice: false, formNotice: false });
    },
    [emit, stopActiveClock],
  );

  /** Resume where the patient left off; re-runs calibration only if it was interrupted. */
  const resume = useCallback(() => {
    const eng = engineRef.current;
    if (eng.phase !== 'paused') return;
    if (eng.pausedFrom === 'rest') {
      runRest(Math.max(1, eng.restLeft));
      return;
    }
    if (eng.needsCalibration) {
      runCalibration();
      return;
    }
    speak("Welcome back. Let's keep going.");
    beginActive();
  }, [beginActive, runCalibration, runRest]);

  const skipRest = useCallback(() => {
    if (engineRef.current.phase === 'rest') startNextSet();
  }, [startNextSet]);

  // Auto-pause when the app goes to the background (phone call, home button) — task 2.4 DoD.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') pause('background');
    });
    return () => sub.remove();
  }, [pause]);

  /** Snapshot of the session so far; call when finished, or to end early (marks it incomplete). */
  const getSummary = useCallback((): SessionSummary => {
    const eng = engineRef.current;
    const activeMs = eng.activeMs + (eng.activeSince ? Date.now() - eng.activeSince : 0);
    const roms = eng.romPerRep;
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const done = eng.set >= targetSets && eng.reps >= targetReps;
    const setsCompleted = done ? targetSets : eng.set - 1;
    return {
      exerciseId: exercise.id,
      completed: done,
      repsCompleted: eng.totalReps,
      setsCompleted,
      targetSets,
      targetReps,
      durationSeconds: Math.round(activeMs / 1000),
      romPerRep: roms,
      avgRomDeg: avg(roms),
      peakRomDeg: roms.length ? Math.max(...roms) : null,
      formScore: sessionFormScore(eng.formPerRep),
      formPerRep: eng.formPerRep.slice(),
      calibrationRetries: eng.calibrationRetries,
      accelHz: avg(eng.accelRates),
      gyroHz: avg(eng.gyroRates),
      requestedHz: SENSOR_HZ,
      pauses: eng.pauses,
    };
  }, [exercise.id, targetReps, targetSets]);

  /** Stop tracking now (End exercise). Returns the partial summary. */
  const endEarly = useCallback((): SessionSummary => {
    const eng = engineRef.current;
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (restIntervalRef.current) clearInterval(restIntervalRef.current);
    stopActiveClock();
    eng.phase = 'finished';
    return getSummary();
  }, [getSummary, stopActiveClock]);

  return { state, start, pause, resume, skipRest, endEarly, getSummary };
}
