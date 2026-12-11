import { archSlots, centeringSlot, nodeKey, type Grid } from '../../build/slots';
import type { ChapterDef } from './index';

const grid: Grid = { nx: 7, nz: 0, bay: 0.6, storey: 0.6, levels: 10, origin: [0, 0, 0], mode: 'masonry' };
/** springings at the inner block of each two-block pier, four courses up: a 3 m span, 1.5 m radius */
const FROM = nodeKey(1, 4, 0);
const TO = nodeKey(6, 4, 0);
const ring = archSlots(FROM, TO, grid, 9);

const blocks = (is: number[], ks: number[]) => ks.flatMap((k) => is.map((i) => `block:${i},${k},0`));

/** Chapter 2: a semicircular arch turned on timber centering, with a lintel and parapet over it to 6 m. */
export const arch: ChapterDef = {
  id: 'c2',
  n: 2,
  title: 'Arch and centering',
  method: 'Voussoir arch on timber centering',
  mode: 'masonry',
  siteNotes: [
    'The centering carries the arch until the keystone locks the ring in compression.',
    'Lay the voussoirs up from both springings evenly, so the centering is loaded symmetrically.',
    'An arch turns weight into outward thrust: the piers must be heavy enough to push back.',
    'A lintel bearing on the crown spans half as far: the arch below relieves it.',
  ],
  brief: { targetHeight: 6.0, budget: 45000, windSpeed: 22, pga: 0, soil: 'Limestone bedrock' },
  grid,
  crane: { base: [8, 0, -5], jib: 24, minRadius: 2, mastHeight: 14 },
  palette: ['stone-block', 'voussoir', 'keystone', 'stone-lintel-2', 'stone-lintel-3', 'stone-lintel-4'],
  prebuilt: [{ kind: 'centering', slot: centeringSlot(FROM, TO, grid) }],
  extraSlots: ring,
  test: 'strike-centering',
  solution: [
    ...blocks([0, 1, 6, 7], [0, 1, 2, 3]),
    // the ring, from both springings up to the keystone
    ...[0, 8, 1, 7, 2, 6, 3, 5, 4].map((i) => ring[i].key),
    ...blocks([0, 7], [4, 5, 6]),
    'lintel:0,7,0>7,7,0',
    ...blocks([0, 1, 2, 3, 4, 5, 6, 7], [8]),
    ...blocks([0, 7], [9]),
  ],
};
