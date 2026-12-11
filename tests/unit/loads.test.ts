import { describe, expect, it } from 'vitest';
import { elfForces, groundAccel, gust, windLevelForces, windPressure } from '../../src/eng/loads';

describe('loads', () => {
  it('wind pressure 0.613 v²', () => expect(windPressure(30)).toBeCloseTo(0.5517, 4));

  it('wind level forces use tributary heights', () => {
    const F = windLevelForces(30, 1.3, 12, [4, 8, 12]);
    const q = windPressure(30) * 1.3 * 12;
    expect(F[0]).toBeCloseTo(q * 4, 6);
    expect(F[1]).toBeCloseTo(q * 4, 6);
    expect(F[2]).toBeCloseTo(q * 2, 6);
  });

  it('ELF forces sum to the base shear and grow with height', () => {
    const W = [500, 500, 500, 500];
    const F = elfForces(0.15, W, [3.6, 7.2, 10.8, 14.4]);
    const V = (2.5 * 0.15 * 2000) / 1.5;
    expect(F.reduce((a, b) => a + b, 0)).toBeCloseTo(V, 6);
    expect(Math.max(...F)).toBe(F[3]);
  });

  it('ground motion is deterministic, bounded and ends after 12 s', () => {
    for (let t = 0; t < 14; t += 0.05) {
      expect(groundAccel(t, 0.15, 7)).toBe(groundAccel(t, 0.15, 7));
      expect(Math.abs(groundAccel(t, 0.15, 7))).toBeLessThanOrEqual(0.15 * 9.81 * 1.05);
    }
    expect(groundAccel(12.5, 0.15, 7)).toBe(0);
    expect(Math.max(...Array.from({ length: 200 }, (_, i) => Math.abs(groundAccel(2 + i * 0.025, 0.15, 7))))).toBeGreaterThan(0.15 * 9.81 * 0.5);
  });

  it('gust stays within 0..1 and differs by seed', () => {
    for (let t = 0; t < 20; t += 0.1) {
      const g = gust(t, 3);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
    }
    expect(gust(1.3, 1)).not.toBe(gust(1.3, 2));
  });
});
