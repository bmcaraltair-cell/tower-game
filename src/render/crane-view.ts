import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ElementDef } from '../build/catalog';
import type { Orient } from '../game/rigging';
import type { Crane } from '../sim/crane';
import { qYawTilt } from '../sim/quat';
import type { Slot, Vec3 } from '../types';
import { elementGeometry, materialFor } from './meshes';

const YELLOW = 0xf2b81c;
const MAST_W = 1.6;
const SECTION = 2;

/** a strut between two points as a thin box (for lattice work) */
function strut(a: Vec3, b: Vec3, t = 0.08): THREE.BufferGeometry {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const L = d.length();
  const g = new THREE.BoxGeometry(t, L, t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return g;
}

function mastGeometry(height: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const h = MAST_W / 2;
  const corners: [number, number][] = [[-h, -h], [h, -h], [h, h], [-h, h]];
  for (const [x, z] of corners) parts.push(strut([x, 0, z], [x, height, z], 0.14));
  for (let y = 0; y + SECTION <= height + 1e-6; y += SECTION)
    for (let c = 0; c < 4; c++) {
      const [x0, z0] = corners[c];
      const [x1, z1] = corners[(c + 1) % 4];
      parts.push(strut([x0, y, z0], [x1, y + SECTION, z1], 0.06), strut([x0, y, z0], [x1, y, z1], 0.06));
    }
  return mergeGeometries(parts)!;
}

/** triangular lattice girder along +x (or −x when `dir` is −1), bottom chords at y = 0 */
function girder(length: number, dir: 1 | -1, depth: number, width: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const w = width / 2;
  const L = length * dir;
  parts.push(strut([0, 0, -w], [L, 0, -w], 0.1), strut([0, 0, w], [L, 0, w], 0.1), strut([0, depth, 0], [L * 0.98, depth * 0.3, 0], 0.09));
  const n = Math.max(1, Math.round(length / 2.5));
  for (let i = 0; i < n; i++) {
    const x0 = (L * i) / n;
    const x1 = (L * (i + 1)) / n;
    const top0 = depth * (1 - (0.7 * i) / n);
    parts.push(strut([x0, 0, -w], [x1, top0 * 0.97, 0], 0.05), strut([x0, 0, w], [x1, top0 * 0.97, 0], 0.05), strut([x1, 0, -w], [x1, 0, w], 0.05));
  }
  return mergeGeometries(parts)!;
}

/** The tower crane model, its rope and hook, the slung payload and the ghost slots. */
export class CraneView {
  readonly group = new THREE.Group();
  private mast: THREE.Mesh;
  private head = new THREE.Group();
  private trolley: THREE.Mesh;
  private hook: THREE.Mesh;
  private rope: THREE.Line;
  private slings: THREE.LineSegments;
  private payload: THREE.Mesh | null = null;
  private payloadKey = '';
  private ghosts = new THREE.Group();
  private ghostByKey = new Map<string, THREE.Mesh>();
  private builtHeight = 0;
  private readonly yellow = new THREE.MeshStandardMaterial({ color: YELLOW, roughness: 0.6, metalness: 0.1 });
  private readonly ghostMat = new THREE.MeshBasicMaterial({ color: 0x3d7fb8, transparent: true, opacity: 0.18, depthWrite: false });
  private readonly ghostHot = new THREE.MeshBasicMaterial({ color: 0x2f9e6a, transparent: true, opacity: 0.5, depthWrite: false });
  private readonly clashMat = new THREE.MeshStandardMaterial({ color: 0xc8352b, emissive: 0x5a0d08, roughness: 0.6 });

  constructor(scene: THREE.Scene, crane: Crane) {
    this.mast = new THREE.Mesh(new THREE.BufferGeometry(), this.yellow);
    this.mast.castShadow = true;
    this.group.add(this.mast, this.head, this.ghosts);

    const jib = new THREE.Mesh(girder(crane.jib, 1, 1.4, 1.0), this.yellow);
    const counter = new THREE.Mesh(girder(12, -1, 0.8, 1.6), this.yellow);
    const weights = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 1.8).translate(-11, -0.6, 0), new THREE.MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.95 }));
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 1.4).translate(0.6, -1.0, -1.4), new THREE.MeshStandardMaterial({ color: 0xe9e4d8, roughness: 0.4 }));
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.0, 1.2).translate(1.42, -0.8, -1.4), new THREE.MeshStandardMaterial({ color: 0x29404f, roughness: 0.1, metalness: 0.5 }));
    const apexH = 6;
    const apex = new THREE.Mesh(
      mergeGeometries([strut([-0.8, 0, -0.8], [0, apexH, 0]), strut([0.8, 0, -0.8], [0, apexH, 0]), strut([0.8, 0, 0.8], [0, apexH, 0]), strut([-0.8, 0, 0.8], [0, apexH, 0])])!,
      this.yellow,
    );
    const ties = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, apexH, 0), new THREE.Vector3(crane.jib * 0.7, 1.0, 0), new THREE.Vector3(0, apexH, 0), new THREE.Vector3(-11, 0.6, 0)]),
      new THREE.LineBasicMaterial({ color: 0x3a3a3a }),
    );
    for (const m of [jib, counter, weights, cab, apex]) m.castShadow = true;
    this.head.add(jib, counter, weights, cab, glass, apex, ties);

    this.trolley = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 1.3).translate(0, -0.25, 0), new THREE.MeshStandardMaterial({ color: 0x4b5560, roughness: 0.6 }));
    this.head.add(this.trolley);
    this.hook = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.7, 0.3), this.yellow);
    this.hook.castShadow = true;
    this.rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0x222222 }));
    this.rope.frustumCulled = false;
    this.slings = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 4 }, () => new THREE.Vector3())), new THREE.LineBasicMaterial({ color: 0x555555 }));
    this.slings.frustumCulled = false;
    this.slings.visible = false;
    this.group.add(this.hook, this.rope, this.slings);
    scene.add(this.group);
    this.update(crane);
  }

  update(crane: Crane, load?: { def: ElementDef; centre: Vec3; o: Orient; clash: boolean }): void {
    const top = crane.hookPos();
    const base = crane.base;
    if (crane.mastHeight !== this.builtHeight) {
      this.mast.geometry.dispose();
      this.mast.geometry = mastGeometry(crane.mastHeight);
      this.builtHeight = crane.mastHeight;
    }
    this.mast.position.set(base[0], base[1], base[2]);
    this.head.position.set(base[0], base[1] + crane.mastHeight, base[2]);
    this.head.rotation.y = crane.state.slew;
    this.trolley.position.set(crane.state.radius, 0, 0);
    const bob = crane.bobPos();
    this.hook.position.set(bob[0], bob[1] - 0.35, bob[2]);
    const rp = this.rope.geometry.getAttribute('position') as THREE.BufferAttribute;
    rp.setXYZ(0, top[0], top[1] - 0.5, top[2]);
    rp.setXYZ(1, bob[0], bob[1], bob[2]);
    rp.needsUpdate = true;

    if (!load) {
      if (this.payload) this.payload.visible = false;
      this.slings.visible = false;
      return;
    }
    const key = `${load.def.kind}|${load.o.length}`;
    if (!this.payload || this.payloadKey !== key) {
      if (this.payload) this.group.remove(this.payload);
      this.payload = new THREE.Mesh(elementGeometry(load.def, load.o.length), materialFor(load.def));
      this.payload.castShadow = true;
      this.payloadKey = key;
      this.group.add(this.payload);
    }
    this.payload.visible = true;
    this.payload.material = load.clash ? this.clashMat : materialFor(load.def);
    const q = qYawTilt(load.o.yaw, load.o.tilt);
    this.payload.position.set(...load.centre);
    this.payload.quaternion.set(q[0], q[1], q[2], q[3]);
    // two-leg chain sling from the hook block to the top of the piece
    const hookPt = new THREE.Vector3(bob[0], bob[1] - 0.7, bob[2]);
    const box = new THREE.Box3().setFromObject(this.payload);
    const yTop = box.max.y;
    const vertical = Math.abs(load.o.tilt - Math.PI / 2) < 1e-3;
    const spread = vertical ? 0.1 : Math.min(load.o.length * 0.3, 2);
    const dir = new THREE.Vector3(Math.cos(load.o.yaw), 0, -Math.sin(load.o.yaw)).multiplyScalar(spread);
    const sp = this.slings.geometry.getAttribute('position') as THREE.BufferAttribute;
    sp.setXYZ(0, hookPt.x, hookPt.y, hookPt.z);
    sp.setXYZ(1, load.centre[0] + dir.x, yTop, load.centre[2] + dir.z);
    sp.setXYZ(2, hookPt.x, hookPt.y, hookPt.z);
    sp.setXYZ(3, load.centre[0] - dir.x, yTop, load.centre[2] - dir.z);
    sp.needsUpdate = true;
    this.slings.visible = true;
  }

  /** Ghost outlines of every slot the carried piece could go into. */
  setGhosts(slots: Slot[], def: ElementDef | null): void {
    for (const m of this.ghostByKey.values()) this.ghosts.remove(m);
    this.ghostByKey.clear();
    if (!def) return;
    for (const s of slots) {
      const m = new THREE.Mesh(elementGeometry(def, s.length, s.arc), this.ghostMat);
      const q = qYawTilt(s.yaw, s.tilt ?? 0);
      m.position.set(...s.pos);
      m.quaternion.set(q[0], q[1], q[2], q[3]);
      m.renderOrder = 2;
      this.ghostByKey.set(s.key, m);
      this.ghosts.add(m);
    }
  }

  highlight(key: string | null): void {
    for (const [k, m] of this.ghostByKey) m.material = k === key ? this.ghostHot : this.ghostMat;
  }
}
