// Runs every e2e script in this folder in sequence (each starts and stops its own preview server).
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const scripts = readdirSync(here).filter((f) => f.endsWith('.mjs') && !f.startsWith('run-all') && !f.startsWith('_'));
let failed = 0;
for (const s of scripts) {
  const r = spawnSync(process.execPath, [join(here, s)], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.error(`E2E FAIL: ${s}`); }
}
console.log(failed ? `${failed} e2e script(s) failed` : `all ${scripts.length} e2e scripts passed`);
process.exit(failed ? 1 : 0);
