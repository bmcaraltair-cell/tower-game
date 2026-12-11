import { createPalette, type Palette } from './palette';
import { LAND_H, LAND_SPEED, LAND_V } from '../game/rigging';

export interface HudHandlers {
  pick(kind: string): void;
  land(): void;
  release(): void;
  hoist(dir: -1 | 0 | 1): void;
  stress(on: boolean): void;
}

export interface BoardState { title: string; height: number; day: number; placed: number; incidents: number }
export interface LandingState { carrying: boolean; hasSlot: boolean; ok: boolean; dh: number; dv: number; speed: number; clash: boolean }

const ARROW_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 L21 17 H3 Z" fill="#1e2a33"/></svg>';
const ARROW_DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20 L3 7 H21 Z" fill="#1e2a33"/></svg>';

/** The on-site overlay: title block, hoist rocker, landing readout and the element palette. */
export class Hud {
  readonly palette: Palette;
  private board: HTMLElement;
  private landing: HTMLElement;
  private landBtn: HTMLButtonElement;
  private readout: HTMLElement;
  private toastEl: HTMLElement;
  private toastTimer = 0;
  private lastBoard = '';
  private lastLanding = '';

  constructor(root: HTMLElement, kinds: string[], h: HudHandlers) {
    root.replaceChildren();
    this.board = document.createElement('section');
    this.board.className = 'board';
    this.board.setAttribute('aria-label', 'Site board');
    this.board.innerHTML = `<div class="project" data-k="title"></div>
      <div class="cell"><span class="k">Height</span><span class="v" data-k="height"></span></div>
      <div class="cell"><span class="k">Day</span><span class="v" data-k="day"></span></div>
      <div class="cell"><span class="k">Pieces</span><span class="v" data-k="placed"></span></div>
      <div class="cell"><span class="k">Incidents</span><span class="v" data-k="incidents"></span></div>`;

    const rocker = document.createElement('div');
    rocker.className = 'rocker';
    rocker.setAttribute('role', 'group');
    rocker.setAttribute('aria-label', 'Hoist');
    rocker.innerHTML = `<button data-action="raise" aria-label="Raise hook">${ARROW_UP}</button><button data-action="lower" aria-label="Lower hook">${ARROW_DOWN}</button>`;
    for (const [sel, dir] of [['[data-action="raise"]', 1], ['[data-action="lower"]', -1]] as const) {
      const b = rocker.querySelector<HTMLButtonElement>(sel)!;
      const stop = () => {
        b.classList.remove('held');
        h.hoist(0);
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        b.classList.add('held');
        h.hoist(dir);
      });
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointercancel', stop);
      b.addEventListener('lostpointercapture', stop);
    }

    this.landing = document.createElement('div');
    this.landing.className = 'landing';
    this.landing.hidden = true;
    this.landing.innerHTML = `<div class="readout" aria-live="polite"></div>
      <div class="actions"><button data-action="land" disabled>Land</button><button data-action="release">Release</button></div>`;
    this.readout = this.landing.querySelector('.readout')!;
    this.landBtn = this.landing.querySelector('[data-action="land"]')!;
    this.landBtn.addEventListener('click', () => h.land());
    this.landing.querySelector('[data-action="release"]')!.addEventListener('click', () => h.release());

    const toggles = document.createElement('div');
    toggles.className = 'toggles';
    toggles.innerHTML = `<button data-action="stress" aria-pressed="false">Stress</button>
      <div class="legend" hidden><i style="background:#3d7bd9"></i>&lt; 50%<i style="background:#f0a020"></i>80%<i style="background:#e03c31"></i>100%<i style="background:#8e5bd0"></i>Braced</div>`;
    const stressBtn = toggles.querySelector<HTMLButtonElement>('[data-action="stress"]')!;
    const legend = toggles.querySelector<HTMLElement>('.legend')!;
    stressBtn.addEventListener('click', () => {
      const on = stressBtn.getAttribute('aria-pressed') !== 'true';
      stressBtn.setAttribute('aria-pressed', String(on));
      legend.hidden = !on;
      h.stress(on);
    });

    this.palette = createPalette(kinds, (k) => h.pick(k));
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast';
    this.toastEl.setAttribute('role', 'status');
    root.append(this.board, toggles, rocker, this.landing, this.palette.el, this.toastEl);
  }

  setBoard(s: BoardState): void {
    const key = `${s.title}|${s.height.toFixed(1)}|${Math.floor(s.day)}|${s.placed}|${s.incidents}`;
    if (key === this.lastBoard) return;
    this.lastBoard = key;
    const set = (k: string, v: string) => (this.board.querySelector(`[data-k="${k}"]`)!.textContent = v);
    set('title', s.title);
    set('height', `${s.height.toFixed(1)} m`);
    set('day', String(Math.floor(s.day)));
    set('placed', String(s.placed));
    set('incidents', String(s.incidents));
    this.board.querySelector('[data-k="incidents"]')!.classList.toggle('alert', s.incidents > 0);
  }

  setLanding(s: LandingState): void {
    this.landing.hidden = !s.carrying;
    this.landBtn.disabled = !s.ok;
    if (!s.carrying) return;
    const key = s.hasSlot ? `${s.dh.toFixed(2)}|${s.dv.toFixed(2)}|${s.speed.toFixed(1)}|${s.clash}` : 'none';
    if (key === this.lastLanding) return;
    this.lastLanding = key;
    if (!s.hasSlot) {
      this.readout.innerHTML = '<span>No slot open for this piece yet</span>';
      return;
    }
    if (s.clash) {
      this.readout.innerHTML = '<span class="clash">Clash with the frame: lift clear</span>';
      return;
    }
    const cell = (label: string, v: string, ok: boolean) => `<span class="${ok ? 'in' : ''}">${label} ${v}</span>`;
    this.readout.innerHTML =
      cell('Plan', `${s.dh.toFixed(2)} m`, s.dh <= LAND_H) + cell('Level', `${s.dv.toFixed(2)} m`, s.dv <= LAND_V) + cell('Swing', `${s.speed.toFixed(1)} m/s`, s.speed < LAND_SPEED);
  }

  toast(msg: string, ms = 2600): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }
}
