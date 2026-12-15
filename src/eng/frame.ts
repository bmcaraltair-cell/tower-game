import type { Vec3 } from '../types';
import { Skyline, factor as cholesky, profileHeights, solve as backSolve } from './skyline';

/**
 * 3D linear-elastic frame analysis by the direct stiffness method.
 * Units: m, kN, kPa, kNm. Local axes: x runs n1→n2; z is the projection of global up (Y)
 * perpendicular to x (global X for near-vertical members); y = z × x. With this convention
 * Iy is the strong axis of a beam and gravity bends a horizontal beam about local y (EC convention).
 */
export interface FNode { id: number; p: Vec3; support?: boolean[] /* ux,uy,uz,rx,ry,rz; true = restrained */ }
export interface FMember {
  id: number; n1: number; n2: number;
  E: number; G: number; A: number; Iy: number; Iz: number; J: number;
  /** moment release (pinned) at that end: My and Mz only */
  release1?: boolean; release2?: boolean;
  /** global distributed load, kN/m */
  udl?: Vec3;
}
export interface FLoad { node: number; F: Vec3; M?: Vec3 }
export interface MemberResult {
  id: number;
  /** + tension */
  N: number; Vy: number; Vz: number; T: number;
  /** max |M| along the length */
  My: number; Mz: number;
  length: number;
}
export type FrameResult =
  | {
      ok: true;
      u: Float64Array /* 6 per node, in the order of the nodes passed in */;
      members: MemberResult[];
      /** support reactions, 6 per node like `u` (forces then moments, global); zero at free dofs */
      reactions: Float64Array;
    }
  | { ok: false; reason: 'mechanism'; nodeId: number };

type Mat = Float64Array; // row-major square

interface Elem {
  m: FMember;
  i1: number; i2: number; // node indices (input order)
  L: number;
  R: number[]; // 3x3 row-major, rows = local axes in global coords
  kLocal: Mat; // 12x12 condensed local stiffness
  kGlobal: Mat; // 12x12
  released: number[]; // local dofs condensed out
}

const UP: Vec3 = [0, 1, 0];

function sub(a: Vec3, b: Vec3): Vec3 { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function norm(a: Vec3): Vec3 { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; }

export function localAxes(p1: Vec3, p2: Vec3): { L: number; R: number[] } {
  const d = sub(p2, p1);
  const L = Math.hypot(d[0], d[1], d[2]);
  const x = norm(d);
  const ref: Vec3 = Math.abs(dot(x, UP)) > 1 - 1e-6 ? [1, 0, 0] : UP;
  const proj = dot(ref, x);
  const z = norm([ref[0] - proj * x[0], ref[1] - proj * x[1], ref[2] - proj * x[2]]);
  const y = cross(z, x);
  return { L, R: [...x, ...y, ...z] };
}

function localStiffness(m: FMember, L: number): Mat {
  const k = new Float64Array(144);
  const s = (i: number, j: number, v: number) => { k[i * 12 + j] += v; if (i !== j) k[j * 12 + i] += v; };
  const ea = (m.E * m.A) / L;
  s(0, 0, ea); s(6, 6, ea); s(0, 6, -ea);
  const gj = (m.G * m.J) / L;
  s(3, 3, gj); s(9, 9, gj); s(3, 9, -gj);
  // bending in local x-y plane (v, θz) → Iz
  const z = (m.E * m.Iz) / (L * L * L);
  s(1, 1, 12 * z); s(1, 5, 6 * L * z); s(1, 7, -12 * z); s(1, 11, 6 * L * z);
  s(5, 5, 4 * L * L * z); s(5, 7, -6 * L * z); s(5, 11, 2 * L * L * z);
  s(7, 7, 12 * z); s(7, 11, -6 * L * z); s(11, 11, 4 * L * L * z);
  // bending in local x-z plane (w, θy) → Iy
  const y = (m.E * m.Iy) / (L * L * L);
  s(2, 2, 12 * y); s(2, 4, -6 * L * y); s(2, 8, -12 * y); s(2, 10, -6 * L * y);
  s(4, 4, 4 * L * L * y); s(4, 8, 6 * L * y); s(4, 10, 2 * L * L * y);
  s(8, 8, 12 * y); s(8, 10, 6 * L * y); s(10, 10, 4 * L * L * y);
  return k;
}

/** Equivalent nodal loads (local) of a uniform local load q over length L, fully fixed ends. */
function equivalentLoads(q: Vec3, L: number): Float64Array {
  const f = new Float64Array(12);
  f[0] = (q[0] * L) / 2; f[6] = (q[0] * L) / 2;
  f[1] = (q[1] * L) / 2; f[7] = (q[1] * L) / 2;
  f[5] = (q[1] * L * L) / 12; f[11] = -(q[1] * L * L) / 12;
  f[2] = (q[2] * L) / 2; f[8] = (q[2] * L) / 2;
  f[4] = -(q[2] * L * L) / 12; f[10] = (q[2] * L * L) / 12;
  return f;
}

/** Small dense inverse (Gauss-Jordan) for the ≤ 4×4 condensation block. */
function invert(a: number[][]): number[][] {
  const n = a.length;
  const m = a.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c];
    for (let j = 0; j < 2 * n; j++) m[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c];
      if (f !== 0) for (let j = 0; j < 2 * n; j++) m[r][j] -= f * m[c][j];
    }
  }
  return m.map((r) => r.slice(n));
}

