import './fault';
import '@fontsource/barlow-semi-condensed/latin-400.css';
import '@fontsource/barlow-semi-condensed/latin-600.css';
import { BRAND } from '../brand';
import type { Lift, Workout } from '../types';
import { data, DataError, onDisconnect, type SavedHistory } from './adapters/data';
import { preparePoster } from './adapters/poster';
import { Book } from './book';
import type { Context, Notice, View } from './context';
import { handleStep, isDialogOpen, leaveDialog } from './dialogs';
import { dayOf, loggedUnits, plural } from './format';
import { clearHidden, expireHidden, isOwnRecord, isSampleRecord, lastAccount, rememberLeaving, wantsToLeave } from './hidden';
import { pageAt } from './pages';
import { Prefs } from './prefs';
import { hrefOf, parseRoute, type Route } from './router';
import { createShell } from './shell';
import { dataView } from './views/data';
import { howView } from './views/how';
import { landingView } from './views/landing';
import { liftView } from './views/lift';
import { liftsView } from './views/lifts';
import { privacyView } from './views/privacy';
import { sessionView } from './views/session';
import { failedView, loadingView, missingView, type LoadFailure, type Loading } from './views/states';

type Own =
  | { status: 'waiting' | 'signed-out' }
  | { status: 'loading'; done: number; total: number | null }
  | { status: 'ready'; book: Book }
  | { status: 'failed'; why: LoadFailure };

/** A page left open longer than this asks Hevy again when it comes back into view. */
const STALE_MS = 3_600_000;

const prefs = new Prefs();
let route: Route = parseRoute(new URL(location.href));
let session: Awaited<ReturnType<typeof data.session>> | null = null;
let notice: Notice | null = null;
let own: Own = { status: 'waiting' };
let sample: Book | null = null;
let sampleFailed = false;
let view: View | null = null;
let checking: Promise<void> | null = null;
/** While Hevy is asked for changes to a copy that is already on the page. */
let updating = false;
/** The last time Hevy was asked, or tried. */
let askedAt = 0;
let addressTimer = 0;
/** When the day of the timeline was last written into the address. */
let dayWritten = -Infinity;
/** Counts how often a connection ended in this tab. Work that began before the last end must leave everything alone. */
let visit = 0;
/** Changes from Hevy that wait until the reader asks for them, because the page is in use. */
let waiting: { workouts: Workout[]; from: SavedHistory | null; offline: boolean; text: string } | null = null;
/** Whether the reader has done anything on this page yet. */
let inUse = false;
/** The lift last looked at, which the One lift tab opens again. */
const lastLift: { own?: Lift; sample?: Lift } = {};
/** While this tab disconnects, it does not need to be told about it. */
let leaving = false;

const shell = createShell(prefs, {
  setUnits(units) {
    prefs.setUnits(units);
    refresh();
  },
  toggleTheme() {
    prefs.setTheme(prefs.theme === 'dark' ? 'light' : 'dark');
    shell.update(chrome());
  },
  retry: () => retry(),
  showNews() {
    if (!waiting) return;
    takeWaiting();
    if (route.page === 'session') go({ page: 'session', sample: false });
    else {
      show('fresh');
      // The button that was pressed is gone.
      shell.main.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
      shell.announce('Updated.');
    }
  },
});

const ownBook = () => (own.status === 'ready' ? own.book : null);
/** True while sessions are on their way, so the row of tabs is there from the first paint and nothing moves when they arrive. */
const expecting = () => route.sample ? !sampleFailed
  : own.status === 'loading' || (own.status === 'waiting' && (lastAccount() !== null || ['session', 'lifts', 'lift'].includes(route.page)));
const chrome = () => ({
  route, book: context.book, lift: lastLift[route.sample ? 'sample' : 'own'] ?? null, expecting: expecting(),
  updating: updating && !route.sample && own.status === 'ready', news: route.sample ? null : waiting?.text ?? null, closed: session?.mode === 'signed-out' && !session.connectOpen && !session.unanswered,
});

