import { describe, expect, it } from 'vitest';
import { Skyline, factor, profileHeights, solve } from '../../src/eng/skyline';

function fromDense(A: number[][]): Skyline {
  const n = A.length;
  const pairs: [number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) if (A[i][j] !== 0) pairs.push([i, j]);
  const K = new Skyline(n, profileHeights(n, pairs));
  for (const [i, j] of pairs) K.add(i, j, A[i][j]);
  return K;
}

describe('skyline cholesky', () => {
  it('solves SPD 3x3', () => {
    const K = fromDense([[4, 1, 0], [1, 3, 1], [0, 1, 2]]);
    const f = factor(K);
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    const x = solve(f, new Float64Array([1, 2, 3]));
    // Hand solution: y = 1/9, x = 2/9, z = 13/9
    expect(x[0]).toBeCloseTo(2 / 9, 12);
    expect(x[1]).toBeCloseTo(1 / 9, 12);
    expect(x[2]).toBeCloseTo(13 / 9, 12);
  });

  it('detects singular', () => {
    const f = factor(fromDense([[1, 1], [1, 1]]));
    expect(f).toEqual({ ok: false, reason: 'mechanism', dof: 1 });
  });

  it('relTol scales with diagonal', () => {
    const f = factor(fromDense([[4e9, 1e9, 0], [1e9, 3e9, 1e9], [0, 1e9, 2e9]]));
    expect(f.ok).toBe(true);
    if (!f.ok) return;
    const x = solve(f, new Float64Array([1e9, 2e9, 3e9]));
    expect(x[1]).toBeCloseTo(1 / 9, 10);
  });

  it('profileHeights takes the furthest coupling above the diagonal', () => {
    const h = profileHeights(5, [[0, 3], [1, 3], [2, 4], [4, 4]]);
    expect(Array.from(h)).toEqual([0, 0, 0, 3, 2]);
  });

  it('symmetric get and zero outside the profile', () => {
    const K = fromDense([[2, 0, 1], [0, 2, 0], [1, 0, 2]]);
    expect(K.get(2, 0)).toBe(1);
    expect(K.get(0, 1)).toBe(0);
    expect(() => K.add(0, 1, 5)).toThrow(); // column 1 has height 0, so (0,1) is outside the profile
  });
});
