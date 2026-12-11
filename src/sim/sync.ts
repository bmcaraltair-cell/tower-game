import { ELEMENTS } from '../build/catalog';
import { nodeKey, nodePos, parseNode, slotDir } from '../build/slots';
import type { Structure } from '../build/structure';
import type { ElementDef } from '../build/catalog';
import type { NodeKey, Placed, Vec3 } from '../types';
import { isMasonry, type BodyType, type Physics } from './physics';
import { qFromUnitVectors, qMul, qYawTilt } from './quat';

/** Lateral kick given to a member at the moment it fails, as a velocity change (m/s) at its far end. */
export const FAIL_KICK = 1.5;
/** physics ids for the halves of cracked lintels: 2 per lintel, clear of element and debris ids */
export const PIECE_ID0 = 200000;
/** a sliver lost at the break, so the halves do not start interpenetrating */
export const CRACK_LOSS = 0.05;
/** angular speed (rad/s) the halves start folding at */
const CRACK_SPIN = 1.2;
/** cracked pieces (membership bit 3) pass through each other: the halves of one break must not wedge as a flat arch */
const PIECE_GROUP = (0x0008 << 16) | (0xffff & ~0x0008);

/** Grid nodes an element hangs off, for drawing it on the deflected shape. */
export function nodesOf(p: Placed): NodeKey[] {
  const role = ELEMENTS[p.kind]?.role;
  if (p.slot.b) return [p.slot.a, p.slot.b];
  if (role === 'slab' || p.kind === 'formwork' || p.kind === 'prop') {
    const [i, k, j] = parseNode(p.slot.a);
    return [nodeKey(i, k, j), nodeKey(i + 1, k, j), nodeKey(i, k, j + 1), nodeKey(i + 1, k, j + 1)];
  }
  return [p.slot.a];
}

/** Keeps one physics body per live element and turns failures into falling debris. */
export class Sync {
  private s: Structure;
  private ph: Physics;
  private known = new Set<number>();
  /** loose pieces made by cracking (physics id → what they are), for the renderer */
  readonly pieces = new Map<number, { def: ElementDef; length: number }>();
  onPiece: ((id: number, def: ElementDef, length: number) => void) | null = null;

  constructor(s: Structure, ph: Physics) {
    this.s = s;
    this.ph = ph;
  }

  typeFor(p: Placed): BodyType {
    const def = ELEMENTS[p.kind];
    if (p.state === 'dynamic') return 'dynamic';
    if (def.role === 'foundation') return 'fixed';
    return isMasonry(def) ? 'dynamic' : 'kinematic';
  }

  /** Reconciles bodies with the structure: adds new elements, drops removed ones, leaves the rest untouched. */
  rebuild(): void {
    const live = new Set<number>();
    for (const p of this.s.elements) {
      if (p.state === 'removed') continue;
      live.add(p.id);
      if (this.known.has(p.id) && this.ph.has(p.id)) continue;
      const def = ELEMENTS[p.kind];
      this.ph.addElement(p.id, def, { p: p.slot.pos, yaw: p.slot.yaw, tilt: p.slot.tilt ?? 0, length: p.slot.length, arc: p.slot.arc }, this.typeFor(p));
      this.known.add(p.id);
    }
    for (const id of [...this.known]) {
      if (live.has(id)) continue;
      this.ph.remove(id);
      this.known.delete(id);
    }
  }

  /**
   * Draws intact kinematic members on the deflected shape: nodal translations from the solver vector `u`
   * (6 dof per node), magnified by `scale`, plus the ground displacement (earthquakes move everything).
   */
  applyDisplacements(u: Float64Array, nodeOf: Map<NodeKey, number>, scale: number, ground: Vec3): void {
    const g = this.s.grid;
    const disp = (key: NodeKey): Vec3 => {
      const n = nodeOf.get(key);
      if (n === undefined || n * 6 + 2 >= u.length) return [0, 0, 0];
      return [u[n * 6] * scale, u[n * 6 + 1] * scale, u[n * 6 + 2] * scale];
    };
    for (const p of this.s.intact()) {
      if (this.typeFor(p) !== 'kinematic' || !this.ph.has(p.id)) continue;
      const keys = nodesOf(p);
      const ds = keys.map(disp);
      const mean: Vec3 = [0, 1, 2].map((c) => ds.reduce((s, d) => s + d[c], 0) / ds.length) as Vec3;
      const pos: Vec3 = [p.slot.pos[0] + mean[0] + ground[0], p.slot.pos[1] + mean[1] + ground[1], p.slot.pos[2] + mean[2] + ground[2]];
      let q = qYawTilt(p.slot.yaw, p.slot.tilt ?? 0);
      if (keys.length === 2) {
        const a = nodePos(g, keys[0]);
        const b = nodePos(g, keys[1]);
        const d0 = slotDir(p.slot);
        const chord: Vec3 = [b[0] + ds[1][0] - a[0] - ds[0][0], b[1] + ds[1][1] - a[1] - ds[0][1], b[2] + ds[1][2] - a[2] - ds[0][2]];
        const n = Math.hypot(...chord);
        const sign = d0[0] * (b[0] - a[0]) + d0[1] * (b[1] - a[1]) + d0[2] * (b[2] - a[2]) >= 0 ? 1 : -1;
        if (n > 1e-9) q = qMul(qFromUnitVectors(d0, [(sign * chord[0]) / n, (sign * chord[1]) / n, (sign * chord[2]) / n]), q);
      }
      this.ph.setKinematicPose(p.id, pos, q);
    }
  }

