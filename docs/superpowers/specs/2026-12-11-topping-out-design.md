# TOPPING OUT: offline 3D tower-building game (plan)

## Context
You asked for an original, offline mobile game about building towers. It should be architectural and 3D, inspire through real construction methods, use real physics with ragdolls, and above all surprise you. You also asked what has to be installed or enabled before the build starts.

Starting point: `/home/user` is empty and this cloud container is wiped after the session. Node 22, npm, Chromium, Playwright and ffmpeg are already installed. three.js 0.187, Rapier 0.21, Vite 8 and vite-plugin-pwa 2 are all reachable on npm. The Android SDK host (`dl.google.com`) is blocked. No computer is attached, so there's no Xcode, Unity or Unreal.

**Decided with you:**
- **Delivery:** an installable offline web app (PWA). Open the link once on iPhone or Android, choose "Add to Home Screen", and from then on it plays fully offline.
- **Code home:** a GitHub repo you create. I attach it and commit as I go. GitHub Pages hosts the installable build.
- **Audience:** architects and engineers. That means real units (kN, kNm, MPa, m³, t), real section and connection capacities, utilisation ratios, and failures that are hard but explainable.

**Working title:** *TOPPING OUT* (easy to rename).

---

## 1. Install and enable before building (your action list)

| # | What | Who | Why |
|---|------|-----|-----|
| 1 | **Create an empty GitHub repo**, public so Pages is free (e.g. `tower-game`), and send me `owner/name` | **You** | The container is wiped. The repo keeps the code and history and hosts the game |
| 2 | In the repo, go to **Settings → Pages → Source: "GitHub Actions"** | **You** (one click) | Lets the deploy workflow publish the installable game |
| 3 | Attach the repo to this session with **push** access | Me (`add_repo`) | So I can clone, commit and push. git and the `gh` CLI work once it's attached, even though the GitHub *plugin* failed to connect |
| — | **No new connectors.** Gmail, Drive, Sheets and the rest aren't needed. Canva is optional, only for icon or splash art | — | The game is fully procedural: no downloaded assets or licensing questions |
| — | **No new plugins or skills.** Everything needed is already enabled (list below) | — | — |
| opt | Allow `dl.google.com` in this environment's network, **only if** you later want an Android APK (Capacitor wrapper of the same build) | You approve the prompt | It's where the Android SDK downloads from. Not needed for the PWA |

