/** Longest frame step the simulation will take; a backgrounded tab must not fast-forward the site. */
export const MAX_DT = 0.1;

/** Site time: real seconds become compressed construction days (6 s per day by default). */
export class Clock {
  paused = false;
  /** time scale for slow motion (1 = real time) */
  scale = 1;
  private seconds = 0;
  private readonly secondsPerDay: number;

  constructor(secondsPerDay: number) {
    this.secondsPerDay = secondsPerDay;
  }

  /** Feeds one real frame time; returns the simulation step (0 while paused, never more than 0.1 s). */
  tick(realDt: number): number {
    if (this.paused || !(realDt > 0)) return 0;
    const dt = Math.min(realDt, MAX_DT) * this.scale;
    this.seconds += dt;
    return dt;
  }

  pause(): void { this.paused = true; }
  resume(): void { this.paused = false; }
  day(): number { return this.seconds / this.secondsPerDay; }
  skipDay(): void { this.seconds += this.secondsPerDay; }
  /** restores a saved time (seconds of play) */
  set(seconds: number): void { this.seconds = Math.max(0, seconds); }
  get elapsed(): number { return this.seconds; }
}
