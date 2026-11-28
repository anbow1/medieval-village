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

/** Converts a loaded marchland building GLB scene into a single merged BufferGeometry for `surfaces.buildingMaterial`. */
function convertMarchlandGlbToBuildingGeometry(root: Object3D): BufferGeometry | null {
  root.updateMatrixWorld(true);
  const parts: BufferGeometry[] = [];

  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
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
      const h01 = Math.max(0, Math.min(1, (y + 0.25) / 3.8));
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
  merged.computeBoundingSphere();
  return merged;
}

export type MarchlandBuildingLevelKey = `${BuildingTypeId}_${1 | 2 | 3}`;

interface PartBox {
  readonly kind: 'box' | 'cyl' | 'cone' | 'gable';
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
    const raw =
      s.kind === 'gable'
        ? buildGablePrismGeometry(s.w, s.h, s.d)
        : s.kind === 'cyl'
          ? new CylinderGeometry(s.w * 0.5, s.d * 0.5, s.h, 10)
          : s.kind === 'cone'
            ? new ConeGeometry(s.w * 0.5, s.h, 4)
            : new BoxGeometry(s.w, s.h, s.d);
    if (s.kind === 'cone') raw.rotateY(Math.PI * 0.25);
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
        const geo = convertMarchlandGlbToBuildingGeometry(gltf.scene);
        if (geo) result.set(job.key, geo);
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
