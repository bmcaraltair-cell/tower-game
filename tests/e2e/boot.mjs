// Boots the built game on an emulated iPhone 15, checks for console errors and saves a screenshot.
import { artifacts, chromium, phone, preview, URL, waitReady } from './_lib.mjs';

const server = await preview();
const browser = await chromium.launch();
try {
  const { page, errors } = await phone(browser, 'iPhone 15');
  await page.goto(URL);
  await waitReady(page);
  await page.waitForTimeout(1500); // let the camera ease in and shadows settle
  const fps = await page.evaluate(() => window.__tg.game.fps);
  await page.screenshot({ path: `${artifacts()}/boot.png` });
  if (errors.length) throw new Error(`console errors:\n${errors.join('\n')}`);
  console.log(`BOOT OK (fps ~${fps.toFixed(0)} in software GL)`);
} finally {
  await browser.close();
  server.close();
}
