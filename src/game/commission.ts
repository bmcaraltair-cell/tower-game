import { ELEMENTS, MATERIALS, SECTIONS } from '../build/catalog';
import { nodePos } from '../build/slots';
import { IMPOSED_KPA, SLAB_DEAD_KPA, type FrameExport, type Structure } from '../build/structure';
import type { FLoad } from '../eng/frame';
import { elfForces, groundAccel, gust, windLevelForces } from '../eng/loads';
import type { Sync } from '../sim/sync';
import type { Vec3 } from '../types';
import type { ChapterDef } from './chapters';
import { settle, type EngState, type EvalOptions, type Failure } from './engineering';

/** The commissioning test lasts this long (s) and the frame is re-solved every SOLVE_DT of it. */
export const TEST_TIME = 12;
export const SOLVE_DT = 0.1;
/** solver displacements are drawn this many times larger, so a sway of millimetres reads on a phone */
export const SWAY_SCALE = 25;
/** force coefficient of a rectangular building (windward pressure plus leeward suction) */
export const WIND_CF = 1.3;
/** a frame under construction is checked at this fraction of the design wind speed */
export const CONSTRUCTION_WIND = 0.6;
/** what the erection crew's guy ropes can hold in all, kN of horizontal reaction */
export const GUY_CAPACITY = 2;
/** a face narrower than this (a lone line of posts) still catches wind on this width, m */
export const MIN_WIND_WIDTH = 1;
/** share of the imposed floor load counted as seismic mass (quasi-permanent) */
export const PSI2 = 0.3;
/** behaviour factor of the earthquake check: ductile steel frames dissipate energy, the rest are taken as low-ductility */
export const BEHAVIOUR_Q: Record<string, number> = { steel: 4, timber: 1.5, concrete: 1.5, stone: 1.5 };

export type Lateral = (fx: FrameExport) => FLoad[];
export interface TestSpec {
  kind: 'wind' | 'seismic';
  /** basic wind speed, m/s */
  vb: number;
  /** peak ground acceleration, g */
  pga: number;
  /** seeds the gusts and the ground motion: the same test replays exactly */
  seed: number;
  /** horizontal direction the wind blows and the ground shakes along */
  dir: Vec3;
  /** behaviour factor of the earthquake check */
  q: number;
}

interface Level { y: number; ids: number[]; width: number }

/** Frame nodes above the ground, by elevation, with the width of frame they span across the wind. */
function levels(fx: FrameExport, dir: Vec3): Level[] {
  const perp: Vec3 = [-dir[2], 0, dir[0]];
  const by = new Map<number, { y: number; ids: number[]; lo: number; hi: number }>();
  for (const n of fx.model.nodes) {
    if (n.support || n.p[1] < 1e-6) continue;
    const key = Math.round(n.p[1] * 1000);
    const across = n.p[0] * perp[0] + n.p[2] * perp[2];
    const l = by.get(key) ?? { y: n.p[1], ids: [], lo: across, hi: across };
    l.ids.push(n.id);
    l.lo = Math.min(l.lo, across);
    l.hi = Math.max(l.hi, across);
    by.set(key, l);
  }
  return [...by.values()].sort((a, b) => a.y - b.y).map((l) => ({ y: l.y, ids: l.ids, width: Math.max(l.hi - l.lo, MIN_WIND_WIDTH) }));
}

/** Level forces shared equally between the nodes of each level, along `dir`. */
function spread(lv: Level[], forces: number[], dir: Vec3): FLoad[] {
  const out: FLoad[] = [];
  lv.forEach((l, k) => {
    const f = forces[k] / l.ids.length;
    if (f) for (const node of l.ids) out.push({ node, F: [f * dir[0], 0, f * dir[2]] });
  });
  return out;
}

/** Static wind at speed v (m/s) on the frame as it stands: q · cf · the width it spans · the storey height it gathers. */
export function windLoads(v: number, dir: Vec3 = [1, 0, 0], cf = WIND_CF): Lateral {
  return (fx) => {
    const lv = levels(fx, dir);
    if (!lv.length) return [];
    const perMetre = windLevelForces(v, cf, 1, lv.map((l) => l.y));
    return spread(lv, perMetre.map((f, k) => f * lv[k].width), dir);
  };
}

/** Seismic weight at each level (kN): member self-weight shared to their ends, floors with ψ2 of their imposed load. */
export function levelWeights(s: Structure, fx: FrameExport, ys: number[]): number[] {
  const w = ys.map(() => 0);
  const at = (y: number) => ys.findIndex((v) => Math.abs(v - y) < 1e-3);
  const node = new Map(fx.model.nodes.map((n) => [n.id, n]));
  for (const m of fx.model.members) {
    const p = s.byId(fx.memberOf.get(m.id)!);
    if (!p) continue;
    const def = ELEMENTS[p.kind];
    const wt = SECTIONS[def.section!].A * MATERIALS[def.material].density * p.slot.length;
    for (const n of [m.n1, m.n2]) {
      const k = at(node.get(n)!.p[1]);
      if (k >= 0) w[k] += wt / 2;
    }
  }
  for (const p of s.intact()) {
    if (ELEMENTS[p.kind].role !== 'slab') continue;
    const k = at(nodePos(s.grid, p.slot.a)[1]);
    if (k >= 0) w[k] += ((SLAB_DEAD_KPA[p.kind] ?? 1) + PSI2 * IMPOSED_KPA) * p.slot.length * p.slot.length;
  }
  return w;
}

