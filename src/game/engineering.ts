import { ELEMENTS, MATERIALS } from '../build/catalog';
import { nodeKey, nodePos, parseNode } from '../build/slots';
import type { FrameExport, Structure } from '../build/structure';
import { checkMember, type CheckResult, type Governing } from '../eng/checks';
import { checkLintel } from '../eng/masonry';
import { slabLoads, type SlabState } from '../eng/concrete';
import { FrameModel, type FLoad, type FNode, type MemberResult } from '../eng/frame';
import type { NodeKey, Placed } from '../types';
import type { Sync } from '../sim/sync';

export interface EngState {
  util: Map<number, CheckResult>;
  results: Map<number, MemberResult>;
  /** members only standing because erection bracing holds a node (the frame is a mechanism without it) */
  mechanism: number[];
  lastFailure?: { id: number; check: CheckResult };
  /** nodal displacements of the last solve (6 per frame node) and the frame node of each grid node, for drawing sway */
  u?: Float64Array;
  nodeOf?: Map<NodeKey, number>;
  /** total horizontal force (kN) the notional erection guys carry at the nodes they hold */
  guyLoad: number;
}

export interface EvalOptions {
  /** extra downward line load on members, kN/m, keyed by element id (crew, stacked materials) */
  extraUdl?: Map<number, number>;
  /** site day, for the age of cast-in-place concrete */
  day?: number;
  /** lateral actions (wind, earthquake) built for the frame as it stands: node ids change whenever the structure does */
  lateral?: (fx: FrameExport) => FLoad[];
  /**
   * What the notional erection guys can hold, kN of horizontal reaction in all. Without it they hold a mechanism
   * whatever it catches; with it a frame left unbraced comes down once construction wind on it exceeds their capacity.
   */
  guyCapacity?: number;
}

export interface Failure { id: number; check: CheckResult; text: string }

const FIXED: boolean[] = [true, true, true, true, true, true];
const BRACED_TEXT = 'Unstable on its own: erection bracing holds it until the frame is braced';
/** why a member with nothing holding it laterally failed */
export const UNHELD_TEXT = 'nothing held it laterally';

/** Solves the grounded frame and checks every member and cast slab. Mechanisms are held by notional bracing. */
export function evaluate(s: Structure, loads: FLoad[], opts: EvalOptions = {}): EngState {
  const util = new Map<number, CheckResult>();
  const results = new Map<number, MemberResult>();
  const mechanism: number[] = [];
  let u: Float64Array | undefined;
  let guyLoad = 0;
  const fx = s.toFrame();
  if (fx.model.members.length > 0) {
    if (opts.extraUdl)
      for (const m of fx.model.members) {
        const w = opts.extraUdl.get(fx.memberOf.get(m.id) ?? -1);
        if (w) m.udl = [m.udl?.[0] ?? 0, (m.udl?.[1] ?? 0) - w, m.udl?.[2] ?? 0];
      }
    let model = fx.model;
    const braced = new Set<number>();
    for (let i = 0; i < 64; i++) {
      const f = model.factor();
      if (f.ok) break;
      braced.add(f.nodeId);
      const nodes: FNode[] = model.nodes.map((n) => (braced.has(n.id) ? { ...n, support: FIXED } : n));
      model = new FrameModel(nodes, model.members);
    }
    for (const m of model.members) if (braced.has(m.n1) || braced.has(m.n2)) mechanism.push(fx.memberOf.get(m.id)!);
    const res = model.solve([...fx.loads, ...loads, ...(opts.lateral?.(fx) ?? [])]);
    if (res.ok) {
      u = res.u;
      // frame node ids are their indices: the guys' share is the horizontal reaction at each node they hold
      for (const n of braced) guyLoad += Math.hypot(res.reactions[n * 6], res.reactions[n * 6 + 2]);
      const cap = opts.guyCapacity;
      const guys: CheckResult | null =
        cap !== undefined && guyLoad > cap
          ? { util: guyLoad / cap, governing: 'stability', text: `the erection guys gave way under construction wind: H_Ed ${guyLoad.toFixed(2)} kN > ${cap.toFixed(2)} kN` }
          : null;
      for (const r of res.members) {
        const id = fx.memberOf.get(r.id)!;
        const p = s.byId(id)!;
        let check = checkMember(ELEMENTS[p.kind], r);
        if (!Number.isFinite(check.util)) check = { util: 0, governing: 'stable', text: 'No result' };
        if (mechanism.includes(id)) {
          if (guys && guys.util > check.util) check = guys;
          else if (check.util < 1) check = { util: check.util, governing: 'stability', text: BRACED_TEXT };
        }
        util.set(id, check);
        results.set(id, r);
      }
    }
  }
  for (const [id, r] of slabChecks(s, opts.day ?? 0)) util.set(id, r);
  for (const [id, r] of lintelChecks(s)) util.set(id, r);
  return { util, results, mechanism, u, nodeOf: fx.nodeOf, guyLoad };
}

