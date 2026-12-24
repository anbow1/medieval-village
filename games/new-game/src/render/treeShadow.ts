// Opaque shadow stand-ins for the trees, made from their own crowns. The old proxies were closed hulls of 40-148
// triangles, whose shadow was one flat polygon with straight edges metres long. Here the crown is a cloud of ragged
// leaf clumps set where the crown's own leaf cards stand, so the shadow has a torn edge and light falls through it.
// Opaque, so the shadow pass needs no texture reads and no alpha test.

import { BufferAttribute, BufferGeometry } from 'three/webgpu';

export interface TreeShadowDetail {
  /** Big clumps that carry the crown's bulk (3 triangles each). */
  readonly clumps: number;
  /** Small sprays at the crown's skin that tear the edge (2 triangles each). */
  readonly sprays: number;
}

export const TREE_SHADOW_HIGH: TreeShadowDetail = { clumps: 54, sprays: 120 };
export const TREE_SHADOW_LOW: TreeShadowDetail = { clumps: 34, sprays: 48 };

const CLUMP_R_M = 1.12;
const SPRAY_R_M = 0.62;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Triangles = { readonly pos: ArrayLike<number>; readonly corners: Uint32Array };

function trianglesOf(geo: BufferGeometry): Triangles {
  const pos = geo.getAttribute('position');
  const xyz = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    xyz[i * 3] = pos.getX(i);
    xyz[i * 3 + 1] = pos.getY(i);
    xyz[i * 3 + 2] = pos.getZ(i);
  }
  const index = geo.getIndex();
  const corners = new Uint32Array(index ? index.count : pos.count);
  for (let i = 0; i < corners.length; i++) corners[i] = index ? index.getX(i) : i;
  return { pos: xyz, corners };
}

/** Builds one tree's shadow caster from its crown (leaf cards) and its trunk, both in the tree's own metres. */
export function buildTreeShadowGeometry(
  crown: BufferGeometry,
  trunk: BufferGeometry | null,
  detail: TreeShadowDetail,
  seed: number,
): BufferGeometry {
  const rng = mulberry32(seed);
  const { pos, corners } = trianglesOf(crown);
  const triCount = corners.length / 3;

  // Clumps are dealt out by leaf area, so a thin crown casts a thin shadow.
  const upTo = new Float32Array(triCount);
  let area = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let t = 0; t < triCount; t++) {
    const [a, b, c] = [corners[t * 3]! * 3, corners[t * 3 + 1]! * 3, corners[t * 3 + 2]! * 3];
    const ux = pos[b]! - pos[a]!;
    const uy = pos[b + 1]! - pos[a + 1]!;
    const uz = pos[b + 2]! - pos[a + 2]!;
    const vx = pos[c]! - pos[a]!;
    const vy = pos[c + 1]! - pos[a + 1]!;
    const vz = pos[c + 2]! - pos[a + 2]!;
    const triArea = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) * 0.5;
    area += triArea;
    upTo[t] = area;
    cx += ((pos[a]! + pos[b]! + pos[c]!) / 3) * triArea;
    cy += ((pos[a + 1]! + pos[b + 1]! + pos[c + 1]!) / 3) * triArea;
    cz += ((pos[a + 2]! + pos[b + 2]! + pos[c + 2]!) / 3) * triArea;
  }
  if (area > 0) {
    cx /= area;
    cy /= area;
    cz /= area;
  }

  const outPos: number[] = [];
  const outIdx: number[] = [];

  const pickPoint = (): [number, number, number] => {
    const want = rng() * area;
    let lo = 0;
    let hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (upTo[mid]! < want) lo = mid + 1;
      else hi = mid;
    }
    const [a, b, c] = [corners[lo * 3]! * 3, corners[lo * 3 + 1]! * 3, corners[lo * 3 + 2]! * 3];
    let u = rng();
    let v = rng();
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const w = 1 - u - v;
    return [0, 1, 2].map((k) => pos[a + k]! * w + pos[b + k]! * u + pos[c + k]! * v) as [number, number, number];
  };

  /** One ragged flat clump turned any way, as a fan of `sides` corners. */
  const addClump = (x: number, y: number, z: number, radiusM: number, sides: number): void => {
    // A random plane, leaning towards lying flat: leaves face the sky.
    const lean = Math.acos(1 - rng() * 0.92);
    const turn = rng() * Math.PI * 2;
    const nx = Math.sin(lean) * Math.cos(turn);
    const ny = Math.cos(lean);
    const nz = Math.sin(lean) * Math.sin(turn);
    let tx = ny;
    let ty = -nx;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const bx = -nz * ty;
    const by = nz * tx;
    const bz = nx * ty - ny * tx;
    const first = outPos.length / 3;
    const spin = rng() * Math.PI * 2;
    for (let s = 0; s < sides; s++) {
      const a = spin + ((s + (rng() - 0.5) * 0.5) / sides) * Math.PI * 2;
      const r = radiusM * (0.55 + rng() * 0.75);
      const p = Math.cos(a) * r;
      const q = Math.sin(a) * r;
      outPos.push(x + tx * p + bx * q, y + ty * p + by * q, z + bz * q);
    }
    for (let s = 1; s < sides - 1; s++) outIdx.push(first, first + s, first + s + 1);
  };

  if (area > 0) {
    for (let i = 0; i < detail.clumps; i++) {
      const [x, y, z] = pickPoint();
      // The bulk sits a little inside the crown's skin.
      const pull = 0.1 + rng() * 0.16;
      addClump(x + (cx - x) * pull, y + (cy - y) * pull, z + (cz - z) * pull, CLUMP_R_M, 5);
    }
    for (let i = 0; i < detail.sprays; i++) {
      const [x, y, z] = pickPoint();
      addClump(x, y, z, SPRAY_R_M, 4);
    }
  }

  if (trunk) {
    const t = trianglesOf(trunk);
    const first = outPos.length / 3;
    for (let i = 0; i < t.pos.length; i++) outPos.push(t.pos[i]!);
    for (const c of t.corners) outIdx.push(first + c);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(outPos), 3));
  // The material is lit, so it asks for normals even though only depth is drawn.
  const normals = new Float32Array(outPos.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setIndex(outIdx);
  geo.computeBoundingSphere();
  return geo;
}
