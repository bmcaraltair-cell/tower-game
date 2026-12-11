import type { Vec3 } from '../types';
import { stepPendulum, type Pend } from './pendulum';

export interface CraneSpec { base: Vec3; jib: number; minRadius: number; mastHeight: number }
export interface CraneState { slew: number; radius: number; hook: number; pend: Pend; payload?: { kind: string } }

export const SLEW_MAX = (30 * Math.PI) / 180;
export const SLEW_ACC = (40 * Math.PI) / 180;
export const TROLLEY_MAX = 4;
export const TROLLEY_ACC = 3;
export const HOIST_SPEED = 3;
export const DAMPING_FREE = 0.02;
export const DAMPING_STEADY = 0.25;
export const MIN_ROPE = 2;
const TOP_CLEARANCE = 8;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Moves x toward target with a trapezoidal velocity profile; returns the new [x, v]. */
function approach(x: number, v: number, err: number, vmax: number, acc: number, dt: number): [number, number] {
  const vDes = Math.sign(err) * Math.min(vmax, Math.sqrt(2 * acc * Math.abs(err)));
  if (Math.abs(err) <= Math.abs(vDes) * dt + 1e-9 && Math.abs(v) <= acc * dt * 2 + Math.abs(vDes)) return [x + err, 0];
  const nv = v + Math.max(-acc * dt, Math.min(acc * dt, vDes - v));
  return [x + nv * dt, nv];
}

/** A luffless tower crane: slew, trolley and hoist, with the hook swinging as a pendulum under the trolley. */
export class Crane {
  state: CraneState;
  private spec: CraneSpec;
  private tSlew = 0;
  private tRadius: number;
  private slewV = 0;
  private trolleyV = 0;
  private hoistDir: -1 | 0 | 1 = 0;
  private ropeGoal: number | null = null;
  private topVel: [number, number] = [0, 0];
  private ropeV = 0;
  steady = true;

  constructor(spec: CraneSpec) {
    this.spec = { ...spec, base: [...spec.base] as Vec3 };
    const r = Math.min(spec.jib, Math.max(spec.minRadius, 10));
    this.tRadius = r;
    this.state = { slew: 0, radius: r, hook: 5, pend: { ax: 0, az: 0, vx: 0, vz: 0 } };
  }

  get mastHeight() { return this.spec.mastHeight; }
  get jib() { return this.spec.jib; }
  get base(): Vec3 { return this.spec.base; }

  /** Sets the plan position the trolley should travel to (clamped to the jib's reach). */
  target(x: number, z: number): void {
    const dx = x - this.spec.base[0];
    const dz = z - this.spec.base[2];
    this.tRadius = Math.min(this.spec.jib, Math.max(this.spec.minRadius, Math.hypot(dx, dz)));
    if (Math.hypot(dx, dz) > 1e-6) this.tSlew = Math.atan2(-dz, dx);
  }

  /** +1 raises the hook (rope in), -1 lowers it (rope out), 0 holds. */
  hoist(dir: -1 | 0 | 1): void {
    this.hoistDir = dir;
    if (dir !== 0) this.ropeGoal = null;
  }

  /** Pays rope out (or in) at hoist speed until the hook hangs `len` m below the trolley; null cancels. */
  ropeTo(len: number | null): void {
    this.ropeGoal = len === null ? null : Math.min(this.maxRope(), Math.max(MIN_ROPE, len));
  }
  get ropeTarget(): number | null { return this.ropeGoal; }

  maxRope(): number { return this.spec.base[1] + this.spec.mastHeight - 0.5; }

  update(dt: number, wind: [number, number]): void {
    const s = this.state;
    const before = this.topXZ();
    [s.slew, this.slewV] = approach(s.slew, this.slewV, wrap(this.tSlew - s.slew), SLEW_MAX, SLEW_ACC, dt);
    [s.radius, this.trolleyV] = approach(s.radius, this.trolleyV, this.tRadius - s.radius, TROLLEY_MAX, TROLLEY_ACC, dt);
    let ropeV = -this.hoistDir * HOIST_SPEED;
    if (this.ropeGoal !== null && this.hoistDir === 0) {
      const err = this.ropeGoal - s.hook;
      ropeV = Math.abs(err) <= HOIST_SPEED * dt ? err / dt : Math.sign(err) * HOIST_SPEED;
    }
    this.ropeV = ropeV;
    s.hook = Math.min(this.maxRope(), Math.max(MIN_ROPE, s.hook + ropeV * dt));
    const after = this.topXZ();
    const vel: [number, number] = [(after[0] - before[0]) / dt, (after[1] - before[1]) / dt];
    const acc: [number, number] = [(vel[0] - this.topVel[0]) / dt, (vel[1] - this.topVel[1]) / dt];
    this.topVel = vel;
    this.steady = Math.abs(ropeV) < 1e-9 && this.slewV === 0 && this.trolleyV === 0;
    s.pend = stepPendulum(s.pend, s.hook, acc, wind, this.steady ? DAMPING_STEADY : DAMPING_FREE, dt);
  }

  private topXZ(): [number, number] {
    const { base } = this.spec;
    return [base[0] + this.state.radius * Math.cos(this.state.slew), base[2] - this.state.radius * Math.sin(this.state.slew)];
  }

  /** The trolley sheave: the top of the rope. */
  hookPos(): Vec3 {
    const [x, z] = this.topXZ();
    return [x, this.spec.base[1] + this.spec.mastHeight, z];
  }

  /** The swinging hook block (and any payload slung from it). */
  bobPos(): Vec3 {
    const top = this.hookPos();
    const { ax, az } = this.state.pend;
    const L = this.state.hook;
    const sx = Math.sin(ax);
    const sz = Math.sin(az);
    return [top[0] + L * sx, top[1] - L * Math.sqrt(Math.max(0, 1 - sx * sx - sz * sz)), top[2] + L * sz];
  }

  bobSpeed(): number {
    const { ax, az, vx, vz } = this.state.pend;
    const L = this.state.hook;
    const hoistV = this.ropeV;
    return Math.hypot(this.topVel[0] + L * Math.cos(ax) * vx, this.topVel[1] + L * Math.cos(az) * vz, hoistV);
  }

  /** Climbs the mast so the jib clears the given height by 8 m. Never lowers it. */
  climbTo(height: number): void {
    this.spec.mastHeight = Math.max(this.spec.mastHeight, height - this.spec.base[1] + TOP_CLEARANCE);
  }
}
