# TOPPING OUT Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An original, offline, installable 3D tower-building game for phones. Players erect towers with real construction methods using a tower crane; a structural engine explains every failure, and a ragdoll crew lives on site.

**Architecture:** Pure-TypeScript engineering core (frame solver, checks, concrete/masonry models, loads, takeoff), with no dependency on three.js or Rapier, unit-tested in Node. A Rapier physics layer keeps intact structure *kinematic* (positions = ground motion + solver displacement) and turns members *dynamic* when they fail or lose support; masonry is dynamic from the start. three.js renders, with a DOM overlay for the UI. Vite builds a PWA served from GitHub Pages.

**Tech Stack:** TypeScript (strict), three ^0.187, @dimforge/rapier3d-compat ^0.21, vite ^8, vite-plugin-pwa ^2, vitest; preinstalled Playwright via plain Node scripts.

**Spec:** `docs/superpowers/specs/2026-12-11-topping-out-design.md`

## Global Constraints
- **Offline at runtime:** no network requests, no external assets or fonts. Textures, icons and audio are all procedural.
- **Vite `base: './'`**, so the same build works from `https://<owner>.github.io/<repo>/` and from local preview.
- **Engineering units:** m, kN, kPa (kN/m²), kNm. Show stresses in MPa in the UI. **Physics units:** kg, m, N, s. Mass kg = weight kN × 1000 / 9.81.
- **Spec values:** "7 days ≈ 70% and 28 days = 100% strength"; test cases M = wL²/8 and δ = PL³/3EI; pixel ratio capped at 2; ≤ 400 dynamic bodies; physics at 60 Hz fixed step.
- **Touch first, portrait first** (towers are tall); landscape must also lay out. Tap targets ≥ 44 px. Smallest supported viewport 375×667.
- **Tone:** nobody dies. Ragdolls get up. An incident counter replaces injury.
- **Original work:** generic real construction methods only; no names, look or levels from existing games.
- **Playwright:** use `require('playwright')` (preinstalled). Never `playwright install`, never add `@playwright/test`.
- **Tests:** `npm test` = `vitest run` (Node environment). E2E scripts in `tests/e2e/*.mjs` start `vite preview --port 4173` themselves and stop it afterwards.
- **Commits:** end every message with the session attribution lines (see the system reminder). Never put a model id in commits.

## Review Focus
1. **App backgrounded mid-collapse or mid-cure:** the loop must pause on `visibilitychange` and clamp dt to ≤ 0.1 s, never jump the simulation. *(test in Task 13)*
2. **DeviceMotion unavailable or permission denied (iOS):** the shake earthquake falls back to an on-screen "Shake" button, with no exceptions. *(test in Task 24)*
3. **Floating or mechanism structures in the sandbox:** elements not connected to the ground must never reach the solver; a mechanism must never produce NaN; both become dynamic debris. *(test in Task 9)*
4. **Unavailable or corrupt localStorage** (private mode, bad JSON): the save falls back to defaults without crashing. *(test in Task 25)*
5. **Rotation or resize mid-game, and the 375×667 viewport:** the canvas resizes and the HUD reflows with nothing overlapping. *(e2e in Task 28)*

---

## File Structure
```
index.html, vite.config.ts, tsconfig.json, package.json, .github/workflows/ci.yml
scripts/make-icons.mjs                 renders public/icons/*.png via Playwright (run manually, outputs committed)
src/types.ts                           shared types (below)
src/eng/skyline.ts                     skyline (profile) Cholesky factor/solve
src/eng/frame.ts                       3D direct-stiffness frame model
src/eng/checks.ts                      steel/timber member + connection checks
src/eng/concrete.ts                    strength-at-age, slab/column checks, prop load path
src/eng/masonry.ts                     lintel check
src/eng/loads.ts                       wind, seismic ELF, time functions
src/build/catalog.ts                   materials, sections, element definitions, default rates
src/build/structure.ts                 placed elements, support graph, connectivity, → frame model
src/build/slots.ts                     valid placement slots per kind (grid + arch generator)
src/game/takeoff.ts                    Bill of Quantities
src/game/score.ts, src/game/clock.ts, src/game/save.ts, src/game/recorder.ts
src/game/chapters/{index,c1-trabeated,c2-arch,c3-timber,c4-steel,c5-concrete,sandbox}.ts
src/game/game.ts                       orchestrator: chapter lifecycle, loop, tests, events, debug API
src/sim/physics.ts                     Rapier wrapper
src/sim/sync.ts                        Structure ↔ physics (kinematic intact, dynamic on failure)
src/sim/pendulum.ts, src/sim/crane.ts  hook pendulum math, crane kinematics/state machine
src/sim/ragdoll.ts, src/sim/crew.ts    worker ragdoll rig, crew behaviour
src/render/{scene,textures,meshes,camera,crane-view,crew-view,stress,xray,fx}.ts
src/input/{gestures,motion}.ts
src/ui/{hud,palette,member-card,screens,receipt,settings,timelapse}.ts, src/ui/styles.css
src/audio/sfx.ts
src/main.ts
tests/unit/*.test.ts, tests/sim/*.test.ts, tests/e2e/*.mjs
```

**Shared types (`src/types.ts`)**, used verbatim by every task:
```ts
export type Vec3 = [number, number, number];
export type Material = 'stone' | 'timber' | 'steel' | 'concrete';
export type Role = 'foundation' | 'column' | 'beam' | 'brace' | 'slab' | 'block' | 'lintel' | 'voussoir' | 'temporary' | 'protection';
export type Connection = 'none' | 'pinned' | 'moment' | 'pegged';
export type Mode = 'masonry' | 'frame' | 'concrete';
export type NodeKey = string;                    // `${i},${k},${j}`  (x-index, level, z-index)
export interface Slot { kind: string; key: string; a: NodeKey; b?: NodeKey; pos: Vec3; yaw: number; tilt?: number; length: number; requires: string[] }
export interface Placed { id: number; kind: string; slot: Slot; state: 'intact' | 'dynamic' | 'removed'; pouredDay?: number; placedAt: number }
```

---

## M0: Setup

### Task 1: Scaffold, CI and blank boot
**Files:** Create `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`, `src/types.ts`, `tests/unit/smoke.test.ts`, `.github/workflows/ci.yml`, `.gitignore`, `README.md`.
**Interfaces:** Produces the npm scripts `dev`, `build` (`tsc --noEmit && vite build`), `preview`, `test` (`vitest run`), `e2e` (`node tests/e2e/run-all.mjs`).

