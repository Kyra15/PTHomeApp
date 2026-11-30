/** The program editor's in-memory draft: conversion to/from the API, comparison, limits. */
import { isManualExercise } from './api';
import type { PatientProgram, ProgramExercise, ProgramItemInput } from './api';

export const AREA_ORDER = ['Shoulder', 'Elbow & Wrist', 'Back & Core', 'Hip', 'Knee', 'Ankle & Foot'];
export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const MAX_SETS = 10;
export const MAX_REPS = 50;

export interface ManualFields {
  name: string;
  instructions: string;
}

/**
 * One row of the program being edited. A library exercise has `exercise`; a manual (check-off) activity
 * has `manual`, plus `exercise` once it has been saved (its private exercises row).
 */
export interface DraftItem {
  key: string;
  exercise: ProgramExercise | null;
  manual: ManualFields | null;
  sets: number;
  reps: number;
  days: number[];
}

let newKey = 0;
export const nextKey = () => `new-${++newKey}`;

export function itemName(i: DraftItem): string {
  return i.manual?.name || i.exercise?.name || 'Activity';
}

export function toDraft(data: PatientProgram): DraftItem[] {
  return data.program.map((p) => ({
    key: p.exercise.id,
    exercise: p.exercise,
    manual: isManualExercise(p.exercise) ? { name: p.exercise.name, instructions: p.exercise.description ?? '' } : null,
    sets: p.sets,
    reps: p.reps,
    days: [...p.days_of_week],
  }));
}

export function sameDraft(a: DraftItem[], b: DraftItem[]): boolean {
  const sig = (d: DraftItem[]) =>
    JSON.stringify(d.map((i) => [i.key, i.manual?.name, i.manual?.instructions, i.sets, i.reps, [...i.days].sort()]));
  return sig(a) === sig(b);
}

export function toInput(i: DraftItem): ProgramItemInput {
  if (i.manual) {
    return {
      ...(i.exercise ? { exercise_id: i.exercise.id } : {}),
      manual: { name: i.manual.name.trim(), instructions: i.manual.instructions.trim() },
      sets: 1,
      reps: 1,
      days_of_week: i.days,
    };
  }
  return { exercise_id: i.exercise!.id, sets: i.sets, reps: i.reps, days_of_week: i.days };
}

export function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}
