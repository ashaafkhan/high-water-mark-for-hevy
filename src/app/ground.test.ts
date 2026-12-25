import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_NOW, lifterNames, lifters } from '../../tests/fixtures/lifters';
import type { Workout } from '../types';
import { engine } from './adapters/engine';
import { Book } from './book';
import { latestGround } from './parts';
import { groundStory, groundWords, type GroundStory } from './ground';
import { SAMPLE_GROUND } from './pages';

const sample = JSON.parse(readFileSync('public/sample.json', 'utf8')) as Workout[];
const plain = (text: string | null) => text?.replace(/\u00a0/g, ' ') ?? null;

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k),
  });
});
const sampleBook = () => new Book(sample, { sample: true, username: null, clock: 0 });

/** Counts the same thing from the logged sets alone, without edges, events or marks. `doubtful` sets take nothing. */
function recount(workouts: Workout[], mapped: Set<string>, doubtful: Set<string> = new Set()): GroundStory {
  const before = new Map<string, { kg: number; reps: number; doubt: boolean }[]>();
  const days = new Map<string, Set<string>>();
  const story: GroundStory = { sessions: 0, took: 0, unseen: 0, latest: null };
  const inOrder = [...workouts].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || (a.id < b.id ? -1 : 1));
  for (const { id, start, exercises } of inOrder) {
    story.sessions++;
    const day = new Date(start).toDateString();
    let took = false;
    let heavier = false;
    for (const title of new Set(exercises.map(e => e.title))) {
      if (!mapped.has(title)) continue;
      const sets = exercises.filter(e => e.title === title).flatMap(e => e.sets)
        .filter(s => s.type !== 'warmup' && (s.kg ?? 0) > 0 && (s.reps ?? 0) >= 1)
        .map(s => ({ kg: s.kg!, reps: s.reps!, doubt: doubtful.has(`${id}/${title}/${s.kg}/${s.reps}`) }));
      const old = before.get(title) ?? [];
      const seen = days.get(title) ?? new Set<string>();
      const sure = sets.filter(s => !s.doubt);
      if ([...seen].filter(d => d !== day).length >= 3 && sure.some(s => !old.some(o => o.kg + 0.05 >= s.kg && o.reps >= s.reps))) {
        took = true;
        const most = Math.max(0, ...old.filter(o => !o.doubt).map(o => o.kg));
        if (sure.some(s => s.kg > most + 0.05)) heavier = true;
      }
      if (sets.length > 0) days.set(title, seen.add(day));
      before.set(title, [...old, ...sets]);
    }
    if (took) story.took++;
    if (took && !heavier) { story.unseen++; story.latest = id; }
  }
  return story;
}
const titles = (book: Book) => new Set(book.coast.lifts.map(l => l.title));

describe('what a heaviest-weight chart misses', () => {
  it('counts the sample as a loop over its sets does', () => {
    const book = sampleBook();
    const story = groundStory(book);
    expect(story).toEqual(recount(sample, titles(book)));
    expect(story).toMatchObject({ sessions: 592, took: 311, unseen: 205 });
    expect(SAMPLE_GROUND).toBe(plain(groundWords(story)));
    expect(new Date(book.workout(story.latest!)!.start).toDateString()).toBe('Mon Dec 21 2026');
    expect(plain(groundWords(story))).toBe('311 of 592 sessions took new ground. In 205 of them, no lift that took it had a new heaviest weight.');
  });

  it.each(lifterNames)('counts %s as a loop over its sets does', name => {
    const workouts = lifters[name]();
    const book = new Book(workouts, { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });
    const doubtful = new Set(book.coast.lifts.flatMap(l => l.suspects.map(m => `${m.workoutId}/${l.title}/${m.kg}/${m.reps}`)));
    const story = groundStory(book);
    expect(story).toEqual(recount(workouts, titles(book), doubtful));
    expect(groundWords(story) === null).toBe(story.took < 5 || story.unseen === 0);
  });

  it('calls the same sessions new ground as the session page', () => {
    const book = sampleBook();
    const called = book.sessions.filter(id => engine.sessionReport(book.coast, book.workouts, id)!.lifts.some(l => l.status === 'new-ground'));
    expect(groundStory(book).took).toBe(called.length);
  });

  it('leaves out a possible typo until it is judged right', () => {
    const book = new Book(lifters.typos(), { sample: false, username: 'ann', clock: FIXTURE_NOW, syncedAt: FIXTURE_NOW });
    const lift = book.coast.lifts.find(l => l.suspects.length > 0)!;
    const [typo] = book.suspects(lift);
    const doubtful = () => new Set(book.coast.lifts.flatMap(l => book.suspects(l).map(m => `${m.workoutId}/${l.title}/${m.kg}/${m.reps}`)));
    expect(groundStory(book)).toEqual(recount(book.workouts, titles(book), doubtful()));
    book.keep(typo!);
    expect(book.suspects(lift)).toEqual([]);
    expect(book.coast.lifts.find(l => l.key === lift.key)!.suspects).toEqual([]);
    expect(groundStory(book)).toEqual(recount(book.workouts, titles(book), doubtful()));
  });

  it('names a doubted set as the latest new ground once it is judged right', () => {
    const press = (day: number, kg: number): Workout => ({
      id: `p${day}`, title: 'Legs', start: new Date(2026, 11, day, 12).toISOString(), end: new Date(2026, 11, day, 13).toISOString(),
      exercises: [{ title: 'Leg Press', templateId: null, sets: (kg > 100 ? [0] : [0, 1, 2]).map(index => ({ index, type: 'normal', kg, reps: 10 + (day === 9 ? 1 : 0), km: null, sec: null, rpe: null })) }],
    });
    const book = new Book([1, 3, 5, 7, 9, 11, 13].map(day => press(day, 100)).concat(press(24, 200)), { sample: false, username: 'ann', clock: FIXTURE_NOW });
    const [typo] = book.suspects(book.coast.lifts[0]!);
    expect(typo).toMatchObject({ kg: 200, reps: 10 });
    expect(latestGround(book)!.id).toBe('p9');
    book.keep(typo!);
    expect(latestGround(book)).toMatchObject({ id: 'p24', set: { kg: 200, reps: 10 } });
  });

  it('leaves out hidden sets', () => {
    const book = sampleBook();
    const { latest } = groundStory(book);
    for (const lift of [...book.coast.lifts]) for (const mark of lift.marks.filter(m => m.workoutId === latest)) book.hide(mark, true);
    expect(groundStory(book).latest).not.toBe(latest);
  });

  it('says nothing under the threshold, and "all" when there is no exception', () => {
    const story = (took: number, unseen: number) => plain(groundWords({ sessions: 1200, took, unseen, latest: 'x' }));
    expect([story(4, 4), story(5, 0), story(0, 0)]).toEqual([null, null, null]);
    expect(story(5, 1)).toBe('5 of 1,200 sessions took new ground. In 1 of them, no lift that took it had a new heaviest weight.');
    expect(story(5, 5)).toBe('5 of 1,200 sessions took new ground. In all of them, no lift that took it had a new heaviest weight.');
  });
});
