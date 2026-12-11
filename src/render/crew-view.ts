import * as THREE from 'three';
import type { Crew, Worker } from '../sim/crew';
import { JOINTS, PARTS, type Part, type PartName } from '../sim/ragdoll';
import type { Vec3 } from '../types';

const VEST = 0xd4ec2e; // fluorescent hi-vis yellow-green
const BAND = 0xc9cdd1; // retro-reflective tape
const SHIRT = 0x2d4f86;
const TROUSERS = 0x2a3039;
const HAT = 0xf4f3ee;
const SKIN = [0x8d5a3b, 0xc68c64, 0xe0b48f, 0x5c3a26, 0xb07650, 0xf0c9a6, 0x6e4630, 0xd4a07a];

const GETUP = 0.8;

function geometryFor(p: Part): THREE.BufferGeometry {
  if (p.shape === 'box') return new THREE.BoxGeometry(p.size[0] * 2, p.size[1] * 2, p.size[2] * 2);
  if (p.shape === 'ball') return new THREE.SphereGeometry(p.size[0], 14, 10);
  return new THREE.CapsuleGeometry(p.size[1], p.size[0] * 2, 4, 10);
}

const geometries = new Map<PartName, THREE.BufferGeometry>();
const materials = new Map<number, THREE.MeshStandardMaterial>();
function mat(color: number): THREE.MeshStandardMaterial {
  let m = materials.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
    materials.set(color, m);
  }
  return m;
}

function colourOf(part: PartName, skin: number): number {
  if (part === 'torso' || part === 'pelvis') return part === 'torso' ? VEST : TROUSERS;
  if (part === 'head') return skin;
  if (part.startsWith('upperArm') || part.startsWith('lowerArm')) return SHIRT;
  return TROUSERS;
}

/** where each part pivots when animated: its joint to the parent (the pelvis pivots on its own centre) */
const PIVOT = new Map<PartName, Vec3>([['pelvis', PARTS[0].at], ...JOINTS.map((j) => [j.b, j.at] as [PartName, Vec3])]);
const PARENT = new Map<PartName, PartName>(JOINTS.map((j) => [j.b, j.a]));

interface Figure {
  root: THREE.Object3D;
  pivots: Map<PartName, THREE.Object3D>;
  anchors: Map<PartName, THREE.Object3D>;
  meshes: Map<PartName, THREE.Mesh>;
}

/** The crew as articulated figures: animated procedurally while standing, copied from the physics while they tumble. */
export class CrewView {
  private figures: Figure[] = [];
  private group = new THREE.Group();
  private crew: Crew;
  private m = new THREE.Matrix4();

  constructor(scene: THREE.Scene, crew: Crew) {
    this.crew = crew;
    this.group.name = 'crew';
    scene.add(this.group);
    for (const w of crew.workers) this.figures.push(this.build(w));
  }

