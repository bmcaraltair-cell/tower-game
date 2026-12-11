import type { NodeKey, Placed, Slot } from '../types';
import { FrameModel, type FLoad, type FMember, type FNode } from '../eng/frame';
import { ELEMENTS, MATERIALS, SECTIONS } from './catalog';
import { nodeKey, nodePos, parseNode, type Grid, type StructureView } from './slots';

/** Dead load of each floor type (kPa) and the imposed load carried in service. */
export const SLAB_DEAD_KPA: Record<string, number> = { 'timber-deck': 0.5, 'steel-deck': 2.8, 'rc-slab': 6.25 };
export const IMPOSED_KPA = 2.0;

const FRAME_ROLES = new Set(['column', 'beam', 'brace']);
const isPinned = (kind: string) => {
  const c = ELEMENTS[kind]?.connection;
  return c === 'pinned' || c === 'pegged';
};

export interface FrameExport {
  model: FrameModel;
  /** frame member id → placed id */
  memberOf: Map<number, number>;
  nodeOf: Map<NodeKey, number>;
  /** nodal gravity loads not carried as member UDL (concrete slabs onto columns) */
  loads: FLoad[];
}

/** Placed elements, which slots and nodes they occupy, and how they connect to the ground. */
export class Structure implements StructureView {
  readonly grid: Grid;
  private els = new Map<number, Placed>();
  private bySlot = new Map<string, number>();
  private nodeOcc = new Map<NodeKey, number>();
  private nextId = 1;
  private listeners: (() => void)[] = [];

  constructor(grid: Grid) {
    this.grid = grid;
  }

  onChange(cb: () => void): void {
    this.listeners.push(cb);
  }
  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  get elements(): Placed[] {
    return [...this.els.values()];
  }
  byId(id: number): Placed | undefined {
    return this.els.get(id);
  }
  intact(): Placed[] {
    return this.elements.filter((e) => e.state === 'intact');
  }

  private occupiedNodes(p: Placed): NodeKey[] {
    const role = ELEMENTS[p.kind]?.role;
    if (role === 'block') return [p.slot.a];
    if (role === 'lintel' && p.slot.b) {
      const [ia, k, ja] = parseNode(p.slot.a);
      const [ib, , jb] = parseNode(p.slot.b);
      const n = Math.max(Math.abs(ib - ia), Math.abs(jb - ja));
      return Array.from({ length: n + 1 }, (_, t) => nodeKey(ia + Math.sign(ib - ia) * t, k, ja + Math.sign(jb - ja) * t));
    }
    return [];
  }

  place(kind: string, slot: Slot, t: number): Placed {
    if (this.bySlot.has(slot.key)) throw new Error(`slot ${slot.key} is occupied`);
    const p: Placed = { id: this.nextId++, kind, slot, state: 'intact', placedAt: t };
    this.els.set(p.id, p);
    this.bySlot.set(slot.key, p.id);
    for (const n of this.occupiedNodes(p)) this.nodeOcc.set(n, p.id);
    this.emit();
    return p;
  }

  private vacate(p: Placed): void {
    if (this.bySlot.get(p.slot.key) === p.id) this.bySlot.delete(p.slot.key);
    for (const n of this.occupiedNodes(p)) if (this.nodeOcc.get(n) === p.id) this.nodeOcc.delete(n);
  }

  remove(id: number): void {
    const p = this.els.get(id);
    if (!p || p.state === 'removed') return;
    this.vacate(p);
    p.state = 'removed';
    this.emit();
  }

  markDynamic(ids: number[]): void {
    let changed = false;
    for (const id of ids) {
      const p = this.els.get(id);
      if (!p || p.state !== 'intact') continue;
      this.vacate(p);
      p.state = 'dynamic';
      changed = true;
    }
    if (changed) this.emit();
  }

  has(key: string): boolean {
    return this.bySlot.has(key);
  }

  kindAt(key: string): string | undefined {
    const id = key.includes(':') ? this.bySlot.get(key) : this.nodeOcc.get(key);
    return id === undefined ? undefined : this.els.get(id)?.kind;
  }

  /** The element filling a node (masonry blocks and lintels), or in a slot key. */
  occupant(key: string): Placed | undefined {
    const id = key.includes(':') ? this.bySlot.get(key) : this.nodeOcc.get(key);
    return id === undefined ? undefined : this.els.get(id);
  }

  supportedNode(key: NodeKey): boolean {
    const [i, k, j] = parseNode(key);
    if (this.grid.mode === 'masonry') {
      if (k === 0) return true;
      const below = this.kindAt(nodeKey(i, k - 1, j));
      return below !== undefined && (ELEMENTS[below]?.role === 'block' || ELEMENTS[below]?.role === 'lintel');
    }
    if (k === 0) return this.has(`found:${key}`);
    if (!this.has(`col:${nodeKey(i, k - 1, j)}`)) return false;
    if (this.grid.mode !== 'concrete') return true;
    // cast-in-place: the next lift of columns starts from a slab at this level
    for (const [bi, bj] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) if (this.has(`slab:${nodeKey(bi, k, bj)}`)) return true;
    return false;
  }