- [ ] **Step 1:** Write `tests/unit/smoke.test.ts`: `expect(typeof import('../../src/types')).toBe('object')`.
- [ ] **Step 2:** Install deps: `npm i three @dimforge/rapier3d-compat` and `npm i -D vite vite-plugin-pwa typescript vitest @types/three`. Then `npm test` → PASS, and `npm run build` → `dist/index.html` exists.
- [ ] **Step 3:** `index.html` holds a full-viewport `<canvas id="view">` + `<div id="ui">`, with `viewport-fit=cover`, `user-scalable=no` and `theme-color`. `main.ts` paints the canvas a sky colour (proves the boot).
- [ ] **Step 4:** `ci.yml`: on push to `main`, run `npm ci && npm test && npm run build`, then deploy `dist` with `actions/upload-pages-artifact@v3` + `actions/deploy-pages@v4` (permissions `pages: write`, `id-token: write`).
- [ ] **Step 5:** Commit `chore: scaffold vite+ts+vitest, CI and Pages deploy`.

---

## M2a: Engineering core (pure TS, TDD; done before the engine because everything depends on it)

### Task 2: Skyline Cholesky
**Files:** Create `src/eng/skyline.ts`, `tests/unit/skyline.test.ts`.
**Interfaces:** Produces:
```ts
export class Skyline { constructor(n: number, heights: Int32Array); add(i: number, j: number, v: number): void; get(i: number, j: number): number }
export type Factor = { ok: true; L: Skyline } | { ok: false; reason: 'mechanism'; dof: number };
export function factor(K: Skyline, relTol?: number /* default 1e-10 */): Factor;
export function solve(f: { ok: true; L: Skyline }, b: Float64Array): Float64Array;
export function profileHeights(n: number, couplings: Iterable<[number, number]>): Int32Array;
```
- [ ] **Step 1: Failing tests.** `solves SPD 3x3`: K = [[4,1,0],[1,3,1],[0,1,2]], b = [1,2,3] → x within 1e-12 of the dense solution [0.1, 0.6, 1.2]. `detects singular`: K = [[1,1],[1,1]] → `{ok:false, reason:'mechanism', dof:1}`. `relTol scales with diagonal`: K×1e9 is still solved.
- [ ] **Step 2:** Run `npx vitest run tests/unit/skyline.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Store the profile by columns. A pivot ≤ relTol × original diagonal ⇒ mechanism at that dof.
- [ ] **Step 4:** Tests PASS. **Step 5:** Commit `feat(eng): skyline cholesky with mechanism detection`.

### Task 3: 3D frame solver
**Files:** Create `src/eng/frame.ts`, `tests/unit/frame.test.ts`.
**Interfaces:** Consumes Task 2. Produces:
```ts
export interface FNode { id: number; p: Vec3; support?: boolean[] /* 6 dof: ux,uy,uz,rx,ry,rz; true = restrained */ }
export interface FMember { id: number; n1: number; n2: number; E: number; G: number; A: number; Iy: number; Iz: number; J: number;
  release1?: boolean; release2?: boolean /* moment release (pinned) at that end: My, Mz only */; udl?: Vec3 /* global kN/m */ }
export interface FLoad { node: number; F: Vec3; M?: Vec3 }
export interface MemberResult { id: number; N: number /* + tension */; Vy: number; Vz: number; T: number; My: number; Mz: number /* max |M| along length */; length: number }
export type FrameResult = { ok: true; u: Float64Array /* 6/node, node order */; members: MemberResult[] } | { ok: false; reason: 'mechanism'; nodeId: number };
export class FrameModel { constructor(nodes: FNode[], members: FMember[]); factor(): { ok: true } | { ok: false; reason: 'mechanism'; nodeId: number }; solve(loads: FLoad[], udlScale?: number): FrameResult }
```
Local axes: x runs n1→n2. The reference vector is global Y, or global X when the member is within 1e-6 of vertical. Releases use static condensation of the 12×12 local stiffness. UDLs use fixed-end forces, and max |M| along the member comes from the quadratic moment diagram. Nodes are ordered by (y, x, z) before numbering dofs, which keeps the profile small. `factor()` is cached until the members change, so repeated `solve()` calls during a test are just back-substitution.
- [ ] **Step 1: Failing tests** (E = 210e6, I = 8.356e-5, A = 5.38e-3):
  - `simply supported UDL`: L = 6, w = 10 kN/m (pin + roller, torsion and out-of-plane restrained) → `Mz` within 0.5% of wL²/8 = 45.
  - `cantilever tip`: L = 3, P = 10 at the tip → |u_y| within 0.5% of PL³/3EI.
  - `fixed portal, rigid beam`: h = 4, I_beam = 1e4 × I_col, H = 20 → sway within 1% of (H/2)h³/(12EI).
  - `pinned portal is a mechanism`: all connections released, pinned bases → `factor().ok === false`.
  - `braced portal`: the same plus a diagonal pinned brace → `ok` and brace |N| within 1% of H/cos θ.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat(eng): 3D direct-stiffness frame solver`.

### Task 4: Catalogue and member checks
**Files:** Create `src/build/catalog.ts`, `src/eng/checks.ts`, `tests/unit/checks.test.ts`.
**Interfaces:** Produces:
```ts
export interface MaterialDef { E: number; G: number; density: number /* kN/m3 */; fy: number /* design bending/tension strength, kPa (already ÷γM, ×kmod) */; fc: number; fv: number; ft: number; friction: number; color: number }
export interface SectionDef { A: number; Iy: number; Iz: number; J: number; Wy: number; Wz: number; h: number; b: number; curveAlpha: number }
export interface ElementDef { kind: string; label: string; material: Material; role: Role; section?: string; size: Vec3 /* x=length axis for linear members */;
  connection: Connection; connCapacity?: { V: number; M?: number }; temporary?: boolean; labourHrs: number; boq: BoqRule }
export interface BoqRule { ref: string; description: string; unit: 'm³' | 't' | 'm²' | 'nr' | 'm' | 'nr·day' | 'item'; rateKey: string; qty: (el: ElementDef, length: number) => number }
export const MATERIALS: Record<Material, MaterialDef>; export const SECTIONS: Record<string, SectionDef>;
export const ELEMENTS: Record<string, ElementDef>; export const DEFAULT_RATES: Record<string, number>; export const CURRENCY = '$';
export interface CheckResult { util: number; governing: 'axial' | 'buckling' | 'bending' | 'shear' | 'combined' | 'connection' | 'span' | 'early-age' | 'stable'; text: string /* e.g. "M_Ed 182 kNm > M_Rd 160 kNm" */ }
export function checkMember(def: ElementDef, r: MemberResult): CheckResult;
```
**Values (plan decisions):**
- **Materials:**
  - Steel S355: E 210e6, G 81e6, fy 355e3, density 78.5.
  - Timber C24: E 11e6, G 0.69e6, fm,d = 24e3 × 0.9/1.3, fc,d = 21e3 × 0.9/1.3, fv,d = 4e3 × 0.9/1.3, density 4.2.
  - Concrete C30/37: fck 30e3, E 33e6, density 25.
  - Stone: E 30e6, density 25, ft,d = 1.5e3/3.0, friction 0.7.
