import { slotsFor, type Grid } from '../../build/slots';
import { Structure } from '../../build/structure';
import type { CraneSpec } from '../../sim/crane';
import type { Mode, Placed, Slot } from '../../types';
import { castFoundations, type Site } from '../site';
import { trabeated } from './c1-trabeated';
import { arch } from './c2-arch';
import { timber } from './c3-timber';
import { steel } from './c4-steel';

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
  /**
   * Slot keys in erection order: a known-good build used by autobuild and the tests. `kind@key` names the piece where
   * several palette kinds share a slot (a moment beam rather than a shear beam).
   */
  solution: string[];
}

export const CHAPTERS: ChapterDef[] = [trabeated, arch, timber, steel];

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

/** A solution entry split into its slot key and, if it names one, the piece (`kind@key`). */
export function solutionKey(entry: string): { kind?: string; key: string } {
  const at = entry.indexOf('@');
  return at < 0 ? { key: entry } : { kind: entry.slice(0, at), key: entry.slice(at + 1) };
}

/** The palette kind and open slot for a slot key (or `kind@key`), if one can take it now. */
export function openSlot(site: Site, entry: string): { kind: string; slot: Slot } | null {
  const { kind: only, key } = solutionKey(entry);
  for (const kind of site.allowed) {
    if (only && kind !== only) continue;
    const slot = slotsFor(kind, site.grid, site.structure, site.extraSlots).find((x) => x.key === key);
    if (slot) return { kind, slot };
  }
  return null;
}

/** Places a slot key directly (no crane), through the same validity rules the player meets. */
export function placeKey(site: Site, entry: string, t: number): Placed {
  const o = openSlot(site, entry);
  if (!o) throw new Error(`${site.chapter}: ${entry} is not a valid slot now`);
  return site.structure.place(o.kind, o.slot, t);
}
