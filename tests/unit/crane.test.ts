import { describe, expect, it } from 'vitest';
import { stepPendulum, type Pend } from '../../src/sim/pendulum';
import { Crane } from '../../src/sim/crane';

const G = 9.81;
const dt = 1 / 60;

describe('hook pendulum', () => {
  it('swings with the period of a simple pendulum, 2π√(L/g)', () => {
    const L = 10;
    let p: Pend = { ax: 0.05, az: 0, vx: 0, vz: 0 };
    const crossings: number[] = [];
    let prev = p.ax;
    for (let i = 1; i <= 60 * 30; i++) {
      p = stepPendulum(p, L, [0, 0], [0, 0], 0, dt);
      if (prev > 0 && p.ax <= 0) crossings.push(i * dt);
      prev = p.ax;
    }
    const period = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1);
    const expected = 2 * Math.PI * Math.sqrt(L / G);
    expect(Math.abs(period - expected) / expected).toBeLessThan(0.02);
  });

  it('a steadied hook (damping 0.25) loses more than 80% of its swing in 10 s', () => {
    let p: Pend = { ax: 0.1, az: 0.05, vx: 0, vz: 0 };
    let peak = 0;
    for (let i = 0; i < 600; i++) {
      p = stepPendulum(p, 10, [0, 0], [0, 0], 0.25, dt);
      if (i >= 540) peak = Math.max(peak, Math.hypot(p.ax, p.az));
    }
    expect(peak).toBeLessThan(0.2 * Math.hypot(0.1, 0.05));
  });

  it('a sudden trolley acceleration sets the hook swinging', () => {
    let p: Pend = { ax: 0, az: 0, vx: 0, vz: 0 };
    for (let i = 0; i < 30; i++) p = stepPendulum(p, 10, [3, 0], [0, 0], 0.02, dt);
    expect(Math.abs(p.ax)).toBeGreaterThan(0.01);
    expect(p.ax).toBeLessThan(0); // the bob lags behind the trolley
  });
});

describe('crane', () => {
  const spec = { base: [0, 0, 0] as [number, number, number], jib: 30, minRadius: 3, mastHeight: 20 };

  it('clamps a target beyond the jib to the jib length', () => {
    const c = new Crane(spec);
    c.target(100, 0);
    for (let i = 0; i < 60 * 40; i++) c.update(dt, [0, 0]);
    expect(c.state.radius).toBeCloseTo(30, 3);
    expect(c.hookPos()[0]).toBeCloseTo(30, 2);
  });

  it('clamps a target inside the mast to the minimum radius', () => {
    const c = new Crane(spec);
    c.target(0.5, 0);
    for (let i = 0; i < 60 * 20; i++) c.update(dt, [0, 0]);
    expect(c.state.radius).toBeCloseTo(3, 3);
  });

  it('respects the slew and trolley speed limits', () => {
    const c = new Crane(spec);
    let maxSlewRate = 0;
    let maxTrolley = 0;
    let s0 = c.state.slew;
    let r0 = c.state.radius;
    c.target(-20, -20);
    for (let i = 0; i < 60 * 20; i++) {
      c.update(dt, [0, 0]);
      maxSlewRate = Math.max(maxSlewRate, Math.abs(c.state.slew - s0) / dt);
      maxTrolley = Math.max(maxTrolley, Math.abs(c.state.radius - r0) / dt);
      s0 = c.state.slew;
      r0 = c.state.radius;
    }
    expect(maxSlewRate).toBeLessThanOrEqual((30 * Math.PI) / 180 + 1e-6);
    expect(maxTrolley).toBeLessThanOrEqual(4 + 1e-6);
    expect(c.hookPos()[0]).toBeCloseTo(-20, 1);
    expect(c.hookPos()[2]).toBeCloseTo(-20, 1);
  });

  it('hoists at 3 m/s and the bob hangs below the hook top', () => {
    const c = new Crane(spec);
    const L0 = c.state.hook;
    c.hoist(-1);
    for (let i = 0; i < 60; i++) c.update(dt, [0, 0]);
    expect(c.state.hook - L0).toBeCloseTo(3, 1);
    c.hoist(0);
    expect(c.bobPos()[1]).toBeCloseTo(c.hookPos()[1] - c.state.hook, 1);
  });

  it('settles: the bob comes to rest when there is no input', () => {
    const c = new Crane(spec);
    c.target(25, 5);
    for (let i = 0; i < 60 * 60; i++) c.update(dt, [0, 0]);
    expect(c.bobSpeed()).toBeLessThan(0.05);
  });

  it('wind pushes the hanging bob downwind', () => {
    const c = new Crane(spec);
    for (let i = 0; i < 60 * 30; i++) c.update(dt, [1, 0]);
    expect(c.bobPos()[0]).toBeGreaterThan(c.hookPos()[0]);
  });

  it('climbTo raises the mast at least 8 m above the given height', () => {
    const c = new Crane(spec);
    c.climbTo(30);
    expect(c.hookPos()[1]).toBeGreaterThanOrEqual(38);
    c.climbTo(10);
    expect(c.hookPos()[1]).toBeGreaterThanOrEqual(38); // never lowers
  });
});

describe('crane hook height control', () => {
  it('ropeTo pays rope out or in at hoist speed and holds there', () => {
    const c = new Crane({ base: [0, 0, 0], jib: 30, minRadius: 3, mastHeight: 20 });
    c.ropeTo(8);
    for (let i = 0; i < 30; i++) c.update(dt, [0, 0]);
    expect(c.state.hook).toBeCloseTo(6.5, 1); // 5 m + 3 m/s × 0.5 s
    for (let i = 0; i < 60; i++) c.update(dt, [0, 0]);
    expect(c.state.hook).toBeCloseTo(8, 6);
    c.ropeTo(null);
    c.hoist(1);
    for (let i = 0; i < 60; i++) c.update(dt, [0, 0]);
    expect(c.state.hook).toBeCloseTo(5, 1);
  });

  it('manual hoisting cancels an automatic rope target', () => {
    const c = new Crane({ base: [0, 0, 0], jib: 30, minRadius: 3, mastHeight: 20 });
    c.ropeTo(15);
    c.hoist(1);
    for (let i = 0; i < 30; i++) c.update(dt, [0, 0]);
    expect(c.state.hook).toBeLessThan(5);
  });
});
