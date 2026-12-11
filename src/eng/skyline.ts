/**
 * Symmetric positive-definite matrix stored as a skyline (column profile), with an in-place
 * Cholesky factorisation K = Uᵀ U. Column j stores rows (j - heights[j]) … j.
 */
export class Skyline {
  readonly n: number;
  readonly heights: Int32Array;
  /** offset of the diagonal entry of column j in `data` */
  readonly diag: Int32Array;
  readonly data: Float64Array;

  constructor(n: number, heights: Int32Array) {
    this.n = n;
    this.heights = heights;
    this.diag = new Int32Array(n);
    let off = 0;
    for (let j = 0; j < n; j++) {
      off += heights[j];
      this.diag[j] = off;
      off += 1;
    }
    this.data = new Float64Array(off);
  }

  private index(i: number, j: number): number {
    if (i > j) [i, j] = [j, i];
    const d = j - i;
    if (d > this.heights[j]) return -1;
    return this.diag[j] - d;
  }

  add(i: number, j: number, v: number): void {
    const k = this.index(i, j);
    if (k < 0) throw new Error(`skyline: (${i},${j}) outside profile`);
    this.data[k] += v;
  }

  get(i: number, j: number): number {
    const k = this.index(i, j);
    return k < 0 ? 0 : this.data[k];
  }

  clone(): Skyline {
    const c = new Skyline(this.n, this.heights);
    c.data.set(this.data);
    return c;
  }
}

export type Factor = { ok: true; L: Skyline } | { ok: false; reason: 'mechanism'; dof: number };

/** Column heights from the (i, j) pairs that couple dofs. */
export function profileHeights(n: number, couplings: Iterable<[number, number]>): Int32Array {
  const h = new Int32Array(n);
  for (const [a, b] of couplings) {
    const i = Math.min(a, b);
    const j = Math.max(a, b);
    if (j - i > h[j]) h[j] = j - i;
  }
  return h;
}

/** Cholesky factor of K (K is not modified). A pivot ≤ relTol × original diagonal ⇒ mechanism. */
export function factor(K: Skyline, relTol = 1e-10): Factor {
  const U = K.clone();
  const { n, heights: h, diag, data } = U;
  for (let j = 0; j < n; j++) {
    const topJ = j - h[j];
    for (let i = topJ; i < j; i++) {
      const topI = i - h[i];
      const t = Math.max(topI, topJ);
      let s = 0;
      for (let k = t; k < i; k++) s += data[diag[i] - (i - k)] * data[diag[j] - (j - k)];
      const ij = diag[j] - (j - i);
      data[ij] = (data[ij] - s) / data[diag[i]];
    }
    let s = 0;
    for (let k = topJ; k < j; k++) {
      const v = data[diag[j] - (j - k)];
      s += v * v;
    }
    const orig = K.data[diag[j]];
    const d = orig - s;
    if (!(orig > 0) || !(d > relTol * orig)) return { ok: false, reason: 'mechanism', dof: j };
    data[diag[j]] = Math.sqrt(d);
  }
  return { ok: true, L: U };
}

/** Solves K x = b using the factor (Uᵀ y = b, then U x = y). */
export function solve(f: { ok: true; L: Skyline }, b: Float64Array): Float64Array {
  const { n, heights: h, diag, data } = f.L;
  const x = Float64Array.from(b);
  for (let j = 0; j < n; j++) {
    let s = x[j];
    for (let k = j - h[j]; k < j; k++) s -= data[diag[j] - (j - k)] * x[k];
    x[j] = s / data[diag[j]];
  }
  for (let j = n - 1; j >= 0; j--) {
    x[j] /= data[diag[j]];
    const v = x[j];
    for (let k = j - h[j]; k < j; k++) x[k] -= data[diag[j] - (j - k)] * v;
  }
  return x;
}
