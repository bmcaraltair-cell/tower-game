import * as THREE from 'three';
import { ELEMENTS, type ElementDef } from '../build/catalog';
import { parseNode, slotsFor } from '../build/slots';
import type { Structure } from '../build/structure';
import { createGestures } from '../input/gestures';
import { OrbitCam } from '../render/camera';
import { CraneView } from '../render/crane-view';
import { CrewView } from '../render/crew-view';
import { View } from '../render/scene';
import { Crane } from '../sim/crane';
import { Crew } from '../sim/crew';
import { DT, Physics } from '../sim/physics';
import { qYawTilt, type Quat } from '../sim/quat';
import { openSlot, solutionKey } from './chapters';
import { Commissioning, SOLVE_DT, SWAY_SCALE, TEST_TIME, constructionLoads, specFor, type TestSpec } from './commission';
import { Sync } from '../sim/sync';
import type { Slot, Vec3 } from '../types';
import { Hud } from '../ui/hud';
import { MemberCard } from '../ui/member-card';
import { applyStress } from '../render/stress';
import type { FLoad } from '../eng/frame';
import { evaluate as evalStructure, memberLabel, settle, type EngState, type Failure } from './engineering';
import { Clock } from './clock';
import { SLING, clashes, hangOffset, landCheck, nearestSlot, payloadCentre, type Body, type LandCheck, type Orient } from './rigging';
import type { Site } from './site';

/** Most fixed steps run in one frame before the loop drops time (a slow device stays responsive instead of spiralling). */
const STEPS_PER_FRAME = 6;
const SNAP_TIME = 0.2;
/** striking the centering: the wedges are eased over this long (simulated s), in slow motion, lowering it this far */
const STRIKE_TIME = 1.5;
const STRIKE_DROP = 0.02;
const STRIKE_SLOWMO = 0.35;
/**
 * After the strike the ring has this long to show whether it holds, and may move no more than this (m). A sound ring
 * settles 30–50 mm in this engine as its joints bed in; one missing its keystone slumps 370 mm or more.
 */
const STRIKE_WATCH = 5;
export const STRIKE_LIMIT = 0.1;
/** how many workers are on site */
const CREW_SIZE = 6;
/** basic wind speed (m/s) for construction-stage checks on a site with no brief (the sandbox) */
const SANDBOX_WIND = 26;
/** physics ids for loose debris (released loads) start here, clear of structure element ids */
const DEBRIS_ID0 = 100000;

export interface Carry {
  kind: string; def: ElementDef; slots: Slot[]; slot: Slot | null; o: Orient; centre: Vec3; check: LandCheck | null; clash: boolean; ok: boolean;
  /** a slot the load is being flown to: it wins over a nearer neighbour (fine masonry grids put slots 0.6 m apart) */
  aim?: string;
}
interface Snap { from: { p: Vec3; q: Quat }; t: number }
export interface TestOutcome { passed: boolean; moved?: number; maxUtil?: number; failures?: string[]; kind?: string }
/** the sway being drawn: the last two solves, eased between over one solver interval */
interface Sway { from: Float64Array | null; to: Float64Array; nodeOf: Map<string, number> }

export interface DebugApi {
  ready: boolean;
  error?: string;
  game?: Game;
  state(): { chapter: string; height: number; placed: number; failed: number; day: number; incidents: number };
  pick(kind: string): void;
  nearestSlot(): Slot | null;
  driveTo(slotKey: string): Promise<void>;
  land(): boolean;
  release(): void;
  autobuild(steps?: number): Promise<void>;
  runTest(): Promise<TestOutcome>;
  /** places the chapter's known-good solution at once (no crane), for tests of what comes after the build */
  buildSolution(): number;
  fps(): number;
  speed(n: number): void;
  eng(): EngState;
  crew(): { name: string; state: string; pos: Vec3 }[];
  knock(): void;
}

declare global {
  interface Window { __tg?: Partial<DebugApi> & { ready: boolean } }
}

const defaultOrient = (def: ElementDef): Orient =>
  def.role === 'column' || def.kind === 'prop' ? { yaw: 0, tilt: Math.PI / 2, length: def.size[0] } : { yaw: 0, tilt: 0, length: def.size[0] };

