import { ELEMENTS } from '../build/catalog';
import { Structure } from '../build/structure';
import { bindOrbitGestures, OrbitCam } from '../render/camera';
import { View } from '../render/scene';
import { DT, Physics } from '../sim/physics';
import { Sync } from '../sim/sync';
import { Clock } from './clock';

/** Most fixed steps run in one frame before the loop drops time (a slow device stays responsive instead of spiralling). */
const MAX_STEPS = 6;

/** The game loop: fixed 60 Hz simulation steps, one render per display frame, paused while the page is hidden. */
export class Game {
  readonly clock = new Clock(6);
  readonly view: View;
  readonly cam: OrbitCam;
  physics!: Physics;
  structure?: Structure;
  sync?: Sync;
  /** called once per fixed step (dt = 1/60 s of simulation time) */
  readonly fixed: ((dt: number) => void)[] = [];
  /** called once per rendered frame with the clamped frame time */
  readonly perFrame: ((dt: number) => void)[] = [];
  fps = 60;
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  private userPaused = false;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.view = new View(canvas);
    this.cam = new OrbitCam(this.view.camera);
    bindOrbitGestures(canvas, this.cam);
    new ResizeObserver(() => this.view.resize()).observe(canvas);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  async init(): Promise<void> {
    this.physics = await Physics.create();
  }

  /** Puts a structure on site: one mesh and one body per element, kept in step as it changes. */
  attach(s: Structure): void {
    this.structure = s;
    this.sync = new Sync(s, this.physics);
    const refresh = () => {
      this.sync!.rebuild();
      for (const p of s.elements) {
        if (p.state === 'removed') this.view.remove(p.id);
        else if (!this.view.mesh(p.id)) this.view.addElement(p.id, ELEMENTS[p.kind], p.slot.length, p.slot.arc);
      }
    };
    s.onChange(refresh);
    refresh();
  }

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
    while (this.acc >= DT && n < MAX_STEPS) {
      for (const f of this.fixed) f(DT);
      this.physics.step();
      this.acc -= DT;
      n++;
    }
    if (n === MAX_STEPS) this.acc = 0;
    for (const f of this.perFrame) f(dt);
    this.syncPoses();
    this.cam.update(Math.min(real, 0.1));
    this.view.follow(this.cam.target);
    this.view.render();
  };

  /** Copies body poses into the meshes. */
  syncPoses(): void {
    for (const id of this.physics.ids()) {
      const pose = this.physics.pose(id);
      if (pose) this.view.setPose(id, pose.p, pose.q);
    }
  }

  get element(): HTMLCanvasElement { return this.canvas; }
}
