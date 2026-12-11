import type { Mode, NodeKey, Slot, Vec3 } from '../types';
import { ELEMENTS } from './catalog';

/**
 * Structural grid. nx/nz count bays (nodes run 0..nx, 0..nz); `levels` counts storeys (masonry: courses).
 * Node keys are `${i},${k},${j}`.
 */
export interface Grid { nx: number; nz: number; bay: number; storey: number; levels: number; origin: Vec3; mode: Mode }

export interface StructureView {
  /** is this slot key occupied? */
  has(key: string): boolean;
  /** kind in a slot key, or the occupant of a node key (masonry) */
  kindAt(key: string): string | undefined;
  /** does something bear at this node (foundation/ground, a column ending here, a block or lintel below)? */
  supportedNode(key: NodeKey): boolean;
}

export const nodeKey = (i: number, k: number, j: number): NodeKey => `${i},${k},${j}`;
export function parseNode(key: NodeKey): [number, number, number] {
  const [i, k, j] = key.split(',').map(Number);
  return [i, k, j];
}

export function nodePos(g: Grid, key: NodeKey): Vec3 {
  const [i, k, j] = parseNode(key);
  return [g.origin[0] + i * g.bay, g.origin[1] + k * g.storey, g.origin[2] + j * g.bay];
}

/** Unit vector of a slot's length axis: yaw about +Y (0 = +X, −π/2 = +Z), tilt = elevation angle. */
export function slotDir(s: Pick<Slot, 'yaw' | 'tilt'>): Vec3 {
  const t = s.tilt ?? 0;
  return [Math.cos(t) * Math.cos(s.yaw), Math.sin(t), -Math.cos(t) * Math.sin(s.yaw)];
}

function orient(a: Vec3, b: Vec3): { yaw: number; tilt: number; length: number; mid: Vec3 } {
  const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const h = Math.hypot(d[0], d[2]);
  return {
    yaw: h < 1e-9 ? 0 : Math.atan2(-d[2], d[0]),
    tilt: Math.atan2(d[1], h),
    length: Math.hypot(d[0], d[1], d[2]),
    mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
  };
}

const lift = (p: Vec3, dy: number): Vec3 => [p[0], p[1] + dy, p[2]];

/** Horizontal grid edges at level k: [from, to] node pairs along x and z. */
function edges(g: Grid, k: number): [NodeKey, NodeKey][] {
  const out: [NodeKey, NodeKey][] = [];
  for (let j = 0; j <= g.nz; j++) for (let i = 0; i < g.nx; i++) out.push([nodeKey(i, k, j), nodeKey(i + 1, k, j)]);
  for (let i = 0; i <= g.nx; i++) for (let j = 0; j < g.nz; j++) out.push([nodeKey(i, k, j), nodeKey(i, k, j + 1)]);
  return out;
}

function bayCentre(g: Grid, i: number, k: number, j: number): Vec3 {
  return [g.origin[0] + (i + 0.5) * g.bay, g.origin[1] + k * g.storey, g.origin[2] + (j + 0.5) * g.bay];
}

const beamKey = (a: NodeKey, b: NodeKey) => `beam:${a}>${b}`;
const bayEdgeBeams = (i: number, k: number, j: number) => [
  beamKey(nodeKey(i, k, j), nodeKey(i + 1, k, j)),
  beamKey(nodeKey(i, k, j + 1), nodeKey(i + 1, k, j + 1)),
  beamKey(nodeKey(i, k, j), nodeKey(i, k, j + 1)),
  beamKey(nodeKey(i + 1, k, j), nodeKey(i + 1, k, j + 1)),
];
const bayCornerColumns = (i: number, k: number, j: number) => [
  `col:${nodeKey(i, k, j)}`, `col:${nodeKey(i + 1, k, j)}`, `col:${nodeKey(i, k, j + 1)}`, `col:${nodeKey(i + 1, k, j + 1)}`,
];

