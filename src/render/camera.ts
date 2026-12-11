import * as THREE from 'three';
import type { Vec3 } from '../types';

interface Pose { target: Vec3; dist: number; az: number; el: number }

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const SITE_CAM: Pose = { target: [3, 6, 3], dist: 48, az: -0.62, el: 0.32 };

/** Orbit camera round a target point, eased toward its goal so gestures feel smooth. */
export class OrbitCam {
  readonly cam: THREE.PerspectiveCamera;
  private goal: Pose = { target: [3, 3, 3], dist: 30, az: -0.75, el: 0.42 };
  private cur: Pose = { ...this.goal, target: [...this.goal.target] as Vec3 };
  private saved: Pose | null = null;
  site = false;

  constructor(cam: THREE.PerspectiveCamera) {
    this.cam = cam;
    this.update(1);
  }

  orbit(dx: number, dy: number): void {
    if (this.site) return;
    this.goal.az -= dx * 0.006;
    this.goal.el = clamp(this.goal.el + dy * 0.005, 0.04, 1.45);
  }

  zoom(f: number): void {
    if (this.site || !(f > 0)) return;
    this.goal.dist = clamp(this.goal.dist * f, 4, 220);
  }

  focus(p: Vec3): void {
    if (this.site) return;
    this.goal.target = [...p] as Vec3;
  }

  /** Fixed corner "site camera" (also used by the time-lapse); turning it off restores the previous view. */
  siteCam(on: boolean, preset: Partial<Pose> = {}): void {
    if (on && !this.site) {
      this.saved = { ...this.goal, target: [...this.goal.target] as Vec3 };
      this.goal = { ...SITE_CAM, ...preset, target: [...(preset.target ?? SITE_CAM.target)] as Vec3 };
    } else if (!on && this.site && this.saved) {
      this.goal = this.saved;
      this.saved = null;
    }
    this.site = on;
  }

  get target(): Vec3 { return this.cur.target; }
  get distance(): number { return this.cur.dist; }

  update(dt: number): void {
    const k = 1 - Math.exp(-10 * dt);
    const c = this.cur;
    const g = this.goal;
    for (let i = 0; i < 3; i++) c.target[i] += (g.target[i] - c.target[i]) * k;
    c.dist += (g.dist - c.dist) * k;
    c.az += (g.az - c.az) * k;
    c.el += (g.el - c.el) * k;
    const t = c.target;
    this.cam.position.set(t[0] + c.dist * Math.cos(c.el) * Math.sin(c.az), t[1] + c.dist * Math.sin(c.el), t[2] + c.dist * Math.cos(c.el) * Math.cos(c.az));
    this.cam.lookAt(t[0], t[1], t[2]);
  }
}

export interface GestureOptions {
  /** may a single pointer of this type orbit? (touch single-finger is kept for the crane once the HUD is in) */
  singleOrbits?: (e: PointerEvent) => boolean;
}

/** Two-finger orbit and pinch zoom on touch; drag and wheel with a mouse. Returns an unbind function. */
export function bindOrbitGestures(el: HTMLElement, cam: OrbitCam, opts: GestureOptions = {}): () => void {
  const pts = new Map<number, { x: number; y: number }>();
  const single = opts.singleOrbits ?? ((e: PointerEvent) => e.pointerType === 'mouse');
  let lastMid: { x: number; y: number } | null = null;
  let lastSpan = 0;
  const midAndSpan = () => {
    const [a, b] = [...pts.values()];
    return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, span: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  const down = (e: PointerEvent) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    el.setPointerCapture?.(e.pointerId);
    if (pts.size === 2) {
      const m = midAndSpan();
      lastMid = m.mid;
      lastSpan = m.span;
    }
  };
  const move = (e: PointerEvent) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pts.size === 1 && single(e)) cam.orbit(dx, dy);
    else if (pts.size === 2 && lastMid) {
      const m = midAndSpan();
      cam.orbit(m.mid.x - lastMid.x, m.mid.y - lastMid.y);
      if (m.span > 10 && lastSpan > 10) cam.zoom(lastSpan / m.span);
      lastMid = m.mid;
      lastSpan = m.span;
    }
  };
  const up = (e: PointerEvent) => {
    pts.delete(e.pointerId);
    lastMid = null;
    if (pts.size === 2) {
      const m = midAndSpan();
      lastMid = m.mid;
      lastSpan = m.span;
    }
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    cam.zoom(Math.exp(e.deltaY * 0.001));
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', wheel, { passive: false });
  return () => {
    el.removeEventListener('pointerdown', down);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    el.removeEventListener('wheel', wheel);
  };
}
