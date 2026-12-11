import { ELEMENTS } from '../build/catalog';
import { nodeKey, parseNode } from '../build/slots';
import type { Structure } from '../build/structure';
import { checkMember, type CheckResult, type Governing } from '../eng/checks';
import { slabLoads, type SlabState } from '../eng/concrete';
import { FrameModel, type FLoad, type FNode, type MemberResult } from '../eng/frame';
import type { Placed } from '../types';
import type { Sync } from '../sim/sync';

export interface EngState {
  util: Map<number, CheckResult>;
  results: Map<number, MemberResult>;
  /** members only standing because erection bracing holds a node (the frame is a mechanism without it) */
  mechanism: number[];
  lastFailure?: { id: number; check: CheckResult };
}

export interface EvalOptions {
  /** extra downward line load on members, kN/m, keyed by element id (crew, stacked materials) */
  extraUdl?: Map<number, number>;
  /** site day, for the age of cast-in-place concrete */
  day?: number;
}

export interface Failure { id: number; check: CheckResult; text: string }

const FIXED: boolean[] = [true, true, true, true, true, true];
const BRACED_TEXT = 'Unstable on its own: erection bracing holds it until the frame is braced';

/** Solves the grounded frame and checks every member and cast slab. Mechanisms are held by notional bracing. */
export function evaluate(s: Structure, loads: FLoad[], opts: EvalOptions = {}): EngState {
  const util = new Map<number, CheckResult>();
  const results = new Map<number, MemberResult>();
  const mechanism: number[] = [];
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
    const res = model.solve([...fx.loads, ...loads]);
    if (res.ok)
      for (const r of res.members) {
        const id = fx.memberOf.get(r.id)!;
        const p = s.byId(id)!;
        let check = checkMember(ELEMENTS[p.kind], r);
        if (!Number.isFinite(check.util)) check = { util: 0, governing: 'stable', text: 'No result' };
        if (mechanism.includes(id) && check.util < 1) check = { util: check.util, governing: 'stability', text: BRACED_TEXT };
        util.set(id, check);
        results.set(id, r);
      }
  }
  for (const [id, r] of slabChecks(s, opts.day ?? 0)) util.set(id, r);
  return { util, results, mechanism };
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

const ROLE_WORD: Record<string, [string, string]> = { column: ['Column', 'C'], beam: ['Beam', 'B'], brace: ['Brace', 'X'], slab: ['Slab', 'S'] };
const PHRASE: Record<Governing, string> = {
  axial: 'in tension',
  buckling: 'by buckling',
  bending: 'in bending',
  shear: 'in shear',
  combined: 'under combined axial force and bending',
  connection: 'at its connection',
  span: 'over its span',
  'early-age': 'early, before the concrete had gained its strength',
  stability: 'as a mechanism: nothing held it laterally',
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
  if (check.governing === 'stability') return `${word} ${memberLabel(s, p)} failed ${PHRASE.stability}`;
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
        .map((p) => ({ p, check: { util: 1, governing: 'stability' as const, text: 'Mechanism' } }));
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
