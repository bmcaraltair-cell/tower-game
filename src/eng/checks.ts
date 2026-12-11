import { MATERIALS, SECTIONS, type ElementDef } from '../build/catalog';
import type { MemberResult } from './frame';

export type Governing = 'axial' | 'buckling' | 'bending' | 'shear' | 'combined' | 'connection' | 'span' | 'early-age' | 'stability' | 'stable';
export interface CheckResult {
  util: number;
  governing: Governing;
  /** e.g. "M_Ed 182 kNm > M_Rd 160 kNm" */
  text: string;
}

const r0 = (v: number) => Math.round(v);
const cmp = (u: number) => (u > 1 ? '>' : '≤');

/** Flexural buckling reduction factor (EC3 style): χ = 1/(φ + √(φ² − λ̄²)). */
export function bucklingChi(slenderness: number, alpha: number): number {
  const phi = 0.5 * (1 + alpha * (slenderness - 0.2) + slenderness * slenderness);
  return Math.min(1, 1 / (phi + Math.sqrt(Math.max(phi * phi - slenderness * slenderness, 0))));
}

/** Strength checks of a frame member: axial/buckling, bending, shear, interaction and connection. */
export function checkMember(def: ElementDef, r: MemberResult): CheckResult {
  const s = def.section ? SECTIONS[def.section] : undefined;
  if (!s) return { util: 0, governing: 'stable', text: 'No frame action' };
  const m = MATERIALS[def.material];
  const cands: CheckResult[] = [];

  let axialUtil = 0;
  if (r.N >= 0) {
    const NRd = s.A * m.ft;
    axialUtil = r.N / NRd;
    cands.push({ util: axialUtil, governing: 'axial', text: `N_Ed ${r0(r.N)} kN ${cmp(axialUtil)} N_t,Rd ${r0(NRd)} kN` });
  } else {
    const lambda1 = Math.PI * Math.sqrt(m.Ebuck / m.fk);
    const i = Math.sqrt(Math.min(s.Iy, s.Iz) / s.A);
    const chi = bucklingChi(r.length / i / lambda1, s.curveAlpha);
    const NbRd = chi * s.A * m.fc;
    axialUtil = -r.N / NbRd;
    cands.push({ util: axialUtil, governing: 'buckling', text: `N_Ed ${r0(-r.N)} kN ${cmp(axialUtil)} N_b,Rd ${r0(NbRd)} kN` });
  }

  const MyRd = s.Wy * m.fy;
  const MzRd = s.Wz * m.fy;
  const uy = r.My / MyRd;
  const uz = r.Mz / MzRd;
  if (uy >= uz) cands.push({ util: uy, governing: 'bending', text: `M_Ed ${r0(r.My)} kNm ${cmp(uy)} M_Rd ${r0(MyRd)} kNm` });
  else cands.push({ util: uz, governing: 'bending', text: `M_Ed ${r0(r.Mz)} kNm ${cmp(uz)} M_Rd ${r0(MzRd)} kNm (weak axis)` });

  const V = Math.max(r.Vy, r.Vz);
  const VRd = s.Av * m.fv;
  const uv = V / VRd;
  cands.push({ util: uv, governing: 'shear', text: `V_Ed ${r0(V)} kN ${cmp(uv)} V_Rd ${r0(VRd)} kN` });

  const terms = [axialUtil, uy, uz].filter((t) => t > 0.05);
  if (terms.length > 1) {
    const u = axialUtil + uy + uz;
    cands.push({ util: u, governing: 'combined', text: `N/N_Rd + M/M_Rd = ${u.toFixed(2)}` });
  }

  if (def.connCapacity && (def.role === 'beam' || def.role === 'brace' || def.role === 'column')) {
    const force = def.role === 'brace' ? Math.abs(r.N) : V;
    const uc = force / def.connCapacity.V;
    const label = def.role === 'brace' ? 'N_Ed' : 'V_Ed';
    cands.push({ util: uc, governing: 'connection', text: `${label} ${r0(force)} kN ${cmp(uc)} connection ${r0(def.connCapacity.V)} kN` });
    if (def.connCapacity.M !== undefined) {
      const M = Math.max(r.My, r.Mz);
      const um = M / def.connCapacity.M;
      cands.push({ util: um, governing: 'connection', text: `M_Ed ${r0(M)} kNm ${cmp(um)} connection ${r0(def.connCapacity.M)} kNm` });
    }
  }

  return cands.reduce((a, b) => (b.util > a.util ? b : a));
}
