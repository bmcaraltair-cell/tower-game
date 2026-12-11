import { describe, expect, it } from 'vitest';
import { ELEMENTS } from '../../src/build/catalog';
import { clashes, hangOffset, landCheck, nearestSlot, payloadCentre, SLING } from '../../src/game/rigging';
import type { Slot } from '../../src/types';

const col = ELEMENTS['steel-column'];
const beam = ELEMENTS['steel-beam'];
const vertical = { yaw: 0, tilt: Math.PI / 2, length: 3.6 };
const along = { yaw: 0, tilt: 0, length: 6 };
const slot = (pos: [number, number, number], key = 's'): Slot => ({ kind: 'steel-column', key, a: '0,0,0', pos, yaw: 0, tilt: Math.PI / 2, length: 3.6, requires: [] });

describe('rigging', () => {
  it('a column hangs vertically: its centre is half its length plus the sling below the hook', () => {
    expect(hangOffset(col, vertical)).toBeCloseTo(1.8 + SLING, 6);
    const c = payloadCentre([1, 10, 2], col, vertical);
    expect(c[0]).toBe(1);
    expect(c[1]).toBeCloseTo(10 - 1.8 - SLING, 6);
  });

  it('a beam hangs level: its centre is half its depth plus the sling below the hook', () => {
    expect(hangOffset(beam, along)).toBeCloseTo(0.15 + SLING, 6);
  });

  it('lands within 0.4 m horizontally, 0.35 m vertically and below 0.6 m/s', () => {
    const s = slot([0, 1.8, 0]);
    expect(landCheck([0.39, 1.8 + 0.34, 0], s, 0.59).ok).toBe(true);
    expect(landCheck([0.41, 1.8, 0], s, 0.1).ok).toBe(false);
    expect(landCheck([0, 1.8 - 0.36, 0], s, 0.1).ok).toBe(false);
    expect(landCheck([0, 1.8, 0], s, 0.61).ok).toBe(false);
    const r = landCheck([0.3, 2.0, 0.4], s, 0.2);
    expect(r.dh).toBeCloseTo(0.5, 6);
    expect(r.dv).toBeCloseTo(0.2, 6);
  });

  it('flags a clash when the payload passes through intact structure', () => {
    const standing = [{ def: col, pos: [0, 1.8, 0] as [number, number, number], o: vertical }];
    // a beam swung through the column's mid-height
    expect(clashes(beam, [0, 1.8, 0], along, standing)).toBe(true);
    // the same beam well clear of it
    expect(clashes(beam, [0, 6, 5], along, standing)).toBe(false);
  });

  it('does not call a beam framing into its columns a clash', () => {
    const standing = [
      { def: col, pos: [0, 1.8, 0] as [number, number, number], o: vertical },
      { def: col, pos: [6, 1.8, 0] as [number, number, number], o: vertical },
    ];
    expect(clashes(beam, [3, 3.6 - 0.15, 0], along, standing)).toBe(false);
  });

  it('picks the slot nearest the payload', () => {
    const slots = [slot([0, 1.8, 0], 'a'), slot([6, 1.8, 0], 'b'), slot([6, 1.8, 6], 'c')];
    expect(nearestSlot(slots, [5, 3, 1])?.key).toBe('b');
    expect(nearestSlot([], [0, 0, 0])).toBeNull();
  });
});