/** Equivalent lateral forces of the design earthquake, scaled by `scale` (the ground motion's share of its peak, ±). */
export function seismicLoads(s: Structure, pga: number, scale: number, dir: Vec3 = [1, 0, 0], q = 1.5): Lateral {
  return (fx) => {
    const lv = levels(fx, dir);
    if (!lv.length || !scale || !pga) return [];
    const ys = lv.map((l) => l.y);
    const elf = elfForces(pga, levelWeights(s, fx, ys), ys, q);
    return spread(lv, elf.map((f) => f * scale), dir);
  };
}

/** The erection-stage check every placement meets: construction wind, with the guys holding what is not yet braced. */
export function constructionLoads(vb: number, dir: Vec3 = [1, 0, 0]): Pick<EvalOptions, 'lateral' | 'guyCapacity'> {
  return { lateral: windLoads(CONSTRUCTION_WIND * vb, dir), guyCapacity: GUY_CAPACITY };
}

/** A chapter's commissioning test: an earthquake where the brief names one as the test, the design storm otherwise. */
export function specFor(ch: ChapterDef): TestSpec {
  return { kind: ch.test === 'seismic' ? 'seismic' : 'wind', vb: ch.brief.windSpeed, pga: ch.brief.pga, seed: ch.n, dir: [1, 0, 0], q: BEHAVIOUR_Q[ch.mode === 'concrete' ? 'concrete' : ch.mode === 'masonry' ? 'stone' : ch.palette.some((k) => ELEMENTS[k].material === 'steel') ? 'steel' : 'timber'] };
}

/** Wind speed during the storm: v(t) = v_b (0.7 + 0.3 · gust). */
export const windSpeedAt = (spec: TestSpec, t: number) => spec.vb * (0.7 + 0.3 * gust(t, spec.seed));
/** The ground motion as a share of its peak, ±. */
export const quakeShareAt = (spec: TestSpec, t: number) => (spec.pga ? groundAccel(t, spec.pga, spec.seed) / (spec.pga * 9.81) : 0);

/** sub-steps per solver interval for integrating the ground's displacement, and the leak that keeps it centred */
const GROUND_SUBSTEPS = 12;
const GROUND_LEAK = 0.8;

/**
 * The 12 s commissioning test: the design storm or earthquake acts on the finished frame, re-solved every 0.1 s.
 * Mechanisms are no longer excused, and anything overloaded fails and comes down. It passes if no permanent member
 * failed and the worst utilisation stayed at or below 1.
 */
export class Commissioning {
  elapsed = 0;
  readonly failures: Failure[] = [];
  maxUtil = 0;
  state?: EngState;
  /** where the ground has moved to (m), for drawing the earthquake */
  readonly ground: Vec3 = [0, 0, 0];
  /** ground acceleration now, m/s² */
  accel = 0;
  private gv: Vec3 = [0, 0, 0];

  constructor(
    private readonly s: Structure,
    private readonly sync: Sync,
    readonly spec: TestSpec,
    private readonly opts: EvalOptions = {},
  ) {}

  get done(): boolean {
    return this.elapsed >= TEST_TIME - 1e-9;
  }
  get passed(): boolean {
    return this.done && this.failures.length === 0 && this.maxUtil <= 1;
  }

  /** The lateral action at time t. */
  loadsAt(t: number): Lateral {
    const sp = this.spec;
    return sp.kind === 'wind' ? windLoads(windSpeedAt(sp, t), sp.dir) : seismicLoads(this.s, sp.pga, quakeShareAt(sp, t), sp.dir, sp.q);
  }

  /** Advances one solver interval: the ground moves, the frame is re-solved under the action at the new time, overloads fail. */
  step(dt = SOLVE_DT): { state: EngState; failures: Failure[] } {
    const t0 = this.elapsed;
    const t1 = Math.min(TEST_TIME, t0 + dt);
    if (this.spec.kind === 'seismic') {
      const h = (t1 - t0) / GROUND_SUBSTEPS;
      for (let i = 1; i <= GROUND_SUBSTEPS; i++) {
        this.accel = groundAccel(t0 + i * h, this.spec.pga, this.spec.seed);
        for (const c of [0, 2]) {
          this.gv[c] += (this.accel * this.spec.dir[c] - GROUND_LEAK * this.gv[c]) * h;
          this.ground[c] += (this.gv[c] - GROUND_LEAK * this.ground[c]) * h;
        }
      }
    }
    this.elapsed = t1;
    const out = settle(this.s, this.sync, [], { ...this.opts, lateral: this.loadsAt(t1), failMechanisms: true });
    this.state = out.state;
    this.failures.push(...out.failures);
    for (const f of out.failures) this.maxUtil = Math.max(this.maxUtil, f.check.util);
    for (const p of this.s.intact()) {
      const def = ELEMENTS[p.kind];
      const c = out.state.util.get(p.id);
      if (c && !def.temporary && def.role !== 'foundation') this.maxUtil = Math.max(this.maxUtil, c.util);
    }
    return out;
  }
}
