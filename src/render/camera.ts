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