/**
 * Stone lintels: each span between supports (blocks or lintels below, or an arch crown it rests on) is checked as
 * simply supported under self-weight plus the columns of masonry standing on it, which carry everything above them.
 */
export function lintelChecks(s: Structure): Map<number, CheckResult> {
  const out = new Map<number, CheckResult>();
  const g = s.grid;
  if (g.mode !== 'masonry') return out;
  const stone = MATERIALS.stone;
  const intact = (p: Placed | undefined) => p && p.state === 'intact' && (ELEMENTS[p.kind].role === 'block' || ELEMENTS[p.kind].role === 'lintel');
  const cache = new Map<number, { check: CheckResult; reactions: Map<string, number> }>();
  const crowns = s.intact().filter((p) => p.kind === 'keystone');

  /** load (kN) delivered down into a node by whatever stands in it */
  const columnLoad = (node: string): number => {
    const p = s.occupant(node);
    if (!intact(p)) return 0;
    const def = ELEMENTS[p!.kind];
    if (def.role === 'block') {
      const [i, k, j] = parseNode(node);
      return def.size[0] * def.size[1] * def.size[2] * stone.density + columnLoad(nodeKey(i, k + 1, j));
    }
    return analyse(p!).reactions.get(node) ?? 0;
  };

  const analyse = (p: Placed): { check: CheckResult; reactions: Map<string, number> } => {
    const hit = cache.get(p.id);
    if (hit) return hit;
    const res = analyseLintel(p);
    cache.set(p.id, res);
    return res;
  };

  const analyseLintel = (p: Placed): { check: CheckResult; reactions: Map<string, number> } => {
    const def = ELEMENTS[p.kind];
    const [ia, k, ja] = parseNode(p.slot.a);
    const [ib, , jb] = parseNode(p.slot.b!);
    const n = Math.max(Math.abs(ib - ia), Math.abs(jb - ja));
    const di = Math.sign(ib - ia);
    const dj = Math.sign(jb - ja);
    const nodes = Array.from({ length: n + 1 }, (_, t) => nodeKey(ia + di * t, k, ja + dj * t));
    const supports: { x: number; node?: string }[] = [];
    nodes.forEach((nd, t) => {
      if (intact(s.occupant(nodeKey(ia + di * t, k - 1, ja + dj * t)))) supports.push({ x: t * g.bay, node: nd });
    });
    // an arch whose crown the lintel rests on props it there
    const start = nodePos(g, p.slot.a);
    const bottom = p.slot.pos[1] - def.size[1] / 2;
    for (const c of crowns) {
      const top = c.slot.pos[1] + ELEMENTS.keystone.size[1] / 2;
      const x = (c.slot.pos[0] - start[0]) * di + (c.slot.pos[2] - start[2]) * dj;
      const off = Math.abs((c.slot.pos[0] - start[0]) * dj - (c.slot.pos[2] - start[2]) * di);
      if (Math.abs(top - bottom) < 0.05 && x > 0 && x < n * g.bay && off < g.bay / 2) supports.push({ x });
    }
    supports.sort((u, v) => u.x - v.x);
    const loads = nodes.map((nd, t) => {
      const [i, , j] = parseNode(nd);
      return { x: t * g.bay, P: columnLoad(nodeKey(i, k + 1, j)) };
    });
    const section = { b: def.size[2], h: def.size[1] };
    const w = section.b * section.h * stone.density;
    const R = new Map<number, number>();
    const add = (si: number, v: number) => R.set(si, (R.get(si) ?? 0) + v);
    let check: CheckResult = { util: 0, governing: 'span', text: 'Bearing on its supports' };
    if (!supports.length) return { check, reactions: new Map() };
    const first = supports[0].x;
    const last = supports[supports.length - 1].x;
    // bearing and overhang beyond the outer supports
    add(0, w * (first + 0.5 * (p.slot.length - n * g.bay)));
    add(supports.length - 1, w * (n * g.bay - last + 0.5 * (p.slot.length - n * g.bay)));
    for (const l of loads) {
      if (l.x <= first) add(0, l.P);
      else if (l.x >= last) add(supports.length - 1, l.P);
    }
    for (let i = 0; i + 1 < supports.length; i++) {
      const sa = supports[i].x;
      const sb = supports[i + 1].x;
      const span = sb - sa;
      if (span < 1e-9) continue;
      const inside = loads.filter((l) => l.x > sa && l.x < sb).map((l) => ({ x: l.x - sa, P: l.P }));
      add(i, (w * span) / 2 + inside.reduce((t, l) => t + (l.P * (span - l.x)) / span, 0));
      add(i + 1, (w * span) / 2 + inside.reduce((t, l) => t + (l.P * l.x) / span, 0));
      const c = checkLintel(span, section, inside);
      if (c.util > check.util) check = c;
    }
    const reactions = new Map<string, number>();
    supports.forEach((sp, i) => sp.node && reactions.set(sp.node, R.get(i) ?? 0));
    return { check, reactions };
  };

  for (const p of s.intact()) {
    if (ELEMENTS[p.kind].role !== 'lintel' || !p.slot.b) continue;
    out.set(p.id, analyse(p).check);
  }
  return out;
}

