import { ELEMENTS, SECTIONS } from '../build/catalog';
import type { Placed } from '../types';

export type BoqSection = 'Substructure' | 'Frame' | 'Upper floors' | 'Temporary works' | 'Plant & labour';
export interface BoqLine { ref: string; section: BoqSection; description: string; unit: string; qty: number; rate: number; amount: number }
export interface Boq { lines: BoqLine[]; subtotal: number; prelims: number; contingency: number; total: number; gfa: number; costPerM2: number }
export interface SiteLog { lifts: number; propDays: number; placed: Placed[]; lengths: Map<number, number> }

export const PRELIMS = 0.12;
export const CONTINGENCY = 0.05;
const SECTION_ORDER: BoqSection[] = ['Substructure', 'Frame', 'Upper floors', 'Temporary works', 'Plant & labour'];
const REBAR_RATIO: Record<string, { ref: string; ratio: number; section: BoqSection; description: string }> = {
  'rc-column': { ref: 'C11', ratio: 0.2, section: 'Frame', description: 'Reinforcement to columns, cut, bent and fixed' },
  'rc-slab': { ref: 'C21', ratio: 0.12, section: 'Upper floors', description: 'Reinforcement to slabs, cut, bent and fixed' },
};
const CONNECTIONS: Record<string, { ref: string; rateKey: string; description: string }> = {
  pinned: { ref: 'F30', rateKey: 'conn-shear', description: 'Bolted shear connections' },
  moment: { ref: 'F31', rateKey: 'conn-moment', description: 'Bolted moment connections' },
  pegged: { ref: 'F32', rateKey: 'conn-pegged', description: 'Pegged mortise-and-tenon joints' },
};

function sectionOf(kind: string): BoqSection {
  const def = ELEMENTS[kind];
  if (def.role === 'foundation') return 'Substructure';
  if (def.temporary || def.role === 'temporary' || def.role === 'protection') return 'Temporary works';
  if (def.role === 'slab') return 'Upper floors';
  return 'Frame';
}

/** Measures everything that was bought and erected (struck temporary works and collapsed members included). */
export function takeoff(log: SiteLog, gfa: number, rates: Record<string, number>): Boq {
  const lines = new Map<string, BoqLine>();
  const add = (ref: string, section: BoqSection, description: string, unit: string, rateKey: string, qty: number) => {
    if (qty <= 0) return;
    const rate = rates[rateKey] ?? 0;
    const l = lines.get(ref) ?? { ref, section, description, unit, qty: 0, rate, amount: 0 };
    l.qty += qty;
    l.amount = l.qty * l.rate;
    lines.set(ref, l);
  };
  let labour = 0;
  for (const p of log.placed) {
    const def = ELEMENTS[p.kind];
    if (!def) continue;
    const L = log.lengths.get(p.id) ?? p.slot.length;
    const section = sectionOf(p.kind);
    add(def.boq.ref, section, def.boq.description, def.boq.unit, def.boq.rateKey, def.boq.qty(def, L));
    labour += def.labourHrs;
    const rebar = REBAR_RATIO[p.kind];
    if (rebar) add(rebar.ref, rebar.section, rebar.description, 't', 'rebar', def.boq.qty(def, L) * rebar.ratio);
    if (p.kind === 'rc-column') {
      const s = SECTIONS[def.section!];
      add('C12', 'Frame', 'Formwork to columns', 'm²', 'formwork-column', 2 * (s.h + s.b) * L);
    }
    const conn = CONNECTIONS[def.connection];
    if (conn && (def.role === 'beam' || def.role === 'brace')) add(conn.ref, 'Frame', conn.description, 'nr', conn.rateKey, 2);
  }
  const prop = ELEMENTS.prop.boq;
  add(prop.ref, 'Temporary works', prop.description, prop.unit, prop.rateKey, log.propDays);
  add('P10', 'Plant & labour', 'Tower crane, operated', 'hr', 'crane', log.lifts * 0.25);
  add('P20', 'Plant & labour', 'Site labour gang', 'hr', 'labour', labour);

  const sorted = [...lines.values()].sort(
    (a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section) || a.ref.localeCompare(b.ref),
  );
  const subtotal = sorted.reduce((s, l) => s + l.amount, 0);
  const prelims = subtotal * PRELIMS;
  const contingency = (subtotal + prelims) * CONTINGENCY;
  const total = subtotal + prelims + contingency;
  return { lines: sorted, subtotal, prelims, contingency, total, gfa, costPerM2: gfa > 0 ? total / gfa : 0 };
}

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function boqCsv(b: Boq, currency: string): string {
  const rows = [['Ref', 'Section', 'Description', 'Unit', 'Qty', `Rate (${currency})`, `Amount (${currency})`].join(',')];
  for (const l of b.lines) rows.push([l.ref, l.section, l.description, l.unit, l.qty.toFixed(3), l.rate.toFixed(2), l.amount.toFixed(2)].map(cell).join(','));
  const summary: [string, number][] = [
    ['Subtotal', b.subtotal],
    [`Preliminaries ${PRELIMS * 100}%`, b.prelims],
    [`Contingency ${CONTINGENCY * 100}%`, b.contingency],
    ['TOTAL', b.total],
    ['GFA (m²)', b.gfa],
    ['Cost per m² GFA', b.costPerM2],
  ];
  for (const [label, v] of summary) rows.push(['', '', cell(label), '', '', '', v.toFixed(2)].join(','));
  return rows.join('\n') + '\n';
}
