import { engine } from './adapters/engine';
import { insights, type Break, type TidePoint } from './adapters/insights';
import { dayOf, endOfDay } from './format';
import { latestHidden, loadHidden, saveHidden, type HiddenRecord } from './hidden';
import { hrefOf, slugs } from './router';
import type { Reason } from './words';
import type { Coast, Lift, Mark, Workout } from '../types';

const STRIP_POINTS = 240;

export interface BookOptions {
  sample: boolean;
  username: string | null;
  /** The real time now. */
  clock: number;
  /** The last time Hevy answered in full. Null when that is not known. The sample has none. */
  syncedAt?: number | null;
  /** True when Hevy could not be asked for changes, so this is the last saved copy. */
  offline?: boolean;
}

/** One lifter's history, ready to draw. Everything the views show comes from here. */
export class Book {
  readonly sample: boolean;
  readonly username: string | null;
  offline: boolean;
  syncedAt: number | null;
  /** Without the hidden sets. */
  coast!: Coast;
  /** Newest first. */
  readonly sessions: string[];
  readonly breaks: Break[];
  /** Start of each session, newest first. */
  private readonly starts: number[];
  /** The end of the timeline. The sample stops on the day of its last session, or it would look like a long break. */
  readonly now: number;
  /** Every mapped set, hidden or not. */
  private readonly full: Coast;
  private readonly addresses: Map<string, string>;
  private lines = new Map<string, TidePoint[]>();
  private record: HiddenRecord;
  /** False where the browser stores nothing: the choices then live in this tab only. */
  private stored: boolean;
  private opening: string | null = null;

  constructor(readonly workouts: Workout[], { sample, username, clock, syncedAt = null, offline = false }: BookOptions) {
    this.sample = sample;
    this.username = username;
    this.offline = offline;
    this.syncedAt = syncedAt;
    this.record = loadHidden(sample, username, clock, syncedAt);
    this.stored = saveHidden(sample, this.record);
    const last = workouts.map(w => Date.parse(w.start)).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
    this.now = endOfDay(sample ? last : Math.max(clock, last));
    this.sessions = insights.sessionIds(workouts);
    this.starts = workouts.map(w => Date.parse(w.start)).filter(Number.isFinite).sort((a, b) => b - a);
    this.breaks = insights.breaks(workouts, this.now);
    this.full = engine.buildCoast(workouts);
    // From the full history, so hiding a set never moves a lift to another address.
    this.addresses = slugs(this.full.lifts);
    this.rebuild();
  }

  private rebuild() {
    const coast = this.record.hidden.length === 0 ? this.full : engine.buildCoast(this.workouts, new Set(this.record.hidden));
    // A set that was judged right is no typo anywhere, also where only the coast is looked at.
    this.coast = { ...coast, lifts: coast.lifts.map(lift => (this.suspects(lift).length < lift.suspects.length ? { ...lift, suspects: this.suspects(lift) } : lift)) };
    this.lines.clear();
    this.opening = null;
  }

  /** Hevy was asked again and the history is the same. */
  synced(syncedAt: number | null, offline: boolean) {
    this.syncedAt = syncedAt;
    this.offline = offline;
    this.record = { ...this.latest(), at: syncedAt ?? this.record.at };
    this.stored = saveHidden(this.sample, this.record);
  }

  get hidden(): readonly string[] { return this.record.hidden; }

  /** Another tab may have stored a choice since, so each change starts from what is stored now. */
  private latest(): HiddenRecord { return this.stored ? latestHidden(this.sample, this.record) : this.record; }
  private change(edit: (record: HiddenRecord) => Partial<HiddenRecord>) {
    const record = this.latest();
    this.record = { ...record, ...edit(record) };
    this.stored = saveHidden(this.sample, this.record);
    this.rebuild();
  }
  /** Takes over what another tab stored. True when that changes anything here. */
  reread(): boolean {
    const before = this.record;
    this.record = this.latest();
    if (String([before.hidden, '/', before.kept]) === String([this.record.hidden, '/', this.record.kept])) return false;
    this.rebuild();
    return true;
  }

