// Development page. ?lifter=sixHundred loads a fixture instead of the sample; ?lift=2 picks a lift; ?theme=dark forces night.
import { lifters, type LifterName } from '../../tests/fixtures/lifters';
import { engine } from '../engine';
import { liftState } from '../insights';
import type { Corner, MapOptions, Units, Workout } from '../types';
import { dateText } from './format';
import { createMap, describeCell, describeMap, legend } from './index';

const params = new URLSearchParams(location.search);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const forced = params.get('theme');
if (forced) document.documentElement.dataset.theme = forced;

const fixture = params.get('lifter') as LifterName | null;
const workouts = fixture ? lifters[fixture]() : (await (await fetch('/sample.json')).json()) as Workout[];
const coast = engine.buildCoast(workouts);
let lift = coast.lifts[Number(params.get('lift') ?? 0)] ?? coast.lifts[0]!;
let t = Number(params.get('t')) || coast.lastT;
let units: Units = params.get('units') === 'lb' ? 'lb' : 'kg';
let selected: Corner | null = null;

const canvas = $<HTMLCanvasElement>('map');
const map = createMap(canvas, engine);
const shared = (): MapOptions => ({ units, t, showMarks: true, showTidelines: true, selected, compact: false, reducedMotion: false });
const minis = coast.lifts.slice(0, 12).map(l => {
  const small = document.createElement('canvas');
  $('minis').append(small);
  return { l, small, view: createMap(small, engine) };
});

function show(): void {
  const retired = liftState(lift, coast, t) === 'retired';
  canvas.dataset.state = retired ? 'retired' : '';
  map.update(lift, shared());
  for (const { l, small, view } of minis) {
    small.dataset.state = liftState(l, coast, t);
    view.update(l, { ...shared(), selected: null, compact: true });
  }
  const say = { t, units, retired };
  $('date').textContent = dateText(t);
  $<HTMLInputElement>('time').value = String(t);
  $('words').textContent = selected ? describeCell(lift, engine, selected, say) : describeMap(lift, engine, say);
  $('legend').replaceChildren(...legend(lift, engine, say).map(item => {
    const li = document.createElement('li');
    const swatch = document.createElement('i');
    swatch.style.background = item.colour ? `var(${item.colour})` : 'none';
    li.append(swatch, item.text);
    return li;
  }));
}

const select = $<HTMLSelectElement>('lift');
select.append(...coast.lifts.map((l, i) => new Option(l.title, String(i), false, l === lift)));
select.onchange = () => { lift = coast.lifts[Number(select.value)]!; selected = null; show(); };
canvas.onclick = e => { selected = map.cellAt(e.clientX, e.clientY); show(); };
const range = $<HTMLInputElement>('time');
range.min = String(coast.firstT);
range.max = String(coast.lastT);
range.oninput = () => { t = Number(range.value); show(); };
$('play').onclick = () => void map.replay(coast.firstT, coast.lastT, 12_000, now => { t = now; show(); });
$('units').onclick = () => { units = units === 'kg' ? 'lb' : 'kg'; show(); };
$('theme').onclick = () => { const root = document.documentElement; root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; };
show();
// For the browser checks.
Object.assign(window, { demo: { map, engine, coast, canvas, get lift() { return lift; }, set: (i: number, at = t, pick: Corner | null = null) => { lift = coast.lifts[i]!; t = at; selected = pick; show(); } } });
