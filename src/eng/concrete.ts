import type { CheckResult } from './checks';

/** Self-weight of a 250 mm slab (0.25 m × 25 kN/m³) plus 1.5 kPa construction load. */
export const SLAB_LOAD_KPA = 0.25 * 25 + 1.5;
/** Design bending capacity of the mature slab, kNm per metre width. */
export const SLAB_MRD28 = 120;

/** CEB-FIP strength gain, s = 0.38: β(t) = exp(s(1 − √(28/t))); 0 while wet (t ≤ 0.5 d); 1 from 28 d. */
export function strengthRatio(ageDays: number): number {
  if (ageDays <= 0.5) return 0;
  if (ageDays >= 28) return 1;
  return Math.exp(0.38 * (1 - Math.sqrt(28 / ageDays)));
}

export interface SlabState {
  id: number;
  level: number;
  /** m between permanent supports */
  span: number;
  area: number;
  ageDays: number;
  propped: boolean;
  /** ids of slabs whose props stand on this slab */
  propsOnIt: number[];
}

/**
 * Load path through props: a propped slab hands its own load plus everything its props collect down to
 * the slab (or ground) under its props. An unpropped slab spans between permanent supports and is
 * checked in bending against its strength at its current age: M_Ed = w L²/10 per metre width.
 */
export function slabLoads(slabs: SlabState[]): Map<number, { load: number; check: CheckResult }> {
  const byId = new Map(slabs.map((s) => [s.id, s]));
  const memo = new Map<number, number>();
  const visiting = new Set<number>();
  const load = (s: SlabState): number => {
    const cached = memo.get(s.id);
    if (cached !== undefined) return cached;
    if (visiting.has(s.id)) return 0; // malformed cyclic data: ignore the loop rather than recurse forever
    visiting.add(s.id);
    let total = s.area * SLAB_LOAD_KPA;
    for (const id of s.propsOnIt) {
      const above = byId.get(id);
      if (above?.propped) total += load(above);
    }
    visiting.delete(s.id);
    memo.set(s.id, total);
    return total;
  };

  const out = new Map<number, { load: number; check: CheckResult }>();
  for (const s of slabs) {
    const total = load(s);
    if (s.propped) {
      out.set(s.id, { load: total, check: { util: 0, governing: 'stable', text: 'Propped: load passes to the props below' } });
      continue;
    }
    const w = s.area > 0 ? total / s.area : 0;
    const MEd = (w * s.span * s.span) / 10;
    const ratio = strengthRatio(s.ageDays);
    const MRd = SLAB_MRD28 * ratio;
    const util = MRd > 0 ? MEd / MRd : MEd > 0 ? 99 : 0;
    const day = Math.floor(s.ageDays);
    out.set(s.id, {
      load: total,
      check: {
        util,
        governing: ratio < 1 ? 'early-age' : 'span',
        text: `M_Ed ${Math.round(MEd)} kNm/m ${util > 1 ? '>' : '≤'} M_Rd ${Math.round(MRd)} kNm/m at day ${day}`,
      },
    });
  }
  return out;
}