  hide(mark: Mark, hide: boolean) {
    const id = engine.markId(mark);
    this.change(({ hidden }) => ({ hidden: [...hidden.filter(x => x !== id), ...(hide ? [id] : [])] }));
  }
  /** The set is right, so stop asking about it. */
  keep(mark: Mark) {
    const id = engine.markId(mark);
    this.change(({ kept }) => ({ kept: [...kept.filter(x => x !== id), id] }));
  }
  suspects(lift: Lift): Mark[] {
    return lift.suspects.filter(m => !this.record.kept.includes(engine.markId(m)));
  }
  /** True when the exercise was also done without a weight, as pull-ups are. Those sets are on no map. */
  unweighted(lift: Lift): boolean {
    return lift.bare.length > 0;
  }
  /** How many sets of this lift are hidden here. */
  hiddenOn(lift: Lift): number {
    return (this.full.lifts.find(l => l.key === lift.key)?.marks.length ?? 0) - lift.marks.length;
  }
  /** Hidden sets with the lift they belong to, found in the full history. */
  hiddenMarks(): { title: string; mark: Mark }[] {
    if (this.record.hidden.length === 0) return [];
    const ids = new Set(this.record.hidden);
    return this.full.lifts
      .flatMap(lift => lift.marks.map(mark => ({ title: lift.title, mark })))
      .filter(({ mark }) => ids.has(engine.markId(mark)));
  }

  /** Exercises without a map, with the true reason: the engine cannot tell a hidden set from one that was never logged. */
  get notMapped(): { title: string; reason: Reason }[] {
    const hidden = new Set(this.full.lifts.filter(l => !this.lift(l.key)).map(l => l.title));
    return this.coast.notMapped.map(({ title, reason }) => {
      if (hidden.has(title)) return { title, reason: 'hidden' };
      if (reason !== 'too-few-sets') return { title, reason };
      const sets = this.workouts.flatMap(w => w.exercises.filter(e => e.title === title).flatMap(e => e.sets));
      if (sets.length === 0) return { title, reason: 'no-sets' };
      return { title, reason: sets.every(s => s.type === 'warmup') ? 'warm-ups' : reason };
    });
  }

  addressOf(key: string): string { return this.addresses.get(key) ?? ''; }
  liftAt(address: string): Lift | null { return this.coast.lifts.find(l => this.addressOf(l.key) === address) ?? null; }
  /** The lift at this address when every one of its sets is hidden. */
  hiddenLiftAt(address: string): Lift | null {
    return this.full.lifts.find(l => this.addressOf(l.key) === address && !this.lift(l.key)) ?? null;
  }
  lift(key: string | null): Lift | null { return this.coast.lifts.find(l => l.key === key) ?? null; }
  workout(id: string): Workout | null { return this.workouts.findLast(w => w.id === id) ?? null; }

  /** The session shown first. In the sample that is the latest one that took new ground, so a visitor sees what the app is for. */
  get openingSession(): string | null {
    return (this.opening ??= (this.sample ? insights.latestNewGround(this.workouts, this.coast) : null) ?? this.sessions[0] ?? null);
  }
  /** The last session by a moment, whatever was in it. */
  lastSession(t: number): number | null { return this.starts.find(start => start <= t) ?? null; }
  /** How many sessions there were by a moment, whatever was in them. */
  sessionsBy(t: number): number { return this.starts.filter(start => start <= t).length; }
  sessionHref(id: string): string {
    return hrefOf({ page: 'session', sample: this.sample, id: id === this.openingSession ? undefined : id });
  }

  get spanDays(): number { return dayOf(this.now) - dayOf(this.coast.firstT); }
  /** Nothing to replay on a history of a day or two. */
  get hasTimeline(): boolean { return this.coast.lifts.length > 0 && this.spanDays >= 2; }

  /** Pass null for all lifts together. */
  tideLine(lift: Lift | null): TidePoint[] {
    const id = lift?.key ?? '';
    let line = this.lines.get(id);
    if (!line) {
      line = insights.tideLine(lift ? [lift] : this.coast.lifts, endOfDay(this.coast.firstT), this.now, lift ? STRIP_POINTS * 2 : STRIP_POINTS);
      this.lines.set(id, line);
    }
    return line;
  }
}
