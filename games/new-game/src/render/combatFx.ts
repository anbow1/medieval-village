// Stage 6 Pre-Warmed Combat, Logistics & Tactical Overlay VFX Renderer (R1, R4, zero mid-play pipelines!):
// Renders in 8 pre-allocated InstancedMeshes (all seeded with count = 1, scale = 0 & markStaticInstances before warmUp()):
//   1. Sculpted medieval warhorses under Light & Heavy Cavalry (barrel chest, arched neck, head/ears, 4 legs, tail & saddle)
//   2. Field Cannons & Siege Mortars (tapered gun barrel + heavy oak trail carriage + twin wheels + axle)
//   3. Carried goods bundles on Carriers (colour-coded crates/sacks/timber bobbing on shoulder)
//   4. Ballistic Arrows & Crossbow Bolts oriented along exact flight velocity tangent
//   5. Ballistic Cannonballs & Mortar Shells on exact parabolic arcs
//   6. Soft feathered camera-facing TSL blackpowder smoke & impact dust wisps (zero hard-edge spheres!)
//   7. Regiment Heraldic Standards (3.4 m spear flagpole + spear tip + fluttering swallowtail banner)
//   8. Sleek Tactical Ground Rings (selected regiments/building, Ctrl+right-drag formation slots, placement ghost)

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshStandardNodeMaterial,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Scene,
} from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  cos,
  dot,
  float,
  max,
  mix,
  normalView,
  positionLocal,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { markStaticInstances } from './instancing.ts';
import { nearFade } from './sky.ts';
import { BUILDING_DEFS, buildingFootprintL5CenterAndRadius, COMBAT, GUNS, STANCES, UNIT_DEFS, type BuildingTypeId, type GoodId } from '../config.ts';
import type { BuildingEntity, FormationKind, FxEvent, SimWorldState } from '../sim/types.ts';
import { computeFormationSlotOffset, countAliveSoldiers } from '../sim/combat.ts';
import { computeBuildingStripTransform } from '../sim/economy.ts';
import { KEEP_LEVEL_METRICS } from './marchlandBuildings.ts';

export interface FormationGhostUnitPreview {
  readonly x: number;
  readonly z: number;
  readonly yawRad: number;
  readonly width: number;
  readonly ranks?: number;
  readonly count: number;
  readonly unitClass: 'infantry' | 'ranged' | 'cavalry' | 'siege';
  readonly formation?: FormationKind;
}

export interface FormationGhostPreview {
  readonly active: boolean;
  readonly x: number;
  readonly z: number;
  readonly yawRad: number;
  readonly width: number;
  readonly ranks?: number;
  readonly count: number;
  readonly unitClass: 'infantry' | 'ranged' | 'cavalry' | 'siege';
  readonly formation?: FormationKind;
  readonly units?: readonly FormationGhostUnitPreview[];
}

export interface PlacementGhostPreview {
  readonly active: boolean;
  readonly mode: 'building' | 'road' | 'wall' | 'gate';
  readonly buildingType?: BuildingTypeId;
  readonly x: number;
  readonly z: number;
  readonly x1?: number;
  readonly z1?: number;
  readonly yawRad: number;
  readonly valid: boolean;
}

interface PuffParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ageS: number;
  maxAgeS: number;
  startScale: number;
  endScale: number;
  spin: number;
  color: Color;
}

/** Where the flags on the roofs stand (simRenderer.ts knows the buildings' models). */
export interface Roofs {
  readonly floorOf: (b: BuildingEntity) => number;
  readonly flagAt: (b: BuildingEntity, out: Vector3) => Vector3;
}

export interface CombatFxHandles {
  readonly spawnFxEvents: (events: readonly FxEvent[]) => void;
  readonly update: (
    dtS: number,
    state: SimWorldState,
    cameraPos: Vector3,
    heightAt: (x: number, z: number) => number,
    selectedRegimentIds: ReadonlySet<number>,
    selectedBuildingId: number | null,
    formationGhost: FormationGhostPreview | null,
    placementGhost: PlacementGhostPreview | null,
    paused: boolean,
    skipProceduralUnits?: boolean,
    roofs?: Roofs,
  ) => void;
  readonly dispose: () => void;
}

const ZERO_MAT = new Matrix4().makeScale(0, 0, 0);
const TEMP_MAT = new Matrix4();
const TEMP_POS = new Vector3();
const TEMP_QUAT = new Quaternion();
const TEMP_SCALE = new Vector3();
const TEMP_EULER = new Euler();
const UP = new Vector3(0, 1, 0);
const DIR_TMP = new Vector3();

const GOOD_COLORS: Partial<Record<GoodId, number>> = {
  timber: 0x6b472b,
  planks: 0xa67c4e,
  stone: 0x9aa0a6,
  grain: 0xd9b84a,
  flour: 0xe6dec8,
  bread: 0xc28a3d,
  fish: 0x688ba3,
  meat: 0x993d35,
  sausages: 0x8a392d,
  hides: 0x735238,
  grapes: 0x5c2c66,
  wine: 0x731d2c,
  ale: 0xb07d2b,
  ironOre: 0x59524c,
  iron: 0x677078,
  weapons: 0x86919c,
  leatherArmour: 0x6e4a2e,
  mail: 0x99a3ad,
  bows: 0x855c33,
  horses: 0x6e4324,
  muskets: 0x5c4632,
  powder: 0x3b3835,
};

const COL_COBALT = new Color(0x2856a8);
const COL_CRIMSON = new Color(0xa82a2a);
const COL_OCHRE = new Color(0xc8971e);
const COL_ROUT = new Color(0xe8e4d8);
const COL_GOLD = new Color(0xd9a838);
const COL_VALID = new Color(0x3dc468);
const COL_INVALID = new Color(0xd93838);
const COL_HORSE_BAY = new Color(0x6e4226);
const COL_HORSE_CHESTNUT = new Color(0x522e1a);
const COL_HORSE_DAPPLE = new Color(0x6e7378);
const COL_CRATE_DEFAULT = new Color(0x8c653e);
const COL_SMOKE = new Color(0xc9c6be);
const COL_DUST = new Color(0x9e8868);
const COL_FIRE = new Color(0xe0963d);
const COL_ARROW = new Color(0x523a22);
const COL_IRON = new Color(0x363b42);
const COL_BRONZE = new Color(0x7c6844);
const COL_TMP = new Color();

/** Normalizes primitives to non-indexed {position, normal, uv} before merging into one GPU-instanced mesh. */
function mergePartGeos(parts: BufferGeometry[]): BufferGeometry {
  const normalized: BufferGeometry[] = [];
  for (const raw of parts) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const cnt = g.getAttribute('position').count;
      g.setAttribute('uv', raw.getAttribute('uv')?.clone() ?? new BufferAttribute(new Float32Array(cnt * 2), 2));
    }
    normalized.push(g);
    raw.dispose();
  }
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) throw new Error('Failed to merge CombatFx geometry');
  return merged;
}

/**
 * Sculpted anatomical medieval warhorse facing +Z:
 * barrel torso & hindquarters, arched muscular neck, sculpted head/muzzle & twin ears,
 * flowing mane & tail, high medieval war-saddle, and 4 jointed stride-posed legs reaching y = 0.
 */
function buildWarhorseGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, tx: number, ty: number, tz: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    g.scale(sx, sy, sz);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(tx, ty, tz);
    parts.push(g);
  };

  // Barrel torso, chest & rounded hindquarters (back sits at y ~ 1.38 m for mounted rider!)
  add(new CylinderGeometry(0.32, 0.34, 1.05, 10), 0, 1.12, 0.0, Math.PI * 0.5, 0, 0, 0.94, 1.0, 1.02);
  add(new SphereGeometry(0.34, 10, 7), 0, 1.15, 0.50, 0, 0, 0, 0.92, 0.98, 1.02); // chest/withers
  add(new SphereGeometry(0.33, 10, 7), 0, 1.14, -0.52, 0, 0, 0, 0.95, 0.98, 1.08); // croup/hindquarters

  // High medieval war-saddle (pommel + cantle + saddle cloth)
  add(new BoxGeometry(0.56, 0.14, 0.54), 0, 1.40, -0.02);
  add(new BoxGeometry(0.46, 0.16, 0.10), 0, 1.49, 0.22); // high front pommel
  add(new BoxGeometry(0.48, 0.18, 0.11), 0, 1.50, -0.26); // high rear cantle

  // Arched crested neck + mane ridge
  add(new CylinderGeometry(0.14, 0.26, 0.84, 8), 0, 1.52, 0.78, 0.56, 0, 0, 0.86, 1.0, 1.0);
  add(new BoxGeometry(0.07, 0.72, 0.14), 0, 1.58, 0.67, 0.56, 0, 0); // mane crest

  // Sculpted horse head, tapered muzzle & twin alert ears
  add(new SphereGeometry(0.16, 8, 6), 0, 1.88, 1.05, 0, 0, 0, 0.86, 0.95, 1.12);
  add(new CylinderGeometry(0.085, 0.135, 0.44, 7), 0, 1.72, 1.24, 2.02, 0, 0, 0.85, 1.0, 1.0);
  add(new ConeGeometry(0.042, 0.16, 4), -0.08, 2.04, 1.01, 0.15, 0, 0.16);
  add(new ConeGeometry(0.042, 0.16, 4), 0.08, 2.04, 1.01, 0.15, 0, -0.16);

  // Flowing tail sweeping back from croup
  add(new CylinderGeometry(0.075, 0.035, 0.82, 6), 0, 0.88, -0.96, 0.36, 0, 0);

  // Four jointed legs with upper shoulder/thigh, lower cannon & hooves touching y = 0 (gentle active stride!)
  const legSpecs = [
    { x: -0.20, zTop: 0.54, tiltU: -0.16, tiltL: 0.06 },  // front-left
    { x: 0.20, zTop: 0.54, tiltU: 0.14, tiltL: -0.08 },   // front-right
    { x: -0.21, zTop: -0.56, tiltU: 0.18, tiltL: -0.12 }, // hind-left
    { x: 0.21, zTop: -0.56, tiltU: -0.14, tiltL: 0.10 },  // hind-right
  ];
  for (const lg of legSpecs) {
    // Upper thigh/shoulder
    add(new CylinderGeometry(0.085, 0.125, 0.52, 7), lg.x, 0.74, lg.zTop + lg.tiltU * 0.14, lg.tiltU, 0, 0);
    // Lower cannon bone
    const zLow = lg.zTop + lg.tiltU * 0.28 + lg.tiltL * 0.12;
    add(new CylinderGeometry(0.055, 0.075, 0.46, 6), lg.x, 0.29, zLow, lg.tiltL, 0, 0);
    // Hoof resting cleanly at ground
    add(new CylinderGeometry(0.068, 0.082, 0.11, 6), lg.x, 0.055, zLow + lg.tiltL * 0.06);
  }

  return mergePartGeos(parts);
}

