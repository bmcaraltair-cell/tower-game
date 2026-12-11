import * as THREE from 'three';
import type { ElementDef } from '../build/catalog';
import type { Vec3 } from '../types';
import { elementGeometry, materialFor, worldUV } from './meshes';
import { texture } from './textures';

export type Quality = 0 | 1 | 2;
const PIXEL_RATIO = [1, 1.5, 2];
const SHADOW_MAP = [512, 1024, 2048];

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const SKY_FRAG = /* glsl */ `
uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir;
varying vec3 vDir;
void main() {
  float h = vDir.y;
  vec3 c = h > 0.0 ? mix(horizon, zenith, pow(min(h * 1.6, 1.0), 0.7)) : mix(horizon, ground, min(-h * 6.0, 1.0));
  float sun = max(dot(normalize(vDir), sunDir), 0.0);
  c += vec3(1.0, 0.85, 0.6) * (pow(sun, 600.0) * 1.5 + pow(sun, 12.0) * 0.12);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

/** The three.js scene: sky, sun and shadows, ground, and one mesh per placed element. */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2500);
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private meshes = new Map<number, THREE.Mesh>();
  private defs = new Map<number, ElementDef>();
  private q: Quality = 2;
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    const horizon = new THREE.Color(0xf0d8b4);
    this.scene.fog = new THREE.Fog(horizon, 90, 520);
    this.scene.background = horizon;

    this.hemi = new THREE.HemisphereLight(0xd6e6f7, 0xb19a76, 1.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
    this.sun.position.set(38, 60, 26);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -36;
    sc.right = sc.top = 36;
    sc.near = 1;
    sc.far = 220;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    const sunDir = this.sun.position.clone().normalize();
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(1800, 32, 16),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          zenith: { value: new THREE.Color(0x5b8ac0) },
          horizon: { value: horizon },
          ground: { value: new THREE.Color(0xc2ad88) },
          sunDir: { value: sunDir },
        },
      }),
    );
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);

    const groundGeo = worldUV(new THREE.PlaneGeometry(1200, 1200).rotateX(-Math.PI / 2), 0.25);
    const ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ color: 0xe8e2d6, map: texture('ground'), roughness: 1 }));
    ground.receiveShadow = true;
    ground.name = 'ground';
    ground.position.y = -0.04; // pads and slabs on grade sit just proud of the site surface
    this.scene.add(ground);

    this.quality = 2;
    this.resize();
  }

  get quality(): Quality { return this.q; }
  set quality(q: Quality) {
    this.q = q;
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, PIXEL_RATIO[q]));
    this.renderer.shadowMap.enabled = q > 0;
    const s = SHADOW_MAP[q];
    if (this.sun.shadow.mapSize.x !== s) {
      this.sun.shadow.mapSize.set(s, s);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.resize();
  }

  addElement(id: number, def: ElementDef, length: number, arc?: { r: number; dTheta: number }): void {
    this.remove(id);
    const mesh = new THREE.Mesh(elementGeometry(def, length, arc), materialFor(def));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.id = id;
    mesh.matrixAutoUpdate = true;
    this.meshes.set(id, mesh);
    this.defs.set(id, def);
    this.scene.add(mesh);
  }

  setPose(id: number, p: Vec3, q: ArrayLike<number>): void {
    const m = this.meshes.get(id);
    if (!m) return;
    m.position.set(p[0], p[1], p[2]);
    m.quaternion.set(q[0], q[1], q[2], q[3]);
  }

  remove(id: number): void {
    const m = this.meshes.get(id);
    if (!m) return;
    this.scene.remove(m);
    this.meshes.delete(id);
    this.defs.delete(id);
  }

  /** Stress-view colour for one element (null restores its material colour). */
  setTint(id: number, rgb: number | null): void {
    const m = this.meshes.get(id);
    const def = this.defs.get(id);
    if (m && def) m.material = materialFor(def, rgb);
  }

  mesh(id: number): THREE.Mesh | undefined { return this.meshes.get(id); }
  defOf(id: number): ElementDef | undefined { return this.defs.get(id); }

  private readonly ray = new THREE.Raycaster();
  /** Element id under a screen point (normalised device coordinates), or null. */
  pick(ndcX: number, ndcY: number, filter: (id: number) => boolean = () => true): number | null {
    this.ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hits = this.ray.intersectObjects([...this.meshes.values()], false);
    for (const h of hits) {
      const id = h.object.userData.id as number;
      if (filter(id)) return id;
    }
    return null;
  }
  ids(): number[] { return [...this.meshes.keys()]; }

  resize(): void {
    const w = this.canvas.clientWidth || this.canvas.width || 1;
    const h = this.canvas.clientHeight || this.canvas.height || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Keeps the shadow frustum and sky centred on what the camera is looking at. */
  follow(target: Vec3): void {
    this.sun.target.position.set(target[0], 0, target[2]);
    this.sun.position.set(target[0] + 38, 60, target[2] + 26);
    this.sky.position.copy(this.camera.position);
  }

  render(): void {
    this.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }
}
