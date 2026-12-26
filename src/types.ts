// Shared contract between modules. Do not change without updating every module.

export type SetType = 'normal' | 'warmup' | 'dropset' | 'failure';

export interface LiftSet { index: number; type: SetType; kg: number | null; reps: number | null; km: number | null; sec: number | null; rpe: number | null }
export interface WorkoutExercise { title: string; templateId: string | null; sets: LiftSet[] }
/** start/end are ISO 8601 strings. Notes and descriptions are never carried past the server. */
export interface Workout { id: string; title: string; start: string; end: string; exercises: WorkoutExercise[] }

/** One working set placed on a lift's map. */
export interface Mark { kg: number; reps: number; t: number; workoutId: string; setIndex: number; type: SetType; rpe: number | null }

/** Corner of a staircase edge: everything with weight <= kg and reps <= reps is reached. Sorted by kg ascending, reps strictly descending. */
export interface Corner { kg: number; reps: number }

/** A moment the all-time edge moved. `corner` is the set that moved it, `edge` is the edge just after. */
export interface EdgeEvent { t: number; workoutId: string; corner: Corner; edge: Corner[] }

export type NotMappedReason = 'bodyweight' | 'assisted' | 'timed-or-distance' | 'too-few-sets';

export interface Lift {
  key: string; title: string; marks: Mark[]; days: number; firstT: number; lastT: number;
  /** Distinct weights actually used, ascending. */
  weights: number[];
  edge: Corner[]; events: EdgeEvent[];
  suspects: Mark[];
  /** Start of every workout where the exercise was also done without a weight, as pull-ups are. Those sets are on no map. */
  bare: number[];
}
export interface NotMapped { title: string; reason: NotMappedReason; sets: number }
export interface Coast { lifts: Lift[]; notMapped: NotMapped[]; workouts: number; firstT: number; lastT: number; /** Start of every workout, oldest first, whatever was in it. */ starts: number[] }

export interface FirstReached { mark: Mark; daysAgo: number }

export interface SessionLift {
  key: string; title: string; status: 'new-ground' | 'at-the-mark' | 'below' | 'still-charting';
  newCorners: Corner[];
  /** The hardest of today's harder sets that was, on an earlier date, at or beyond the all-time edge. Null when only a lesser set was. */
  onceBest: { set: Mark; date: number; edgeSet: Mark } | null;
}
export interface SessionReport { workoutId: string; title: string; t: number; lifts: SessionLift[] }

export type Units = 'kg' | 'lb';

/** Engine API, implemented in src/engine/index.ts */
export interface Engine {
  buildCoast(workouts: Workout[], hidden?: ReadonlySet<string>): Coast;
  edgeAt(lift: Lift, t: number): Corner[];
  tideAt(lift: Lift, t: number, windowDays?: number): Corner[];
  isReached(edge: Corner[], kg: number, reps: number): boolean;
  firstReached(lift: Lift, kg: number, reps: number, now: number): FirstReached | null;
  /**
   * Never done: one rep more than the most so far at a used weight, one entry per weight, nearest to the latest sets first.
   * Only steps within one weight step and three reps of a set from the last three training days, so it can be empty.
   * With `since`, sets at or before that time do not count as recent.
   */
  dryGround(lift: Lift, limit?: number, since?: number): Corner[];
  sessionReport(coast: Coast, workouts: Workout[], workoutId: string): SessionReport | null;
  markId(m: Mark): string;
}

/** Map renderer, implemented in src/map/index.ts */
export interface MapOptions { units: Units; t: number; showMarks: boolean; showTidelines: boolean; selected: Corner | null; compact: boolean; reducedMotion: boolean }
export interface MapView {
  update(lift: Lift, options: MapOptions): void;
  /** Smoothly moves map time, resolves when done or interrupted. */
  replay(fromT: number, toT: number, ms: number, onTick: (t: number) => void): Promise<void>;
  cellAt(clientX: number, clientY: number): Corner | null;
  resize(): void; destroy(): void;
}
export type CreateMap = (canvas: HTMLCanvasElement, engine: Engine) => MapView;

/** Data layer, implemented in src/data/index.ts */
export type Session = { mode: 'signed-out'; connectOpen: boolean } | { mode: 'connected'; username: string | null };
export interface DataSource {
  session(): Promise<Session>;
  sample(): Promise<Workout[]>;
  /** Cached first, then changes from Hevy. onProgress reports workouts loaded and total. */
  workouts(onProgress: (done: number, total: number) => void): Promise<Workout[]>;
  connect(): void;
  disconnect(): Promise<void>;
}
