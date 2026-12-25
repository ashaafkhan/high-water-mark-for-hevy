// Invented lifters for tests. Nothing here comes from a real person's history.
// Every lifter is a pure function of its name: no clock, no Math.random. Each call returns fresh objects.
import type { LiftSet, SetType, Workout, WorkoutExercise } from '../../src/types';

/** Fixed "now" for tests. Every lifter's latest workout starts within the day before it. */
export const FIXTURE_NOW = Date.parse('2026-12-24T23:00:00Z');

const DAY = 86_400_000;
const MIN = 60_000;
const LB = 0.45359237;

type Rng = () => number;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** mulberry32 */
function rngFor(name: string): Rng {
  let a = hash(name);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const templateId = (title: string) => hash(title).toString(16).toUpperCase().padStart(8, '0');

const EMPTY = { type: 'normal' as SetType, kg: null, reps: null, km: null, sec: null, rpe: null };
type SetFields = Partial<Omit<LiftSet, 'index'>>;
const exercise = (title: string, sets: SetFields[], id: string | null = templateId(title)): WorkoutExercise =>
  ({ title, templateId: id, sets: sets.map((s, index) => ({ ...EMPTY, ...s, index })) });

// ---------- Weighted lifts: double progression against a slowly saturating strength curve ----------

/** Weights are in the lifter's own unit. `cap` is the eventual strength as a multiple of the starting strength. */
interface Spec { title: string; start: number; step: number; lo: number; hi: number; cap?: number; custom?: boolean }
interface Style { rng: Rng; rpe: boolean; toKg: (w: number) => number }
/** `form` scales strength on the day: 1 is normal, lower after a lay-off. */
type Trainer = (form?: number) => WorkoutExercise;

function trainer(spec: Spec, style: Style): Trainer {
  const { rng, rpe, toKg } = style;
  const { step, lo, hi } = spec;
  const base = spec.start * (1 + (lo + 2) / 30);
  let weight = spec.start;
  let n = 0;
  return (form = 1) => {
    const cap = spec.cap ?? 1.6;
    const max = base * (1 + (cap - 1) * (1 - Math.exp(-n / 60))) * form * (1 + (rng() - 0.5) * 0.02);
    n++;
    const inTank = (w: number) => (max / w - 1) * 30;
    while (weight > step && inTank(weight) - 1 < lo - 3) weight -= step;

    const sets: SetFields[] = [];
    const add = (type: SetType, w: number, reps: number, tank: number) => {
      const effort = clamp(Math.round((10 - (tank - reps)) * 2) / 2, 6, 10);
      sets.push({ type, kg: toKg(w), reps, rpe: rpe && type !== 'warmup' ? effort : null });
    };
    const warm = Math.max(step, Math.round((weight * 0.6) / step) * step);
    if (warm < weight) add('warmup', warm, 8, 30);
    let top = 0;
    for (let s = 0; s < 3; s++) {
      const tank = inTank(weight) - s * 0.7;
      const toFailure = s === 2 && rng() < 0.12;
      const reps = clamp(Math.floor(tank - (toFailure ? 0 : 1)), 1, hi);
      add(toFailure ? 'failure' : 'normal', weight, reps, toFailure ? reps : tank);
      if (s === 0) top = reps;
    }
    const lighter = Math.round((weight * 0.75) / step) * step;
    if (rng() < 0.08 && lighter > 0 && lighter < weight) {
      const tank = inTank(lighter) - 6;
      add('dropset', lighter, clamp(Math.floor(tank), 1, 20), tank);
    }
    if (top >= hi) weight += step;
    return exercise(spec.title, sets, spec.custom ? null : undefined);
  };
}

// ---------- Calendar ----------

/** `count` start times, oldest first, ending just before FIXTURE_NOW. `breakAfter` puts `breakDays` after that many workouts. */
function calendar(rng: Rng, count: number, gaps: readonly number[], breakAfter = -1, breakDays = 0): number[] {
  const lastDay = Date.parse('2026-12-24T00:00:00Z');
  const starts: number[] = [];
  let back = 0;
  for (let i = count - 1; i >= 0; i--) {
    starts.push(lastDay - back * DAY + (17 * 60 + Math.floor(rng() * 150)) * MIN);
    back += i === breakAfter ? breakDays : gaps[i % gaps.length]!;
  }
  return starts.reverse();
}

const workout = (name: string, i: number, title: string, start: number, minutes: number, exercises: WorkoutExercise[]): Workout => ({
  id: `${name}-${String(i + 1).padStart(4, '0')}`, title,
  start: new Date(start).toISOString(), end: new Date(start + minutes * MIN).toISOString(), exercises,
});

const THREE_A_WEEK = [2, 2, 3];
const FOUR_A_WEEK = [1, 2, 1, 3];

// ---------- Programmes ----------

interface Day { title: string; lifts: Spec[] }
const spec = (title: string, start: number, step: number, lo: number, hi: number, cap?: number): Spec => ({ title, start, step, lo, hi, cap });

const PUSH_PULL_LEGS: Day[] = [
  { title: 'Push', lifts: [
    spec('Bench Press (Barbell)', 50, 2.5, 5, 8), spec('Incline Bench Press (Dumbbell)', 18, 2, 8, 12),
    spec('Shoulder Press (Dumbbell)', 14, 1, 8, 12), spec('Triceps Pushdown', 20, 2.5, 10, 15)] },
  { title: 'Pull', lifts: [
    spec('Lat Pulldown (Cable)', 45, 5, 8, 12), spec('Seated Cable Row', 45, 5, 8, 12),
    spec('Bicep Curl (Dumbbell)', 10, 1, 8, 12), spec('Face Pull', 20, 2.5, 12, 18)] },
  { title: 'Legs', lifts: [
    spec('Squat (Barbell)', 60, 2.5, 5, 8, 1.8), spec('Romanian Deadlift (Barbell)', 60, 5, 8, 10, 1.7),
    spec('Leg Press (Machine)', 100, 10, 8, 12, 1.9), spec('Leg Extension (Machine)', 35, 5, 10, 15)] },
];

const FULL_BODY: Day[] = [
  { title: 'Full Body A', lifts: [
    spec('Squat (Barbell)', 50, 2.5, 5, 8, 1.8), spec('Bench Press (Barbell)', 40, 2.5, 5, 8), spec('Seated Cable Row', 40, 5, 8, 12)] },
  { title: 'Full Body B', lifts: [
    spec('Deadlift (Barbell)', 70, 5, 4, 6, 1.8), spec('Overhead Press (Barbell)', 27.5, 2.5, 5, 9), spec('Lat Pulldown (Cable)', 40, 5, 8, 12)] },
];

const POUNDS: Day[] = [
  { title: 'Upper', lifts: [
    spec('Bench Press (Barbell)', 135, 5, 5, 8), spec('Bent Over Row (Barbell)', 115, 5, 6, 10), spec('Bicep Curl (Dumbbell)', 25, 2.5, 8, 12)] },
  { title: 'Lower', lifts: [
    spec('Squat (Barbell)', 155, 5, 5, 8, 1.8), spec('Deadlift (Barbell)', 185, 10, 4, 6, 1.8), spec('Leg Curl (Machine)', 70, 10, 8, 12)] },
];

/** Bench opens at 70 so that the slip of the finger is literally 700 for 70. */
const TYPO_DAYS: Day[] = [
  { title: 'Upper', lifts: [spec('Bench Press (Barbell)', 65, 2.5, 5, 8), spec('Lat Pulldown (Cable)', 50, 5, 8, 12)] },
  { title: 'Lower', lifts: [spec('Squat (Barbell)', 80, 2.5, 5, 8, 1.8), spec('Leg Curl (Machine)', 35, 5, 8, 12)] },
];

interface Plan { count: number; gaps?: readonly number[]; rpe?: boolean; pounds?: boolean; breakAfter?: number; breakDays?: number }

function weighted(name: string, days: Day[], plan: Plan): Workout[] {
  const rng = rngFor(name);
  const style: Style = {
    rng, rpe: plan.rpe ?? true,
    toKg: plan.pounds ? (w) => Number((w * LB).toFixed(5)) : (w) => w,
  };
  // One trainer per title, so a lift that appears on two days keeps one line of progress.
  const trainers = new Map<string, Trainer>();
  for (const lift of days.flatMap((d) => d.lifts)) if (!trainers.has(lift.title)) trainers.set(lift.title, trainer(lift, style));
  const after = plan.breakAfter ?? -1;
  return calendar(rng, plan.count, plan.gaps ?? THREE_A_WEEK, after, plan.breakDays).map((start, i) => {
    const day = days[i % days.length]!;
    const form = after >= 0 && i >= after ? 1 - 0.2 * Math.exp(-(i - after) / 10) : 1;
    return workout(name, i, day.title, start, 50 + Math.floor(rng() * 30), day.lifts.map((l) => trainers.get(l.title)!(form)));
  });
}

// ---------- Lifters that are not simply "weights going up" ----------

const slowReps = (start: number, i: number, perWorkouts: number, max: number) => Math.min(max, start + Math.floor(i / perWorkouts));

function bodyweight(): Workout[] {
  const name = 'bodyweightOnly';
  const rng = rngFor(name);
  return calendar(rng, 60, THREE_A_WEEK).map((start, i) => {
    // Hevy histories hold both null and 0 for "no added weight".
    const sets = (top: number, kg: null | 0): SetFields[] =>
      [0, 1, 2].map((s) => ({ kg, reps: Math.max(1, top - s), rpe: 8 + s * 0.5 }));
    return workout(name, i, 'Calisthenics', start, 40, [
      exercise('Pull Up', sets(slowReps(4, i, 7, 12), null)),
      exercise('Push Up', sets(slowReps(12, i, 4, 30), 0)),
      exercise('Triceps Dip', sets(slowReps(6, i, 6, 16), i % 2 ? 0 : null)),
    ]);
  });
}

/** On assisted machines the logged weight is help, so progress is the number going DOWN. */
function assisted(): Workout[] {
  const name = 'assistedMachine';
  const rng = rngFor(name);
  const row = trainer(spec('Seated Row (Machine)', 30, 5, 8, 12), { rng, rpe: true, toKg: (w) => w });
  return calendar(rng, 60, THREE_A_WEEK).map((start, i) => {
    const sets = (from: number, every: number): SetFields[] => {
      const kg = Math.max(5, from - 5 * Math.floor(i / every));
      const top = 6 + Math.floor(((i % every) * 5) / every);
      return [0, 1, 2].map((s) => ({ kg, reps: top - s, rpe: 8 + s * 0.5 }));
    };
    return workout(name, i, 'Assisted Upper', start, 45, [
      exercise('Pull Up (Assisted)', sets(45, 9)), exercise('Triceps Dip (Assisted)', sets(35, 10)), row(),
    ]);
  });
}

function cardio(): Workout[] {
  const name = 'cardioAndTimed';
  const rng = rngFor(name);
  return calendar(rng, 50, THREE_A_WEEK).map((start, i) => {
    const km = Number((3 + i * 0.08).toFixed(2));
    const pace = 390 - i * 1.2 + rng() * 6;
    const run = exercise('Treadmill', [{ km, sec: Math.round(km * pace) }]);
    const plank = exercise('Plank', [0, 1, 2].map((s) => ({ sec: 40 + i - s * 5 })));
    const other = i % 2
      ? exercise('Rowing Machine', [{ km: 2, sec: 570 - i }])
      : exercise('Stair Machine', [{ sec: 600 + i * 10 }]);
    return workout(name, i, i % 2 ? 'Row and Core' : 'Stairs and Core', start, 45, [run, plank, other]);
  });
}

function typos(): Workout[] {
  const workouts = weighted('typos', TYPO_DAYS, { count: 80 });
  const slip = (title: string, kg: number) => {
    // The third day at that weight: enough history before it, plenty of ordinary sets after it.
    const days = workouts.flatMap((w) => w.exercises).filter((e) => e.title === title && e.sets.some((s) => s.type === 'normal' && s.kg === kg));
    const set = (days[2] ?? days.at(-1))?.sets.find((s) => s.type === 'normal' && s.kg === kg);
    if (!set) throw new Error(`typos fixture: no ${kg} kg set of ${title}`);
    set.kg = kg * 10;
  };
  slip('Bench Press (Barbell)', 70);
  slip('Leg Curl (Machine)', 40);
  return workouts;
}

function sameExerciseTwice(): Workout[] {
  const name = 'sameExerciseTwice';
  return weighted(name, FULL_BODY, { count: 40 }).map((w) => {
    const first = w.exercises[0]!;
    const work = first.sets.filter((s) => s.type === 'normal');
    const backOff = work.slice(0, 2).map((s) => ({ ...s, kg: Math.round((s.kg! * 0.8) / 2.5) * 2.5, reps: s.reps! + 4, rpe: 7 }));
    return { ...w, exercises: [...w.exercises, exercise(first.title, backOff, first.templateId)] };
  });
}

function shuffled(): Workout[] {
  const workouts = weighted('shuffledOrder', FULL_BODY, { count: 60 });
  const rng = rngFor('shuffledOrder/order');
  for (let i = workouts.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [workouts[i], workouts[j]] = [workouts[j]!, workouts[i]!];
  }
  return workouts;
}

export const AWKWARD_NAMES = {
  long: `Single Arm Half Kneeling ${'Slow Eccentric Paused '.repeat(12)}Cable Row With Rope Attachment`,
  unbroken: 'Lateralraise'.repeat(15),
  japanese: 'ベンチプレス（バーベル）',
  hindi: 'बारबेल स्क्वाट',
  arabic: 'تمرين الضغط على الصدر بالبار',
  hebrew: 'לחיצת חזה (Dumbbell) 30°',
  emoji: '🏋🏽‍♀️ Deadlift 👨‍👩‍👧‍👦🔥',
  combining: 'De\u0301veloppe\u0301 couche\u0301',
  markup: 'Row <b>"heavy"</b> & \'slow\' <img src=x>',
} as const;

function awkwardNames(): Workout[] {
  const lifts = Object.values(AWKWARD_NAMES).map((title, i): Spec => ({ title, start: 30 + i * 5, step: 2.5, lo: 6, hi: 10, custom: true }));
  return weighted('awkwardNames', [
    { title: '胸の日 💪', lifts: lifts.slice(0, 3) },
    { title: 'يوم الظهر', lifts: lifts.slice(3, 6) },
    { title: `Leg day ${'and then some more '.repeat(10)}`.trim(), lifts: lifts.slice(6) },
  ], { count: 45 });
}

function ninetyExercises(): Workout[] {
  const kit: [string, number, number][] = [['Barbell', 1, 2.5], ['Dumbbell', 0.5, 1], ['Cable', 0.75, 2.5], ['Machine', 1.25, 2.5], ['Smith Machine', 1, 2.5]];
  const moves: [string, number][] = [
    ['Bench Press', 50], ['Incline Bench Press', 40], ['Decline Bench Press', 50], ['Shoulder Press', 30], ['Bent Over Row', 45], ['Upright Row', 30],
    ['Shrug', 60], ['Squat', 60], ['Split Squat', 40], ['Reverse Lunge', 40], ['Romanian Deadlift', 60], ['Hip Thrust', 80],
    ['Calf Raise', 60], ['Good Morning', 40], ['Bicep Curl', 30], ['Triceps Extension', 30], ['Pullover', 30], ['Glute Kickback', 30],
  ];
  const lifts = kit.flatMap(([gear, scale, step]) =>
    moves.map(([move, kg]) => spec(`${move} (${gear})`, Math.round((kg * scale) / step) * step, step, 8, 12)));
  const days = Array.from({ length: 15 }, (_, d): Day => ({ title: `Rotation ${d + 1}`, lifts: lifts.filter((_, i) => i % 15 === d) }));
  return weighted('ninetyExercises', days, { count: 150, gaps: FOUR_A_WEEK });
}

function nullsAndEmpties(): Workout[] {
  return weighted('nullsAndEmpties', FULL_BODY, { count: 30 }).map((w, i) => {
    const gap = (sets: SetFields[]) => ({ ...w, exercises: [...w.exercises, exercise('Hammer Curl (Dumbbell)', sets)] });
    switch (i % 6) {
      case 1: return { ...w, exercises: [] };
      case 2: return gap([]);
      case 3: return gap([{}, {}]);
      case 4: return gap([{ kg: 12 }, { reps: 10 }, { kg: 12, reps: 0 }]);
      case 5: return gap([{ kg: 12, reps: 10, rpe: 8 }, {}]);
      default: return w;
    }
  });
}

/** The last session is lighter and shorter than earlier ones on every lift. */
function ordinaryLast(): Workout[] {
  const workouts = weighted('ordinaryLast', FULL_BODY, { count: 40 });
  for (const set of workouts.at(-1)!.exercises.flatMap(e => e.sets)) {
    set.kg = Math.max(2.5, Math.floor((set.kg! * 0.7) / 2.5) * 2.5);
    set.reps = Math.max(1, set.reps! - 3);
  }
  return workouts;
}

/** Forty ordinary sessions, then one with nothing but push-ups. */
function bodyweightLast(): Workout[] {
  const workouts = weighted('bodyweightLast', FULL_BODY, { count: 41 });
  workouts.at(-1)!.exercises = [exercise('Push Up', [{ reps: 20 }, { reps: 18 }])];
  return workouts;
}

/** Rows all year. Pull-ups and chin-ups with a weight, given up in July and three weeks ago, and without one ever since. */
function sometimesWeighted(): Workout[] {
  const name = 'sometimesWeighted';
  const rng = rngFor(name);
  const row = trainer(spec('Seated Cable Row', 40, 5, 8, 12), { rng, rpe: true, toKg: (w) => w });
  const until = { pull: Date.parse('2026-07-26T00:00:00Z'), chin: Date.parse('2026-12-05T00:00:00Z') };
  return calendar(rng, 120, THREE_A_WEEK).map((start, i) => {
    const sets = (last: number, kg: number): SetFields[] => [{ kg: start < last ? kg : null, reps: 5 + (i % 3) }, { kg: 0, reps: 8 }];
    return workout(name, i, 'Pull', start, 45, [row(), exercise('Pull Up', sets(until.pull, 10)), exercise('Chin Up', sets(until.chin, 5))]);
  });
}

// ---------- The cast ----------

/** Oldest workout first, except `shuffledOrder`. */
export const lifters = {
  empty: (): Workout[] => [],
  oneWorkout: () => weighted('oneWorkout', FULL_BODY, { count: 1 }),
  fiveWorkouts: () => weighted('fiveWorkouts', FULL_BODY, { count: 5 }),
  fortyNoEffort: () => weighted('fortyNoEffort', FULL_BODY, { count: 40, rpe: false }),
  sixHundred: () => weighted('sixHundred', PUSH_PULL_LEGS, { count: 600, gaps: FOUR_A_WEEK }),
  fifteenHundred: () => weighted('fifteenHundred', PUSH_PULL_LEGS, { count: 1500, gaps: FOUR_A_WEEK }),
  pounds: () => weighted('pounds', POUNDS, { count: 100, pounds: true }),
  bodyweightOnly: bodyweight,
  assistedMachine: assisted,
  cardioAndTimed: cardio,
  /** 70 workouts, 183 days off, then 30 more that start lighter and climb back. */
  sixMonthBreak: () => weighted('sixMonthBreak', FULL_BODY, { count: 100, breakAfter: 70, breakDays: 183 }),
  /** Two slips: one bench set at 700 for 70, one leg curl set at 400 for 40. */
  typos,
  sameExerciseTwice,
  shuffledOrder: shuffled,
  awkwardNames,
  ninetyExercises,
  nullsAndEmpties,
  ordinaryLast,
  bodyweightLast,
  sometimesWeighted,
} satisfies Record<string, () => Workout[]>;

export type LifterName = keyof typeof lifters;
export const lifterNames = Object.keys(lifters) as LifterName[];
