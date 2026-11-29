// High-Detail L1 / L2 / L3 Medieval Building Architecture Loader (imported from anbow1/FPS marchland):
// Loads texture-free architectural GLBs (`assets/marchland/buildings/<prefix>_{1,2,3}.glb`) and converts
// each building's material tags (`plaster#ece4d6`, `beam#8a7258`, `tiles#c26a4a`, `iron#4a4c50`, etc.)
// directly into `surfaces.buildingMaterial` vertex attributes (`position`, `normal`, box-projected `uv`,
// `uv1 = [layer / 15, isIron ? 0 : 1]`, `color = linear RGB tint * subtle vertical AO`).
// Every building variant merges into ONE BufferGeometry -> 1 InstancedMesh draw call, ZERO extra textures,
// and ZERO extra GPU shader pipelines!

import {
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Mesh,
  SphereGeometry,
  Vector3,
  type Material,
  type Object3D,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingTypeId, QualityPreset } from '../config.ts';
import type { AssetLoader } from './assetLoader.ts';

/** Maps mediveal-village BuildingTypeId -> marchland/buildings/ filename prefix. */
const MARCHLAND_BUILDING_PREFIX: Partial<Record<BuildingTypeId, string>> = {
  house: 'house',
  woodcutter: 'woodcutter',
  quarry: 'quarry',
  farm: 'farm',
  fisher: 'fisher',
  windmill: 'windmill',
  bakery: 'bakery',
  pigFarm: 'pigFarm',
  butcher: 'butcher',
  vineyard: 'vineyard',
  winery: 'winery',
  tannery: 'tannery',
  ironMine: 'ironMine',
  smelter: 'smelter',
  smithy: 'smithy',
  armourer: 'armourer',
  fletcher: 'fletcher',
  stable: 'stable',
  barracks: 'barracks',
  watchtower: 'tower',
  cathedral: 'cathedral',
};

interface SurfaceTag {
  readonly layer: number;
  readonly isIron: boolean;
  readonly defaultHex: number;
  readonly uvScale: number;
}

/**
 * Maps marchland GLB material base names to mediveal-village's 12-layer KTX2 SURFACE_LAYERS:
 *   0: grass, 1: dirt, 2: cobble, 3: plaster, 4: beam, 5: boards,
 *   6: thatch, 7: shingles, 8: rubble, 9: ashlar, 10: bark, 11: linen
 */
function resolveSurfaceTag(matName: string): {
  layer: number;
  isIron: boolean;
  isEmber: boolean;
  r: number;
  g: number;
  b: number;
  uvScale: number;
} {
  const hashIdx = matName.indexOf('#');
  const baseRaw = (hashIdx >= 0 ? matName.slice(0, hashIdx) : matName).trim().toLowerCase();
  const hexPart = hashIdx >= 0 ? matName.slice(hashIdx + 1).trim() : '';

  const table: Record<string, SurfaceTag> = {
    grass: { layer: 0, isIron: false, defaultHex: 0x8ea46b, uvScale: 0.35 },
    leaves: { layer: 0, isIron: false, defaultHex: 0x7a9a50, uvScale: 0.55 },
    dirt: { layer: 1, isIron: false, defaultHex: 0xb8a68e, uvScale: 0.4 },
    mud: { layer: 1, isIron: false, defaultHex: 0x8f7a64, uvScale: 0.45 },
    farm_soil: { layer: 1, isIron: false, defaultHex: 0x7c6248, uvScale: 0.45 },
    cobble: { layer: 2, isIron: false, defaultHex: 0xd0ccc4, uvScale: 0.45 },
    plaster: { layer: 3, isIron: false, defaultHex: 0xebe3d5, uvScale: 0.42 },
    paint: { layer: 3, isIron: false, defaultHex: 0xe0d6c4, uvScale: 0.45 },
    beam: { layer: 4, isIron: false, defaultHex: 0xb09a78, uvScale: 0.5 },
    bow: { layer: 4, isIron: false, defaultHex: 0x8c7448, uvScale: 0.6 },
    wicker: { layer: 4, isIron: false, defaultHex: 0x9c7b4a, uvScale: 0.7 },
    boards: { layer: 5, isIron: false, defaultHex: 0xa89580, uvScale: 0.48 },
    leather: { layer: 5, isIron: false, defaultHex: 0x7a5436, uvScale: 0.55 },
    hide: { layer: 5, isIron: false, defaultHex: 0xa98a62, uvScale: 0.55 },
    thatch: { layer: 6, isIron: false, defaultHex: 0xe6d4a8, uvScale: 0.45 },
    straw: { layer: 6, isIron: false, defaultHex: 0xd9c688, uvScale: 0.5 },
    shingles: { layer: 7, isIron: false, defaultHex: 0x9da3a8, uvScale: 0.48 },
    tiles: { layer: 7, isIron: false, defaultHex: 0xd67856, uvScale: 0.52 },
    rubble: { layer: 8, isIron: false, defaultHex: 0xc2bbb0, uvScale: 0.38 },
    rock: { layer: 8, isIron: false, defaultHex: 0xa8a49c, uvScale: 0.38 },
    ore: { layer: 8, isIron: false, defaultHex: 0x7a4a3a, uvScale: 0.5 },
    charcoal: { layer: 8, isIron: false, defaultHex: 0x262422, uvScale: 0.6 },
    soot: { layer: 8, isIron: false, defaultHex: 0x2c2826, uvScale: 0.6 },
    slag: { layer: 8, isIron: true, defaultHex: 0x3a3634, uvScale: 0.55 },
    ashlar: { layer: 9, isIron: false, defaultHex: 0xdcd6ca, uvScale: 0.36 },
    bark: { layer: 10, isIron: false, defaultHex: 0x9c8872, uvScale: 0.5 },
    linen: { layer: 11, isIron: false, defaultHex: 0xd8cfb8, uvScale: 0.55 },
    cloth: { layer: 11, isIron: false, defaultHex: 0xd4c8b0, uvScale: 0.55 },
    sack: { layer: 11, isIron: false, defaultHex: 0xc9b48a, uvScale: 0.6 },
    team: { layer: 11, isIron: false, defaultHex: 0x3a64ad, uvScale: 0.55 },
    iron: { layer: 8, isIron: true, defaultHex: 0x565a60, uvScale: 0.5 },
    steel: { layer: 8, isIron: true, defaultHex: 0xa4acb4, uvScale: 0.5 },
    glass: { layer: 9, isIron: true, defaultHex: 0x2a343d, uvScale: 0.5 },
    ember: { layer: 8, isIron: false, defaultHex: 0xe86424, uvScale: 0.5 },
    bread: { layer: 3, isIron: false, defaultHex: 0xc8924e, uvScale: 0.6 },
    meat: { layer: 11, isIron: false, defaultHex: 0x8c4238, uvScale: 0.6 },
    fish: { layer: 11, isIron: false, defaultHex: 0x9aaab4, uvScale: 0.6 },
    grapes: { layer: 0, isIron: false, defaultHex: 0x56284a, uvScale: 0.6 },
    wine: { layer: 11, isIron: false, defaultHex: 0x6a1c28, uvScale: 0.6 },
    liquor: { layer: 5, isIron: false, defaultHex: 0x6c4624, uvScale: 0.6 },
    water: { layer: 9, isIron: true, defaultHex: 0x364a4e, uvScale: 0.5 },
  };

  const entry = table[baseRaw] ?? { layer: 8, isIron: false, defaultHex: 0xc4beb4, uvScale: 0.42 };
  const isEmber = baseRaw === 'ember';
  const col = new Color();
  if (/^[0-9a-fA-F]{6}$/.test(hexPart)) {
    col.setHex(parseInt(hexPart, 16));
  } else {
    col.setHex(entry.defaultHex);
  }
  // Lift linear tints gently (`pow(c, 0.58)`) so multiplying by Poly Haven KTX2 PBR albedos
  // produces crisp, sunlit oak/stone/terracotta/cloth tones instead of dark muddy shadows.
  const lift = (c: number): number => {
    const clamped = Math.max(0.004, Math.min(1.0, c));
    if (isEmber) return Math.min(1.0, Math.pow(clamped, 0.48) * 1.15);
    if (entry.isIron) return Math.min(1.0, Math.pow(clamped, 0.68) * 1.08);
    return Math.min(1.0, Math.pow(clamped, 0.58) * (entry.layer === 3 ? 1.02 : 1.06));
  };
  return {
    layer: entry.layer,
    isIron: entry.isIron,
    isEmber,
    r: lift(col.r),
    g: lift(col.g),
    b: lift(col.b),
    uvScale: entry.uvScale,
  };
}

export const WINDMILL_SAILS_KEY = 'windmill_sails' as const;
export const WINDMILL_SAIL_PIVOT: readonly [number, number, number] = [0, 6.9, 2.0];

function isUnderSailsNode(obj: Object3D): boolean {
  let cur: Object3D | null = obj;
  while (cur) {
    if (cur.name.toLowerCase().includes('sails')) return true;
    cur = cur.parent;
  }
  return false;
}

/** Converts a loaded marchland building GLB scene into a single merged BufferGeometry for `surfaces.buildingMaterial`. */
function convertMarchlandGlbToBuildingGeometry(
  root: Object3D,
  sailMode: 'all' | 'skipSails' | 'onlySails' = 'all',
): BufferGeometry | null {
  root.updateMatrixWorld(true);
  let sailPivot: Vector3 | null = null;
  if (sailMode === 'onlySails') {
    root.traverse((o) => {
      if (!sailPivot && o.name.toLowerCase().includes('sails')) {
        sailPivot = new Vector3();
        o.getWorldPosition(sailPivot);
      }
    });
  }

  const parts: BufferGeometry[] = [];

  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const isSail = isUnderSailsNode(obj);
    if (sailMode === 'skipSails' && isSail) return;
    if (sailMode === 'onlySails' && !isSail) return;
    const srcGeo = obj.geometry as BufferGeometry;
    const posAttr = srcGeo.getAttribute('position');
    if (!posAttr || posAttr.count === 0) return;

    const rawMat = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as Material | undefined;
    const matName = rawMat?.name ?? 'rubble';
    const tag = resolveSurfaceTag(matName);

    const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    // Strip any extraneous attributes so mergeGeometries receives identical attribute layouts
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal') {
        g.deleteAttribute(k);
      }
    }
    g.applyMatrix4(obj.matrixWorld);
    if (sailMode === 'onlySails' && sailPivot) {
      g.translate(-sailPivot.x, -sailPivot.y, -sailPivot.z);
    }
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }

    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const count = pos.count;

    const uv0 = new Float32Array(count * 2);
    const uv1 = new Float32Array(count * 2);
    const col = new Float32Array(count * 3);

    const layerEnc = tag.layer / 15.0;
    const flagEnc = tag.isEmber ? 2.0 : tag.isIron ? 0.0 : 1.0;

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = Math.abs(nor.getX(i));
      const ny = Math.abs(nor.getY(i));
      const nz = Math.abs(nor.getZ(i));

      // Box-projected world-scale UVs matching mediveal-village KTX2 surface density
      if (ny >= nx && ny >= nz) {
        uv0[i * 2] = x * tag.uvScale;
        uv0[i * 2 + 1] = z * tag.uvScale;
      } else if (nx >= nz) {
        uv0[i * 2] = z * tag.uvScale;
        uv0[i * 2 + 1] = y * tag.uvScale;
      } else {
        uv0[i * 2] = x * tag.uvScale;
        uv0[i * 2 + 1] = y * tag.uvScale;
      }

      uv1[i * 2] = layerEnc;
      uv1[i * 2 + 1] = flagEnc;

      // Subtle architectural vertical AO so foundations & eaves read with crisp depth without darkening
      const h01 = sailMode === 'onlySails' || tag.isEmber ? 1.0 : Math.max(0, Math.min(1, (y + 0.25) / 3.8));
      const ao = 0.88 + 0.12 * h01;
      col[i * 3] = tag.r * ao;
      col[i * 3 + 1] = tag.g * ao;
      col[i * 3 + 2] = tag.b * ao;
    }

    g.setAttribute('uv', new Float32BufferAttribute(uv0, 2));
    g.setAttribute('uv1', new Float32BufferAttribute(uv1, 2));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    parts.push(g);
  });

  if (parts.length === 0) return null;
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) return null;
  if (sailMode === 'onlySails' && sailPivot) {
    const pv = sailPivot as Vector3;
    merged.userData['pivot'] = [pv.x, pv.y, pv.z];
  }
  merged.computeBoundingSphere();
  return merged;
}

export type MarchlandBuildingLevelKey = `${BuildingTypeId}_${1 | 2 | 3 | 4 | 5}` | typeof WINDMILL_SAILS_KEY;

/** Exact local-space chimney & flagpole coordinates for each Keep tier (L1..L5) so smoke & faction banners sit flush! */
export interface KeepLevelMetric {
  readonly bannerX: number;
  readonly bannerY: number;
  readonly bannerZ: number;
  readonly chimneyX: number;
  readonly chimneyY: number;
  readonly chimneyZ: number;
  readonly plinthRadiusMul: number;
  readonly roofClearanceM: number;
}

export const KEEP_LEVEL_METRICS: Record<1 | 2 | 3 | 4 | 5, KeepLevelMetric> = {
  1: { bannerX: -3.5, bannerY: 10.1, bannerZ: -2.6, chimneyX: 2.1, chimneyY: 7.9, chimneyZ: -1.3, plinthRadiusMul: 0.78, roofClearanceM: 12.5 },
  2: { bannerX: 0.0, bannerY: 12.8, bannerZ: -2.5, chimneyX: 2.8, chimneyY: 9.4, chimneyZ: -1.6, plinthRadiusMul: 0.88, roofClearanceM: 15.0 },
  3: { bannerX: 0.0, bannerY: 15.6, bannerZ: -1.2, chimneyX: 3.3, chimneyY: 11.1, chimneyZ: -2.1, plinthRadiusMul: 0.98, roofClearanceM: 17.5 },
  4: { bannerX: 0.0, bannerY: 17.5, bannerZ: -0.6, chimneyX: -3.9, chimneyY: 12.2, chimneyZ: -3.2, plinthRadiusMul: 1.05, roofClearanceM: 19.6 },
  5: { bannerX: 0.0, bannerY: 19.8, bannerZ: -0.4, chimneyX: -5.3, chimneyY: 12.5, chimneyZ: -3.6, plinthRadiusMul: 1.12, roofClearanceM: 22.0 },
};

interface PartBox {
  readonly kind: 'box' | 'cyl' | 'cone' | 'spire' | 'dome' | 'gable';
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly mat: string;
  readonly rx?: number;
  readonly ry?: number;
  readonly rz?: number;
}

/** Builds a clean triangular pitched gable-roof prism centered at origin (ridge along local Z, width w, height h, length d). */
function buildGablePrismGeometry(w: number, h: number, d: number): BufferGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  // 2 sloped roof faces + 2 gable end triangles + flat soffit underside (18 vertices, 6 triangles + 2 quads = 8 tris)
  const verts = new Float32Array([
    // Left roof slope (-X)
    -hw, -hh,  hd,   0, hh,  hd,   0, hh, -hd,
    -hw, -hh,  hd,   0, hh, -hd,  -hw, -hh, -hd,
    // Right roof slope (+X)
     hw, -hh, -hd,   0, hh, -hd,   0, hh,  hd,
     hw, -hh, -hd,   0, hh,  hd,   hw, -hh,  hd,
    // Front gable triangle (+Z)
    -hw, -hh,  hd,  hw, -hh,  hd,   0, hh,  hd,
    // Back gable triangle (-Z)
     hw, -hh, -hd, -hw, -hh, -hd,   0, hh, -hd,
    // Underside soffit (-Y)
    -hw, -hh, -hd,  hw, -hh, -hd,  hw, -hh,  hd,
    -hw, -hh, -hd,  hw, -hh,  hd, -hw, -hh,  hd,
  ]);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildProceduralBuildingGeometry(specs: readonly PartBox[]): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (const s of specs) {
    let raw: BufferGeometry;
    if (s.kind === 'gable') {
      raw = buildGablePrismGeometry(s.w, s.h, s.d);
    } else if (s.kind === 'cyl') {
      raw = new CylinderGeometry(s.w * 0.5, s.d * 0.5, s.h, 10);
    } else if (s.kind === 'cone') {
      raw = new ConeGeometry(s.w * 0.5, s.h, 4);
      raw.rotateY(Math.PI * 0.25);
    } else if (s.kind === 'spire') {
      raw = new ConeGeometry(s.w * 0.5, s.h, 8);
    } else if (s.kind === 'dome') {
      raw = new SphereGeometry(0.5, 12, 7, 0, Math.PI * 2, 0, Math.PI * 0.52);
      raw.scale(s.w, s.h, s.d);
    } else {
      raw = new BoxGeometry(s.w, s.h, s.d);
    }
    if (s.rx) raw.rotateX(s.rx);
    if (s.ry) raw.rotateY(s.ry);
    if (s.rz) raw.rotateZ(s.rz);
    raw.translate(s.x, s.y, s.z);
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (raw.index) raw.dispose();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    }

    const tag = resolveSurfaceTag(s.mat);
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const count = pos.count;
    const uv0 = new Float32Array(count * 2);
    const uv1 = new Float32Array(count * 2);
    const col = new Float32Array(count * 3);
    const layerEnc = tag.layer / 15.0;
    const flagEnc = tag.isEmber ? 2.0 : tag.isIron ? 0.0 : 1.0;

    for (let i = 0; i < count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const nx = Math.abs(nor.getX(i));
      const ny = Math.abs(nor.getY(i));
      const nz = Math.abs(nor.getZ(i));
      if (ny >= nx && ny >= nz) {
        uv0[i * 2] = px * tag.uvScale;
        uv0[i * 2 + 1] = pz * tag.uvScale;
      } else if (nx >= nz) {
        uv0[i * 2] = pz * tag.uvScale;
        uv0[i * 2 + 1] = py * tag.uvScale;
      } else {
        uv0[i * 2] = px * tag.uvScale;
        uv0[i * 2 + 1] = py * tag.uvScale;
      }
      uv1[i * 2] = layerEnc;
      uv1[i * 2 + 1] = flagEnc;
      const h01 = tag.isEmber ? 1.0 : Math.max(0, Math.min(1, (py + 0.25) / 5.5));
      const ao = 0.88 + 0.12 * h01;
      col[i * 3] = tag.r * ao;
      col[i * 3 + 1] = tag.g * ao;
      col[i * 3 + 2] = tag.b * ao;
    }
    g.setAttribute('uv', new Float32BufferAttribute(uv0, 2));
    g.setAttribute('uv1', new Float32BufferAttribute(uv1, 2));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    parts.push(g);
  }
  const merged = mergeGeometries(parts, false) ?? new BoxGeometry(1, 1, 1);
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  return merged;
}

