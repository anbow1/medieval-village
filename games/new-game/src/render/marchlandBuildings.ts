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
  const col = new Color();
  if (/^[0-9a-fA-F]{6}$/.test(hexPart)) {
    col.setHex(parseInt(hexPart, 16));
  } else {
    col.setHex(entry.defaultHex);
  }
  // Keep vertex tint luminous enough when multiplied with KTX2 PBR albedo textures
  const boost = entry.isIron ? 1.0 : entry.layer === 3 ? 0.96 : 1.12;
  return {
    layer: entry.layer,
    isIron: entry.isIron,
    r: Math.min(1.0, col.r * boost),
    g: Math.min(1.0, col.g * boost),
    b: Math.min(1.0, col.b * boost),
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
    const ironEnc = tag.isIron ? 0.0 : 1.0;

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
      uv1[i * 2 + 1] = ironEnc;

      // Subtle architectural vertical AO so foundations & eaves read with crisp depth
      const h01 = sailMode === 'onlySails' ? 0.85 : Math.max(0, Math.min(1, (y + 0.25) / 3.8));
      const ao = 0.80 + 0.20 * h01;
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
    const ironEnc = tag.isIron ? 0.0 : 1.0;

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
      uv1[i * 2 + 1] = ironEnc;
      const h01 = Math.max(0, Math.min(1, (py + 0.25) / 5.5));
      const ao = 0.78 + 0.22 * h01;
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
  // 1. Gunsmith (Early Modern half-timbered brick bore-shop with pitched tile roof, forge stack, dormer & musket awning)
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
      // Exterior work bench & iron quench trough
      { kind: 'box', w: 1.35, h: 0.72, d: 0.68, x: 2.95, y: 0.72, z: 0.85, mat: 'ashlar#9a948a' },
      { kind: 'box', w: 1.15, h: 0.12, d: 0.48, x: 2.95, y: 1.05, z: 0.85, mat: 'water#344a50' },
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

  // 2. Powder Mill (heavy stone blast-wall mill with slate gable roof, vertical oak waterwheel/millwheel & saltpetre drying shed)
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
      // Iron-bound powder doors & barrel loading platform
      { kind: 'box', w: 1.15, h: 1.85, d: 0.18, x: 0.25, y: 1.72, z: 2.04, mat: 'beam#4a3522' },
      { kind: 'box', w: 2.4, h: 0.32, d: 1.15, x: 0.35, y: 0.65, z: 2.65, mat: 'boards#7d6245' },
      { kind: 'cyl', w: 0.56, h: 0.78, d: 0.56, x: 1.1, y: 1.18, z: 2.75, mat: 'boards#6a4c2d' },
      { kind: 'cyl', w: 0.56, h: 0.78, d: 0.56, x: -0.55, y: 1.18, z: 2.75, mat: 'boards#6a4c2d' },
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
 * Loads L1/L2/L3 high-detail architectural GLB meshes from `assets/marchland/buildings/`
 * with bounded concurrency (avoids Safari/WebKit connection starvation on iPad/mobile)
 * and registers lightweight procedural meshes for the 5 Ages & Great Buildings (`gunsmith`,
 * `powderMill`, `cathedral`, `townHall`, `manufactory`).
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
  const jobs: { key: MarchlandBuildingLevelKey; url: string }[] = [];
  for (const [bType, prefix] of Object.entries(MARCHLAND_BUILDING_PREFIX) as [BuildingTypeId, string][]) {
    for (const level of levels) {
      jobs.push({
        key: `${bType}_${level}`,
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
        const geo = convertMarchlandGlbToBuildingGeometry(gltf.scene, isWindmill ? 'skipSails' : 'all');
        if (geo) result.set(job.key, geo);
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
