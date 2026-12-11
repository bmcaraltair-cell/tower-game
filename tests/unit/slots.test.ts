import { describe, expect, it } from 'vitest';
import { archSlots, nodePos, slotsFor, type Grid, type StructureView } from '../../src/build/slots';

const frame: Grid = { nx: 1, nz: 1, bay: 6, storey: 3.6, levels: 3, origin: [0, 0, 0], mode: 'frame' };

/** Fake structure: occupied slot keys; nodes supported at ground or on top of a column. */
function view(keys: string[], kinds: Record<string, string> = {}): StructureView {
  const set = new Set(keys);
  return {
    has: (k) => set.has(k),
    kindAt: (k) => kinds[k],
    supportedNode: (n) => {
      const [i, k, j] = n.split(',').map(Number);
      return k === 0 || set.has(`col:${i},${k - 1},${j}`);
    },
  };
}

describe('slots', () => {
  it('nodePos maps grid indices to metres', () => {
    expect(nodePos(frame, '1,2,0')).toEqual([6, 7.2, 0]);
  });

  it('an empty site with foundations offers 4 columns and no beams', () => {
    const s = view([]);
    expect(slotsFor('steel-column', frame, s)).toHaveLength(4);
    expect(slotsFor('steel-beam', frame, s)).toHaveLength(0);
  });

  it('two front columns open one beam', () => {
    const s = view(['col:0,0,0', 'col:1,0,0']);
    const beams = slotsFor('steel-beam', frame, s);
    expect(beams.map((b) => b.key)).toEqual(['beam:0,1,0>1,1,0']);
    expect(beams[0].length).toBeCloseTo(6);
    expect(slotsFor('steel-column', frame, s).map((c) => c.key)).toContain('col:0,1,0');
  });

  it('a slab needs all four edge beams', () => {
    const cols = ['col:0,0,0', 'col:1,0,0', 'col:0,0,1', 'col:1,0,1'];
    const three = ['beam:0,1,0>1,1,0', 'beam:0,1,1>1,1,1', 'beam:0,1,0>0,1,1'];
    expect(slotsFor('steel-deck', frame, view([...cols, ...three]))).toHaveLength(0);
    const four = [...three, 'beam:1,1,0>1,1,1'];
    const slabs = slotsFor('steel-deck', frame, view([...cols, ...four]));
    expect(slabs.map((x) => x.key)).toEqual(['slab:0,1,0']);
    expect(slabs[0].requires).toHaveLength(4);
  });

  it('braces need both columns of a face and come as two diagonals', () => {
    const s = view(['col:0,0,0', 'col:1,0,0']);
    const braces = slotsFor('steel-brace', frame, s);
    expect(braces.map((b) => b.key).sort()).toEqual(['brace:0,0,0>1,1,0', 'brace:1,0,0>0,1,0']);
    expect(braces[0].length).toBeCloseTo(Math.hypot(6, 3.6));
  });

  it('occupied slots are not offered again', () => {
    const keys = slotsFor('steel-column', frame, view(['col:0,0,0'])).map((c) => c.key);
    expect(keys).not.toContain('col:0,0,0');
    expect(keys).toContain('col:0,1,0'); // the placed column opens the storey above
    expect(keys).toHaveLength(4);
  });

  it('arch slots: 9 pieces, keystone needs both neighbours, springers need nothing', () => {
    const g: Grid = { nx: 6, nz: 0, bay: 1, storey: 0.6, levels: 12, origin: [0, 0, 0], mode: 'masonry' };
    const a = archSlots('1,3,0', '5,3,0', g, 9);
    expect(a).toHaveLength(9);
    const key = a.find((x) => x.kind === 'keystone')!;
    expect(key.requires).toHaveLength(2);
    expect(a[0].requires).toEqual([]);
    expect(a[8].requires).toEqual([]);
    expect(a[1].requires).toEqual([a[0].key]);
    // keystone sits at the crown: radius 2 above the springing line
    expect(key.pos[1]).toBeCloseTo(3 * 0.6 + 2, 6);
    // extra slots are filtered by their requirements
    expect(slotsFor('voussoir', g, view([]), a).map((x) => x.key)).toEqual([a[0].key, a[8].key]);
    expect(slotsFor('keystone', g, view(a.filter((x) => x.kind !== 'keystone').map((x) => x.key)), a)).toHaveLength(1);
  });

  it('concrete mode: a slab needs formwork, formwork needs props', () => {
    const g: Grid = { ...frame, bay: 7.5, storey: 3.2, mode: 'concrete' };
    const cols = ['col:0,0,0', 'col:1,0,0', 'col:0,0,1', 'col:1,0,1'];
    expect(slotsFor('rc-slab', g, view(cols))).toHaveLength(0);
    expect(slotsFor('formwork', g, view(cols))).toHaveLength(0);
    expect(slotsFor('prop', g, view(cols)).map((x) => x.key)).toEqual(['prop:0,1,0']);
    expect(slotsFor('formwork', g, view([...cols, 'prop:0,1,0'])).map((x) => x.key)).toEqual(['form:0,1,0']);
    expect(slotsFor('rc-slab', g, view([...cols, 'prop:0,1,0', 'form:0,1,0'])).map((x) => x.key)).toEqual(['slab:0,1,0']);
  });

  it('masonry: blocks stack on support, lintels need posts at both ends', () => {
    const g: Grid = { nx: 4, nz: 0, bay: 1, storey: 0.6, levels: 10, origin: [0, 0, 0], mode: 'masonry' };
    const kinds = { '0,0,0': 'stone-block', '3,0,0': 'stone-block' };
    const s: StructureView = {
      has: (k) => k === 'block:0,0,0' || k === 'block:3,0,0',
      kindAt: (k) => (kinds as Record<string, string>)[k],
      supportedNode: (n) => n.split(',')[1] === '0' || n === '0,1,0' || n === '3,1,0',
    };
    expect(slotsFor('stone-block', g, s).map((x) => x.key)).toContain('block:0,1,0');
    const lintels = slotsFor('stone-lintel-3', g, s);
    expect(lintels.map((x) => x.key)).toEqual(['lintel:0,1,0>3,1,0']);
    expect(lintels[0].length).toBeCloseTo(3.6);
    expect(slotsFor('stone-lintel-2', g, s)).toHaveLength(0);
  });
});