**Skills I'll use (already enabled, nothing to install):**
- `superpowers:brainstorming` (now) → write the design doc into the repo at `docs/superpowers/specs/2026-12-11-topping-out-design.md` and check it myself as the builder would.
- `superpowers:writing-plans` → break this plan into bite-size tasks at `docs/superpowers/plans/`.
- `superpowers:executing-plans` (I implement it myself in this session; `subagent-driven-development` only if you ask for subagents).
- `superpowers:test-driven-development` → structural solver, quantity takeoff, curing model, erection-sequence rules.
- `superpowers:verification-before-completion` and `requesting-code-review` at each milestone; `finishing-a-development-branch` at the end.
- `modern-web-guidance` (required for the HTML/CSS/JS work: PWA, service worker, pointer and touch events, DeviceMotion permission on iOS).
- `frontend-design` → HUD, menus, site-notes cards and the final output screens.
- `run` → launch and screenshot the app during development.
- Optional: a private preview on claude.ai via `claude-artifacts` (`publish_files`), checked with `anthropic-skills:artifact-emulator`.
- **Not used:** Unity and Unreal skills (no editor here), and mojulo (its game shell composes worlds into levels and doesn't fit a live physics sandbox; it would add a dependency for no gain).

**npm dependencies:** `three`, `@dimforge/rapier3d-compat` (its WASM is inlined, so it works offline), `vite`, `vite-plugin-pwa` (Workbox precache), `typescript`, `vitest`. For browser tests I'll use the **preinstalled** Playwright through plain Node scripts (`require('playwright')`): no `playwright install`, and no pinned `@playwright/test` version to clash with it.

---

## 2. Approaches considered
- **Physics engine: Rapier (chosen).** It runs as fast WASM, is deterministic (so replays are exact), and supports joints with motors (ragdolls that try to stay upright), contact-force events and joint impulses. *cannon-es* is pure JS and its stacking is less stable. *ammo.js* (Bullet) is heavy and awkward to use.
- **How structures fail: a hybrid (chosen).**
  - Masonry chapters use pure contact physics, so arches really stand by thrust and friction.
  - Frame chapters (timber, steel, concrete) add a small **3D direct-stiffness frame solver** that runs alongside the physics. It computes N/V/M, a utilisation ratio and the governing check for each member and connection. When utilisation goes over 1.0, that member's Rapier joint is released and the physics plays out the collapse.
  - Result: every failure can be explained, e.g. "Beam B3-4 failed in bending: M_Ed 182 kNm > M_Rd 160 kNm".
  - Rejected: physics alone (joint impulses are too noisy for an engineering audience), and full FEA (too slow on a phone).
- **Rendering: three.js** with instanced meshes, one shadow-casting sun, and pixel ratio capped at 2. **The UI is a DOM overlay**, which gives crisp text and accessibility.

---

## 3. The game (the parts you can see)

**Core loop:** take on a site brief (height target, budget, soil, wind and seismic zone) → erect the tower with a **tower crane** in a real construction sequence → install and later strike the **temporary works** → pass the **commissioning test** → get scored on height, cost, safety and structural efficiency.

- **The crane is the controller.** Slew, trolley and hoist with one thumb. The hook swings as a real pendulum, so landing a beam takes skill, and wind gusts make it harder. A two-finger orbit/pinch camera, plus a "site camera" mode.
- **Real sequence rules.** No slab without supports. Concrete needs formwork, then the pour, then curing time. Members need connections: pinned, bolted shear, moment, mortise-and-tenon, each with a real capacity. Temporary works (props, shoring, falsework, back-propping, edge protection) must go up and come down.
- **Stress view:** members are coloured by utilisation (blue → amber → red). Tap any member for its engineering card: section, material, forces, utilisation and governing check.
- **The ragdoll site crew** wear hard hats. They walk the floors, ride the hook, carry pieces and add live load. When something gives way they tumble with full ragdoll physics, then pick themselves up. Nobody gets hurt; there's an incident counter on the site board.
- **"Site notes":** one-line, real methodology notes for each chapter.

**Chapters** (a construction method each; all generic, real-world techniques):
1. **Trabeated:** post and lintel in stone. Span limits; lintels crack in tension.
2. **Arch and centering:** lay voussoirs on timber falsework, then set the keystone.
3. **Timber frame:** pegged mortise-and-tenon joints, knee braces, racking under wind.
4. **Steel skeleton:** column splices, shear versus moment connections, X-bracing, erection order.
5. **Cast-in-place concrete:** formwork, rebar, the pour, a curing clock, back-propping, striking.
6. **Core and outrigger:** a slip-formed core climbs continuously, floors follow, outriggers control drift.
- **Sandbox:** every method unlocked, with free build and testing.

**First playable target (MVP):** chapters 1–5 plus the sandbox. Chapter 6 and the extras marked "stretch" in the spoiler section come after, as time allows.

---

## 4. ⚠️ SPOILERS: the surprise layer (skip this section to stay surprised)
<details>
<summary>Open only if you want to know</summary>

1. **The Final Account.** Every element is measured as you place it: m³ concrete, t of rebar and steel, m² of formwork, number of bolts, crane hours, labour hours, temporary works. At topping out, the game prints a **Bill of Quantities** as a long paper strip, with item refs, units, quantities, rates, amounts, preliminaries, contingency and **cost/m² GFA**. Unit rates can be edited in Settings, so you can load your own rates. It exports to CSV offline. Score = height per cost, with utilisation efficiency as a bonus (an over-designed tower scores lower).
2. **Topping-out ceremony.** When the last member lands, the crew climbs to the roof and plants the topping-out tree (the real tradition). Then, while they're still standing up there, the **commissioning test** starts: a design-wind storm or a design earthquake.
3. **Shake your phone = earthquake.** In the sandbox, physically shaking the device drives the ground motion (DeviceMotion, with the iOS permission prompt). Tilting sets the wind direction.
4. **Strike the centering.** In chapter 2 a ragdoll knocks out the wedges in slow motion. The arch either stands on thrust alone or it doesn't.
5. **Concrete has a clock.** Strength grows over compressed "days" (roughly 7 days ≈ 70% and 28 days = 100% strength). Strike the props early and the slab sags, cracks and falls through the floors below.
6. **Edge protection matters.** With harnesses and edge protection in place, workers who are knocked off dangle safely on their lanyards (a rope joint) instead of falling. Safety turns into physics comedy.
7. **4D time-lapse.** The whole build replays from a fixed site camera, with the sun arcing through day and night and the crane swinging. Any collapse is shown in slow motion from three cameras. Save it as a video (WebM, through MediaRecorder, offline).
8. **The X-ray load path.** One tap and the tower turns glass, and animated lines of force flow from the roof down to the foundations, thick where load concentrates.
9. **Secret chapter 7: lift-slab** *(stretch)*. Cast every slab stacked at ground level, then jack them up the columns floor by floor. A real method, and the one nobody expects.
10. **Tuned mass damper** *(stretch)*. An unlockable pendulum for the top of the tower. Watch drift drop during the earthquake.
</details>

---

## 5. Technical architecture (repo layout)
```
tower-game/
  index.html · vite.config.ts · tsconfig.json · package.json
  public/            manifest.webmanifest, icons (generated procedurally to PNG at build time)
  src/
    main.ts                 boot, fixed-timestep loop (physics 60 Hz, render at display rate)
    core/renderer.ts        three.js scene, sun and shadows, instancing, quality tiers
    core/physics.ts         Rapier world wrapper, step, joint add/release, events
    core/input.ts           pointer and touch gestures, crane thumb controls, DeviceMotion
    build/catalog.ts        element catalogue: dims, material (E, fy, fck, density), section props, unit rates
    build/connections.ts    connection types + capacities → Rapier joint types
    build/crane.ts          tower crane: slew, trolley, hoist; hook pendulum (rope joint)
    build/placement.ts      snapping grid, validation, erection-sequence rules
    eng/frame-solver.ts     3D direct-stiffness method, banded Cholesky (pure TS, tested)
    eng/checks.ts           member and connection checks → utilisation + governing check
    eng/curing.ts           concrete strength-gain curve
    sim/ragdoll.ts          worker ragdoll: capsules + spherical/revolute joints, motorised balance
    sim/crew.ts             crew behaviour: walk, carry, ride hook, flee, celebrate, get up
    sim/loads.ts            wind gusts, ground motion (scripted + device shake), live load
    game/chapters/*.ts      chapter data: site, brief, allowed elements, site notes, test
    game/score.ts · game/takeoff.ts (quantities and pricing) · game/replay.ts (input log → deterministic replay)
    ui/                     HUD, crane pad, member card, menus, output screens (DOM + CSS)
    audio/sfx.ts            procedural WebAudio (no audio files)
  tests/unit/               vitest
  tests/e2e/*.mjs           Node + preinstalled Playwright, phone emulation
  .github/workflows/ci.yml  test → build → deploy to Pages
```
**Mobile budget:** ≤ 400 dynamic bodies (8 workers × ~11 bodies each); the solver re-runs only when the structure changes, and at about 10 Hz during tests; quality tiers chosen by measured frame time.

---

## 6. Build sequence (one commit and push per milestone)
- **M0 Setup:** attach the repo; scaffold Vite + TS + vitest; CI workflow for test, build and Pages deploy; design doc + `writing-plans` task plan committed.
- **M1 Engine core:** renderer, physics loop, touch camera, catalogue, placement, crane with pendulum hook, connections as joints.
- **M2 Engineering layer** (TDD): frame solver, checks, utilisation → joint release, stress view, member card, curing model.
- **M3 Ragdoll crew:** ragdoll rig, balance motors, walking and carrying, knock-down and get-up, lanyard behaviour.
- **M4 Chapters 1–5 + sandbox:** briefs, site notes, sequence rules, commissioning tests, scoring.
- **M5 Surprise layer:** the items in section 4 (stretch items last).
- **M6 Offline + polish:** PWA precache, home-screen install, procedural icons and audio, quality tiers, haptics where supported.
- **M7 Ship:** deploy to Pages, verify end to end, send you the URL, screenshots and a short gameplay GIF.

---

## 7. Verification
- **Unit (vitest):**
  - The solver against textbook cases: simply supported beam M = wL²/8, cantilever tip deflection PL³/3EI, a portal frame under sway.
  - Quantity takeoff of a known build against hand-calculated quantities and amounts.
  - The curing curve; the sequence rules.
- **Physics scenario tests** (headless, scripted inputs):
  - An arch with its keystone stands after the centering is struck; without the keystone it collapses.
  - Props struck before cure fail; after cure they hold.
  - A braced timber frame survives design wind; an unbraced one racks.
  - **Determinism:** the same input log replayed twice gives the same final-state hash.
- **E2E (preinstalled Playwright, iPhone 15 + Pixel 7 emulation):**
  - The game boots with WebGL.
  - A scripted chapter can be completed.
  - Screenshots of each chapter at deviceScaleFactor 2.
  - **Offline:** load once, wait for the service worker, `context.setOffline(true)`, reload → the game boots and plays.
  - Frame-time logged under CPU throttling as a *regression* signal only. Headless Chromium renders in software, so real smoothness needs your phone.
- **On your phone:** open the Pages URL → Add to Home Screen → turn on airplane mode → play.

## 8. Calls I made (for you to check)
- The working title *TOPPING OUT*.
- Chapters 1–6 as the method list, and the MVP being 1–5 plus the sandbox.
- A procedural art style (clean architectural-model look: warm concrete, timber, steel, a soft sky) rather than imported 3D assets.
- SI units, generic section and connection catalogues (simplified, not tied to one design code), and editable unit rates.
- Implementing inline myself rather than spawning subagents (cheaper on this plan; say if you'd prefer subagents).
