import type { LiftSet, SetType, Workout, WorkoutExercise } from '../../src/types.js';
import { ApiError } from './http.js';

type Raw = Record<string, unknown>;
export type WorkoutEvent = { type: 'updated'; workout: Workout } | { type: 'deleted'; id: string };
export interface WorkoutPage { page: number; pageCount: number; workouts: Workout[] }
export interface EventPage { page: number; pageCount: number; events: WorkoutEvent[] }

const SET_TYPES: readonly unknown[] = ['normal', 'warmup', 'dropset', 'failure'] satisfies SetType[];
/** Angle brackets, control characters and text-direction overrides. Emoji joiners are left alone. */
const UNSAFE = /[<>\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

const object = (value: unknown): Raw => (value && typeof value === 'object' ? value as Raw : {});
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(object) : []);
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
export const text = (value: unknown) => (typeof value === 'string' ? value.replace(UNSAFE, '').trim().slice(0, 200) : '');

function isoDate(value: unknown): string | null {
  const date = new Date(typeof value === 'string' ? value : NaN);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function cleanSet(raw: Raw, position: number): LiftSet {
  const metres = number(raw.distance_meters);
  return {
    index: number(raw.index) ?? position,
    type: SET_TYPES.includes(raw.type) ? raw.type as SetType : 'normal',
    kg: number(raw.weight_kg),
    reps: number(raw.reps),
    km: metres === null ? null : metres / 1000,
    sec: number(raw.duration_seconds),
    rpe: number(raw.rpe),
  };
}

const cleanExercise = (raw: Raw): WorkoutExercise => ({
  title: text(raw.title), templateId: text(raw.exercise_template_id) || null, sets: list(raw.sets).map(cleanSet),
});

/** Copies only the fields in the Workout type. Notes, descriptions and images never get past here. */
export function cleanWorkout(value: unknown): Workout | null {
  const raw = object(value);
  const id = text(raw.id);
  const start = isoDate(raw.start_time);
  if (!id || !start) return null;
  return { id, title: text(raw.title), start, end: isoDate(raw.end_time) ?? start, exercises: list(raw.exercises).map(cleanExercise) };
}

function cleanEvent(raw: Raw): WorkoutEvent | null {
  if (raw.type === 'deleted') {
    const id = text(raw.id);
    return id ? { type: 'deleted', id } : null;
  }
  const workout = cleanWorkout(raw.workout);
  return workout && { type: 'updated', workout };
}

/** A 404 arrives here as null. `getPage` passes one on only when there is no first page either. */
function readPage(body: unknown, page: number, field: string): { pageCount: number; items: Raw[] } {
  if (body === null) return { pageCount: 0, items: [] };
  const raw = object(body);
  if (!Array.isArray(raw[field])) throw new ApiError('hevy-unavailable');
  return { pageCount: number(raw.page_count) ?? page, items: list(raw[field]) };
}

export function cleanWorkouts(body: unknown, page: number): WorkoutPage {
  const { pageCount, items } = readPage(body, page, 'workouts');
  return { page, pageCount, workouts: items.map(cleanWorkout).filter((workout) => workout !== null) };
}

export function cleanEvents(body: unknown, page: number): EventPage {
  const { pageCount, items } = readPage(body, page, 'events');
  return { page, pageCount, events: items.map(cleanEvent).filter((event) => event !== null) };
}

export function cleanCount(body: unknown): { count: number } {
  const count = number(object(body).workout_count);
  if (count === null) throw new ApiError('hevy-unavailable');
  return { count };
}