/** Static condensation of the released dofs: K* = Krr − Krc Kcc⁻¹ Kcr (released rows/cols zeroed). */
function condense(k: Mat, f: Float64Array, released: number[]): void {
  if (released.length === 0) return;
  const c = released;
  const kcc = c.map((i) => c.map((j) => k[i * 12 + j]));
  const inv = invert(kcc);
  // X = Kcc⁻¹ Kc*  (rows c, all 12 cols) and xf = Kcc⁻¹ fc
  const X = c.map((_, a) => Array.from({ length: 12 }, (_, j) => c.reduce((s, cb, b) => s + inv[a][b] * k[cb * 12 + j], 0)));
  const xf = c.map((_, a) => c.reduce((s, cb, b) => s + inv[a][b] * f[cb], 0));
  const k0 = Float64Array.from(k);
  const f0 = Float64Array.from(f);
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 12; j++) {
      let s = 0;
      for (let a = 0; a < c.length; a++) s += k0[i * 12 + c[a]] * X[a][j];
      k[i * 12 + j] = k0[i * 12 + j] - s;
    }
    let s = 0;
    for (let a = 0; a < c.length; a++) s += k0[i * 12 + c[a]] * xf[a];
    f[i] = f0[i] - s;
  }
  for (const i of c) {
    f[i] = 0;
    for (let j = 0; j < 12; j++) { k[i * 12 + j] = 0; k[j * 12 + i] = 0; }
  }
}

function toGlobal(kl: Mat, R: number[]): Mat {
  // K = Tᵀ k T with T = diag(R,R,R,R)
  const tmp = new Float64Array(144);
  const out = new Float64Array(144);
  for (let i = 0; i < 12; i++) {
    for (let J = 0; J < 4; J++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let r = 0; r < 3; r++) s += kl[i * 12 + J * 3 + r] * R[r * 3 + c];
        tmp[i * 12 + J * 3 + c] = s;
      }
    }
  }
  for (let I = 0; I < 4; I++) {
    for (let c = 0; c < 3; c++) {
      for (let j = 0; j < 12; j++) {
        let s = 0;
        for (let r = 0; r < 3; r++) s += R[r * 3 + c] * tmp[(I * 3 + r) * 12 + j];
        out[(I * 3 + c) * 12 + j] = s;
      }
    }
  }
  return out;
}

function rotVec(R: number[], v: Vec3): Vec3 {
  return [
    R[0] * v[0] + R[1] * v[1] + R[2] * v[2],
    R[3] * v[0] + R[4] * v[1] + R[5] * v[2],
    R[6] * v[0] + R[7] * v[1] + R[8] * v[2],
  ];
}
function rotVecT(R: number[], v: ArrayLike<number>, o: number): Vec3 {
  return [
    R[0] * v[o] + R[3] * v[o + 1] + R[6] * v[o + 2],
    R[1] * v[o] + R[4] * v[o + 1] + R[7] * v[o + 2],
    R[2] * v[o] + R[5] * v[o + 1] + R[8] * v[o + 2],
  ];
}

