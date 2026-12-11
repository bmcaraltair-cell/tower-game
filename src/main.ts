import { Structure } from './build/structure';
import { foundationSlot, slotsFor, type Grid } from './build/slots';
import { Game } from './game/game';

declare global {
  interface Window { __tg?: { ready: boolean; game?: Game; error?: string } }
}

/** Placeholder site until the chapter screens exist: a part-erected two-bay steel frame. */
function demoSite(): Structure {
  const grid: Grid = { nx: 2, nz: 2, bay: 6, storey: 3.6, levels: 3, origin: [0, 0, 0], mode: 'frame' };
  const s = new Structure(grid);
  for (let i = 0; i <= grid.nx; i++) for (let j = 0; j <= grid.nz; j++) s.place('foundation', foundationSlot(grid, i, j), 0);
  const fill = (kind: string, pred: (key: string) => boolean = () => true) => {
    for (const slot of slotsFor(kind, grid, s)) if (pred(slot.key)) s.place(kind, slot, 0);
  };
  fill('steel-column', (k) => k.endsWith(',0,0') || k.split(',')[1] === '0');
  fill('steel-beam', (k) => !k.includes(',1,2'));
  fill('steel-column', (k) => k.startsWith('col:0,1') || k.startsWith('col:1,1'));
  return s;
}

async function boot() {
  window.__tg = { ready: false };
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const game = new Game(canvas);
  await game.init();
  game.attach(demoSite());
  game.cam.focus([6, 3, 6]);
  game.start();
  window.__tg = { ready: true, game };
}

boot().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  window.__tg = { ready: false, error: msg };
  const ui = document.getElementById('ui');
  if (ui) ui.textContent = `This device could not start the 3D site: ${msg}`;
  console.error(e);
});
