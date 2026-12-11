import RAPIER from '@dimforge/rapier3d-compat';
import type { Vec3 } from '../types';
import type { Physics } from './physics';
import type { Quat } from './quat';

export type PartName = 'pelvis' | 'torso' | 'head' | 'upperArmL' | 'lowerArmL' | 'upperArmR' | 'lowerArmR' | 'upperLegL' | 'lowerLegL' | 'upperLegR' | 'lowerLegR';

/** One rigid part of the worker: its shape, mass and centre when standing (feet at the origin, facing +Z). */
export interface Part { name: PartName; shape: 'box' | 'capsule' | 'ball'; size: Vec3 /* box: half extents; capsule: [halfHeight, radius, 0]; ball: [r,0,0] */; mass: number; at: Vec3 }

const SHOULDER = 1.52;
const HIP = 0.96;
const KNEE = 0.48;
const ELBOW = 1.25;

export const PARTS: Part[] = [
  { name: 'pelvis', shape: 'box', size: [0.16, 0.09, 0.1], mass: 11, at: [0, 1.02, 0] },
  { name: 'torso', shape: 'box', size: [0.18, 0.22, 0.11], mass: 30, at: [0, 1.36, 0] },
  { name: 'head', shape: 'ball', size: [0.11, 0, 0], mass: 5, at: [0, 1.73, 0] },
  { name: 'upperArmL', shape: 'capsule', size: [0.09, 0.045, 0], mass: 2.2, at: [-0.25, (SHOULDER + ELBOW) / 2, 0] },
  { name: 'lowerArmL', shape: 'capsule', size: [0.1, 0.04, 0], mass: 1.6, at: [-0.25, ELBOW - 0.15, 0] },
  { name: 'upperArmR', shape: 'capsule', size: [0.09, 0.045, 0], mass: 2.2, at: [0.25, (SHOULDER + ELBOW) / 2, 0] },
  { name: 'lowerArmR', shape: 'capsule', size: [0.1, 0.04, 0], mass: 1.6, at: [0.25, ELBOW - 0.15, 0] },
  { name: 'upperLegL', shape: 'capsule', size: [0.17, 0.07, 0], mass: 8, at: [-0.09, (HIP + KNEE) / 2, 0] },
  { name: 'lowerLegL', shape: 'capsule', size: [0.19, 0.05, 0], mass: 5.2, at: [-0.09, KNEE / 2, 0] },
  { name: 'upperLegR', shape: 'capsule', size: [0.17, 0.07, 0], mass: 8, at: [0.09, (HIP + KNEE) / 2, 0] },
  { name: 'lowerLegR', shape: 'capsule', size: [0.19, 0.05, 0], mass: 5.2, at: [0.09, KNEE / 2, 0] },
];

/** joints: parent, child, world anchor when standing, and type (knees/elbows bend one way only) */
export const JOINTS: { a: PartName; b: PartName; at: Vec3; kind: 'ball' | 'hinge' }[] = [
  { a: 'pelvis', b: 'torso', at: [0, 1.12, 0], kind: 'ball' },
  { a: 'torso', b: 'head', at: [0, 1.6, 0], kind: 'ball' },
  { a: 'torso', b: 'upperArmL', at: [-0.25, SHOULDER, 0], kind: 'ball' },
  { a: 'upperArmL', b: 'lowerArmL', at: [-0.25, ELBOW, 0], kind: 'hinge' },
  { a: 'torso', b: 'upperArmR', at: [0.25, SHOULDER, 0], kind: 'ball' },
  { a: 'upperArmR', b: 'lowerArmR', at: [0.25, ELBOW, 0], kind: 'hinge' },
  { a: 'pelvis', b: 'upperLegL', at: [-0.09, HIP, 0], kind: 'ball' },
  { a: 'upperLegL', b: 'lowerLegL', at: [-0.09, KNEE, 0], kind: 'hinge' },
  { a: 'pelvis', b: 'upperLegR', at: [0.09, HIP, 0], kind: 'ball' },
  { a: 'upperLegR', b: 'lowerLegR', at: [0.09, KNEE, 0], kind: 'hinge' },
];

/** Ragdoll parts collide with the world but not with each other (bit 1 of the collision groups). */
export const RAGDOLL_GROUP = (0x0002 << 16) | 0xfffd;
const REST_SPEED = 0.2;
const REST_TIME = 2;
/** the head is a ball on a free neck joint: without rolling resistance it spins in place forever */
const LANYARD_HARNESS: Vec3 = [0, 0.16, -0.1]; // dorsal D-ring, torso frame

/** An 11-part, 80 kg worker under full physics: falls, tumbles and comes to rest, or hangs on a lanyard. */
export class Ragdoll {
  readonly bodies: number;
  private parts = new Map<PartName, RAPIER.RigidBody>();
  private extra: RAPIER.RigidBody[] = [];
  private ph: Physics;
  private still = 0;
  anchored: Vec3 | null = null;