/** Authentic medieval field artillery: tapered barrel + cascabel + heavy oak trail carriage + twin spoked wheels + axle. */
function buildArtilleryGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, tx: number, ty: number, tz: number, rx = 0, ry = 0, rz = 0) => {
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    g.translate(tx, ty, tz);
    parts.push(g);
  };
  // Tapered bronze/iron cannon barrel + breech cascabel
  add(new CylinderGeometry(0.14, 0.22, 2.25, 10), 0, 0.94, 0.22, Math.PI * 0.5);
  add(new SphereGeometry(0.14, 8, 6), 0, 0.94, -0.96);
  // Heavy oak carriage cheeks + trail + axle
  add(new BoxGeometry(0.16, 0.34, 2.15), -0.24, 0.64, -0.38, -0.18);
  add(new BoxGeometry(0.16, 0.34, 2.15), 0.24, 0.64, -0.38, -0.18);
  add(new BoxGeometry(0.56, 0.18, 0.26), 0, 0.44, -1.32);
  add(new CylinderGeometry(0.08, 0.08, 1.38, 8), 0, 0.58, 0.24, 0, 0, Math.PI * 0.5);
  // Twin tall wooden artillery wheels
  add(new CylinderGeometry(0.58, 0.58, 0.12, 14), -0.62, 0.58, 0.24, 0, 0, Math.PI * 0.5);
  add(new CylinderGeometry(0.58, 0.58, 0.12, 14), 0.62, 0.58, 0.24, 0, 0, Math.PI * 0.5);
  return mergePartGeos(parts);
}

/**
 * Realistic tessellated medieval & Early Modern heraldic standard (oak pole, brass spear finial,
 * mounting rings, and 14x8 subdivided cloth grid with heraldic border/stripes and per-vertex `aCloth`
 * weights `[flutter01, tintMix]` so the GPU TSL wind shader ripples the fabric while keeping the pole rigid).
 */
export function buildBannerGeometry(shape: 'gonfalon' | 'swallowtail' | 'guidon'): BufferGeometry {
  const parts: BufferGeometry[] = [];

  const addRigidPart = (raw: BufferGeometry, hex: number): void => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    raw.dispose();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const count = g.getAttribute('position').count;
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    const c = new Color(hex);
    const colArr = new Float32Array(count * 3);
    const clothArr = new Float32Array(count * 2); // [0, 0] -> rigid, untinted by faction color
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = c.r;
      colArr[i * 3 + 1] = c.g;
      colArr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new Float32BufferAttribute(colArr, 3));
    g.setAttribute('aCloth', new Float32BufferAttribute(clothArr, 2));
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color' && k !== 'aCloth') {
        g.deleteAttribute(k);
      }
    }
    parts.push(g);
  };

  // Tapered oak spear pole (3.55 m) + brass spearhead finial + decorative collar rings
  const pole = new CylinderGeometry(0.028, 0.04, 3.55, 7);
  pole.translate(0, 1.775, 0);
  addRigidPart(pole, 0x5d3f25);

  const collar = new CylinderGeometry(0.056, 0.056, 0.08, 8);
  collar.translate(0, 3.52, 0);
  addRigidPart(collar, 0xcfa94a);

  const finial = new ConeGeometry(0.068, 0.34, 6);
  finial.translate(0, 3.72, 0);
  addRigidPart(finial, 0xd8b85c);

  // Small brass binding rings attaching cloth edge to the pole
  for (const ry of [3.34, 2.98, 2.62]) {
    const ring = new CylinderGeometry(0.044, 0.044, 0.045, 7);
    ring.translate(0, ry, 0);
    addRigidPart(ring, 0xc49c3e);
  }
  if (shape === 'gonfalon') {
    // Short top crossbar finial for medieval gonfalon
    const bar = new CylinderGeometry(0.02, 0.02, 0.38, 6);
    bar.rotateZ(Math.PI * 0.5);
    bar.translate(0.19, 3.38, 0);
    addRigidPart(bar, 0xc7a042);
  }

  // Subdivided 14x8 fluttering cloth mesh extending along +X from the pole
  const nx = 14;
  const ny = 8;
  const clothLen = shape === 'guidon' ? 1.58 : shape === 'swallowtail' ? 1.46 : 1.32;
  const yCenter = shape === 'gonfalon' ? 2.86 : 2.94;
  const baseHeight = shape === 'gonfalon' ? 0.94 : shape === 'swallowtail' ? 0.82 : 0.78;
  const xStart = 0.04;

  const isCellSolid = (uc: number, vc: number): boolean => {
    if (shape === 'gonfalon') {
      // Three distinct streaming medieval tongues on the trailing third (u > 0.68)
      if (uc > 0.68) {
        const inGap1 = vc > 0.28 && vc < 0.37;
        const inGap2 = vc > 0.63 && vc < 0.72;
        if (inGap1 || inGap2) return false;
      }
      return true;
    }
    if (shape === 'swallowtail') {
      // Deep crisp V-notch cut from the trailing edge (u > 0.54)
      if (uc > 0.54) {
        const notchHalf = ((uc - 0.54) / 0.46) * 0.39;
        if (Math.abs(vc - 0.5) < notchHalf) return false;
      }
      return true;
    }
    // Cavalry guidon: small forked split at the very tip (u > 0.76)
    if (uc > 0.76) {
      const forkHalf = ((uc - 0.76) / 0.24) * 0.26;
      if (Math.abs(vc - 0.5) < forkHalf) return false;
    }
    return true;
  };

  const sampleClothVertex = (
    u: number,
    v: number,
  ): { x: number; y: number; z: number; r: number; g: number; b: number; tintMix: number } => {
    const x = xStart + u * clothLen;
    let halfH = baseHeight * 0.5;
    if (shape === 'guidon') {
      // Taper gracefully from hoist (u=0) to narrow forked tip (u=1)
      halfH = baseHeight * 0.5 * (1.0 - 0.74 * Math.pow(u, 0.92));
    } else if (shape === 'gonfalon' && u > 0.72) {
      // Slight taper at tongue tips
      halfH *= 1.0 - 0.06 * ((u - 0.72) / 0.28);
    }
    // Gentle catenary gravity droop + subtle static ripple so paused flags still look like soft cloth
    const droop = -0.11 * u * u;
    const y = yCenter + (v - 0.5) * 2.0 * halfH + droop;
    const z = Math.sin(u * Math.PI * 1.35) * 0.025 * u;

    // Heraldic motif & gold hem trim encoded in vertex color + tintMix
    const borderEdge = v < 0.11 || v > 0.89 || u < 0.055 || (u > 0.93 && shape !== 'guidon');
    let r = 0.95;
    let g = 0.94;
    let b = 0.91;
    let tintMix = 1.0;

    // Subtle fabric crease AO near the hoist
    const hoistAo = 0.82 + 0.18 * Math.min(1, u * 4.0);
    r *= hoistAo;
    g *= hoistAo;
    b *= hoistAo;

    if (borderEdge) {
      // Woven gold brocade border trim
      r = 0.82;
      g = 0.64;
      b = 0.22;
      tintMix = 0.18;
    } else if (shape === 'gonfalon') {
      // Pale silver-gold Nordic/heraldic cross on Cobalt gonfalon
      const onCross = (Math.abs(u - 0.34) < 0.065 && v > 0.16 && v < 0.84) || (Math.abs(v - 0.5) < 0.085 && u > 0.10 && u < 0.62);
      if (onCross) {
        r = 0.92;
        g = 0.84;
        b = 0.58;
        tintMix = 0.12;
      }
    } else if (shape === 'swallowtail') {
      // Bold central heraldic chevron/band across Crimson swallowtail
      if (Math.abs(v - 0.5) < 0.11 && u > 0.08 && u < 0.56) {
        r = 0.88;
        g = 0.74;
        b = 0.34;
        tintMix = 0.22;
      }
    } else {
      // Diagonal cavalry stripe on Ochre guidon
      if (Math.abs(v - (0.35 + u * 0.3)) < 0.12 && u > 0.1 && u < 0.74) {
        r = 0.24;
        g = 0.21;
        b = 0.18;
        tintMix = 0.35;
      }
    }

    return { x, y, z, r, g, b, tintMix };
  };

  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const col: number[] = [];
  const clothAttr: number[] = [];

  const pushTri = (u0: number, v0: number, u1: number, v1: number, u2: number, v2: number): void => {
    const p0 = sampleClothVertex(u0, v0);
    const p1 = sampleClothVertex(u1, v1);
    const p2 = sampleClothVertex(u2, v2);
    const ax = p1.x - p0.x;
    const ay = p1.y - p0.y;
    const az = p1.z - p0.z;
    const bx = p2.x - p0.x;
    const by = p2.y - p0.y;
    const bz = p2.z - p0.z;
    let nxV = ay * bz - az * by;
    let nyV = az * bx - ax * bz;
    let nzV = ax * by - ay * bx;
    const nLen = Math.hypot(nxV, nyV, nzV) || 1;
    nxV /= nLen;
    nyV /= nLen;
    nzV /= nLen;

    for (const [pt, uu, vv] of [
      [p0, u0, v0],
      [p1, u1, v1],
      [p2, u2, v2],
    ] as const) {
      pos.push(pt.x, pt.y, pt.z);
      nor.push(nxV, nyV, nzV);
      uvs.push(uu, vv);
      col.push(pt.r, pt.g, pt.b);
      clothAttr.push(uu, pt.tintMix);
    }
  };

  for (let ix = 0; ix < nx; ix++) {
    const u0 = ix / nx;
    const u1 = (ix + 1) / nx;
    const uc = (u0 + u1) * 0.5;
    for (let iy = 0; iy < ny; iy++) {
      const v0 = iy / ny;
      const v1 = (iy + 1) / ny;
      const vc = (v0 + v1) * 0.5;
      if (!isCellSolid(uc, vc)) continue;
      pushTri(u0, v0, u1, v0, u1, v1);
      pushTri(u0, v0, u1, v1, u0, v1);
    }
  }

  const clothGeo = new BufferGeometry();
  clothGeo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  clothGeo.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  clothGeo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  clothGeo.setAttribute('color', new Float32BufferAttribute(col, 3));
  clothGeo.setAttribute('aCloth', new Float32BufferAttribute(clothAttr, 2));
  parts.push(clothGeo);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge realistic banner geometry');
  merged.computeBoundingSphere();
  return merged;
}

function makeInstanced(
  scene: Scene,
  name: string,
  geo: BufferGeometry,
  mat: MeshStandardNodeMaterial | MeshLambertNodeMaterial | MeshBasicNodeMaterial,
  maxCount: number,
  castShadow = false,
): InstancedMesh {
  const im = new InstancedMesh(geo, mat, maxCount);
  im.name = name;
  im.castShadow = castShadow;
  im.receiveShadow = !castShadow && !(mat instanceof MeshBasicNodeMaterial);
  im.frustumCulled = false;
  im.instanceMatrix.setUsage(DynamicDrawUsage);
  markStaticInstances(im);
  im.setMatrixAt(0, ZERO_MAT);
  im.setColorAt(0, COL_GOLD);
  im.count = 1;
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) im.instanceColor.needsUpdate = true;
  scene.add(im);
  return im;
}

