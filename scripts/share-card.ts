// Draws the map of the preview picture from the real sample, with the app's own renderer. Counts and year-end lines are left out here only.
import { engine } from '../src/engine';
import { createMap } from '../src/map';
import type { Workout } from '../src/types';

const workouts = (await (await fetch('/sample.json')).json()) as Workout[];
const coast = engine.buildCoast(workouts);
const lift = coast.lifts.find(({ title }) => title === 'Lat Pulldown (Cable)')!;
createMap(document.querySelector('canvas')!, engine)
  .update(lift, { units: 'kg', t: coast.lastT, showMarks: false, showTidelines: false, selected: null, compact: false, reducedMotion: true });
await document.fonts.ready;
document.body.dataset.ready = '';