- **Sections:**
  - `col-200` ≈ HEB200: A 78.1e-4, Iy 5696e-8, Iz 2003e-8, J 59.3e-8, Wy 642.5e-6, Wz 305.8e-6.
  - `beam-300` ≈ IPE300: A 53.8e-4, Iy 8356e-8, Iz 604e-8, J 20.1e-8, Wy 628e-6, Wz 125e-6.
  - `chs-89`: A 13.2e-4, I 116e-8, J 232e-8, W 35e-6.
  - Timber 200×200, 150×300 and 100×100: rectangular formulas.
  - `rc-400`: 400×400.
- **Element kinds:** `stone-block`, `stone-lintel-2/3/4`, `voussoir`, `keystone`, `centering`, `timber-post`, `timber-beam`, `timber-brace`, `timber-deck`, `steel-column`, `steel-beam`, `steel-beam-mc` (moment), `steel-brace`, `steel-deck`, `rc-column`, `formwork`, `prop`, `rc-slab`, `foundation`, `edge-protection`.
- **Connection capacities:** steel shear V 376 kN; moment M 180 kNm; pegged V 12 kN.
- **Default rates ($):**

  | Item | Rate | Item | Rate |
  |---|---|---|---|
  | stone | 1200/m³ | rebar | 1600/t |
  | timber | 1100/m³ | soffit formwork | 65/m² |
  | steel | 3800/t | column formwork | 85/m² |
  | moment connection | 450/nr | prop | 8/nr·day |
  | shear connection | 120/nr | centering | 900/item |
  | pegged joint | 60/nr | composite deck | 95/m² |
  | concrete | 210/m³ | timber deck | 70/m² |
  | edge protection | 25/m | crane | 180/hr |
  | labour | 55/hr | | |

- **Checks:**
  - Steel buckling χ: EC3-style with α = 0.34 (curve b), λ̄ = (L/i)/(π√(E/fy)).
  - Combined: N/N_Rd + My/My_Rd + Mz/Mz_Rd.
  - Shear: V_Rd = 0.6A × fy/√3.
  - Timber uses the same structure with its own strengths.

- [ ] **Step 1: Failing tests:**
  - `steel column buckling`: `col-200`, L = 4, N = −1000 → util within 2% of 1000/(χ × A × fy) with χ computed by hand in the test (formula in a comment).
  - `beam bending text`: `beam-300`, Mz = 250 → util > 1, governing `'bending'`, text matches `/M_Ed 250 kNm > M_Rd \d+ kNm/`.
  - `timber beam ok`: 150×300, M = 10 → util < 1.
  - `catalogue sanity`: every ELEMENTS entry has a known material, a section if linear, and a rate key present in DEFAULT_RATES.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat(eng): catalogue and member checks`.

### Task 5: Concrete model
**Files:** Create `src/eng/concrete.ts`, `tests/unit/concrete.test.ts`.
**Interfaces:**
```ts
export function strengthRatio(ageDays: number): number;     // CEB-FIP, s = 0.38: exp(s(1-√(28/t))); 0 for t ≤ 0.5; capped 1 at t ≥ 28
export interface SlabState { id: number; level: number; span: number /* m between permanent supports */; area: number; ageDays: number; propped: boolean; propsOnIt: number[] /* ids of slabs whose props stand on this slab */ }
export function slabLoads(slabs: SlabState[]): Map<number, { load: number /* kN total */; check: CheckResult }>;
```
Rules: self-weight 0.25 m × 25 kN/m³ = 6.25 kPa, plus 1.5 kPa construction load. A propped slab passes its own load and everything its props carry down to the slab (or ground) under its props. An unpropped slab is checked in bending: capacity = M_Rd28 × strengthRatio(age), with M_Rd28 = 120 kNm/m, against the demand wL²/10 per metre width, governing `'early-age'` when strength < 1.
- [ ] **Step 1: Failing tests:**
  - `7 days ≈ 70%`: strengthRatio(7) within 0.02 of 0.70.
  - `28 days = 1`.
  - `wet concrete ≈ 0`: strengthRatio(0.5) = 0.
  - `strike early fails`: span 7.5, age 2, unpropped → util > 1.
  - `strike after cure holds`: age 28 → util < 1.
  - `back-propping`: a slab at level 2 propped onto level 1 (unpropped, age 7) → level 1's load includes level 2's load.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(eng): concrete curing and prop load path`.

### Task 6: Masonry lintel check
**Files:** Create `src/eng/masonry.ts`, `tests/unit/masonry.test.ts`.
**Interfaces:** `export function checkLintel(span: number, section: {b: number; h: number}, pointLoads: {x: number; P: number}[]): CheckResult`. The moment comes from self-weight UDL + point loads with simple supports. Capacity = ft,d × bh²/6.
- [ ] **Step 1: Failing tests** (b = h = 0.6):
  - span 2, no loads → util < 1.
  - span 3 with P = 3 × 0.216 × 25 = 16.2 kN at midspan → util > 1, governing `'span'`.
  - The same load at x = 0.3 (over a post) → util < 1.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(eng): masonry lintel check`.

### Task 7: Loads
**Files:** Create `src/eng/loads.ts`, `tests/unit/loads.test.ts`.
**Interfaces:**
```ts
export function windPressure(v: number): number;                       // kPa = 0.613 v² / 1000
export function windLevelForces(v: number, cf: number, width: number, levelHeights: number[]): number[]; // kN per level, tributary heights
export function elfForces(pga: number /* g */, weights: number[] /* kN per level */, heights: number[], q?: number /* 1.5 */): number[]; // V = 2.5·pga·ΣW/q, ∝ W·z
export function gust(t: number, seed: number): number;                 // 0..1, deterministic
export function groundAccel(t: number, pga: number, seed: number): number; // m/s², 12 s envelope, deterministic
```
- [ ] **Step 1: Failing tests:**
  - windPressure(30) within 1e-4 of 0.5517.
  - elfForces sums to 2.5 × pga × ΣW/1.5, and the top level gets the largest share for uniform weights.
  - groundAccel is deterministic for the same seed, |a| ≤ pga × 9.81 × 1.05, and is 0 at t > 12.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(eng): wind, seismic ELF and time functions`.

---

## M1/M2b: Structure model, slots and takeoff (pure TS)

