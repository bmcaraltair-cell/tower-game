import type { Connection, Material, Role, Vec3 } from '../types';

/**
 * Material, section and element catalogue. Units: kPa, kN/m³, m, m², m⁴, m³.
 * Values are generic and simplified (not tied to one design code). Design strengths already
 * include the partial factors (and kmod for timber).
 */
export interface MaterialDef {
  E: number; G: number;
  /** kN/m³ */
  density: number;
  /** design bending/tension strength, kPa (already ÷γM, ×kmod) */
  fy: number;
  /** design compression strength, kPa */
  fc: number;
  /** design shear strength, kPa */
  fv: number;
  /** design tension strength, kPa */
  ft: number;
  /** characteristic strength used for slenderness, kPa */
  fk: number;
  /** stiffness used for slenderness (E0.05 for timber), kPa */
  Ebuck: number;
  friction: number;
  color: number;
}

export interface SectionDef {
  A: number; Iy: number; Iz: number; J: number; Wy: number; Wz: number;
  /** shear area (includes the 1.5 peak factor for rectangles) */
  Av: number;
  h: number; b: number;
  /** imperfection factor for the buckling curve */
  curveAlpha: number;
}

export type BoqUnit = 'm³' | 't' | 'm²' | 'nr' | 'm' | 'nr·day' | 'item';
export interface BoqRule {
  ref: string;
  description: string;
  unit: BoqUnit;
  rateKey: string;
  qty: (el: ElementDef, length: number) => number;
}

export interface ElementDef {
  kind: string;
  label: string;
  material: Material;
  role: Role;
  section?: string;
  /** x = length axis for linear members, y = depth, z = width */
  size: Vec3;
  connection: Connection;
  connCapacity?: { V: number; M?: number };
  temporary?: boolean;
  labourHrs: number;
  boq: BoqRule;
}

const timberKmodGamma = 0.9 / 1.3;

export const MATERIALS: Record<Material, MaterialDef> = {
  steel: { E: 210e6, G: 81e6, density: 78.5, fy: 355e3, fc: 355e3, fv: 355e3 / Math.sqrt(3), ft: 355e3, fk: 355e3, Ebuck: 210e6, friction: 0.45, color: 0x3f6f8f },
  timber: {
    E: 11e6, G: 0.69e6, density: 4.2,
    fy: 24e3 * timberKmodGamma, fc: 21e3 * timberKmodGamma, fv: 4e3 * timberKmodGamma, ft: 14.5e3 * timberKmodGamma,
    fk: 21e3, Ebuck: 7.4e6, friction: 0.55, color: 0xc89b62,
  },
  // RC treated as an equivalent homogeneous section: fy is an equivalent bending strength of a reinforced section.
  concrete: { E: 33e6, G: 13.75e6, density: 25, fy: 18e3, fc: (0.85 * 30e3) / 1.5, fv: 1.2e3, ft: 2.9e3 / 1.5, fk: 30e3, Ebuck: 33e6, friction: 0.6, color: 0xb9b4aa },
  stone: { E: 30e6, G: 12e6, density: 25, fy: 1.5e3 / 3, fc: 30e3 / 3, fv: 1.0e3 / 3, ft: 1.5e3 / 3, fk: 30e3, Ebuck: 30e6, friction: 0.7, color: 0xd8cbb0 },
};

function rect(h: number, b: number, curveAlpha: number): SectionDef {
  const a = Math.max(h, b);
  const c = Math.min(h, b);
  const J = a * c ** 3 * (1 / 3 - 0.21 * (c / a) * (1 - c ** 4 / (12 * a ** 4)));
  return { A: h * b, Iy: (b * h ** 3) / 12, Iz: (h * b ** 3) / 12, J, Wy: (b * h * h) / 6, Wz: (h * b * b) / 6, Av: (h * b) / 1.5, h, b, curveAlpha };
}

export const SECTIONS: Record<string, SectionDef> = {
  'col-200': { A: 78.1e-4, Iy: 5696e-8, Iz: 2003e-8, J: 59.3e-8, Wy: 642.5e-6, Wz: 305.8e-6, Av: 0.6 * 78.1e-4, h: 0.2, b: 0.2, curveAlpha: 0.34 },
  'beam-300': { A: 53.8e-4, Iy: 8356e-8, Iz: 604e-8, J: 20.1e-8, Wy: 628e-6, Wz: 125e-6, Av: 0.6 * 53.8e-4, h: 0.3, b: 0.15, curveAlpha: 0.34 },
  'chs-89': { A: 13.2e-4, Iy: 116e-8, Iz: 116e-8, J: 232e-8, Wy: 35e-6, Wz: 35e-6, Av: (2 / Math.PI) * 13.2e-4, h: 0.089, b: 0.089, curveAlpha: 0.21 },
  'tim-200': rect(0.2, 0.2, 0.2),
  'tim-150x300': rect(0.3, 0.15, 0.2),
  'tim-100': rect(0.1, 0.1, 0.2),
  'rc-400': rect(0.4, 0.4, 0.49),
};

