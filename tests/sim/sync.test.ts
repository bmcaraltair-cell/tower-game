import { beforeAll, describe, expect, it } from 'vitest';
import { Physics } from '../../src/sim/physics';
import { Sync } from '../../src/sim/sync';
import { Structure } from '../../src/build/structure';
import { foundationSlot, slotsFor, type Grid } from '../../src/build/slots';
import { ELEMENTS } from '../../src/build/catalog';

const grid: Grid = { nx: 1, nz: 1, bay: 3, storey: 3, levels: 3, origin: [0, 0, 0], mode: 'frame' };

function placeKey(s: Structure, kind: string, key: string) {
  const slot = slotsFor(kind, grid, s).find((x) => x.key === key);
  if (!slot) throw new Error(`no slot ${key}`);
  return s.place(kind, slot, 0);
}

/** foundation + two stacked steel columns at node (0, ·, 0) */
function columnStack() {
  const s = new Structure(grid);
  s.place('foundation', foundationSlot(grid, 0, 0), 0);
  const lower = placeKey(s, 'steel-column', 'col:0,0,0');
  const upper = placeKey(s, 'steel-column', 'col:0,1,0');
  return { s, lower, upper };
}

let ready = false;
beforeAll(async () => {
  await Physics.create(); // loads the WASM once
  ready = true;
});

describe('physics + structure sync', () => {
  it('when the bottom column fails, the column it carried becomes dynamic and falls', async () => {
    expect(ready).toBe(true);
    const ph = await Physics.create();
    const { s, lower, upper } = columnStack();
    const sync = new Sync(s, ph);
    sync.rebuild();
    expect(ph.dynamicCount()).toBe(0);
    const y0 = ph.pose(upper.id)!.p[1];
    const went = sync.fail([lower.id]);
    expect(went.sort()).toEqual([lower.id, upper.id].sort());
    expect(s.byId(upper.id)!.state).toBe('dynamic');
    expect(ph.dynamicCount()).toBe(2);
    for (let i = 0; i < 120; i++) ph.step();
    expect(y0 - ph.pose(upper.id)!.p[1]).toBeGreaterThan(1);
  });

  it('intact frame members hold their pose (kinematic) while stepping', async () => {
    const ph = await Physics.create();
    const { s, upper } = columnStack();
    new Sync(s, ph).rebuild();
    const before = ph.pose(upper.id)!.p;
    for (let i = 0; i < 60; i++) ph.step();
    expect(ph.pose(upper.id)!.p).toEqual(before);
  });

  it('rebuild is a reconcile: removed elements lose their bodies, live ones keep their state', async () => {
    const ph = await Physics.create();
    const { s, lower, upper } = columnStack();
    const sync = new Sync(s, ph);
    sync.rebuild();
    sync.fail([lower.id]);
    for (let i = 0; i < 30; i++) ph.step();
    const mid = ph.pose(upper.id)!.p;
    sync.rebuild();
    expect(ph.pose(upper.id)!.p).toEqual(mid);
    s.remove(upper.id);
    sync.rebuild();
    expect(ph.pose(upper.id)).toBeUndefined();
  });

  it('is deterministic: the same scripted sequence gives the same hash', async () => {
    const run = async () => {
      const ph = await Physics.create();
      const { s, lower } = columnStack();
      const sync = new Sync(s, ph);
      sync.rebuild();
      for (let i = 0; i < 10; i++) ph.step();
      sync.fail([lower.id]);
      for (let i = 0; i < 200; i++) ph.step();
      return ph.hash();
    };
    const a = await run();
    const b = await run();
    expect(a).toBe(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it('applyDisplacements moves kinematic members by the scaled nodal displacements', async () => {
    const ph = await Physics.create();
    const { s, upper } = columnStack();
    const sync = new Sync(s, ph);
    sync.rebuild();
    const { model, nodeOf } = s.toFrame();
    const u = new Float64Array(model.nodes.length * 6);
    const top = nodeOf.get('0,2,0')!;
    const mid = nodeOf.get('0,1,0')!;
    u[top * 6] = 0.02; // 20 mm sway at the top
    u[mid * 6] = 0.01;
    const before = ph.pose(upper.id)!.p;
    sync.applyDisplacements(u, nodeOf, 10, [0, 0, 0]);
    ph.step();
    const after = ph.pose(upper.id)!.p;
    expect(after[0] - before[0]).toBeCloseTo(0.15, 3); // mean of 0.1 and 0.2
    sync.applyDisplacements(new Float64Array(u.length), nodeOf, 10, [0.05, 0, 0]);
    ph.step();
    expect(ph.pose(upper.id)!.p[0] - before[0]).toBeCloseTo(0.05, 3); // ground moves everything
  });

  it('caps live debris at 400 dynamic bodies and freezes debris once it settles', async () => {
    const ph = await Physics.create();
    const def = ELEMENTS['stone-block'];
    for (let n = 0; n < 500; n++) {
      const x = (n % 25) * 0.8 - 10;
      const z = Math.floor(n / 25) * 0.8 - 8;
      ph.addElement(n + 1, def, { p: [x, 0.31 + (n % 3) * 0.7, z], yaw: 0, tilt: 0, length: 0.6 }, 'kinematic');
    }
    for (let n = 0; n < 500; n++) {
      ph.makeDynamic(n + 1);
      expect(ph.dynamicCount()).toBeLessThanOrEqual(400);
    }
    let max = 0;
    for (let i = 0; i < 600; i++) {
      ph.step();
      max = Math.max(max, ph.dynamicCount());
    }
    expect(max).toBeLessThanOrEqual(400);
    expect(ph.dynamicCount()).toBe(0);
  });
});