### Task 8: Slots
**Files:** Create `src/build/slots.ts`, `tests/unit/slots.test.ts`.
**Interfaces:** Consumes the types plus ELEMENTS. Produces:
```ts
export interface Grid { nx: number; nz: number; bay: number; storey: number; levels: number; origin: Vec3; mode: Mode }
export function nodePos(g: Grid, key: NodeKey): Vec3;
export function slotsFor(kind: string, g: Grid, s: StructureView, extra?: Slot[]): Slot[]; // only currently valid slots
export function archSlots(spanFrom: NodeKey, spanTo: NodeKey, g: Grid, n: number /* odd */): Slot[]; // voussoirs + keystone, each `requires` its neighbour toward the springing; keystone requires both n/2 neighbours
export interface StructureView { has(key: string): boolean; kindAt(key: string): string | undefined; supportedNode(key: NodeKey): boolean }
```
Slot keys: `col:i,k,j` (from level k to k+1), `beam:i,k,j>i2,k,j2`, `slab:i,k,j` (bay with corner (i,j)), `brace:…`, `prop:i,k,j`, `form:i,k,j`, `block:i,k,j`, `lintel:i,k,j>i2,k,j`, `edge:i,k,j`, `arch:<pier>:<n>`.

Rules:
- **Column:** needs support below (foundation, or a column ending at that node).
- **Beam:** needs both end nodes supported (frame mode) or props under them (concrete mode).
- **Slab:** frame mode needs all 4 edge beams; concrete mode needs formwork in the bay.
- **Formwork:** needs props at the bay (one prop slot per bay).
- **Brace:** needs the two columns of a vertical bay face.
- **Block** (masonry): needs a block/lintel/ground below at that node.
- **Lintel:** needs blocks at both ends one level down.
- **Arch voussoirs:** follow the `archSlots` dependencies.
- [ ] **Step 1: Failing tests** (fake StructureView from a Set):
  - An empty site with foundations at (0,0)-(1,1) → 4 column slots and 0 beam slots.
  - After columns at the 2 front nodes → 1 beam slot.
  - Slab only after 4 beams.
  - `archSlots(n=9)` → 9 slots; the keystone requires 2 keys; the springing voussoirs require none.
  - Concrete mode: a slab slot needs `form:`.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(build): placement slots`.

### Task 9: Structure model
**Files:** Create `src/build/structure.ts`, `tests/unit/structure.test.ts`.
**Interfaces:** Consumes Tasks 3, 4, 8. Produces:
```ts
export class Structure implements StructureView {
  constructor(grid: Grid);
  place(kind: string, slot: Slot, t: number): Placed; remove(id: number): void; markDynamic(ids: number[]): void;
  get elements(): Placed[]; byId(id: number): Placed | undefined; height(): number /* top of highest intact permanent element, m */;
  groundedIds(): Set<number>;                         // intact elements connected to a foundation through the support graph
  toFrame(): { model: FrameModel; memberOf: Map<number, number> /* member id → placed id */; nodeOf: Map<NodeKey, number> } // grounded frame elements only
  gfa(): number;                                      // m², intact permanent slabs
  onChange(cb: () => void): void;
}
```
Members map 1:1 to frame members: columns, beams, braces. Slabs become UDL on their edge beams (two-way: each beam carries the tributary trapezoid, averaged to a UDL of (bay/4) × q per beam). Foundations give full fixity; a `pinned` connection kind releases both ends.
- [ ] **Step 1: Failing tests:**
  - A portal (2 foundations, 2 columns, 1 moment beam) → toFrame has 4 nodes and 3 members, and `factor().ok`.
  - A floating beam (supports removed) is excluded from `groundedIds()` and from toFrame. **(Review Focus 3)**
  - All-pinned portal → `factor().ok === false`, the solver is never asked to solve, and no NaN appears.
  - `gfa()` = bay² per intact slab.
  - `height()` = level count × storey for columns.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(build): structure graph and frame export`.

### Task 10: Takeoff (Bill of Quantities)
**Files:** Create `src/game/takeoff.ts`, `tests/unit/takeoff.test.ts`.
**Interfaces:**
```ts
export interface BoqLine { ref: string; section: 'Substructure' | 'Frame' | 'Upper floors' | 'Temporary works' | 'Plant & labour'; description: string; unit: string; qty: number; rate: number; amount: number }
export interface Boq { lines: BoqLine[]; subtotal: number; prelims: number /* 12% */; contingency: number /* 5% of subtotal+prelims */; total: number; gfa: number; costPerM2: number }
export interface SiteLog { lifts: number; propDays: number; placed: Placed[]; lengths: Map<number, number> }
export function takeoff(log: SiteLog, gfa: number, rates: Record<string, number>): Boq;
export function boqCsv(b: Boq, currency: string): string;
```
Lines aggregate by `ref`. Quantity rules:
- Steel t = A·L·7.85; timber m³ = A·L; concrete m³ = volume.
- Rebar t = m³ × 0.12 for slabs and 0.20 for columns.
- Formwork m² = soffit area, or column perimeter × height.
- Props nr·day from the log; connections nr = 2 per beam or brace.
- Crane hr = lifts × 0.25; labour hr = Σ labourHrs.
- Temporary works go in their own section.
- [ ] **Step 1: Failing tests:**
  - A hand-calculated build (2 steel columns 4 m, 1 steel beam 6 m shear-connected, 6 lifts) → steel t, connection nr and crane hr exact. Total = (subtotal × 1.12) × 1.05 to within 0.01.
  - A CSV header row, `"`-escaping, and a total row.
  - costPerM2 = total/gfa, and 0 (not Infinity) when gfa is 0.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(game): bill of quantities takeoff`.

### Task 11: Pendulum and crane kinematics
**Files:** Create `src/sim/pendulum.ts`, `src/sim/crane.ts`, `tests/unit/crane.test.ts`.
**Interfaces:**
```ts
export interface Pend { ax: number; az: number; vx: number; vz: number }   // small-angle swing angles (rad) and rates
export function stepPendulum(p: Pend, L: number, trolleyAcc: [number, number], wind: [number, number] /* m/s² on bob */, damping: number, dt: number): Pend;
export interface CraneSpec { base: Vec3; jib: number; minRadius: number; mastHeight: number }
export interface CraneState { slew: number; radius: number; hook: number /* rope length */; pend: Pend; payload?: { kind: string } }
export class Crane { constructor(spec: CraneSpec); target(x: number, z: number): void; hoist(dir: -1 | 0 | 1): void; update(dt: number, wind: [number, number]): void;
  hookPos(): Vec3; bobPos(): Vec3; bobSpeed(): number; climbTo(height: number): void; state: CraneState }