  /** Beams and braces lose their end bearing when they go: trim them by a column width so they drop clear. */
  private shortenFor(p: Placed): number {
    const role = ELEMENTS[p.kind].role;
    return role === 'beam' || role === 'brace' ? 0.45 : 0;
  }

  /** Failed elements, and everything that loses its path to the ground with them, become debris. Returns all ids that went. */
  fail(ids: number[]): number[] {
    const before = new Set(this.s.intact().map((p) => p.id));
    this.s.markDynamic(ids);
    const grounded = this.s.groundedIds();
    const loose = this.s.intact().filter((p) => !grounded.has(p.id) && this.typeFor(p) !== 'fixed').map((p) => p.id);
    this.s.markDynamic(loose);
    const went = [...before].filter((id) => this.s.byId(id)?.state === 'dynamic');
    const failed = new Set(ids);
    const cracked: number[] = [];
    for (const id of went) {
      const p = this.s.byId(id)!;
      if (failed.has(id) && ELEMENTS[p.kind].role === 'lintel') {
        this.crack(p);
        cracked.push(id);
      } else if (failed.has(id)) {
        // the failed member gives way sideways: a kick at its far end, direction fixed by its id (replays stay exact)
        const body = this.ph.body(id);
        const m = body ? body.mass() : 0;
        const ang = (id * 2.399963) % (2 * Math.PI); // golden angle
        const dir = slotDir(p.slot);
        const end: Vec3 = [p.slot.pos[0] + (dir[0] * p.slot.length) / 2, p.slot.pos[1] + (dir[1] * p.slot.length) / 2, p.slot.pos[2] + (dir[2] * p.slot.length) / 2];
        this.ph.makeDynamic(id, [Math.cos(ang) * m * FAIL_KICK, 0, Math.sin(ang) * m * FAIL_KICK], end, this.shortenFor(p));
      } else this.ph.makeDynamic(id, undefined, undefined, this.shortenFor(p));
    }
    for (const id of cracked) this.s.remove(id);
    return went;
  }

  /** A stone lintel cracks at mid-span: it is replaced by two loose halves that fold down about their bearings. */
  private crack(p: Placed): void {
    const def = ELEMENTS[p.kind];
    const half = p.slot.length / 2;
    const dir = slotDir(p.slot);
    const base = this.ph.pose(p.id);
    this.ph.remove(p.id);
    this.known.delete(p.id);
    [-1, 1].forEach((side, n) => {
      const id = PIECE_ID0 + p.id * 2 + n;
      const c = base?.p ?? p.slot.pos;
      const len = half - CRACK_LOSS;
      const off = (half + CRACK_LOSS) / 2; // the outer end stays where it bore
      const at: Vec3 = [c[0] + dir[0] * side * off, c[1] + dir[1] * side * off, c[2] + dir[2] * side * off];
      this.ph.addElement(id, def, { p: at, yaw: p.slot.yaw, tilt: p.slot.tilt ?? 0, length: len }, 'dynamic');
      // it breaks suddenly: each half starts folding about its bearing, inner end dropping
      const body = this.ph.body(id);
      body?.collider(0).setCollisionGroups(PIECE_GROUP);
      if (body) {
        const axis: Vec3 = [-dir[2] * side, 0, dir[0] * side]; // horizontal, perpendicular to the lintel
        body.setAngvel({ x: axis[0] * CRACK_SPIN, y: 0, z: axis[2] * CRACK_SPIN }, true);
        body.setLinvel({ x: 0, y: -CRACK_SPIN * off * 0.5, z: 0 }, true);
      }
      this.pieces.set(id, { def, length: len });
      this.onPiece?.(id, def, len);
    });
  }
}
