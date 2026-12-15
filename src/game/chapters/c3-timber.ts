import type { Grid } from '../../build/slots';
import type { ChapterDef } from './index';

const grid: Grid = { nx: 1, nz: 1, bay: 3, storey: 3, levels: 3, origin: [0, 0, 0], mode: 'frame' };

/**
 * One storey of the known-good erection, brace as you go: posts, the four plates, a brace in every wall (pinwheeled so
 * each corner is held), then the floor.
 */
function storey(k: number): string[] {
  const n = (i: number, kk: number, j: number) => `${i},${kk},${j}`;
  const t = k + 1;
  return [
    `col:${n(0, k, 0)}`, `col:${n(1, k, 0)}`, `col:${n(0, k, 1)}`, `col:${n(1, k, 1)}`,
    `beam:${n(0, t, 0)}>${n(1, t, 0)}`, `beam:${n(0, t, 1)}>${n(1, t, 1)}`, `beam:${n(0, t, 0)}>${n(0, t, 1)}`, `beam:${n(1, t, 0)}>${n(1, t, 1)}`,
    `brace:${n(0, k, 0)}>${n(1, t, 0)}`, `brace:${n(1, k, 1)}>${n(0, t, 1)}`, `brace:${n(0, k, 1)}>${n(0, t, 0)}`, `brace:${n(1, k, 0)}>${n(1, t, 1)}`,
    `slab:${n(0, t, 0)}`,
  ];
}

/** Chapter 3: a pegged timber frame, three storeys, standing on its braces. */
export const timber: ChapterDef = {
  id: 'c3',
  n: 3,
  title: 'Timber frame',
  method: 'Pegged mortise-and-tenon framing',
  mode: 'frame',
  siteNotes: [
    'A pegged joint is a pin: it carries shear, not moment. Without braces the frame racks over like a parallelogram.',
    'Brace as you go. Until a storey is braced it stands on temporary guys, and they hold only so much wind.',
    'One diagonal in every wall turns each rectangle into triangles: the wind then runs down the braces in tension and compression.',
    'The joints are the weak link of timber framing: a pegged brace gives way at its peg long before the timber itself.',
  ],
  brief: { targetHeight: 9.0, budget: 24000, windSpeed: 26, pga: 0, soil: 'Firm clay' },
  grid,
  crane: { base: [-5, 0, 5], jib: 20, minRadius: 2, mastHeight: 14 },
  palette: ['timber-post', 'timber-beam', 'timber-brace', 'timber-deck'],
  prebuilt: [],
  test: 'wind',
  solution: [0, 1, 2].flatMap(storey),
};
