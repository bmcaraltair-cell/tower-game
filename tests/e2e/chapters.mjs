// Chapters 1 and 2 built by the crane from their solutions; chapter 2's centering is struck and the arch must stand.
import { artifacts, chromium, phone, preview, URL, waitReady } from './_lib.mjs';

const server = await preview();
const browser = await chromium.launch();
try {
  for (const [id, target, lifts] of [['c1', 3.0, 8], ['c2', 6.0, 42]]) {
    const { page, errors } = await phone(browser, 'iPhone 15');
    await page.goto(`${URL}?chapter=${id}`);
    await waitReady(page);
    await page.evaluate(() => window.__tg.speed(20));
    await page.evaluate((n) => window.__tg.autobuild(n), lifts);
    const st = await page.evaluate(() => window.__tg.state());
    if (st.placed < lifts) throw new Error(`${id}: ${st.placed}/${lifts} pieces placed`);
    if (st.height < target - 1e-6) throw new Error(`${id}: height ${st.height} below ${target}`);
    if (st.failed) throw new Error(`${id}: ${st.failed} elements failed during the build`);
    await page.screenshot({ path: `${artifacts()}/${id}-built.png` });
    let note = '';
    if (id === 'c2') {
      const r = await page.evaluate(() => window.__tg.runTest());
      if (!r.passed) throw new Error(`c2: the arch failed the strike, moved ${r.moved} m`);
      note = `, centering struck: ring moved ${(r.moved * 1000).toFixed(0)} mm`;
      await page.screenshot({ path: `${artifacts()}/c2-struck.png` });
    }
    if (errors.length) throw new Error(`${id} console errors:\n${errors.join('\n')}`);
    console.log(`CHAPTER ${id} OK (${st.placed} pieces, ${st.height.toFixed(1)} m${note})`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