function registerAgesProceduralBuildings(result: Map<MarchlandBuildingLevelKey, BufferGeometry>): void {
  // 1. Gunsmith (Early Modern half-timbered brick bore-shop with pitched tile roof, forge stack, dormer, musket rack & test target)
  for (const l of [1, 2, 3] as const) {
    const upper = l >= 2;
    const parts: PartBox[] = [
      // Stone foundation plinth & ground-floor brick/plaster workshop
      { kind: 'box', w: 5.8, h: 0.72, d: 5.2, x: 0, y: 0.36, z: 0, mat: 'rubble#b4ada2' },
      { kind: 'box', w: 5.2, h: upper ? 3.4 : 2.7, d: 4.5, x: 0, y: upper ? 2.4 : 2.05, z: -0.1, mat: 'plaster#e5dac6' },
      // Brick corner quoins & timber eaves framing
      { kind: 'box', w: 0.48, h: upper ? 3.5 : 2.8, d: 0.48, x: -2.45, y: upper ? 2.4 : 2.05, z: 2.05, mat: 'tiles#9e4b36' },
      { kind: 'box', w: 0.48, h: upper ? 3.5 : 2.8, d: 0.48, x:  2.45, y: upper ? 2.4 : 2.05, z: 2.05, mat: 'tiles#9e4b36' },
      { kind: 'box', w: 5.5, h: 0.24, d: 4.8, x: 0, y: upper ? 4.12 : 3.42, z: -0.1, mat: 'beam#5f462e' },
      // Steep pitched terracotta tile gable roof (ridge along X)
      { kind: 'gable', w: 5.2, h: 2.15, d: 5.8, x: 0, y: upper ? 5.25 : 4.55, z: -0.1, ry: Math.PI * 0.5, mat: 'tiles#b4583c' },
      // Ridge beam & front dormer window
      { kind: 'box', w: 5.85, h: 0.16, d: 0.22, x: 0, y: upper ? 6.32 : 5.62, z: -0.1, mat: 'tiles#8e422b' },
      { kind: 'box', w: 1.25, h: 1.05, d: 1.1, x: 0.3, y: upper ? 5.05 : 4.35, z: 1.45, mat: 'plaster#dfd4be' },
      { kind: 'gable', w: 1.5, h: 0.65, d: 1.35, x: 0.3, y: upper ? 5.88 : 5.18, z: 1.45, mat: 'tiles#a84f35' },
      { kind: 'box', w: 0.72, h: 0.68, d: 0.12, x: 0.3, y: upper ? 5.02 : 4.32, z: 2.02, mat: 'glass#2a3a48' },
      // Tall brick barrel-forging chimney + iron spark hood
      { kind: 'box', w: 1.15, h: 6.8, d: 1.15, x: -2.05, y: 3.4, z: -1.45, mat: 'tiles#964734' },
      { kind: 'box', w: 1.35, h: 0.28, d: 1.35, x: -2.05, y: 6.85, z: -1.45, mat: 'iron#40444a' },
      // Front workshop door, multi-pane shop windows & timber awning with posts
      { kind: 'box', w: 1.15, h: 2.05, d: 0.18, x: 0.1, y: 1.4, z: 2.18, mat: 'beam#4d3724' },
      { kind: 'box', w: 0.95, h: 1.1, d: 0.16, x: -1.45, y: 2.05, z: 2.18, mat: 'glass#2c3c4c' },
      { kind: 'box', w: 0.95, h: 1.1, d: 0.16, x:  1.55, y: 2.05, z: 2.18, mat: 'glass#2c3c4c' },
      { kind: 'box', w: 3.4, h: 0.18, d: 1.75, x: 0.35, y: 2.65, z: 2.95, rx: 0.22, mat: 'boards#7d5d3d' },
      { kind: 'cyl', w: 0.18, h: 2.25, d: 0.18, x: -1.15, y: 1.35, z: 3.62, mat: 'beam#5a422b' },
      { kind: 'cyl', w: 0.18, h: 2.25, d: 0.18, x:  1.85, y: 1.35, z: 3.62, mat: 'beam#5a422b' },
      // Exterior work bench, iron quench trough & glowing barrel-tempering forge
      { kind: 'box', w: 1.35, h: 0.72, d: 0.68, x: 2.95, y: 0.72, z: 0.85, mat: 'ashlar#9a948a' },
      { kind: 'box', w: 1.15, h: 0.12, d: 0.48, x: 2.95, y: 1.05, z: 0.85, mat: 'water#3c6e82' },
      { kind: 'box', w: 0.95, h: 0.78, d: 0.95, x: -2.45, y: 0.45, z: 3.2, mat: 'rubble#989083' },
      { kind: 'box', w: 0.68, h: 0.16, d: 0.68, x: -2.45, y: 0.88, z: 3.2, mat: 'ember#ff7a24' },
      // Iconic yard musket rack (3 long steel barrels on oak stocks) + painted proof-testing target board!
      { kind: 'box', w: 1.5, h: 0.14, d: 0.32, x: 0.35, y: 0.95, z: 3.55, mat: 'beam#5c432b' },
      { kind: 'cyl', w: 0.08, h: 1.55, d: 0.08, x: -0.1, y: 0.85, z: 3.55, rx: -0.15, mat: 'steel#ccd4dc' },
      { kind: 'cyl', w: 0.08, h: 1.55, d: 0.08, x:  0.35, y: 0.85, z: 3.55, rx: -0.15, mat: 'steel#ccd4dc' },
      { kind: 'cyl', w: 0.08, h: 1.55, d: 0.08, x:  0.8, y: 0.85, z: 3.55, rx: -0.15, mat: 'steel#ccd4dc' },
      { kind: 'cyl', w: 1.05, h: 0.18, d: 1.05, x: 2.85, y: 1.25, z: 3.1, rx: Math.PI * 0.5, mat: 'linen#ede6d6' },
      { kind: 'cyl', w: 0.55, h: 0.22, d: 0.55, x: 2.85, y: 1.25, z: 3.12, rx: Math.PI * 0.5, mat: 'linen#cc3a2e' },
      { kind: 'box', w: 0.16, h: 1.45, d: 0.16, x: 2.85, y: 0.72, z: 3.05, mat: 'beam#5c432b' },
    ];
    if (l >= 3) {
      // L3 annex wing for boring mill
      parts.push(
        { kind: 'box', w: 2.2, h: 2.6, d: 3.2, x: 3.4, y: 1.65, z: -0.6, mat: 'plaster#ded2bc' },
        { kind: 'gable', w: 3.5, h: 1.3, d: 2.5, x: 3.4, y: 3.55, z: -0.6, ry: Math.PI * 0.5, mat: 'tiles#a84f35' },
      );
    }
    result.set(`gunsmith_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // 2. Powder Mill (heavy stone blast-wall mill with slate gable roof, vertical oak waterwheel/millwheel, sulfur heap & iron-hooped powder kegs)
  for (const l of [1, 2, 3] as const) {
    const parts: PartBox[] = [
      // Heavy stone blast foundation & battered retaining wall
      { kind: 'box', w: 6.2, h: 1.45, d: 5.5, x: -0.2, y: 0.725, z: 0, mat: 'rubble#9f998e' },
      // Timber-clad upper millhouse (designed light to vent blasts upward!)
      { kind: 'box', w: 4.9, h: l >= 2 ? 2.85 : 2.35, d: 4.3, x: -0.2, y: l >= 2 ? 2.85 : 2.6, z: -0.15, mat: 'boards#896f52' },
      // Slate pitched gable roof + ridge vents
      { kind: 'gable', w: 4.9, h: 2.05, d: 5.5, x: -0.2, y: l >= 2 ? 5.28 : 4.78, z: -0.15, ry: Math.PI * 0.5, mat: 'shingles#5d6670' },
      { kind: 'box', w: 1.8, h: 0.55, d: 0.85, x: -0.2, y: l >= 2 ? 6.25 : 5.75, z: -0.15, mat: 'boards#6a5238' },
      { kind: 'gable', w: 1.05, h: 0.45, d: 2.05, x: -0.2, y: l >= 2 ? 6.72 : 6.22, z: -0.15, ry: Math.PI * 0.5, mat: 'shingles#4b535c' },
      // Large vertical timber drive wheel mounted on +X stone wall (rotated on Z so wheel stands upright!)
      { kind: 'cyl', w: 2.65, h: 0.48, d: 2.65, x: 2.55, y: 1.85, z: -0.15, rz: Math.PI * 0.5, mat: 'beam#5c4329' },
      { kind: 'cyl', w: 0.42, h: 0.95, d: 0.42, x: 2.45, y: 1.85, z: -0.15, rz: Math.PI * 0.5, mat: 'iron#464a50' },
      // Stone-walled magazine bunker & protective blast berm on -X side
      { kind: 'box', w: 2.05, h: 2.2, d: 2.35, x: -2.95, y: 1.1, z: 1.15, mat: 'ashlar#b8b2a6' },
      { kind: 'gable', w: 2.35, h: 0.85, d: 2.65, x: -2.95, y: 2.6, z: 1.15, mat: 'shingles#525b64' },
      // Iron-bound powder doors, loading platform, stacked black-hooped powder kegs & bright yellow sulfur heap!
      { kind: 'box', w: 1.15, h: 1.85, d: 0.18, x: 0.25, y: 1.72, z: 2.04, mat: 'beam#4a3522' },
      { kind: 'box', w: 2.8, h: 0.32, d: 1.35, x: 0.35, y: 0.55, z: 2.85, mat: 'boards#7d6245' },
      { kind: 'cyl', w: 0.62, h: 0.86, d: 0.62, x: 1.15, y: 1.14, z: 2.95, mat: 'charcoal#363432' },
      { kind: 'cyl', w: 0.66, h: 0.12, d: 0.66, x: 1.15, y: 1.35, z: 2.95, mat: 'linen#c94032' },
      { kind: 'cyl', w: 0.62, h: 0.86, d: 0.62, x: -0.55, y: 1.14, z: 2.95, mat: 'charcoal#363432' },
      { kind: 'cyl', w: 0.66, h: 0.12, d: 0.66, x: -0.55, y: 1.35, z: 2.95, mat: 'linen#c94032' },
      { kind: 'cone', w: 1.35, h: 0.78, d: 1.35, x: 2.55, y: 0.42, z: 2.75, mat: 'straw#e8cf48' },
      { kind: 'cyl', w: 1.35, h: 0.3, d: 1.35, x: -2.2, y: 0.7, z: 3.15, rx: Math.PI * 0.42, mat: 'ashlar#d4cdc0' },
    ];
    if (l >= 3) {
      parts.push({ kind: 'box', w: 1.9, h: 1.95, d: 1.9, x: -2.95, y: 0.98, z: -1.4, mat: 'ashlar#aca69b' });
    }
    result.set(`powderMill_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // 3. Cathedral (fallback for `minimal` preset; `low` and `high` load real Blender cathedral_1/2/3.glb!)
  const cathedralGeo = buildProceduralBuildingGeometry([
    { kind: 'box', w: 7.4, h: 1.0, d: 11.4, x: 0, y: 0.5, z: 0, mat: 'rubble#b5afa4' },
    { kind: 'box', w: 5.6, h: 6.4, d: 9.8, x: 0, y: 4.2, z: -0.2, mat: 'ashlar#dcd6ca' },
    { kind: 'gable', w: 6.0, h: 3.1, d: 10.1, x: 0, y: 8.95, z: -0.2, mat: 'shingles#505b66' },
    { kind: 'box', w: 9.2, h: 5.4, d: 3.6, x: 0, y: 3.7, z: -1.4, mat: 'ashlar#d5cfc2' },
    { kind: 'gable', w: 3.9, h: 2.3, d: 9.5, x: 0, y: 7.55, z: -1.4, ry: Math.PI * 0.5, mat: 'shingles#505b66' },
    { kind: 'box', w: 2.4, h: 10.6, d: 2.4, x: -2.5, y: 5.8, z: 3.6, mat: 'ashlar#e0dad0' },
    { kind: 'box', w: 2.4, h: 10.6, d: 2.4, x: 2.5, y: 5.8, z: 3.6, mat: 'ashlar#e0dad0' },
    { kind: 'cone', w: 2.6, h: 4.6, d: 2.6, x: -2.5, y: 13.4, z: 3.6, mat: 'shingles#47525c' },
    { kind: 'cone', w: 2.6, h: 4.6, d: 2.6, x: 2.5, y: 13.4, z: 3.6, mat: 'shingles#47525c' },
    { kind: 'cone', w: 1.5, h: 5.2, d: 1.5, x: 0, y: 12.2, z: -1.4, mat: 'shingles#3f4a54' },
    { kind: 'cyl', w: 1.8, h: 0.3, d: 1.8, x: 0, y: 5.4, z: 4.75, rx: Math.PI * 0.5, mat: 'glass#38506b' },
    { kind: 'box', w: 2.0, h: 3.0, d: 0.4, x: 0, y: 2.0, z: 4.75, mat: 'beam#4d3826' },
  ]);
  for (const l of [1, 2, 3] as const) result.set(`cathedral_${l}`, cathedralGeo.clone());
  cathedralGeo.dispose();

  // 4. Town Hall (Unique Great Building: Early Modern classical Rathaus with grand steps, pedimented portico, pitched mansard roof, windows & clock belfry!)
  const townHallParts: PartBox[] = [
    // Stepped ashlar terrace & grand front steps (+Z)
    { kind: 'box', w: 10.4, h: 1.05, d: 8.2, x: 0, y: 0.525, z: 0, mat: 'rubble#b4ada2' },
    { kind: 'box', w: 5.6, h: 0.55, d: 1.6, x: 0, y: 0.275, z: 4.6, mat: 'ashlar#cfc8ba' },
    { kind: 'box', w: 5.0, h: 0.35, d: 0.9, x: 0, y: 0.72, z: 4.25, mat: 'ashlar#dad3c5' },
    // Main two-storey Renaissance/Baroque hall + ashlar pilasters & cornice
    { kind: 'box', w: 9.6, h: 5.8, d: 6.8, x: 0, y: 3.95, z: -0.2, mat: 'plaster#efe7d8' },
    { kind: 'box', w: 10.0, h: 0.38, d: 7.2, x: 0, y: 3.7, z: -0.2, mat: 'ashlar#d8d1c2' },
    { kind: 'box', w: 10.1, h: 0.52, d: 7.3, x: 0, y: 6.95, z: -0.2, mat: 'ashlar#d2cbbd' },
    // Tall pitched terracotta roof with side hipped gables
    { kind: 'gable', w: 7.4, h: 2.85, d: 10.0, x: 0, y: 8.62, z: -0.2, ry: Math.PI * 0.5, mat: 'tiles#b0543a' },
    // Pedimented front colonnade portico (+Z)
    { kind: 'box', w: 5.6, h: 0.55, d: 2.2, x: 0, y: 5.35, z: 3.75, mat: 'ashlar#dfd8cb' },
    { kind: 'gable', w: 5.8, h: 1.45, d: 2.35, x: 0, y: 6.35, z: 3.75, mat: 'tiles#a84e35' },
    { kind: 'cyl', w: 0.46, h: 4.15, d: 0.46, x: -2.15, y: 3.08, z: 4.35, mat: 'ashlar#e7e1d4' },
    { kind: 'cyl', w: 0.46, h: 4.15, d: 0.46, x: -0.72, y: 3.08, z: 4.35, mat: 'ashlar#e7e1d4' },
    { kind: 'cyl', w: 0.46, h: 4.15, d: 0.46, x:  0.72, y: 3.08, z: 4.35, mat: 'ashlar#e7e1d4' },
    { kind: 'cyl', w: 0.46, h: 4.15, d: 0.46, x:  2.15, y: 3.08, z: 4.35, mat: 'ashlar#e7e1d4' },
    { kind: 'box', w: 1.9, h: 2.9, d: 0.25, x: 0, y: 2.5, z: 3.22, mat: 'beam#4d3622' },
    // Central civic clock-belfry tower + lantern spire + gilded clock face
    { kind: 'box', w: 2.75, h: 5.2, d: 2.75, x: 0, y: 11.2, z: 0.25, mat: 'ashlar#e2dbd0' },
    { kind: 'box', w: 3.05, h: 0.35, d: 3.05, x: 0, y: 13.85, z: 0.25, mat: 'ashlar#cec6b8' },
    { kind: 'cyl', w: 1.35, h: 0.18, d: 1.35, x: 0, y: 12.1, z: 1.66, rx: Math.PI * 0.5, mat: 'plaster#f5ebd0' },
    { kind: 'cyl', w: 1.35, h: 0.18, d: 1.35, x: 0, y: 12.1, z: -1.16, rx: Math.PI * 0.5, mat: 'plaster#f5ebd0' },
    { kind: 'cone', w: 3.1, h: 3.8, d: 3.1, x: 0, y: 15.85, z: 0.25, mat: 'shingles#45515c' },
  ];
  // Symmetric double rows of tall Baroque windows across front & back facades
  for (const wx of [-3.5, -2.1, 2.1, 3.5]) {
    townHallParts.push(
      { kind: 'box', w: 0.85, h: 1.45, d: 0.16, x: wx, y: 2.45, z: 3.24, mat: 'glass#2c3d4f' },
      { kind: 'box', w: 0.85, h: 1.55, d: 0.16, x: wx, y: 5.25, z: 3.24, mat: 'glass#2c3d4f' },
      { kind: 'box', w: 0.85, h: 1.45, d: 0.16, x: wx, y: 2.45, z: -3.64, mat: 'glass#2c3d4f' },
      { kind: 'box', w: 0.85, h: 1.55, d: 0.16, x: wx, y: 5.25, z: -3.64, mat: 'glass#2c3d4f' },
    );
  }
  const townHallGeo = buildProceduralBuildingGeometry(townHallParts);
  for (const l of [1, 2, 3] as const) result.set(`townHall_${l}`, townHallGeo.clone());
  townHallGeo.dispose();

  // 5. Manufactory (Unique Great Building: 19th-Century brick industrial hall with pitched slate roof, glass clerestory monitor, arched windows, boiler annex & tall banded smokestack!)
  const manufParts: PartBox[] = [
    { kind: 'box', w: 11.2, h: 1.0, d: 7.8, x: 0, y: 0.5, z: 0, mat: 'rubble#9e968b' },
    // Main red-brick factory hall + stone belt course
    { kind: 'box', w: 10.4, h: 5.4, d: 6.8, x: 0.2, y: 3.7, z: 0, mat: 'tiles#9e4835' },
    { kind: 'box', w: 10.65, h: 0.34, d: 7.05, x: 0.2, y: 6.45, z: 0, mat: 'ashlar#bcb5aa' },
    // Pitched slate factory roof + raised glass clerestory skylight monitor
    { kind: 'gable', w: 7.3, h: 2.25, d: 10.7, x: 0.2, y: 7.65, z: 0, ry: Math.PI * 0.5, mat: 'shingles#4c535c' },
    { kind: 'box', w: 8.4, h: 0.95, d: 2.2, x: 0.2, y: 8.65, z: 0, mat: 'glass#344858' },
    { kind: 'gable', w: 2.55, h: 0.78, d: 8.6, x: 0.2, y: 9.48, z: 0, ry: Math.PI * 0.5, mat: 'shingles#3e454e' },
    // Stone boiler house annex (-X) with pitched roof
    { kind: 'box', w: 3.4, h: 3.7, d: 4.8, x: -5.5, y: 2.35, z: -0.5, mat: 'ashlar#aaa298' },
    { kind: 'gable', w: 5.1, h: 1.45, d: 3.7, x: -5.5, y: 4.92, z: -0.5, ry: Math.PI * 0.5, mat: 'shingles#505862' },
    // Towering tapered 19th-century brick smokestack with iron crown & reinforcing bands
    { kind: 'cyl', w: 1.35, h: 13.6, d: 2.05, x: -4.85, y: 6.8, z: -2.25, mat: 'tiles#924030' },
    { kind: 'cyl', w: 1.72, h: 0.45, d: 1.72, x: -4.85, y: 13.55, z: -2.25, mat: 'iron#3d4147' },
    { kind: 'cyl', w: 1.85, h: 0.22, d: 1.85, x: -4.85, y: 9.2, z: -2.25, mat: 'iron#484c52' },
    // Double freight loading doors & iron crane beam (+Z)
    { kind: 'box', w: 2.8, h: 3.1, d: 0.28, x: 0.6, y: 2.05, z: 3.42, mat: 'beam#4a3624' },
    { kind: 'box', w: 3.2, h: 0.28, d: 0.36, x: 0.6, y: 3.72, z: 3.44, mat: 'ashlar#c4bdb2' },
    { kind: 'box', w: 0.24, h: 0.24, d: 1.5, x: 0.6, y: 5.4, z: 3.9, mat: 'iron#42464c' },
  ];
  // Tall industrial multi-bay brick factory windows & buttress piers
  for (const bx of [-3.8, -1.6, 2.8, 4.4]) {
    manufParts.push(
      { kind: 'box', w: 1.15, h: 2.95, d: 0.16, x: bx, y: 3.85, z: 3.42, mat: 'glass#2d3f4e' },
      { kind: 'box', w: 1.15, h: 2.95, d: 0.16, x: bx, y: 3.85, z: -3.42, mat: 'glass#2d3f4e' },
    );
  }
  for (const px of [-4.8, -2.7, -0.5, 1.7, 3.6, 5.2]) {
    manufParts.push(
      { kind: 'box', w: 0.38, h: 5.4, d: 0.32, x: px, y: 3.7, z: 3.46, mat: 'tiles#853a2a' },
      { kind: 'box', w: 0.38, h: 5.4, d: 0.32, x: px, y: 3.7, z: -3.46, mat: 'tiles#853a2a' },
    );
  }
  const manufactoryGeo = buildProceduralBuildingGeometry(manufParts);
  for (const l of [1, 2, 3] as const) result.set(`manufactory_${l}`, manufactoryGeo.clone());
  manufactoryGeo.dispose();

  // 5. Keep (Gród) — 5 distinct progressive architectures growing & modernizing across all 3 Eras (L1..L5)!
  for (const kl of [1, 2, 3, 4, 5] as const) {
    result.set(`keep_${kl}`, buildKeepLevelGeometry(kl));
  }

  // 6. Remaining town & military buildings without external GLB tiers: progressive L1..L3 (and L1..L5 for Gun Foundry)!
  registerTownAndFoundryProgressiveBuildings(result);
}

/**
 * Registers progressive multi-tier architectures for the 7 remaining town & artillery buildings
 * (`market`, `storehouse`, `tavern`, `brewery`, `sawmill`, `well`, and L1..L5 `gunFoundry`)
 * using the shared KTX2 `buildingMaterial` (zero extra textures or GPU pipelines).
 */
function registerTownAndFoundryProgressiveBuildings(result: Map<MarchlandBuildingLevelKey, BufferGeometry>): void {
  // --- MARKET (L1: twin stalls -> L2: 3-stall cobbled square + cross -> L3: arcaded stone guild hall + stalls) ---
  for (const l of [1, 2, 3] as const) {
    const parts: PartBox[] = [
      // Cobbled market square pad
      { kind: 'box', w: 7.4 + l * 0.7, h: 0.45, d: 6.4 + l * 0.6, x: 0, y: 0.08, z: 0, mat: 'cobble#b5aea2' },
    ];
    if (l === 1) {
      // Twin timber stalls with striped linen awnings + crates
      for (const sx of [-1.9, 1.9]) {
        const cloth = sx < 0 ? 'linen#c9523c' : 'linen#3e6aa8';
        parts.push(
          { kind: 'box', w: 2.6, h: 0.95, d: 1.4, x: sx, y: 0.78, z: -0.6, mat: 'boards#8c6b47' },
          { kind: 'box', w: 0.16, h: 2.35, d: 0.16, x: sx - 1.15, y: 1.5, z: -1.15, mat: 'beam#5c432b' },
          { kind: 'box', w: 0.16, h: 2.35, d: 0.16, x: sx + 1.15, y: 1.5, z: -1.15, mat: 'beam#5c432b' },
          { kind: 'box', w: 0.16, h: 2.05, d: 0.16, x: sx - 1.15, y: 1.35, z: 0.05, mat: 'beam#5c432b' },
          { kind: 'box', w: 0.16, h: 2.05, d: 0.16, x: sx + 1.15, y: 1.35, z: 0.05, mat: 'beam#5c432b' },
          { kind: 'box', w: 2.9, h: 0.14, d: 1.85, x: sx, y: 2.55, z: -0.55, rx: 0.22, mat: cloth },
          { kind: 'box', w: 0.65, h: 0.55, d: 0.65, x: sx - 0.5, y: 1.5, z: -0.55, mat: 'sack#c8b07e' },
          { kind: 'cyl', w: 0.62, h: 0.82, d: 0.62, x: sx + 0.8, y: 0.72, z: 0.75, mat: 'boards#6d4d2e' },
        );
      }
      parts.push({ kind: 'box', w: 1.3, h: 0.5, d: 1.1, x: 0, y: 0.55, z: 1.5, mat: 'boards#7d5e3b' });
    } else if (l === 2) {
      // Three stalls around a central stone market cross
      const stalls: readonly [number, number, number, string][] = [
        [-2.5, -1.2, 0.0, 'linen#c9523c'],
        [2.5, -1.2, 0.0, 'linen#3e6aa8'],
        [0.0, -2.1, 0.0, 'linen#d4a644'],
      ];
      for (const [sx, sz, _ry, cloth] of stalls) {
        parts.push(
          { kind: 'box', w: 2.4, h: 1.0, d: 1.45, x: sx, y: 0.8, z: sz, mat: 'boards#896844' },
          { kind: 'box', w: 0.16, h: 2.45, d: 0.16, x: sx - 1.08, y: 1.55, z: sz - 0.6, mat: 'beam#573f28' },
          { kind: 'box', w: 0.16, h: 2.45, d: 0.16, x: sx + 1.08, y: 1.55, z: sz - 0.6, mat: 'beam#573f28' },
          { kind: 'box', w: 0.16, h: 2.15, d: 0.16, x: sx - 1.08, y: 1.4, z: sz + 0.6, mat: 'beam#573f28' },
          { kind: 'box', w: 0.16, h: 2.15, d: 0.16, x: sx + 1.08, y: 1.4, z: sz + 0.6, mat: 'beam#573f28' },
          { kind: 'box', w: 2.75, h: 0.16, d: 1.9, x: sx, y: 2.65, z: sz, rx: 0.20, mat: cloth },
          { kind: 'box', w: 0.72, h: 0.55, d: 0.65, x: sx - 0.35, y: 1.55, z: sz, mat: 'sack#cbb584' },
        );
      }
      // Central stone market cross & timber trade shelter
      parts.push(
        { kind: 'box', w: 1.6, h: 0.65, d: 1.6, x: 0, y: 0.6, z: 1.25, mat: 'ashlar#c4bdb0' },
        { kind: 'cyl', w: 0.36, h: 2.9, d: 0.36, x: 0, y: 2.25, z: 1.25, mat: 'ashlar#d2cbc0' },
        { kind: 'box', w: 0.95, h: 0.24, d: 0.24, x: 0, y: 3.35, z: 1.25, mat: 'ashlar#d2cbc0' },
        { kind: 'cyl', w: 0.7, h: 0.9, d: 0.7, x: -2.6, y: 0.75, z: 1.6, mat: 'boards#6a4a2c' },
        { kind: 'cyl', w: 0.7, h: 0.9, d: 0.7, x: 2.6, y: 0.75, z: 1.6, mat: 'boards#6a4a2c' },
      );
    } else {
      // L3: Arcaded stone guild market hall + flanking colorful awning stalls + stone cross
      parts.push(
        { kind: 'box', w: 6.4, h: 2.2, d: 3.6, x: 0, y: 1.4, z: -1.65, mat: 'ashlar#d2cabe' },
        { kind: 'box', w: 6.8, h: 2.0, d: 3.9, x: 0, y: 3.45, z: -1.65, mat: 'plaster#e8dfd0' },
        { kind: 'box', w: 6.9, h: 0.22, d: 4.0, x: 0, y: 2.5, z: -1.65, mat: 'beam#573e27' },
        { kind: 'gable', w: 4.4, h: 2.4, d: 7.4, x: 0, y: 5.65, z: -1.65, ry: Math.PI * 0.5, mat: 'tiles#b85c3e' },
        // Small guild bell-lantern on ridge
        { kind: 'box', w: 1.0, h: 1.1, d: 1.0, x: 0, y: 7.1, z: -1.65, mat: 'beam#5a422b' },
        { kind: 'spire', w: 1.3, h: 1.35, d: 1.3, x: 0, y: 8.25, z: -1.65, mat: 'shingles#4a5158' },
      );
      // Arched bays along hall front
      for (const ax of [-2.0, 0, 2.0]) {
        parts.push(
          { kind: 'box', w: 1.35, h: 1.75, d: 0.22, x: ax, y: 1.25, z: 0.16, mat: 'beam#412e1d' },
          { kind: 'box', w: 0.85, h: 1.05, d: 0.16, x: ax, y: 3.55, z: 0.32, mat: 'glass#2c3a46' },
        );
      }
      // Twin front plaza awning stalls
      for (const sx of [-2.85, 2.85]) {
        const cloth = sx < 0 ? 'linen#c9523c' : 'linen#3a66a6';
        parts.push(
          { kind: 'box', w: 2.2, h: 0.95, d: 1.3, x: sx, y: 0.78, z: 1.9, mat: 'boards#876642' },
          { kind: 'box', w: 2.5, h: 0.15, d: 1.7, x: sx, y: 2.35, z: 1.9, rx: 0.2, mat: cloth },
          { kind: 'box', w: 0.15, h: 2.1, d: 0.15, x: sx - 0.95, y: 1.35, z: 1.4, mat: 'beam#543c25' },
          { kind: 'box', w: 0.15, h: 2.1, d: 0.15, x: sx + 0.95, y: 1.35, z: 1.4, mat: 'beam#543c25' },
        );
      }
      parts.push(
        { kind: 'box', w: 1.5, h: 0.65, d: 1.5, x: 0, y: 0.6, z: 2.1, mat: 'ashlar#c4bdb0' },
        { kind: 'cyl', w: 0.34, h: 2.8, d: 0.34, x: 0, y: 2.2, z: 2.1, mat: 'ashlar#d6cfc4' },
        { kind: 'box', w: 0.92, h: 0.22, d: 0.22, x: 0, y: 3.3, z: 2.1, mat: 'ashlar#d6cfc4' },
      );
    }
    result.set(`market_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- STOREHOUSE (L1: timber granary barn -> L2: 2-story half-timber warehouse + hoist -> L3: stone royal granary) ---
  for (const l of [1, 2, 3] as const) {
    const w = 5.4 + l * 0.9;
    const d = 4.6 + l * 0.7;
    const h = l === 1 ? 2.9 : l === 2 ? 4.1 : 5.0;
    const roofMat = l === 1 ? 'thatch#cbb784' : l === 2 ? 'shingles#605950' : 'tiles#b65b3e';
    const wallMat = l === 1 ? 'boards#8c6b48' : l === 2 ? 'plaster#e3dac9' : 'ashlar#cdc5b8';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.7, h: 1.0, d: d + 0.7, x: 0, y: 0.25, z: 0, mat: 'rubble#9b9386' },
      { kind: 'box', w, h, d, x: 0, y: 0.75 + h * 0.5, z: 0, mat: wallMat },
      { kind: 'gable', w: d + 0.8, h: 2.2 + l * 0.45, d: w + 0.9, x: 0, y: 0.75 + h + (2.2 + l * 0.45) * 0.5, z: 0, ry: Math.PI * 0.5, mat: roofMat },
      // Wide double freight doors (+Z)
      { kind: 'box', w: 2.1 + l * 0.2, h: 2.15, d: 0.26, x: 0, y: 1.82, z: d * 0.5 + 0.06, mat: 'beam#4d3622' },
      // Timber belt / lintel
      { kind: 'box', w: w + 0.2, h: 0.22, d: d + 0.2, x: 0, y: 0.75 + h, z: 0, mat: 'beam#573e26' },
      // Outdoor barrels & timber crates by loading yard
      { kind: 'cyl', w: 0.65, h: 0.85, d: 0.65, x: -w * 0.36, y: 0.88, z: d * 0.5 + 0.55, mat: 'boards#6d4e30' },
      { kind: 'cyl', w: 0.65, h: 0.85, d: 0.65, x: -w * 0.36 + 0.72, y: 0.88, z: d * 0.5 + 0.55, mat: 'boards#745436' },
      { kind: 'box', w: 0.95, h: 0.8, d: 0.95, x: w * 0.34, y: 0.88, z: d * 0.5 + 0.6, mat: 'boards#8c6b45' },
    ];
    if (l >= 2) {
      // Projecting upper-floor hoist gable & iron pulley beam
      parts.push(
        { kind: 'box', w: w + 0.2, h: 0.22, d: d + 0.2, x: 0, y: 3.1, z: 0, mat: 'beam#573e26' },
        { kind: 'box', w: 1.4, h: 1.5, d: 0.24, x: 0, y: 3.9, z: d * 0.5 + 0.06, mat: 'boards#5b412a' },
        { kind: 'box', w: 0.22, h: 0.22, d: 1.6, x: 0, y: 0.75 + h + 0.75, z: d * 0.5 + 0.65, mat: 'beam#4a3320' },
      );
    }
    if (l === 3) {
      // Corner stone buttresses & twin hoist cranes
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          parts.push({ kind: 'box', w: 0.55, h: h + 0.4, d: 0.55, x: sx * (w * 0.5 + 0.08), y: 0.75 + h * 0.5, z: sz * (d * 0.5 + 0.08), mat: 'ashlar#b2aa9e' });
        }
      }
      parts.push(
        { kind: 'box', w: 2.9, h: 0.3, d: 0.35, x: 0, y: 3.05, z: d * 0.5 + 0.1, mat: 'ashlar#b8b0a3' },
        { kind: 'box', w: 0.9, h: 0.95, d: 0.16, x: -2.1, y: 4.3, z: d * 0.5 + 0.04, mat: 'glass#2c3842' },
        { kind: 'box', w: 0.9, h: 0.95, d: 0.16, x: 2.1, y: 4.3, z: d * 0.5 + 0.04, mat: 'glass#2c3842' },
      );
    }
    result.set(`storehouse_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- TAVERN (L1: thatched alehouse -> L2: 2-story overhanging timber inn -> L3: grand stone-and-timber guild tavern) ---
  for (const l of [1, 2, 3] as const) {
    const w = 5.4 + l * 0.85;
    const d = 4.4 + l * 0.65;
    const roofMat = l === 1 ? 'thatch#cbb682' : l === 2 ? 'shingles#5f584f' : 'tiles#b5593c';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.7, h: 0.95, d: d + 0.7, x: 0, y: 0.25, z: 0, mat: 'rubble#9a9285' },
      { kind: 'box', w, h: 2.6, d, x: 0, y: 2.0, z: 0, mat: l === 3 ? 'ashlar#ccc4b8' : 'plaster#e5dccb' },
      // Chimney
      { kind: 'box', w: 0.95, h: 4.8 + l * 1.1, d: 0.95, x: w * 0.36, y: 2.5 + l * 0.55, z: -d * 0.25, mat: 'rubble#8d857b' },
      // Entrance door & hanging sign beam (+Z)
      { kind: 'box', w: 1.3, h: 2.05, d: 0.24, x: 0, y: 1.72, z: d * 0.5 + 0.05, mat: 'boards#523822' },
      { kind: 'box', w: 0.16, h: 0.16, d: 1.25, x: 1.45, y: 2.95, z: d * 0.5 + 0.55, mat: 'iron#43474d' },
      { kind: 'box', w: 0.12, h: 0.65, d: 0.72, x: 1.45, y: 2.55, z: d * 0.5 + 0.95, mat: 'boards#946b3e' },
      // Ale barrels & bench outside
      { kind: 'cyl', w: 0.62, h: 0.82, d: 0.62, x: -w * 0.35, y: 0.82, z: d * 0.5 + 0.5, mat: 'boards#6d4c2e' },
      { kind: 'box', w: 1.6, h: 0.45, d: 0.55, x: -1.65, y: 0.7, z: d * 0.5 + 0.8, mat: 'boards#7d5c3a' },
    ];
    if (l === 1) {
      parts.push(
        { kind: 'gable', w: d + 0.9, h: 2.5, d: w + 0.9, x: 0, y: 4.55, z: 0, ry: Math.PI * 0.5, mat: roofMat },
        { kind: 'box', w: 0.85, h: 0.9, d: 0.16, x: -1.65, y: 2.1, z: d * 0.5 + 0.04, mat: 'ember#d68838' },
        { kind: 'box', w: 0.85, h: 0.9, d: 0.16, x: 1.65, y: 2.1, z: d * 0.5 + 0.04, mat: 'ember#d68838' },
      );
    } else {
      // Jetted second floor overhang + warm tavern windows
      const h2 = l === 2 ? 2.2 : 2.5;
      parts.push(
        { kind: 'box', w: w + 0.5, h: h2, d: d + 0.5, x: 0, y: 3.3 + h2 * 0.5, z: 0, mat: 'plaster#ece3d2' },
        { kind: 'box', w: w + 0.6, h: 0.24, d: d + 0.6, x: 0, y: 3.3, z: 0, mat: 'beam#573e27' },
        { kind: 'box', w: w + 0.6, h: 0.24, d: d + 0.6, x: 0, y: 3.3 + h2, z: 0, mat: 'beam#573e27' },
        { kind: 'gable', w: d + 1.2, h: 2.7 + (l - 2) * 0.4, d: w + 1.2, x: 0, y: 3.3 + h2 + (2.7 + (l - 2) * 0.4) * 0.5, z: 0, ry: Math.PI * 0.5, mat: roofMat },
      );
      for (const wx of [-2.1, 2.1]) {
        parts.push(
          { kind: 'box', w: 0.9, h: 0.95, d: 0.16, x: wx, y: 2.1, z: d * 0.5 + 0.04, mat: 'ember#dc903c' },
          { kind: 'box', w: 0.9, h: 1.0, d: 0.16, x: wx, y: 4.4, z: (d + 0.5) * 0.5 + 0.04, mat: 'ember#dc903c' },
        );
      }
      if (l === 3) {
        // Side gable cross-wing & covered entrance porch
        parts.push(
          { kind: 'box', w: 2.4, h: 2.2, d: 1.3, x: 0, y: 1.8, z: d * 0.5 + 0.6, mat: 'beam#584028' },
          { kind: 'gable', w: 2.8, h: 1.0, d: 1.7, x: 0, y: 3.35, z: d * 0.5 + 0.65, mat: roofMat },
          { kind: 'gable', w: 3.0, h: 2.0, d: 2.8, x: -w * 0.25, y: 5.8, z: d * 0.38, mat: roofMat },
        );
      }
    }
    result.set(`tavern_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- BREWERY (L1: timber brewhouse + vat -> L2: half-timber malt-kiln -> L3: stone monastic brewery + copper vats) ---
  for (const l of [1, 2, 3] as const) {
    const w = 5.0 + l * 0.75;
    const d = 4.2 + l * 0.55;
    const h = 2.8 + l * 0.55;
    const roofMat = l === 1 ? 'thatch#cbb682' : l === 2 ? 'shingles#5d564d' : 'tiles#b45a3d';
    const wallMat = l === 1 ? 'boards#876746' : l === 2 ? 'plaster#e3dac9' : 'ashlar#cbc3b7';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.6, h: 0.9, d: d + 0.6, x: 0, y: 0.25, z: 0, mat: 'rubble#989083' },
      { kind: 'box', w, h, d, x: -0.35, y: 0.7 + h * 0.5, z: 0, mat: wallMat },
      { kind: 'gable', w: d + 0.8, h: 2.2 + l * 0.35, d: w + 0.8, x: -0.35, y: 0.7 + h + (2.2 + l * 0.35) * 0.5, z: 0, ry: Math.PI * 0.5, mat: roofMat },
      // Boil-kettle chimney
      { kind: 'box', w: 0.9, h: 5.0 + l * 0.9, d: 0.9, x: -w * 0.35, y: 2.6 + l * 0.45, z: -d * 0.25, mat: 'rubble#8c847a' },
      // Outdoor wooden mash tun vat (+X side) & kegs
      { kind: 'cyl', w: 1.65 + l * 0.15, h: 1.45, d: 1.65 + l * 0.15, x: w * 0.5 + 0.55, y: 1.15, z: -0.3, mat: 'boards#735232' },
      { kind: 'cyl', w: 1.72 + l * 0.15, h: 0.14, d: 1.72 + l * 0.15, x: w * 0.5 + 0.55, y: 1.55, z: -0.3, mat: 'iron#42464c' },
      { kind: 'cyl', w: 0.62, h: 0.82, d: 0.62, x: w * 0.5 + 0.35, y: 0.82, z: 1.1, mat: 'boards#6a4a2c' },
      { kind: 'cyl', w: 0.62, h: 0.82, d: 0.62, x: w * 0.5 + 1.05, y: 0.82, z: 1.1, mat: 'boards#785636' },
      { kind: 'box', w: 1.35, h: 2.05, d: 0.24, x: -0.35, y: 1.72, z: d * 0.5 + 0.05, mat: 'boards#523822' },
    ];
    if (l >= 2) {
      // Malt-kiln roof ventilator cupola
      parts.push(
        { kind: 'box', w: 1.45, h: 1.35, d: 1.45, x: 0.5, y: 0.7 + h + 2.3 + l * 0.35, z: 0, mat: 'boards#6b4e32' },
        { kind: 'spire', w: 1.85, h: 1.35, d: 1.85, x: 0.5, y: 0.7 + h + 3.6 + l * 0.35, z: 0, mat: roofMat },
      );
    }
    if (l === 3) {
      // Second gleaming copper-domed brew kettle & timber vat canopy
      parts.push(
        { kind: 'dome', w: 1.8, h: 0.9, d: 1.8, x: w * 0.5 + 0.55, y: 1.9, z: -0.3, mat: 'tiles#b96c3e' },
        { kind: 'box', w: 0.9, h: 0.95, d: 0.16, x: -2.0, y: 2.6, z: d * 0.5 + 0.04, mat: 'glass#2c3842' },
        { kind: 'box', w: 0.9, h: 0.95, d: 0.16, x: 1.3, y: 2.6, z: d * 0.5 + 0.04, mat: 'glass#2c3842' },
      );
    }
    result.set(`brewery_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- SAWMILL (L1: open timber saw-shed + logs -> L2: half-timber saw-pit + plank stacks -> L3: stone-base timber mill + flywheel) ---
  for (const l of [1, 2, 3] as const) {
    const w = 5.8 + l * 0.75;
    const d = 4.4 + l * 0.55;
    const roofMat = l === 1 ? 'shingles#685e50' : l === 2 ? 'shingles#564f47' : 'tiles#b35a3c';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.8, h: 0.55, d: d + 0.8, x: 0, y: 0.12, z: 0, mat: 'dirt#8f7a64' },
      // Stacked raw logs on left (-X) and sawn planks on right (+X)
      { kind: 'cyl', w: 0.52, h: 3.0, d: 0.52, x: -w * 0.42, y: 0.65, z: 1.25, rx: Math.PI * 0.5, mat: 'bark#6d5137' },
      { kind: 'cyl', w: 0.52, h: 3.0, d: 0.52, x: -w * 0.42 + 0.55, y: 0.65, z: 1.25, rx: Math.PI * 0.5, mat: 'bark#75573c' },
      { kind: 'cyl', w: 0.48, h: 3.0, d: 0.48, x: -w * 0.42 + 0.27, y: 1.08, z: 1.25, rx: Math.PI * 0.5, mat: 'bark#684d34' },
      { kind: 'box', w: 1.65, h: 0.65 + l * 0.18, d: 2.6, x: w * 0.36, y: 0.72 + l * 0.09, z: 0.9, mat: 'boards#b99564' },
    ];
    if (l === 1) {
      // Open-sided timber saw shed on 6 oak posts + saw trestle
      for (const px of [-2.4, 0, 2.4]) {
        for (const pz of [-1.8, 0.2]) {
          parts.push({ kind: 'box', w: 0.26, h: 2.9, d: 0.26, x: px, y: 1.7, z: pz, mat: 'beam#5c432b' });
        }
      }
      parts.push(
        { kind: 'gable', w: 3.1, h: 1.6, d: 5.6, x: 0, y: 3.9, z: -0.8, ry: Math.PI * 0.5, mat: roofMat },
        { kind: 'box', w: 2.6, h: 0.28, d: 0.55, x: 0, y: 1.25, z: -0.8, mat: 'boards#a88555' },
        { kind: 'box', w: 0.14, h: 1.35, d: 0.22, x: 0, y: 1.55, z: -0.8, mat: 'iron#6f747b' },
      );
    } else {
      const h = l === 2 ? 3.2 : 4.0;
      const wallMat = l === 2 ? 'boards#8c6b48' : 'plaster#e3dac9';
      parts.push(
        { kind: 'box', w: w * 0.76, h, d: d * 0.65, x: -0.4, y: 0.4 + h * 0.5, z: -0.75, mat: wallMat },
        { kind: 'gable', w: d * 0.65 + 0.9, h: 2.1 + (l - 2) * 0.4, d: w * 0.76 + 0.9, x: -0.4, y: 0.4 + h + (2.1 + (l - 2) * 0.4) * 0.5, z: -0.75, ry: Math.PI * 0.5, mat: roofMat },
        // Timber saw-frame lean-to canopy on front
        { kind: 'box', w: 0.24, h: 2.7, d: 0.24, x: -2.4, y: 1.65, z: 1.4, mat: 'beam#573f28' },
        { kind: 'box', w: 0.24, h: 2.7, d: 0.24, x: 1.6, y: 1.65, z: 1.4, mat: 'beam#573f28' },
        { kind: 'box', w: 4.5, h: 0.18, d: 2.0, x: -0.4, y: 3.05, z: 0.95, rx: 0.22, mat: roofMat },
      );
      if (l === 3) {
        // Stone plinth + big side wooden flywheel drive
        parts.push(
          { kind: 'box', w: w * 0.76 + 0.5, h: 1.4, d: d * 0.65 + 0.5, x: -0.4, y: 0.85, z: -0.75, mat: 'rubble#989083' },
          { kind: 'cyl', w: 2.6, h: 0.42, d: 2.6, x: -w * 0.38 - 0.68, y: 1.9, z: -0.75, rz: Math.PI * 0.5, mat: 'beam#5c4228' },
          { kind: 'cyl', w: 2.72, h: 0.18, d: 2.72, x: -w * 0.38 - 0.68, y: 1.9, z: -0.75, rz: Math.PI * 0.5, mat: 'iron#44484e' },
        );
      }
    }
    result.set(`sawmill_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- WELL (L1: rustic stone wellhead + windlass -> L2: shingled canopy well -> L3: ornate domed stone pavilion fountain) ---
  for (const l of [1, 2, 3] as const) {
    const parts: PartBox[] = [
      { kind: 'cyl', w: 2.2 + l * 0.35, h: 0.36, d: 2.2 + l * 0.35, x: 0, y: 0.12, z: 0, mat: 'cobble#b0a89c' },
      { kind: 'cyl', w: 1.45 + l * 0.12, h: 1.05, d: 1.45 + l * 0.12, x: 0, y: 0.78, z: 0, mat: l === 1 ? 'rubble#9f978a' : 'ashlar#cfc8bc' },
      { kind: 'cyl', w: 1.12 + l * 0.08, h: 0.25, d: 1.12 + l * 0.08, x: 0, y: 1.22, z: 0, mat: 'water#2d4d58' },
    ];
    if (l === 1) {
      parts.push(
        { kind: 'box', w: 0.18, h: 2.1, d: 0.18, x: -0.78, y: 1.75, z: 0, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.18, h: 2.1, d: 0.18, x: 0.78, y: 1.75, z: 0, mat: 'beam#5c432b' },
        { kind: 'cyl', w: 0.22, h: 1.7, d: 0.22, x: 0, y: 2.15, z: 0, rz: Math.PI * 0.5, mat: 'boards#7d5c3b' },
        { kind: 'box', w: 1.9, h: 0.16, d: 0.24, x: 0, y: 2.8, z: 0, mat: 'beam#523a24' },
        { kind: 'cyl', w: 0.38, h: 0.44, d: 0.38, x: 0.95, y: 0.52, z: 0.65, mat: 'boards#7d5a38' },
      );
    } else if (l === 2) {
      parts.push(
        { kind: 'box', w: 0.2, h: 2.45, d: 0.2, x: -0.85, y: 1.95, z: 0, mat: 'beam#553d26' },
        { kind: 'box', w: 0.2, h: 2.45, d: 0.2, x: 0.85, y: 1.95, z: 0, mat: 'beam#553d26' },
        { kind: 'cyl', w: 0.24, h: 1.85, d: 0.24, x: 0, y: 2.2, z: 0, rz: Math.PI * 0.5, mat: 'boards#7c5c3a' },
        { kind: 'gable', w: 1.95, h: 1.25, d: 2.35, x: 0, y: 3.65, z: 0, ry: Math.PI * 0.5, mat: 'shingles#5d564d' },
      );
    } else {
      // L3: 4-column carved ashlar pavilion with verdigris copper dome
      for (const [cx, cz] of [[-0.85, -0.85], [0.85, -0.85], [-0.85, 0.85], [0.85, 0.85]] as const) {
        parts.push({ kind: 'cyl', w: 0.26, h: 2.6, d: 0.26, x: cx, y: 2.05, z: cz, mat: 'ashlar#dbd4c8' });
      }
      parts.push(
        { kind: 'cyl', w: 2.45, h: 0.32, d: 2.45, x: 0, y: 3.45, z: 0, mat: 'ashlar#d2cabe' },
        { kind: 'dome', w: 2.25, h: 1.35, d: 2.25, x: 0, y: 3.6, z: 0, mat: 'shingles#4a6864' },
        { kind: 'spire', w: 0.35, h: 0.75, d: 0.35, x: 0, y: 5.15, z: 0, mat: 'tiles#c99c3c' },
      );
    }
    result.set(`well_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- GUN FOUNDRY / LUDWISARNIA (L1..L5 progressive evolution from medieval bronze forge to Era 3 imperial ordnance works!) ---
  for (const l of [1, 2, 3, 4, 5] as const) {
    const w = 6.2 + l * 0.7;
    const d = 5.0 + l * 0.5;
    const h = 3.2 + l * 0.45;
    const wallMat = l <= 2 ? 'rubble#989083' : l === 3 ? 'ashlar#c9c1b5' : l === 4 ? 'tiles#a9573f' : 'tiles#934635';
    const roofMat = l <= 2 ? 'shingles#565048' : l <= 4 ? 'tiles#9f4a34' : 'shingles#434b54';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.9, h: 1.05, d: d + 0.9, x: 0, y: 0.25, z: 0, mat: 'rubble#857e73' },
      { kind: 'box', w, h, d, x: 0, y: 0.78 + h * 0.5, z: 0, mat: wallMat },
      { kind: 'gable', w: d + 0.9, h: 2.2 + l * 0.22, d: w + 0.9, x: 0, y: 0.78 + h + (2.2 + l * 0.22) * 0.5, z: 0, ry: Math.PI * 0.5, mat: roofMat },
      // Tall foundry smelting chimney (-X, -Z) with iron banding
      { kind: 'box', w: 1.35 + l * 0.08, h: 6.8 + l * 1.15, d: 1.35 + l * 0.08, x: -w * 0.38, y: 3.4 + l * 0.58, z: -d * 0.32, mat: l >= 4 ? 'tiles#8e3d2b' : 'rubble#7e776d' },
      { kind: 'box', w: 1.62 + l * 0.08, h: 0.32, d: 1.62 + l * 0.08, x: -w * 0.38, y: 6.9 + l * 1.15, z: -d * 0.32, mat: 'iron#3e4248' },
      // Glowing casting furnace mouth & heavy arched double foundry doors (+Z)
      { kind: 'box', w: 2.35, h: 2.45, d: 0.28, x: 0.5, y: 2.0, z: d * 0.5 + 0.06, mat: 'beam#453120' },
      { kind: 'box', w: 1.15, h: 1.15, d: 0.22, x: -w * 0.28, y: 1.65, z: d * 0.5 + 0.05, mat: 'ember#ea6a22' },
      // Cast bronze/iron cannon barrel resting on timber cradle in the yard (+Z)
      { kind: 'cyl', w: 0.34, h: 1.9, d: 0.34, x: 2.1, y: 0.92, z: d * 0.5 + 0.85, rz: Math.PI * 0.5, mat: l >= 4 ? 'iron#464a52' : 'tiles#9d7a3c' },
      { kind: 'box', w: 1.1, h: 0.52, d: 0.62, x: 2.1, y: 0.55, z: d * 0.5 + 0.85, mat: 'beam#573e26' },
      // Pyramid of iron cannonballs
      { kind: 'box', w: 0.85, h: 0.42, d: 0.85, x: -1.8, y: 0.5, z: d * 0.5 + 0.78, mat: 'iron#32353a' },
    ];
    if (l >= 2) {
      // Twin smelting stack + timber hoist crane over casting yard
      parts.push(
        { kind: 'box', w: 1.15, h: 5.8 + l * 0.85, d: 1.15, x: w * 0.38, y: 2.9 + l * 0.42, z: -d * 0.32, mat: l >= 4 ? 'tiles#8e3d2b' : 'rubble#7e776d' },
        { kind: 'box', w: 0.26, h: 0.26, d: 1.75, x: 0.5, y: 0.78 + h - 0.15, z: d * 0.5 + 0.82, mat: 'iron#40444a' },
      );
    }
    if (l >= 4) {
      // Era 2-3 Royal/Imperial Foundry: tall arched industrial windows, brick piers & ridge skylight monitor
      parts.push(
        { kind: 'box', w: w * 0.65, h: 1.05, d: 1.55, x: 0, y: 0.78 + h + 2.2 + l * 0.22, z: 0, mat: 'glass#2c3f4e' },
        { kind: 'box', w: w * 0.7, h: 0.28, d: 1.85, x: 0, y: 0.78 + h + 2.8 + l * 0.22, z: 0, mat: roofMat },
      );
      for (const wx of [-2.4, -0.8, 2.4]) {
        parts.push({ kind: 'box', w: 0.95, h: 2.0, d: 0.16, x: wx, y: 3.1, z: d * 0.5 + 0.04, mat: 'glass#2a3a48' });
      }
    }
    if (l === 5) {
      // Era 3 towering cylindrical banded factory smokestack
      parts.push(
        { kind: 'cyl', w: 1.5, h: 13.4, d: 1.5, x: -w * 0.44, y: 6.7, z: -d * 0.38, mat: 'tiles#8c3b2a' },
        { kind: 'cyl', w: 1.7, h: 0.42, d: 1.7, x: -w * 0.44, y: 13.45, z: -d * 0.38, mat: 'iron#3d4147' },
        { kind: 'cyl', w: 1.62, h: 0.2, d: 1.62, x: -w * 0.44, y: 9.6, z: -d * 0.38, mat: 'iron#4a4e54' },
      );
    }
    result.set(`gunFoundry_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- CHAPEL / KAPLICA (L1: timber wayside chapel -> L2: stone parish chapel + belfry -> L3: Gothic stone church + rose window & copper spire) ---
  for (const l of [1, 2, 3] as const) {
    const w = 4.2 + l * 0.7;
    const d = 6.2 + l * 1.1;
    const h = 3.2 + l * 0.75;
    const wallMat = l === 1 ? 'plaster#e3dac9' : l === 2 ? 'ashlar#d1c9bd' : 'ashlar#dad3c7';
    const roofMat = l === 1 ? 'shingles#5d564d' : l === 2 ? 'tiles#b0583c' : 'shingles#47525c';
    const parts: PartBox[] = [
      // Stepped stone foundation plinth & forecourt steps (+Z)
      { kind: 'box', w: w + 1.0, h: 1.0, d: d + 1.0, x: 0, y: 0.25, z: 0, mat: 'rubble#989083' },
      { kind: 'box', w: 2.6, h: 0.45, d: 1.4, x: 0, y: 0.15, z: d * 0.5 + 0.7, mat: 'ashlar#c4bdb0' },
      // Main nave body (ridge along Z)
      { kind: 'box', w, h, d, x: 0, y: 0.75 + h * 0.5, z: 0, mat: wallMat },
      { kind: 'gable', w: w + 0.85, h: 2.3 + l * 0.45, d: d + 0.85, x: 0, y: 0.75 + h + (2.3 + l * 0.45) * 0.5, z: 0, mat: roofMat },
      // Arched oak entrance portal (+Z)
      { kind: 'box', w: 1.55 + l * 0.15, h: 2.35, d: 0.3, x: 0, y: 1.92, z: d * 0.5 + 0.06, mat: 'beam#4b3420' },
      // Semi-circular rear apse (-Z)
      { kind: 'cyl', w: w * 0.68, h: h * 0.82, d: w * 0.68, x: 0, y: 0.75 + h * 0.41, z: -d * 0.5, mat: wallMat },
      { kind: 'cone', w: w * 0.74, h: 1.65 + l * 0.2, d: w * 0.74, x: 0, y: 0.75 + h * 0.82 + (1.65 + l * 0.2) * 0.5, z: -d * 0.5, mat: roofMat },
    ];
    if (l === 1) {
      // Wooden timber framing + modest ridge bell-cote & timber cross
      parts.push(
        { kind: 'box', w: w + 0.18, h: 0.22, d: d + 0.18, x: 0, y: 0.75 + h, z: 0, mat: 'beam#573e26' },
        { kind: 'box', w: 1.15, h: 1.35, d: 1.15, x: 0, y: 0.75 + h + 2.8, z: d * 0.22, mat: 'boards#6d4f32' },
        { kind: 'spire', w: 1.55, h: 1.75, d: 1.55, x: 0, y: 0.75 + h + 4.3, z: d * 0.22, mat: roofMat },
        // Timber cross on ridge
        { kind: 'box', w: 0.14, h: 1.05, d: 0.14, x: 0, y: 0.75 + h + 5.45, z: d * 0.22, mat: 'beam#4a3522' },
        { kind: 'box', w: 0.62, h: 0.14, d: 0.14, x: 0, y: 0.75 + h + 5.65, z: d * 0.22, mat: 'beam#4a3522' },
      );
      for (const sz of [-1.5, 1.5]) {
        parts.push(
          { kind: 'box', w: 0.16, h: 1.3, d: 0.65, x: -w * 0.5 - 0.04, y: 2.6, z: sz, mat: 'glass#2c3c4c' },
          { kind: 'box', w: 0.16, h: 1.3, d: 0.65, x: w * 0.5 + 0.04, y: 2.6, z: sz, mat: 'glass#2c3c4c' },
        );
      }
    } else {
      // L2 & L3: Rising front stone belfry tower + pointed spire + gilt cross + stained-glass lancets
      const tw = l === 2 ? 2.4 : 2.9;
      const th = l === 2 ? 8.2 : 10.6;
      const spireH = l === 2 ? 3.8 : 5.2;
      const spireMat = l === 2 ? 'shingles#4a5057' : 'shingles#466863';
      parts.push(
        { kind: 'box', w: tw, h: th, d: tw, x: 0, y: 0.75 + th * 0.5, z: d * 0.5 - tw * 0.35, mat: wallMat },
        { kind: 'spire', w: tw + 0.45, h: spireH, d: tw + 0.45, x: 0, y: 0.75 + th + spireH * 0.5, z: d * 0.5 - tw * 0.35, mat: spireMat },
        // Gilt spire cross
        { kind: 'box', w: 0.15, h: 1.25, d: 0.15, x: 0, y: 0.75 + th + spireH + 0.55, z: d * 0.5 - tw * 0.35, mat: 'tiles#d4a63e' },
        { kind: 'box', w: 0.72, h: 0.15, d: 0.15, x: 0, y: 0.75 + th + spireH + 0.82, z: d * 0.5 - tw * 0.35, mat: 'tiles#d4a63e' },
        // Belfry arched louvre openings
        { kind: 'box', w: 0.75, h: 1.35, d: tw + 0.12, x: 0, y: 0.75 + th - 1.25, z: d * 0.5 - tw * 0.35, mat: 'beam#3a2b1c' },
        { kind: 'box', w: tw + 0.12, h: 1.35, d: 0.75, x: 0, y: 0.75 + th - 1.25, z: d * 0.5 - tw * 0.35, mat: 'beam#3a2b1c' },
      );
      for (const sz of [-2.4, 0, 2.0]) {
        parts.push(
          { kind: 'box', w: 0.18, h: 2.1, d: 0.72, x: -w * 0.5 - 0.04, y: 3.1, z: sz, mat: 'glass#3a5272' },
          { kind: 'box', w: 0.18, h: 2.1, d: 0.72, x: w * 0.5 + 0.04, y: 3.1, z: sz, mat: 'glass#3a5272' },
        );
      }
      if (l === 3) {
        // Gothic side aisles, stone buttresses & stained-glass rose window above portal
        for (const sx of [-1, 1]) {
          parts.push(
            { kind: 'box', w: 1.35, h: 3.1, d: d * 0.72, x: sx * (w * 0.5 + 0.65), y: 2.3, z: -0.35, mat: wallMat },
            { kind: 'box', w: 1.55, h: 0.25, d: d * 0.76, x: sx * (w * 0.5 + 0.68), y: 4.0, z: -0.35, rz: -sx * 0.32, mat: roofMat },
          );
          for (const bz of [-2.8, -0.4, 2.0]) {
            parts.push({ kind: 'box', w: 0.55, h: 4.6, d: 0.55, x: sx * (w * 0.5 + 1.35), y: 2.7, z: bz, mat: 'ashlar#bfb7aa' });
          }
        }
        parts.push(
          { kind: 'cyl', w: 1.45, h: 0.24, d: 1.45, x: 0, y: 5.2, z: d * 0.5 + tw * 0.16 + 0.05, rx: Math.PI * 0.5, mat: 'glass#4a6896' },
          { kind: 'box', w: 2.4, h: 0.32, d: 0.45, x: 0, y: 3.25, z: d * 0.5 + tw * 0.16 + 0.08, mat: 'ashlar#c4bdb0' },
        );
      }
    }
    result.set(`chapel_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- FORESTER / LEŚNICZÓWKA (L1: timber cabin + sapling bed -> L2: half-timber ranger lodge -> L3: stone-plinth royal forester lodge + greenhouse frame) ---
  for (const l of [1, 2, 3] as const) {
    const w = 4.2 + l * 0.55;
    const d = 3.6 + l * 0.45;
    const h = 2.4 + l * 0.45;
    const wallMat = l === 1 ? 'boards#846444' : l === 2 ? 'plaster#e3dac9' : 'plaster#ebe3d3';
    const roofMat = l === 1 ? 'thatch#cbb682' : l === 2 ? 'shingles#555c4a' : 'tiles#a9593c';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.6, h: 0.8, d: d + 0.6, x: -0.4, y: 0.2, z: -0.25, mat: 'rubble#958d80' },
      { kind: 'box', w, h, d, x: -0.4, y: 0.6 + h * 0.5, z: -0.25, mat: wallMat },
      { kind: 'gable', w: d + 0.85, h: 1.9 + l * 0.35, d: w + 0.85, x: -0.4, y: 0.6 + h + (1.9 + l * 0.35) * 0.5, z: -0.25, ry: Math.PI * 0.5, mat: roofMat },
      { kind: 'box', w: 1.1, h: 1.9, d: 0.22, x: -0.4, y: 1.55, z: -0.25 + d * 0.5 + 0.05, mat: 'boards#523923' },
      // Timber-framed sapling nursery bed (+X side) with dark soil & lush green young saplings
      { kind: 'box', w: 2.0 + l * 0.2, h: 0.42, d: 2.6 + l * 0.3, x: w * 0.5 + 0.85, y: 0.25, z: 0.2, mat: 'beam#5e442c' },
      { kind: 'box', w: 1.75 + l * 0.2, h: 0.36, d: 2.35 + l * 0.3, x: w * 0.5 + 0.85, y: 0.34, z: 0.2, mat: 'farm_soil#6c533c' },
    ];
    // Young green pine/oak saplings growing in the nursery bed
    const sapRows = l === 1 ? [-0.65, 0.2, 1.05] : [-0.85, -0.15, 0.55, 1.25];
    for (const sz of sapRows) {
      for (const sxOff of [-0.45, 0.45]) {
        const sx = w * 0.5 + 0.85 + sxOff;
        parts.push(
          { kind: 'cyl', w: 0.12, h: 0.65 + l * 0.14, d: 0.12, x: sx, y: 0.72 + l * 0.07, z: sz, mat: 'bark#6b4f35' },
          { kind: 'cone', w: 0.58 + l * 0.08, h: 0.95 + l * 0.18, d: 0.58 + l * 0.08, x: sx, y: 1.25 + l * 0.15, z: sz, mat: 'leaves#588642' },
        );
      }
    }
    if (l >= 2) {
      // Stone chimney, covered wooden veranda & stacked firewood
      parts.push(
        { kind: 'box', w: 0.82, h: 4.6 + l * 0.7, d: 0.82, x: -w * 0.5 - 0.1, y: 2.3 + l * 0.35, z: -0.9, mat: 'rubble#8d857a' },
        { kind: 'box', w: 0.18, h: 2.2, d: 0.18, x: -1.8, y: 1.4, z: -0.25 + d * 0.5 + 1.05, mat: 'beam#573f28' },
        { kind: 'box', w: 0.18, h: 2.2, d: 0.18, x: 1.0, y: 1.4, z: -0.25 + d * 0.5 + 1.05, mat: 'beam#573f28' },
        { kind: 'box', w: 3.2, h: 0.16, d: 1.35, x: -0.4, y: 2.65, z: -0.25 + d * 0.5 + 0.65, rx: 0.22, mat: roofMat },
      );
    }
    if (l === 3) {
      // Stone lower story, roof dormer & glass nursery cold-frame beside the saplings
      parts.push(
        { kind: 'box', w: w + 0.16, h: 1.75, d: d + 0.16, x: -0.4, y: 1.45, z: -0.25, mat: 'ashlar#cbc3b7' },
        { kind: 'gable', w: 1.7, h: 1.2, d: 1.6, x: -0.4, y: 0.6 + h + 1.5, z: -0.25 + d * 0.35, mat: roofMat },
        { kind: 'box', w: 1.9, h: 0.9, d: 1.35, x: -1.6, y: 0.5, z: 2.45, mat: 'glass#426470' },
        { kind: 'box', w: 2.05, h: 0.16, d: 1.45, x: -1.6, y: 0.96, z: 2.45, rx: 0.18, mat: 'beam#594129' },
      );
    }
    result.set(`forester_${l}`, buildProceduralBuildingGeometry(parts));
  }

  // --- HUNTER / CHATA MYŚLIWEGO (L1: rustic bark shack + hide rack -> L2: half-timber hunting lodge + twin racks -> L3: stone-base master huntsman lodge + smokehouse) ---
  for (const l of [1, 2, 3] as const) {
    const w = 4.2 + l * 0.55;
    const d = 3.6 + l * 0.45;
    const h = 2.3 + l * 0.48;
    const wallMat = l === 1 ? 'bark#75593d' : l === 2 ? 'boards#876645' : 'plaster#e3dac9';
    const roofMat = l === 1 ? 'thatch#c8b37f' : l === 2 ? 'shingles#5d554c' : 'tiles#ab5639';
    const parts: PartBox[] = [
      { kind: 'box', w: w + 0.6, h: 0.85, d: d + 0.6, x: -0.35, y: 0.22, z: -0.2, mat: 'rubble#948c7f' },
      { kind: 'box', w, h, d, x: -0.35, y: 0.62 + h * 0.5, z: -0.2, mat: wallMat },
      { kind: 'gable', w: d + 0.85, h: 1.95 + l * 0.35, d: w + 0.85, x: -0.35, y: 0.62 + h + (1.95 + l * 0.35) * 0.5, z: -0.2, ry: Math.PI * 0.5, mat: roofMat },
      { kind: 'box', w: 1.1, h: 1.85, d: 0.22, x: -0.35, y: 1.55, z: -0.2 + d * 0.5 + 0.05, mat: 'boards#4d3521' },
      // Stone hearth chimney
      { kind: 'box', w: 0.82, h: 4.3 + l * 0.85, d: 0.82, x: -w * 0.5 - 0.05, y: 2.15 + l * 0.42, z: -0.8, mat: 'rubble#8a8278' },
      // Wooden hide-drying frame with stretched tanned leather pelt (+X side)
      { kind: 'box', w: 0.16, h: 2.15, d: 0.16, x: w * 0.5 + 0.55, y: 1.15, z: -0.85, mat: 'beam#573f27' },
      { kind: 'box', w: 0.16, h: 2.15, d: 0.16, x: w * 0.5 + 0.55, y: 1.15, z: 0.85, mat: 'beam#573f27' },
      { kind: 'box', w: 0.16, h: 0.16, d: 1.95, x: w * 0.5 + 0.55, y: 2.15, z: 0, mat: 'beam#573f27' },
      { kind: 'box', w: 0.16, h: 0.16, d: 1.95, x: w * 0.5 + 0.55, y: 0.55, z: 0, mat: 'beam#573f27' },
      { kind: 'box', w: 0.08, h: 1.35, d: 1.35, x: w * 0.5 + 0.55, y: 1.35, z: 0, mat: 'hide#9c7852' },
    ];
    if (l >= 2) {
      // Second angled pelt rack, hanging game timber gantry & antler porch gable
      parts.push(
        { kind: 'box', w: 0.16, h: 2.0, d: 0.16, x: w * 0.5 + 1.45, y: 1.08, z: 0.15, mat: 'beam#573f27' },
        { kind: 'box', w: 0.16, h: 2.0, d: 0.16, x: w * 0.5 + 1.45, y: 1.08, z: 1.65, mat: 'beam#573f27' },
        { kind: 'box', w: 0.08, h: 1.25, d: 1.2, x: w * 0.5 + 1.45, y: 1.28, z: 0.9, mat: 'leather#7b5537' },
        { kind: 'box', w: 1.85, h: 0.18, d: 1.15, x: -0.35, y: 2.75, z: -0.2 + d * 0.5 + 0.58, rx: 0.25, mat: roofMat },
      );
    }
    if (l === 3) {
      // Stone ground floor + dedicated stone smokehouse annex with glowing ember hearth
      parts.push(
        { kind: 'box', w: w + 0.16, h: 1.85, d: d + 0.16, x: -0.35, y: 1.55, z: -0.2, mat: 'ashlar#cbc3b6' },
        { kind: 'box', w: 2.0, h: 2.8, d: 2.0, x: -w * 0.5 - 1.1, y: 1.8, z: 0.85, mat: 'rubble#928a7e' },
        { kind: 'spire', w: 2.35, h: 1.65, d: 2.35, x: -w * 0.5 - 1.1, y: 3.95, z: 0.85, mat: roofMat },
        { kind: 'box', w: 0.65, h: 0.72, d: 0.18, x: -w * 0.5 - 1.1, y: 1.05, z: 1.88, mat: 'ember#dc6a24' },
        { kind: 'box', w: 0.85, h: 0.9, d: 0.16, x: -1.65, y: 2.8, z: -0.2 + d * 0.5 + 0.04, mat: 'glass#2c3842' },
        { kind: 'box', w: 0.85, h: 0.9, d: 0.16, x: 0.95, y: 2.8, z: -0.2 + d * 0.5 + 0.04, mat: 'glass#2c3842' },
      );
    }
    result.set(`hunter_${l}`, buildProceduralBuildingGeometry(parts));
  }
}

/**
 * Builds distinct, progressively larger and historically modernized Keep (Gród) geometry for levels 1–5:
 *  - L1 (Era 1 Early Medieval): Timber-and-stone manor keep with corner watch-turret, hoarded gallery & palisade
 *  - L2 (Era 1 High Medieval): Dressed-stone castellan castle with twin round turrets, tiled palatium & rear donjon
 *  - L3 (Era 1 Late Medieval): 4-tower Gothic royal citadel with machicolations, tall central donjon & barbican gate
 *  - L4 (Era 2 Early Modern): Brick-and-stone bastion fortress with 4 corner gun batteries, baroque facade, copper domes & clock tower
 *  - L5 (Era 3 19th Century): Imperial neoclassical granite citadel & staff palace with 6-column portico, wings & grand copper dome
 */
export function buildKeepLevelGeometry(level: 1 | 2 | 3 | 4 | 5): BufferGeometry {
  const parts: PartBox[] = [];

  if (level === 1) {
    // --- LEVEL 1: Early Medieval Manor Keep (~9.6 × 8.8 m, height 10.4 m) ---
    // Rubble-stone plinth & cobbled forecourt (+Z)
    parts.push(
      { kind: 'box', w: 9.2, h: 1.75, d: 8.0, x: 0, y: 0.525, z: -0.1, mat: 'rubble#989083' },
      { kind: 'box', w: 5.0, h: 0.35, d: 2.2, x: 0, y: 0.0, z: 3.3, mat: 'cobble#a69f93' },
      // Main half-timbered manor hall
      { kind: 'box', w: 6.2, h: 3.8, d: 5.0, x: 0.4, y: 3.3, z: -0.1, mat: 'plaster#e0d6c2' },
      // Timber framing (corner posts & belt beam)
      { kind: 'box', w: 6.45, h: 0.28, d: 5.25, x: 0.4, y: 5.2, z: -0.1, mat: 'beam#5b422a' },
      { kind: 'box', w: 6.42, h: 0.22, d: 5.22, x: 0.4, y: 3.35, z: -0.1, mat: 'beam#5b422a' },
      // Steep dark shingle gable roof (ridge along X)
      { kind: 'gable', w: 5.8, h: 2.8, d: 7.0, x: 0.4, y: 6.65, z: -0.1, ry: Math.PI * 0.5, mat: 'shingles#605950' },
      { kind: 'box', w: 7.08, h: 0.2, d: 0.24, x: 0.4, y: 8.05, z: -0.1, mat: 'beam#4a3522' },
      // Corner timber-stone watchtower (-X, -Z) with overhanging timber hoarding & 8-sided spire (top ~10.4 m)
      { kind: 'box', w: 2.6, h: 6.6, d: 2.6, x: -3.5, y: 3.0, z: -2.6, mat: 'rubble#9f978a' },
      { kind: 'box', w: 3.15, h: 1.65, d: 3.15, x: -3.5, y: 6.95, z: -2.6, mat: 'boards#7d5f40' },
      { kind: 'spire', w: 3.6, h: 2.6, d: 3.6, x: -3.5, y: 9.05, z: -2.6, mat: 'shingles#524b44' },
      // Front oak gate porch (+Z) with pitched canopy
      { kind: 'box', w: 2.5, h: 2.7, d: 1.4, x: 0.3, y: 2.1, z: 2.95, mat: 'beam#594028' },
      { kind: 'box', w: 1.65, h: 2.25, d: 0.24, x: 0.3, y: 1.9, z: 3.62, mat: 'boards#4a3420' },
      { kind: 'gable', w: 2.9, h: 1.15, d: 1.95, x: 0.3, y: 3.95, z: 3.05, mat: 'shingles#5f584f' },
      // Stone hearth chimney on right slope (+X)
      { kind: 'box', w: 1.05, h: 6.5, d: 1.05, x: 2.1, y: 4.55, z: -1.3, mat: 'rubble#8e877c' },
      { kind: 'box', w: 1.25, h: 0.26, d: 1.25, x: 2.1, y: 7.85, z: -1.3, mat: 'ashlar#a8a095' },
    );
    // Low timber palisade stakes flanking the forecourt
    for (const sx of [-4.45, -3.75, -3.05, -2.35, 2.85, 3.55, 4.25]) {
      parts.push({ kind: 'cyl', w: 0.34, h: 2.6, d: 0.42, x: sx, y: 1.2, z: 3.7, mat: 'bark#6d5238' });
    }
    for (const sz of [-2.8, -1.6, -0.4, 0.8, 2.0, 3.1]) {
      parts.push({ kind: 'cyl', w: 0.34, h: 2.6, d: 0.42, x: 4.55, y: 1.2, z: sz, mat: 'bark#6d5238' });
    }
    for (const wx of [-1.4, 2.1]) {
      parts.push({ kind: 'box', w: 0.85, h: 1.1, d: 0.16, x: wx, y: 3.9, z: 2.44, mat: 'glass#2c3842' });
    }
  } else if (level === 2) {
    // --- LEVEL 2: Stone Castellan Castle (~11.8 × 10.6 m, height 13.0 m) ---
    parts.push(
      // Dressed-stone curtain base & forecourt
      { kind: 'box', w: 11.2, h: 2.6, d: 9.8, x: 0, y: 0.95, z: -0.1, mat: 'ashlar#b6aea0' },
      { kind: 'box', w: 5.6, h: 0.4, d: 2.4, x: 0, y: 0.02, z: 4.1, mat: 'cobble#a8a296' },
      // Two-story stone palatium hall
      { kind: 'box', w: 7.4, h: 4.8, d: 5.8, x: 0, y: 4.5, z: 0.0, mat: 'ashlar#c8c0b2' },
      { kind: 'box', w: 7.7, h: 0.3, d: 6.1, x: 0, y: 6.95, z: 0.0, mat: 'ashlar#d6cec0' },
      // Terracotta pitched gable roof + front dormer
      { kind: 'gable', w: 6.4, h: 2.95, d: 8.0, x: 0, y: 8.5, z: 0.0, ry: Math.PI * 0.5, mat: 'tiles#b65e41' },
      { kind: 'box', w: 1.65, h: 1.35, d: 1.5, x: 0, y: 8.0, z: 2.2, mat: 'ashlar#cbc3b5' },
      { kind: 'gable', w: 1.95, h: 0.85, d: 1.85, x: 0, y: 9.05, z: 2.2, mat: 'tiles#a95236' },
      // Twin front-flanking cylindrical stone turrets (-X, +X) with slate conical spires
      { kind: 'cyl', w: 2.5, h: 7.4, d: 2.65, x: -4.65, y: 3.4, z: 2.9, mat: 'ashlar#b3aba0' },
      { kind: 'cyl', w: 2.85, h: 0.42, d: 2.85, x: -4.65, y: 7.2, z: 2.9, mat: 'ashlar#c9c1b4' },
      { kind: 'spire', w: 3.05, h: 3.1, d: 3.05, x: -4.65, y: 8.9, z: 2.9, mat: 'shingles#4c5662' },
      { kind: 'cyl', w: 2.5, h: 7.4, d: 2.65, x:  4.65, y: 3.4, z: 2.9, mat: 'ashlar#b3aba0' },
      { kind: 'cyl', w: 2.85, h: 0.42, d: 2.85, x:  4.65, y: 7.2, z: 2.9, mat: 'ashlar#c9c1b4' },
      { kind: 'spire', w: 3.05, h: 3.1, d: 3.05, x:  4.65, y: 8.9, z: 2.9, mat: 'shingles#4c5662' },
      // Rear square stone Donjon rising to 13.0 m
      { kind: 'box', w: 4.1, h: 10.6, d: 3.9, x: 0, y: 5.0, z: -2.5, mat: 'ashlar#beb6a8' },
      { kind: 'box', w: 4.5, h: 0.45, d: 4.3, x: 0, y: 10.45, z: -2.5, mat: 'ashlar#d1c9bb' },
      { kind: 'cone', w: 4.9, h: 2.5, d: 4.9, x: 0, y: 11.85, z: -2.5, mat: 'shingles#46505c' },
      // Front stone gatehouse portal & iron portcullis (+Z)
      { kind: 'box', w: 3.2, h: 3.8, d: 1.6, x: 0, y: 2.25, z: 3.55, mat: 'ashlar#aba294' },
      { kind: 'box', w: 1.9, h: 2.6, d: 0.25, x: 0, y: 1.6, z: 4.32, mat: 'iron#393d43' },
      // Tall stone chimney
      { kind: 'box', w: 1.1, h: 7.4, d: 1.1, x: 2.8, y: 5.6, z: -1.6, mat: 'ashlar#a8a094' },
      { kind: 'box', w: 1.35, h: 0.3, d: 1.35, x: 2.8, y: 9.35, z: -1.6, mat: 'ashlar#c8c0b2' },
    );
    // Battlement merlons along the front curtain wall & windows
    for (const mx of [-3.1, -2.0, 2.0, 3.1]) {
      parts.push({ kind: 'box', w: 0.62, h: 0.65, d: 0.55, x: mx, y: 2.58, z: 4.55, mat: 'ashlar#c4bcb0' });
    }
    for (const wx of [-2.2, 2.2]) {
      parts.push(
        { kind: 'box', w: 0.9, h: 1.4, d: 0.16, x: wx, y: 5.0, z: 2.94, mat: 'glass#263440' },
        { kind: 'box', w: 0.85, h: 1.35, d: 0.16, x: wx * 0.55, y: 8.6, z: -0.52, mat: 'glass#263440' },
      );
    }
  } else if (level === 3) {
    // --- LEVEL 3: Gothic 4-Tower Royal Citadel (~13.8 × 12.4 m, height 15.8 m) ---
    parts.push(
      // Broad battered fortress plinth & curtain walls
      { kind: 'box', w: 13.0, h: 3.1, d: 11.4, x: 0, y: 1.2, z: -0.1, mat: 'rubble#8f887d' },
      { kind: 'box', w: 12.4, h: 2.2, d: 10.8, x: 0, y: 3.6, z: -0.1, mat: 'ashlar#b3aba0' },
      { kind: 'box', w: 6.4, h: 0.4, d: 2.6, x: 0, y: 0.02, z: 5.0, mat: 'cobble#a6a094' },
      // Great Gothic hall wing with steep red tile roof
      { kind: 'box', w: 8.8, h: 5.6, d: 6.4, x: 0, y: 5.8, z: 0.3, mat: 'ashlar#c4bcb0' },
      { kind: 'gable', w: 7.0, h: 3.2, d: 9.4, x: 0, y: 10.15, z: 0.3, ry: Math.PI * 0.5, mat: 'tiles#ac4e36' },
      // Monumental central Gothic Donjon rising to 15.8 m
      { kind: 'box', w: 5.2, h: 12.4, d: 5.0, x: 0, y: 6.2, z: -1.2, mat: 'ashlar#bcb4a7' },
      { kind: 'box', w: 5.75, h: 0.55, d: 5.55, x: 0, y: 12.5, z: -1.2, mat: 'ashlar#d0c8bc' },
      { kind: 'cone', w: 6.1, h: 3.1, d: 6.1, x: 0, y: 14.25, z: -1.2, mat: 'shingles#404c5e' },
      // Twin-turret Barbican gatehouse (+Z) with portcullis & heraldic crest
      { kind: 'box', w: 4.4, h: 4.6, d: 2.2, x: 0, y: 2.65, z: 4.8, mat: 'ashlar#aaa296' },
      { kind: 'cyl', w: 1.55, h: 5.8, d: 1.65, x: -2.05, y: 3.25, z: 5.45, mat: 'ashlar#b6aea2' },
      { kind: 'spire', w: 1.9, h: 2.0, d: 1.9, x: -2.05, y: 7.1, z: 5.45, mat: 'shingles#424e60' },
      { kind: 'cyl', w: 1.55, h: 5.8, d: 1.65, x:  2.05, y: 3.25, z: 5.45, mat: 'ashlar#b6aea2' },
      { kind: 'spire', w: 1.9, h: 2.0, d: 1.9, x:  2.05, y: 7.1, z: 5.45, mat: 'shingles#424e60' },
      { kind: 'box', w: 2.2, h: 3.0, d: 0.28, x: 0, y: 1.85, z: 5.88, mat: 'iron#363a40' },
      // Stone chimney on right flank
      { kind: 'box', w: 1.15, h: 8.4, d: 1.15, x: 3.3, y: 6.8, z: -2.1, mat: 'ashlar#a29a8e' },
      { kind: 'box', w: 1.4, h: 0.32, d: 1.4, x: 3.3, y: 11.05, z: -2.1, mat: 'ashlar#c6beb2' },
    );
    // Four massive round corner towers with machicolated crowns & tall slate spires
    for (const cx of [-5.5, 5.5]) {
      for (const cz of [-4.5, 4.1]) {
        parts.push(
          { kind: 'cyl', w: 2.75, h: 9.2, d: 3.0, x: cx, y: 4.25, z: cz, mat: 'ashlar#b2aaa0' },
          { kind: 'cyl', w: 3.25, h: 0.58, d: 3.25, x: cx, y: 8.95, z: cz, mat: 'ashlar#cbc3b6' },
          { kind: 'spire', w: 3.45, h: 3.6, d: 3.45, x: cx, y: 10.95, z: cz, mat: 'shingles#414d60' },
        );
      }
    }
    // Tall Gothic lancet windows on central Donjon & hall
    for (const wx of [-2.8, 0, 2.8]) {
      parts.push({ kind: 'box', w: 0.9, h: 2.0, d: 0.16, x: wx, y: 6.2, z: 3.54, mat: 'glass#233344' });
    }
    for (const dx of [-1.25, 1.25]) {
      parts.push({ kind: 'box', w: 0.78, h: 2.2, d: 0.16, x: dx, y: 10.4, z: 1.34, mat: 'glass#233344' });
    }
  } else if (level === 4) {
    // --- LEVEL 4 (Era 2 — Early Modern): Renaissance Bastion Citadel (~15.0 × 13.6 m, height 17.8 m) ---
    parts.push(
      // Star-fort battered brick & ashlar artillery casemate base
      { kind: 'box', w: 14.2, h: 3.3, d: 12.6, x: 0, y: 1.3, z: -0.1, mat: 'tiles#934733' },
      { kind: 'box', w: 14.5, h: 0.45, d: 12.9, x: 0, y: 3.05, z: -0.1, mat: 'ashlar#cfc7b9' },
      // Grand stone ceremonial approach stair (+Z)
      { kind: 'box', w: 5.4, h: 1.2, d: 2.2, x: 0, y: 0.4, z: 5.8, mat: 'ashlar#c4bcb0' },
      { kind: 'box', w: 4.4, h: 2.0, d: 1.4, x: 0, y: 0.9, z: 5.2, mat: 'ashlar#cfc7ba' },
      // Renaissance-Baroque palace corps (cream plaster + ashlar pilasters & entablature)
      { kind: 'box', w: 10.8, h: 6.2, d: 8.2, x: 0, y: 6.3, z: -0.2, mat: 'plaster#efe6d4' },
      { kind: 'box', w: 11.2, h: 0.42, d: 8.6, x: 0, y: 9.5, z: -0.2, mat: 'ashlar#dad2c4' },
      { kind: 'box', w: 11.0, h: 0.3, d: 8.4, x: 0, y: 6.3, z: -0.2, mat: 'ashlar#dad2c4' },
      // Steep red-tile hipped/gable Baroque roof with ornate attic parapet
      { kind: 'gable', w: 8.8, h: 3.1, d: 11.4, x: 0, y: 11.15, z: -0.2, ry: Math.PI * 0.5, mat: 'tiles#b64c35' },
      { kind: 'box', w: 10.9, h: 0.72, d: 0.28, x: 0, y: 10.05, z: 4.02, mat: 'ashlar#dfd7c9' },
      // Front Baroque pedimented entrance pavilion (+Z)
      { kind: 'box', w: 4.6, h: 6.4, d: 1.1, x: 0, y: 6.35, z: 4.25, mat: 'ashlar#e4dccd' },
      { kind: 'gable', w: 5.0, h: 1.5, d: 1.35, x: 0, y: 10.25, z: 4.25, mat: 'ashlar#dad2c2' },
      { kind: 'box', w: 2.1, h: 3.1, d: 0.28, x: 0, y: 4.85, z: 4.82, mat: 'beam#4a3320' },
      // Central Renaissance Clock Tower with patinated copper cupola (top ~17.8 m)
      { kind: 'box', w: 3.8, h: 6.0, d: 3.8, x: 0, y: 12.2, z: -0.6, mat: 'plaster#f2ead9' },
      { kind: 'box', w: 4.25, h: 0.42, d: 4.25, x: 0, y: 15.2, z: -0.6, mat: 'ashlar#dcd4c6' },
      { kind: 'box', w: 1.45, h: 1.45, d: 0.16, x: 0, y: 13.8, z: 1.35, mat: 'plaster#faf6ea' },
      { kind: 'box', w: 1.65, h: 1.65, d: 0.12, x: 0, y: 13.8, z: 1.32, mat: 'tiles#d6a638' },
      { kind: 'dome', w: 4.2, h: 2.35, d: 4.2, x: 0, y: 15.35, z: -0.6, mat: 'shingles#4a7c70' },
      { kind: 'cyl', w: 0.35, h: 0.9, d: 0.45, x: 0, y: 17.35, z: -0.6, mat: 'tiles#dbb040' },
      // Rear palace chimney stack
      { kind: 'box', w: 1.05, h: 5.4, d: 1.05, x: -3.9, y: 9.5, z: -3.2, mat: 'tiles#9a4a36' },
    );
    // 4 Corner artillery bastions + mounted bronze/iron cannon barrels + copper-domed pavilions
    for (const cx of [-6.0, 6.0]) {
      for (const cz of [-5.2, 4.8]) {
        const sx = Math.sign(cx);
        const sz = Math.sign(cz);
        parts.push(
          { kind: 'box', w: 3.0, h: 3.5, d: 3.0, x: cx, y: 1.4, z: cz, ry: Math.PI * 0.25, mat: 'tiles#8b4230' },
          { kind: 'box', w: 3.25, h: 0.35, d: 3.25, x: cx, y: 3.25, z: cz, ry: Math.PI * 0.25, mat: 'ashlar#d2cabd' },
          // Corner bastion cannon pointing outward
          { kind: 'cyl', w: 0.26, h: 1.85, d: 0.36, x: cx + sx * 0.8, y: 3.65, z: cz + sz * 0.8, rx: Math.PI * 0.5, ry: Math.atan2(sx, sz), mat: 'iron#3f4349' },
          // Corner palace pavilion turret with copper dome
          { kind: 'box', w: 2.6, h: 6.9, d: 2.6, x: cx * 0.86, y: 6.7, z: cz * 0.78, mat: 'plaster#ece2ce' },
          { kind: 'dome', w: 2.95, h: 1.85, d: 2.95, x: cx * 0.86, y: 10.15, z: cz * 0.78, mat: 'shingles#4a7c70' },
        );
      }
    }
    // Two rows of regular Baroque windows across front & back facades
    for (const wx of [-3.6, -2.5, 2.5, 3.6]) {
      for (const wy of [4.85, 7.85]) {
        parts.push(
          { kind: 'box', w: 0.92, h: 1.7, d: 0.16, x: wx, y: wy, z: 3.94, mat: 'glass#283d50' },
          { kind: 'box', w: 0.92, h: 1.7, d: 0.16, x: wx, y: wy, z: -4.34, mat: 'glass#283d50' },
        );
      }
    }
  } else {
    // --- LEVEL 5 (Era 3 — 19th Century): Imperial Neoclassical Citadel & Headquarters (~16.2 × 14.8 m, height 20.2 m) ---
    parts.push(
      // Monumental dressed-granite fortress casemate terrace
      { kind: 'box', w: 15.4, h: 3.6, d: 13.6, x: 0, y: 1.45, z: -0.2, mat: 'ashlar#9aa0a6' },
      { kind: 'box', w: 15.8, h: 0.48, d: 14.0, x: 0, y: 3.35, z: -0.2, mat: 'ashlar#c9ccd0' },
      // Broad Imperial ceremonial steps (+Z)
      { kind: 'box', w: 6.8, h: 1.1, d: 2.6, x: 0, y: 0.35, z: 6.3, mat: 'ashlar#c8c4bc' },
      { kind: 'box', w: 5.8, h: 2.1, d: 1.8, x: 0, y: 0.95, z: 5.7, mat: 'ashlar#d6d2ca' },
      { kind: 'box', w: 5.0, h: 3.0, d: 1.1, x: 0, y: 1.5, z: 5.2, mat: 'ashlar#e2ded6' },
      // Main Neoclassical Limestone Headquarters Hall
      { kind: 'box', w: 10.6, h: 7.2, d: 8.2, x: 0, y: 7.1, z: -0.4, mat: 'ashlar#e7e2d7' },
      { kind: 'box', w: 11.0, h: 0.45, d: 8.6, x: 0, y: 10.8, z: -0.4, mat: 'ashlar#f0ece2' },
      { kind: 'box', w: 10.8, h: 0.28, d: 8.4, x: 0, y: 7.1, z: -0.4, mat: 'ashlar#d8d3c8' },
      // Dark slate mansard roof over main corps
      { kind: 'gable', w: 8.8, h: 2.75, d: 11.2, x: 0, y: 12.2, z: -0.4, ry: Math.PI * 0.5, mat: 'shingles#384550' },
      { kind: 'box', w: 10.4, h: 0.3, d: 1.4, x: 0, y: 13.5, z: -0.4, mat: 'iron#444950' },
      // Grand 6-Column Classical Portico (+Z) with triangular tympanum pediment
      { kind: 'box', w: 6.4, h: 0.52, d: 2.2, x: 0, y: 10.6, z: 4.55, mat: 'ashlar#ede9df' },
      { kind: 'gable', w: 6.7, h: 1.85, d: 2.35, x: 0, y: 11.75, z: 4.55, mat: 'ashlar#e5e0d4' },
      { kind: 'box', w: 2.6, h: 3.6, d: 0.28, x: 0, y: 5.3, z: 3.74, mat: 'iron#2e3338' },
      // Monumental Central Imperial Rotunda Drum, Patinated Copper Dome, Lantern & Gold Spire (top ~20.2 m)
      { kind: 'cyl', w: 5.5, h: 3.6, d: 5.8, x: 0, y: 13.8, z: -0.4, mat: 'ashlar#ece7dc' },
      { kind: 'cyl', w: 6.1, h: 0.45, d: 6.1, x: 0, y: 15.65, z: -0.4, mat: 'ashlar#f3efe6' },
      { kind: 'dome', w: 5.8, h: 3.1, d: 5.8, x: 0, y: 15.75, z: -0.4, mat: 'shingles#427d6f' },
      { kind: 'cyl', w: 1.35, h: 1.35, d: 1.45, x: 0, y: 18.6, z: -0.4, mat: 'ashlar#f2eee4' },
      { kind: 'spire', w: 1.2, h: 1.55, d: 1.2, x: 0, y: 19.65, z: -0.4, mat: 'tiles#dab03e' },
      // Side utility flue stack
      { kind: 'box', w: 1.0, h: 4.8, d: 1.0, x: -5.3, y: 10.1, z: -3.6, mat: 'ashlar#b4b0a8' },
    );
    // 6 tall classical portico columns
    for (const cx of [-2.55, -1.53, -0.51, 0.51, 1.53, 2.55]) {
      parts.push({ kind: 'cyl', w: 0.44, h: 6.8, d: 0.52, x: cx, y: 7.0, z: 5.25, mat: 'ashlar#f3efe6' });
    }
    // Symmetric East & West Neoclassical Wings with slate mansards & copper corner domes
    for (const side of [-1, 1] as const) {
      const wx = side * 6.05;
      parts.push(
        { kind: 'box', w: 3.7, h: 6.2, d: 9.2, x: wx, y: 6.6, z: -0.2, mat: 'plaster#eeeae0' },
        { kind: 'box', w: 3.95, h: 0.4, d: 9.5, x: wx, y: 9.8, z: -0.2, mat: 'ashlar#dcd8ce' },
        { kind: 'gable', w: 4.1, h: 2.0, d: 9.5, x: wx, y: 10.95, z: -0.2, mat: 'shingles#384550' },
        { kind: 'dome', w: 2.35, h: 1.45, d: 2.35, x: wx, y: 11.45, z: 3.45, mat: 'shingles#427d6f' },
        { kind: 'dome', w: 2.35, h: 1.45, d: 2.35, x: wx, y: 11.45, z: -3.85, mat: 'shingles#427d6f' },
        // Iron balcony railings on front wing facade
        { kind: 'box', w: 2.5, h: 0.55, d: 0.55, x: wx, y: 7.1, z: 4.65, mat: 'iron#343940' },
      );
      // Tall 19th-century headquarters windows on each wing
      for (const wy of [5.2, 8.2]) {
        parts.push(
          { kind: 'box', w: 1.1, h: 1.9, d: 0.16, x: wx - 0.85, y: wy, z: 4.44, mat: 'glass#223648' },
          { kind: 'box', w: 1.1, h: 1.9, d: 0.16, x: wx + 0.85, y: wy, z: 4.44, mat: 'glass#223648' },
          { kind: 'box', w: 1.1, h: 1.9, d: 0.16, x: wx, y: wy, z: -4.84, mat: 'glass#223648' },
        );
      }
      // Corner fortress artillery emplacements & iron casemate embrasures
      for (const cz of [-5.8, 5.2]) {
        const sz = Math.sign(cz);
        parts.push(
          { kind: 'box', w: 3.2, h: 3.7, d: 3.2, x: side * 6.5, y: 1.5, z: cz, ry: Math.PI * 0.25, mat: 'ashlar#91979e' },
          { kind: 'cyl', w: 0.28, h: 2.1, d: 0.4, x: side * 7.2, y: 3.85, z: cz + sz * 0.75, rx: Math.PI * 0.5, ry: Math.atan2(side, sz), mat: 'iron#32363c' },
        );
      }
    }
    // Rotunda drum classical colonnade windows
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      parts.push({
        kind: 'box',
        w: 0.72,
        h: 1.75,
        d: 0.2,
        x: Math.sin(a) * 2.75,
        y: 13.9,
        z: -0.4 + Math.cos(a) * 2.75,
        ry: a,
        mat: 'glass#203446',
      });
    }
  }

  return buildProceduralBuildingGeometry(parts);
}

/**
 * Builds high-contrast, unmistakable front-yard signature props for every GLB workshop & village
 * building (merged directly into the building's BufferGeometry -> zero extra draw calls or shaders!)
 * so players can tell a Smithy, Armourer, Fletcher, Tannery, Smelter, Bakery, Butcher, Winery,
 * Windmill, Barracks, Stable, etc. apart at a single glance from RTS camera height.
 */
function buildYardSignatureProps(bType: BuildingTypeId, frontZ: number): PartBox[] {
  const z = frontZ;
  switch (bType) {
    case 'smithy':
      return [
        // Glowing outdoor brick forge hearth + iron anvil on oak stump + blue quench trough + sword rack
        { kind: 'box', w: 1.05, h: 0.85, d: 1.05, x: -2.05, y: 0.42, z, mat: 'rubble#9a9285' },
        { kind: 'box', w: 0.72, h: 0.16, d: 0.72, x: -2.05, y: 0.88, z, mat: 'ember#ff7a22' },
        { kind: 'cyl', w: 0.56, h: 0.62, d: 0.56, x: -0.7, y: 0.31, z: z + 0.25, mat: 'bark#75573b' },
        { kind: 'box', w: 0.78, h: 0.32, d: 0.34, x: -0.7, y: 0.76, z: z + 0.25, mat: 'iron#4c525a' },
        { kind: 'box', w: 0.92, h: 0.14, d: 0.28, x: -0.7, y: 0.95, z: z + 0.25, mat: 'steel#b8c0c8' },
        { kind: 'box', w: 1.15, h: 0.58, d: 0.65, x: 1.85, y: 0.29, z, mat: 'boards#7d5c3b' },
        { kind: 'box', w: 0.95, h: 0.12, d: 0.46, x: 1.85, y: 0.56, z, mat: 'water#3c748a' },
        // Upright gleaming steel swords in timber rack
        { kind: 'box', w: 1.25, h: 0.12, d: 0.28, x: 0.55, y: 0.85, z: z + 0.15, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.09, h: 1.15, d: 0.04, x: 0.2, y: 0.68, z: z + 0.15, mat: 'steel#d6dee6' },
        { kind: 'box', w: 0.09, h: 1.15, d: 0.04, x: 0.55, y: 0.68, z: z + 0.15, mat: 'steel#d6dee6' },
        { kind: 'box', w: 0.09, h: 1.15, d: 0.04, x: 0.9, y: 0.68, z: z + 0.15, mat: 'steel#d6dee6' },
      ];
    case 'armourer':
      return [
        // Gleaming polished steel plate-cuirass armor stand + domed helm + painted red shield + glowing forge
        { kind: 'box', w: 0.18, h: 1.65, d: 0.18, x: -1.65, y: 0.82, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.92, h: 0.14, d: 0.14, x: -1.65, y: 1.42, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.64, h: 0.72, d: 0.42, x: -1.65, y: 1.28, z, mat: 'steel#dce4ec' },
        { kind: 'dome', w: 0.42, h: 0.4, d: 0.42, x: -1.65, y: 1.72, z, mat: 'steel#e2e8f0' },
        // Bright crimson & gold shield leaning beside stand
        { kind: 'box', w: 0.66, h: 0.88, d: 0.12, x: -0.75, y: 0.48, z: z + 0.18, rx: -0.22, mat: 'linen#cf4436' },
        { kind: 'box', w: 0.16, h: 0.72, d: 0.15, x: -0.75, y: 0.48, z: z + 0.2, rx: -0.22, mat: 'tiles#e2b846' },
        // Armorer's workbench + glowing charcoal brazier
        { kind: 'box', w: 1.6, h: 0.85, d: 0.78, x: 1.45, y: 0.42, z, mat: 'boards#876644' },
        { kind: 'dome', w: 0.45, h: 0.35, d: 0.45, x: 1.2, y: 0.88, z, mat: 'steel#dce4ec' },
        { kind: 'cyl', w: 0.72, h: 0.72, d: 0.72, x: 2.55, y: 0.36, z: z - 0.15, mat: 'rubble#989083' },
        { kind: 'cyl', w: 0.52, h: 0.16, d: 0.52, x: 2.55, y: 0.76, z: z - 0.15, mat: 'ember#ff7a22' },
      ];
    case 'fletcher':
      return [
        // Iconic archery bullseye straw target on tripod easel (straw + white + crimson + gold center!)
        { kind: 'box', w: 0.14, h: 1.75, d: 0.14, x: 1.85, y: 0.82, z: z - 0.18, rx: 0.22, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.14, h: 1.75, d: 0.14, x: 1.35, y: 0.82, z: z + 0.22, rx: -0.18, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.14, h: 1.75, d: 0.14, x: 2.35, y: 0.82, z: z + 0.22, rx: -0.18, mat: 'beam#5c432b' },
        { kind: 'cyl', w: 1.32, h: 0.28, d: 1.32, x: 1.85, y: 1.18, z: z + 0.08, rx: Math.PI * 0.44, mat: 'straw#e6ca72' },
        { kind: 'cyl', w: 1.0, h: 0.32, d: 1.0, x: 1.85, y: 1.18, z: z + 0.1, rx: Math.PI * 0.44, mat: 'linen#f2ece0' },
        { kind: 'cyl', w: 0.62, h: 0.35, d: 0.62, x: 1.85, y: 1.18, z: z + 0.12, rx: Math.PI * 0.44, mat: 'linen#d13c30' },
        { kind: 'cyl', w: 0.26, h: 0.38, d: 0.26, x: 1.85, y: 1.18, z: z + 0.14, rx: Math.PI * 0.44, mat: 'tiles#e6bc44' },
        // Bow rack + oak barrel brimming with arrows
        { kind: 'box', w: 1.4, h: 0.14, d: 0.35, x: -1.45, y: 1.15, z, mat: 'beam#63472c' },
        { kind: 'box', w: 0.1, h: 1.55, d: 0.1, x: -1.85, y: 0.82, z, rz: 0.12, mat: 'bow#a8824c' },
        { kind: 'box', w: 0.1, h: 1.55, d: 0.1, x: -1.45, y: 0.82, z, rz: 0.12, mat: 'bow#a8824c' },
        { kind: 'box', w: 0.1, h: 1.55, d: 0.1, x: -1.05, y: 0.82, z, rz: 0.12, mat: 'bow#a8824c' },
        { kind: 'cyl', w: 0.62, h: 0.82, d: 0.62, x: -0.2, y: 0.41, z: z + 0.2, mat: 'boards#7a5937' },
        { kind: 'cyl', w: 0.42, h: 0.36, d: 0.42, x: -0.2, y: 0.94, z: z + 0.2, mat: 'linen#ece5d4' },
      ];
    case 'tannery':
      return [
        // Twin sunken oak tanning vats + tall wooden drying frame with bright stretched tanned pelts!
        { kind: 'cyl', w: 1.35, h: 0.72, d: 1.35, x: -1.65, y: 0.36, z, mat: 'boards#7d5b3a' },
        { kind: 'cyl', w: 1.12, h: 0.12, d: 1.12, x: -1.65, y: 0.68, z, mat: 'liquor#6e3e1e' },
        { kind: 'cyl', w: 1.35, h: 0.72, d: 1.35, x: -0.15, y: 0.36, z: z + 0.2, mat: 'boards#7d5b3a' },
        { kind: 'cyl', w: 1.12, h: 0.12, d: 1.12, x: -0.15, y: 0.68, z: z + 0.2, mat: 'liquor#7c4a26' },
        { kind: 'box', w: 0.15, h: 2.1, d: 0.15, x: 1.25, y: 1.05, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.15, h: 2.1, d: 0.15, x: 2.85, y: 1.05, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 1.8, h: 0.15, d: 0.15, x: 2.05, y: 2.05, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 1.35, h: 1.32, d: 0.1, x: 2.05, y: 1.28, z, mat: 'hide#cfa064' },
      ];
    case 'smelter':
      return [
        // Glowing molten iron casting bed + rusty red ore mound + stacked silver-grey iron ingot bars!
        { kind: 'box', w: 1.5, h: 0.45, d: 1.2, x: -1.65, y: 0.22, z, mat: 'rubble#948c80' },
        { kind: 'box', w: 1.1, h: 0.14, d: 0.8, x: -1.65, y: 0.48, z, mat: 'ember#ff6a1a' },
        { kind: 'cone', w: 1.6, h: 0.95, d: 1.6, x: 0.15, y: 0.48, z: z + 0.15, mat: 'ore#a65038' },
        { kind: 'box', w: 1.45, h: 0.2, d: 1.05, x: 1.9, y: 0.1, z, mat: 'boards#7d5d3b' },
        { kind: 'box', w: 1.15, h: 0.22, d: 0.26, x: 1.9, y: 0.31, z: z - 0.2, mat: 'steel#c8d0d8' },
        { kind: 'box', w: 1.15, h: 0.22, d: 0.26, x: 1.9, y: 0.31, z: z + 0.2, mat: 'steel#c8d0d8' },
        { kind: 'box', w: 1.15, h: 0.22, d: 0.26, x: 1.9, y: 0.53, z, mat: 'steel#dce4ec' },
      ];
    case 'bakery':
      return [
        // Outdoor baker's display table heaped with golden bread loaves + plump flour sacks + glowing oven brazier
        { kind: 'box', w: 1.85, h: 0.82, d: 0.95, x: -1.35, y: 0.41, z, mat: 'boards#8f6e4a' },
        { kind: 'box', w: 0.55, h: 0.28, d: 0.38, x: -1.8, y: 0.95, z: z - 0.1, mat: 'bread#e6aa54' },
        { kind: 'box', w: 0.55, h: 0.28, d: 0.38, x: -1.2, y: 0.95, z: z + 0.1, mat: 'bread#dea04a' },
        { kind: 'box', w: 0.55, h: 0.28, d: 0.38, x: -0.68, y: 0.95, z: z - 0.05, mat: 'bread#e8b05c' },
        { kind: 'cyl', w: 0.68, h: 0.82, d: 0.68, x: 1.25, y: 0.41, z, mat: 'sack#e6d8b4' },
        { kind: 'cyl', w: 0.66, h: 0.78, d: 0.66, x: 1.95, y: 0.39, z: z + 0.15, mat: 'sack#dfd0a8' },
        { kind: 'dome', w: 1.35, h: 1.05, d: 1.35, x: 2.6, y: 0.52, z: z - 0.4, mat: 'rubble#b4aba0' },
        { kind: 'box', w: 0.58, h: 0.48, d: 0.22, x: 2.6, y: 0.55, z: z + 0.25, mat: 'ember#ff7e28' },
      ];
    case 'butcher':
      return [
        // Wide oak chopping block with steel cleaver + timber hanging rack with crimson-red hams/sausages + brine cask
        { kind: 'cyl', w: 0.85, h: 0.88, d: 0.85, x: -1.35, y: 0.44, z, mat: 'boards#a8845c' },
        { kind: 'box', w: 0.38, h: 0.26, d: 0.06, x: -1.3, y: 1.0, z, rz: 0.25, mat: 'steel#dce4ec' },
        { kind: 'box', w: 0.15, h: 2.05, d: 0.15, x: 0.65, y: 1.02, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.15, h: 2.05, d: 0.15, x: 2.15, y: 1.02, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 1.72, h: 0.14, d: 0.14, x: 1.4, y: 2.0, z, mat: 'beam#5c432b' },
        { kind: 'cyl', w: 0.34, h: 0.62, d: 0.26, x: 1.05, y: 1.52, z, mat: 'meat#bd4238' },
        { kind: 'cyl', w: 0.34, h: 0.62, d: 0.26, x: 1.45, y: 1.48, z, mat: 'meat#a8382e' },
        { kind: 'cyl', w: 0.3, h: 0.56, d: 0.24, x: 1.82, y: 1.54, z, mat: 'meat#c44b40' },
        { kind: 'cyl', w: 0.68, h: 0.85, d: 0.68, x: -2.25, y: 0.42, z: z + 0.1, mat: 'boards#7d5b3a' },
      ];
    case 'winery':
      return [
        // Wooden grape press overflowing with purple grapes + stacked horizontal oak wine casks
        { kind: 'cyl', w: 1.45, h: 0.95, d: 1.45, x: -1.45, y: 0.48, z, mat: 'boards#876440' },
        { kind: 'cyl', w: 1.25, h: 0.24, d: 1.25, x: -1.45, y: 0.98, z, mat: 'grapes#76306c' },
        { kind: 'box', w: 0.22, h: 1.85, d: 0.22, x: -1.45, y: 1.25, z, mat: 'beam#5c432b' },
        { kind: 'box', w: 1.5, h: 0.18, d: 0.22, x: -1.45, y: 2.1, z, mat: 'beam#5c432b' },
        { kind: 'cyl', w: 0.78, h: 1.15, d: 0.78, x: 1.15, y: 0.48, z, rx: Math.PI * 0.5, mat: 'boards#855c38' },
        { kind: 'cyl', w: 0.78, h: 1.15, d: 0.78, x: 2.02, y: 0.48, z, rx: Math.PI * 0.5, mat: 'boards#7a5432' },
        { kind: 'cyl', w: 0.74, h: 1.12, d: 0.74, x: 1.58, y: 1.12, z, rx: Math.PI * 0.5, mat: 'boards#8c633e' },
      ];
    case 'woodcutter':
      return [
        // Chopping stump with embedded gleaming steel axe + neat stack of split bright timber logs
        { kind: 'cyl', w: 0.78, h: 0.68, d: 0.78, x: -1.45, y: 0.34, z, mat: 'bark#75573c' },
        { kind: 'box', w: 0.1, h: 0.82, d: 0.1, x: -1.42, y: 0.95, z, rz: -0.35, mat: 'boards#94724a' },
        { kind: 'box', w: 0.34, h: 0.24, d: 0.08, x: -1.48, y: 0.72, z, mat: 'steel#d2dae2' },
        { kind: 'cyl', w: 0.42, h: 2.2, d: 0.42, x: 1.35, y: 0.24, z: z - 0.15, rz: Math.PI * 0.5, mat: 'bark#78593c' },
        { kind: 'cyl', w: 0.42, h: 2.2, d: 0.42, x: 1.35, y: 0.24, z: z + 0.32, rz: Math.PI * 0.5, mat: 'bark#6d5036' },
        { kind: 'cyl', w: 0.4, h: 2.2, d: 0.4, x: 1.35, y: 0.58, z: z + 0.08, rz: Math.PI * 0.5, mat: 'boards#b89260' },
      ];
    case 'quarry':
      return [
        // Stacked freshly cut pale limestone ashlar blocks on wooden sled
        { kind: 'box', w: 1.65, h: 0.18, d: 1.35, x: -1.4, y: 0.1, z, mat: 'boards#7d5d3c' },
        { kind: 'box', w: 0.68, h: 0.58, d: 0.58, x: -1.75, y: 0.48, z: z - 0.22, mat: 'ashlar#e6dfd2' },
        { kind: 'box', w: 0.68, h: 0.58, d: 0.58, x: -1.02, y: 0.48, z: z - 0.22, mat: 'ashlar#dcd5c8' },
        { kind: 'box', w: 0.68, h: 0.58, d: 0.58, x: -1.38, y: 0.48, z: z + 0.38, mat: 'ashlar#e2dbd0' },
        { kind: 'box', w: 0.68, h: 0.58, d: 0.58, x: -1.4, y: 1.06, z: z - 0.08, mat: 'ashlar#eae4d8' },
      ];
    case 'ironMine':
      return [
        // Wooden mine-cart rails + ore cart brimming with rusty red-brown iron ore
        { kind: 'box', w: 0.12, h: 0.08, d: 2.1, x: 0.65, y: 0.06, z: z - 0.15, mat: 'beam#5c432b' },
        { kind: 'box', w: 0.12, h: 0.08, d: 2.1, x: 1.55, y: 0.06, z: z - 0.15, mat: 'beam#5c432b' },
        { kind: 'box', w: 1.05, h: 0.62, d: 1.25, x: 1.1, y: 0.52, z: z + 0.1, mat: 'boards#755638' },
        { kind: 'cone', w: 0.98, h: 0.48, d: 1.05, x: 1.1, y: 0.96, z: z + 0.1, mat: 'ore#ab5238' },
      ];
    case 'windmill':
      return [
        // Carved pale millstone leaning by door + plump cream flour & grain sacks
        { kind: 'cyl', w: 1.35, h: 0.32, d: 1.35, x: -1.55, y: 0.68, z, rx: Math.PI * 0.42, mat: 'ashlar#e2dbd0' },
        { kind: 'cyl', w: 0.7, h: 0.85, d: 0.7, x: 1.35, y: 0.42, z, mat: 'sack#e8dab4' },
        { kind: 'cyl', w: 0.68, h: 0.82, d: 0.68, x: 2.02, y: 0.41, z: z + 0.16, mat: 'sack#dfd0a6' },
        { kind: 'cyl', w: 0.64, h: 0.76, d: 0.64, x: 1.65, y: 1.12, z: z + 0.06, mat: 'sack#e6d7b0' },
      ];
    case 'barracks':
      return [
        // Training archery bullseye target + straw melee pell dummy + timber weapon & shield rack
        { kind: 'cyl', w: 1.25, h: 0.28, d: 1.25, x: 2.65, y: 1.15, z: z - 0.1, rx: Math.PI * 0.45, mat: 'straw#e6ca72' },
        { kind: 'cyl', w: 0.85, h: 0.32, d: 0.85, x: 2.65, y: 1.15, z: z - 0.08, rx: Math.PI * 0.45, mat: 'linen#f2ece0' },
        { kind: 'cyl', w: 0.45, h: 0.35, d: 0.45, x: 2.65, y: 1.15, z: z - 0.06, rx: Math.PI * 0.45, mat: 'linen#d13c30' },
        { kind: 'box', w: 0.16, h: 1.35, d: 0.16, x: 2.65, y: 0.68, z: z - 0.15, mat: 'beam#5c432b' },
        // Straw training dummy (pell)
        { kind: 'cyl', w: 0.24, h: 1.65, d: 0.24, x: -2.55, y: 0.82, z: z - 0.1, mat: 'beam#5c432b' },
        { kind: 'cyl', w: 0.56, h: 0.88, d: 0.46, x: -2.55, y: 1.22, z: z - 0.1, mat: 'straw#e4c974' },
        { kind: 'box', w: 1.25, h: 0.16, d: 0.16, x: -2.55, y: 1.45, z: z - 0.1, mat: 'beam#5c432b' },
      ];
    case 'stable':
      return [
        // Golden hay bales + stone water trough + hitching rail
        { kind: 'box', w: 1.45, h: 0.78, d: 0.95, x: -1.75, y: 0.39, z, mat: 'straw#ebd078' },
        { kind: 'box', w: 1.25, h: 0.65, d: 0.85, x: -1.7, y: 1.06, z: z - 0.05, ry: 0.25, mat: 'straw#e2c66e' },
        { kind: 'box', w: 1.65, h: 0.62, d: 0.72, x: 1.65, y: 0.31, z, mat: 'ashlar#cbc4b8' },
        { kind: 'box', w: 1.42, h: 0.12, d: 0.5, x: 1.65, y: 0.59, z, mat: 'water#3c768e' },
      ];
    case 'fisher':
      return [
        // Wooden A-frame fish-drying rack with hanging silvery-blue fish + wicker basket
        { kind: 'box', w: 0.14, h: 1.85, d: 0.14, x: -1.85, y: 0.92, z, mat: 'beam#63482d' },
        { kind: 'box', w: 0.14, h: 1.85, d: 0.14, x: -0.35, y: 0.92, z, mat: 'beam#63482d' },
        { kind: 'box', w: 1.72, h: 0.12, d: 0.12, x: -1.1, y: 1.8, z, mat: 'beam#63482d' },
        { kind: 'box', w: 0.16, h: 0.55, d: 0.08, x: -1.5, y: 1.4, z, mat: 'fish#b8ceda' },
        { kind: 'box', w: 0.16, h: 0.55, d: 0.08, x: -1.1, y: 1.38, z, mat: 'fish#a8c2d0' },
        { kind: 'box', w: 0.16, h: 0.55, d: 0.08, x: -0.7, y: 1.42, z, mat: 'fish#c0d4e0' },
        { kind: 'cyl', w: 0.72, h: 0.65, d: 0.72, x: 1.35, y: 0.32, z, mat: 'wicker#b8925a' },
      ];
    case 'pigFarm':
      return [
        // Wooden grain feeding trough + golden straw bale beside pen
        { kind: 'box', w: 1.75, h: 0.48, d: 0.62, x: -1.25, y: 0.24, z, mat: 'boards#7d5c3b' },
        { kind: 'box', w: 1.52, h: 0.12, d: 0.42, x: -1.25, y: 0.46, z, mat: 'straw#e8cc72' },
        { kind: 'box', w: 1.25, h: 0.72, d: 0.85, x: 1.65, y: 0.36, z, mat: 'straw#ebd078' },
      ];
    case 'farm':
      return [
        // Golden harvested wheat sheaves & plump grain sacks by the front barn
        { kind: 'cyl', w: 0.72, h: 1.15, d: 0.72, x: -1.85, y: 0.58, z, mat: 'straw#ebd078' },
        { kind: 'cyl', w: 0.72, h: 1.1, d: 0.72, x: -1.15, y: 0.55, z: z + 0.15, mat: 'straw#e2c66c' },
        { kind: 'cyl', w: 0.66, h: 0.82, d: 0.66, x: 1.55, y: 0.41, z, mat: 'sack#e6d8b4' },
      ];
    case 'vineyard':
      return [
        // Harvest baskets brimming with purple grapes + oak wine barrel
        { kind: 'cyl', w: 0.76, h: 0.68, d: 0.76, x: -1.45, y: 0.34, z, mat: 'wicker#b8925a' },
        { kind: 'dome', w: 0.72, h: 0.32, d: 0.72, x: -1.45, y: 0.68, z, mat: 'grapes#78306e' },
        { kind: 'cyl', w: 0.76, h: 0.68, d: 0.76, x: -0.62, y: 0.34, z: z + 0.15, mat: 'wicker#ad8852' },
        { kind: 'dome', w: 0.72, h: 0.32, d: 0.72, x: -0.62, y: 0.68, z: z + 0.15, mat: 'grapes#6e2a66' },
        { kind: 'cyl', w: 0.68, h: 0.88, d: 0.68, x: 1.45, y: 0.44, z, mat: 'boards#855d38' },
      ];
    case 'house':
      return [
        // Cozy front bench & small firewood stack for lived-in village detail
        { kind: 'box', w: 1.45, h: 0.42, d: 0.46, x: -1.35, y: 0.21, z: z - 0.15, mat: 'boards#8d6b47' },
        { kind: 'box', w: 1.05, h: 0.58, d: 0.52, x: 1.55, y: 0.29, z: z - 0.15, mat: 'bark#7a5b3e' },
      ];
    default:
      return [];
  }
}

/**
 * Loads L1/L2/L3 high-detail architectural GLB meshes from `assets/marchland/buildings/`
 * with bounded concurrency (avoids Safari/WebKit connection starvation on iPad/mobile)
 * and registers lightweight procedural meshes for all Ages, Great Buildings, Keep L1–L5,
 * and progressive town/foundry buildings, plus unmistakable yard props on every workshop.
 */
export async function loadMarchlandBuildingLevels(
  loader: AssetLoader,
  quality: QualityPreset = 'high',
  onProgress?: (done: number, total: number) => void,
): Promise<Map<MarchlandBuildingLevelKey, BufferGeometry>> {
  const result = new Map<MarchlandBuildingLevelKey, BufferGeometry>();
  // Always register procedural Era 2-3 & Great Building meshes (tiny, zero extra textures/shaders!)
  registerAgesProceduralBuildings(result);
  if (quality === 'minimal') return result;

  // On `low` (tablets / 3 GB RAM), load L1 architectural overrides (20 GLBs instead of 60)
  // to save ~10 MB download and ~40 MB geometry RAM while keeping detailed L1 town architecture.
  const levels: readonly (1 | 2 | 3)[] = quality === 'low' ? [1] : [1, 2, 3];
  const jobs: { key: MarchlandBuildingLevelKey; bType: BuildingTypeId; url: string }[] = [];
  for (const [bType, prefix] of Object.entries(MARCHLAND_BUILDING_PREFIX) as [BuildingTypeId, string][]) {
    for (const level of levels) {
      jobs.push({
        key: `${bType}_${level}`,
        bType,
        url: `assets/marchland/buildings/${prefix}_${level}.glb`,
      });
    }
  }

  let cursor = 0;
  let done = 0;
  const total = jobs.length;
  const concurrency = quality === 'low' ? 3 : 6;
  const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
    Promise.race([
      p,
      new Promise<T>((_, rej) => {
        setTimeout(() => rej(new Error('timeout')), ms);
      }),
    ]);

  const worker = async (): Promise<void> => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++]!;
      try {
        const gltf = await withTimeout(loader.loadGlb(job.url), 15000);
        const isWindmill = job.key.startsWith('windmill_');
        let geo = convertMarchlandGlbToBuildingGeometry(gltf.scene, isWindmill ? 'skipSails' : 'all');
        if (geo) {
          geo.computeBoundingBox();
          const frontZ = Math.min(5.2, Math.max(2.6, (geo.boundingBox?.max.z ?? 3.6) + 0.55));
          const yardParts = buildYardSignatureProps(job.bType, frontZ);
          if (yardParts.length > 0) {
            const yardGeo = buildProceduralBuildingGeometry(yardParts);
            const combined = mergeGeometries([geo, yardGeo], false);
            if (combined) {
              geo.dispose();
              yardGeo.dispose();
              combined.computeBoundingSphere();
              geo = combined;
            } else {
              yardGeo.dispose();
            }
          }
          result.set(job.key, geo);
        }
        if (isWindmill && !result.has(WINDMILL_SAILS_KEY)) {
          const sailGeo = convertMarchlandGlbToBuildingGeometry(gltf.scene, 'onlySails');
          if (sailGeo) result.set(WINDMILL_SAILS_KEY, sailGeo);
        }
        // Free raw GLB geometries immediately so peak memory stays low on 3 GB tablets
        gltf.scene.traverse((o) => {
          if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
        });
      } catch {
        // Gracefully fall back to base mediveal-village L1 template if any GLB is absent or times out
      }
      done++;
      onProgress?.(done, total);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));
  return result;
}
