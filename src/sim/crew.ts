import RAPIER from '@dimforge/rapier3d-compat';
import { ELEMENTS } from '../build/catalog';
import { parseNode } from '../build/slots';
import type { Structure } from '../build/structure';
import type { Vec3 } from '../types';
import type { Physics } from './physics';
import { RAGDOLL_GROUP, Ragdoll } from './ragdoll';

export type WorkerState = 'idle' | 'walk' | 'carry' | 'ride' | 'ragdoll' | 'getup' | 'celebrate' | 'dangle';

export interface Worker {
  id: number;
  name: string;
  state: WorkerState;
  /** feet position */
  pos: Vec3;
  yaw: number;
  vel: Vec3;
  target: Vec3 | null;
  /** animation phase (rad) and a general-purpose timer (s) */
  phase: number;
  timer: number;
  ragdoll?: Ragdoll;
  /** pelvis position when the worker began to get up, for the 0.8 s recovery */
  getupFrom?: Vec3;
  rideCooldown: number;
  /** the level a rider boarded the hook from: they step off onto a different one */
  boardedAt?: number;
}

/** the hook block, whether it carries a load (and the top of that load, which a rider stands on), and how fast it moves */
export interface HookInfo { bob: Vec3; loaded: boolean; speed: number; top?: number }

const NAMES = ['Mara', 'Kofi', 'Ines', 'Tomas', 'Priya', 'Wen', 'Joss', 'Ade'];
const HALF = 0.6;
const RADIUS = 0.25;
/** the character controller keeps this gap to the floor; a capsule started inside it sinks through the ground */
const SKIN = 0.02;
const CENTRE = HALF + RADIUS + SKIN;
const WALK = 1.3;
const CLIMB = 0.8;
export const KNOCK_FORCE = 3000;
/** only a body moving faster than this (m/s) can strike a worker */
const DEBRIS_SPEED = 1;
export const KNOCK_ACCEL = 3;
const GETUP = 0.8;
const DANGLE_RESCUE = 5;
const LANYARD = 1.8;
/** a failed support moving faster than this throws the worker off it (m/s) */
const SUPPORT_MOVING = 0.3;
/** workers: membership bit 2; they ignore ragdoll parts and each other */
const WORKER_GROUP = (0x0004 << 16) | (0xffff & ~0x0006);
/** what the character controller and support rays should see: everything except crew and ragdolls */
const WORLD_ONLY = (0xffff << 16) | (0xffff & ~0x0006);

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Standing { body: RAPIER.RigidBody; collider: RAPIER.Collider; vy: number; airborne: number }

/** The site crew: they walk the floors, ride the hook, tumble as ragdolls when things go wrong, and get back up. */
export class Crew {
  readonly workers: Worker[] = [];
  incidents = 0;
  /** ground acceleration magnitude this step (m/s²), set by the earthquake */
  groundAccel = 0;
  /** where the crane hook is, if workers may ride it */
  hook: (() => HookInfo) | null = null;
  /** incident and near-miss reports for the HUD */
  onEvent: ((w: Worker, text: string, incident: boolean) => void) | null = null;
  private ph: Physics;
  private s: Structure;
  private rng: () => number;
  private cc: RAPIER.KinematicCharacterController;
  private standing = new Map<number, Standing>();

  constructor(ph: Physics, s: Structure, count: number, seed = 1) {
    this.ph = ph;
    this.s = s;
    this.rng = mulberry32(seed);
    this.cc = ph.world.createCharacterController(SKIN);
    this.cc.setUp({ x: 0, y: 1, z: 0 });
    this.cc.enableSnapToGround(0.3);
    this.cc.enableAutostep(0.3, 0.2, false);
    // walking into a dry-stone wall must not shove it over
    this.cc.setApplyImpulsesToDynamicBodies(false);
    const g = s.grid;
    for (let i = 0; i < count; i++) {
      const pos: Vec3 = [g.origin[0] - 3 + (i % 4) * 0.9, g.origin[1], g.origin[2] - 3 - Math.floor(i / 4) * 0.9];
      const w: Worker = { id: i, name: NAMES[i % NAMES.length], state: 'idle', pos, yaw: 0, vel: [0, 0, 0], target: null, phase: this.rng() * 6, timer: 1 + this.rng() * 3, rideCooldown: 0 };
      this.workers.push(w);
      this.stand(w);
    }
  }

  // ---- standing bodies --------------------------------------------------

