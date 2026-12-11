import { MATERIALS } from '../build/catalog';
import type { CheckResult } from './checks';

/**
 * Simply supported stone lintel under self-weight plus point loads (blocks standing on it).
 * Stone is weak in tension, so the soffit cracks when M_Ed > ft,d · bh²/6.
 */
export function checkLintel(span: number, section: { b: number; h: number }, pointLoads: { x: number; P: number }[]): CheckResult {
  const stone = MATERIALS.stone;
  const w = section.b * section.h * stone.density;
  const loads = pointLoads.filter((p) => p.x >= 0 && p.x <= span);
  const R1 = (w * span) / 2 + loads.reduce((s, p) => s + (p.P * (span - p.x)) / span, 0);
  const moment = (x: number) => R1 * x - (w * x * x) / 2 - loads.reduce((s, p) => s + (x > p.x ? p.P * (x - p.x) : 0), 0);
  const xs = [...Array.from({ length: 201 }, (_, i) => (span * i) / 200), ...loads.map((p) => p.x)];
  const MEd = Math.max(...xs.map((x) => Math.abs(moment(x))));
  const MRd = stone.ft * ((section.b * section.h * section.h) / 6);
  const util = MEd / MRd;
  return { util, governing: 'span', text: `M_Ed ${MEd.toFixed(1)} kNm ${util > 1 ? '>' : '≤'} M_Rd ${MRd.toFixed(1)} kNm` };
}
