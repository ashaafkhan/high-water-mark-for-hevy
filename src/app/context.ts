import type { Book } from './book';
import type { Prefs } from './prefs';
import type { Route } from './router';
import type { Lift, Session } from '../types';

/** What the landing page has to explain when somebody arrives from a login that did not work out. */
export type Notice = 'denied' | 'failed' | 'busy' | 'closed' | 'expired' | 'ended' | 'disconnected' | 'unfinished';

/** Everything a view may use. Views never reach the router, the storage or the data source themselves. */
export interface Context {
  readonly prefs: Prefs;
  readonly route: Route;
  readonly book: Book | null;
  readonly sampleBook: Book | null;
  readonly session: Session | null;
  readonly notice: Notice | null;
  /** Reads out a change that would otherwise only be seen. */
  announce(text: string): void;
  go(route: Route, options?: { replace?: boolean }): void;
  /** Puts the date in the address without adding a step to the back button. */
  remember(on: string | undefined): void;
  /** Draws the current view again, after the history or a setting changed. */
  redraw(): void;
  loadSample(): Promise<Book>;
  connect(): Promise<void>;
  /** Always ends on the start page, which says whether it finished. */
  disconnect(): Promise<void>;
  retry(): void;
}

export interface View {
  /** Shown in the browser tab, before the product name. */
  title: string;
  /** It stands in for the page of its address, so the tab does not carry that page's name. */
  standIn?: boolean;
  /** The lift this page is about. The One lift tab leads there. */
  lift?: Lift;
  main: Node[];
  /** Fixed to the bottom of the window. */
  strip?: HTMLElement;
  /** Called once the view is in the document and has a size. */
  shown?(): void;
  /** Called when units or colours changed. Without it the view is built again. */
  refresh?(): void;
  destroy?(): void;
  /** True while a replay runs, which nothing should cut short. */
  busy?(): boolean;
}