```
Game speeds: slew ≤ 30°/s (acceleration 40°/s²); trolley ≤ 4 m/s (3 m/s²); hoist 3 m/s. Damping 0.02, or 0.25 while there's no input ("steady"). The radius is clamped to [minRadius, jib].
- [ ] **Step 1: Failing tests:**
  - Period within 2% of 2π√(L/g) for L = 10.
  - Amplitude decays with damping 0.25 over 10 s to < 20%.
  - `target()` outside the jib clamps the radius to the jib.
  - A sudden trolley acceleration excites a swing (|ax| > 0).
  - `climbTo` raises the mast to ≥ height + 8.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(sim): crane kinematics with hook pendulum`.

---

## M1: Physics, rendering and the playable loop

### Task 12: Physics wrapper and structure sync
**Files:** Create `src/sim/physics.ts`, `src/sim/sync.ts`, `tests/sim/sync.test.ts`.
**Interfaces:**
```ts
export class Physics { static create(): Promise<Physics>; world: RAPIER.World; step(): void /* 1/60 s */;
  addElement(id: number, def: ElementDef, pose: { p: Vec3; yaw: number; tilt: number; length: number }, type: 'kinematic' | 'dynamic' | 'fixed'): void;
  setKinematicPose(id: number, p: Vec3, q: [number, number, number, number]): void; makeDynamic(id: number, impulse?: Vec3): void; remove(id: number): void;
  pose(id: number): { p: Vec3; q: [number, number, number, number] } | undefined; dynamicCount(): number; hash(): string /* rounded poses of all bodies */ }
export class Sync { constructor(s: Structure, ph: Physics); rebuild(): void; applyDisplacements(u: Float64Array, nodeOf: Map<NodeKey, number>, scale: number, ground: Vec3): void;
  fail(ids: number[]): number[] /* returns all ids that became dynamic, incl. newly ungrounded */ }
```
Colliders are cuboids from `size` (voussoirs use convex hulls), with mass from the material density. Solver iterations: 8. Masonry elements are added `dynamic`. Frame and concrete elements are added `kinematic`. `fail()` marks the failed elements plus everything that `groundedIds()` no longer reaches as dynamic.
- [ ] **Step 1: Failing tests** (Node + Rapier):
  - A 2-storey column stack: after `fail([bottomColumnId])` the upper column is dynamic, and after 120 steps its y has dropped by more than 1 m.
  - Determinism: the same scripted sequence run twice gives an identical `hash()`.
  - `dynamicCount()` never exceeds 400; extra debris is put to sleep or removed once it settles below ground.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(sim): rapier wrapper and structure sync`.

### Task 13: Renderer, camera and game loop
**Files:** Create `src/render/scene.ts`, `src/render/textures.ts`, `src/render/meshes.ts`, `src/render/camera.ts`, `src/game/game.ts` (loop only), `src/game/clock.ts`; modify `src/main.ts`; create `tests/unit/clock.test.ts`, `tests/e2e/boot.mjs`.
**Interfaces:**
```ts
export class Clock { constructor(secondsPerDay: number /* 6 */); tick(realDt: number): number /* clamped dt ≤ 0.1 */; pause(): void; resume(): void; day(): number; skipDay(): void; paused: boolean }
export class View { constructor(canvas: HTMLCanvasElement); addElement(id: number, def: ElementDef, length: number): void; setPose(id: number, p: Vec3, q: number[]): void; remove(id: number): void;
  setTint(id: number, rgb: number | null): void; resize(): void; render(): void; quality: 0 | 1 | 2 }
export class OrbitCam { constructor(cam: THREE.PerspectiveCamera); orbit(dx: number, dy: number): void; zoom(f: number): void; focus(p: Vec3): void; siteCam(on: boolean): void /* fixed corner "site camera" preset; also used by the time-lapse */ }
```
The look: a warm sky gradient, a hemisphere light plus one shadow-casting sun, and canvas-generated textures (concrete speckle, timber grain, stone, steel paint). Pixel ratio = min(devicePixelRatio, [1, 1.5, 2][quality]).
- [ ] **Step 1: Failing test (Review Focus 1):** `Clock.tick(5)` returns 0.1. While paused, `tick` returns 0 and the day doesn't advance. `skipDay` adds 1.
- [ ] **Step 2–4:** Implement the clock to PASS. Then build View/OrbitCam and wire `game.ts`: fixed 60 Hz physics accumulator, render every frame, and pause on `document.visibilitychange` when hidden.
- [ ] **Step 5:** `tests/e2e/boot.mjs`: build, preview, open with iPhone 15 emulation, wait for `window.__tg?.ready`, check there are no console errors, and save `artifacts/boot.png`. Run `npm run build && node tests/e2e/boot.mjs` → prints `BOOT OK`.
- [ ] **Step 6:** Commit `feat(render): scene, textures, orbit camera, fixed-step loop`.

### Task 14: Crane view, gestures and placing pieces (playable in the sandbox)
**Files:** Create `src/render/crane-view.ts`, `src/input/gestures.ts`, `src/ui/hud.ts`, `src/ui/palette.ts`, `src/ui/styles.css`; modify `src/game/game.ts`; create `tests/e2e/place.mjs`.
**Interfaces:**
```ts
export interface Gestures { onDrive(cb: (x: number, z: number) => void): void; onOrbit(cb: (dx: number, dy: number) => void): void; onPinch(cb: (f: number) => void): void; onTap(cb: (sx: number, sy: number) => void): void }
// game.ts debug API (always present):
window.__tg = { ready: boolean; state(): { chapter: string; height: number; placed: number; failed: number; day: number; incidents: number };
  pick(kind: string): void; nearestSlot(): Slot | null; driveTo(slotKey: string): Promise<void>; land(): boolean; release(): void;
  autobuild(steps?: number): Promise<void>; runTest(): Promise<{ passed: boolean }>; fps(): number }
