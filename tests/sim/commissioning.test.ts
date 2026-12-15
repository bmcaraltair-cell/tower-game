import { beforeAll, describe, expect, it } from 'vitest';
import { ELEMENTS } from '../../src/build/catalog';
import { chapter, placeKey, siteFor, solutionKey } from '../../src/game/chapters';
import { Commissioning, constructionLoads, specFor, type TestSpec } from '../../src/game/commission';
import { settle } from '../../src/game/engineering';
import { Physics } from '../../src/sim/physics';
import { Sync } from '../../src/sim/sync';

beforeAll(async () => {
  await Physics.create();
});

/** A chapter's solution placed directly, filtered, with an optional kind swap; returns the site wired to physics. */
async function build(id: string, keep: (key: string) => boolean = () => true, swap: Record<string, string> = {}) {
  const site = siteFor(chapter(id));
  for (const entry of site.chapterDef!.solution) {
    const { kind, key } = solutionKey(entry);
    if (!keep(key)) continue;
    const k = kind && swap[kind] ? swap[kind] : kind;
    placeKey(site, k ? `${k}@${key}` : key, 0);
  }
  const ph = await Physics.create();
  const sync = new Sync(site.structure, ph);
  sync.rebuild();
  return { site, s: site.structure, sync };
}

function run(c: Commissioning) {
  while (!c.done) c.step();
  return c;
}

describe('commissioning tests', () => {
  it('an unbraced timber frame is a mechanism: construction wind brings it down at its first evaluation', async () => {
    const { site, s, sync } = await build('c3', (key) => !key.startsWith('brace:'));
    const out = settle(s, sync, [], constructionLoads(site.chapterDef!.brief.windSpeed));
    expect(out.failures.length).toBeGreaterThan(0);
    expect(out.failures[0].text).toMatch(/^(Column|Beam) [CB]\d-\d failed as a mechanism: the erection guys gave way/);
    const frame = s.elements.filter((p) => ['column', 'beam'].includes(ELEMENTS[p.kind].role));
    expect(frame.length).toBeGreaterThan(0);
    for (const p of frame) expect(p.state, p.slot.key).toBe('dynamic');
  });

  it('erected storey by storey with its braces, the timber frame stands through construction wind at every lift', async () => {
    const site = siteFor(chapter('c3'));
    const ph = await Physics.create();
    const sync = new Sync(site.structure, ph);
    for (const entry of site.chapterDef!.solution) {
      placeKey(site, entry, 0);
      sync.rebuild();
      const out = settle(site.structure, sync, [], constructionLoads(site.chapterDef!.brief.windSpeed));
      expect(out.failures.map((f) => f.text), `after ${entry}`).toEqual([]);
    }
  });

  it('the braced timber frame passes its 12 s wind test', async () => {
    const { site, s, sync } = await build('c3');
    const c = run(new Commissioning(s, sync, specFor(site.chapterDef!)));
    expect(c.failures.map((f) => f.text)).toEqual([]);
    expect(c.passed).toBe(true);
    expect(c.elapsed).toBeCloseTo(12, 6);
    // the storm really loaded it: the braces work hard at the gust peaks
    expect(c.maxUtil).toBeGreaterThan(0.5);
    expect(c.maxUtil).toBeLessThanOrEqual(1);
  });

  it('the steel solution passes both the design wind and the design earthquake', async () => {
    for (const kind of ['wind', 'seismic'] as const) {
      const { site, s, sync } = await build('c4');
      const spec: TestSpec = { ...specFor(site.chapterDef!), kind };
      const c = run(new Commissioning(s, sync, spec));
      expect(c.failures.map((f) => f.text), kind).toEqual([]);
      expect(c.passed, kind).toBe(true);
      expect(c.maxUtil, kind).toBeGreaterThan(0.3);
    }
  });

  it('the steel frame with every brace removed and shear connections fails, naming the member', async () => {
    const { site, s, sync } = await build('c4', (key) => !key.startsWith('brace:'), { 'steel-beam-mc': 'steel-beam' });
    expect(s.intact().some((p) => p.kind === 'steel-beam-mc' || p.kind === 'steel-brace')).toBe(false);
    const c = run(new Commissioning(s, sync, specFor(site.chapterDef!)));
    expect(c.passed).toBe(false);
    expect(c.failures.length).toBeGreaterThan(0);
    expect(c.failures[0].text).toMatch(/^(Column|Beam) [CB]\d-\d failed (in|by|under|at|as) .+/);
  });
});
