export interface Gestures {
  onDrive(cb: (x: number, z: number) => void): void;
  onOrbit(cb: (dx: number, dy: number) => void): void;
  onPinch(cb: (f: number) => void): void;
  onTap(cb: (sx: number, sy: number) => void): void;
}

/** screen point → plan position (x, z) on the working plane, or null when the ray misses it */
export type Picker = (sx: number, sy: number) => [number, number] | null;

const TAP_MOVE = 8;
const TAP_MS = 300;

/**
 * Site gestures. Touch: one finger drags the crane target, two fingers orbit, pinch zooms, a short tap selects.
 * Mouse: left drag drives, right drag orbits, wheel zooms.
 */
export function createGestures(el: HTMLElement, pick: Picker): Gestures & { dispose(): void } {
  const drive: ((x: number, z: number) => void)[] = [];
  const orbit: ((dx: number, dy: number) => void)[] = [];
  const pinch: ((f: number) => void)[] = [];
  const tap: ((sx: number, sy: number) => void)[] = [];
  const pts = new Map<number, { x: number; y: number; x0: number; y0: number; t0: number; button: number; moved: boolean }>();
  let mid: { x: number; y: number } | null = null;
  let span = 0;
  let multi = false;

  const pair = () => {
    const [a, b] = [...pts.values()];
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, span: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const local = (e: PointerEvent): [number, number] => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const emitDrive = (e: PointerEvent) => {
    const [sx, sy] = local(e);
    const p = pick(sx, sy);
    if (p) for (const f of drive) f(p[0], p[1]);
  };

  const down = (e: PointerEvent) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), button: e.button, moved: false });
    el.setPointerCapture?.(e.pointerId);
    if (pts.size >= 2) {
      multi = true;
      ({ mid, span } = pair());
    }
  };
  const move = (e: PointerEvent) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > TAP_MOVE) p.moved = true;
    if (pts.size === 1 && !multi) {
      if (e.pointerType === 'mouse' && p.button === 2) {
        for (const f of orbit) f(dx, dy);
      } else if (p.moved) emitDrive(e);
    } else if (pts.size === 2 && mid) {
      const m = pair();
      for (const f of orbit) f(m.mid.x - mid.x, m.mid.y - mid.y);
      if (m.span > 10 && span > 10) for (const f of pinch) f(span / m.span);
      mid = m.mid;
      span = m.span;
    }
  };
  const up = (e: PointerEvent) => {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (p && !multi && !p.moved && p.button === 0 && performance.now() - p.t0 < TAP_MS) {
      const [sx, sy] = local(e);
      for (const f of tap) f(sx, sy);
    }
    if (pts.size === 2) ({ mid, span } = pair());
    else mid = null;
    if (pts.size === 0) multi = false;
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    for (const f of pinch) f(Math.exp(e.deltaY * 0.001));
  };
  const noMenu = (e: Event) => e.preventDefault();

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', wheel, { passive: false });
  el.addEventListener('contextmenu', noMenu);
  return {
    onDrive: (cb) => drive.push(cb),
    onOrbit: (cb) => orbit.push(cb),
    onPinch: (cb) => pinch.push(cb),
    onTap: (cb) => tap.push(cb),
    dispose() {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('contextmenu', noMenu);
    },
  };
}
