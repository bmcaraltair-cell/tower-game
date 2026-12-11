import type { Grid } from '../../build/slots';
import type { ChapterDef } from './index';

const grid: Grid = { nx: 5, nz: 0, bay: 0.6, storey: 0.6, levels: 6, origin: [0, 0, 0], mode: 'masonry' };

/** Chapter 1: post and lintel in dressed stone, two tiers to 3 m. */
export const trabeated: ChapterDef = {
  id: 'c1',
  n: 1,
  title: 'Post and lintel',
  method: 'Trabeated stone construction',
  mode: 'masonry',
  siteNotes: [
    'Lintels fail in tension at the soffit: stone is strong in compression, weak in bending.',
    'Keep the load over the posts: a course laid along a lintel bends it, the same course over a post only presses down.',
    'Stone spans are short. A 4 m lintel can barely carry its own weight.',
    'Post and lintel is the oldest structural system, from standing stones to the Greek temple.',
  ],
  brief: { targetHeight: 3.0, budget: 12000, windSpeed: 22, pga: 0, soil: 'Dense gravel' },
  grid,
  crane: { base: [6, 0, -5], jib: 20, minRadius: 2, mastHeight: 12 },
  palette: ['stone-block', 'stone-lintel-2', 'stone-lintel-3', 'stone-lintel-4'],
  prebuilt: [],
  test: 'wind',
  solution: [
    'block:0,0,0', 'block:5,0,0', 'block:0,1,0', 'block:5,1,0',
    'lintel:0,2,0>5,2,0',
    'block:0,3,0', 'block:5,3,0',
    'lintel:0,4,0>5,4,0',
  ],
};