function slabChecks(s: Structure, day: number): Map<number, CheckResult> {
  const out = new Map<number, CheckResult>();
  const slabs = s.intact().filter((p) => p.kind === 'rc-slab');
  if (!slabs.length) return out;
  const idAt = new Map(s.intact().map((p) => [p.slot.key, p.id]));
  const states: SlabState[] = slabs.map((p) => {
    const [i, k, j] = parseNode(p.slot.a);
    const above = idAt.get(`slab:${nodeKey(i, k + 1, j)}`);
    return {
      id: p.id,
      level: k,
      span: s.grid.bay,
      area: s.grid.bay * s.grid.bay,
      ageDays: day - (p.pouredDay ?? p.placedAt),
      propped: idAt.has(`prop:${nodeKey(i, k, j)}`),
      propsOnIt: above !== undefined && idAt.has(`prop:${nodeKey(i, k + 1, j)}`) ? [above] : [],
    };
  });
  for (const [id, v] of slabLoads(states)) out.set(id, v.check);
  return out;
}

const ROLE_WORD: Record<string, [string, string]> = { column: ['Column', 'C'], beam: ['Beam', 'B'], brace: ['Brace', 'X'], slab: ['Slab', 'S'], lintel: ['Lintel', 'L'] };
const PHRASE: Record<Governing, string> = {
  axial: 'in tension',
  buckling: 'by buckling',
  bending: 'in bending',
  shear: 'in shear',
  combined: 'under combined axial force and bending',
  connection: 'at its connection',
  span: 'over its span',
  'early-age': 'early, before the concrete had gained its strength',
  stability: 'as a mechanism',
  stable: '',
};

