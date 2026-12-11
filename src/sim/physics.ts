import RAPIER from '@dimforge/rapier3d-compat';
import type { ElementDef } from '../build/catalog';
import { MATERIALS, SECTIONS } from '../build/catalog';
import type { Vec3 } from '../types';
import { qYawTilt, type Quat } from './quat';

export const DT = 1 / 60;
export const SOLVER_ITERATIONS = 8;
export const MAX_DYNAMIC = 400;
/** kN/m³ (engineering) → kg/m³ (physics) */
export const KN_TO_KG = 1000 / 9.81;
const FALLEN_Y = -20;
const SETTLE_CHECK = 30;

export type BodyType = 'kinematic' | 'dynamic' | 'fixed';
export interface ElementPose { p: Vec3; yaw: number; tilt: number; length: number; arc?: { r: number; dTheta: number } }
interface Entry { body: RAPIER.RigidBody; debris: boolean; settled: boolean; since: number }

let loaded: Promise<void> | undefined;

/** Thin wrapper round a Rapier world: one rigid body per placed element, keyed by element id. */
export class Physics {
  readonly world: RAPIER.World;
  readonly R = RAPIER;
  private bodies = new Map<number, Entry>();
  private byHandle = new Map<number, number>();
  private events = new RAPIER.EventQueue(true);
  /** contact forces above a collider's threshold during the last step (N) */
  contactForces: { c1: number; c2: number; f: number }[] = [];
  private steps = 0;

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = DT;
    this.world.numSolverIterations = SOLVER_ITERATIONS;
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(200, 1, 200).setFriction(0.8), ground);
  }

  static async create(): Promise<Physics> {
    loaded ??= RAPIER.init();
    await loaded;
    return new Physics();
  }

  step(): void {
    this.world.step(this.events);
    this.contactForces = [];
    this.events.drainContactForceEvents((e) => this.contactForces.push({ c1: e.collider1(), c2: e.collider2(), f: e.totalForceMagnitude() }));
    this.steps++;
    if (this.steps % SETTLE_CHECK === 0) this.tidy();
  }

  /** Debris that fell out of the world is removed; debris at rest is frozen in place so it stops costing solver time. */
  private tidy(): void {
    for (const [id, e] of this.bodies) {
      if (!e.debris || e.settled) continue;
      const t = e.body.translation();
      if (t.y < FALLEN_Y) {
        this.remove(id);
        continue;
      }
      const v = e.body.linvel();
      const w = e.body.angvel();
      if (e.body.isSleeping() || (Math.hypot(v.x, v.y, v.z) < 0.05 && Math.hypot(w.x, w.y, w.z) < 0.05 && this.steps - e.since > 60)) this.freeze(e);
    }
  }

  private freeze(e: Entry): void {
    e.settled = true;
    e.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
  }

  addElement(id: number, def: ElementDef, pose: ElementPose, type: BodyType): void {
    this.remove(id);
    const q = qYawTilt(pose.yaw, pose.tilt);
    const desc =
      type === 'dynamic' ? RAPIER.RigidBodyDesc.dynamic() : type === 'fixed' ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.kinematicPositionBased();
    desc.setTranslation(pose.p[0], pose.p[1], pose.p[2]).setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] });
    const body = this.world.createRigidBody(desc);
    const mat = MATERIALS[def.material];
    const [, depth, width] = def.size;
    const L = pose.length;
    let col: RAPIER.ColliderDesc | null = null;
    if (pose.arc && def.role === 'voussoir') col = RAPIER.ColliderDesc.convexHull(wedge(pose.arc.r, pose.arc.dTheta, depth, width));
    if (def.kind === 'centering') col = RAPIER.ColliderDesc.convexHull(halfDisc(L / 2 - CENTERING_GAP, L / 4, width));
    col ??= RAPIER.ColliderDesc.cuboid(L / 2, depth / 2, width / 2);
    // frame members are I/H or hollow sections: mass from the section area, not the bounding box
    const sec = def.section ? SECTIONS[def.section] : undefined;
    const fill = sec && def.role !== 'slab' ? Math.min(1, sec.A / (depth * width)) : 1;
    col.setDensity(mat.density * KN_TO_KG * fill).setFriction(mat.friction).setRestitution(0.05);
    this.world.createCollider(col, body);
    const debris = type === 'dynamic' && !isMasonry(def);
    this.bodies.set(id, { body, debris, settled: false, since: this.steps });
    this.byHandle.set(body.handle, id);
    if (debris) this.enforceCap(id);
  }

  setKinematicPose(id: number, p: Vec3, q: Quat): void {
    const e = this.bodies.get(id);
    if (!e || !e.body.isKinematic()) return;
    e.body.setNextKinematicTranslation({ x: p[0], y: p[1], z: p[2] });
    e.body.setNextKinematicRotation({ x: q[0], y: q[1], z: q[2], w: q[3] });
  }

  /**
   * A failed or ungrounded element joins the debris: it now falls under gravity. `shorten` trims its collider
   * (a failed beam no longer bears on the column heads it framed into, so it drops instead of wedging).
   */
  makeDynamic(id: number, impulse?: Vec3, at?: Vec3, shorten = 0): void {
    const e = this.bodies.get(id);
    if (!e) return;
    if (shorten > 0 && e.body.numColliders() > 0) {
      const c = e.body.collider(0);
      const he = c.halfExtents?.();
      if (he && he.x > shorten) {
        const desc = RAPIER.ColliderDesc.cuboid(he.x - shorten / 2, he.y, he.z).setDensity(c.density()).setFriction(c.friction()).setRestitution(0.05);
        this.world.removeCollider(c, false);
        this.world.createCollider(desc, e.body);
      }
    }
    if (!e.body.isDynamic()) {
      e.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
      e.debris = true;
      e.settled = false;
      e.since = this.steps;
      this.enforceCap(id);
    }
    if (!this.bodies.has(id)) return;
    if (impulse) {
      if (at) e.body.applyImpulseAtPoint({ x: impulse[0], y: impulse[1], z: impulse[2] }, { x: at[0], y: at[1], z: at[2] }, true);
      else e.body.applyImpulse({ x: impulse[0], y: impulse[1], z: impulse[2] }, true);
    }
  }

  /** Keeps at most MAX_DYNAMIC live dynamic bodies: freezes the oldest sleeping debris first, then clears the oldest debris. */
  private enforceCap(keep: number): void {
    if (this.dynamicCount() <= MAX_DYNAMIC) return;
    const debris = [...this.bodies.entries()].filter(([id, e]) => e.debris && !e.settled && id !== keep).sort((a, b) => a[1].since - b[1].since || a[0] - b[0]);
    for (const [, e] of debris) {
      if (this.dynamicCount() <= MAX_DYNAMIC) return;
      if (e.body.isSleeping()) this.freeze(e);
    }
    for (const [id] of debris) {
      if (this.dynamicCount() <= MAX_DYNAMIC) return;
      if (this.bodies.get(id)?.body.isDynamic()) this.remove(id);
    }
  }

  remove(id: number): void {
    const e = this.bodies.get(id);
    if (!e) return;
    this.byHandle.delete(e.body.handle);
    this.world.removeRigidBody(e.body);
    this.bodies.delete(id);
  }

  has(id: number): boolean { return this.bodies.has(id); }

  /** Element id owning a collider (null for the ground, crew and anything else). */
  elementOfCollider(handle: number): number | null {
    const parent = this.world.getCollider(handle)?.parent();
    return parent ? (this.byHandle.get(parent.handle) ?? null) : null;
  }

  /** First thing straight below a point: its distance and owning element (null = ground or not an element). */
  castDown(p: Vec3, maxDist: number, groups = 0xffffffff, exclude?: RAPIER.RigidBody): { dist: number; element: number | null } | null {
    const hit = this.world.castRay(new RAPIER.Ray({ x: p[0], y: p[1], z: p[2] }, { x: 0, y: -1, z: 0 }), maxDist, true, undefined, groups, undefined, exclude);
    if (!hit) return null;
    const parent = hit.collider.parent();
    return { dist: hit.timeOfImpact, element: parent ? (this.byHandle.get(parent.handle) ?? null) : null };
  }
  body(id: number): RAPIER.RigidBody | undefined { return this.bodies.get(id)?.body; }
  ids(): number[] { return [...this.bodies.keys()]; }
  isDynamic(id: number): boolean { return this.bodies.get(id)?.body.isDynamic() ?? false; }

  pose(id: number): { p: Vec3; q: Quat } | undefined {
    const e = this.bodies.get(id);
    if (!e) return undefined;
    const t = e.body.translation();
    const r = e.body.rotation();
    return { p: [t.x, t.y, t.z], q: [r.x, r.y, r.z, r.w] };
  }

  dynamicCount(): number {
    let n = 0;
    for (const e of this.bodies.values()) if (e.body.isDynamic()) n++;
    return n;
  }

  /** Rounded poses of every element body, as a short hex digest (replay determinism checks). */
  hash(): string {
    let h = 0x811c9dc5;
    const ids = [...this.bodies.keys()].sort((a, b) => a - b);
    for (const id of ids) {
      const { p, q } = this.pose(id)!;
      const s = `${id}:${p.map((v) => v.toFixed(3)).join(',')}:${q.map((v) => v.toFixed(3)).join(',')};`;
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    }
    return `${ids.length}-${(h >>> 0).toString(16).padStart(8, '0')}`;
  }
}

export const isMasonry = (def: ElementDef) => def.role === 'block' || def.role === 'lintel' || def.role === 'voussoir';

/** the centering stands this far inside the intrados, so a ring laid on it settles a centimetre when struck */
export const CENTERING_GAP = 0.31;

/** Centering hull: a half-disc of the given radius whose diameter is the base, `lift` below the local origin. */
function halfDisc(r: number, lift: number, width: number): Float32Array {
  const pts: number[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = (Math.PI * i) / 16;
    for (const z of [-width / 2, width / 2]) pts.push(r * Math.cos(a), r * Math.sin(a) - lift, z);
  }
  return new Float32Array(pts);
}

/** Voussoir hull in its local frame: +X radial (outward), +Y tangential, +Z across the arch ring. */
function wedge(R: number, dTheta: number, depth: number, width: number): Float32Array {
  const pts: number[] = [];
  for (const rho of [R - depth / 2, R + depth / 2])
    for (const phi of [-dTheta / 2, dTheta / 2])
      for (const z of [-width / 2, width / 2]) pts.push(rho * Math.cos(phi) - R, rho * Math.sin(phi), z);
  return new Float32Array(pts);
}