function candidates(kind: string, g: Grid, s: StructureView): Slot[] {
  const def = ELEMENTS[kind];
  if (!def) return [];
  const out: Slot[] = [];
  const role = def.role;

  if (role === 'column') {
    for (let k = 0; k < g.levels; k++)
      for (let i = 0; i <= g.nx; i++)
        for (let j = 0; j <= g.nz; j++) {
          const a = nodeKey(i, k, j);
          if (!s.supportedNode(a)) continue;
          const b = nodeKey(i, k + 1, j);
          const pa = nodePos(g, a);
          out.push({ kind, key: `col:${a}`, a, b, pos: lift(pa, g.storey / 2), yaw: 0, tilt: Math.PI / 2, length: g.storey, requires: [] });
        }
  }

  if (role === 'beam') {
    for (let k = 1; k <= g.levels; k++)
      for (const [a, b] of edges(g, k)) {
        if (!s.supportedNode(a) || !s.supportedNode(b)) continue;
        const o = orient(nodePos(g, a), nodePos(g, b));
        out.push({ kind, key: beamKey(a, b), a, b, pos: lift(o.mid, -def.size[1] / 2), yaw: o.yaw, tilt: 0, length: o.length, requires: [] });
      }
  }

  if (role === 'brace') {
    for (let k = 0; k < g.levels; k++)
      for (const [a, b] of edges(g, k)) {
        const [ia, , ja] = parseNode(a);
        const [ib, , jb] = parseNode(b);
        const ca = `col:${a}`;
        const cb = `col:${b}`;
        for (const [from, to] of [[nodeKey(ia, k, ja), nodeKey(ib, k + 1, jb)], [nodeKey(ib, k, jb), nodeKey(ia, k + 1, ja)]]) {
          const o = orient(nodePos(g, from), nodePos(g, to));
          out.push({ kind, key: `brace:${from}>${to}`, a: from, b: to, pos: o.mid, yaw: o.yaw, tilt: o.tilt, length: o.length, requires: [ca, cb] });
        }
      }
  }

  if (role === 'slab') {
    for (let k = 1; k <= g.levels; k++)
      for (let i = 0; i < g.nx; i++)
        for (let j = 0; j < g.nz; j++) {
          const requires = g.mode === 'concrete' ? [`form:${nodeKey(i, k, j)}`] : bayEdgeBeams(i, k, j);
          out.push({ kind, key: `slab:${nodeKey(i, k, j)}`, a: nodeKey(i, k, j), pos: lift(bayCentre(g, i, k, j), def.size[1] / 2), yaw: 0, tilt: 0, length: g.bay, requires });
        }
  }

  if (kind === 'prop') {
    for (let k = 1; k <= g.levels; k++)
      for (let i = 0; i < g.nx; i++)
        for (let j = 0; j < g.nz; j++) {
          const requires = k === 1 ? [] : [`slab:${nodeKey(i, k - 1, j)}`];
          const slabT = ELEMENTS['rc-slab'].size[1];
          const h = g.storey - (k === 1 ? 0 : slabT);
          const c = bayCentre(g, i, k, j);
          out.push({ kind, key: `prop:${nodeKey(i, k, j)}`, a: nodeKey(i, k, j), pos: lift(c, -h / 2), yaw: 0, tilt: Math.PI / 2, length: h, requires });
        }
  }

  if (kind === 'formwork') {
    for (let k = 1; k <= g.levels; k++)
      for (let i = 0; i < g.nx; i++)
        for (let j = 0; j < g.nz; j++) {
          const requires = [`prop:${nodeKey(i, k, j)}`, ...bayCornerColumns(i, k - 1, j)];
          out.push({ kind, key: `form:${nodeKey(i, k, j)}`, a: nodeKey(i, k, j), pos: lift(bayCentre(g, i, k, j), -def.size[1] / 2), yaw: 0, tilt: 0, length: g.bay, requires });
        }
  }

  if (role === 'protection') {
    for (let k = 1; k <= g.levels; k++)
      for (const [a, b] of edges(g, k)) {
        const [ia, , ja] = parseNode(a);
        const alongX = parseNode(b)[2] === ja;
        const onPerimeter = alongX ? ja === 0 || ja === g.nz : ia === 0 || ia === g.nx;
        if (!onPerimeter) continue;
        const bi = alongX ? ia : Math.min(ia, g.nx - 1);
        const bj = alongX ? Math.min(ja, g.nz - 1) : ja;
        const o = orient(nodePos(g, a), nodePos(g, b));
        out.push({ kind, key: `edge:${a}>${b}`, a, b, pos: lift(o.mid, 0.55 + 0.25), yaw: o.yaw, tilt: 0, length: o.length, requires: [`slab:${nodeKey(bi, k, bj)}`] });
      }
  }

  if (role === 'block') {
    for (let k = 0; k < g.levels; k++)
      for (let i = 0; i <= g.nx; i++)
        for (let j = 0; j <= g.nz; j++) {
          const n = nodeKey(i, k, j);
          if (s.kindAt(n) || !s.supportedNode(n)) continue;
          out.push({ kind, key: `block:${n}`, a: n, pos: lift(nodePos(g, n), g.storey / 2), yaw: 0, tilt: 0, length: def.size[0], requires: [] });
        }
  }

  if (role === 'lintel') {
    const span = Math.round(def.size[0] / g.bay);
    const width = ELEMENTS['stone-block'].size[0];
    for (let k = 1; k < g.levels; k++) {
      const runs: [NodeKey[], NodeKey, NodeKey][] = [];
      for (let j = 0; j <= g.nz; j++)
        for (let i = 0; i + span <= g.nx; i++)
          runs.push([Array.from({ length: span + 1 }, (_, t) => nodeKey(i + t, k, j)), nodeKey(i, k - 1, j), nodeKey(i + span, k - 1, j)]);
      for (let i = 0; i <= g.nx; i++)
        for (let j = 0; j + span <= g.nz; j++)
          runs.push([Array.from({ length: span + 1 }, (_, t) => nodeKey(i, k, j + t)), nodeKey(i, k - 1, j), nodeKey(i, k - 1, j + span)]);
      for (const [nodes, endA, endB] of runs) {
        if (s.kindAt(endA) !== 'stone-block' || s.kindAt(endB) !== 'stone-block') continue;
        if (nodes.some((n) => s.kindAt(n))) continue;
        const a = nodes[0];
        const b = nodes[nodes.length - 1];
        const o = orient(nodePos(g, a), nodePos(g, b));
        out.push({ kind, key: `lintel:${a}>${b}`, a, b, pos: lift(o.mid, g.storey / 2), yaw: o.yaw, tilt: 0, length: o.length + width, requires: [`block:${endA}`, `block:${endB}`] });
      }
    }
  }

  return out;
}