/** max |a x² + b x + c| on [0, L] */
function maxAbsQuadratic(a: number, b: number, c: number, L: number): number {
  let m = Math.max(Math.abs(c), Math.abs(a * L * L + b * L + c));
  if (a !== 0) {
    const xs = -b / (2 * a);
    if (xs > 0 && xs < L) m = Math.max(m, Math.abs(a * xs * xs + b * xs + c));
  }
  return m;
}

export class FrameModel {
  readonly nodes: FNode[];
  readonly members: FMember[];
  private elems: Elem[] = [];
  private dofOf: Int32Array = new Int32Array(0); // (node index * 6 + d) → equation number or -1
  private nodeOfEq: Int32Array = new Int32Array(0);
  private nEq = 0;
  private cached: ReturnType<typeof cholesky> | null = null;
  private indexOf = new Map<number, number>();

  constructor(nodes: FNode[], members: FMember[]) {
    this.nodes = nodes;
    this.members = members;
    nodes.forEach((n, i) => this.indexOf.set(n.id, i));
    this.prepare();
  }

  private prepare(): void {
    const nN = this.nodes.length;
    const diag = new Float64Array(nN * 6);
    this.elems = this.members.map((m) => {
      const i1 = this.indexOf.get(m.n1);
      const i2 = this.indexOf.get(m.n2);
      if (i1 === undefined || i2 === undefined) throw new Error(`frame: member ${m.id} references a missing node`);
      const { L, R } = localAxes(this.nodes[i1].p, this.nodes[i2].p);
      const released = [...(m.release1 ? [4, 5] : []), ...(m.release2 ? [10, 11] : [])];
      const kLocal = localStiffness(m, L);
      condense(kLocal, new Float64Array(12), released);
      const kGlobal = toGlobal(kLocal, R);
      for (let a = 0; a < 6; a++) {
        diag[i1 * 6 + a] += kGlobal[a * 12 + a];
        diag[i2 * 6 + a] += kGlobal[(6 + a) * 12 + 6 + a];
      }
      return { m, i1, i2, L, R, kLocal, kGlobal, released };
    });
    // Number equations by node order (y, x, z) to keep the profile small.
    const order = this.nodes.map((_, i) => i).sort((a, b) => {
      const pa = this.nodes[a].p;
      const pb = this.nodes[b].p;
      return pa[1] - pb[1] || pa[0] - pb[0] || pa[2] - pb[2];
    });
    this.dofOf = new Int32Array(nN * 6).fill(-1);
    const nodeOfEq: number[] = [];
    for (const i of order) {
      const sup = this.nodes[i].support;
      for (let d = 0; d < 6; d++) {
        if (sup?.[d]) continue;
        // A rotation nothing connects to (every member released there) carries no stiffness: restrain it.
        if (d >= 3 && diag[i * 6 + d] === 0) continue;
        this.dofOf[i * 6 + d] = nodeOfEq.length;
        nodeOfEq.push(i);
      }
    }
    this.nEq = nodeOfEq.length;
    this.nodeOfEq = Int32Array.from(nodeOfEq);
  }

  private eqs(e: Elem): number[] {
    const out: number[] = [];
    for (let a = 0; a < 6; a++) out.push(this.dofOf[e.i1 * 6 + a]);
    for (let a = 0; a < 6; a++) out.push(this.dofOf[e.i2 * 6 + a]);
    return out;
  }

  factor(): { ok: true } | { ok: false; reason: 'mechanism'; nodeId: number } {
    if (!this.cached) {
      const pairs: [number, number][] = [];
      for (let q = 0; q < this.nEq; q++) pairs.push([q, q]);
      const eqLists = this.elems.map((e) => this.eqs(e));
      for (const eq of eqLists) {
        for (const a of eq) if (a >= 0) for (const b of eq) if (b >= 0 && b > a) pairs.push([a, b]);
      }
      const K = new Skyline(this.nEq, profileHeights(this.nEq, pairs));
      this.elems.forEach((e, idx) => {
        const eq = eqLists[idx];
        for (let r = 0; r < 12; r++) {
          const a = eq[r];
          if (a < 0) continue;
          for (let c = r; c < 12; c++) {
            const b = eq[c];
            if (b < 0) continue;
            const v = e.kGlobal[r * 12 + c];
            if (v === 0) continue;
            if (a === b && r !== c) K.add(a, b, 2 * v); // two symmetric entries landing on one diagonal
            else K.add(a, b, v);
          }
        }
      });
      this.cached = cholesky(K);
    }
    const f = this.cached;
    if (f.ok) return { ok: true };
    return { ok: false, reason: 'mechanism', nodeId: this.nodes[this.nodeOfEq[f.dof]].id };
  }