const context: Context = {
  prefs,
  get route() { return route; },
  get book() { return route.sample ? sample : ownBook(); },
  get sampleBook() { return sample; },
  get session() { return session; },
  get notice() { return notice; },
  announce: text => shell.announce(text),
  go,
  remember(on) {
    if (route.on === on) return;
    route = { ...route, on };
    // Browsers limit how often an address may change, so it follows about once a second, and once the timeline rests.
    forgetDay();
    if (performance.now() - dayWritten >= 1000) writeDay();
    else addressTimer = window.setTimeout(writeDay, 300);
  },
  redraw: () => refresh(),
  async loadSample() {
    if (!sample) {
      const workouts = await data.sample();
      sample ??= new Book(workouts, { sample: true, username: null, clock: Date.now() });
    }
    return sample;
  },
  async connect() {
    if (await finishLeaving()) data.connect();
    else signedOut('unfinished', navigator.onLine);
  },
  async disconnect() {
    rememberLeaving(true);
    const finished = await finishLeaving();
    signedOut(finished ? 'disconnected' : 'unfinished', session?.mode === 'signed-out' ? session.connectOpen : navigator.onLine);
  },
  retry: () => retry(),
};

/** Carries out a disconnect that was asked for, now or on an earlier visit without a connection. False when the server still could not be reached. */
async function finishLeaving(): Promise<boolean> {
  if (!wantsToLeave()) return true;
  leaving = true;
  // First, so that nothing of it is left even if the server cannot be reached.
  clearHidden();
  try {
    await data.disconnect();
    rememberLeaving(false);
    return true;
  } catch {
    return false;
  } finally {
    leaving = false;
  }
}
addEventListener('online', () => {
  if (wantsToLeave()) void context.disconnect();
});

// ---------- Which view belongs to the address right now ----------

let loading: Loading | null = null;
function pickView(): View {
  loading = null;
  const { page } = route;
  // Pages without maps still need the sample for the links in the header.
  if (route.sample && !sample && (page === 'how' || page === 'missing')) context.loadSample().then(() => shell.update(chrome()), () => undefined);
  if (page === 'how') return howView(context);
  if (page === 'privacy') return privacyView();
  if (page === 'missing') return missingView(context);
  if (page === 'landing' && own.status !== 'loading' && own.status !== 'failed') {
    return own.status === 'waiting' && lastAccount() !== null ? (loading = loadingView(false, true)) : landingView(context);
  }
  if (route.sample && !sample) {
    if (sampleFailed) return failedView(context, 'sample');
    context.loadSample().then(() => route.sample && show('fresh'), () => {
      sampleFailed = true;
      if (route.sample) show('fresh');
    });
    return loadingView(true, false);
  }
  if (!route.sample) {
    if (page === 'data' && own.status === 'signed-out') return dataView(context);
    if (own.status === 'failed') return failedView(context, own.why);
    if (own.status !== 'ready') return (loading = loadingView(false, lastAccount() !== null));
  }
  const book = context.book!;
  switch (page) {
    case 'lifts': return liftsView(context, book);
    case 'lift': return liftView(context, book);
    case 'data': return dataView(context);
    default: return sessionView(context, book);
  }
}

/**
 * `fresh`: the same address has something new to show, so focus stays unless its place is gone.
 * `move`: a new address, so focus goes to the new heading and the page starts at the top or at `scroll`.
 */
function show(how: 'fresh' | 'move', scroll?: number) {
  const inMain = shell.main.contains(document.activeElement);
  const y = how === 'fresh' ? window.scrollY : scroll ?? 0;
  const focus = how === 'fresh' ? placeOf(document.activeElement) : null;
  const opened = how === 'fresh' ? [...shell.main.querySelectorAll<HTMLElement>('details[open][data-keep]')].map(el => el.dataset.keep!) : [];
  view?.destroy?.();
  view = pickView();
  if (view.lift) lastLift[route.sample ? 'sample' : 'own'] = view.lift;
  document.title = tabTitle(view);
  shell.update(chrome());
  shell.show(view);
  view.shown?.();
  for (const el of shell.main.querySelectorAll<HTMLDetailsElement>('details[data-keep]')) if (opened.includes(el.dataset.keep!)) el.open = true;
  window.scrollTo(0, y);
  if (focus) document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  if (how === 'move') inUse = false;
  if (how === 'move' || (inMain && !shell.main.contains(document.activeElement))) {
    shell.main.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }
  if (how === 'move') shell.announce(view.title);
}

