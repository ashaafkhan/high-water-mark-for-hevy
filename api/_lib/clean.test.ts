import { describe, expect, it } from 'vitest';
import { cleanEvents, cleanWorkout, cleanWorkouts } from './clean.js';

const raw = {
  id: 'w1', title: 'Leg day \u{1F468}\u200D\u{1F9B1}', routine_id: 'r1', description: 'SECRET',
  start_time: '2026-01-02T10:00:00+00:00', end_time: '2026-01-02T11:00:00+00:00', updated_at: 'x', created_at: 'x',
  media: [{ url: 'SECRET' }],
  exercises: [{
    index: 0, title: 'Squat (Barbell)', notes: 'SECRET', exercise_template_id: 'D04AC939', supersets_id: null,
    sets: [{ index: 0, type: 'warmup', weight_kg: 60, reps: 5, distance_meters: 1500, duration_seconds: null, rpe: 7.5, custom_metric: 9 }],
  }],
};

describe('cleanWorkout', () => {
  it('returns exactly the Workout type and leaves a safe title alone', () => {
    expect(cleanWorkout(raw)).toStrictEqual({
      id: 'w1', title: raw.title, start: '2026-01-02T10:00:00.000Z', end: '2026-01-02T11:00:00.000Z',
      exercises: [{
        title: 'Squat (Barbell)', templateId: 'D04AC939',
        sets: [{ index: 0, type: 'warmup', kg: 60, reps: 5, km: 1.5, sec: null, rpe: 7.5 }],
      }],
    });
  });

  it('strips only the unsafe parts of a title', () => {
    expect(cleanWorkout({ ...raw, title: '<img src=x>\u202EPush\u0000 & "Pull"' })?.title).toBe('img src=xPush & "Pull"');
  });

  it('tolerates odd values and drops workouts without an id or start', () => {
    const odd = cleanWorkout({ ...raw, end_time: 'nope', exercises: [{ sets: [{ type: 'new', weight_kg: '80', reps: null }] }] });
    expect(odd?.end).toBe(odd?.start);
    expect(odd?.exercises[0]).toEqual({
      title: '', templateId: null, sets: [{ index: 0, type: 'normal', kg: null, reps: null, km: null, sec: null, rpe: null }],
    });
    expect(cleanWorkout({ ...raw, start_time: null })).toBeNull();
    expect(cleanWorkout(null)).toBeNull();
  });
});

describe('pages', () => {
  it('reads updated and deleted events', () => {
    const events = [{ type: 'updated', workout: raw }, { type: 'deleted', id: 'w2', deleted_at: '2026-01-03T00:00:00Z' }];
    const page = cleanEvents({ page: 1, page_count: 1, events }, 1);
    expect(page.events).toEqual([{ type: 'updated', workout: cleanWorkout(raw) }, { type: 'deleted', id: 'w2' }]);
  });

  it('refuses an unexpected body instead of reporting no workouts', () => {
    expect(() => cleanWorkouts({ message: 'hello' }, 1)).toThrow('hevy-unavailable');
  });
});