  solve(loads: FLoad[], udlScale = 1): FrameResult {
    const fac = this.factor();
    if (!fac.ok) return fac;
    const F = new Float64Array(this.nEq);
    const applied = new Float64Array(this.nodes.length * 6);
    for (const l of loads) {
      const i = this.indexOf.get(l.node);
      if (i === undefined) continue;
      for (let d = 0; d < 3; d++) {
        applied[i * 6 + d] += l.F[d];
        if (l.M) applied[i * 6 + 3 + d] += l.M[d];
        const q = this.dofOf[i * 6 + d];
        if (q >= 0) F[q] += l.F[d];
        const qm = this.dofOf[i * 6 + 3 + d];
        if (qm >= 0 && l.M) F[qm] += l.M[d];
      }
    }
    const eqLoads = this.elems.map((e) => {
      if (!e.m.udl || udlScale === 0) return null;
      const w = e.m.udl;
      const ql = rotVec(e.R, [w[0] * udlScale, w[1] * udlScale, w[2] * udlScale]);
      const kl = localStiffness(e.m, e.L);
      const fl = equivalentLoads(ql, e.L);
      condense(kl, fl, e.released);
      const eq = this.eqs(e);
      for (let J = 0; J < 4; J++) {
        const g = rotVecT(e.R, fl, J * 3);
        for (let c = 0; c < 3; c++) {
          const q = eq[J * 3 + c];
          if (q >= 0) F[q] += g[c];
        }
      }
      return { ql, fl };
    });
    const x = backSolve(this.cached as { ok: true; L: Skyline }, F);
    const u = new Float64Array(this.nodes.length * 6);
    for (let k = 0; k < u.length; k++) {
      const q = this.dofOf[k];
      if (q >= 0) u[k] = x[q];
    }
    // end forces each member exerts on its nodes, summed in global axes: R = Σ f_end − P at restrained dofs
    const ends = new Float64Array(this.nodes.length * 6);
    const members: MemberResult[] = this.elems.map((e, idx) => {
      const dl = new Float64Array(12);
      for (let J = 0; J < 4; J++) {
        const base = (J < 2 ? e.i1 : e.i2) * 6 + (J % 2) * 3;
        const v = rotVec(e.R, [u[base], u[base + 1], u[base + 2]]);
        dl.set(v, J * 3);
      }
      const fe = new Float64Array(12);
      for (let r = 0; r < 12; r++) {
        let s = 0;
        for (let c = 0; c < 12; c++) s += e.kLocal[r * 12 + c] * dl[c];
        fe[r] = s - (eqLoads[idx]?.fl[r] ?? 0);
      }
      for (let J = 0; J < 4; J++) {
        const g = rotVecT(e.R, fe, J * 3);
        const base = (J < 2 ? e.i1 : e.i2) * 6 + (J % 2) * 3;
        for (let c = 0; c < 3; c++) ends[base + c] += g[c];
      }
      const q = eqLoads[idx]?.ql ?? [0, 0, 0];
      // Internal moments from the left segment's equilibrium (see design notes in the plan).
      const Mz = maxAbsQuadratic(q[1] / 2, fe[1], -fe[5], e.L);
      const My = maxAbsQuadratic(-q[2] / 2, -fe[2], -fe[4], e.L);
      const Vy = Math.max(Math.abs(fe[1]), Math.abs(fe[1] + q[1] * e.L));
      const Vz = Math.max(Math.abs(fe[2]), Math.abs(fe[2] + q[2] * e.L));
      return { id: e.m.id, N: -fe[0], Vy, Vz, T: Math.abs(fe[3]), My, Mz, length: e.L };
    });
    const reactions = new Float64Array(this.nodes.length * 6);
    for (let k = 0; k < reactions.length; k++) if (this.dofOf[k] < 0) reactions[k] = ends[k] - applied[k];
    return { ok: true, u, members, reactions };
  }
}