/** The pages with a file of their own keep the title of that file, also while the sample loads. */
function tabTitle({ title, standIn }: View): string {
  const page = standIn ? undefined : pageAt(hrefOf({ ...route, on: undefined }));
  return page?.title ?? `${title} | ${BRAND.fullName}`;
}

/** How to find the focused control again after the page was built anew. */
function placeOf(el: Element | null): string | null {
  if (!el) return null;
  if (el.closest('.strip')) return el.matches('input') ? '.strip input' : el.matches('.play') ? '.strip .play' : null;
  if (!shell.main.contains(el)) return null;
  if (el.matches('input[type="radio"]')) return `main input[name="${CSS.escape((el as HTMLInputElement).name)}"]:checked`;
  const row = el.matches('summary') && el.closest<HTMLElement>('details[data-keep]');
  if (row) return `main details[data-keep="${CSS.escape(row.dataset.keep!)}"] > summary`;
  return el.matches('a[href]') ? `main a[href="${CSS.escape(el.getAttribute('href')!)}"]` : null;
}
for (const act of ['keydown', 'pointerdown', 'wheel', 'touchmove']) addEventListener(act, () => { inUse = true; }, { passive: true, capture: true });

function refresh() {
  shell.update(chrome());
  if (view?.refresh) view.refresh();
  else show('fresh');
}

// ---------- Moving between addresses ----------

function forgetDay() {
  clearTimeout(addressTimer);
  addressTimer = 0;
}
function writeDay() {
  forgetDay();
  dayWritten = performance.now();
  history.replaceState(history.state, '', hrefOf(route));
}

function go(next: Route, { replace = false } = {}) {
  // Back then returns to the day that was shown, also from the middle of a replay.
  if (addressTimer !== 0) writeDay();
  if (leaveDialog()) replace = true;
  if (replace) history.replaceState({ y: 0 }, '', hrefOf(next));
  else {
    history.replaceState({ y: window.scrollY }, '');
    history.pushState({ y: 0 }, '', hrefOf(next));
  }
  arrive(0);
}

function arrive(scroll: number) {
  const before = route;
  // A new page interrupts nothing, so what came in meanwhile is shown from here on.
  takeWaiting();
  route = parseRoute(new URL(location.href));
  if (route.page !== 'landing') notice = null;
  if (route.sample && !before.sample) sampleFailed = false;
  if (enter()) return;
  show('move', scroll);
}

/** Sends an address on when it cannot be shown in the current state. True when it did. */
function enter(): boolean {
  if (route.sample) return false;
  void openOwn();
  askAgain();
  if (route.page === 'landing' && own.status === 'ready') {
    go({ page: 'session', sample: false }, { replace: true });
    return true;
  }
  const needsHistory = route.page === 'session' || route.page === 'lifts' || route.page === 'lift';
  if (needsHistory && own.status === 'signed-out') {
    go({ page: 'landing', sample: false }, { replace: true });
    return true;
  }
  return false;
}

document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element).closest?.('a');
  if (!link || link.target || link.hasAttribute('download') || link.origin !== location.origin || link.pathname.startsWith('/api/')) return;
  event.preventDefault();
  go(parseRoute(new URL(link.href)));
});
history.scrollRestoration = 'manual';
addEventListener('popstate', event => {
  forgetDay();
  if (handleStep()) return;
  arrive((event.state as { y?: number } | null)?.y ?? 0);
});

// ---------- The visitor's own history ----------