/** The game: fixed 60 Hz simulation, one render per display frame, crane and HUD, paused while the page is hidden. */
export class Game {
  readonly clock = new Clock(6);
  readonly view: View;
  readonly cam: OrbitCam;
  physics!: Physics;
  site?: Site;
  structure?: Structure;
  sync?: Sync;
  crane?: Crane;
  craneView?: CraneView;
  crew?: Crew;
  crewView?: CrewView;
  hud?: Hud;
  carry: Carry | null = null;
  card?: MemberCard;
  eng: EngState = { util: new Map(), results: new Map(), mechanism: [], guyLoad: 0 };
  stressOn = false;
  /** while a commissioning test runs, mechanisms are no longer excused and loads come from the test */
  testing = false;
  commissioning: Commissioning | null = null;
  private sway: Sway | null = null;
  private testClock = 0;
  testLoads: FLoad[] = [];
  extraUdl = new Map<number, number>();
  readonly failures: Failure[] = [];
  incidents = 0;
  dropped = 0;
  private engDirty = true;
  private engClock = 0;
  private cardId: number | null = null;
  readonly fixed: ((dt: number) => void)[] = [];
  readonly perFrame: ((dt: number) => void)[] = [];
  fps = 60;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  private userPaused = false;
  private timeScale = 1;
  private snaps = new Map<number, Snap>();
  private nextDebris = DEBRIS_ID0;
  private waiters: { pred: () => boolean; resolve: () => void; reject: (e: Error) => void; until: number }[] = [];
  private readonly canvas: HTMLCanvasElement;
  private readonly ray = new THREE.Raycaster();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.view = new View(canvas);
    this.cam = new OrbitCam(this.view.camera);
    new ResizeObserver(() => this.view.resize()).observe(canvas);
    document.addEventListener('visibilitychange', this.onVisibility);
    const g = createGestures(canvas, (sx, sy) => this.pickPlan(sx, sy));
    g.onDrive((x, z) => this.crane?.target(x, z));
    g.onOrbit((dx, dy) => this.cam.orbit(dx, dy));
    g.onPinch((f) => this.cam.zoom(f));
    g.onTap((sx, sy) => this.tapAt(sx, sy));
  }

  async init(): Promise<void> {
    this.physics = await Physics.create();
  }

  /** Opens a site: structure, crane, HUD. */
  loadSite(site: Site, ui: HTMLElement): void {
    this.site = site;
    const s = site.structure;
    this.structure = s;
    this.sync = new Sync(s, this.physics);
    this.sync.onPiece = (id, def, length) => this.view.addElement(id, def, length);
    this.crane = new Crane(site.crane);
    this.craneView = new CraneView(this.view.scene, this.crane);
    this.hud = new Hud(ui, site.allowed, {
      pick: (k) => this.pick(k),
      land: () => this.land(),
      release: () => this.release(),
      hoist: (d) => this.crane?.hoist(d),
      stress: (on) => {
        this.stressOn = on;
        applyStress(this.view, this.eng.util, on);
      },
    });
    this.card = new MemberCard(ui, () => this.closeCard());
    s.onChange(() => this.refresh());
    this.refresh();
    this.crewView?.dispose();
    this.crew?.dispose();
    const crew = new Crew(this.physics, s, CREW_SIZE, 1);
    this.crew = crew;
    this.crewView = new CrewView(this.view.scene, crew);
    crew.hook = () => {
      const c = this.crane!;
      const bob = c.bobPos();
      return { bob, loaded: !!this.carry, speed: c.bobSpeed(), top: this.carry ? bob[1] - SLING : undefined };
    };
    crew.onEvent = (w, text, incident) => {
      if (incident || text.includes('lanyard')) this.hud?.toast(`${w.name} ${text}.`, 3500);
    };
    // frame the whole job: the footprint and the target height, from the default 30 m stand-off
    const g = site.grid;
    const w = Math.max(g.nx, g.nz) * g.bay;
    const h = site.chapterDef?.brief.targetHeight ?? g.levels * g.storey;
    this.cam.focus([(g.nx * g.bay) / 2, Math.min(h / 2, 7), (g.nz * g.bay) / 2]);
    this.cam.zoom(Math.max(9, 2.4 * Math.max(w, h)) / 30);
  }

  /** Open slots for a kind on this site, chapter extras (arch rings) included. */
  slots(kind: string): Slot[] {
    const s = this.structure!;
    return slotsFor(kind, s.grid, s, this.site?.extraSlots ?? []);
  }

  /** Brings bodies, meshes, crane height and the open slots in line with the structure. */
  private refresh(): void {
    const s = this.structure!;
    this.sync!.rebuild();
    for (const p of s.elements) {
      if (p.state === 'removed') this.view.remove(p.id);
      else if (!this.view.mesh(p.id)) this.view.addElement(p.id, ELEMENTS[p.kind], p.slot.length, p.slot.arc);
    }
    this.crane!.climbTo(s.height());
    if (this.carry) this.carry.slots = this.slots(this.carry.kind);
    this.craneView!.setGhosts(this.carry?.slots ?? [], this.carry?.def ?? null);
    this.engDirty = true;
    for (const k of this.site!.allowed) this.hud!.palette.setAvailable(k, this.slots(k).length > 0 || this.carry?.kind === k);
  }

  // ---- engineering ------------------------------------------------------

  /** Re-checks the structure; anything over-utilised fails, explains itself and comes down. */
  evaluate(loads: FLoad[] = this.testLoads): EngState {
    const s = this.structure;
    if (!s || !this.sync) return this.eng;
    const out = settle(s, this.sync, loads, { ...this.evalOptions(), failMechanisms: this.testing });
    this.afterEvaluation(out.state, out.failures);
    return this.eng;
  }

  /** Every check during construction: the site day, crew loads, and construction-stage wind with the guys holding what is unbraced. */
  private evalOptions() {
    return { day: this.clock.day(), extraUdl: this.extraUdl, ...constructionLoads(this.site?.chapterDef?.brief.windSpeed ?? SANDBOX_WIND) };
  }

  private afterEvaluation(state: EngState, failures: Failure[]): void {
    this.eng = state;
    if (failures.length) {
      this.failures.push(...failures);
      const more = failures.length > 1 ? ` (and ${failures.length - 1} more)` : '';
      this.hud?.toast(failures[0].text + more, 5000);
    }
    applyStress(this.view, this.eng.util, this.stressOn);
    if (this.cardId !== null) this.showCard(this.cardId);
  }

  /** Read-only check of the current structure (no failures applied). */
  check(loads: FLoad[] = this.testLoads): EngState {
    return this.structure ? evalStructure(this.structure, loads, this.evalOptions()) : this.eng;
  }

  private youngConcrete(): boolean {
    const day = this.clock.day();
    return !!this.structure?.intact().some((p) => p.kind === 'rc-slab' && day - (p.pouredDay ?? p.placedAt) < 28);
  }

  private tapAt(sx: number, sy: number): void {
    const s = this.structure;
    if (!s) return;
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    const id = this.view.pick((sx / w) * 2 - 1, -(sy / h) * 2 + 1, (i) => {
      const p = s.byId(i);
      return !!p && p.state === 'intact' && p.kind !== 'foundation';
    });
    if (id === null) this.closeCard();
    else this.showCard(id);
  }

  showCard(id: number): void {
    const p = this.structure?.byId(id);
    if (!p || p.state !== 'intact') return this.closeCard();
    this.cardId = id;
    this.card?.show({ label: memberLabel(this.structure!, p), kind: p.kind, length: p.slot.length, check: this.eng.util.get(id), result: this.eng.results.get(id) });
  }

  closeCard(): void {
    this.cardId = null;
    this.card?.hide();
  }

  // ---- crane work -------------------------------------------------------

  pick(kind: string): void {
    const s = this.structure;
    if (!s || !this.site?.allowed.includes(kind)) return;
    const def = ELEMENTS[kind];
    const o = defaultOrient(def);
    this.carry = { kind, def, slots: this.slots(kind), slot: null, o, centre: payloadCentre(this.crane!.bobPos(), def, o), check: null, clash: false, ok: false };
    this.crane!.state.payload = { kind };
    this.craneView!.setGhosts(this.carry.slots, def);
    this.hud!.palette.setActive(kind);
    this.updateCarry();
    if (this.carry.slots.length === 0) this.hud!.toast('Nothing can take this piece yet: it needs something to bear on.');
  }

  /** Standing elements as boxes, less those a slot is designed to bear on: its required neighbours and an arch's own centering. */
  private standing(slot?: Slot | null): Body[] {
    const skip = new Set(slot?.requires ?? []);
    if (slot?.arc && slot.b) skip.add(`centering:${slot.a}>${slot.b}`);
    return this.structure!
      .intact()
      .filter((p) => !skip.has(p.slot.key))
      .map((p) => ({ def: ELEMENTS[p.kind], pos: p.slot.pos, o: { yaw: p.slot.yaw, tilt: p.slot.tilt ?? 0, length: p.slot.length } }));
  }

  /** Recomputes where the slung piece hangs, the slot it is nearest, and whether it can land. */
  private updateCarry(): void {
    const c = this.carry;
    if (!c || !this.crane) return;
    const bob = this.crane.bobPos();
    const first = payloadCentre(bob, c.def, defaultOrient(c.def));
    c.slot = (c.aim && c.slots.find((x) => x.key === c.aim)) || nearestSlot(c.slots, first);
    c.o = c.slot ? { yaw: c.slot.yaw, tilt: c.slot.tilt ?? 0, length: c.slot.length } : defaultOrient(c.def);
    c.centre = payloadCentre(bob, c.def, c.o);
    c.check = c.slot ? landCheck(c.centre, c.slot, this.crane.bobSpeed()) : null;
    c.clash = clashes(c.def, c.centre, c.o, this.standing(c.slot));
    c.ok = !!c.check?.ok && !c.clash;
  }

  land(): boolean {
    const c = this.carry;
    if (!c || !c.ok || !c.slot || !this.structure) return false;
    const q = qYawTilt(c.o.yaw, c.o.tilt);
    const placed = this.structure.place(c.kind, c.slot, this.clock.day());
    this.snaps.set(placed.id, { from: { p: [...c.centre] as Vec3, q }, t: 0 });
    this.drop();
    this.crane!.ropeTo(this.crane!.state.hook - 2);
    return true;
  }

  /** Lets go of the load: it falls as loose debris. */
  release(): void {
    const c = this.carry;
    if (!c) return;
    const id = this.nextDebris++;
    this.physics.addElement(id, c.def, { p: c.centre, yaw: c.o.yaw, tilt: c.o.tilt, length: c.o.length }, 'dynamic');
    this.view.addElement(id, c.def, c.o.length);
    this.dropped++;
    this.drop();
    this.hud!.toast('Load released.');
  }

  private drop(): void {
    this.carry = null;
    if (this.crane) this.crane.state.payload = undefined;
    this.craneView?.setGhosts([], null);
    this.hud?.palette.setActive(null);
  }

  // ---- automation for tests and demos -----------------------------------

  /** Resolves once `pred` holds, checked every frame; rejects after `seconds` of simulated time. */
  until(pred: () => boolean, seconds = 30): Promise<void> {
    if (pred()) return Promise.resolve();
    return new Promise((resolve, reject) => this.waiters.push({ pred, resolve, reject, until: this.clock.elapsed + seconds }));
  }

  /** Flies the slung piece to a slot: hoist clear, travel, then lower onto it. */
  async driveTo(slotKey: string): Promise<void> {
    const c = this.carry;
    const crane = this.crane!;
    const slot = c?.slots.find((x) => x.key === slotKey);
    if (!c || !slot) throw new Error(`no open slot ${slotKey} for the load on the hook`);
    c.aim = slotKey;
    const top = crane.hookPos()[1];
    const o = { yaw: slot.yaw, tilt: slot.tilt ?? 0, length: slot.length };
    const hang = hangOffset(c.def, o);
    const clear = Math.max(this.structure!.height(), slot.pos[1]) + 1.5 + 2 * hang;
    crane.ropeTo(top - clear);
    await this.until(() => crane.ropeTarget === null || Math.abs(crane.state.hook - crane.ropeTarget) < 1e-6);
    crane.target(slot.pos[0], slot.pos[2]);
    await this.until(() => {
      const h = crane.hookPos();
      return Math.hypot(h[0] - slot.pos[0], h[2] - slot.pos[2]) < 0.05 && crane.steady;
    }, 60);
    crane.ropeTo(top - (slot.pos[1] + hang));
    await this.until(() => !!this.carry?.ok, 40);
  }

  /** Builds storey by storey in erection order (columns, beams, braces, floors), lowest storey first. */
  async autobuild(steps = 1): Promise<void> {
    const order: Record<string, number> = { column: 0, beam: 1, brace: 2, slab: 3 };
    const rank = (kind: string, slot: Slot) => {
      const role = ELEMENTS[kind].role;
      const [, k] = parseNode(slot.a);
      const storey = role === 'column' || role === 'brace' || role === 'block' ? k + 1 : k;
      return storey * 10 + (order[role] ?? 4);
    };
    for (let n = 0; n < steps; n++) {
      const s = this.structure!;
      let best: { kind: string; slot: Slot; r: number } | null = null;
      const solution = this.site!.chapterDef?.solution;
      if (solution) {
        // a chapter has a known-good erection sequence: take its next piece that can go up now
        for (const entry of solution) {
          if (s.has(solutionKey(entry).key)) continue;
          const o = openSlot(this.site!, entry);
          if (o) best = { ...o, r: 0 };
          break;
        }
      } else
        for (const kind of this.site!.allowed)
          for (const slot of this.slots(kind)) {
            const r = rank(kind, slot);
            if (!best || r < best.r) best = { kind, slot, r };
          }
      if (!best) return;
      this.pick(best.kind);
      await this.driveTo(best.slot.key);
      if (!this.land()) this.release();
    }
  }

  /** Places the chapter's known-good solution at once, skipping what already stands. Returns how many pieces went in. */
  buildSolution(): number {
    const s = this.structure!;
    let n = 0;
    for (const entry of this.site?.chapterDef?.solution ?? []) {
      if (s.has(solutionKey(entry).key)) continue;
      const o = openSlot(this.site!, entry);
      if (!o) throw new Error(`${this.site!.chapter}: ${entry} cannot go in now`);
      s.place(o.kind, o.slot, this.clock.day());
      n++;
    }
    return n;
  }

  /** Runs the chapter's commissioning test: strike the centering, or the design storm or earthquake. */
  async runTest(): Promise<TestOutcome> {
    const ch = this.site?.chapterDef;
    if (ch?.test === 'strike-centering') return this.strikeCentering();
    if (ch?.test === 'wind' || ch?.test === 'seismic') return this.commission(specFor(ch));
    return { passed: this.state().failed === 0 };
  }

  /**
   * The 12 s commissioning test in real (simulated) time: the frame is re-solved every 0.1 s under the storm or the
   * earthquake, drawn on its deflected shape magnified 25 times and carried by the moving ground.
   */
  async commission(spec: TestSpec): Promise<TestOutcome> {
    const s = this.structure!;
    const c = new Commissioning(s, this.sync!, spec, { day: this.clock.day(), extraUdl: this.extraUdl });
    this.commissioning = c;
    this.testing = true;
    this.testClock = 0;
    this.sway = null;
    this.hud?.toast(spec.kind === 'wind' ? `Commissioning: the design storm, gusting to ${spec.vb} m/s.` : `Commissioning: the design earthquake, ${spec.pga} g peak ground acceleration.`, 3000);
    try {
      await this.until(() => c.done, TEST_TIME + 10);
    } finally {
      this.commissioning = null;
      this.testing = false;
      this.sway = null;
      if (this.crew) this.crew.groundAccel = 0;
      this.restPoses();
      this.engDirty = true;
    }
    const pct = Math.round(c.maxUtil * 100);
    this.hud?.toast(c.passed ? `Commissioning passed: the worst member reached ${pct}% of its capacity.` : `Commissioning failed: ${c.failures[0]?.text ?? `a member reached ${pct}% of its capacity`}.`, 6000);
    return { passed: c.passed, maxUtil: c.maxUtil, failures: c.failures.map((f) => f.text), kind: spec.kind };
  }

  /** Advances a running commissioning test by simulated time dt: solves at 10 Hz, draws the sway in between. */
  private runCommissioning(c: Commissioning, dt: number): void {
    this.testClock += dt;
    while (this.testClock >= SOLVE_DT && !c.done) {
      this.testClock -= SOLVE_DT;
      const out = c.step();
      this.afterEvaluation(out.state, out.failures);
      const u = out.state.u;
      // ease from the last solve unless a failure renumbered the frame's nodes
      if (u && out.state.nodeOf) this.sway = { from: this.sway?.to.length === u.length ? this.sway.to : null, to: u, nodeOf: out.state.nodeOf };
    }
    if (this.crew) this.crew.groundAccel = Math.abs(c.accel);
    const w = this.sway;
    if (!w) return;
    const k = Math.min(1, this.testClock / SOLVE_DT);
    const from = w.from;
    const u = from ? w.to.map((v, i) => from[i] + (v - from[i]) * k) : w.to;
    this.sync!.applyDisplacements(u, w.nodeOf, SWAY_SCALE, c.ground);
  }

  /** Puts every kinematic member back on its undeflected slot pose. */
  private restPoses(): void {
    this.sync?.applyDisplacements(new Float64Array(0), new Map(), 0, [0, 0, 0]);
  }

  /** Strikes the centering: its folding wedges are eased in slow motion, the falsework drops away, and the ring must hold. */
  async strikeCentering(): Promise<{ passed: boolean; moved: number }> {
    const s = this.structure!;
    const c = s.intact().find((p) => p.kind === 'centering');
    const ring = s.intact().filter((p) => ELEMENTS[p.kind].role === 'voussoir');
    if (!c) return { passed: true, moved: 0 };
    const at = new Map(ring.map((p) => [p.id, this.physics.pose(p.id)?.p ?? p.slot.pos]));
    const q = qYawTilt(c.slot.yaw, 0);
    const t0 = this.clock.elapsed;
    const ease = () => {
      const f = Math.min(1, (this.clock.elapsed - t0) / STRIKE_TIME);
      this.physics.setKinematicPose(c.id, [c.slot.pos[0], c.slot.pos[1] - STRIKE_DROP * f, c.slot.pos[2]], q);
    };
    this.fixed.push(ease);
    this.clock.scale = STRIKE_SLOWMO;
    this.hud?.toast('Striking the centering: easing the wedges…', 2500);
    try {
      await this.until(() => this.clock.elapsed - t0 >= STRIKE_TIME, STRIKE_TIME + 5);
    } finally {
      this.fixed.splice(this.fixed.indexOf(ease), 1);
      this.clock.scale = this.timeScale;
    }
    s.remove(c.id);
    const t1 = this.clock.elapsed;
    await this.until(() => this.clock.elapsed - t1 >= STRIKE_WATCH, STRIKE_WATCH + 5);
    let moved = 0;
    for (const p of ring) {
      const a = at.get(p.id)!;
      const b = this.physics.pose(p.id)?.p;
      moved = Math.max(moved, b ? Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) : Infinity);
    }
    const passed = moved < STRIKE_LIMIT && ring.length > 0;
    this.hud?.toast(passed ? `The arch stands on its own thrust: the ring moved ${(moved * 1000).toFixed(0)} mm.` : `The ring moved ${moved === Infinity ? 'off its piers' : `${(moved * 1000).toFixed(0)} mm`}: a sound arch beds in by less than ${(STRIKE_LIMIT * 1000).toFixed(0)} mm.`, 5000);
    return { passed, moved };
  }

  setSpeed(n: number): void {
    this.timeScale = Math.max(1, Math.min(20, n));
    this.clock.scale = this.timeScale;
  }

  state() {
    const s = this.structure;
    const els = s?.elements ?? [];
    return {
      chapter: this.site?.chapter ?? '',
      height: s?.height() ?? 0,
      placed: els.filter((p) => p.state !== 'removed' && p.kind !== 'foundation').length,
      failed: els.filter((p) => p.state === 'dynamic').length,
      day: this.clock.day(),
      incidents: this.incidents + (this.crew?.incidents ?? 0),
    };
  }

  // ---- loop -------------------------------------------------------------

  setPaused(p: boolean): void {
    this.userPaused = p;
    if (p) this.clock.pause();
    else if (!document.hidden) this.clock.resume();
  }
  get paused(): boolean { return this.userPaused; }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private onVisibility = () => {
    if (document.hidden) {
      this.clock.pause();
      cancelAnimationFrame(this.raf);
    } else {
      if (!this.userPaused) this.clock.resume();
      this.last = performance.now();
      if (this.running) this.raf = requestAnimationFrame(this.frame);
    }
  };

  private frame = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const real = Math.min((now - this.last) / 1000, 0.25);
    this.last = now;
    if (real > 0) this.fps += (1 / real - this.fps) * 0.05;
    const dt = this.clock.tick(real);
    this.acc += dt;
    let n = 0;
    const max = STEPS_PER_FRAME * this.timeScale;
    while (this.acc >= DT && n < max) {
      this.crane?.update(DT, [0, 0]);
      for (const f of this.fixed) f(DT);
      this.physics.step();
      this.crew?.update(DT);
      this.acc -= DT;
      n++;
    }
    if (n === max) this.acc = 0;
    this.engClock += dt;
    const period = this.youngConcrete() ? 0.5 : Infinity;
    if (this.commissioning) {
      this.engDirty = false;
      this.runCommissioning(this.commissioning, dt);
    } else if (this.engDirty || this.engClock >= period) {
      this.engDirty = false;
      this.engClock = 0;
      this.evaluate();
    }
    this.updateCarry();
    for (const f of this.perFrame) f(dt);
    this.syncPoses(dt);
    this.crewView?.update();
    this.drawHud();
    this.resolveWaiters();
    this.cam.update(Math.min(real, 0.1));
    this.view.follow(this.cam.target);
    this.view.render();
  };

  private resolveWaiters(): void {
    if (!this.waiters.length) return;
    const t = this.clock.elapsed;
    this.waiters = this.waiters.filter((w) => {
      if (w.pred()) {
        w.resolve();
        return false;
      }
      if (t > w.until) {
        w.reject(new Error('timed out waiting on the crane'));
        return false;
      }
      return true;
    });
  }

  private drawHud(): void {
    if (!this.hud || !this.crane) return;
    const c = this.carry;
    this.craneView!.update(this.crane, c ? { def: c.def, centre: c.centre, o: c.o, clash: c.clash } : undefined);
    this.craneView!.highlight(c?.slot?.key ?? null);
    this.hud.setLanding({ carrying: !!c, hasSlot: !!c?.slot, ok: !!c?.ok, dh: c?.check?.dh ?? 0, dv: c?.check?.dv ?? 0, speed: c?.check?.speed ?? 0, clash: !!c?.clash });
    const st = this.state();
    this.hud.setBoard({ title: this.site!.title, height: st.height, day: st.day, placed: st.placed, incidents: st.incidents });
  }

  /** Copies body poses into the meshes; freshly landed pieces ease from the hook into their slot. */
  syncPoses(dt = 0): void {
    for (const id of this.physics.ids()) {
      const pose = this.physics.pose(id);
      if (!pose) continue;
      const snap = this.snaps.get(id);
      if (snap) {
        snap.t += dt;
        const k = Math.min(1, snap.t / SNAP_TIME);
        const e = k * k * (3 - 2 * k);
        const p: Vec3 = [0, 1, 2].map((i) => snap.from.p[i] + (pose.p[i] - snap.from.p[i]) * e) as Vec3;
        const q = new THREE.Quaternion(...snap.from.q).slerp(new THREE.Quaternion(...pose.q), e);
        this.view.setPose(id, p, [q.x, q.y, q.z, q.w]);
        if (k >= 1) this.snaps.delete(id);
      } else this.view.setPose(id, pose.p, pose.q);
    }
  }

  /** Screen point → plan point on the horizontal plane through the load (or the hook). */
  private pickPlan(sx: number, sy: number): [number, number] | null {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.ray.setFromCamera(new THREE.Vector2((sx / w) * 2 - 1, -(sy / h) * 2 + 1), this.view.camera);
    const y = this.carry ? this.carry.centre[1] : (this.crane?.bobPos()[1] ?? 0);
    const hit = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -Math.max(0, y)), new THREE.Vector3());
    return hit ? [hit.x, hit.z] : null;
  }
}

/** Exposes the debug and test API on window.__tg. */
export function installDebug(game: Game): void {
  const api: DebugApi = {
    ready: true,
    game,
    state: () => game.state(),
    pick: (k) => game.pick(k),
    nearestSlot: () => game.carry?.slot ?? (game.carry ? nearestSlot(game.carry.slots, game.crane!.bobPos()) : null),
    driveTo: (k) => game.driveTo(k),
    land: () => game.land(),
    release: () => game.release(),
    autobuild: (n) => game.autobuild(n),
    runTest: () => game.runTest(),
    buildSolution: () => game.buildSolution(),
    eng: () => game.check(),
    fps: () => game.fps,
    speed: (n) => game.setSpeed(n),
    crew: () => game.crew?.workers.map((w) => ({ name: w.name, state: w.state, pos: w.pos })) ?? [],
    knock: () => game.crew?.knock(),
  };
  window.__tg = api;
}
