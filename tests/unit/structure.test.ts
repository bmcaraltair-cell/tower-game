import { describe, expect, it } from 'vitest';
import { foundationSlot, slotsFor, type Grid } from '../../src/build/slots';
import { Structure } from '../../src/build/structure';

const g: Grid = { nx: 1, nz: 1, bay: 6, storey: 3.6, levels: 4, origin: [0, 0, 0], mode: 'frame' };

function placeFirst(s: Structure, kind: string, key: string) {
  const slot = slotsFor(kind, g, s).find((x) => x.key === key);
  if (!slot) throw new Error(`no slot ${key} for ${kind}`);
  return s.place(kind, slot, 0);
}

function portal(beamKind: string, colKind = 'steel-column') {
  const s = new Structure(g);
  s.place('foundation', foundationSlot(g, 0, 0), 0);
  s.place('foundation', foundationSlot(g, 1, 0), 0);
  const c1 = placeFirst(s, colKind, 'col:0,0,0');
  const c2 = placeFirst(s, colKind, 'col:1,0,0');
  const b = placeFirst(s, beamKind, 'beam:0,1,0>1,1,0');
  return { s, c1, c2, b };
}

describe('structure', () => {
  it('a fixed portal exports 4 nodes, 3 members and is stable', () => {
    const { s } = portal('steel-beam-mc');
    const f = s.toFrame();
    expect(f.model.nodes).toHaveLength(4);
    expect(f.model.members).toHaveLength(3);
    expect(f.model.factor().ok).toBe(true);
    const r = f.model.solve(f.loads);
    expect(r.ok).toBe(true);
  });

  it('a floating beam is not grounded and never reaches the solver', () => {
    const { s, c1, c2, b } = portal('steel-beam-mc');
    s.markDynamic([c1.id, c2.id]);
    expect(s.groundedIds().has(b.id)).toBe(false);
    const f = s.toFrame();
    expect(f.model.members).toHaveLength(0);
    expect(f.memberOf.size).toBe(0);
  });

  it('an all-pinned timber portal is a mechanism without NaN', () => {
    const { s } = portal('timber-beam', 'timber-post');
    const f = s.toFrame();
    expect(f.model.factor().ok).toBe(false);
    const r = f.model.solve(f.loads);
    expect(r.ok).toBe(false);
  });

  it('fixed-base steel columns with shear beams form a stable cantilever frame', () => {
    const s = new Structure(g);
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s.place('foundation', foundationSlot(g, i, j), 0);
    for (const k of ['col:0,0,0', 'col:1,0,0', 'col:0,0,1', 'col:1,0,1']) placeFirst(s, 'steel-column', k);
    for (const k of ['beam:0,1,0>1,1,0', 'beam:0,1,1>1,1,1', 'beam:0,1,0>0,1,1', 'beam:1,1,0>1,1,1']) placeFirst(s, 'steel-beam', k);
    const f = s.toFrame();
    expect(f.model.factor().ok).toBe(true); // fixed steel bases make it a cantilever frame
  });

  it('gfa counts intact slabs; height follows the columns', () => {
    const s = new Structure(g);
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s.place('foundation', foundationSlot(g, i, j), 0);
    for (const k of ['col:0,0,0', 'col:1,0,0', 'col:0,0,1', 'col:1,0,1']) placeFirst(s, 'steel-column', k);
    for (const k of ['beam:0,1,0>1,1,0', 'beam:0,1,1>1,1,1', 'beam:0,1,0>0,1,1', 'beam:1,1,0>1,1,1']) placeFirst(s, 'steel-beam', k);
    placeFirst(s, 'steel-deck', 'slab:0,1,0');
    expect(s.gfa()).toBeCloseTo(36);
    placeFirst(s, 'steel-column', 'col:0,1,0');
    expect(s.height()).toBeCloseTo(2 * 3.6);
    // slab load reaches the four edge beams as UDL
    const f = s.toFrame();
    const beams = f.model.members.filter((m) => m.udl && Math.abs(m.udl[1]) > 1);
    expect(beams.length).toBeGreaterThanOrEqual(4);
  });

  it('onChange fires and occupied slots are reported', () => {
    const s = new Structure(g);
    let n = 0;
    s.onChange(() => n++);
    const f = s.place('foundation', foundationSlot(g, 0, 0), 0);
    expect(n).toBe(1);
    expect(s.has('found:0,0,0')).toBe(true);
    expect(s.supportedNode('0,0,0')).toBe(true);
    expect(s.supportedNode('1,0,0')).toBe(false);
    s.remove(f.id);
    expect(s.has('found:0,0,0')).toBe(false);
    expect(n).toBe(2);
  });
});
