import './ui/styles.css';
import { Game, installDebug } from './game/game';
import { sandboxSite } from './game/site';

async function boot() {
  window.__tg = { ready: false };
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const ui = document.getElementById('ui') as HTMLElement;
  const game = new Game(canvas);
  await game.init();
  game.loadSite(sandboxSite(), ui);
  game.start();
  installDebug(game);
}

boot().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  window.__tg = { ready: false, error: msg };
  const ui = document.getElementById('ui');
  if (ui) ui.textContent = `This device could not start the 3D site: ${msg}`;
  console.error(e);
});