const vol = (el: ElementDef, L: number) => {
  const s = el.section ? SECTIONS[el.section] : undefined;
  return s ? s.A * L : el.size[1] * el.size[2] * L;
};
const tonnes = (el: ElementDef, L: number) => vol(el, L) * 7.85;
const area = (_el: ElementDef, L: number) => L * L;
const one = () => 1;
const zero = () => 0;
const length = (_el: ElementDef, L: number) => L;

type Def = Omit<ElementDef, 'kind'>;
const defs: Record<string, Def> = {
  foundation: { label: 'Pad foundation', material: 'concrete', role: 'foundation', size: [1.6, 0.6, 1.6], connection: 'none', labourHrs: 4,
    boq: { ref: 'S10', description: 'Pad foundations, in-situ concrete C30/37', unit: 'm³', rateKey: 'concrete', qty: (el) => el.size[0] * el.size[1] * el.size[2] } },
  'stone-block': { label: 'Stone block', material: 'stone', role: 'block', size: [0.6, 0.6, 0.6], connection: 'none', labourHrs: 0.6,
    boq: { ref: 'M10', description: 'Dressed limestone masonry blocks', unit: 'm³', rateKey: 'stone', qty: (el) => el.size[0] * el.size[1] * el.size[2] } },
  'stone-lintel-2': { label: 'Stone lintel 2 m', material: 'stone', role: 'lintel', size: [2, 0.6, 0.6], connection: 'none', labourHrs: 1.5,
    boq: { ref: 'M20', description: 'Limestone lintels', unit: 'm³', rateKey: 'stone', qty: vol } },
  'stone-lintel-3': { label: 'Stone lintel 3 m', material: 'stone', role: 'lintel', size: [3, 0.6, 0.6], connection: 'none', labourHrs: 2,
    boq: { ref: 'M20', description: 'Limestone lintels', unit: 'm³', rateKey: 'stone', qty: vol } },
  'stone-lintel-4': { label: 'Stone lintel 4 m', material: 'stone', role: 'lintel', size: [4, 0.6, 0.6], connection: 'none', labourHrs: 2.5,
    boq: { ref: 'M20', description: 'Limestone lintels', unit: 'm³', rateKey: 'stone', qty: vol } },
  voussoir: { label: 'Voussoir', material: 'stone', role: 'voussoir', size: [0.6, 0.6, 0.6], connection: 'none', labourHrs: 1.2,
    boq: { ref: 'M30', description: 'Arch voussoirs, cut to template', unit: 'm³', rateKey: 'stone', qty: (el) => el.size[0] * el.size[1] * el.size[2] } },
  keystone: { label: 'Keystone', material: 'stone', role: 'voussoir', size: [0.6, 0.6, 0.6], connection: 'none', labourHrs: 1.5,
    boq: { ref: 'M30', description: 'Arch voussoirs, cut to template', unit: 'm³', rateKey: 'stone', qty: (el) => el.size[0] * el.size[1] * el.size[2] } },
  centering: { label: 'Timber centering', material: 'timber', role: 'temporary', size: [4, 2, 0.6], connection: 'none', temporary: true, labourHrs: 6,
    boq: { ref: 'T10', description: 'Timber centering to arch, erect and strike', unit: 'item', rateKey: 'centering', qty: one } },
  'timber-post': { label: 'Timber post 200×200', material: 'timber', role: 'column', section: 'tim-200', size: [3, 0.2, 0.2], connection: 'pegged', connCapacity: { V: 12 }, labourHrs: 1.5,
    boq: { ref: 'F10', description: 'C24 structural timber posts 200×200', unit: 'm³', rateKey: 'timber', qty: vol } },
  'timber-beam': { label: 'Timber beam 150×300', material: 'timber', role: 'beam', section: 'tim-150x300', size: [3, 0.3, 0.15], connection: 'pegged', connCapacity: { V: 12 }, labourHrs: 1.5,
    boq: { ref: 'F11', description: 'C24 structural timber beams 150×300', unit: 'm³', rateKey: 'timber', qty: vol } },
  'timber-brace': { label: 'Timber brace 100×100', material: 'timber', role: 'brace', section: 'tim-100', size: [4.2, 0.1, 0.1], connection: 'pegged', connCapacity: { V: 12 }, labourHrs: 1,
    boq: { ref: 'F12', description: 'C24 timber braces 100×100', unit: 'm³', rateKey: 'timber', qty: vol } },
  'timber-deck': { label: 'Timber floor deck', material: 'timber', role: 'slab', size: [3, 0.05, 3], connection: 'none', labourHrs: 2,
    boq: { ref: 'U10', description: 'Timber floor deck on joists', unit: 'm²', rateKey: 'deck-timber', qty: area } },
  'steel-column': { label: 'Steel column HE200', material: 'steel', role: 'column', section: 'col-200', size: [3.6, 0.2, 0.2], connection: 'none', labourHrs: 2,
    boq: { ref: 'F20', description: 'Structural steel columns S355', unit: 't', rateKey: 'steel', qty: tonnes } },
  'steel-beam': { label: 'Steel beam IPE300 (shear)', material: 'steel', role: 'beam', section: 'beam-300', size: [6, 0.3, 0.15], connection: 'pinned', connCapacity: { V: 376 }, labourHrs: 2,
    boq: { ref: 'F21', description: 'Structural steel beams S355', unit: 't', rateKey: 'steel', qty: tonnes } },
  'steel-beam-mc': { label: 'Steel beam IPE300 (moment)', material: 'steel', role: 'beam', section: 'beam-300', size: [6, 0.3, 0.15], connection: 'moment', connCapacity: { V: 376, M: 180 }, labourHrs: 2.5,
    boq: { ref: 'F21', description: 'Structural steel beams S355', unit: 't', rateKey: 'steel', qty: tonnes } },
  'steel-brace': { label: 'Steel brace CHS 89', material: 'steel', role: 'brace', section: 'chs-89', size: [7, 0.089, 0.089], connection: 'pinned', connCapacity: { V: 376 }, labourHrs: 1.5,
    boq: { ref: 'F22', description: 'Steel bracing CHS 88.9×5', unit: 't', rateKey: 'steel', qty: tonnes } },
  'steel-deck': { label: 'Composite deck slab', material: 'steel', role: 'slab', size: [6, 0.15, 6], connection: 'none', labourHrs: 4,
    boq: { ref: 'U20', description: 'Composite metal deck slab 150 mm', unit: 'm²', rateKey: 'deck-composite', qty: area } },
  'rc-column': { label: 'RC column 400×400', material: 'concrete', role: 'column', section: 'rc-400', size: [3.2, 0.4, 0.4], connection: 'none', labourHrs: 3,
    boq: { ref: 'C10', description: 'In-situ concrete C30/37 columns', unit: 'm³', rateKey: 'concrete', qty: vol } },
  formwork: { label: 'Soffit formwork', material: 'timber', role: 'temporary', size: [7.5, 0.1, 7.5], connection: 'none', temporary: true, labourHrs: 3,
    boq: { ref: 'T20', description: 'Formwork to soffits of slabs', unit: 'm²', rateKey: 'formwork-soffit', qty: area } },
  prop: { label: 'Steel prop', material: 'steel', role: 'temporary', size: [3, 0.08, 0.08], connection: 'none', temporary: true, labourHrs: 0.2,
    boq: { ref: 'T30', description: 'Adjustable steel props (hire)', unit: 'nr·day', rateKey: 'prop', qty: zero } },
  'rc-slab': { label: 'RC flat slab 250', material: 'concrete', role: 'slab', size: [7.5, 0.25, 7.5], connection: 'none', labourHrs: 6,
    boq: { ref: 'C20', description: 'In-situ concrete C30/37 suspended slabs 250 mm', unit: 'm³', rateKey: 'concrete', qty: (el, L) => L * L * el.size[1] } },
  'edge-protection': { label: 'Edge protection', material: 'steel', role: 'protection', size: [6, 1.1, 0.05], connection: 'none', temporary: true, labourHrs: 0.3,
    boq: { ref: 'T40', description: 'Edge protection barriers', unit: 'm', rateKey: 'edge-protection', qty: length } },
};

export const ELEMENTS: Record<string, ElementDef> = Object.fromEntries(
  Object.entries(defs).map(([kind, d]) => [kind, { kind, ...d }]),
);

export const DEFAULT_RATES: Record<string, number> = {
  stone: 1200, timber: 1100, steel: 3800,
  'conn-moment': 450, 'conn-shear': 120, 'conn-pegged': 60,
  concrete: 210, rebar: 1600, 'formwork-soffit': 65, 'formwork-column': 85,
  prop: 8, centering: 900, 'deck-composite': 95, 'deck-timber': 70,
  'edge-protection': 25, crane: 180, labour: 55,
};

export const CURRENCY = '$';
