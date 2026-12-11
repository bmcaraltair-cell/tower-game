import { ELEMENTS } from '../build/catalog';
import type { CheckResult } from '../eng/checks';
import type { View } from './scene';

const BLUE = 0x3d7bd9;
const AMBER = 0xf0a020;
const RED = 0xe03c31;
/** members held only by erection bracing (a mechanism without it) */
export const UNSTABLE = 0x8e5bd0;

function mix(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 0xff) + (((b >> s) & 0xff) - ((a >> s) & 0xff)) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Utilisation colour: blue up to 0.5, blending to amber at 0.8 and to red at 1.0 and above. */
export function utilColor(u: number): number {
  if (!(u > 0.5)) return BLUE;
  if (u < 0.8) return mix(BLUE, AMBER, (u - 0.5) / 0.3);
  if (u < 1) return mix(AMBER, RED, (u - 0.8) / 0.2);
  return RED;
}

/** Tints every checked member by its utilisation (on) or restores material colours (off). */
export function applyStress(view: View, util: Map<number, CheckResult>, on: boolean): void {
  for (const id of view.ids()) {
    const r = util.get(id);
    const def = view.defOf(id);
    const checked = r && def && !def.temporary && ELEMENTS[def.kind] && r.governing !== 'stable';
    view.setTint(id, on && checked ? (r.governing === 'stability' && r.util < 1 ? UNSTABLE : utilColor(r.util)) : null);
  }
}
