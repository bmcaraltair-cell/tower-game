import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MATERIALS, SECTIONS, type ElementDef } from '../build/catalog';
import { texture, type TexKind } from './textures';

/** Gap left between masonry units so the joints read. */
const JOINT = 0.012;
const geoCache = new Map<string, THREE.BufferGeometry>();
const matCache = new Map<string, THREE.MeshStandardMaterial>();

/** Replaces box-face UVs with world-scale planar UVs (1 texture tile = 1/scale m) so long members are not stretched. */
export function worldUV(geo: THREE.BufferGeometry, scale = 1): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const nrm = geo.getAttribute('normal');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nrm.getX(i));
    const ny = Math.abs(nrm.getY(i));
    const nz = Math.abs(nrm.getZ(i));
    const [u, v] = nx >= ny && nx >= nz ? [pos.getZ(i), pos.getY(i)] : ny >= nz ? [pos.getX(i), pos.getZ(i)] : [pos.getX(i), pos.getY(i)];
    uv[i * 2] = u * scale;
    uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

const box = (x: number, y: number, z: number, ox = 0, oy = 0, oz = 0) => new THREE.BoxGeometry(x, y, z).translate(ox, oy, oz);
/** cylinder whose axis runs along local +X */
const tubeX = (r: number, L: number, ox = 0, oy = 0, oz = 0) => new THREE.CylinderGeometry(r, r, L, 12).rotateZ(-Math.PI / 2).translate(ox, oy, oz);
const tubeY = (r: number, h: number, ox = 0, oy = 0, oz = 0) => new THREE.CylinderGeometry(r, r, h, 8).translate(ox, oy, oz);

function iSection(L: number, h: number, b: number): THREE.BufferGeometry {
  const tf = Math.max(0.012, 0.075 * h);
  const tw = Math.max(0.008, 0.045 * h);
  return mergeGeometries([box(L, tf, b, 0, h / 2 - tf / 2), box(L, tf, b, 0, -h / 2 + tf / 2), box(L, h - 2 * tf, tw)])!;
}

function guardrail(L: number, h: number): THREE.BufferGeometry {
  const parts = [tubeX(0.024, L, 0, h / 2 - 0.03), tubeX(0.024, L, 0, 0), box(L, 0.15, 0.025, 0, -h / 2 + 0.075)];
  const posts = Math.max(2, Math.round(L / 2) + 1);
  for (let i = 0; i < posts; i++) parts.push(tubeY(0.022, h, -L / 2 + (L * i) / (posts - 1)));
  return mergeGeometries(parts.map((g) => g.toNonIndexed()))!;
}

/** Wedge-shaped voussoir: +X radial, +Y along the arch, +Z across the ring (same frame as its physics hull). */
function voussoir(R: number, dTheta: number, depth: number, width: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const rho = R + pos.getX(i) * (depth - JOINT);
    const phi = pos.getY(i) * (dTheta - JOINT / R);
    pos.setXYZ(i, rho * Math.cos(phi) - R, rho * Math.sin(phi), pos.getZ(i) * (width - JOINT));
  }
  g.computeVertexNormals();
  return g;
}

/** Timber falsework: a ribbed half-ring under the arch, with legs and a sill. */
function centering(span: number, rise: number, width: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const R = span / 2;
  shape.moveTo(-R, -rise / 2);
  shape.absarc(0, -rise / 2, R - 0.31, Math.PI, 0, true);
  shape.lineTo(R - 0.31, -rise / 2);
  shape.lineTo(R - 0.31 - 0.2, -rise / 2);
  shape.absarc(0, -rise / 2, R - 0.31 - 0.2, 0, Math.PI, false);
  shape.lineTo(-R, -rise / 2);
  const ribs = [-width / 2 + 0.05, width / 2 - 0.15].map((z) => new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false }).translate(0, 0, z).toNonIndexed());
  const sill = box(2 * (R - 0.31), 0.12, width, 0, -rise / 2 + 0.06).toNonIndexed();
  return mergeGeometries([...ribs, sill])!;
}

export function elementGeometry(def: ElementDef, length: number, arc?: { r: number; dTheta: number }): THREE.BufferGeometry {
  const key = `${def.kind}|${length.toFixed(3)}|${arc ? `${arc.r.toFixed(3)},${arc.dTheta.toFixed(4)}` : ''}`;
  let g = geoCache.get(key);
  if (g) return g;
  const [, depth, width] = def.size;
  const sec = def.section ? SECTIONS[def.section] : undefined;
  const masonry = def.role === 'block' || def.role === 'lintel' || def.role === 'voussoir';
  if (def.role === 'voussoir' && arc) g = voussoir(arc.r, arc.dTheta, depth, width);
  else if (def.kind === 'centering') g = centering(length, length / 2, width);
  else if (def.role === 'protection') g = guardrail(length, depth);
  else if (def.kind === 'prop') g = mergeGeometries([tubeX(0.03, length), box(0.02, 0.18, 0.18, length / 2 - 0.01), box(0.02, 0.18, 0.18, -length / 2 + 0.01)].map((x) => x.toNonIndexed()))!;
  else if (def.section === 'chs-89') g = tubeX(depth / 2, length);
  else if (sec && def.material === 'steel') g = iSection(length, sec.h, sec.b);
  else if (masonry) g = box(length - JOINT, depth - JOINT, width - JOINT);
  else g = box(length, depth, width);
  worldUV(g, def.material === 'stone' ? 0.8 : 1);
  geoCache.set(key, g);
  return g;
}

function texKind(def: ElementDef): TexKind {
  if (def.kind === 'formwork') return 'plywood';
  return def.material;
}

/** colour overrides that make temporary works readable on site */
const KIND_COLOR: Record<string, number> = { prop: 0xe0782f, 'edge-protection': 0xf2c230, formwork: 0xc9875a };

export function materialFor(def: ElementDef, tint: number | null = null): THREE.MeshStandardMaterial {
  const key = `${def.kind}|${tint ?? ''}`;
  let m = matCache.get(key);
  if (m) return m;
  const mat = MATERIALS[def.material];
  const metal = def.material === 'steel';
  m = new THREE.MeshStandardMaterial({
    color: tint ?? KIND_COLOR[def.kind] ?? mat.color,
    map: texture(texKind(def)),
    roughness: metal ? 0.55 : def.material === 'timber' ? 0.78 : 0.92,
    metalness: metal ? 0.15 : 0,
  });
  if (tint !== null) m.emissive = new THREE.Color(tint).multiplyScalar(0.25);
  matCache.set(key, m);
  return m;
}
