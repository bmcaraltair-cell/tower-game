import { describe, expect, it } from 'vitest';
import { DEFAULT_RATES } from '../../src/build/catalog';
import { boqCsv, takeoff, type Boq, type SiteLog } from '../../src/game/takeoff';
import type { Placed } from '../../src/types';

const el = (id: number, kind: string, length: number): Placed => ({
  id, kind, state: 'intact', placedAt: 0,
  slot: { kind, key: `${kind}:${id}`, a: '0,0,0', pos: [0, 0, 0], yaw: 0, length, requires: [] },
});

describe('bill of quantities', () => {
  const log: SiteLog = {
    lifts: 6,
    propDays: 0,
    placed: [el(1, 'steel-column', 4), el(2, 'steel-column', 4), el(3, 'steel-beam', 6)],
    lengths: new Map(),
  };

  it('measures a hand-calculated steel portal', () => {
    const b = takeoff(log, 0, DEFAULT_RATES);
    const line = (ref: string) => b.lines.find((l) => l.ref === ref)!;
    expect(line('F20').qty).toBeCloseTo(78.1e-4 * 4 * 7.85 * 2, 9); // columns, t
    expect(line('F21').qty).toBeCloseTo(53.8e-4 * 6 * 7.85, 9); // beam, t
    expect(line('F30').qty).toBe(2); // two shear connections
    expect(line('P10').qty).toBeCloseTo(1.5, 9); // 6 lifts × 0.25 h
    expect(line('P20').qty).toBeCloseTo(6, 9); // 2 + 2 + 2 labour hours
    expect(line('F20').amount).toBeCloseTo(line('F20').qty * 3800, 9);
    expect(b.total).toBeCloseTo(b.subtotal * 1.12 * 1.05, 2);
    expect(b.prelims).toBeCloseTo(b.subtotal * 0.12, 6);
    expect(b.costPerM2).toBe(0);
  });

  it('cost per m² GFA divides the total', () => {
    const b = takeoff(log, 36, DEFAULT_RATES);
    expect(b.costPerM2).toBeCloseTo(b.total / 36, 9);
  });

  it('concrete adds reinforcement and column formwork; props are charged by the day', () => {
    const b = takeoff({ lifts: 0, propDays: 40, placed: [el(1, 'rc-column', 3.2), el(2, 'rc-slab', 7.5)], lengths: new Map() }, 56.25, DEFAULT_RATES);
    const line = (ref: string) => b.lines.find((l) => l.ref === ref)!;
    expect(line('C11').qty).toBeCloseTo(0.16 * 3.2 * 0.2, 9);
    expect(line('C21').qty).toBeCloseTo(7.5 * 7.5 * 0.25 * 0.12, 9);
    expect(line('C12').qty).toBeCloseTo(4 * 0.4 * 3.2, 9);
    expect(line('T30').qty).toBe(40);
    expect(line('T30').section).toBe('Temporary works');
  });

  it('edited rates flow through', () => {
    const b = takeoff(log, 0, { ...DEFAULT_RATES, steel: 5000 });
    expect(b.lines.find((l) => l.ref === 'F20')!.rate).toBe(5000);
  });

  it('CSV has a header, escapes quotes and ends with totals', () => {
    const b: Boq = {
      lines: [{ ref: 'X1', section: 'Frame', description: 'Beam "A", primary', unit: 'nr', qty: 1, rate: 10, amount: 10 }],
      subtotal: 10, prelims: 1.2, contingency: 0.56, total: 11.76, gfa: 0, costPerM2: 0,
    };
    const csv = boqCsv(b, '$').trim().split('\n');
    expect(csv[0]).toBe('Ref,Section,Description,Unit,Qty,Rate ($),Amount ($)');
    expect(csv[1]).toContain('"Beam ""A"", primary"');
    expect(csv.some((r) => r.startsWith(',,TOTAL') && r.endsWith('11.76'))).toBe(true);
  });
});