/** Course boxes (one per node a block or lintel would fill) for a masonry candidate. */
function nodeBoxes(x: Slot): NodeKey[] {
  const role = ELEMENTS[x.kind]?.role;
  if (role === 'block') return [x.a];
  if (role !== 'lintel' || !x.b) return [];
  const [ia, k, ja] = parseNode(x.a);
  const [ib, , jb] = parseNode(x.b);
  const n = Math.max(Math.abs(ib - ia), Math.abs(jb - ja));
  return Array.from({ length: n + 1 }, (_, t) => nodeKey(ia + Math.sign(ib - ia) * t, k, ja + Math.sign(jb - ja) * t));
}

/** Does the course box at a node cut into an arch ring (the voussoir annulus above its springing line)? */
function cutsRing(g: Grid, node: NodeKey, ring: Slot): boolean {
  if (!ring.arc || !ring.b) return false;
  const half = ELEMENTS.voussoir.size[1] / 2;
  const pa = nodePos(g, ring.a);
  const pb = nodePos(g, ring.b);
  const c: Vec3 = [(pa[0] + pb[0]) / 2, pa[1], (pa[2] + pb[2]) / 2];
  const along: Vec3 = [(pb[0] - pa[0]) / (2 * ring.arc.r), 0, (pb[2] - pa[2]) / (2 * ring.arc.r)];
  const p = nodePos(g, node);
  const across = Math.abs((p[0] - c[0]) * -along[2] + (p[2] - c[2]) * along[0]);
  if (across >= g.bay / 2 + ELEMENTS.voussoir.size[2] / 2 - 1e-6) return false;
  const u = (p[0] - c[0]) * along[0] + (p[2] - c[2]) * along[2];
  const u0 = Math.abs(u) - g.bay / 2;
  const u1 = Math.abs(u) + g.bay / 2;
  const v0 = p[1] - c[1];
  const v1 = v0 + g.storey;
  const eps = 1e-6;
  if (v1 <= eps) return false; // wholly below the springing line
  const near = Math.hypot(Math.max(0, u0), Math.max(0, v0));
  const far = Math.hypot(Math.max(Math.abs(u0), Math.abs(u1)), v1); // farthest point of the box in the upper half-plane
  return near < ring.arc.r + half - eps && far > ring.arc.r - half + eps;
}