```
Controls:
- One-finger drag on the ground plane = crane target. Two fingers = orbit. Pinch = zoom.
- The right edge has a hoist rocker. The bottom of the screen has a palette of the chapter's allowed kinds.
- Picking a kind hangs it on the hook. Valid slots show as ghosts.
- **LAND** is enabled when the payload is within 0.4 m horizontally and 0.35 m vertically of a slot and the bob speed is < 0.6 m/s. Landing snaps the piece over 0.2 s.
- **RELEASE** drops the piece as dynamic debris.
- A payload that overlaps intact structure is tinted red and can't land (a clash).
- [ ] **Step 1:** Write `tests/e2e/place.mjs`: in the sandbox, `pick('steel-column')`, `driveTo(firstSlot)`, wait until LAND is enabled, `land()` → `state().placed === 1`. Run → FAIL.
- [ ] **Step 2:** Implement until it PASSes; save the screenshot `artifacts/place.png`.
- [ ] **Step 3:** Commit `feat: crane control, gestures and slot landing`.

---

## M2b: Engineering in the loop

### Task 15: Re-solve, stress view, member card and failures
**Files:** Create `src/render/stress.ts`, `src/ui/member-card.ts`; modify `src/game/game.ts`; create `tests/sim/failure.test.ts`.
**Interfaces:**
```ts
export function utilColor(u: number): number;   // <0.5 blue 0x3d7bd9 → 0.8 amber 0xf0a020 → ≥1 red 0xe03c31, linear blend
export interface EngState { util: Map<number, CheckResult>; lastFailure?: { id: number; check: CheckResult } }
// game.ts: evaluate(loads: FLoad[]): EngState   — called on every structure change and at 10 Hz during tests
```
On utilisation > 1 for any intact permanent member: `Sync.fail([id])`, a toast shows the CheckResult text (e.g. "Beam B3-4 failed in bending: M_Ed 182 kNm > M_Rd 160 kNm"), and the structure re-evaluates. Member labels follow the pattern `<C|B|X|S><level>-<index>`. Tapping a member opens its card: section, material, N/V/M, util and governing check.
- [ ] **Step 1: Failing tests:**
  - `utilColor(0.2)` is blue, `(0.8)` amber, `(1.2)` red.
  - Scenario: a steel portal with a deliberately overloaded beam, run through `evaluate` → that beam fails, and its columns stay intact if they still pass.
  - Progressive collapse: failing a column fails/drops the members it supported.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat: utilisation, stress view, member card, explainable failure`.

---

## M3: Ragdoll crew

### Task 16: Ragdoll rig and crew behaviour
**Files:** Create `src/sim/ragdoll.ts`, `src/sim/crew.ts`, `src/render/crew-view.ts`, `tests/sim/ragdoll.test.ts`.
**Interfaces:**
```ts
export class Ragdoll { constructor(ph: Physics, at: Vec3, vel: Vec3); bodies: number; pelvis(): Vec3; atRest(): boolean; attachLanyard(anchor: Vec3, length: number /* 1.8 */): void; dispose(): void }
export type WorkerState = 'idle' | 'walk' | 'carry' | 'ride' | 'ragdoll' | 'getup' | 'celebrate' | 'dangle';
export class Crew { constructor(ph: Physics, s: Structure, count: number /* 6 */); update(dt: number): void; knock(ids?: number[]): void; celebrateAt(p: Vec3): void;
  workers: { id: number; state: WorkerState; pos: Vec3; name: string }[]; incidents: number }
```
The rig is 11 bodies (pelvis, torso, head with hard hat, 2 upper and 2 lower arms, 2 upper and 2 lower legs, 80 kg total). Hips, shoulders and neck use spherical joints; knees and elbows use revolute joints with limits. A worker that is standing is a kinematic capsule driven by the Rapier character controller, with procedurally animated limbs.

They become a ragdoll when:
- the element under them goes dynamic,
- debris hits them with a contact force event above 3 kN,
- or ground acceleration exceeds 3 m/s².

A ragdoll counts as at rest after 2 s with speed < 0.2 m/s; the worker then gets up (pelvis lerps back to standing over 0.8 s), and the incident counter goes up by 1. With edge protection on that level, a lanyard to the nearest edge anchor is attached instead of falling.
- [ ] **Step 1: Failing tests:**
  - A ragdoll dropped from 5 m comes to rest within 6 s at y < 0.5.
  - With a lanyard anchored at (0,5,0), length 1.8, the pelvis y settles in [2.5, 3.6] (dangling).
  - Determinism: the same drop twice gives the same `pelvis()`.
- [ ] **Step 2–5:** FAIL → implement → PASS (then wire into game.ts, with workers riding the hook to upper floors) → commit `feat(sim): ragdoll crew`.

---

## M4: Chapters

### Task 17: Chapter framework and chapters 1–2 (masonry)
**Files:** Create `src/game/chapters/index.ts`, `c1-trabeated.ts`, `c2-arch.ts`, `tests/sim/masonry.test.ts`.
**Interfaces:**
```ts
export interface ChapterDef { id: string; n: number; title: string; method: string; mode: Mode; siteNotes: string[];
  brief: { targetHeight: number; budget: number; windSpeed: number; pga: number; soil: string };
  grid: Grid; crane: CraneSpec; palette: string[]; prebuilt: { kind: string; slot: Slot }[]; extraSlots?: Slot[];
  test: 'wind' | 'seismic' | 'strike-centering' | 'strike-props'; solution: string[] /* slot keys, in order, used by autobuild */ }
export const CHAPTERS: ChapterDef[];
```
**C1 Trabeated:** 0.6 m grid. The target is 3.0 m, with 2 tiers of post and lintel. Each lintel is checked with `checkLintel` using point loads from whatever sits on it; a lintel that fails splits into two dynamic halves.

**C2 Arch:** piers at 4 m centres, a 9-voussoir semicircular arch, centering prebuilt. The test `strike-centering` removes the centering after a 1.5 s slow-motion wedge animation. The target is a 6 m 2-tier arcade.

Site notes are 3–4 real one-liners each. For example: "Lintels fail in tension at the soffit: stone is strong in compression, weak in bending." and "The centering carries the arch until the keystone locks the ring in compression."
- [ ] **Step 1: Failing tests** (Rapier):
  - Arch with all voussoirs plus keystone, centering removed → after 5 s every voussoir has moved < 0.05 m.
  - Without the keystone → at least 3 voussoirs drop > 0.5 m.
  - A C1 tier with an overloaded 3 m lintel → it splits into 2 dynamic halves.
  - Every chapter's `solution` autobuilds without hitting an invalid slot (validated through `slotsFor`).
- [ ] **Step 2–5:** FAIL → implement (tune friction or voussoir shape if the arch test fails; never fake it) → PASS → commit `feat(chapters): trabeated and arch chapters`.

### Task 18: Chapters 3–4 (timber, steel) and wind/seismic commissioning
**Files:** Create `c3-timber.ts`, `c4-steel.ts`; modify `src/game/game.ts` (`runTest`); create `tests/sim/commissioning.test.ts`.
**Rules:**
- The commissioning test lasts 12 s. Wind uses v(t) = v_b(0.7 + 0.3·gust); seismic uses elfForces × groundAccel(t)/(pga·g).
- The solver re-runs at 10 Hz. Visual sway = solver u × 25, plus ground offset (∬a).
- **Pass:** no permanent member failed and the max util stays ≤ 1.
- During construction, every placement is checked against construction-stage wind at 0.6 v_b, so an unbraced erection can collapse mid-build.

