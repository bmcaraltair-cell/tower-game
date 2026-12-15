import { beforeAll, describe, expect, it } from 'vitest';
import { Physics } from '../../src/sim/physics';
import { Ragdoll } from '../../src/sim/ragdoll';
import { Crew } from '../../src/sim/crew';
import { Structure } from '../../src/build/structure';
import { foundationSlot, slotsFor, type Grid } from '../../src/build/slots';
import { Sync } from '../../src/sim/sync';
import { ELEMENTS } from '../../src/build/catalog';
import { chapter, placeKey, siteFor } from '../../src/game/chapters';

const dt = 1 / 60;
beforeAll(async () => {
  await Physics.create();
});

function run(ph: Physics, r: Ragdoll, seconds: number) {
  for (let i = 0; i < seconds * 60; i++) {
    ph.step();
    r.tick(dt);
  }
}

describe('ragdoll', () => {
  it('has 11 bodies weighing 80 kg', async () => {
    const ph = await Physics.create();
    const r = new Ragdoll(ph, [0, 0, 0], [0, 0, 0]);
    expect(r.bodies).toBe(11);
    expect(r.mass()).toBeCloseTo(80, 1);
  });

  it('dropped from 5 m it comes to rest on the ground within 6 s', async () => {
    const ph = await Physics.create();
    const r = new Ragdoll(ph, [0, 5, 0], [0.5, 0, 0]);
    let restedAt = -1;
    for (let i = 0; i < 6 * 60 && restedAt < 0; i++) {
      ph.step();
      r.tick(dt);
      if (r.atRest()) restedAt = i * dt;
    }
    expect(restedAt).toBeGreaterThan(0);
    expect(r.pelvis()[1]).toBeLessThan(0.5);
  });

  it('on a 1.8 m lanyard anchored at (0, 5, 0) it dangles instead of hitting the ground', async () => {
    const ph = await Physics.create();
    const r = new Ragdoll(ph, [0.4, 5, 0], [0.8, 0, 0]);
    r.attachLanyard([0, 5, 0], 1.8);
    run(ph, r, 6);
    const y = r.pelvis()[1];
    expect(y).toBeGreaterThanOrEqual(2.5);
    expect(y).toBeLessThanOrEqual(3.6);
  });

  it('is deterministic: the same drop twice ends in the same place', async () => {
    const drop = async () => {
      const ph = await Physics.create();
      const r = new Ragdoll(ph, [0, 4, 0], [1, 0, 0.3]);
      run(ph, r, 3);
      return r.pelvis();
    };
    expect(await drop()).toEqual(await drop());
  });

  it('dispose removes every body it made', async () => {
    const ph = await Physics.create();
    const before = ph.world.bodies.len();
    const r = new Ragdoll(ph, [0, 1, 0], [0, 0, 0]);
    r.attachLanyard([0, 3, 0], 1.8);
    r.dispose();
    expect(ph.world.bodies.len()).toBe(before);
  });
});

