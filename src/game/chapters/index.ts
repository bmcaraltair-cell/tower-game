import { slotsFor, type Grid } from '../../build/slots';
import { Structure } from '../../build/structure';
import type { CraneSpec } from '../../sim/crane';
import type { Mode, Placed, Slot } from '../../types';
import { castFoundations, type Site } from '../site';
import { trabeated } from './c1-trabeated';
import { arch } from './c2-arch';

/** One chapter: a construction method, its site and brief, what may be built, and the commissioning test. */
export interface ChapterDef {
  id: string;
  n: number;
  title: string;
  method: string;
  mode: Mode;
  /** real one-line notes on the method, shown on the site board */
  siteNotes: string[];
  brief: { targetHeight: number; budget: number; windSpeed: number; pga: number; soil: string };
  grid: Grid;
  crane: CraneSpec;
  palette: string[];
  /** in place before the player starts (temporary works the method needs) */
  prebuilt: { kind: string; slot: Slot }[];
  extraSlots?: Slot[];
  test: 'wind' | 'seismic' | 'strike-centering' | 'strike-props';
  /** slot keys, in erection order: a known-good build used by autobuild and the tests */
  solution: string[];
}

export const CHAPTERS: ChapterDef[] = [trabeated, arch];

export function chapter(id: string): ChapterDef {
  const c = CHAPTERS.find((x) => x.id === id);
  if (!c) throw new Error(`no chapter ${id}`);
  return c;
}

/** Opens a chapter's site: an empty grid with foundations cast and the prebuilt temporary works standing. */
export function siteFor(ch: ChapterDef): Site {
  const structure = new Structure(ch.grid);
  castFoundations(structure);
  for (const p of ch.prebuilt) structure.place(p.kind, p.slot, -1);
  return { chapter: ch.id, title: ch.title, grid: ch.grid, structure, allowed: ch.palette, crane: ch.crane, extraSlots: [...(ch.extraSlots ?? [])], chapterDef: ch };
}

/** The palette kind and open slot for a slot key, if one can take it now. */
export function openSlot(site: Site, key: string): { kind: string; slot: Slot } | null {
  for (const kind of site.allowed) {
    const slot = slotsFor(kind, site.grid, site.structure, site.extraSlots).find((x) => x.key === key);
    if (slot) return { kind, slot };
  }
  return null;
}

/** Places a slot key directly (no crane), through the same validity rules the player meets. */
export function placeKey(site: Site, key: string, t: number): Placed {
  const o = openSlot(site, key);
  if (!o) throw new Error(`${site.chapter}: ${key} is not a valid slot now`);
  return site.structure.place(o.kind, o.slot, t);
}
