// Turns pointer, wheel and key input into crosshair, zoom and pan. Picking a cell always ends in a click on the canvas,
// so the app needs one listener: canvas.onclick, then view.cellAt(event.clientX, event.clientY).

export interface GestureTarget {
  /** False in compact mode, where the map is a picture inside someone else's button. */
  active(): boolean;
  zoom(): number;
  maxZoom(): number;
  /** Moves the crosshair to the cell under a client point, or hides it. */
  point(at: { x: number; y: number } | null, touch: boolean): void;
  zoomBy(factor: number, clientX: number, clientY: number): void;
  panBy(dx: number, dy: number): void;
  home(): void;
  /** Moves the keyboard cell by columns and rows and returns its centre in client pixels. */
  step(dx: number, dy: number): { x: number; y: number } | null;
}

const HOLD_MS = 320;
const DRAG_PX = 8;
const DOUBLE_TAP_MS = 300;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };

export function attachGestures(canvas: HTMLCanvasElement, target: GestureTarget): () => void {
  const abort = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(type: K, handler: (e: HTMLElementEventMap[K]) => void, options: AddEventListenerOptions = {}) =>
    canvas.addEventListener(type, handler, { signal: abort.signal, ...options });

  const pointers = new Map<number, { x: number; y: number }>();
  let mode: 'idle' | 'press' | 'pan' | 'scrub' | 'pinch' = 'idle';
  let start = { x: 0, y: 0 };
  let hold = 0;
  let lastTap = { at: -Infinity, x: 0, y: 0 };
  let swallowClick = false;

  /** One finger scrolls the page until the map is zoomed in; sideways drags always reach the map. */
  const setTouchAction = () => { canvas.style.touchAction = target.active() ? (target.zoom() > 1 ? 'none' : 'pan-y') : ''; };
  const click = (x: number, y: number) =>
    canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y }));
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  };
  const scrub = (x: number, y: number) => {
    mode = 'scrub';
    target.point({ x, y }, true);
  };

  on('pointerdown', e => {
    swallowClick = false;
    if (!target.active() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    setTouchAction();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    clearTimeout(hold);
    if (pointers.size === 2) {
      mode = 'pinch';
      target.point(null, true);
    } else if (pointers.size === 1) {
      mode = 'press';
      start = { x: e.clientX, y: e.clientY };
      if (e.pointerType !== 'mouse') hold = window.setTimeout(() => { if (mode === 'press') scrub(start.x, start.y); }, HOLD_MS);
    }
  });

  on('pointermove', e => {
    if (!target.active()) return;
    const mouse = e.pointerType === 'mouse';
    const was = pointers.get(e.pointerId);
    if (!was) {
      if (mouse) target.point({ x: e.clientX, y: e.clientY }, false);
      return;
    }
    const before = spread();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch') {
      const after = spread();
      if (before && after) {
        target.panBy(before.x - after.x, before.y - after.y);
        target.zoomBy(after.d / before.d, after.x, after.y);
      }
      return;
    }
    if (mode === 'press' && Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_PX) {
      clearTimeout(hold);
      if (target.zoom() > 1) mode = 'pan';
      else if (!mouse) mode = 'scrub';
      if (mode !== 'press') canvas.setPointerCapture(e.pointerId);
    }
    if (mode === 'pan') target.panBy(was.x - e.clientX, was.y - e.clientY);
    if (mode === 'scrub') scrub(e.clientX, e.clientY);
    else if (mouse) target.point(mode === 'pan' ? null : { x: e.clientX, y: e.clientY }, false);
  });

  const finish = (e: PointerEvent, cancelled: boolean) => {
    if (!pointers.delete(e.pointerId)) return;
    clearTimeout(hold);
    const ended = mode;
    if (pointers.size > 0) {
      // Lifting one finger of a pinch must not turn into a pan or a pick.
      if (ended === 'pinch') swallowClick = true;
      return;
    }
    mode = 'idle';
    setTouchAction();
    if (e.pointerType !== 'mouse') target.point(null, true);
    if (cancelled || ended === 'press') {
      if (ended !== 'press' || cancelled || e.pointerType === 'mouse') return;
      const near = Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30;
      if (near && e.timeStamp - lastTap.at < DOUBLE_TAP_MS && target.maxZoom() > 1) {
        if (target.zoom() > 1) target.home();
        else target.zoomBy(target.maxZoom(), e.clientX, e.clientY);
        setTouchAction();
        swallowClick = true;
        lastTap = { at: -Infinity, x: 0, y: 0 };
      } else lastTap = { at: e.timeStamp, x: e.clientX, y: e.clientY };
      return;
    }
    if (ended === 'scrub') click(e.clientX, e.clientY);
    // The browser may send its own click after a drag. That one is not a pick.
    swallowClick = true;
  };
  on('pointerup', e => finish(e, false));
  on('pointercancel', e => finish(e, true));
  on('pointerleave', e => { if (e.pointerType === 'mouse' && target.active()) target.point(null, false); });

  // Registered before the app can hold the canvas, so a swallowed click never reaches the app.
  on('click', e => {
    if (!swallowClick || !e.isTrusted) return;
    swallowClick = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, { capture: true });

  on('touchmove', e => { if (mode === 'scrub' || mode === 'pinch' || mode === 'pan') if (e.cancelable) e.preventDefault(); }, { passive: false });
  on('contextmenu', e => { if (mode === 'scrub' || mode === 'press' && pointers.size > 0) e.preventDefault(); });

  on('wheel', e => {
    if (!target.active() || target.maxZoom() <= 1) return;
    const zoomed = target.zoom() > 1;
    const inwards = e.deltaY < 0;
    // A plain wheel belongs to the page unless the map is in use or the page has nowhere left to go.
    const inUse = zoomed || document.activeElement === canvas || (inwards && window.scrollY <= 0);
    if (!(e.ctrlKey || e.metaKey) && (!inUse || (!inwards && !zoomed))) return;
    e.preventDefault();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      target.panBy(e.deltaX || e.deltaY, 0);
      return;
    }
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    target.zoomBy(Math.exp(-Math.max(-240, Math.min(240, pixels)) * (e.ctrlKey ? 0.01 : 0.0022)), e.clientX, e.clientY);
    target.point({ x: e.clientX, y: e.clientY }, false);
  }, { passive: false });

  on('keydown', e => {
    if (!target.active() || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
    const arrow = ARROWS[e.key];
    const box = canvas.getBoundingClientRect();
    const middle = [box.left + box.width / 2, box.top + box.height / 2] as const;
    if (arrow) {
      const reach = e.shiftKey ? 5 : 1;
      const at = target.step(arrow[0] * reach, arrow[1] * reach);
      if (at) click(at.x, at.y);
    } else if (e.key === '+' || e.key === '=') target.zoomBy(1.5, ...middle);
    else if (e.key === '-') target.zoomBy(1 / 1.5, ...middle);
    else if (e.key === '0') target.home();
    else return;
    e.preventDefault();
    setTouchAction();
  });

  setTouchAction();
  return () => {
    clearTimeout(hold);
    abort.abort();
  };
}