  private stand(w: Worker): void {
    this.unstand(w);
    const body = this.ph.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(w.pos[0], w.pos[1] + CENTRE, w.pos[2]));
    const collider = this.ph.world.createCollider(
      RAPIER.ColliderDesc.capsule(HALF, RADIUS)
        .setCollisionGroups(WORKER_GROUP)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(KNOCK_FORCE),
      body,
    );
    this.standing.set(w.id, { body, collider, vy: 0, airborne: 0 });
  }

  private unstand(w: Worker): void {
    const st = this.standing.get(w.id);
    if (!st) return;
    this.ph.world.removeRigidBody(st.body);
    this.standing.delete(w.id);
  }

  /** Puts a worker on whatever surface is under a point (tests, scripted moments). */
  placeOn(i: number, p: Vec3): void {
    const w = this.workers[i];
    if (w.ragdoll) {
      w.ragdoll.dispose();
      w.ragdoll = undefined;
    }
    const hit = this.ph.castDown([p[0], p[1] + 2, p[2]], 50, WORLD_ONLY);
    w.pos = [p[0], hit ? p[1] + 2 - hit.dist : p[1], p[2]];
    w.state = 'idle';
    w.target = null;
    w.timer = 1;
    this.stand(w);
  }

  // ---- behaviour ----------------------------------------------------------

  update(dt: number): void {
    // struck: a hard contact from something actually moving (resting against a block, or a block settling, is not a blow)
    const hit = new Set<number>();
    for (const c of this.ph.contactForces) {
      if (c.f <= KNOCK_FORCE) continue;
      for (const [mine, other] of [[c.c1, c.c2], [c.c2, c.c1]]) {
        const body = this.ph.world.getCollider(other)?.parent();
        if (!body || !body.isDynamic()) continue;
        // the event comes after the step resolved the blow: judge it by the speed the body lost, as well as what it keeps
        const v = body.linvel();
        const lost = (c.f * dt) / Math.max(body.mass(), 1);
        if (Math.hypot(v.x, v.y, v.z) > DEBRIS_SPEED || lost > DEBRIS_SPEED) hit.add(mine);
      }
    }
    for (const w of this.workers) {
      w.rideCooldown = Math.max(0, w.rideCooldown - dt);
      const st = this.standing.get(w.id);
      if (st) {
        if (this.groundAccel > KNOCK_ACCEL) {
          this.knockOne(w, 'lost their footing in the shaking');
          continue;
        }
        if (hit.has(st.collider.handle)) {
          this.knockOne(w, 'was hit by falling debris');
          continue;
        }
        if (w.state !== 'ride' && this.supportFailed(w, st)) {
          this.knockOne(w, 'fell when the floor gave way');
          continue;
        }
      }
      switch (w.state) {
        case 'idle':
        case 'celebrate':
          w.timer -= dt;
          this.move(w, st!, [0, 0], dt);
          this.tryBoard(w);
          if (w.state === 'idle' && w.timer <= 0) this.chooseTarget(w);
          break;
        case 'walk':
        case 'carry':
          this.walk(w, st!, dt);
          this.tryBoard(w);
          break;
        case 'ride':
          this.ride(w, st!, dt);
          break;
        case 'ragdoll':
          w.ragdoll!.tick(dt);
          w.pos = w.ragdoll!.pelvis();
          if (w.ragdoll!.atRest()) this.getUp(w);
          break;
        case 'dangle':
          w.ragdoll!.tick(dt);
          w.timer -= dt;
          if (w.timer <= 0) this.rescue(w);
          break;
        case 'getup':
          w.timer -= dt;
          if (w.timer <= 0) {
            w.state = 'idle';
            w.timer = 1 + this.rng() * 2;
          }
          break;
      }
      w.phase += dt * (w.state === 'walk' || w.state === 'carry' ? 7 : 2);
    }
  }

  /** The floor or beam under a standing worker is giving way: it has failed and is moving. Settled debris is somewhere to stand. */
  private supportFailed(w: Worker, st: Standing): boolean {
    const hit = this.ph.castDown([w.pos[0], w.pos[1] + 0.3, w.pos[2]], 0.8, WORLD_ONLY, st.body);
    if (!hit || hit.element === null) return false;
    const p = this.s.byId(hit.element);
    if (p && p.state === 'intact') return false;
    const v = this.ph.body(hit.element)?.linvel();
    return !!v && Math.hypot(v.x, v.y, v.z) > SUPPORT_MOVING;
  }

  private level(y: number): number {
    return Math.max(0, Math.round((y - this.s.grid.origin[1]) / this.s.grid.storey));
  }

  /** Somewhere to stand on the same level: the yard on the ground, or a random floor bay upstairs. */
  private chooseTarget(w: Worker): void {
    const g = this.s.grid;
    const k = this.level(w.pos[1]);
    if (k === 0) {
      const W = g.nx * g.bay;
      const D = g.nz * g.bay;
      const t: Vec3 = [g.origin[0] - 3 + this.rng() * (W + 6), g.origin[1], g.origin[2] - 3 + this.rng() * (D + 6)];
      w.target = t;
    } else {
      const floors = this.s.intact().filter((p) => ELEMENTS[p.kind].role === 'slab' && parseNode(p.slot.a)[1] === k);
      if (!floors.length) {
        w.timer = 2;
        return;
      }
      const f = floors[Math.floor(this.rng() * floors.length)];
      const r = g.bay * 0.35;
      w.target = [f.slot.pos[0] + (this.rng() * 2 - 1) * r, w.pos[1], f.slot.pos[2] + (this.rng() * 2 - 1) * r];
    }
    w.state = 'walk';
    // give up on a target something stands in the way of
    w.timer = Math.hypot(w.target[0] - w.pos[0], w.target[2] - w.pos[2]) / WALK + 3;
  }

  private walk(w: Worker, st: Standing, dt: number): void {
    const t = w.target;
    w.timer -= dt;
    if (!t || (w.timer <= 0 && !this.celebrating.has(w.id))) {
      w.state = 'idle';
      w.target = null;
      w.timer = 1 + this.rng() * 2;
      return;
    }
    const dx = t[0] - w.pos[0];
    const dz = t[2] - w.pos[2];
    const d = Math.hypot(dx, dz);
    const dy = t[1] - w.pos[1];
    if (d < 0.25 && Math.abs(dy) > 0.6) {
      // climbing the access ladder to another level
      const step = Math.sign(dy) * Math.min(Math.abs(dy), CLIMB * dt);
      w.pos = [w.pos[0], w.pos[1] + step, w.pos[2]];
      st.body.setNextKinematicTranslation({ x: w.pos[0], y: w.pos[1] + CENTRE, z: w.pos[2] });
      st.vy = 0;
      return;
    }
    if (d < 0.25) {
      w.state = w.state === 'carry' ? 'idle' : this.celebrating.has(w.id) ? 'celebrate' : 'idle';
      w.timer = w.state === 'celebrate' ? 1e9 : 2 + this.rng() * 4;
      w.target = null;
      return;
    }
    const v = Math.min(WALK, d / dt);
    w.yaw = Math.atan2(dx, dz);
    this.move(w, st, [(dx / d) * v * dt, (dz / d) * v * dt], dt);
  }

  /** Moves a standing worker with the character controller, under gravity; a long fall turns them into a ragdoll. */
  private move(w: Worker, st: Standing, d: [number, number], dt: number): void {
    st.vy -= 9.81 * dt;
    this.cc.computeColliderMovement(st.collider, { x: d[0], y: st.vy * dt, z: d[1] }, undefined, WORLD_ONLY);
    const m = this.cc.computedMovement();
    if (this.cc.computedGrounded()) {
      st.vy = 0;
      st.airborne = 0;
    } else {
      st.airborne += dt;
      // fall speed is what they actually fell: wedged on something the controller will not call ground (the foot of a
      // brace), they are held up, and gravity must not pile up into a "fall" that never happens
      st.vy = Math.min(0, Math.max(st.vy, m.y / dt));
    }
    w.vel = [m.x / dt, m.y / dt, m.z / dt];
    w.pos = [w.pos[0] + m.x, w.pos[1] + m.y, w.pos[2] + m.z];
    st.body.setNextKinematicTranslation({ x: w.pos[0], y: w.pos[1] + CENTRE, z: w.pos[2] });
    if (st.airborne > 0.35 && st.vy < -3) this.knockOne(w, 'stepped off an open edge');
  }

  // ---- the hook ---------------------------------------------------------

  /** An empty hook lowered beside a worker: they clip on and ride it. */
  private tryBoard(w: Worker): void {
    if (!this.hook || w.rideCooldown > 0) return;
    const h = this.hook();
    if (h.loaded || h.speed > 0.5) return;
    const dh = Math.hypot(h.bob[0] - w.pos[0], h.bob[2] - w.pos[2]);
    const dy = h.bob[1] - w.pos[1];
    if (dh < 1.2 && dy > 0.3 && dy < 2.2) {
      w.state = 'ride';
      w.boardedAt = this.level(w.pos[1]);
      w.timer = 1.5;
      w.target = null;
      this.onEvent?.(w, 'clipped on to the hook', false);
    }
  }

  private ride(w: Worker, st: Standing, dt: number): void {
    const h = this.hook?.();
    if (!h) {
      w.state = 'idle';
      return;
    }
    // holding the hook with feet dangling, or standing on the load (the lunch-on-a-girder pose)
    w.pos = h.top !== undefined ? [h.bob[0] + 0.3, h.top, h.bob[2]] : [h.bob[0] + 0.3, h.bob[1] - 1.2, h.bob[2]];
    w.vel = [0, 0, 0];
    st.body.setNextKinematicTranslation({ x: w.pos[0], y: w.pos[1] + CENTRE, z: w.pos[2] });
    w.timer -= dt;
    if (w.timer > 0 || h.speed > 0.4) return;
    const below = this.ph.castDown([w.pos[0], w.pos[1] + 0.2, w.pos[2]], 0.9, WORLD_ONLY, st.body);
    if (below && below.element !== null && this.level(w.pos[1] + 0.2 - below.dist) !== w.boardedAt) {
      w.pos = [w.pos[0], w.pos[1] + 0.2 - below.dist, w.pos[2]];
      st.vy = 0;
      w.state = 'idle';
      w.timer = 2;
      w.rideCooldown = 6;
      this.onEvent?.(w, 'stepped off onto the floor', false);
    }
  }

  // ---- when it goes wrong -------------------------------------------------

  /** Knocks workers over (all, or the given ids). */
  knock(ids?: number[]): void {
    for (const w of this.workers) if (!ids || ids.includes(w.id)) this.knockOne(w, 'was knocked over');
  }

  private knockOne(w: Worker, why: string): void {
    if (w.state === 'ragdoll' || w.state === 'dangle') return;
    this.unstand(w);
    w.ragdoll = new Ragdoll(this.ph, w.pos, w.vel, w.yaw);
    if (this.groundAccel > KNOCK_ACCEL) w.ragdoll.shove([(this.rng() - 0.5) * 2, 0.5, (this.rng() - 0.5) * 2]);
    const anchor = this.lanyardAnchor(w);
    if (anchor) {
      w.ragdoll.attachLanyard(anchor, LANYARD);
      w.state = 'dangle';
      w.timer = DANGLE_RESCUE;
      this.onEvent?.(w, `${why}; the lanyard held`, false);
    } else {
      w.state = 'ragdoll';
      this.onEvent?.(w, why, true);
    }
    this.celebrating.delete(w.id);
  }

  /** With edge protection on their floor, workers are clipped to it: the nearest top rail is their anchor. */
  private lanyardAnchor(w: Worker): Vec3 | null {
    const k = this.level(w.pos[1]);
    if (k === 0) return null;
    let best: Vec3 | null = null;
    let bd = Infinity;
    for (const p of this.s.intact()) {
      if (ELEMENTS[p.kind].role !== 'protection' || parseNode(p.slot.a)[1] !== k) continue;
      const a: Vec3 = [p.slot.pos[0], p.slot.pos[1] + ELEMENTS[p.kind].size[1] / 2 - 0.05, p.slot.pos[2]];
      const d = Math.hypot(a[0] - w.pos[0], a[2] - w.pos[2]);
      if (d < bd) {
        bd = d;
        best = a;
      }
    }
    return best;
  }

  private getUp(w: Worker): void {
    const pelvis = w.ragdoll!.pelvis();
    w.ragdoll!.dispose();
    w.ragdoll = undefined;
    const hit = this.ph.castDown([pelvis[0], pelvis[1] + 0.5, pelvis[2]], 30, WORLD_ONLY);
    w.pos = [pelvis[0], hit ? pelvis[1] + 0.5 - hit.dist : 0, pelvis[2]];
    w.getupFrom = pelvis;
    w.vel = [0, 0, 0];
    w.state = 'getup';
    w.timer = GETUP;
    this.incidents++;
    this.stand(w);
  }

  private rescue(w: Worker): void {
    const anchor = w.ragdoll!.anchored!;
    w.ragdoll!.dispose();
    w.ragdoll = undefined;
    const hit = this.ph.castDown([anchor[0], anchor[1] + 0.5, anchor[2]], 3, WORLD_ONLY);
    w.pos = [anchor[0], hit ? anchor[1] + 0.5 - hit.dist : anchor[1] - 1, anchor[2]];
    w.state = 'idle';
    w.timer = 2;
    this.stand(w);
    this.onEvent?.(w, 'was hauled back up', false);
  }

  // ---- topping out --------------------------------------------------------

  private celebrating = new Set<number>();

  /** Everyone standing heads for a spot (the roof, for the topping-out) and celebrates there. */
  celebrateAt(p: Vec3): void {
    this.workers.forEach((w, i) => {
      if (!this.standing.has(w.id) || w.state === 'ride') return;
      const a = (i / this.workers.length) * Math.PI * 2;
      w.target = [p[0] + Math.cos(a) * 1.2, p[1], p[2] + Math.sin(a) * 1.2];
      w.state = 'walk';
      this.celebrating.add(w.id);
    });
  }

  dispose(): void {
    for (const w of this.workers) {
      w.ragdoll?.dispose();
      this.unstand(w);
    }
    this.ph.world.removeCharacterController(this.cc);
  }
}

export { RAGDOLL_GROUP };
