import * as THREE from 'three';

export type TexKind = 'concrete' | 'timber' | 'stone' | 'steel' | 'ground' | 'plywood';

/** Small deterministic PRNG so the procedural textures look the same on every device. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SIZE = 256;
const cache = new Map<TexKind, THREE.Texture>();

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  return [c, c.getContext('2d')!];
}

function speckle(g: CanvasRenderingContext2D, r: () => number, n: number, light: number, dark: number, size = 1.5) {
  for (let i = 0; i < n; i++) {
    const v = r() < 0.5 ? light : dark;
    g.fillStyle = `rgba(${v},${v},${v},${0.15 + r() * 0.35})`;
    g.fillRect(r() * SIZE, r() * SIZE, size * (0.5 + r()), size * (0.5 + r()));
  }
}

const painters: Record<TexKind, (g: CanvasRenderingContext2D, r: () => number) => void> = {
  concrete(g, r) {
    g.fillStyle = '#e4e1da';
    g.fillRect(0, 0, SIZE, SIZE);
    speckle(g, r, 5000, 250, 150);
    // blowholes and the faint lines of the formwork panel joints
    for (let i = 0; i < 60; i++) {
      g.fillStyle = 'rgba(90,90,90,0.35)';
      g.beginPath();
      g.arc(r() * SIZE, r() * SIZE, 0.6 + r() * 1.4, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(120,115,105,0.25)';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, SIZE - 1, SIZE - 1);
  },
  timber(g, r) {
    g.fillStyle = '#e9cfa3';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let y = 0; y < SIZE; y += 2) {
      const wave = Math.sin(y * 0.05 + r() * 0.3) * 6;
      g.strokeStyle = `rgba(${120 + r() * 40},${80 + r() * 25},${40},${0.08 + r() * 0.18})`;
      g.lineWidth = 1 + r() * 1.5;
      g.beginPath();
      g.moveTo(0, y + wave);
      for (let x = 0; x <= SIZE; x += 16) g.lineTo(x, y + wave + Math.sin(x * 0.03 + y) * 2);
      g.stroke();
    }
    for (let i = 0; i < 3; i++) {
      const x = r() * SIZE;
      const y = r() * SIZE;
      const grd = g.createRadialGradient(x, y, 0, x, y, 6 + r() * 6);
      grd.addColorStop(0, 'rgba(90,55,25,0.6)');
      grd.addColorStop(1, 'rgba(90,55,25,0)');
      g.fillStyle = grd;
      g.fillRect(x - 14, y - 14, 28, 28);
    }
  },
  plywood(g, r) {
    painters.timber(g, r);
    g.fillStyle = 'rgba(180,90,40,0.18)';
    g.fillRect(0, 0, SIZE, SIZE);
  },
  stone(g, r) {
    g.fillStyle = '#ece3cf';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 40; i++) {
      const x = r() * SIZE;
      const y = r() * SIZE;
      const rad = 10 + r() * 40;
      const grd = g.createRadialGradient(x, y, 0, x, y, rad);
      const v = r() < 0.5 ? '255,250,235' : '170,150,120';
      grd.addColorStop(0, `rgba(${v},0.25)`);
      grd.addColorStop(1, `rgba(${v},0)`);
      g.fillStyle = grd;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    speckle(g, r, 3000, 255, 130, 1.2);
    // tooled (droved) face: fine parallel chisel marks
    g.strokeStyle = 'rgba(120,105,80,0.07)';
    for (let x = 0; x < SIZE; x += 3) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 4, SIZE);
      g.stroke();
    }
  },
  steel(g, r) {
    g.fillStyle = '#f2f2f2';
    g.fillRect(0, 0, SIZE, SIZE);
    speckle(g, r, 1500, 255, 200, 2);
    g.strokeStyle = 'rgba(140,140,140,0.12)';
    for (let y = 0; y < SIZE; y += 5) {
      g.beginPath();
      g.moveTo(0, y + r() * 2);
      g.lineTo(SIZE, y + r() * 2);
      g.stroke();
    }
  },
  ground(g, r) {
    g.fillStyle = '#a9a191';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 9000; i++) {
      const v = 120 + r() * 110;
      g.fillStyle = `rgba(${v},${v * 0.96},${v * 0.9},${0.3 + r() * 0.5})`;
      g.fillRect(r() * SIZE, r() * SIZE, 1 + r() * 2.5, 1 + r() * 2.5);
    }
  },
};

/** A repeating, procedurally painted texture: 1 texture tile = 1 m on world-mapped geometry. */
export function texture(kind: TexKind): THREE.Texture {
  let t = cache.get(kind);
  if (t) return t;
  const [c, g] = canvas();
  painters[kind](g, rng(kind.length * 7919 + kind.charCodeAt(0)));
  t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  cache.set(kind, t);
  return t;
}