function finalizeBatch(im: InstancedMesh, count: number): void {
  const uploadCount = Math.max(1, count);
  if (count === 0) {
    im.setMatrixAt(0, ZERO_MAT);
    im.count = 1;
  } else {
    im.count = count;
  }
  im.visible = count > 0;
  im.instanceMatrix.clearUpdateRanges();
  im.instanceMatrix.addUpdateRange(0, uploadCount * 16);
  im.instanceMatrix.needsUpdate = true;
  if (im.instanceColor) {
    im.instanceColor.clearUpdateRanges();
    im.instanceColor.addUpdateRange(0, uploadCount * 3);
    im.instanceColor.needsUpdate = true;
  }
}

/** A horse raises dust above this pace (m/s: the gallop), so many puffs a second, no farther than this from the eye (m). */
const DUST_FROM_MS = 4.5;
const DUST_PER_S = 1.1;
const DUST_REACH_M = 170;
/** Clods of thrown earth at once, and how long one lasts (s). */
const CLOD_CAP = 90;
// Room for the volleys of two armies of 300 (COMBAT.skirmishArmyCaps)
const ARROW_CAP = 480;
const PUFF_CAP = 380;
const FLASH_CAP = 96;
const CLOD_S = 1.5;
const CLOD_AXIS = new Vector3(0.6, 0.3, 0.74).normalize();
const COL_EARTH = new Color(0x4a3826);

/**
 * `lite` (minimal / veryLow presets): no dust behind the horses (see-through layers cost them most), and banners use a Lambert cloth material. The
 * PBR + environment-probe build is a ~26k-char fragment shader per banner pool
 * that iPad Safari (WebGL2 on Metal) failed to link during warm-up.
 */
