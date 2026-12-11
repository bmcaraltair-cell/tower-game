import { ELEMENTS } from '../build/catalog';
import type { CheckResult } from '../eng/checks';
import type { MemberResult } from '../eng/frame';

const GRADE: Record<string, string> = { steel: 'Steel S355', timber: 'Timber C24', concrete: 'Concrete C30/37', stone: 'Limestone' };
const SECTION_NAME: Record<string, string> = {
  'col-200': 'HE200B', 'beam-300': 'IPE300', 'chs-89': 'CHS 88.9×5', 'tim-200': '200×200', 'tim-150x300': '150×300', 'tim-100': '100×100', 'rc-400': '400×400',
};
const GOVERNING: Record<string, string> = {
  axial: 'Tension', buckling: 'Flexural buckling', bending: 'Bending', shear: 'Shear', combined: 'Axial + bending', connection: 'Connection',
  span: 'Span (bending)', 'early-age': 'Early-age strength', stability: 'Stability', stable: 'No frame action',
};

export interface CardInfo { label: string; kind: string; length: number; check?: CheckResult; result?: MemberResult }

const kn = (v: number) => `${Math.round(v)}`;

/** Engineering card for one member: what it is, the forces in it, and how hard it is working. */
export class MemberCard {
  private el: HTMLElement;

  constructor(root: HTMLElement, onClose: () => void) {
    this.el = document.createElement('section');
    this.el.className = 'card';
    this.el.hidden = true;
    this.el.setAttribute('aria-live', 'polite');
    this.el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-action="close"]')) onClose();
    });
    root.append(this.el);
  }

  show(c: CardInfo): void {
    const def = ELEMENTS[c.kind];
    const section = def.section ? SECTION_NAME[def.section] ?? def.section : `${def.size[1] * 1000} mm`;
    const u = c.check?.util ?? 0;
    const pct = `${Math.round(u * 100)}%`;
    const r = c.result;
    const forces = r
      ? `<div class="forces">
          <span><i>N</i> ${kn(r.N)} kN</span><span><i>V</i> ${kn(Math.max(Math.abs(r.Vy), Math.abs(r.Vz)))} kN</span><span><i>M</i> ${kn(Math.max(Math.abs(r.My), Math.abs(r.Mz)))} kNm</span>
        </div>`
      : '';
    const state = !c.check ? 'unchecked' : c.check.governing === 'stability' && u < 1 ? 'braced' : u >= 1 ? 'over' : u >= 0.8 ? 'high' : 'ok';
    this.el.dataset.state = state;
    this.el.innerHTML = `
      <header><strong>${c.label}</strong><span>${def.label}</span><button data-action="close" aria-label="Close">×</button></header>
      <div class="spec"><span>${GRADE[def.material] ?? def.material}</span><span>${section}</span><span>L ${c.length.toFixed(2)} m</span></div>
      ${forces}
      ${c.check ? `<div class="util"><b>${pct}</b><span>${GOVERNING[c.check.governing]}</span></div><p>${c.check.text}</p>` : '<p>Not part of the checked frame yet.</p>'}`;
    this.el.hidden = false;
  }

  hide(): void { this.el.hidden = true; }
  get open(): boolean { return !this.el.hidden; }
}