**C3 Timber:** 3 storeys × 3.0 m, a 3 m bay grid, pegged (pinned) joints, so braces are essential. v_b = 26 m/s.
**C4 Steel:** 6 storeys × 3.6 m, 6 m bays. The player chooses shear or moment beams and X-bracing. v_b = 30 m/s, pga = 0.15 g.
- [ ] **Step 1: Failing tests:**
  - An unbraced C3 frame → mechanism → it becomes dynamic at the first evaluation.
  - A C3 solution (braced) → runTest passes.
  - A C4 solution passes the wind and seismic tests.
  - C4 with every brace removed and shear connections → fails, with a failure text naming a member.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(chapters): timber and steel with commissioning tests`.

### Task 19: Chapter 5 (concrete) with site clock, pour and strike
**Files:** Create `c5-concrete.ts`; modify `src/game/game.ts`, `src/ui/hud.ts`; create `tests/sim/concrete-chapter.test.ts`.
**Rules:**
- The palette is `rc-column`, `prop`, `formwork`, `rc-slab` (a pour) and `edge-protection`, plus a **STRIKE** tool (tap a prop or formwork to remove it; the prop returns to stock, and stock props are reused, so the hire days cost less) and a **NEXT DAY** button.
- The HUD shows the day and each slab's age badge (wet / 3d / 7d / 28d).
- Each step evaluates slabs through `slabLoads`. A failing slab goes dynamic and falls onto the level below, where the impact load is added for one evaluation (pancake collapse).
- The structure is 4 storeys × 3.2 m with 7.5 m bays. The test is `strike-props`: every remaining prop is struck, then wind runs.
- [ ] **Step 1: Failing tests:**
  - Strike the props of a 2-day-old slab → it becomes dynamic.
  - The same slab at day 28 holds.
  - Back-propped construction of 3 floors at 7-day cycles (the solution) → runTest passes.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(chapters): cast-in-place concrete with curing clock`.

---

## M5: The surprise layer

### Task 20: Final Account receipt
**Files:** Create `src/ui/receipt.ts`; modify `src/ui/styles.css`, `src/game/game.ts`.
**Behaviour:**
- Shown after topping out, or from the results screen.
- A paper strip scrolls out of the bottom of the screen (CSS transform animation, honouring reduced motion). Monospace lines are grouped by section; then subtotal, prelims 12%, contingency 5%, TOTAL, GFA and cost/m² GFA.
- A stamp reads "WITHIN BUDGET" or "OVER BUDGET".
- **EXPORT CSV** downloads `boqCsv()` through a Blob URL, which works offline.
- Settings (Task 25) supply the rates and the currency symbol.
- [ ] **Step 1:** e2e `tests/e2e/receipt.mjs`: autobuild C4 → top out → the receipt's TOTAL text equals `takeoff()` from `__tg` (add `__tg.boq()`), and CSV export triggers a download event. Run → FAIL.
- [ ] **Step 2–3:** Implement → PASS → commit `feat(ui): final account receipt with CSV export`.

### Task 21: Topping-out ceremony and choreographed tests
**Files:** Modify `src/game/game.ts`, `src/sim/crew.ts`; create `src/render/fx.ts`.
**Sequence:** last permanent element landed → camera flies to the roof → the crew rides the hook to the roof → a ragdoll plants a small evergreen tree with a ribbon (procedural mesh) → a 2 s beat → the commissioning test runs with the crew still on the roof → result. C2 uses the slow-motion wedge strike instead (timescale 0.25 for 1.5 s).
- [ ] **Step 1:** e2e `tests/e2e/topout.mjs`: autobuild C3 → `state()` shows phase `ceremony`, then `testing`, then `passed`; take screenshots at each phase. FAIL → implement → PASS.
- [ ] **Step 2:** Commit `feat: topping-out ceremony`.

### Task 22: Time-lapse replay and video export
**Files:** Create `src/game/recorder.ts`, `src/ui/timelapse.ts`, `tests/unit/recorder.test.ts`.
**Interfaces:**
```ts
export type SiteEvent = { t: number; day: number; type: 'place' | 'remove' | 'fail' | 'strike' | 'pour'; id: number; kind: string; slot: Slot };
export class Recorder { log(e: SiteEvent): void; sample(t: number, poses: Map<number, { p: Vec3; q: number[] }>): void /* 20 Hz ring buffer, 30 s */; events: SiteEvent[]; frames(): { t: number; poses: Map<number, { p: Vec3; q: number[] }> }[] }
```
Playback:
- A 20 s build time-lapse from a fixed site camera; the sun angle follows the site day fraction, so day and night roll by.
- Then any collapse at 0.25× speed, shown from 3 camera presets.
- **SAVE VIDEO** records `canvas.captureStream(30)` with MediaRecorder, using the first supported type of `video/webm;codecs=vp9`, `video/webm` or `video/mp4`.
- [ ] **Step 1: Failing tests:** the ring buffer keeps ≤ 600 frames; events replay in time order; frames are trimmed to the last 30 s.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat: 4D time-lapse and collapse replay`.

### Task 23: X-ray load path
**Files:** Create `src/render/xray.ts`; create `tests/unit/xray.test.ts`.
**Interfaces:** `export function loadPathSegments(s: Structure, r: FrameResult | null, masonryWeights?: Map<number, number>): { a: Vec3; b: Vec3; force: number; compression: boolean }[]`.
- **Frame mode:** one segment per member, with force = |N|.
- **Masonry:** each element passes the weight of everything above it to its supporters.
- **Render:** members become glass (opacity 0.12); lines use tube geometry with radius ∝ √force, and animated dashes flow toward the foundations along compression members. Compression lines are amber and tension lines cyan.
- [ ] **Step 1: Failing tests:**
  - A portal under gravity → the column segments are compression, and the force in each is ≈ half the total load.
  - A 3-block masonry stack → the bottom block's segment carries 3× a block's weight.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(render): x-ray load path`.