  /** Intact elements connected to the ground through the support graph. */
  groundedIds(): Set<number> {
    const live = this.intact();
    const parent = new Map<number, number>(live.map((p) => [p.id, p.id]));
    const find = (x: number): number => {
      let r = x;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(x, r);
      return r;
    };
    const union = (a: number, b: number) => parent.set(find(a), find(b));
    const tokens = new Map<string, number>();
    const join = (token: string, id: number) => {
      const other = tokens.get(token);
      if (other === undefined) tokens.set(token, id);
      else union(id, other);
    };
    const roots: number[] = [];
    for (const p of live) {
      const def = ELEMENTS[p.kind];
      const role = def?.role;
      const [, k] = parseNode(p.slot.a);
      for (const r of p.slot.requires) {
        const id = this.bySlot.get(r);
        if (id !== undefined) union(p.id, id);
      }
      if (role === 'foundation' || role === 'voussoir' || p.kind === 'centering') roots.push(p.id);
      if (role === 'foundation' || FRAME_ROLES.has(role ?? '')) {
        join(`n:${p.slot.a}`, p.id);
        if (p.slot.b) join(`n:${p.slot.b}`, p.id);
      }
      if (p.kind === 'prop' && k === 1) roots.push(p.id);
      if (p.kind === 'rc-slab') {
        const [i, , j] = parseNode(p.slot.a);
        for (const [ci, cj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) join(`n:${nodeKey(ci, k, cj)}`, p.id);
      }
      if (role === 'block') {
        if (k === 0) roots.push(p.id);
        else {
          const [i, , j] = parseNode(p.slot.a);
          const below = this.nodeOcc.get(nodeKey(i, k - 1, j));
          if (below !== undefined) union(p.id, below);
        }
      }
    }
    const groundedRoots = new Set(roots.map(find));
    return new Set(live.filter((p) => groundedRoots.has(find(p.id))).map((p) => p.id));
  }

  /** Frame model of the grounded columns, beams and braces, with self-weight and floor loads. */
  toFrame(): FrameExport {
    const g = this.grid;
    const grounded = this.groundedIds();
    const live = this.intact().filter((p) => grounded.has(p.id));
    const frameEls = live.filter((p) => FRAME_ROLES.has(ELEMENTS[p.kind]?.role ?? '') && p.slot.b);
    const nodeOf = new Map<NodeKey, number>();
    const nodes: FNode[] = [];
    const nodeId = (key: NodeKey) => {
      let id = nodeOf.get(key);
      if (id === undefined) {
        id = nodes.length;
        nodeOf.set(key, id);
        nodes.push({ id, p: nodePos(g, key) });
      }
      return id;
    };
    const members: FMember[] = [];
    const memberOf = new Map<number, number>();
    const byKey = new Map<string, FMember>();
    for (const p of frameEls) {
      const def = ELEMENTS[p.kind];
      const s = SECTIONS[def.section!];
      const m = MATERIALS[def.material];
      const pinned = isPinned(p.kind);
      const fm: FMember = {
        id: p.id, n1: nodeId(p.slot.a), n2: nodeId(p.slot.b!),
        E: m.E, G: m.G, A: s.A, Iy: s.Iy, Iz: s.Iz, J: pinned ? 0 : s.J,
        release1: pinned, release2: pinned,
        udl: [0, -s.A * m.density, 0],
      };
      members.push(fm);
      memberOf.set(fm.id, p.id);
      byKey.set(p.slot.key, fm);
    }
    // supports: pads under grounded columns; pinned bases under pinned (pegged) columns
    for (const [key, id] of nodeOf) {
      const [, k] = parseNode(key);
      if (k !== 0 || !this.has(`found:${key}`)) continue;
      const col = live.find((p) => p.slot.key === `col:${key}`);
      const pinnedBase = col ? isPinned(col.kind) : false;
      nodes[id].support = pinnedBase ? [true, true, true, false, false, false] : [true, true, true, true, true, true];
    }
    const loads: FLoad[] = [];
    for (const p of live) {
      if (ELEMENTS[p.kind]?.role !== 'slab') continue;
      const q = (SLAB_DEAD_KPA[p.kind] ?? 1) + IMPOSED_KPA;
      if (p.kind === 'rc-slab') {
        const [i, k, j] = parseNode(p.slot.a);
        const share = (q * p.slot.length * p.slot.length) / 4;
        for (const [ci, cj] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) {
          const id = nodeOf.get(nodeKey(ci, k, cj));
          if (id !== undefined) loads.push({ node: id, F: [0, -share, 0] });
        }
        continue;
      }
      for (const r of p.slot.requires) {
        const fm = byKey.get(r);
        if (fm?.udl) fm.udl = [fm.udl[0], fm.udl[1] - (q * p.slot.length) / 4, fm.udl[2]];
      }
    }
    return { model: new FrameModel(nodes, members), memberOf, nodeOf, loads };
  }

  /** Top of the highest intact permanent element, m. */
  height(): number {
    let top = 0;
    for (const p of this.intact()) {
      const def = ELEMENTS[p.kind];
      if (!def || def.temporary || def.role === 'foundation') continue;
      const vertical = Math.abs((p.slot.tilt ?? 0) - Math.PI / 2) < 1e-6;
      top = Math.max(top, p.slot.pos[1] + (vertical ? p.slot.length / 2 : def.size[1] / 2));
    }
    return top;
  }

  /** Gross floor area of intact permanent slabs, m². */
  gfa(): number {
    return this.intact()
      .filter((p) => ELEMENTS[p.kind]?.role === 'slab')
      .reduce((a, p) => a + p.slot.length * p.slot.length, 0);
  }
}
