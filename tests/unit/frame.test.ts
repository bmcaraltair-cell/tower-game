import { describe, expect, it } from 'vitest';
import { FrameModel, type FMember, type FNode } from '../../src/eng/frame';

const E = 210e6;
const G = 81e6;
const I = 8.356e-5;
const A = 5.38e-3;
const J = 20.1e-8;

// Planar helpers: the structure lives in the global X–Y plane, so out-of-plane dofs (uz, rx, ry) are restrained.
const PLANAR = [false, false, true, true, true, false];
const FIXED = [true, true, true, true, true, true];
const PIN = [true, true, true, true, true, false];

function mem(id: number, n1: number, n2: number, o: Partial<FMember> = {}): FMember {
  return { id, n1, n2, E, G, A, Iy: I, Iz: I, J, ...o };
}

describe('frame solver', () => {
  it('simply supported UDL gives wL²/8 at midspan', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: PIN },
      { id: 1, p: [6, 0, 0], support: [false, true, true, true, true, false] },
    ];
    const m = new FrameModel(nodes, [mem(0, 0, 1, { udl: [0, -10, 0] })]);
    const r = m.solve([]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const beam = r.members[0];
    // strong-axis (local y) moment for gravity load on a horizontal member
    expect(Math.abs(beam.My - (10 * 36) / 8) / 45).toBeLessThan(0.005);
    expect(Math.abs(beam.Vz)).toBeCloseTo(30, 6);
  });

  it('cantilever tip deflection is PL³/3EI', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: FIXED },
      { id: 1, p: [3, 0, 0], support: PLANAR },
    ];
    const m = new FrameModel(nodes, [mem(0, 0, 1)]);
    const r = m.solve([{ node: 1, F: [0, -10, 0] }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const expected = (10 * 27) / (3 * E * I);
    expect(Math.abs(Math.abs(r.u[6 + 1]) - expected) / expected).toBeLessThan(0.005);
    expect(r.members[0].My).toBeCloseTo(30, 6);
  });

  it('fixed portal with rigid beam sways (H/2)h³/(12EI)', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: FIXED },
      { id: 1, p: [6, 0, 0], support: FIXED },
      { id: 2, p: [0, 4, 0], support: PLANAR },
      { id: 3, p: [6, 4, 0], support: PLANAR },
    ];
    const members = [
      mem(0, 0, 2),
      mem(1, 1, 3),
      mem(2, 2, 3, { Iy: I * 1e4, Iz: I * 1e4, A: A * 1e4 }),
    ];
    const r = new FrameModel(nodes, members).solve([{ node: 2, F: [20, 0, 0] }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const expected = (10 * 64) / (12 * E * I);
    const nodeIndex = nodes.findIndex((n) => n.id === 2);
    expect(Math.abs(r.u[nodeIndex * 6] - expected) / expected).toBeLessThan(0.01);
  });

  it('pinned portal is a mechanism', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: PIN },
      { id: 1, p: [6, 0, 0], support: PIN },
      { id: 2, p: [0, 4, 0], support: PLANAR },
      { id: 3, p: [6, 4, 0], support: PLANAR },
    ];
    const members = [mem(0, 0, 2), mem(1, 1, 3), mem(2, 2, 3, { release1: true, release2: true })];
    const m = new FrameModel(nodes, members);
    const f = m.factor();
    expect(f.ok).toBe(false);
    const r = m.solve([{ node: 2, F: [20, 0, 0] }]);
    expect(r.ok).toBe(false);
  });

  it('braced portal carries H through the brace: |N| = H/cos θ', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: PIN },
      { id: 1, p: [6, 0, 0], support: PIN },
      { id: 2, p: [0, 4, 0], support: PLANAR },
      { id: 3, p: [6, 4, 0], support: PLANAR },
    ];
    const members = [
      mem(0, 0, 2),
      mem(1, 1, 3),
      mem(2, 2, 3, { release1: true, release2: true }),
      mem(3, 0, 3, { release1: true, release2: true }),
    ];
    const r = new FrameModel(nodes, members).solve([{ node: 2, F: [20, 0, 0] }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const cos = 6 / Math.hypot(6, 4);
    const brace = r.members.find((m) => m.id === 3)!;
    expect(Math.abs(Math.abs(brace.N) - 20 / cos) / (20 / cos)).toBeLessThan(0.01);
    expect(brace.N).toBeGreaterThan(0); // the brace is stretched: tension
    for (const v of r.u) expect(Number.isFinite(v)).toBe(true);
  });

  it('gravity bends a horizontal beam about its strong local y axis (Iy)', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: FIXED },
      { id: 1, p: [0, 0, 3], support: PLANAR.map((_, d) => d === 0 || d === 4 || d === 5) },
    ];
    // beam along global Z; Iz is 10x weaker than Iy
    const r = new FrameModel(nodes, [mem(0, 0, 1, { Iz: I / 10 })]).solve([{ node: 1, F: [0, -10, 0] }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const expected = (10 * 27) / (3 * E * I);
    expect(Math.abs(Math.abs(r.u[6 + 1]) - expected) / expected).toBeLessThan(0.005);
  });
  it('reports support reactions that balance the loads (cantilever: R = P, M = PL)', () => {
    const nodes: FNode[] = [
      { id: 0, p: [0, 0, 0], support: FIXED },
      { id: 1, p: [3, 0, 0], support: PLANAR },
    ];
    const m = new FrameModel(nodes, [mem(0, 0, 1, { udl: [0, -2, 0] })]);
    const r = m.solve([{ node: 1, F: [4, -10, 0] }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // base node: horizontal −4, vertical 10 + 2·3 = 16, moment about z = 10·3 + 2·3·1.5 = 39
    expect(r.reactions[0]).toBeCloseTo(-4, 6);
    expect(r.reactions[1]).toBeCloseTo(16, 6);
    expect(r.reactions[5]).toBeCloseTo(39, 6);
    // a free dof carries no reaction
    expect(r.reactions[6]).toBe(0);
    expect(r.reactions[7]).toBe(0);
  });
});