describe('crew', () => {
  it('a worker whose floor fails goes ragdoll, rests, gets up and logs an incident', async () => {
    const ph = await Physics.create();
    const grid: Grid = { nx: 1, nz: 1, bay: 3, storey: 3, levels: 3, origin: [0, 0, 0], mode: 'frame' };
    const s = new Structure(grid);
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s.place('foundation', foundationSlot(grid, i, j), -1);
    const put = (kind: string) => slotsFor(kind, grid, s).forEach((sl) => s.place(kind, sl, 0));
    put('timber-post');
    put('timber-beam');
    put('timber-deck');
    const sync = new Sync(s, ph);
    sync.rebuild();
    const crew = new Crew(ph, s, 1, 7);
    const w = crew.workers[0];
    crew.placeOn(0, [1.5, 3, 1.5]);
    for (let i = 0; i < 60; i++) {
      ph.step();
      crew.update(dt);
    }
    expect(w.state).not.toBe('ragdoll');
    expect(w.pos[1]).toBeGreaterThan(2.9);
    const deck = s.intact().find((p) => p.kind === 'timber-deck')!;
    sync.fail([deck.id]);
    const seen = new Set<string>();
    for (let i = 0; i < 12 * 60; i++) {
      ph.step();
      crew.update(dt);
      seen.add(w.state);
    }
    expect(seen.has('ragdoll')).toBe(true);
    expect(seen.has('getup')).toBe(true);
    expect(crew.incidents).toBe(1);
    expect(['idle', 'walk']).toContain(w.state);
  });

  it('a worker clips on to an empty hook lowered beside them and steps off onto the floor above', async () => {
    const ph = await Physics.create();
    const grid: Grid = { nx: 1, nz: 1, bay: 3, storey: 3, levels: 3, origin: [0, 0, 0], mode: 'frame' };
    const s = new Structure(grid);
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s.place('foundation', foundationSlot(grid, i, j), -1);
    const put = (kind: string) => slotsFor(kind, grid, s).forEach((sl) => s.place(kind, sl, 0));
    put('timber-post');
    put('timber-beam');
    put('timber-deck');
    new Sync(s, ph).rebuild();
    const crew = new Crew(ph, s, 1, 3);
    const w = crew.workers[0];
    crew.placeOn(0, [-2, 0, 1.5]);
    const hook = { bob: [-1.7, 1.6, 1.5] as [number, number, number], loaded: false, speed: 0 };
    crew.hook = () => hook;
    const tick = (n: number) => {
      for (let i = 0; i < n; i++) {
        ph.step();
        crew.update(dt);
      }
    };
    tick(30);
    expect(w.state).toBe('ride');
    // hoist and travel over the deck, then lower until the rider's feet are just above it
    hook.bob = [1.5, 8, 1.5];
    tick(60);
    expect(w.state).toBe('ride');
    expect(w.pos[1]).toBeGreaterThan(5);
    hook.bob = [1.5, 3 + 0.1 + 0.3 + 1.2, 1.5];
    tick(150);
    expect(w.state).not.toBe('ride');
    expect(w.state).not.toBe('ragdoll');
    tick(60);
    expect(w.pos[1]).toBeGreaterThan(2.9);
    expect(w.pos[1]).toBeLessThan(3.5);
    expect(crew.incidents).toBe(0);
  });

  it('workers walking the yard stay on the ground, not sunk into it', async () => {
    const ph = await Physics.create();
    const s = new Structure({ nx: 2, nz: 2, bay: 3, storey: 3, levels: 2, origin: [0, 0, 0], mode: 'frame' });
    const crew = new Crew(ph, s, 3, 9);
    let worst = 0;
    for (let i = 0; i < 180; i++) {
      ph.step();
      crew.update(dt);
      for (const w of crew.workers) worst = Math.max(worst, Math.abs(w.pos[1]));
    }
    expect(worst).toBeLessThan(0.03);
  });

  it('a stone resting against a worker leaves them standing; one dropped on them knocks them down', async () => {
    const ph = await Physics.create();
    const s = new Structure({ nx: 2, nz: 0, bay: 0.6, storey: 0.6, levels: 4, origin: [0, 0, 0], mode: 'masonry' });
    const crew = new Crew(ph, s, 1, 5);
    const w = crew.workers[0];
    crew.placeOn(0, [0, 0, 0]);
    // a 550 kg block shoved hard against the worker's side
    ph.addElement(900, ELEMENTS['stone-block'], { p: [0.52, 0.3, 0], yaw: 0, tilt: 0, length: 0.6 }, 'dynamic');
    ph.body(900)!.setLinvel({ x: -0.3, y: 0, z: 0 }, true);
    for (let i = 0; i < 40; i++) {
      ph.step();
      crew.update(dt);
      crew.workers[0].timer = 5; // keep them standing still
    }
    expect(w.state).not.toBe('ragdoll');
    expect(Math.abs(w.pos[1])).toBeLessThan(0.03); // standing on the ground, not sunk into it
    ph.addElement(901, ELEMENTS['stone-block'], { p: [w.pos[0], 4.5, w.pos[2]], yaw: 0, tilt: 0, length: 0.6 }, 'dynamic');
    let down = false;
    for (let i = 0; i < 90 && !down; i++) {
      ph.step();
      crew.update(dt);
      down = w.state === 'ragdoll';
    }
    expect(down).toBe(true);
  });

  it('a worker who wedges on the foot of a wall brace is not taken for one falling off an edge', async () => {
    const site = siteFor(chapter('c3'));
    site.chapterDef!.solution.slice(0, 13).forEach((e) => placeKey(site, e, 0)); // storey 1: posts, plates, braces, floor
    const ph = await Physics.create();
    new Sync(site.structure, ph).rebuild();
    const crew = new Crew(ph, site.structure, 1, 5);
    const w = crew.workers[0];
    // walking along the face of the j = 1 wall, past where its brace comes down to the ground
    crew.placeOn(0, [2.3, 0, 2.68]);
    for (let i = 0; i < 300; i++) {
      ph.step();
      if (w.state === 'idle' || w.state === 'walk') {
        w.state = 'walk';
        w.target = [3.16, 0, 4.79];
        w.timer = 10;
      }
      crew.update(dt);
    }
    expect(crew.incidents).toBe(0);
    expect(w.state).not.toBe('ragdoll');
    expect(w.pos[1]).toBeLessThan(0.3);
  });

  it('strong ground shaking knocks standing workers down', async () => {
    const ph = await Physics.create();
    const s = new Structure({ nx: 1, nz: 1, bay: 3, storey: 3, levels: 3, origin: [0, 0, 0], mode: 'frame' });
    const crew = new Crew(ph, s, 3, 11);
    for (let i = 0; i < 30; i++) {
      ph.step();
      crew.update(dt);
    }
    crew.groundAccel = 3.5;
    ph.step();
    crew.update(dt);
    expect(crew.workers.every((w) => w.state === 'ragdoll')).toBe(true);
  });
});