  private build(w: Worker): Figure {
    const skin = SKIN[w.id % SKIN.length];
    const root = new THREE.Object3D();
    const pivots = new Map<PartName, THREE.Object3D>();
    const anchors = new Map<PartName, THREE.Object3D>();
    const meshes = new Map<PartName, THREE.Mesh>();
    for (const p of PARTS) {
      const pivot = new THREE.Object3D();
      const at = PIVOT.get(p.name)!;
      const parent = PARENT.get(p.name);
      const base = parent ? PIVOT.get(parent)! : [0, 0, 0];
      pivot.position.set(at[0] - base[0], at[1] - base[1], at[2] - base[2]);
      (parent ? pivots.get(parent)! : root).add(pivot);
      pivots.set(p.name, pivot);
      const anchor = new THREE.Object3D();
      anchor.position.set(p.at[0] - at[0], p.at[1] - at[1], p.at[2] - at[2]);
      pivot.add(anchor);
      anchors.set(p.name, anchor);

      let g = geometries.get(p.name);
      if (!g) geometries.set(p.name, (g = geometryFor(p)));
      const mesh = new THREE.Mesh(g, mat(colourOf(p.name, skin)));
      mesh.castShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      meshes.set(p.name, mesh);
    }
    // hard hat with a brim, and the reflective band round the vest
    const head = meshes.get('head')!;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat(HAT));
    dome.position.y = 0.025;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.014, 16), mat(HAT));
    brim.position.set(0, 0.03, 0.02);
    head.add(dome, brim);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.372, 0.04, 0.232), mat(BAND));
    band.position.y = -0.06;
    meshes.get('torso')!.add(band);
    return { root, pivots, anchors, meshes };
  }

  update(): void {
    this.crew.workers.forEach((w, i) => {
      const f = this.figures[i];
      if (w.ragdoll) this.fromPhysics(w, f);
      else this.animate(w, f);
    });
  }

  private fromPhysics(w: Worker, f: Figure): void {
    for (const p of PARTS) {
      const { p: pos, q } = w.ragdoll!.pose(p.name);
      const mesh = f.meshes.get(p.name)!;
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.quaternion.set(q[0], q[1], q[2], q[3]);
      mesh.updateMatrix();
    }
  }

  private animate(w: Worker, f: Figure): void {
    const r = f.root;
    r.position.set(w.pos[0], w.pos[1], w.pos[2]);
    r.rotation.set(0, w.yaw, 0);
    const P = f.pivots;
    for (const p of P.values()) p.rotation.set(0, 0, 0);
    const s = Math.sin(w.phase);
    switch (w.state) {
      case 'walk':
      case 'carry': {
        const a = 0.55 * s;
        P.get('upperLegL')!.rotation.x = -a;
        P.get('upperLegR')!.rotation.x = a;
        P.get('lowerLegL')!.rotation.x = Math.max(0, a) * 1.1;
        P.get('lowerLegR')!.rotation.x = Math.max(0, -a) * 1.1;
        P.get('upperArmL')!.rotation.x = a * 0.7;
        P.get('upperArmR')!.rotation.x = -a * 0.7;
        P.get('lowerArmL')!.rotation.x = -0.3;
        P.get('lowerArmR')!.rotation.x = -0.3;
        r.position.y += 0.03 * Math.abs(Math.cos(w.phase));
        break;
      }
      case 'celebrate': {
        const hop = Math.max(0, Math.sin(w.phase * 3));
        r.position.y += 0.12 * hop;
        P.get('upperArmL')!.rotation.z = -2.7 + 0.2 * s;
        P.get('upperArmR')!.rotation.z = 2.7 - 0.2 * s;
        break;
      }
      case 'ride': {
        // one hand on the hook, the other out for balance; legs hang
        P.get('upperArmR')!.rotation.z = 2.9;
        P.get('upperArmL')!.rotation.z = -0.9;
        P.get('upperLegL')!.rotation.x = -0.15 * s;
        P.get('upperLegR')!.rotation.x = 0.15 * s;
        break;
      }
      case 'getup': {
        // rises from lying on the back to standing over the recovery time
        const t = 1 - Math.max(0, w.timer) / GETUP;
        r.rotation.x = -(1 - t) * (Math.PI / 2);
        P.get('upperLegL')!.rotation.x = -(1 - t) * 1.2;
        P.get('upperLegR')!.rotation.x = -(1 - t) * 1.2;
        P.get('lowerLegL')!.rotation.x = (1 - t) * 1.6;
        P.get('lowerLegR')!.rotation.x = (1 - t) * 1.6;
        break;
      }
      default: {
        // idle: breathing and a slow weight shift
        P.get('torso')!.rotation.x = 0.03 * s;
        P.get('upperArmL')!.rotation.z = -0.08;
        P.get('upperArmR')!.rotation.z = 0.08;
      }
    }
    r.updateMatrixWorld(true);
    for (const [name, anchor] of f.anchors) {
      const mesh = f.meshes.get(name)!;
      this.m.copy(anchor.matrixWorld);
      mesh.matrix.copy(this.m);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
  }
}