function settle() {
  if (route.sample) return shell.update(chrome());
  if (!enter()) show('fresh');
}

function signedOut(why: Notice | null, connectOpen: boolean) {
  visit++;
  updating = false;
  waiting = null;
  delete lastLift.own;
  if (why !== null) {
    clearHidden();
    sample = null;
  }
  own = { status: 'signed-out' };
  // The same answer keeps its note that nobody could be asked.
  if (session?.mode !== 'signed-out' || session.connectOpen !== connectOpen) session = { mode: 'signed-out', connectOpen };
  notice = why ?? notice;
  if ((why === 'disconnected' || why === 'unfinished') && !route.sample) go({ page: 'landing', sample: false }, { replace: true });
  else if (why !== null && route.sample) show('fresh');
  else settle();
}

/** Asks who is signed in once per visit. Also run in the sample, because a saved copy must go when the session has ended. */
function checkSession(): Promise<void> {
  return (checking ??= (async () => {
    const mine = visit;
    if (wantsToLeave()) return context.disconnect();
    // Read first, because the answer 'signed out' empties it.
    const returning = lastAccount() ?? (await data.saved())?.account ?? null;
    const answer = !navigator.onLine && returning ? { mode: 'connected' as const, username: returning } : await data.session();
    if (mine !== visit) return;
    // Without an answer a returning visitor's copy is tried first.
    session = returning && 'unanswered' in answer ? { mode: 'connected', username: returning } : answer;
    if (session.mode === 'signed-out') return signedOut(!returning ? null : session.connectOpen ? 'expired' : 'ended', session.connectOpen);
    // The visitor's own maps ask Hevy anyway. In the sample nothing else would notice that access was removed there.
    if (route.sample && returning && navigator.onLine && !(await data.stillAllowed()) && mine === visit) signedOut('expired', true);
  })());
}

let opening: Promise<void> | null = null;
/** The saved copy first, at once. Then who is signed in, and what has changed at Hevy. */
function openOwn(): Promise<void> {
  return (opening ??= (async () => {
    const mine = visit;
    const saved = wantsToLeave() ? null : await data.saved();
    if (mine !== visit) return;
    if (saved && own.status === 'waiting') {
      updating = true;
      try {
        accept(saved.workouts, saved, false);
        settle();
      } catch (error) {
        // Asking Hevy below ends in maps or in a page with a button, never in endless loading.
        console.error(error);
      }
    }
    await checkSession();
    if (mine === visit && session?.mode === 'connected') await update();
  })());
}

function accept(workouts: Workout[], from: Pick<SavedHistory, 'account' | 'syncedAt'> | null, offline: boolean) {
  prefs.suggest(loggedUnits(workouts.flatMap(w => w.exercises.flatMap(e => e.sets.map(s => s.kg ?? 0))).filter(kg => kg > 0)));
  const username = from?.account ?? (session?.mode === 'connected' ? session.username : null);
  own = { status: 'ready', book: new Book(workouts, { sample: false, username, clock: Date.now(), syncedAt: from?.syncedAt ?? (offline ? null : Date.now()), offline }) };
}

/** Puts waiting changes in place of the copy on the page. The caller draws it. */
function takeWaiting() {
  if (!waiting) return;
  const { workouts, from, offline } = waiting;
  waiting = null;
  accept(workouts, from, offline);
}

/** What is new, in words. Empty when only the day has changed. */
function newsOf(before: Workout[], after: Workout[]): string {
  const known = new Set(before.map(w => w.id));
  const fresh = after.filter(w => !known.has(w.id)).length;
  return fresh > 0 ? `${plural(fresh, 'new session')} from Hevy.` : JSON.stringify(before) === JSON.stringify(after) ? '' : 'Changes from Hevy.';
}

/** Resolves when nothing would be interrupted by a new page: no replay running, no dialog open. */
async function quiet(): Promise<void> {
  while (isDialogOpen() || view?.busy?.()) await new Promise(done => setTimeout(done, 400));
}

