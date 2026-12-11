// Shared types used across the engineering core, simulation, rendering and UI.
export type Vec3 = [number, number, number];
export type Material = 'stone' | 'timber' | 'steel' | 'concrete';
export type Role =
  | 'foundation' | 'column' | 'beam' | 'brace' | 'slab'
  | 'block' | 'lintel' | 'voussoir' | 'temporary' | 'protection';
export type Connection = 'none' | 'pinned' | 'moment' | 'pegged';
export type Mode = 'masonry' | 'frame' | 'concrete';
/** `${i},${k},${j}`: x-index, level, z-index */
export type NodeKey = string;

export interface Slot {
  kind: string;
  key: string;
  a: NodeKey;
  b?: NodeKey;
  pos: Vec3;
  yaw: number;
  tilt?: number;
  length: number;
  requires: string[];
}

export interface Placed {
  id: number;
  kind: string;
  slot: Slot;
  state: 'intact' | 'dynamic' | 'removed';
  pouredDay?: number;
  placedAt: number;
}
