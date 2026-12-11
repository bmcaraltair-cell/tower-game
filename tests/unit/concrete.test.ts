import { describe, expect, it } from 'vitest';
import { SLAB_LOAD_KPA, slabLoads, strengthRatio, type SlabState } from '../../src/eng/concrete';

const slab = (o: Partial<SlabState>): SlabState => ({ id: 1, level: 1, span: 7.5, area: 56.25, ageDays: 28, propped: false, propsOnIt: [], ...o });

describe('concrete', () => {
  it('7 days ≈ 70%', () => expect(Math.abs(strengthRatio(7) - 0.7)).toBeLessThan(0.02));
  it('28 days = 1', () => {
    expect(strengthRatio(28)).toBe(1);
    expect(strengthRatio(60)).toBe(1);
  });
  it('wet concrete ≈ 0', () => {
    expect(strengthRatio(0.5)).toBe(0);
    expect(strengthRatio(0)).toBe(0);
  });

  it('strike early fails', () => {
    const r = slabLoads([slab({ ageDays: 2 })]).get(1)!;
    expect(r.check.util).toBeGreaterThan(1);
    expect(r.check.governing).toBe('early-age');
    expect(r.check.text).toMatch(/M_Ed \d+ kNm\/m > M_Rd \d+ kNm\/m/);
  });

  it('strike after cure holds', () => {
    expect(slabLoads([slab({ ageDays: 28 })]).get(1)!.check.util).toBeLessThan(1);
  });

  it('a propped slab passes its load to the slab under its props', () => {
    const own = 56.25 * SLAB_LOAD_KPA;
    const loads = slabLoads([
      slab({ id: 1, level: 1, ageDays: 7, propsOnIt: [2] }),
      slab({ id: 2, level: 2, ageDays: 0, propped: true }),
    ]);
    expect(loads.get(1)!.load).toBeCloseTo(2 * own, 6);
    expect(loads.get(2)!.check.util).toBe(0);
    expect(loads.get(1)!.check.util).toBeGreaterThan(1); // a 7-day slab cannot carry a wet slab above unaided
  });

  it('back-propping carries loads down two levels to a propped slab', () => {
    const own = 56.25 * SLAB_LOAD_KPA;
    const loads = slabLoads([
      slab({ id: 1, level: 1, ageDays: 14, propsOnIt: [2] }),
      slab({ id: 2, level: 2, ageDays: 7, propped: true, propsOnIt: [3] }),
      slab({ id: 3, level: 3, ageDays: 0, propped: true }),
    ]);
    expect(loads.get(1)!.load).toBeCloseTo(3 * own, 6);
  });
});
