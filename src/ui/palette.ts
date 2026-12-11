import { DEFAULT_RATES, CURRENCY, ELEMENTS, type ElementDef } from '../build/catalog';

const S = 'stroke="#1e2a33" stroke-width="1.6" fill="none"';
const F = 'fill="#1e2a33"';

/** Section symbol for an element, drawn the way it would be on a construction drawing. */
export function glyph(def: ElementDef): string {
  const body = (() => {
    if (def.kind === 'steel-brace') return `<circle cx="22" cy="16" r="10" ${S} stroke-width="3"/>`;
    if (def.material === 'steel' && def.role === 'slab')
      return `<path d="M2 22 h6 l3 -6 h6 l3 6 h6 l3 -6 h6 l3 6 h4" ${S}/><rect x="2" y="9" width="40" height="7" ${S}/>`;
    if (def.material === 'steel' && def.section) {
      const wide = def.role === 'column';
      const w = wide ? 22 : 14;
      return `<path d="M${22 - w / 2} 4 h${w} v4 h${-w / 2 + 2} v16 h${w / 2 - 2} v4 h${-w} v-4 h${w / 2 - 2} v-16 h${-w / 2 + 2} z" ${F}/>`;
    }
    if (def.material === 'timber' && def.role === 'slab') return `<g ${S}>${[4, 13, 22, 31].map((x) => `<rect x="${x}" y="12" width="8" height="8"/>`).join('')}</g>`;
    if (def.kind === 'centering') return `<path d="M4 28 v-6 a18 14 0 0 1 36 0 v6 z" ${S}/><path d="M8 22 L22 10 L36 22" ${S}/>`;
    if (def.kind === 'formwork') return `<rect x="2" y="8" width="40" height="4" ${F}/>${[6, 18, 30].map((x) => `<rect x="${x}" y="12" width="7" height="7" ${S}/>`).join('')}`;
    if (def.kind === 'prop') return `<path d="M22 4 v24" ${S} stroke-width="3"/><path d="M15 4 h14 M15 28 h14" ${S} stroke-width="2.4"/>`;
    if (def.role === 'protection') return `<path d="M4 6 v22 M22 6 v22 M40 6 v22 M2 8 h40 M2 17 h40" ${S}/><rect x="2" y="25" width="40" height="3" fill="#f2b81c" stroke="#1e2a33"/>`;
    if (def.material === 'timber') {
      const [w, h] = def.role === 'beam' ? [14, 26] : def.role === 'brace' ? [12, 12] : [20, 20];
      const x = 22 - w / 2;
      const y = 16 - h / 2;
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${S}/><path d="M${x} ${y} L${x + w} ${y + h} M${x + w} ${y} L${x} ${y + h}" ${S} stroke-width="1"/>`;
    }
    if (def.material === 'concrete') {
      const slab = def.role === 'slab';
      const [x, y, w, h] = slab ? [2, 11, 40, 10] : [10, 4, 24, 24];
      const dots = Array.from({ length: slab ? 9 : 8 }, (_, i) => `<circle cx="${x + 4 + ((i * 37) % (w - 6))}" cy="${y + 3 + ((i * 23) % (h - 5))}" r="1.1" ${F}/>`).join('');
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${S}/>${dots}`;
    }
    if (def.role === 'voussoir') return `<path d="M10 28 L4 6 H40 L34 28 Z" ${S}/><path d="M12 6 l-4 8 M22 6 l-4 8 M32 6 l-4 8" ${S} stroke-width="0.9"/>`;
    // stone block or lintel: ashlar hatch
    const w = def.role === 'lintel' ? 40 : 24;
    const x = 22 - w / 2;
    const lines = Array.from({ length: 6 }, (_, i) => `M${x + i * 6} 28 l10 -20`).join(' ');
    return `<clipPath id="c-${def.kind}"><rect x="${x}" y="8" width="${w}" height="20"/></clipPath><rect x="${x}" y="8" width="${w}" height="20" ${S}/><path d="${lines}" ${S} stroke-width="0.8" clip-path="url(#c-${def.kind})"/>`;
  })();
  return `<svg viewBox="0 0 44 32" aria-hidden="true">${body}</svg>`;
}

/** Price of one piece as bought (material line only), for the palette. */
export function piecePrice(def: ElementDef, rates: Record<string, number> = DEFAULT_RATES): number {
  return def.boq.qty(def, def.size[0]) * (rates[def.boq.rateKey] ?? 0);
}

export function money(v: number): string {
  return `${CURRENCY}${Math.round(v).toLocaleString('en-US')}`;
}

export interface Palette { el: HTMLElement; setActive(kind: string | null): void; setAvailable(kind: string, ok: boolean): void }

export function createPalette(kinds: string[], onPick: (kind: string) => void): Palette {
  const el = document.createElement('nav');
  el.className = 'palette';
  el.setAttribute('aria-label', 'Elements');
  const buttons = new Map<string, HTMLButtonElement>();
  for (const kind of kinds) {
    const def = ELEMENTS[kind];
    const b = document.createElement('button');
    b.className = 'piece';
    b.dataset.kind = kind;
    b.setAttribute('aria-pressed', 'false');
    const price = piecePrice(def);
    b.innerHTML = `${glyph(def)}<span class="name">${def.label}</span>${price > 0 ? `<span class="price">${money(price)}</span>` : ''}`;
    b.addEventListener('click', () => onPick(kind));
    buttons.set(kind, b);
    el.append(b);
  }
  return {
    el,
    setActive(kind) {
      for (const [k, b] of buttons) b.setAttribute('aria-pressed', String(k === kind));
    },
    setAvailable(kind, ok) {
      const b = buttons.get(kind);
      if (b) b.disabled = !ok;
    },
  };
}