### Task 24: Sandbox, phone-shake earthquake and tilt wind
**Files:** Create `src/game/chapters/sandbox.ts`, `src/input/motion.ts`, `tests/unit/motion.test.ts`.
**Interfaces:**
```ts
export class Motion { static async enable(): Promise<'granted' | 'denied' | 'unavailable'>; shakeLevel(): number /* 0..1, smoothed |a| − g */; tilt(): [number, number] }
```
- The sandbox: a 4×4 grid of 6 m bays, 10 levels, every kind available, and WIND / QUAKE / SHAKE buttons.
- **Shake:** with permission, ground accel = shakeLevel × 0.5 g live.
- **Tilt:** sets the wind direction.
- **Fallback:** if permission is denied or unavailable, hold-to-shake on an on-screen button. **(Review Focus 2)**
- [ ] **Step 1: Failing tests** (fake `window`):
  - No `DeviceMotionEvent` → `'unavailable'`.
  - `requestPermission` rejects → `'denied'` with no throw.
  - Synthetic events at 2g → shakeLevel > 0.5.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat: sandbox with phone-shake earthquake`.

---

## M4b: Game flow, settings and save

### Task 25: Screens, scoring, save and settings
**Files:** Create `src/ui/screens.ts`, `src/ui/settings.ts`, `src/game/score.ts`, `src/game/save.ts`, `tests/unit/score.test.ts`, `tests/unit/save.test.ts`.
**Interfaces:**
```ts
export function score(r: { passed: boolean; height: number; target: number; total: number; budget: number; incidents: number; meanUtil: number }): { points: number; stars: 0 | 1 | 2 | 3 };
// points = passed ? round(1000·min(h/target,1.5)·min(budget/total,1.5)·(0.5+0.5·clamp(meanUtil,0,1))) − 50·incidents : 0, floored at 0
// stars: 1 passed; 2 also total ≤ budget; 3 also meanUtil ≥ 0.5 and incidents = 0
export interface SaveData { v: 1; unlocked: number; best: Record<string, { stars: number; points: number; total: number }>; rates: Record<string, number>; currency: string; quality: 0 | 1 | 2 | null }
export function load(storage?: Storage): SaveData; export function save(d: SaveData, storage?: Storage): void;
```
Screens:
- **Title:** attract mode, where the crane autobuilds C4 in the background.
- **Chapter select:** cards with method, stars and lock.
- **Brief:** target, budget, wind and seismic, site notes.
- **Results:** score, stars, plus Final Account, Time-lapse and Next buttons.
- **Settings:** rates table (editable numbers), currency, quality (Auto/Low/Med/High), sound.
- [ ] **Step 1: Failing tests:**
  - The score formula cases, including over-budget giving 1 star, and incidents reducing points.
  - `load()` with storage that throws on access → defaults. **(Review Focus 4)**
  - Corrupt JSON → defaults.
  - A round trip preserves rates.
- [ ] **Step 2–5:** FAIL → implement → PASS → commit `feat(ui): game flow, scoring, settings, save`.

---

## M6: Offline and polish

### Task 26: Procedural audio and haptics
**Files:** Create `src/audio/sfx.ts`.
**Interfaces:** `export const sfx: { unlock(): void; play(name: 'land' | 'clank' | 'creak' | 'crack' | 'rumble' | 'thud' | 'ratchet' | 'cheer' | 'stamp', intensity?: number): void; setEnabled(on: boolean): void; haptic(ms: number): void }`.
WebAudio only: noise bursts and filtered oscillators. `unlock()` runs on the first user gesture. `haptic` uses `navigator.vibrate` when it exists and is a silent no-op otherwise.
- [ ] **Step 1:** A unit test with a fake AudioContext: `play` before `unlock` doesn't throw, and `haptic` without `navigator.vibrate` doesn't throw. FAIL → implement → PASS. Wire sounds to the events.
- [ ] **Step 2:** Commit `feat(audio): procedural sfx and haptics`.

### Task 27: PWA, icons and an offline e2e
**Files:** Modify `vite.config.ts`; create `scripts/make-icons.mjs`, `public/icons/{192,512,maskable-512,apple-180}.png`, `tests/e2e/offline.mjs`.
**Config:** VitePWA `registerType: 'autoUpdate'`, `workbox.globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}']`, `maximumFileSizeToCacheInBytes: 8e6` (Rapier is inlined). Manifest: `name: 'TOPPING OUT'`, `display: 'standalone'`, `orientation: 'any'`, `start_url: './'`, `scope: './'`. Add `<link rel="apple-touch-icon">` to index.html. The icon is a crane jib over a tower silhouette, in SVG, rendered to PNG by the script.
- [ ] **Step 1:** Write `tests/e2e/offline.mjs`: load the preview, wait for `navigator.serviceWorker.ready`, `context.setOffline(true)`, reload → `__tg.ready` within 10 s → prints `OFFLINE OK`. Run → FAIL.
- [ ] **Step 2:** Implement → PASS. **Step 3:** Commit `feat: installable offline PWA`.

### Task 28: Quality tiers and performance
**Files:** Modify `src/render/scene.ts`, `src/game/game.ts`; create `tests/e2e/perf.mjs`.
Auto tier: start at 2. If the median frame time is > 22 ms over 3 s, drop a tier (tier 1: shadows 1024 and DPR 1.5; tier 0: no shadows and DPR 1). Use InstancedMesh for kinds with more than 30 instances.
- [ ] **Step 1:** `perf.mjs`: autobuild C4 under a 4× CPU throttle (CDP `Emulation.setCPUThrottlingRate`) and log the median frame time and the tier chosen. It asserts only no errors and dynamicCount ≤ 400. **The frame time is logged as a regression signal, not a pass/fail.**
- [ ] **Step 2:** `tests/e2e/phones.mjs`: iPhone SE (375×667) and Pixel 7 screenshots of every screen and chapter, plus a mid-game rotation (swap the `setViewportSize` dimensions) → assert no two HUD control bounding boxes intersect and the canvas size matches the viewport. **(Review Focus 5)** Run → FAIL → fix layout → PASS.
- [ ] **Step 3:** Commit `perf: quality tiers, instancing and phone layout e2e`.

---

## M5 stretch (after the MVP ships)
### Task 29: Chapter 6, core and outrigger
A slip-formed core as a column cluster that climbs 1 level per 2 site days, with floors cantilevered from it and outrigger trusses at mid-height and the top. Test: drift under v_b = 35 drops ≥ 30% with the outriggers. Commit `feat(chapters): core and outrigger`.
### Task 30: Secret chapter 7, lift-slab
All slabs are cast stacked at ground level around the columns; a JACK action raises the top slab one level per press, and slabs are locked with collars. Test: the jack sequence reaches the target with no slab failure; skipping the collars fails. Unlocked by 3 stars on C5. Commit `feat(chapters): lift-slab`.
### Task 31: Tuned mass damper
A TMD element on the roof as a pendulum mass (2% of building mass), tuned to the frame's first period (estimated from a lateral unit load: T = 2π√(m/k)). Test: peak drift in the seismic test drops ≥ 20%. Commit `feat: tuned mass damper`.

---

## M7: Ship
### Task 32: Deploy and hand over
- [ ] Push `main` → CI green → the Pages URL serves the game; run `offline.mjs` against the Pages URL.
- [ ] Make a short gameplay GIF from the e2e screenshots: `ffmpeg` from `/opt/pw-browsers/ffmpeg-*`, or the `ffmpeg` on PATH if there is one.
- [ ] Send the user the URL, screenshots and GIF, plus install steps (Add to Home Screen → airplane mode → play).
- [ ] Use `superpowers:finishing-a-development-branch`.