export function buildCombatFx(
  scene: Scene,
  lite = false,
  isWet: (x: number, z: number) => boolean = () => false,
): CombatFxHandles {
  const geos: BufferGeometry[] = [];
  const mats: (MeshStandardNodeMaterial | MeshLambertNodeMaterial | MeshBasicNodeMaterial)[] = [];

  // Shared solid PBR material supporting per-instance colour (1 compiled shader family for horses, cannons, crates, arrows, banners!)
  const solidMat = new MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.16 });
  solidMat.name = 'MarchlandCombatFxSolid';
  mats.push(solidMat);

  // Soft feathered billboarding TSL smoke/dust wisp material (matches chimney smoke realism — zero hard opaque spheres!)
  // Volumetric lit blackpowder smoke (ported from FPS/marchland shotSmokeView.ts):
  // thin at the rim, thick in the core via view-space normal dot Z -> soft billowing 3D cloud lit by sun & sky!
  const puffFadeAttr = new InstancedBufferAttribute(new Float32Array(260), 1);
  puffFadeAttr.setUsage(DynamicDrawUsage);
  const puffGeo = new IcosahedronGeometry(1, 1);
  puffGeo.setAttribute('aFade', puffFadeAttr);
  geos.push(puffGeo);

  const smokeMat = new MeshStandardNodeMaterial({
    color: 0xffffff,
    roughness: 1.0,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  smokeMat.name = 'MarchlandCombatFxSmoke';
  {
    const facing = pow(abs(dot(normalView, vec3(0, 0, 1))), float(1.6));
    smokeMat.opacityNode = attribute('aFade', 'float').mul(facing).mul(float(0.54)).mul(nearFade());
  }
  mats.push(smokeMat);

  // Crisp bright muzzle flash material (120 ms blink on cannon/mortar shots & blasts)
  const flashMat = new MeshBasicNodeMaterial({ color: 0xffd27a, fog: true });
  flashMat.name = 'MarchlandCombatFxFlash';
  mats.push(flashMat);

  // Sleek double-sided tactical ground overlay material (thin selection rings, formation slots, build ghost)
  const ringMat = new MeshStandardNodeMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.05,
    emissive: 0x201c12,
    emissiveIntensity: 0.32,
    transparent: true,
    opacity: 0.48,
    side: DoubleSide,
    depthWrite: false,
  });
  ringMat.name = 'MarchlandCombatFxRing';
  mats.push(ringMat);

  // 1. Sculpted medieval warhorses (cap 84)
  const horseGeo = buildWarhorseGeometry();
  geos.push(horseGeo);
  const horseMesh = makeInstanced(scene, 'Fx_Warhorses', horseGeo, solidMat, 84, true);

  // 2. Sculpted medieval field artillery (cap 24)
  const cannonGeo = buildArtilleryGeometry();
  geos.push(cannonGeo);
  const cannonMesh = makeInstanced(scene, 'Fx_Artillery', cannonGeo, solidMat, 24, true);

  // 3. Carried goods bundles on Carriers (cap 140)
  const crateGeo = new BoxGeometry(0.44, 0.36, 0.44);
  geos.push(crateGeo);
  const crateMesh = makeInstanced(scene, 'Fx_CarriedGoods', crateGeo, solidMat, 140, false);

  // 4. Ballistic Arrows & Crossbow Bolts (cap 240)
  const arrowGeo = new CylinderGeometry(0.025, 0.032, 1.15, 5);
  arrowGeo.rotateX(Math.PI * 0.5);
  geos.push(arrowGeo);
  const arrowMesh = makeInstanced(scene, 'Fx_Arrows', arrowGeo, solidMat, ARROW_CAP, false);

  // 5. Ballistic Cannonballs & Mortar Shells (cap 48)
  const shellGeo = new SphereGeometry(0.20, 8, 6);
  geos.push(shellGeo);
  const shellMesh = makeInstanced(scene, 'Fx_Shells', shellGeo, solidMat, 48, false);

  // 6. Volumetric Fresnel blackpowder smoke & dust clouds (cap 260) + crisp muzzle flashes (cap 36) + damage sparks/embers (cap 140)
  const puffMesh = makeInstanced(scene, 'Fx_BattleSmoke', puffGeo, smokeMat, PUFF_CAP, false);
  puffMesh.renderOrder = 6;
  const flashGeo = new IcosahedronGeometry(1, 0);
  geos.push(flashGeo);
  const flashMesh = makeInstanced(scene, 'Fx_MuzzleFlash', flashGeo, flashMat, FLASH_CAP, false);
  flashMesh.renderOrder = 7;
  const sparkGeo = new BoxGeometry(0.11, 0.24, 0.11);
  geos.push(sparkGeo);
  const sparkMat = new MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  sparkMat.name = 'MarchlandCombatFxSparks';
  mats.push(sparkMat);
  const sparkMesh = makeInstanced(scene, 'Fx_DamageSparks', sparkGeo, sparkMat, 140, false);
  sparkMesh.renderOrder = 7;
  const colCharSmoke = new Color(0x282624);
  const colEmberOrange = new Color(0xff7a1a);
  const colEmberGold = new Color(0xffda44);
  const colRally = new Color(0xf5c84c);

  // 7. Realistic Wind-Rippling Heraldic Standards per faction (Side 0 gonfalon, Side 1 swallowtail, Side 2 guidon; cap 64 each)
  const uBannerTime = uniform(0);
  const bannerMat = lite
    ? new MeshLambertNodeMaterial({ color: 0xffffff, side: DoubleSide })
    : new MeshStandardNodeMaterial({
        color: 0xffffff,
        roughness: 0.78,
        metalness: 0.08,
        side: DoubleSide,
      });
  bannerMat.name = 'MarchlandCombatFxClothBanner';
  {
    const clothInfo = attribute('aCloth', 'vec2');
    const w = clothInfo.x;
    const tintMix = clothInfo.y;
    const windInfo = attribute('aWind', 'vec2');
    const phase = windInfo.x;
    const boost = windInfo.y;
    const gust = float(0.76).add(sin(uBannerTime.mul(1.4).add(phase.mul(0.7))).mul(0.28)).mul(boost);
    const arg1 = w.mul(7.6).sub(uBannerTime.mul(7.2)).add(phase);
    const arg2 = w.mul(16.2).sub(uBannerTime.mul(12.4)).add(uv().y.mul(3.4)).add(phase.mul(1.9));
    const waveZ = sin(arg1).mul(0.185).add(sin(arg2).mul(0.055)).mul(pow(max(w, float(0.0001)), float(1.18))).mul(gust);
    const pullX = abs(waveZ).mul(-0.26);
    const droopMod = max(float(0.25), float(1.15).sub(gust.mul(0.42)));
    const waveY = cos(arg1.mul(0.85)).mul(0.048).mul(w).mul(gust).sub(w.mul(w).mul(0.12).mul(droopMod));
    bannerMat.positionNode = positionLocal.add(vec3(pullX, waveY, waveZ));

    const baseCol = attribute('color', 'vec3');
    const tintCol = attribute('aTint', 'vec3');
    const foldWave = float(0.87).add(cos(arg1).mul(0.15)).add(cos(arg2).mul(0.05));
    const foldShade = mix(float(1.0), foldWave, smoothstep(float(0.04), float(0.22), w));
    const finalCol = mix(baseCol, baseCol.mul(tintCol), tintMix).mul(foldShade);
    bannerMat.colorNode = clamp(finalCol, vec3(0.015), vec3(0.96));
  }
  mats.push(bannerMat);

  const makeBannerPool = (
    name: string,
    shape: 'gonfalon' | 'swallowtail' | 'guidon',
  ): { mesh: InstancedMesh; tintAttr: InstancedBufferAttribute; windAttr: InstancedBufferAttribute } => {
    const geo = buildBannerGeometry(shape);
    const tintArr = new Float32Array(64 * 3);
    tintArr[0] = 1;
    tintArr[1] = 1;
    tintArr[2] = 1;
    const tintAttr = new InstancedBufferAttribute(tintArr, 3);
    tintAttr.setUsage(DynamicDrawUsage);
    const windArr = new Float32Array(64 * 2);
    windArr[0] = 0;
    windArr[1] = 1;
    const windAttr = new InstancedBufferAttribute(windArr, 2);
    windAttr.setUsage(DynamicDrawUsage);
    geo.setAttribute('aTint', tintAttr);
    geo.setAttribute('aWind', windAttr);
    geos.push(geo);
    const mesh = makeInstanced(scene, name, geo, bannerMat, 64, !lite);
    return { mesh, tintAttr, windAttr };
  };

  const bannerPools = [
    makeBannerPool('Fx_RegimentBanners_Cobalt', 'gonfalon'),
    makeBannerPool('Fx_RegimentBanners_Crimson', 'swallowtail'),
    makeBannerPool('Fx_RegimentBanners_Ochre', 'guidon'),
  ] as const;
  const bannerMeshes: readonly [InstancedMesh, InstancedMesh, InstancedMesh] = [
    bannerPools[0].mesh,
    bannerPools[1].mesh,
    bannerPools[2].mesh,
  ];

  // 8. Sleek Tactical Ground Rings (cap 256)
  const ringGeo = new RingGeometry(0.91, 1.0, 36);
  ringGeo.rotateX(-Math.PI * 0.5);
  geos.push(ringGeo);
  const ringMesh = makeInstanced(scene, 'Fx_TacticalRings', ringGeo, ringMat, 256, false);

  // 9. Tactical Ground Lines & Survey Stakes (artillery ±15° firing cone, min/max range arcs & 3D planned road dashes; cap 256)
  const lineGeo = new BoxGeometry(1, 0.04, 1);
  geos.push(lineGeo);
  const lineMat = new MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  lineMat.name = 'MarchlandCombatFxLines';
  mats.push(lineMat);
  const tacticalLineMesh = makeInstanced(scene, 'Fx_TacticalLines', lineGeo, lineMat, 1024, false);
  tacticalLineMesh.renderOrder = 5;
  const colPlannedRoad = new Color(0xdcd7c8);
  const colBowRange = new Color(0x88e474);
  const colFirearmRange = new Color(0x66c8ff);

  // Active particle pools (bounded, zero GC thrash)
  const puffs: PuffParticle[] = [];
  interface FlashParticle {
    x: number;
    y: number;
    z: number;
    size: number;
    ageS: number;
    maxAgeS: number;
  }
  const flashes: FlashParticle[] = [];

  interface SparkParticle {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    ageS: number;
    maxAgeS: number;
    hot: boolean;
  }
  const sparks: SparkParticle[] = [];
  let dmgSmokeAccumS = 0;

  /** Earth thrown up where a ball or a bomb comes down (after Marchland's groundEffects.ts). */
  interface ClodParticle {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    size: number;
    spin: number;
    ageS: number;
  }
  const clods: ClodParticle[] = [];
  /** Small steady noise for the looks alone; the simulation has its own. */
  let noiseState = 1;
  const noise = (): number => {
    noiseState = (Math.imul(noiseState, 1103515245) + 12345) & 0x7fffffff;
    return noiseState / 0x80000000;
  };

  const throwEarth = (x: number, y: number, z: number, count: number): void => {
    if (isWet(x, z)) return;
    for (let i = 0; i < count; i++) {
      if (clods.length >= CLOD_CAP) clods.shift();
      const a = noise() * Math.PI * 2;
      const out = 0.8 + noise() * 2.6;
      clods.push({
        x,
        y: y + 0.1,
        z,
        vx: Math.cos(a) * out,
        vy: 3.2 + noise() * 3.8,
        vz: Math.sin(a) * out,
        size: 0.35 + noise() * 0.6,
        spin: (noise() - 0.5) * 16,
        ageS: 0,
      });
    }
  };

  const spawnSpark = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAgeS: number,
    hot = true,
  ): void => {
    if (sparks.length >= 140) sparks.shift();
    sparks.push({ x, y, z, vx, vy, vz, ageS: 0, maxAgeS, hot });
  };

  const spawnFlash = (x: number, y: number, z: number, size: number, maxAgeS = 0.14): void => {
    if (flashes.length >= FLASH_CAP) flashes.shift();
    flashes.push({ x, y, z, size, ageS: 0, maxAgeS });
  };

  const spawnPuff = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    maxAgeS: number,
    startScale: number,
    endScale: number,
    color: Color,
  ): void => {
    if (puffs.length >= PUFF_CAP) puffs.shift();
    puffs.push({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      ageS: 0,
      maxAgeS,
      startScale,
      endScale,
      spin: (x * 1.7 + z * 2.3) % 6.283,
      color: color.clone(),
    });
  };

  const spawnFxEvents = (events: readonly FxEvent[]): void => {
    for (const ev of events) {
      if (ev.kind === 'cannonMuzzle') {
        spawnFlash(ev.x, ev.y + 1.05, ev.z, 1.15, 0.13);
        for (let i = 0; i < 9; i++) {
          const ang = (i / 9) * Math.PI * 2 + ev.x;
          const r = 0.25 + (i % 3) * 0.36;
          spawnPuff(
            ev.x + Math.cos(ang) * r,
            ev.y + 0.95 + (i % 2) * 0.28,
            ev.z + Math.sin(ang) * r,
            Math.cos(ang) * 0.78 + 0.45,
            0.38 + (i % 4) * 0.18,
            Math.sin(ang) * 0.78 + 0.22,
            4.8 + (i % 3) * 0.7,
            0.55,
            2.35,
            COL_SMOKE,
          );
        }
      } else if (ev.kind === 'mortarImpact' || ev.kind === 'wallCollapse') {
        const count = ev.kind === 'wallCollapse' ? 10 : 7;
        if (ev.kind === 'mortarImpact') throwEarth(ev.x, ev.y, ev.z, 14);
        spawnFlash(ev.x, ev.y + 0.65, ev.z, ev.kind === 'wallCollapse' ? 1.45 : 1.25, 0.16);
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2 + ev.z * 0.3;
          spawnPuff(
            ev.x + Math.cos(ang) * 0.85,
            ev.y + 0.5 + (i % 2) * 0.25,
            ev.z + Math.sin(ang) * 0.85,
            Math.cos(ang) * 1.25 + 0.3,
            1.15 + (i % 3) * 0.42,
            Math.sin(ang) * 1.25,
            3.2 + (i % 3) * 0.55,
            0.7,
            2.65,
            i % 2 === 0 ? COL_DUST : COL_SMOKE,
          );
          if (i < 6) {
            spawnSpark(
              ev.x + Math.cos(ang) * 0.5,
              ev.y + 0.8,
              ev.z + Math.sin(ang) * 0.5,
              Math.cos(ang) * (2.2 + (i % 3) * 0.8),
              3.4 + (i % 3) * 1.1,
              Math.sin(ang) * (2.2 + (i % 3) * 0.8),
              0.75 + (i % 3) * 0.22,
              i % 2 === 0,
            );
          }
        }
      } else if (ev.kind === 'musketShot') {
        // Crisp muzzle flash + lingering low-drifting white blackpowder volley smoke curtain!
        spawnFlash(ev.x, ev.y + 1.15, ev.z, 0.4, 0.08);
        const drift = ((ev.x * 13 + ev.z * 7) % 10) * 0.06;
        spawnPuff(
          ev.x,
          ev.y + 1.28,
          ev.z,
          0.42 + drift * 0.3,
          0.24,
          0.18 - drift * 0.15,
          4.8 + drift,
          0.34,
          1.72,
          COL_SMOKE,
        );
      } else if (ev.kind === 'arrowHit' && ev.intensity >= 0.65) {
        // Crisp dirt/spark puff where musket balls strike armour or earth
        spawnPuff(ev.x, ev.y + 0.45, ev.z, 0.22, 0.65, -0.14, 1.15, 0.22, 0.78, COL_DUST);
      } else if (ev.kind === 'buildHammer' || ev.kind === 'woodChop') {
        spawnPuff(ev.x, ev.y + 0.8, ev.z, 0.25, 0.75, 0.12, 1.35, 0.4, 1.15, COL_DUST);
      }
    }
  };

  let animClockS = 0;

  const update = (
    dtS: number,
    state: SimWorldState,
    cameraPos: Vector3,
    heightAt: (x: number, z: number) => number,
    selectedRegimentIds: ReadonlySet<number>,
    selectedBuildingId: number | null,
    formationGhost: FormationGhostPreview | null,
    placementGhost: PlacementGhostPreview | null,
    paused: boolean,
    skipProceduralUnits = false,
    roofs?: Roofs,
  ): void => {
    if (!paused && dtS > 0) {
      animClockS += dtS;
    }
    uBannerTime.value = animClockS;

    // Global battlefield wind vector (shifts organically over time so all banners flutter in unison!)
    const windAngle = 0.42 + Math.sin(animClockS * 0.28) * 0.16;
    const windSpeed = 4.2 + Math.sin(animClockS * 0.55) * 1.1;
    const windX = Math.cos(windAngle) * windSpeed;
    const windZ = Math.sin(windAngle) * windSpeed;

    let horseCount = 0;
    let cannonCount = 0;
    const bannerCounts: [number, number, number] = [0, 0, 0];
    let ringCount = 0;

    for (const reg of state.regiments) {
      if (reg.garrisonedInBuildingId !== null) continue;
      const alive = countAliveSoldiers(reg);
      if (alive <= 0) continue;
      const def = UNIT_DEFS[reg.unitType];

      // Dust behind horses at the gallop
      if (!lite && !paused && dtS > 0 && def.unitClass === 'cavalry' && !reg.dismounted) {
        for (const s of reg.soldiers) {
          if (!s.alive || noise() >= DUST_PER_S * dtS) continue;
          const pace = Math.max(s.speedMs ?? 0, reg.currentSpeedMs * 0.85);
          if (pace < DUST_FROM_MS) continue;
          const y = heightAt(s.x, s.z);
          const away = Math.hypot(s.x - cameraPos.x, y - cameraPos.y, s.z - cameraPos.z);
          if (away > DUST_REACH_M || isWet(s.x, s.z)) continue;
          const hx = Math.sin(s.yawRad);
          const hz = Math.cos(s.yawRad);
          spawnPuff(
            s.x - hx * 0.9,
            y + 0.25,
            s.z - hz * 0.9,
            hx * pace * 0.25 + 0.3,
            0.4 + noise() * 0.35,
            hz * pace * 0.25 + 0.12,
            2.6,
            0.4 + noise() * 0.2,
            1.5,
            COL_DUST,
          );
        }
      }

      // Sculpted Cavalry Warhorses (skipped when 40-bone marchland warhorses are active or Dragoons are dismounted)
      if (!skipProceduralUnits && def.unitClass === 'cavalry' && !reg.dismounted) {
        const isHeavyHorse = reg.unitType === 'heavyCav' || reg.unitType === 'cuirassiers';
        for (const s of reg.soldiers) {
          if (!s.alive || horseCount >= 84) continue;
          const y = heightAt(s.x, s.z);
          const bob = s.clip === 'walk' ? Math.abs(Math.sin(s.travelM * 2.3)) * 0.12 : 0;
          const pitch = s.clip === 'walk' ? Math.sin(s.travelM * 2.3) * 0.055 : 0;
          TEMP_POS.set(s.x, y + bob, s.z);
          TEMP_EULER.set(pitch, s.yawRad, 0, 'YXZ');
          TEMP_QUAT.setFromEuler(TEMP_EULER);
          const sc = isHeavyHorse ? 1.07 : 0.97;
          TEMP_SCALE.set(sc, sc, sc);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          horseMesh.setMatrixAt(horseCount, TEMP_MAT);
          horseMesh.setColorAt(
            horseCount,
            isHeavyHorse ? COL_HORSE_DAPPLE : s.tintVar > 1.0 ? COL_HORSE_BAY : COL_HORSE_CHESTNUT,
          );
          horseCount++;
        }
      }

      // Field Artillery Guns (skipped when marchland artillery models are active; trail-first when limbered with horses!)
      if (!skipProceduralUnits && def.unitClass === 'siege') {
        const limberFlip = reg.limbered && (def.teamHorses ?? 0) > 0 ? Math.PI : 0;
        for (const s of reg.soldiers) {
          if (!s.alive || cannonCount >= 24) continue;
          const y = heightAt(s.x, s.z);
          const isMortar = reg.unitType === 'mortar';
          const isModernGun = reg.unitType === 'fieldGuns' || reg.unitType === 'horseGuns';
          TEMP_POS.set(s.x, y, s.z);
          TEMP_EULER.set(isMortar ? -0.52 : -0.05, s.yawRad + limberFlip, 0, 'YXZ');
          TEMP_QUAT.setFromEuler(TEMP_EULER);
          TEMP_SCALE.set(
            isMortar ? 1.15 : isModernGun ? 0.92 : 1.0,
            isModernGun ? 1.12 : 1.0,
            isMortar ? 0.72 : isModernGun ? 1.24 : 1.0,
          );
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          cannonMesh.setMatrixAt(cannonCount, TEMP_MAT);
          cannonMesh.setColorAt(cannonCount, isMortar || isModernGun ? COL_IRON : COL_BRONZE);
          cannonCount++;
        }
      }

      // Regiment heraldic standard: aligns with global wind + unit travel slipstream, ripples physically in TSL!
      const bSide = reg.side;
      const bIdx = bannerCounts[bSide];
      if (bIdx < 64) {
        const pool = bannerPools[bSide];
        const by = heightAt(reg.x, reg.z);
        // Apparent wind = ambient wind minus regiment travel velocity (charging cavalry streams its banner backward!)
        const appX = windX - Math.sin(reg.yawRad) * reg.currentSpeedMs * 0.72;
        const appZ = windZ - Math.cos(reg.yawRad) * reg.currentSpeedMs * 0.72;
        const appSpeed = Math.hypot(appX, appZ);
        const flagYaw = Math.atan2(-appZ, appX) + Math.sin(animClockS * 2.1 + reg.id * 1.9) * 0.08;
        const poleTilt = Math.min(0.18, reg.currentSpeedMs * 0.022);
        TEMP_POS.set(reg.x, by, reg.z);
        TEMP_EULER.set(0, flagYaw, poleTilt, 'YXZ');
        TEMP_QUAT.setFromEuler(TEMP_EULER);
        const capMul = reg.isArmyCaptain && !reg.routing ? 1.5 : 1.0;
        const moraleScale = (reg.routing ? 0.76 : 0.90 + (reg.morale / Math.max(1, reg.maxMorale)) * 0.18) * capMul;
        TEMP_SCALE.set(moraleScale, moraleScale, moraleScale);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        pool.mesh.setMatrixAt(bIdx, TEMP_MAT);

        const col = reg.routing ? COL_ROUT : bSide === 0 ? COL_COBALT : bSide === 1 ? COL_CRIMSON : COL_OCHRE;
        if (!reg.routing && (reg.isArmyCaptain || reg.veteranTier > 0)) {
          const goldBlend = reg.isArmyCaptain ? 0.45 : reg.veteranTier === 2 ? 0.28 : 0.15;
          COL_TMP.copy(col).lerp(COL_GOLD, goldBlend);
        } else {
          COL_TMP.copy(col);
        }
        pool.tintAttr.setXYZ(bIdx, COL_TMP.r, COL_TMP.g, COL_TMP.b);
        const gustBoost = Math.max(0.7, Math.min(1.85, (appSpeed / 4.2) * (reg.routing ? 0.75 : 1.0)));
        pool.windAttr.setXY(bIdx, (reg.id * 2.37) % 6.283, gustBoost);
        bannerCounts[bSide] = bIdx + 1;
      }

      // Sleek tactical selection ring under selected regiments
      if (selectedRegimentIds.has(reg.id) && ringCount < 256) {
        const ry = heightAt(reg.x, reg.z) + 0.12;
        const rad = def.unitClass === 'cavalry' ? 4.8 : def.unitClass === 'siege' ? 3.8 : 4.0;
        TEMP_POS.set(reg.x, ry, reg.z);
        TEMP_QUAT.identity();
        TEMP_SCALE.set(rad, 1, rad);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        ringMesh.setMatrixAt(ringCount, TEMP_MAT);
        ringMesh.setColorAt(ringCount, reg.side === 0 ? COL_GOLD : reg.side === 1 ? COL_CRIMSON : COL_OCHRE);
        ringCount++;
      }
    }

    // Heraldic faction standard flying atop each standing Keep, Fortress Donzon, and finished Watchtower!
    for (const b of state.buildings) {
      if (b.hp <= 0 || b.buildProgress < 1) continue;
      if (b.type !== 'keep' && b.type !== 'watchtower') continue;
      const bSide = b.side;
      const bIdx = bannerCounts[bSide];
      if (bIdx >= 64) continue;
      const pool = bannerPools[bSide];
      const kl = Math.max(1, Math.min(5, b.level)) as 1 | 2 | 3 | 4 | 5;
      let wx = b.x;
      let wz = b.z;
      let wy = roofs ? roofs.floorOf(b) : heightAt(b.x, b.z);
      let scale = 0.92;
      if (b.type === 'keep' && !b.isFortressDonzon) {
        const km = KEEP_LEVEL_METRICS[kl];
        const c = Math.cos(b.yawRad);
        const s = Math.sin(b.yawRad);
        wx = b.x + km.bannerX * c + km.bannerZ * s;
        wz = b.z - km.bannerX * s + km.bannerZ * c;
        wy += km.bannerY;
        scale = 0.92 + kl * 0.1;
      } else if (b.type === 'keep' && b.isFortressDonzon) {
        wy += 12.2;
        scale = 1.25;
      } else {
        // Watchtower rooftop faction banner (grows taller with tower level L1..L5)
        if (roofs) {
          const top = roofs.flagAt(b, TEMP_POS);
          wx = top.x;
          wy = top.y - 0.15;
          wz = top.z;
        } else wy += 8.6 + (kl - 1) * 0.85;
        scale = 0.78 + (kl - 1) * 0.05;
      }
      const flagYaw = Math.atan2(-windZ, windX) + Math.sin(animClockS * 1.9 + b.id * 2.1) * 0.09;
      TEMP_POS.set(wx, wy, wz);
      TEMP_QUAT.setFromAxisAngle(UP, flagYaw);
      TEMP_SCALE.set(scale, scale, scale);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      pool.mesh.setMatrixAt(bIdx, TEMP_MAT);
      const col = bSide === 0 ? COL_COBALT : bSide === 1 ? COL_CRIMSON : COL_OCHRE;
      COL_TMP.copy(col).lerp(COL_GOLD, kl >= 4 ? 0.18 : 0.08);
      pool.tintAttr.setXYZ(bIdx, COL_TMP.r, COL_TMP.g, COL_TMP.b);
      // Rooftop flags catch brisker wind!
      pool.windAttr.setXY(bIdx, (b.id * 3.13) % 6.283, 1.32);
      bannerCounts[bSide] = bIdx + 1;
    }

    // Selected building ring (sized to full reserved Level 5 footprint so it never clips L5 walls/machines!)
    if (selectedBuildingId !== null && ringCount < 256) {
      const sb = state.buildings.find((b) => b.id === selectedBuildingId && b.hp > 0);
      if (sb) {
        const l5 = buildingFootprintL5CenterAndRadius(sb.type, sb.x, sb.z, sb.yawRad);
        const rad = l5.radiusM + 0.55;
        TEMP_POS.set(l5.cx, heightAt(l5.cx, l5.cz) + 0.14, l5.cz);
        TEMP_QUAT.identity();
        TEMP_SCALE.set(rad, 1, rad);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        ringMesh.setMatrixAt(ringCount, TEMP_MAT);
        ringMesh.setColorAt(ringCount, COL_GOLD);
        ringCount++;
      }
    }

    // Capture point ownership rings (always live on the 3 strategic points!)
    for (const cp of state.capturePoints) {
      if (ringCount >= 256) break;
      const pulse = 1.0 + Math.sin(animClockS * 2.6) * 0.03;
      TEMP_POS.set(cp.x, heightAt(cp.x, cp.z) + 0.13, cp.z);
      TEMP_QUAT.identity();
      TEMP_SCALE.set(6.2 * pulse, 1, 6.2 * pulse);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      ringMesh.setMatrixAt(ringCount, TEMP_MAT);
      ringMesh.setColorAt(
        ringCount,
        cp.owner === 0 ? COL_COBALT : cp.owner === 1 ? COL_CRIMSON : cp.owner === 2 ? COL_OCHRE : COL_GOLD,
      );
      ringCount++;
    }

    // Target position & direction formation slot ghost preview (supports single unit, ranks, and multi-unit formations!)
    if (formationGhost && formationGhost.active) {
      const unitsToDraw: readonly FormationGhostUnitPreview[] =
        formationGhost.units && formationGhost.units.length > 0
          ? formationGhost.units
          : [
              {
                x: formationGhost.x,
                z: formationGhost.z,
                yawRad: formationGhost.yawRad,
                width: formationGhost.width,
                count: formationGhost.count,
                formation: formationGhost.formation ?? 'line',
                unitClass: formationGhost.unitClass,
              },
            ];
      for (const u of unitsToDraw) {
        const fx = Math.sin(u.yawRad);
        const fz = Math.cos(u.yawRad);
        const rx = Math.cos(u.yawRad);
        const rz = -Math.sin(u.yawRad);
        const slots = Math.min(36, u.count);
        const form = u.formation ?? 'line';
        for (let i = 0; i < slots && ringCount < 256; i++) {
          const off = computeFormationSlotOffset(
            i,
            slots,
            u.width,
            form,
            u.unitClass,
          );
          const gx = u.x + rx * off.right + fx * off.forward;
          const gz = u.z + rz * off.right + fz * off.forward;
          TEMP_POS.set(gx, heightAt(gx, gz) + 0.16, gz);
          TEMP_QUAT.identity();
          TEMP_SCALE.set(0.68, 1, 0.68);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          ringMesh.setMatrixAt(ringCount, TEMP_MAT);
          ringMesh.setColorAt(ringCount, COL_VALID);
          ringCount++;
        }
      }
    }

    // Building / Road / Wall / Gate placement ghost ring(s)
    if (placementGhost && placementGhost.active && ringCount < 256) {
      const col = placementGhost.valid ? COL_VALID : COL_INVALID;
      if ((placementGhost.mode === 'road' || placementGhost.mode === 'wall') && placementGhost.x1 !== undefined && placementGhost.z1 !== undefined) {
        const dist = Math.hypot(placementGhost.x1 - placementGhost.x, placementGhost.z1 - placementGhost.z);
        const steps = Math.max(2, Math.min(24, Math.ceil(dist / 3.5)));
        for (let i = 0; i <= steps && ringCount < 256; i++) {
          const t = i / steps;
          const px = placementGhost.x + (placementGhost.x1 - placementGhost.x) * t;
          const pz = placementGhost.z + (placementGhost.z1 - placementGhost.z) * t;
          TEMP_POS.set(px, heightAt(px, pz) + 0.16, pz);
          TEMP_QUAT.identity();
          TEMP_SCALE.set(placementGhost.mode === 'wall' ? 1.3 : 1.9, 1, placementGhost.mode === 'wall' ? 1.3 : 1.9);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          ringMesh.setMatrixAt(ringCount, TEMP_MAT);
          ringMesh.setColorAt(ringCount, col);
          ringCount++;
        }
      } else {
        const bType = placementGhost.buildingType ?? 'gate';
        const l5 = buildingFootprintL5CenterAndRadius(bType, placementGhost.x, placementGhost.z, placementGhost.yawRad);
        const fp = BUILDING_DEFS[bType].footprintL5;
        TEMP_POS.set(l5.cx, heightAt(l5.cx, l5.cz) + 0.18, l5.cz);
        TEMP_QUAT.identity();
        TEMP_SCALE.set(l5.radiusM, 1, l5.radiusM);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        ringMesh.setMatrixAt(ringCount, TEMP_MAT);
        ringMesh.setColorAt(ringCount, col);
        ringCount++;

        // Front entrance / doorway apron ring pointing out beyond the building's Level 5 front edge (+Z local rotated by yawRad)!
        if (ringCount < 256) {
          const fx = Math.sin(placementGhost.yawRad);
          const fz = Math.cos(placementGhost.yawRad);
          const ex = placementGhost.x + fx * (fp.maxZ + 1.45);
          const ez = placementGhost.z + fz * (fp.maxZ + 1.45);
          TEMP_POS.set(ex, heightAt(ex, ez) + 0.20, ez);
          TEMP_QUAT.identity();
          TEMP_SCALE.set(1.25, 1, 1.25);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          ringMesh.setMatrixAt(ringCount, TEMP_MAT);
          ringMesh.setColorAt(ringCount, col);
          ringCount++;
        }

        // When placing a Quarry or Iron Mine, pulse bright 15 m build-radius rings around EVERY matching deposit!
        const wantKind =
          placementGhost.buildingType === 'quarry'
            ? 'stone'
            : placementGhost.buildingType === 'ironMine'
              ? 'ore'
              : null;
        if (wantKind) {
          const pulse = 1.0 + Math.sin(animClockS * 4.2) * 0.035;
          const reqDist = BUILDING_DEFS[placementGhost.buildingType!].terrainReqDistM ?? 15;
          COL_TMP.setHex(wantKind === 'stone' ? 0xd8ecff : 0xf09543);
          for (const oc of state.outcrops) {
            if (oc.kind !== wantKind || ringCount >= 256) continue;
            TEMP_POS.set(oc.x, heightAt(oc.x, oc.z) + 0.22, oc.z);
            TEMP_QUAT.identity();
            TEMP_SCALE.set(reqDist * pulse, 1, reqDist * pulse);
            TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
            ringMesh.setMatrixAt(ringCount, TEMP_MAT);
            ringMesh.setColorAt(ringCount, COL_TMP);
            ringCount++;
          }
        }
      }
    }

    // 2. Carried goods crates/sacks (skipped when marchlandUnits renders real 3D goods models!) + Entrance Arrows & Strip Previews
    let crateCount = 0;
    if (!skipProceduralUnits) {
      for (const c of state.citizens) {
        if (!c.carryingGood || crateCount >= 110) continue;
      const y = heightAt(c.x, c.z);
      const bob = Math.abs(Math.sin(c.travelM * 3.1)) * 0.08;
      const fx = Math.sin(c.yawRad) * 0.34;
      const fz = Math.cos(c.yawRad) * 0.34;
      TEMP_POS.set(c.x + fx, y + 1.18 + bob, c.z + fz);
      TEMP_QUAT.setFromAxisAngle(UP, c.yawRad);
      const scale = c.carryingGood === 'timber' || c.carryingGood === 'planks' ? 1.2 : 0.9;
      TEMP_SCALE.set(scale * 0.9, 0.85, c.carryingGood === 'timber' ? 1.7 : scale);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      crateMesh.setMatrixAt(crateCount, TEMP_MAT);
      const hex = GOOD_COLORS[c.carryingGood];
      if (hex !== undefined) {
        COL_TMP.setHex(hex);
        crateMesh.setColorAt(crateCount, COL_TMP);
      } else {
        crateMesh.setColorAt(crateCount, COL_CRATE_DEFAULT);
      }
        crateCount++;
      }
    }

    // Helper drawing a bold 4-piece 3D Entrance / Doorway Direction Arrow (threshold bar + shaft + twin chevron wings)
    const pushEntranceDirectionArrow = (bx: number, bz: number, yawRad: number, frontEdgeM: number, arrowCol: Color) => {
      if (crateCount + 4 > 140) return;
      const fx = Math.sin(yawRad);
      const fz = Math.cos(yawRad);
      const rx = Math.cos(yawRad);
      const rz = -Math.sin(yawRad);

      // 1) Wide doorway threshold bar right across the front entrance (+Z local)
      const tx = bx + fx * (frontEdgeM * 0.92);
      const tz = bz + fz * (frontEdgeM * 0.92);
      TEMP_POS.set(tx, heightAt(tx, tz) + 0.24, tz);
      TEMP_QUAT.setFromAxisAngle(UP, yawRad);
      TEMP_SCALE.set(5.4, 0.85, 1.35);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      crateMesh.setMatrixAt(crateCount, TEMP_MAT);
      crateMesh.setColorAt(crateCount, arrowCol);
      crateCount++;

      // 2) Outward-pointing arrow shaft from doorway threshold into the front apron
      const sx = bx + fx * (frontEdgeM + 1.15);
      const sz = bz + fz * (frontEdgeM + 1.15);
      TEMP_POS.set(sx, heightAt(sx, sz) + 0.24, sz);
      TEMP_QUAT.setFromAxisAngle(UP, yawRad);
      TEMP_SCALE.set(1.55, 0.85, 6.2);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      crateMesh.setMatrixAt(crateCount, TEMP_MAT);
      crateMesh.setColorAt(crateCount, arrowCol);
      crateCount++;

      // 3 & 4) Left & right chevron arrowhead wings meeting at (frontEdgeM + 2.45 m)
      for (const side of [-1, 1] as const) {
        const wx = bx + fx * (frontEdgeM + 1.95) + rx * (side * 0.62);
        const wz = bz + fz * (frontEdgeM + 1.95) + rz * (side * 0.62);
        TEMP_POS.set(wx, heightAt(wx, wz) + 0.26, wz);
        TEMP_QUAT.setFromAxisAngle(UP, yawRad - side * 0.62);
        TEMP_SCALE.set(1.35, 0.90, 4.2);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        crateMesh.setMatrixAt(crateCount, TEMP_MAT);
        crateMesh.setColorAt(crateCount, arrowCol);
        crateCount++;
      }
    };

    if (formationGhost && formationGhost.active) {
      pushEntranceDirectionArrow(formationGhost.x, formationGhost.z, formationGhost.yawRad, 2.6, COL_VALID);
    }

    if (placementGhost && placementGhost.active && (placementGhost.mode === 'building' || placementGhost.mode === 'gate')) {
      const bType = placementGhost.buildingType ?? 'gate';
      const fp = BUILDING_DEFS[bType].footprintL5;
      const col = placementGhost.valid ? COL_VALID : COL_INVALID;
      const doorCol = placementGhost.valid ? COL_GOLD : COL_INVALID;
      pushEntranceDirectionArrow(placementGhost.x, placementGhost.z, placementGhost.yawRad, fp.maxZ, doorCol);

      // Exact rotated maximum Level 5 reserved footprint rectangle (crisp bounds + bright yellow front L5 door edge!)
      const fx = Math.sin(placementGhost.yawRad);
      const fz = Math.cos(placementGhost.yawRad);
      const rx = fz;
      const rz = -fx;
      const midX = (fp.minX + fp.maxX) * 0.5;
      const midZ = (fp.minZ + fp.maxZ) * 0.5;
      const widthM = fp.maxX - fp.minX;
      const depthM = fp.maxZ - fp.minZ;
      const edgeDefs: Array<[number, number, number, number, boolean]> = [
        [midX, fp.maxZ, placementGhost.yawRad + Math.PI * 0.5, widthM / 0.28, true],   // front L5 edge (door side — yellow)
        [midX, fp.minZ, placementGhost.yawRad + Math.PI * 0.5, widthM / 0.28, false],  // rear L5 edge
        [fp.maxX, midZ, placementGhost.yawRad, depthM / 0.28, false],                  // right L5 edge
        [fp.minX, midZ, placementGhost.yawRad, depthM / 0.28, false],                  // left L5 edge
      ];
      for (const [sideOff, fwdOff, edgeYaw, barLenScale, isDoorEdge] of edgeDefs) {
        if (crateCount >= 140) break;
        const ex = placementGhost.x + rx * sideOff + fx * fwdOff;
        const ez = placementGhost.z + rz * sideOff + fz * fwdOff;
        TEMP_POS.set(ex, heightAt(ex, ez) + 0.22, ez);
        TEMP_QUAT.setFromAxisAngle(UP, edgeYaw);
        TEMP_SCALE.set(isDoorEdge ? 1.55 : 1.0, 0.65, barLenScale);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        crateMesh.setMatrixAt(crateCount, TEMP_MAT);
        crateMesh.setColorAt(crateCount, isDoorEdge ? doorCol : col);
        crateCount++;
      }

      // For Farm & Vineyard: preview the 12 rear cultivated field strips in Level 1 (green), Level 2 (amber), Level 3 (pale gold) (docs/MANUAL.md §4.1)!
      if (placementGhost.buildingType === 'farm' || placementGhost.buildingType === 'vineyard') {
        for (let si = 0; si < 12 && crateCount < 140; si++) {
          const st = computeBuildingStripTransform(placementGhost, si);
          TEMP_POS.set(st.cx, heightAt(st.cx, st.cz) + 0.16, st.cz);
          TEMP_QUAT.setFromAxisAngle(UP, placementGhost.yawRad);
          TEMP_SCALE.set(22.0, 0.35, 4.8);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          crateMesh.setMatrixAt(crateCount, TEMP_MAT);
          if (!placementGhost.valid) {
            crateMesh.setColorAt(crateCount, COL_INVALID);
          } else {
            COL_TMP.setHex(si < 4 ? 0x3dc468 : si < 8 ? 0xd9a838 : 0xe8deb5);
            crateMesh.setColorAt(crateCount, COL_TMP);
          }
          crateCount++;
        }
      }
    } else if (selectedBuildingId !== null) {
      const sb = state.buildings.find((b) => b.id === selectedBuildingId && b.hp > 0);
      if (sb && sb.type !== 'ruin') {
        const frontM = BUILDING_DEFS[sb.type].footprintL5.maxZ;
        pushEntranceDirectionArrow(sb.x, sb.z, sb.yawRad, frontM, COL_GOLD);
      }
    }

    // 3. Ballistic Projectiles (Arrows/Bolts + Cannonballs/Mortar Shells)
    let arrowCount = 0;
    let shellCount = 0;
    for (const p of state.projectiles) {
      const t = Math.max(0, Math.min(1, p.elapsedS / Math.max(0.05, p.flightTimeS)));
      const dtFlight = Math.max(0.05, p.flightTimeS);
      const vx = (p.targetX - p.startX) / dtFlight;
      const vz = (p.targetZ - p.startZ) / dtFlight;
      const vy = (p.targetY - p.startY + 4 * p.arcHeightM * (1 - 2 * t)) / dtFlight;

      if (p.kind === 'arrow' || p.kind === 'bolt') {
        if (arrowCount >= ARROW_CAP) continue;
        TEMP_POS.set(p.x, p.y, p.z);
        DIR_TMP.set(vx, vy, vz).normalize();
        const yaw = Math.atan2(DIR_TMP.x, DIR_TMP.z);
        const pitch = -Math.asin(Math.max(-0.98, Math.min(0.98, DIR_TMP.y)));
        TEMP_EULER.set(pitch, yaw, 0, 'YXZ');
        TEMP_QUAT.setFromEuler(TEMP_EULER);
        TEMP_SCALE.set(1, 1, p.kind === 'bolt' ? 0.78 : 1.15);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        arrowMesh.setMatrixAt(arrowCount, TEMP_MAT);
        arrowMesh.setColorAt(arrowCount, p.kind === 'bolt' ? COL_IRON : COL_ARROW);
        arrowCount++;
      } else {
        if (shellCount >= 48) continue;
        TEMP_POS.set(p.x, p.y, p.z);
        TEMP_QUAT.identity();
        const s = p.kind === 'mortar' ? 1.45 : p.kind === 'musketball' ? 0.34 : 1.0;
        TEMP_SCALE.set(s, s, s);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        shellMesh.setMatrixAt(shellCount, TEMP_MAT);
        shellMesh.setColorAt(shellCount, p.kind === 'mortar' ? COL_FIRE : COL_IRON);
        shellCount++;
      }
    }

    // 4. Advance & Pack Volumetric View-Fresnel Blackpowder Smoke & Impact Dust Clouds
    const fadeArr = puffFadeAttr.array as Float32Array;
    let puffCount = 0;
    for (let i = puffs.length - 1; i >= 0; i--) {
      const pf = puffs[i]!;
      if (!paused && dtS > 0) {
        pf.ageS += dtS;
        pf.x += pf.vx * dtS;
        pf.y += pf.vy * dtS;
        pf.z += pf.vz * dtS;
        const drag = Math.exp(-dtS * 0.8);
        pf.vx *= drag;
        pf.vz *= drag;
      }
      if (pf.ageS >= pf.maxAgeS) {
        puffs.splice(i, 1);
        continue;
      }
      if (puffCount >= PUFF_CAP) continue;
      const u = pf.ageS / pf.maxAgeS;
      const sc = Math.max(0.05, pf.startScale + (pf.endScale - pf.startScale) * Math.sqrt(u));
      TEMP_POS.set(pf.x, pf.y, pf.z);
      TEMP_QUAT.setFromAxisAngle(UP, pf.spin + u * 0.6);
      TEMP_SCALE.set(sc, sc * 0.85, sc);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      puffMesh.setMatrixAt(puffCount, TEMP_MAT);
      // Softly cool smoke tint as it expands and dissipates
      COL_TMP.copy(pf.color).multiplyScalar(0.88 - u * 0.16);
      puffMesh.setColorAt(puffCount, COL_TMP);
      fadeArr[puffCount] = Math.pow(Math.max(0, 1 - u), 1.5);
      puffCount++;
    }
    if (puffCount === 0) {
      fadeArr[0] = 0;
    }
    puffFadeAttr.clearUpdateRanges();
    puffFadeAttr.addUpdateRange(0, Math.max(1, puffCount));
    puffFadeAttr.needsUpdate = true;

    // 5. Advance & Pack Crisp 120 ms Cannon/Mortar Muzzle Flashes
    let flashCount = 0;
    for (let i = flashes.length - 1; i >= 0; i--) {
      const fl = flashes[i]!;
      if (!paused && dtS > 0) {
        fl.ageS += dtS;
      }
      if (fl.ageS >= fl.maxAgeS) {
        flashes.splice(i, 1);
        continue;
      }
      if (flashCount >= FLASH_CAP) continue;
      const u = fl.ageS / fl.maxAgeS;
      const sc = Math.max(0.05, fl.size * (1 - u * 0.72));
      TEMP_POS.set(fl.x, fl.y, fl.z);
      TEMP_QUAT.setFromAxisAngle(UP, fl.ageS * 14);
      TEMP_SCALE.set(sc, sc * 0.75, sc);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      flashMesh.setMatrixAt(flashCount, TEMP_MAT);
      flashMesh.setColorAt(flashCount, COL_FIRE);
      flashCount++;
    }

    // 6. Tactical Ground Lines: Selected Artillery ±15° firing cone + Selected Ranged Unit (archers/crossbowmen/musketeers/line/riflemen/dragoons) range rings + Planned Roads
    let lineCount = 0;
    const pushGroundSegment = (x0: number, z0: number, x1: number, z1: number, width: number, col: Color): void => {
      if (lineCount >= 1024) return;
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.08) return;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      TEMP_POS.set(mx, heightAt(mx, mz) + 0.16, mz);
      TEMP_QUAT.setFromAxisAngle(UP, Math.atan2(dx, dz));
      TEMP_SCALE.set(width, 1, len);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      tacticalLineMesh.setMatrixAt(lineCount, TEMP_MAT);
      tacticalLineMesh.setColorAt(lineCount, col);
      lineCount++;
    };

    for (const reg of state.regiments) {
      if (reg.side !== 0 || !selectedRegimentIds.has(reg.id) || reg.garrisonedInBuildingId !== null) continue;
      if (countAliveSoldiers(reg) === 0) continue;
      const def = UNIT_DEFS[reg.unitType];
      if (!def.ranged) continue;

      if (def.unitClass === 'siege') {
        const minR = Math.max(4, def.ranged.minRangeM);
        const maxR = def.ranged.maxRangeM;
        const arcHalf = GUNS.arcRad;
        const arcCol = reg.limbered || (reg.limberTimerS ?? 0) > 0 ? COL_OCHRE : COL_GOLD;

        // Left & right ±15° boundary rays split into 4 terrain-draped segments each
        for (const sideSign of [-1, 1] as const) {
          const ang = reg.yawRad + sideSign * arcHalf;
          const sx = Math.sin(ang);
          const sz = Math.cos(ang);
          const raySegs = 4;
          for (let ri = 0; ri < raySegs; ri++) {
            const r0 = minR + ((maxR - minR) * ri) / raySegs;
            const r1 = minR + ((maxR - minR) * (ri + 0.82)) / raySegs;
            pushGroundSegment(reg.x + sx * r0, reg.z + sz * r0, reg.x + sx * r1, reg.z + sz * r1, 0.34, arcCol);
          }
        }
        // Outer max-range firing arc
        const arcSegs = 6;
        for (let ai = 0; ai < arcSegs; ai++) {
          const a0 = reg.yawRad - arcHalf + (2 * arcHalf * ai) / arcSegs;
          const a1 = reg.yawRad - arcHalf + (2 * arcHalf * (ai + 1)) / arcSegs;
          pushGroundSegment(
            reg.x + Math.sin(a0) * maxR,
            reg.z + Math.cos(a0) * maxR,
            reg.x + Math.sin(a1) * maxR,
            reg.z + Math.cos(a1) * maxR,
            0.52,
            arcCol,
          );
        }
        // Inner dead-zone arc (red) for mortars & field artillery minimum range
        if (def.ranged.minRangeM >= 8) {
          const minSegs = 4;
          for (let ai = 0; ai < minSegs; ai++) {
            const a0 = reg.yawRad - arcHalf + (2 * arcHalf * ai) / minSegs;
            const a1 = reg.yawRad - arcHalf + (2 * arcHalf * (ai + 1)) / minSegs;
            pushGroundSegment(
              reg.x + Math.sin(a0) * minR,
              reg.z + Math.cos(a0) * minR,
              reg.x + Math.sin(a1) * minR,
              reg.z + Math.cos(a1) * minR,
              0.42,
              COL_INVALID,
            );
          }
        }
      } else {
        // Ranged infantry & cavalry (archers, crossbowmen, musketeers, line infantry, riflemen, dragoons):
        // Reflect actual firing arc & Volley Fire range! Hollow Square fires 360°; all other formations fire ±55° forward!
        const isVolley = Boolean(def.firearm && reg.stance === 'volleyFire');
        const maxR = def.ranged.maxRangeM * (isVolley ? STANCES.volleyFire.rangeMul : 1.0);
        const minR = Math.max(3, def.ranged.minRangeM);
        const ringCol = def.firearm ? colFirearmRange : colBowRange;

        if (reg.formation === 'square') {
          const segs = 36;
          const step = (Math.PI * 2) / segs;
          for (let si = 0; si < segs; si++) {
            const a0 = si * step;
            const a1 = a0 + step * 0.64;
            pushGroundSegment(
              reg.x + Math.sin(a0) * maxR,
              reg.z + Math.cos(a0) * maxR,
              reg.x + Math.sin(a1) * maxR,
              reg.z + Math.cos(a1) * maxR,
              0.42,
              ringCol,
            );
          }
          if (def.ranged.minRangeM >= 6) {
            const mSegs = 16;
            const mStep = (Math.PI * 2) / mSegs;
            for (let si = 0; si < mSegs; si++) {
              const a0 = si * mStep;
              const a1 = a0 + mStep * 0.55;
              pushGroundSegment(
                reg.x + Math.sin(a0) * minR,
                reg.z + Math.cos(a0) * minR,
                reg.x + Math.sin(a1) * minR,
                reg.z + Math.cos(a1) * minR,
                0.3,
                COL_INVALID,
              );
            }
          }
        } else {
          const arcHalf = COMBAT.rangedFrontArcRad;
          // Left & right ±55° flank boundary rays (dashed along terrain)
          for (const sideSign of [-1, 1] as const) {
            const ang = reg.yawRad + sideSign * arcHalf;
            const sx = Math.sin(ang);
            const sz = Math.cos(ang);
            const raySegs = 5;
            for (let ri = 0; ri < raySegs; ri++) {
              const r0 = minR + ((maxR - minR) * ri) / raySegs;
              const r1 = minR + ((maxR - minR) * (ri + 0.72)) / raySegs;
              pushGroundSegment(reg.x + sx * r0, reg.z + sz * r0, reg.x + sx * r1, reg.z + sz * r1, 0.3, ringCol);
            }
          }
          // Outer max-range firing arc across ±55°
          const arcSegs = 14;
          for (let ai = 0; ai < arcSegs; ai++) {
            const a0 = reg.yawRad - arcHalf + (2 * arcHalf * ai) / arcSegs;
            const a1 = reg.yawRad - arcHalf + (2 * arcHalf * (ai + 0.78)) / arcSegs;
            pushGroundSegment(
              reg.x + Math.sin(a0) * maxR,
              reg.z + Math.cos(a0) * maxR,
              reg.x + Math.sin(a1) * maxR,
              reg.z + Math.cos(a1) * maxR,
              0.44,
              ringCol,
            );
          }
          // Inner minimum-range arc (red) if unit has a dead zone >= 6 m
          if (def.ranged.minRangeM >= 6) {
            const minSegs = 6;
            for (let ai = 0; ai < minSegs; ai++) {
              const a0 = reg.yawRad - arcHalf + (2 * arcHalf * ai) / minSegs;
              const a1 = reg.yawRad - arcHalf + (2 * arcHalf * (ai + 0.75)) / minSegs;
              pushGroundSegment(
                reg.x + Math.sin(a0) * minR,
                reg.z + Math.cos(a0) * minR,
                reg.x + Math.sin(a1) * minR,
                reg.z + Math.cos(a1) * minR,
                0.32,
                COL_INVALID,
              );
            }
          }
        }
      }
    }

    // 5b. Continuous dark smoke & glowing sparks rising from damaged buildings (< 50% HP) and burning walls/gates
    if (!paused) {
      dmgSmokeAccumS += dtS;
      if (dmgSmokeAccumS >= 0.24) {
        dmgSmokeAccumS = 0;
        let emittedBuildings = 0;
        for (let bi = 0; bi < state.buildings.length && emittedBuildings < 14; bi++) {
          const b = state.buildings[bi]!;
          if (b.hp <= 0 || b.buildProgress < 0.5 || b.type === 'ruin') continue;
          const hpFrac = b.hp / Math.max(1, b.maxHp);
          const fire = b.fire ?? 0;
          if (hpFrac >= 0.5 && fire <= 0) continue;
          emittedBuildings++;
          // 0 at 50% HP -> 1 at <= 10% HP; a fire smokes as fiercely as it burns
          const severity = Math.max(0, Math.min(1, (0.5 - hpFrac) / 0.4), Math.min(1, fire * 1.3));
          const phase = animClockS * 3.7 + b.id * 1.93;
          const rad = Math.max(1.4, BUILDING_DEFS[b.type].radiusM * 0.45);
          const ox = Math.cos(phase) * rad * 0.6;
          const oz = Math.sin(phase * 1.3) * rad * 0.6;
          const by = heightAt(b.x, b.z) + (b.type === 'keep' ? 5.6 : fire > 0 ? 5.2 : 3.2);
          // Rising dark smoke plume
          if (severity > 0.35 || (Math.floor(animClockS * 4 + b.id) & 1) === 0) {
            spawnPuff(
              b.x + ox,
              by,
              b.z + oz,
              0.42 + Math.sin(phase) * 0.22,
              1.15 + severity * 0.65,
              0.24 + Math.cos(phase) * 0.18,
              3.0 + severity * 1.4,
              0.55 + severity * 0.35,
              2.2 + severity * 1.1,
              colCharSmoke,
            );
          }
          // Glowing sparks/embers rising from burning timbers
          const sparkN = fire > 0 ? 3 : severity > 0.55 ? 1 : 0;
          for (let si = 0; si < sparkN; si++) {
            const sa = phase + si * 2.4;
            spawnSpark(
              b.x + ox * 0.8,
              by - 0.5,
              b.z + oz * 0.8,
              Math.cos(sa) * (0.7 + severity * 0.9) + 0.35,
              2.2 + severity * 1.8 + si * 0.6,
              Math.sin(sa) * (0.7 + severity * 0.9) + 0.15,
              0.85 + (si & 1) * 0.45,
              ((b.id + si + Math.floor(animClockS * 5)) & 1) === 0,
            );
          }
        }
        // Subtle rising dust & sparks from heavily battered wall segments (< 45% HP)
        let emittedWalls = 0;
        for (let wi = 0; wi < state.walls.length && emittedWalls < 8; wi++) {
          const w = state.walls[wi]!;
          if (w.destroyed || w.hp <= 0 || w.hp >= w.maxHp * 0.45) continue;
          emittedWalls++;
          const wy = heightAt(w.x, w.z) + 2.2;
          const phase = animClockS * 4.1 + w.id * 2.1;
          spawnPuff(
            w.x + Math.cos(phase) * 0.4,
            wy,
            w.z + Math.sin(phase) * 0.4,
            0.35,
            0.85,
            0.2,
            2.4,
            0.42,
            1.6,
            colCharSmoke,
          );
          if ((Math.floor(animClockS * 3 + w.id) & 1) === 0) {
            spawnSpark(w.x, wy, w.z, Math.cos(phase) * 0.8, 2.0, Math.sin(phase) * 0.8, 0.7, false);
          }
        }
      }
    }

    let sparkCount = 0;
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i]!;
      if (!paused) {
        sp.ageS += dtS;
        sp.x += sp.vx * dtS;
        sp.y += sp.vy * dtS;
        sp.z += sp.vz * dtS;
        sp.vy -= 2.4 * dtS; // gentle buoyancy + gravity arc
      }
      if (sp.ageS >= sp.maxAgeS) {
        sparks.splice(i, 1);
        continue;
      }
      if (sparkCount >= 140) continue;
      const life = 1 - sp.ageS / sp.maxAgeS;
      const sc = Math.max(0.25, life * 1.15);
      TEMP_POS.set(sp.x, sp.y, sp.z);
      TEMP_QUAT.setFromAxisAngle(UP, sp.ageS * 9 + i);
      TEMP_SCALE.set(sc, sc * 1.35, sc);
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      sparkMesh.setMatrixAt(sparkCount, TEMP_MAT);
      sparkMesh.setColorAt(sparkCount, sp.hot ? colEmberGold : colEmberOrange);
      sparkCount++;
    }

    // 3D survey dashes along planned roads awaiting stone
    for (const rd of state.roads) {
      if (!rd.planned) continue;
      const dx = rd.x1 - rd.x0;
      const dz = rd.z1 - rd.z0;
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const ux = dx / len;
      const uz = dz / len;
      for (let d = 0.6; d < len - 0.4 && lineCount < 1024; d += 5.2) {
        const dEnd = Math.min(len - 0.2, d + 2.6);
        pushGroundSegment(rd.x0 + ux * d, rd.z0 + uz * d, rd.x0 + ux * dEnd, rd.z0 + uz * dEnd, 0.85, colPlannedRoad);
      }
    }

    // 3D Rally Point visual (dashed line + pulsing ground ring + golden rally pennant) for selected player building
    if (selectedBuildingId !== null) {
      const selB = state.buildings.find((b) => b.id === selectedBuildingId && b.side === 0 && b.hp > 0);
      if (selB?.rallyPoint) {
        const rp = selB.rallyPoint;
        const dx = rp.x - selB.x;
        const dz = rp.z - selB.z;
        const len = Math.hypot(dx, dz);
        if (len > 2) {
          const ux = dx / len;
          const uz = dz / len;
          for (let d = 4.5; d < len - 1.5 && lineCount < 1024; d += 4.6) {
            const dEnd = Math.min(len - 1.2, d + 2.4);
            pushGroundSegment(selB.x + ux * d, selB.z + uz * d, selB.x + ux * dEnd, selB.z + uz * dEnd, 0.42, colRally);
          }
        }
        // Pulsing ring at rally point
        if (ringCount < 256) {
          const pulse = 2.6 + Math.sin(animClockS * 4.5) * 0.35;
          TEMP_POS.set(rp.x, heightAt(rp.x, rp.z) + 0.16, rp.z);
          TEMP_QUAT.identity();
          TEMP_SCALE.set(pulse, 1, pulse);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          ringMesh.setMatrixAt(ringCount, TEMP_MAT);
          ringMesh.setColorAt(ringCount, colRally);
          ringCount++;
        }
        // Wind-rippling golden rally pennant flag (reuses pre-warmed Cobalt banner pool)
        const bIdx = bannerCounts[0]!;
        if (bIdx < 64) {
          const bp = bannerPools[0]!;
          TEMP_POS.set(rp.x, heightAt(rp.x, rp.z), rp.z);
          TEMP_QUAT.setFromAxisAngle(UP, animClockS * 0.35);
          TEMP_SCALE.set(1.05, 1.05, 1.05);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          bp.mesh.setMatrixAt(bIdx, TEMP_MAT);
          bp.tintAttr.setXYZ(bIdx, colRally.r, colRally.g, colRally.b);
          bp.windAttr.setXY(bIdx, 1.7, 1.15);
          bannerCounts[0] = bIdx + 1;
        }
      }
    }

    // Thrown earth, in the same draw call as the crates: it falls, lies a moment and shrinks away
    for (let i = clods.length - 1; i >= 0; i--) {
      const cl = clods[i]!;
      if (!paused && dtS > 0) {
        cl.ageS += dtS;
        cl.vy -= 9.81 * dtS;
        cl.x += cl.vx * dtS;
        cl.z += cl.vz * dtS;
        const ground = heightAt(cl.x, cl.z);
        cl.y = Math.max(ground, cl.y + cl.vy * dtS);
        if (cl.y === ground) {
          cl.vx = 0;
          cl.vz = 0;
          cl.spin = 0;
        }
      }
      if (cl.ageS >= CLOD_S) {
        clods.splice(i, 1);
        continue;
      }
      if (crateCount >= 140) continue;
      TEMP_POS.set(cl.x, cl.y, cl.z);
      TEMP_QUAT.setFromAxisAngle(CLOD_AXIS, cl.size * 9 + cl.spin * cl.ageS);
      TEMP_SCALE.setScalar(cl.size * Math.min(1, (CLOD_S - cl.ageS) / 0.3));
      TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      crateMesh.setMatrixAt(crateCount, TEMP_MAT);
      crateMesh.setColorAt(crateCount, COL_EARTH);
      crateCount++;
    }

    finalizeBatch(horseMesh, horseCount);
    finalizeBatch(cannonMesh, cannonCount);
    finalizeBatch(crateMesh, crateCount);
    finalizeBatch(arrowMesh, arrowCount);
    finalizeBatch(shellMesh, shellCount);
    finalizeBatch(puffMesh, puffCount);
    finalizeBatch(flashMesh, flashCount);
    finalizeBatch(sparkMesh, sparkCount);
    for (let bi = 0; bi < 3; bi++) {
      const bp = bannerPools[bi]!;
      const cnt = bannerCounts[bi]!;
      const uploadCnt = Math.max(1, cnt);
      bp.tintAttr.clearUpdateRanges();
      bp.tintAttr.addUpdateRange(0, uploadCnt * 3);
      bp.tintAttr.needsUpdate = true;
      bp.windAttr.clearUpdateRanges();
      bp.windAttr.addUpdateRange(0, uploadCnt * 2);
      bp.windAttr.needsUpdate = true;
      finalizeBatch(bp.mesh, cnt);
    }
    finalizeBatch(ringMesh, ringCount);
    finalizeBatch(tacticalLineMesh, lineCount);
  };

  return {
    spawnFxEvents,
    update,
    dispose() {
      for (const m of [
        horseMesh,
        cannonMesh,
        crateMesh,
        arrowMesh,
        shellMesh,
        puffMesh,
        flashMesh,
        sparkMesh,
        bannerMeshes[0],
        bannerMeshes[1],
        bannerMeshes[2],
        ringMesh,
        tacticalLineMesh,
      ]) {
        scene.remove(m);
      }
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
