import { beforeAll, describe, expect, it } from 'vitest';
import { Physics } from '../../src/sim/physics';
import { Sync } from '../../src/sim/sync';
import { Structure } from '../../src/build/structure';
import { foundationSlot, slotsFor, type Grid } from '../../src/build/slots';
import { utilColor } from '../../src/render/stress';
import { collapse, evaluate, memberLabel, settle } from '../../src/game/engineering';

beforeAll(async () => {
  await Physics.create();
});

function frame(nx: number) {
  const grid: Grid = { nx, nz: 0, bay: 6, storey: 3.6, levels: 3, origin: [0, 0, 0], mode: 'frame' };
  const s = new Structure(grid);
  for (let i = 0; i <= nx; i++) s.place('foundation', foundationSlot(grid, i, 0), -1);
  const put = (kind: string, key: string) => {
    const slot = slotsFor(kind, grid, s).find((x) => x.key === key);
    if (!slot) throw new Error(`no slot ${key}`);
    return s.place(kind, slot, 0);
  };
  return { s, put };
}

describe('stress colours', () => {
  it('runs blue → amber → red with utilisation', () => {
    expect(utilColor(0.2)).toBe(0x3d7bd9);
    expect(utilColor(0.5)).toBe(0x3d7bd9);
    expect(utilColor(0.8)).toBe(0xf0a020);
    expect(utilColor(1.2)).toBe(0xe03c31);
    const mid = utilColor(0.65);
    expect(mid).not.toBe(0x3d7bd9);
    expect(mid).not.toBe(0xf0a020);
    expect((mid >> 16) & 0xff).toBeGreaterThan(0x3d);
    expect((mid >> 16) & 0xff).toBeLessThan(0xf0);
  });
});

describe('explainable failure', () => {
  it('an overloaded beam fails in bending while the columns that still pass stay up', async () => {
    const ph = await Physics.create();
    const { s, put } = frame(1);
    const c1 = put('steel-column', 'col:0,0,0');
    const c2 = put('steel-column', 'col:1,0,0');
    const beam = put('steel-beam', 'beam:0,1,0>1,1,0');
    const sync = new Sync(s, ph);
    sync.rebuild();
    const before = evaluate(s, []);
    expect(before.util.get(beam.id)!.util).toBeLessThan(1);
    // 60 kN/m on a 6 m IPE300: M_Ed = 270 kNm > M_Rd ≈ 223 kNm
    const out = settle(s, sync, [], { extraUdl: new Map([[beam.id, 60]]) });
    expect(out.failures.map((f) => f.id)).toEqual([beam.id]);
    expect(out.failures[0].check.governing).toBe('bending');
    expect(out.failures[0].text).toMatch(/^Beam B1-1 failed in bending: M_Ed \d+ kNm > M_Rd \d+ kNm$/);
    expect(s.byId(beam.id)!.state).toBe('dynamic');
    expect(s.byId(c1.id)!.state).toBe('intact');
    expect(s.byId(c2.id)!.state).toBe('intact');
    expect(out.state.lastFailure?.id).toBe(beam.id);
    // and it comes down rather than staying wedged between the column heads
    const y0 = ph.pose(beam.id)!.p[1];
    for (let i = 0; i < 120; i++) ph.step();
    expect(y0 - ph.pose(beam.id)!.p[1]).toBeGreaterThan(1);
  });

  it('progressive collapse: losing a column drops what it carried', async () => {
    const ph = await Physics.create();
    const { s, put } = frame(2);
    const a = put('steel-column', 'col:0,0,0');
    const b = put('steel-column', 'col:1,0,0');
    const c = put('steel-column', 'col:2,0,0');
    const ab = put('steel-beam', 'beam:0,1,0>1,1,0');
    const bc = put('steel-beam', 'beam:1,1,0>2,1,0');
    const above = put('steel-column', 'col:1,1,0');
    const sync = new Sync(s, ph);
    sync.rebuild();
    expect(settle(s, sync, []).failures).toEqual([]);
    const went = collapse(s, sync, [b.id], []);
    for (const p of [b, ab, bc, above]) expect(s.byId(p.id)!.state).toBe('dynamic');
    for (const p of [a, c]) expect(s.byId(p.id)!.state).toBe('intact');
    expect(went.map((f) => f.id)).toContain(above.id);
  });

  it('a lone pinned post during erection is held by temporary bracing, not failed', async () => {
    const grid: Grid = { nx: 1, nz: 1, bay: 3, storey: 3, levels: 3, origin: [0, 0, 0], mode: 'frame' };
    const s = new Structure(grid);
    s.place('foundation', foundationSlot(grid, 0, 0), -1);
    const post = s.place('timber-post', slotsFor('timber-post', grid, s).find((x) => x.key === 'col:0,0,0')!, 0);
    const st = evaluate(s, []);
    expect(st.mechanism).toContain(post.id);
    expect(st.util.get(post.id)!.governing).toBe('stability');
    expect(st.util.get(post.id)!.util).toBeLessThan(1);
    const ph = await Physics.create();
    const sync = new Sync(s, ph);
    sync.rebuild();
    expect(settle(s, sync, []).failures).toEqual([]);
    expect(settle(s, sync, [], { failMechanisms: true }).failures.map((f) => f.id)).toEqual([post.id]);
  });

  it('never hands NaN to the checks: an empty site evaluates to nothing', () => {
    const { s } = frame(1);
    const st = evaluate(s, []);
    expect(st.util.size).toBe(0);
  });

  it('labels members by type, level and order', () => {
    const { s, put } = frame(2);
    const c1 = put('steel-column', 'col:0,0,0');
    const c2 = put('steel-column', 'col:1,0,0');
    put('steel-column', 'col:2,0,0');
    const b1 = put('steel-beam', 'beam:0,1,0>1,1,0');
    const up = put('steel-column', 'col:1,1,0');
    expect(memberLabel(s, c1)).toBe('C1-1');
    expect(memberLabel(s, c2)).toBe('C1-2');
    expect(memberLabel(s, b1)).toBe('B1-1');
    expect(memberLabel(s, up)).toBe('C2-1');
  });
});
