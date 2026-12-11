// Shared helpers for the e2e scripts: serve dist/ with `vite preview` and open phones with the preinstalled Playwright.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const { chromium, devices } = require('playwright');
export const PORT = 4173;
export const URL = `http://localhost:${PORT}/`;

export async function preview() {
  // run vite's own entry with this node so kill() reaches the server itself (npx would leave it orphaned)
  const proc = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('vite preview did not start')), 20000);
    const onData = (d) => {
      if (String(d).includes(String(PORT))) {
        clearTimeout(t);
        resolve();
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.once('exit', (c) => reject(new Error(`vite preview exited ${c}`)));
  });
  return {
    close: () => {
      proc.stdout.destroy();
      proc.stderr.destroy();
      proc.kill('SIGTERM');
    },
  };
}

/** A phone-emulated page; collects console errors and page errors. */
export async function phone(browser, name = 'iPhone 15', extra = {}) {
  const { defaultBrowserType, ...dev } = devices[name];
  const context = await browser.newContext({ ...dev, ...extra });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return { context, page, errors };
}

export async function waitReady(page, timeout = 30000) {
  await page.waitForFunction(() => window.__tg?.ready === true || !!window.__tg?.error, null, { timeout });
  const err = await page.evaluate(() => window.__tg?.error);
  if (err) throw new Error(`game failed to boot: ${err}`);
}

export function artifacts() {
  mkdirSync('artifacts', { recursive: true });
  return 'artifacts';
}