function roleOf(p: Placed): [string, string] {
  const def = ELEMENTS[p.kind];
  return ROLE_WORD[def.role] ?? [def.label, def.label.charAt(0).toUpperCase()];
}

/** `<C|B|X|S><level>-<index>`: columns and braces by the storey they stand in, beams and slabs by their floor. */
export function memberLabel(s: Structure, p: Placed): string {
  const [, prefix] = roleOf(p);
  const level = (q: Placed) => {
    const [, k] = parseNode(q.slot.a);
    const role = ELEMENTS[q.kind].role;
    return role === 'column' || role === 'brace' ? k + 1 : k;
  };
  const L = level(p);
  const peers = s.elements.filter((q) => roleOf(q)[1] === prefix && level(q) === L && q.id <= p.id);
  return `${prefix}${L}-${peers.length}`;
}

export function failureText(s: Structure, p: Placed, check: CheckResult): string {
  const [word] = roleOf(p);
  if (check.governing === 'stability') return `${word} ${memberLabel(s, p)} failed ${PHRASE.stability}: ${check.text}`;
  if (ELEMENTS[p.kind].role === 'lintel') return `${word} ${memberLabel(s, p)} cracked at the soffit: ${check.text}`;
  return `${word} ${memberLabel(s, p)} failed ${PHRASE[check.governing]}: ${check.text}`;
}

const permanent = (p: Placed) => !ELEMENTS[p.kind].temporary && ELEMENTS[p.kind].role !== 'foundation';

/**
 * Re-checks and fails the worst over-utilised permanent member, one at a time, until everything passes.
 * After any failure mechanisms are no longer excused: what a failure leaves unstable comes down too.
 */
export function settle(s: Structure, sync: Sync, loads: FLoad[], opts: EvalOptions & { failMechanisms?: boolean } = {}): { failures: Failure[]; state: EngState } {
  const failures: Failure[] = [];
  let failMech = !!opts.failMechanisms;
  let last: EngState['lastFailure'];
  for (let round = 0; round < 200; round++) {
    const st = evaluate(s, loads, opts);
    st.lastFailure = last;
    let worst: { p: Placed; check: CheckResult } | null = null;
    for (const p of s.intact()) {
      const c = st.util.get(p.id);
      if (!c || !permanent(p) || c.util <= 1) continue;
      if (!worst || c.util > worst.check.util) worst = { p, check: c };
    }
    let fail: { p: Placed; check: CheckResult }[] = [];
    if (worst) fail = [worst];
    else if (failMech && st.mechanism.length) {
      fail = st.mechanism
        .map((id) => s.byId(id)!)
        .filter((p) => p.state === 'intact' && permanent(p))
        .map((p) => ({ p, check: { util: 1, governing: 'stability' as const, text: UNHELD_TEXT } }));
    }
    if (!fail.length) return { failures, state: st };
    for (const f of fail) failures.push({ id: f.p.id, check: f.check, text: failureText(s, f.p, f.check) });
    last = { id: fail[0].p.id, check: fail[0].check };
    sync.fail(fail.map((f) => f.p.id));
    failMech = true;
  }
  return { failures, state: evaluate(s, loads, opts) };
}

/** Knocks out members (an impact, a struck prop) and lets the rest of the frame find out what that means. */
export function collapse(s: Structure, sync: Sync, ids: number[], loads: FLoad[], opts: EvalOptions = {}): Failure[] {
  const out: Failure[] = [];
  for (const id of ids) {
    const p = s.byId(id);
    if (p?.state === 'intact') out.push({ id, check: { util: 1, governing: 'stability', text: 'Removed' }, text: `${roleOf(p)[0]} ${memberLabel(s, p)} gave way` });
  }
  sync.fail(ids);
  return [...out, ...settle(s, sync, loads, { ...opts, failMechanisms: true }).failures];
}