/** Currently valid slots for a kind: generated grid slots plus any chapter extras, with requirements met. */
export function slotsFor(kind: string, g: Grid, s: StructureView, extra: Slot[] = []): Slot[] {
  const rings = extra.filter((x) => x.arc);
  let all = [...candidates(kind, g, s), ...extra.filter((x) => x.kind === kind)];
  if (rings.length) all = all.filter((x) => !nodeBoxes(x).some((n) => rings.some((r) => cutsRing(g, n, r))));
  return all.filter((x) => !s.has(x.key) && x.requires.every((r) => s.has(r)));
}

/**
 * Timber centering for an arch between two springing nodes: a half-disc of falsework under the intrados.
 * Its slot length is the span (centre-line to centre-line); the arch rises half of that.
 */
export function centeringSlot(spanFrom: NodeKey, spanTo: NodeKey, g: Grid): Slot {
  const o = orient(nodePos(g, spanFrom), nodePos(g, spanTo));
  return { kind: 'centering', key: `centering:${spanFrom}>${spanTo}`, a: spanFrom, b: spanTo, pos: lift(o.mid, o.length / 4), yaw: o.yaw, tilt: 0, length: o.length, requires: [] };
}

/**
 * Semicircular arch between two springing nodes on the same level: n voussoirs (n odd), keystone in the middle.
 * Each voussoir requires its neighbour toward the nearer springing; the keystone requires both neighbours.
 */
export function archSlots(spanFrom: NodeKey, spanTo: NodeKey, g: Grid, n: number): Slot[] {
  const pa = nodePos(g, spanFrom);
  const pb = nodePos(g, spanTo);
  const o = orient(pa, pb);
  const R = o.length / 2;
  const dir: Vec3 = [(pb[0] - pa[0]) / o.length, 0, (pb[2] - pa[2]) / o.length];
  const mid = Math.floor(n / 2);
  const dTheta = Math.PI / n;
  const keyOf = (i: number) => `arch:${spanFrom}:${i}`;
  return Array.from({ length: n }, (_, i) => {
    const theta = Math.PI - dTheta * (i + 0.5); // angle from the spanTo direction, π at spanFrom
    const along = R + R * Math.cos(theta); // distance from spanFrom along the span
    const pos: Vec3 = [pa[0] + dir[0] * along, pa[1] + R * Math.sin(theta), pa[2] + dir[2] * along];
    const requires = i === mid ? [keyOf(mid - 1), keyOf(mid + 1)] : i === 0 || i === n - 1 ? [] : [keyOf(i < mid ? i - 1 : i + 1)];
    return {
      kind: i === mid ? 'keystone' : 'voussoir',
      key: keyOf(i),
      a: spanFrom,
      b: spanTo,
      pos,
      yaw: o.yaw,
      tilt: theta,
      length: R * dTheta,
      requires,
      arc: { r: R, dTheta },
    };
  });
}

/** Prebuilt pad foundation under grid node (i, 0, j): its top is at the ground line. */
export function foundationSlot(g: Grid, i: number, j: number): Slot {
  const a = nodeKey(i, 0, j);
  const def = ELEMENTS.foundation;
  return { kind: 'foundation', key: `found:${a}`, a, pos: lift(nodePos(g, a), -def.size[1] / 2), yaw: 0, tilt: 0, length: def.size[0], requires: [] };
}
