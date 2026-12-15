import type { Grid } from '../../build/slots';
import type { ChapterDef } from './index';

const grid: Grid = { nx: 1, nz: 1, bay: 6, storey: 3.6, levels: 6, origin: [0, 0, 0], mode: 'frame' };

/** One storey of the known-good erection: a tier of columns, its beams, cross-bracing in every face, then the deck. */
function storey(k: number): string[] {
  const n = (i: number, kk: number, j: number) => `${i},${kk},${j}`;
  const t = k + 1;
  const beam = 'steel-beam@beam';
  return [
    `col:${n(0, k, 0)}`, `col:${n(1, k, 0)}`, `col:${n(0, k, 1)}`, `col:${n(1, k, 1)}`,
    `${beam}:${n(0, t, 0)}>${n(1, t, 0)}`, `${beam}:${n(0, t, 1)}>${n(1, t, 1)}`, `${beam}:${n(0, t, 0)}>${n(0, t, 1)}`, `${beam}:${n(1, t, 0)}>${n(1, t, 1)}`,
    `brace:${n(0, k, 0)}>${n(1, t, 0)}`, `brace:${n(1, k, 0)}>${n(0, t, 0)}`,
    `brace:${n(0, k, 1)}>${n(1, t, 1)}`, `brace:${n(1, k, 1)}>${n(0, t, 1)}`,
    `brace:${n(0, k, 0)}>${n(0, t, 1)}`, `brace:${n(0, k, 1)}>${n(0, t, 0)}`,
    `brace:${n(1, k, 0)}>${n(1, t, 1)}`, `brace:${n(1, k, 1)}>${n(1, t, 0)}`,
    `slab:${n(0, t, 0)}`,
  ];
}

/** Chapter 4: a six-storey steel skeleton, shear or moment connections, cross-braced, tested by earthquake. */
export const steel: ChapterDef = {
  id: 'c4',
  n: 4,
  title: 'Steel skeleton',
  method: 'Steel frame erection',
  mode: 'frame',
  siteNotes: [
    'A shear connection (fin plate, a few bolts) passes the beam end reaction but lets the joint rotate. It is cheap and quick to bolt up.',
    'A moment connection (end plate, more bolts, stiffeners) locks the joint so beam and column act as a portal. It costs several times more.',
    'Columns run continuous through the floors and are spliced a little above floor level, where the moment is small.',
    'Erect a tier, plumb it, bolt the bracing, then deck it: a steel frame is stable only once its bracing or moment joints are in.',
  ],
  brief: { targetHeight: 21.6, budget: 160000, windSpeed: 30, pga: 0.15, soil: 'Medium dense sand' },
  grid,
  crane: { base: [-7, 0, 6], jib: 40, minRadius: 3, mastHeight: 28 },
  palette: ['steel-column', 'steel-beam', 'steel-beam-mc', 'steel-brace', 'steel-deck'],
  prebuilt: [],
  test: 'seismic',
  solution: [0, 1, 2, 3, 4, 5].flatMap(storey),
};
