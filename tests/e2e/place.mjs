// In the sandbox: hang a steel column on the hook, fly it to the first free slot, land it.
import { artifacts, chromium, phone, preview, URL, waitReady } from './_lib.mjs';

const server = await preview();
const browser = await chromium.launch();
try {
  const { page, errors } = await phone(browser, 'iPhone 15');
  await page.goto(URL);
  await waitReady(page);
  const before = await page.evaluate(() => window.__tg.state());
  if (before.placed !== 0) throw new Error(`expected an empty site, got ${before.placed} placed`);
  await page.evaluate(() => window.__tg.pick('steel-column'));
  const slot = await page.evaluate(() => window.__tg.nearestSlot()?.key);
  if (!slot) throw new Error('no slot offered for a steel column');
  await page.evaluate((k) => window.__tg.driveTo(k), slot);
  await page.waitForFunction(() => !document.querySelector('[data-action="land"]').disabled, null, { timeout: 30000 });
  const landed = await page.evaluate(() => window.__tg.land());
  if (!landed) throw new Error('land() refused although LAND was enabled');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => window.__tg.state());
  if (after.placed !== 1) throw new Error(`expected 1 placed, got ${after.placed}`);
  await page.screenshot({ path: `${artifacts()}/place.png` });
  if (errors.length) throw new Error(`console errors:\n${errors.join('\n')}`);
  console.log(`PLACE OK (${slot}, height ${after.height.toFixed(1)} m)`);
} finally {
  await browser.close();
  server.close();
}
