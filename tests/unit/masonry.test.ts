import { describe, expect, it } from 'vitest';
import { checkLintel } from '../../src/eng/masonry';

const sec = { b: 0.6, h: 0.6 };
const blockWeight = 0.216 * 25; // 0.6³ m³ × 25 kN/m³

describe('lintel check', () => {
  it('a 2 m lintel carries its own weight', () => {
    expect(checkLintel(2, sec, []).util).toBeLessThan(1);
  });

  it('a 3 m lintel with a three-block post at midspan cracks', () => {
    const c = checkLintel(3, sec, [{ x: 1.5, P: 3 * blockWeight }]);
    expect(c.util).toBeGreaterThan(1);
    expect(c.governing).toBe('span');
    expect(c.text).toMatch(/M_Ed [\d.]+ kNm > M_Rd [\d.]+ kNm/);
  });

  it('the same post over the support is fine', () => {
    expect(checkLintel(3, sec, [{ x: 0.3, P: 3 * blockWeight }]).util).toBeLessThan(1);
  });
});
