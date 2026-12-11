/** Wind and seismic actions plus deterministic time functions. Units: m/s, kPa, kN, g, m/s². */

/** Peak velocity pressure q = ½ρv² with ρ = 1.226 kg/m³, in kPa. */
export function windPressure(v: number): number {
  return (0.613 * v * v) / 1000;
}

/** Lateral force per level (kN): q · cf · width · tributary height. `levelHeights` are elevations, ascending. */
export function windLevelForces(v: number, cf: number, width: number, levelHeights: number[]): number[] {
  const q = windPressure(v) * cf * width;
  return levelHeights.map((h, k) => {
    const below = k === 0 ? 0 : levelHeights[k - 1];
    const above = k === levelHeights.length - 1 ? h : levelHeights[k + 1];
    return q * ((h - below) / 2 + (above - h) / 2);
  });
}

/** Equivalent lateral forces: V = 2.5 · pga · ΣW / q, distributed ∝ W·z. */
export function elfForces(pga: number, weights: number[], heights: number[], q = 1.5): number[] {
  const total = weights.reduce((a, b) => a + b, 0);
  const V = (2.5 * pga * total) / q;
  const wz = weights.map((w, k) => w * heights[k]);
  const sum = wz.reduce((a, b) => a + b, 0);
  return sum > 0 ? wz.map((x) => (V * x) / sum) : weights.map(() => 0);
}

function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function phases(seed: number, n: number): number[] {
  const r = rng(seed);
  return Array.from({ length: n }, () => r() * Math.PI * 2);
}

const GUST_W = [0.31, 0.83, 1.7, 3.1];
const GUST_A = [1, 0.6, 0.35, 0.2];

/** Gust factor 0..1, deterministic for a seed. */
export function gust(t: number, seed: number): number {
  const ph = phases(seed, GUST_W.length);
  let s = 0;
  let n = 0;
  for (let i = 0; i < GUST_W.length; i++) {
    s += GUST_A[i] * Math.sin(GUST_W[i] * t + ph[i]);
    n += GUST_A[i];
  }
  return 0.5 + (0.5 * s) / n;
}

const QUAKE_F = [1.1, 2.3, 3.7, 5.9];
const QUAKE_A = [1, 0.8, 0.5, 0.3];

/** Synthetic ground acceleration (m/s²): 2 s build-up, 5 s strong motion, 5 s decay, silent after 12 s. */
export function groundAccel(t: number, pga: number, seed: number): number {
  if (t <= 0 || t >= 12) return 0;
  const env = t < 2 ? (t / 2) ** 2 : t < 7 ? 1 : Math.cos(((t - 7) / 5) * (Math.PI / 2)) ** 2;
  const ph = phases(seed + 101, QUAKE_F.length);
  let s = 0;
  let n = 0;
  for (let i = 0; i < QUAKE_F.length; i++) {
    s += QUAKE_A[i] * Math.sin(2 * Math.PI * QUAKE_F[i] * t + ph[i]);
    n += QUAKE_A[i];
  }
  return pga * 9.81 * env * (s / n);
}
