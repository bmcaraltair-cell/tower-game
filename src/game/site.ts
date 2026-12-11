import { foundationSlot, type Grid } from '../build/slots';
import { Structure } from '../build/structure';
import type { CraneSpec } from '../sim/crane';
import type { Slot } from '../types';
import type { ChapterDef } from './chapters';

/** One construction site: the grid, what may be built on it, and where the tower crane stands. */
export interface Site {
  chapter: string;
  title: string;
  grid: Grid;
  structure: Structure;
  /** element kinds offered in the palette, in palette order */
  allowed: string[];
  crane: CraneSpec;
  /** slots beyond the grid's own (arch rings): offered when their requirements are met */
  extraSlots: Slot[];
  /** the chapter this site was opened for (absent in the sandbox) */
  chapterDef?: ChapterDef;
}

/** Foundations are cast before the game starts: they are placed at t = -1 and are not the player's pieces. */
export function castFoundations(s: Structure): void {
  const g = s.grid;
  if (g.mode === 'masonry') return;
  for (let i = 0; i <= g.nx; i++) for (let j = 0; j <= g.nz; j++) s.place('foundation', foundationSlot(g, i, j), -1);
}

/** Free-build steel site (the full sandbox with every method arrives with the chapter screens). */
export function sandboxSite(): Site {
  const grid: Grid = { nx: 2, nz: 2, bay: 6, storey: 3.6, levels: 6, origin: [0, 0, 0], mode: 'frame' };
  const structure = new Structure(grid);
  castFoundations(structure);
  return {
    chapter: 'sandbox',
    title: 'Sandbox',
    grid,
    structure,
    allowed: ['steel-column', 'steel-beam', 'steel-beam-mc', 'steel-brace', 'steel-deck'],
    crane: { base: [-7, 0, 6], jib: 40, minRadius: 3, mastHeight: 24 },
    extraSlots: [],
  };
}
