import { describe, expect, it } from 'vitest';
import { Clock } from '../../src/game/clock';

describe('site clock', () => {
  it('clamps a long frame (tab was in the background) to 0.1 s', () => {
    const c = new Clock(6);
    expect(c.tick(5)).toBe(0.1);
    expect(c.tick(0.016)).toBeCloseTo(0.016, 9);
  });

  it('ignores negative or NaN frame times', () => {
    const c = new Clock(6);
    expect(c.tick(-1)).toBe(0);
    expect(c.tick(Number.NaN)).toBe(0);
    expect(c.day()).toBe(0);
  });

  it('advances one site day every 6 s of play', () => {
    const c = new Clock(6);
    for (let i = 0; i < 60; i++) c.tick(0.1);
    expect(c.day()).toBeCloseTo(1, 6);
  });

  it('does not tick or advance the day while paused', () => {
    const c = new Clock(6);
    c.tick(0.1);
    const d = c.day();
    c.pause();
    expect(c.paused).toBe(true);
    expect(c.tick(0.05)).toBe(0);
    expect(c.day()).toBe(d);
    c.resume();
    expect(c.tick(0.05)).toBeCloseTo(0.05, 9);
  });

  it('skipDay adds exactly one day', () => {
    const c = new Clock(6);
    c.tick(0.1);
    const d = c.day();
    c.skipDay();
    expect(c.day()).toBeCloseTo(d + 1, 9);
  });
});
