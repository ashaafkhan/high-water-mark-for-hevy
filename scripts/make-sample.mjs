// Turns a private set-by-set export into the public sample.
// Usage: node scripts/make-sample.mjs <path to sets.json>
import { readFileSync, writeFileSync } from 'node:fs';

const EXPECTED = { workouts: 592, sets: 10_484 };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const source = process.argv[2];
if (!source) throw new Error('Usage: node scripts/make-sample.mjs <path to sets.json>');
const rows = JSON.parse(readFileSync(source, 'utf8'));

const sessions = Map.groupBy(rows, (row) => `${row.start}|${row.end}|${row.title}`);
const workouts = [...sessions.values()]
  .map((sets) => ({ sets, start: wallClock(sets[0].start) }))
  .sort((a, b) => a.start - b.start)
  .map(toWorkout);

const setCount = workouts.flatMap((w) => w.exercises).reduce((sum, e) => sum + e.sets.length, 0);
if (workouts.length !== EXPECTED.workouts || setCount !== EXPECTED.sets) {
  throw new Error(`Expected ${EXPECTED.workouts} workouts and ${EXPECTED.sets} sets, got ${workouts.length} and ${setCount}`);
}

writeFileSync(new URL('../public/sample.json', import.meta.url), JSON.stringify(workouts));
console.log(`${workouts.length} workouts, ${setCount} sets`);

/** Real hours and lengths would show a daily routine: each day's sessions last an hour, at noon, then 14:00 and so on. */
function toWorkout({ sets, start }, index, all) {
  const exercises = groupExercises(sets);
  const day = Math.floor(start / DAY);
  const earlierThatDay = all.slice(0, index).filter((other) => Math.floor(other.start / DAY) === day).length;
  const publicStart = day * DAY + (12 + 2 * earlierThatDay) * HOUR;
  return {
    id: `sample-${String(index + 1).padStart(4, '0')}`,
    title: neutralTitle(exercises),
    start: iso(publicStart),
    end: iso(publicStart + HOUR),
    exercises,
  };
}

function groupExercises(sets) {
  const exercises = [];
  for (const row of sets) {
    let current = exercises.at(-1);
    if (current?.title !== row.exercise || row.i === 0) {
      current = { title: row.exercise, templateId: null, sets: [] };
      exercises.push(current);
    }
    current.sets.push({ index: row.i, type: row.type, kg: row.kg, reps: row.reps, km: row.km, sec: row.sec, rpe: row.rpe });
  }
  return exercises;
}

function neutralTitle(exercises) {
  const count = { legs: 0, pull: 0, push: 0 };
  for (const { title, sets } of exercises) {
    const group = muscleGroup(title);
    if (group) count[group] += sets.length;
  }
  const total = count.legs + count.pull + count.push;
  if (total === 0) return 'Session';
  if (count.legs / total >= 0.6) return 'Legs';
  if (count.push / total >= 0.7) return 'Push';
  if (count.pull / total >= 0.7) return 'Pull';
  return count.legs / total < 0.15 ? 'Upper' : 'Full body';
}

function muscleGroup(title) {
  if (/treadmill|bike|crunch|knee raise/i.test(title)) return null;
  if (/\bleg\b|squat|calf|hip thrust/i.test(title)) return 'legs';
  if (/row|pulldown|curl|shrug|rear delt|wrist|deadlift|back extension/i.test(title)) return 'pull';
  return 'push';
}

/** "1 Jan 2020, 09:30" carries no zone, so it is read and written as a wall clock time. */
function wallClock(text) {
  const time = Date.parse(`${text} UTC`);
  if (Number.isNaN(time)) throw new Error('Unreadable date in export');
  return time;
}

/** Left without a zone, so the sample shows the same dates wherever it is viewed. */
function iso(time) {
  return new Date(time).toISOString().replace('.000Z', '');
}
