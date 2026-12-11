import type { ElementDef } from '../build/catalog';
import { qRotate, qYawTilt } from '../sim/quat';
import type { Slot, Vec3 } from '../types';

/** Landing tolerances: horizontal and vertical offset from the slot (m) and hook speed (m/s). */
export const LAND_H = 0.4;
export const LAND_V = 0.35;
export const LAND_SPEED = 0.6;
/** chain sling length between the hook block and the top of the piece (m) */
export const SLING = 0.6;
/**
 * Members framing into each other overlap a little at their ends, so an overlap only counts as a clash when it is deeper,
 * on every axis, than the smaller of 0.24 m and 60% of the thinner of the two members on that axis.
 */
const FRAMING_OVERLAP = 0.24;

export interface Orient { yaw: number; tilt: number; length: number }

/** Half extents of an element's oriented box projected on the world axes. */
function halfExtents(def: ElementDef, o: Orient): Vec3 {
  const q = qYawTilt(o.yaw, o.tilt);
  const ax = qRotate(q, [1, 0, 0]);
  const ay = qRotate(q, [0, 1, 0]);
  const az = qRotate(q, [0, 0, 1]);
  const h = [o.length / 2, def.size[1] / 2, def.size[2] / 2];
  return [0, 1, 2].map((c) => Math.abs(ax[c]) * h[0] + Math.abs(ay[c]) * h[1] + Math.abs(az[c]) * h[2]) as Vec3;
}

/** How far the piece's centre hangs below the hook block. */
export function hangOffset(def: ElementDef, o: Orient): number {
  return halfExtents(def, o)[1] + SLING;
}

export function payloadCentre(bob: Vec3, def: ElementDef, o: Orient): Vec3 {
  return [bob[0], bob[1] - hangOffset(def, o), bob[2]];
}

export interface LandCheck { ok: boolean; dh: number; dv: number; speed: number }

export function landCheck(centre: Vec3, slot: Slot, speed: number): LandCheck {
  const dh = Math.hypot(centre[0] - slot.pos[0], centre[2] - slot.pos[2]);
  const dv = Math.abs(centre[1] - slot.pos[1]);
  return { ok: dh <= LAND_H && dv <= LAND_V && speed < LAND_SPEED, dh, dv, speed };
}

export interface Body { def: ElementDef; pos: Vec3; o: Orient }

/** Does the payload's box overlap any standing element's box (beyond the framing overlap allowance)? */
export function clashes(def: ElementDef, centre: Vec3, o: Orient, others: Body[]): boolean {
  const a = halfExtents(def, o);
  return others.some((b) => {
    const e = halfExtents(b.def, b.o);
    for (let c = 0; c < 3; c++) {
      const overlap = a[c] + e[c] - Math.abs(centre[c] - b.pos[c]);
      if (overlap <= Math.min(FRAMING_OVERLAP, 1.2 * Math.min(a[c], e[c]))) return false;
    }
    return true;
  });
}

export function nearestSlot(slots: Slot[], centre: Vec3): Slot | null {
  let best: Slot | null = null;
  let bd = Infinity;
  for (const s of slots) {
    const d = Math.hypot(s.pos[0] - centre[0], (s.pos[1] - centre[1]) * 0.5, s.pos[2] - centre[2]);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}
