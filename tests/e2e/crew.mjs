// The site crew: six workers walk the yard; knocked over, they tumble as ragdolls, lie still, then get up (one incident each).
import { artifacts, chromium, phone, preview, URL, waitReady } from './_lib.mjs';

const server = await preview();
const browser = await chromium.launch();
try {
  const { page, errors } = await phone(browser, 'Pixel 7');
  await page.goto(URL);
  await waitReady(page);
  const crew = await page.evaluate(() => window.__tg.crew());
  if (crew.length !== 6) throw new Error(`expected 6 workers, got ${crew.length}`);
  await page.evaluate(() => window.__tg.speed(4));
  await page.waitForFunction(() => window.__tg.crew().some((w) => w.state === 'walk'), null, { timeout: 20000 });
  await page.screenshot({ path: `${artifacts()}/crew-walk.png` });
  await page.evaluate(() => window.__tg.knock());
  const down = await page.evaluate(() => window.__tg.crew().filter((w) => w.state === 'ragdoll').length);
  if (down !== 6) throw new Error(`expected all 6 down, got ${down}`);
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${artifacts()}/crew-ragdoll.png` });
  await page.waitForFunction(() => window.__tg.state().incidents === 6, null, { timeout: 60000 });
  if (errors.length) throw new Error(`console errors:\n${errors.join('\n')}`);
  console.log(`CREW OK (6 workers, 6 incidents after a knock-down)`);
} finally {
  await browser.close();
  server.close();
}
