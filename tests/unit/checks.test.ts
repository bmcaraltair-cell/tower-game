import { describe, expect, it } from 'vitest';
import { DEFAULT_RATES, ELEMENTS, MATERIALS, SECTIONS } from '../../src/build/catalog';
import { checkMember } from '../../src/eng/checks';
import type { MemberResult } from '../../src/eng/frame';

const res = (o: Partial<MemberResult>): MemberResult => ({ id: 1, N: 0, Vy: 0, Vz: 0, T: 0, My: 0, Mz: 0, length: 4, ...o });

describe('member checks', () => {
  it('steel column buckling about the weak axis', () => {
    const s = SECTIONS['col-200'];
    // Hand calc (EC3 curve b, α = 0.34): iz = √(Iz/A); λ̄ = (L/iz)/(π√(E/fy)); φ = ½(1+α(λ̄−0.2)+λ̄²); χ = 1/(φ+√(φ²−λ̄²))
    const fy = 355e3;
    const iz = Math.sqrt(s.Iz / s.A);
    const lam = 4 / iz / (Math.PI * Math.sqrt(210e6 / fy));
    const phi = 0.5 * (1 + 0.34 * (lam - 0.2) + lam * lam);
    const chi = 1 / (phi + Math.sqrt(phi * phi - lam * lam));
    const c = checkMember(ELEMENTS['steel-column'], res({ N: -1000, length: 4 }));
    const expected = 1000 / (chi * s.A * fy);
    expect(Math.abs(c.util - expected) / expected).toBeLessThan(0.02);
    expect(c.governing).toBe('buckling');
  });

  it('beam bending reports the governing text', () => {
    const c = checkMember(ELEMENTS['steel-beam'], res({ My: 250, length: 6 }));
    expect(c.util).toBeGreaterThan(1);
    expect(c.governing).toBe('bending');
    expect(c.text).toMatch(/M_Ed 250 kNm > M_Rd \d+ kNm/);
  });

  it('timber beam 150x300 with a small moment is fine', () => {
    const c = checkMember(ELEMENTS['timber-beam'], res({ My: 10, length: 3 }));
    expect(c.util).toBeLessThan(1);
  });

  it('shear connection capacity governs a heavily sheared shear-connected beam', () => {
    const c = checkMember(ELEMENTS['steel-beam'], res({ Vz: 400, length: 6 }));
    expect(c.governing).toBe('connection');
    expect(c.util).toBeGreaterThan(1);
  });

  it('elements without frame action are stable', () => {
    expect(checkMember(ELEMENTS['stone-block'], res({})).governing).toBe('stable');
  });

  it('catalogue sanity', () => {
    for (const [kind, def] of Object.entries(ELEMENTS)) {
      expect(def.kind).toBe(kind);
      expect(MATERIALS[def.material]).toBeDefined();
      if (def.role === 'column' || def.role === 'beam' || def.role === 'brace') expect(SECTIONS[def.section ?? '']).toBeDefined();
      expect(DEFAULT_RATES[def.boq.rateKey]).toBeGreaterThan(0);
    }
  });
});
