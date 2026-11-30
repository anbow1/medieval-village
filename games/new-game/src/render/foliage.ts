// Procedural alpha-cutout leaf-spray foliage cards with crown-outward bent normals & vertex AO (Marchland foliage.ts).
// Replaces faceted dodecahedron bushes with soft, volumetrically lit leafy undergrowth clusters.

import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  LinearMipmapLinearFilter,
  MeshStandardNodeMaterial,
  SRGBColorSpace,
  type Texture,
} from 'three/webgpu';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paintLeafCard(seed: number): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  const rng = mulberry32(seed);
  const count = 300;
  for (let i = 0; i < count; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * size * 0.46;
    const x = size / 2 + Math.cos(a) * r;
    const y = size / 2 + Math.sin(a) * r;
    const depth = i / count;
    const light = 0.45 + depth * 0.5 + (rng() - 0.5) * 0.16;
    const hue = (rng() - 0.5) * 0.08;
    const cr = Math.round(255 * Math.min(1, Math.max(0.1, light * (1 + hue))));
    const cg = Math.round(255 * Math.min(1, Math.max(0.1, light)));
    const cb = Math.round(255 * Math.min(1, Math.max(0.1, light * (1 - hue))));
    g.fillStyle = `rgb(${cr},${cg},${cb})`;
    g.save();
    g.translate(x, y);
    g.rotate(rng() * Math.PI * 2);
    g.beginPath();
    g.ellipse(0, 0, 7 + rng() * 5, 3.5 + rng() * 2.5, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  return canvas;
}

export function createLeafCardMaterial(): { material: MeshStandardNodeMaterial; texture: Texture } {
  const tex = new CanvasTexture(paintLeafCard(3));
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  const mat = new MeshStandardNodeMaterial({
    name: 'MarchlandFoliageBushMat',
    map: tex,
    alphaTest: 0.42,
    side: DoubleSide,
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
  });
  return { material: mat, texture: tex };
}

/**
 * Builds a multi-card leafy bush geometry arranged on a golden-spiral hemisphere
 * with crown-outward bent normals (soft sunlit top & shaded belly) and interior vertex AO.
 */
export function buildLeafyBushGeometry(cards = 18, radiusM = 0.82, heightM = 0.92, seed = 41): BufferGeometry {
  const rng = mulberry32(seed);
  const positions = new Float32Array(cards * 4 * 3);
  const normals = new Float32Array(cards * 4 * 3);
  const uvs = new Float32Array(cards * 4 * 2);
  const colors = new Float32Array(cards * 4 * 3);
  const indices: number[] = [];

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const cy = heightM * 0.42;

  for (let i = 0; i < cards; i++) {
    const frac = (i + 0.5) / cards;
    const phi = i * goldenAngle + (rng() - 0.5) * 0.35;
    const elev = 0.12 + frac * 0.82;
    const rHoriz = Math.sqrt(Math.max(0.05, 1 - elev * elev * 0.72)) * radiusM * (0.62 + rng() * 0.42);
    const px = Math.cos(phi) * rHoriz;
    const pz = Math.sin(phi) * rHoriz;
    const py = Math.max(0.14, elev * heightM * (0.78 + rng() * 0.28));

    // Crown-outward bent normal (soft volumetric shading across the whole bush)
    let nx = px;
    let ny = (py - cy) * 1.25 + 0.32;
    let nz = pz;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    // Local tangent basis for card quad
    const upX = Math.abs(ny) > 0.9 ? 1 : 0;
    const upY = Math.abs(ny) > 0.9 ? 0 : 1;
    const upZ = 0;
    let tx = upY * nz - upZ * ny;
    let ty = upZ * nx - upX * nz;
    let tz = upX * ny - upY * nx;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;

    const rot = rng() * Math.PI * 2;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    const cardHalf = (0.34 + rng() * 0.18) * radiusM;

    const rDist = Math.hypot(px, py - cy, pz) / Math.max(0.1, radiusM);
    const ao = Math.min(1, Math.max(0.45, 0.52 + 0.26 * rDist + 0.28 * (py / heightM)));
    const crCol = 0.26 * ao;
    const cgCol = 0.40 * ao;
    const cbCol = 0.15 * ao;

    const corners: readonly (readonly [number, number, number, number])[] = [
      [-1, -1, 0, 0],
      [1, -1, 1, 0],
      [1, 1, 1, 1],
      [-1, 1, 0, 1],
    ];
    const baseV = i * 4;
    for (let k = 0; k < 4; k++) {
      const [lx0, ly0, u, v] = corners[k]!;
      const lx = (lx0 * cr - ly0 * sr) * cardHalf;
      const ly = (lx0 * sr + ly0 * cr) * cardHalf;
      const vi = baseV + k;
      positions[vi * 3] = px + tx * lx + bx * ly;
      positions[vi * 3 + 1] = Math.max(-0.04, py + ty * lx + by * ly);
      positions[vi * 3 + 2] = pz + tz * lx + bz * ly;
      normals[vi * 3] = nx;
      normals[vi * 3 + 1] = ny;
      normals[vi * 3 + 2] = nz;
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;
      colors[vi * 3] = crCol;
      colors[vi * 3 + 1] = cgCol;
      colors[vi * 3 + 2] = cbCol;
    }
    indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}