/** Asks Hevy for the history, or for what changed since the saved copy. */
async function update(): Promise<void> {
  if (session?.mode !== 'connected') return;
  const mine = visit;
  // Somebody else has signed in since, so the copy on the page is not theirs.
  if (own.status === 'ready' && own.book.username !== session.username) own = { status: 'waiting' };
  if (own.status !== 'ready') {
    own = { status: 'loading', done: 0, total: null };
    if (!route.sample) show('fresh');
  }
  updating = true;
  shell.update(chrome());
  const asked = (askedAt = Date.now());
  try {
    const workouts = await data.workouts((done, total) => loading?.progress(done, total));
    // The data layer falls back to its saved copy without saying so. Its date tells.
    const saved = await data.saved();
    // Disconnected meanwhile, here or in another tab: nothing of this may come back.
    if (mine !== visit) return;
    const offline = saved !== null && saved.syncedAt < asked;
    updating = false;
    const book = ownBook();
    if (book && dayOf(book.now) >= dayOf(Date.now()) && JSON.stringify(book.workouts) === JSON.stringify(workouts)) {
      const told = book.offline;
      book.synced(saved?.syncedAt ?? asked, offline);
      if (told !== offline && !route.sample) shell.update(chrome());
    } else {
      const text = book ? newsOf(book.workouts, workouts) : '';
      const reading = book !== null && !route.sample && (inUse || isDialogOpen() || view?.busy?.() === true);
      if (reading) waiting = { workouts, from: saved, offline, text };
      else {
        accept(workouts, saved, offline);
        settle();
        if (text && !route.sample) shell.announce(`Updated. ${text}`);
      }
    }
    shell.update(chrome());
  } catch (error) {
    if (mine !== visit) return;
    updating = false;
    const kind = error instanceof DataError ? error.kind : 'unavailable';
    if (kind === 'signed-out') {
      // Refused for good. Asked again, because connecting may have been closed since.
      const now = await data.session();
      if (mine !== visit) return;
      const open = now.mode === 'connected' || now.connectOpen;
      return signedOut(open ? 'expired' : 'ended', open);
    }
    own = { status: 'failed', why: !navigator.onLine ? 'offline' : kind };
    settle();
  }
}

/** Phones keep a page open for weeks. Coming back to one after an hour, or on another day, asks Hevy again. */
function askAgain() {
  if (route.sample || updating || own.status !== 'ready') return;
  if (Date.now() - askedAt > STALE_MS || (!waiting && dayOf(Date.now()) > dayOf(own.book.now))) void update();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') askAgain(); });
addEventListener('pageshow', event => { if (event.persisted) askAgain(); });

function retry() {
  // With a copy on the page, asking again must not take it away.
  if (!route.sample && ownBook()) return void (updating || update());
  if (route.sample) sampleFailed = false;
  else {
    opening = null;
    checking = null;
    session = null;
    own = { status: 'waiting' };
  }
  if (!enter()) show('fresh');
}

// Disconnecting in another tab clears the record of this account, and this tab must follow.
addEventListener('storage', event => {
  if (isOwnRecord(event.key) && event.newValue === null) followDisconnect();
  else if (isOwnRecord(event.key) ? ownBook()?.reread() && !route.sample : isSampleRecord(event.key) && sample?.reread() && route.sample) {
    void quiet().then(() => show('fresh'));
  }
});
onDisconnect(followDisconnect);
function followDisconnect() {
  if (!leaving && own.status !== 'signed-out') signedOut('disconnected', true);
}

// ---------- Start ----------

function takeNotice() {
  const url = new URL(location.href);
  const result = url.searchParams.get('connect');
  if (result === null) return;
  if (result === 'denied' || result === 'failed' || result === 'busy' || result === 'closed') notice = result;
  url.searchParams.delete('connect');
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

takeNotice();
expireHidden(Date.now());
prefs.applyTheme();
document.body.replaceChildren(...shell.nodes);
show('fresh');
preparePoster();
if (route.sample) void checkSession();
else void openOwn();
