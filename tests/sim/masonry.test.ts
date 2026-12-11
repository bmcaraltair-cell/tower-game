import { beforeAll, describe, expect, it } from 'vitest';
import { CHAPTERS, chapter, placeKey, siteFor } from '../../src/game/chapters';
import { evaluate, settle } from '../../src/game/engineering';
import { ELEMENTS } from '../../src/build/catalog';
import { slotsFor } from '../../src/build/slots';
import { Physics } from '../../src/sim/physics';
import { CRACK_LOSS, Sync } from '../../src/sim/sync';
import type { Vec3 } from '../../src/types';

beforeAll(async () => {
  await Physics.create();
});

const steps = (ph: Physics, n: number) => {
  for (let i = 0; i < n; i++) ph.step();
};

/** C2 built up to its arch (piers + ring), optionally without the keystone; returns the voussoir ids. */
async function arch(withKeystone: boolean) {
  const site = siteFor(chapter('c2'));
  const s = site.structure;
  for (const key of site.chapterDef!.solution) {
    if (!key.startsWith('arch:') && !(key.startsWith('block:') && Number(key.split(',')[1]) < 4)) continue;
    if (!withKeystone && site.extraSlots.find((x) => x.key === key)?.kind === 'keystone') continue;
    placeKey(site, key, 0);
  }
  const ph = await Physics.create();
  const sync = new Sync(s, ph);
  sync.rebuild();
  steps(ph, 60);
  const ring = s.intact().filter((p) => ELEMENTS[p.kind].role === 'voussoir').map((p) => p.id);
  const at = new Map(ring.map((id) => [id, ph.pose(id)!.p]));
  const centering = s.intact().find((p) => p.kind === 'centering')!;
  s.remove(centering.id);
  sync.rebuild();
  steps(ph, 300);
  const moved = ring.map((id) => {
    const a = at.get(id)!;
    const b: Vec3 = ph.pose(id)!.p;
    return { drop: a[1] - b[1], dist: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) };
  });
  return { ring, moved };
}

describe('masonry chapters', () => {
  it('a complete arch stands on thrust alone once the centering is struck', async () => {
    const { ring, moved } = await arch(true);
    expect(ring.length).toBe(9);
    for (const m of moved) expect(m.dist).toBeLessThan(0.05);
  });

  it('without its keystone the crown slumps when the centering is struck, far past the 5 cm strike limit', async () => {
    const { ring, moved } = await arch(false);
    expect(ring.length).toBe(8);
    // the two crown voussoirs slide in until they jam against each other (a sagging three-hinged ring)
    expect(moved.filter((m) => m.drop > 0.3).length).toBeGreaterThanOrEqual(2);
  });

  it('an overloaded 3 m lintel cracks into two falling halves', async () => {
    const site = siteFor(chapter('c1'));
    const s = site.structure;
    for (const key of ['block:0,0,0', 'block:0,1,0', 'block:5,0,0', 'block:5,1,0', 'lintel:0,2,0>5,2,0']) placeKey(site, key, 0);
    // a course of blocks along the middle of the lintel: loads mid-span instead of over the supports
    for (const i of [1, 2, 3, 4]) placeKey(site, `block:${i},3,0`, 0);
    const lintel = s.intact().find((p) => p.kind === 'stone-lintel-3')!;
    const ph = await Physics.create();
    const sync = new Sync(s, ph);
    sync.rebuild();
    const out = settle(s, sync, []);
    expect(out.failures[0].id).toBe(lintel.id);
    expect(out.failures[0].text).toMatch(/^Lintel L2-1 cracked at the soffit: M_Ed/);
    expect(s.byId(lintel.id)!.state).toBe('removed');
    expect(ph.has(lintel.id)).toBe(false);
    const halves = [...sync.pieces.keys()];
    expect(halves.length).toBe(2);
    for (const id of halves) {
      expect(ph.isDynamic(id)).toBe(true);
      expect(sync.pieces.get(id)!.length).toBeCloseTo(lintel.slot.length / 2 - CRACK_LOSS, 6);
    }
    const y0 = halves.map((id) => ph.pose(id)!.p[1]);
    steps(ph, 90);
    halves.forEach((id, i) => expect(ph.pose(id)!.p[1]).toBeLessThan(y0[i] - 0.3));
  });

  it("every chapter's solution builds through valid slots, reaches its target and passes its checks", () => {
    for (const ch of CHAPTERS) {
      const site = siteFor(ch);
      for (const key of ch.solution) placeKey(site, key, 0);
      expect(site.structure.height(), ch.id).toBeGreaterThanOrEqual(ch.brief.targetHeight - 1e-9);
      const st = evaluate(site.structure, []);
      for (const [id, c] of st.util) expect(c.util, `${ch.id} element ${id}: ${c.text}`).toBeLessThanOrEqual(1);
    }
  });

  it('blocks are not offered where they would cut into the arch ring', () => {
    const site = siteFor(chapter('c2'));
    for (const key of site.chapterDef!.solution) if (key.startsWith('block:') && Number(key.split(',')[1]) < 4) placeKey(site, key, 0);
    const keys = slotsFor('stone-block', site.grid, site.structure, site.extraSlots).map((x) => x.key);
    expect(keys).toContain('block:0,4,0');
    expect(keys).toContain('block:7,4,0');
    expect(keys).not.toContain('block:1,4,0');
    expect(keys).not.toContain('block:6,4,0');
    const lintels = ['stone-lintel-2', 'stone-lintel-3', 'stone-lintel-4'].flatMap((k) => slotsFor(k, site.grid, site.structure, site.extraSlots));
    expect(lintels.filter((x) => x.key.includes(',4,'))).toEqual([]);
  });
});