  /** `at`: where the feet were (the worker stood here); `vel`: their velocity at that moment. */
  constructor(ph: Physics, at: Vec3, vel: Vec3, yaw = 0) {
    this.ph = ph;
    const w = ph.world;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const place = (p: Vec3): Vec3 => [at[0] + p[0] * c + p[2] * s, at[1] + p[1], at[2] - p[0] * s + p[2] * c];
    const q = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
    for (const part of PARTS) {
      const p = place(part.at);
      const body = w.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(p[0], p[1], p[2]).setRotation(q).setLinvel(vel[0], vel[1], vel[2]).setLinearDamping(0.05).setAngularDamping(part.shape === 'ball' ? 6 : 3).setCanSleep(true),
      );
      const desc =
        part.shape === 'box' ? RAPIER.ColliderDesc.cuboid(...part.size) : part.shape === 'ball' ? RAPIER.ColliderDesc.ball(part.size[0]) : RAPIER.ColliderDesc.capsule(part.size[0], part.size[1]);
      desc.setMass(part.mass).setFriction(0.8).setRestitution(0.02).setCollisionGroups(RAGDOLL_GROUP);
      w.createCollider(desc, body);
      this.parts.set(part.name, body);
    }
    const centre = new Map(PARTS.map((p) => [p.name, p.at]));
    for (const j of JOINTS) {
      const ca = centre.get(j.a)!;
      const cb = centre.get(j.b)!;
      const a1 = { x: j.at[0] - ca[0], y: j.at[1] - ca[1], z: j.at[2] - ca[2] };
      const a2 = { x: j.at[0] - cb[0], y: j.at[1] - cb[1], z: j.at[2] - cb[2] };
      const data = j.kind === 'ball' ? RAPIER.JointData.spherical(a1, a2) : RAPIER.JointData.revolute(a1, a2, { x: 1, y: 0, z: 0 });
      const joint = w.createImpulseJoint(data, this.parts.get(j.a)!, this.parts.get(j.b)!, true);
      if (j.kind === 'hinge') (joint as RAPIER.RevoluteImpulseJoint).setLimits(j.b.startsWith('lowerLeg') ? -2.4 : 0, j.b.startsWith('lowerLeg') ? 0 : 2.4);
    }
    this.bodies = this.parts.size;
  }

  mass(): number {
    let m = 0;
    for (const b of this.parts.values()) m += b.mass();
    return m;
  }

  body(name: PartName): RAPIER.RigidBody { return this.parts.get(name)!; }

  pelvis(): Vec3 {
    const t = this.parts.get('pelvis')!.translation();
    return [t.x, t.y, t.z];
  }

  pose(name: PartName): { p: Vec3; q: Quat } {
    const b = this.parts.get(name)!;
    const t = b.translation();
    const r = b.rotation();
    return { p: [t.x, t.y, t.z], q: [r.x, r.y, r.z, r.w] };
  }

  speed(): number {
    let v = 0;
    for (const b of this.parts.values()) {
      const l = b.linvel();
      v = Math.max(v, Math.hypot(l.x, l.y, l.z));
    }
    return v;
  }

  /** Call once per physics step: tracks how long the body has been still. */
  tick(dt: number): void {
    this.still = this.speed() < REST_SPEED ? this.still + dt : 0;
  }

  /** At rest: every part slower than 0.2 m/s for 2 s. */
  atRest(): boolean { return this.still >= REST_TIME; }

  /** Clips the harness to a fixed anchor with a rope of the given length (a fall-arrest lanyard). */
  attachLanyard(anchor: Vec3, length: number): void {
    const w = this.ph.world;
    const fix = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(anchor[0], anchor[1], anchor[2]));
    this.extra.push(fix);
    const torso = this.parts.get('torso')!;
    w.createImpulseJoint(RAPIER.JointData.rope(length, { x: 0, y: 0, z: 0 }, { x: LANYARD_HARNESS[0], y: LANYARD_HARNESS[1], z: LANYARD_HARNESS[2] }), fix, torso, true);
    this.anchored = [...anchor] as Vec3;
  }

  /** Pushes every part (an earthquake jolt, a blast of debris). */
  shove(dv: Vec3): void {
    for (const b of this.parts.values()) b.applyImpulse({ x: dv[0] * b.mass(), y: dv[1] * b.mass(), z: dv[2] * b.mass() }, true);
  }

  dispose(): void {
    const w = this.ph.world;
    for (const b of [...this.parts.values(), ...this.extra]) w.removeRigidBody(b);
    this.parts.clear();
    this.extra = [];
  }
}
