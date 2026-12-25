// Stage 5 Whole 560 x 560 m World Builder (R1, R2, R4, R5, R7, R10):
// Renders all 5 Campaign & Skirmish 560 x 560 m maps (`crossing`, `openField`, `forest`, `valley`, `fortress`)
// with flat draw calls & zero mid-play shader compiles:
//   - Single-height-function TerrainField + 6-layer height-blended TSL terrain + 512x512 GroundWorksMap over 560 m
//   - Unified 1-draw-call physical lakes, meandering rivers & shallow gravel fords (`lakeWater.ts`)
//   - 3-ring Roberts R2 Bézier grass blades tracking camera focus anywhere across 560 x 560 m
//   - 18 medieval buildings (zero embedded textures, shared 12-layer KTX2 array + ground-footing weathering)
//     including Mission 5's monumental `fortress_donzon`, twin destructible wall rings & 12 watchtowers
//   - 420-540 batched 3-species trees with warm sun-backlit foliage translucency + >100 m impostors + R7 shadows
//   - Poly Haven CC0 photogrammetry mossy rocks/boulders, forest ferns, siege cannons, crates, buckets, pier & stumps
//   - 160-185 GPU-bone-instanced MakeHuman CC0 soldiers & villagers (`unitInstancer.ts`, <= 12 draw calls total)
//   - Chimney smoke plumes, swaying golden wheat strips, shoreline reeds, contact shadows & 18% grey CalibrationRig

import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DodecahedronGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  MeshStandardNodeMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Sphere,
  SphereGeometry,
  Vector3,
  type PerspectiveCamera,
  type Material,
  type Scene,
  type Texture,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  float,
  int,
  max,
  mix,
  normalMap,
  normalWorld,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { isHighOrUltra, CALIBRATION, QUALITY_PRESETS, type QualityPreset } from '../config.ts';
import { GroundWorksMap } from '../sim/groundWorks.ts';
import {
  PROP_LOD_THRESHOLDS,
  selectLodLevel,
  TREE_LOD_THRESHOLDS,
  reachFarther,
  type LodLevel,
  type LodThresholds,
} from '../sim/lodMath.ts';
import { computeBuildingStripTransform } from '../sim/economy.ts';
import {
  buildMapLayout,
  type BuildingKind,
  type FarmStripSpec,
  type MapLayoutSpec,
} from '../sim/maps.ts';
import { TerrainField, type MapLayoutId } from '../sim/terrain.ts';
import type { BuildingEntity, SimWorldState } from '../sim/types.ts';
import {
  type AssetLoader,
  type AssetManifest,
  createByteProgressTracker,
} from './assetLoader.ts';
import {
  buildCombatFx,
  type CombatFxHandles,
  type FormationGhostPreview,
  type PlacementGhostPreview,
} from './combatFx.ts';
import { CHUNK_M, chunkedInstances } from './chunks.ts';
import { DynamicClearings } from './clearings.ts';
import { ContactShadowBatch } from './contactShadows.ts';
import { buildLeafyBushGeometry, createLeafCardMaterial } from './foliage.ts';
import { buildGrassField, type GrassFieldHandles } from './grassField.ts';
import { buildHorizon } from './horizon.ts';
import { markStaticInstances } from './instancing.ts';
import { treeMatrix, treePushNode, treeShapeAt } from './treeShape.ts';
import { buildLakeWater, type LakeWaterHandles } from './lakeWater.ts';
import { clusteredIndex } from './farGeometry.ts';
import { ViewCull } from './viewCull.ts';
import { SHADOW_ONLY_LAYER } from './lighting.ts';
import {
  buildSimWorldRenderer,
  type GateLeafHook,
  type SimRendererHandles,
  type StaticBuildingHook,
  type TreeBatchHook,
} from './simRenderer.ts';
import { buildCloudShadowNode, type PhysicalSkyUniforms } from './sky.ts';
import { buildChimneySmoke, type ChimneySmokeHandles } from './smokeFx.ts';
import { loadSurfaceLibrary, type SurfaceLibrary } from './surfaces.ts';
import { buildTerrainMesh, type TerrainRenderHandles } from './terrainMesh.ts';
import { buildTreeShadowGeometry, TREE_SHADOW_HIGH, TREE_SHADOW_LOW } from './treeShadow.ts';
import {
  buildUnitInstancer,
  type InstancedUnitSpawn,
  type UnitInstancerHandles,
} from './unitInstancer.ts';
import { buildMarchlandUnits, type MarchlandUnitsHandles } from './marchlandUnits.ts';
import { loadMarchlandBuildingLevels } from './marchlandBuildings.ts';

/** The cube a far fern's vertices are gathered in, and how high a fern stands (m). */
const FERN_CELL_M = 0.09;
const FERN_HIGH_M = 0.55;
/** The ferns' squares of the map: small, so that the far ones can be thinned while those at the camera stay whole (m). */
const FERN_CHUNK_M = 60;

interface SubMeshPart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
}

interface LodTemplate {
  readonly lod0: Object3D;
  readonly lod1: Object3D;
  readonly lod2: Object3D;
  readonly shadow: Object3D;
  /** A shadow caster made here (trees); without it the model's own `shadow` is used. */
  shadowGeometry?: BufferGeometry;
  readonly impostorTex?: Texture;
  readonly impostorWidthM?: number;
  readonly impostorHeightM?: number;
  readonly impostorBottomSinkM?: number;
}

interface LodActor {
  readonly root: Group;
  readonly lodNodes: readonly [Object3D, Object3D, Object3D];
  readonly shadowNode: Object3D;
  readonly thresholds: LodThresholds;
  level: LodLevel;
}

interface InstancedPlacement {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRad: number;
  readonly scale: number;
  /** A tree's own width and height beside its scale (1 when left out), for its far billboard. */
  readonly width?: number;
  readonly height?: number;
  readonly matrix: Matrix4;
  level: LodLevel;
  hidden?: boolean;
}

interface MultiLodInstancedBatch {
  readonly placements: InstancedPlacement[];
  readonly thresholds: LodThresholds;
  readonly lodBuckets: readonly [InstancedMesh[], InstancedMesh[], InstancedMesh[]];
  readonly impostorMesh: InstancedMesh | null;
  readonly shadowMesh: InstancedMesh | null;
  readonly impostorMat: MeshStandardNodeMaterial | null;
  readonly impostorGeo: BufferGeometry | null;
  readonly shadowDistanceM: number;
  dirtyBuckets: boolean;
}

export interface WorldHandles {
  readonly mapId: MapLayoutId;
  readonly layout: MapLayoutSpec;
  readonly terrain: TerrainField;
  readonly groundWorks: GroundWorksMap;
  readonly syncGroundWorks: () => void;
  readonly surfaces: SurfaceLibrary;
  readonly manifest: AssetManifest;
  readonly grass: GrassFieldHandles;
  readonly units: UnitInstancerHandles;
  readonly combatFx: CombatFxHandles;
  readonly simRenderer: SimRendererHandles;
  readonly update: (dtS: number, cameraPos: Vector3, cameraDir: Vector3, paused: boolean) => void;
  /** Stage 6 live simulation synchronization driving GPU units, combat FX, dynamic buildings, felled trees & GroundWorks. */
  readonly syncSimWorld: (
    dtS: number,
    state: SimWorldState,
    cameraPos: Vector3,
    cameraDir: Vector3,
    selectedRegimentIds: ReadonlySet<number>,
    selectedBuildingId: number | null,
    formationGhost: FormationGhostPreview | null,
    placementGhost: PlacementGhostPreview | null,
    paused: boolean,
    camera?: PerspectiveCamera,
    /** Height of the drawn picture in device pixels: how small a far figure is on the screen. */
    viewportHeightPx?: number,
  ) => void;
  readonly getLodSummary: () => Record<string, number>;
  readonly getWorldMetrics: () => {
    readonly mapId: MapLayoutId;
    readonly grassBlades: number;
    readonly grassTriangles: number;
    readonly treeCount: number;
    readonly rockCount: number;
    readonly fernCount: number;
    readonly buildingCount: number;
    readonly unitCount: number;
    readonly wallSegments: number;
    readonly reedClumps: number;
    readonly wheatClusters: number;
  };
  readonly dispose: () => void;
}

const ZERO_MATRIX = new Matrix4().makeScale(0, 0, 0);
const UP_AXIS = new Vector3(0, 1, 0);
const TEMP_MAT = new Matrix4();
const TEMP_POS = new Vector3();
const TEMP_QUAT = new Quaternion();
const TEMP_SCALE = new Vector3();

/** Converts quantized Meshopt integer attributes cleanly to Float32 before matrix baking or instancing. */
function dequantizeGeometry(src: BufferGeometry): BufferGeometry {
  const geo = src.clone();
  for (const name of Object.keys(geo.attributes)) {
    const attr = geo.getAttribute(name);
    if (!attr) continue;
    const isFloat = attr.array instanceof Float32Array && !attr.normalized;
    if (!isFloat) {
      const itemSize = attr.itemSize;
      const out = new Float32Array(attr.count * itemSize);
      for (let i = 0; i < attr.count; i++) {
        out[i * itemSize] = attr.getX(i);
        if (itemSize > 1) out[i * itemSize + 1] = attr.getY(i);
        if (itemSize > 2) out[i * itemSize + 2] = attr.getZ(i);
        if (itemSize > 3) out[i * itemSize + 3] = attr.getW(i);
      }
      geo.setAttribute(name, new Float32BufferAttribute(out, itemSize));
    }
  }
  return geo;
}

/** Synthesizes world-scale box-projected UVs for decimated GLB LODs (e.g. boulder_lod1/2) that lost TEXCOORD_0. */
function ensureBoxProjectedUv(geo: BufferGeometry): void {
  if (geo.getAttribute('uv')) return;
  const pos = geo.getAttribute('position');
  if (!pos || pos.count === 0) return;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const nor = geo.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const ax = nor ? Math.abs(nor.getX(i)) : 0;
    const ay = nor ? Math.abs(nor.getY(i)) : 1;
    const az = nor ? Math.abs(nor.getZ(i)) : 0;
    if (ay >= ax && ay >= az) {
      uvs[i * 2] = px * 0.5;
      uvs[i * 2 + 1] = pz * 0.5;
    } else if (ax >= az) {
      uvs[i * 2] = pz * 0.5;
      uvs[i * 2 + 1] = py * 0.5;
    } else {
      uvs[i * 2] = px * 0.5;
      uvs[i * 2 + 1] = py * 0.5;
    }
  }
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
}

function materialUsesUv(mat: Material): boolean {
  const m = mat as unknown as Record<string, unknown>;
  return Boolean(m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.aoMap || m.alphaMap || m.emissiveMap);
}

function extractStaticParts(root: Object3D, materialOverride?: Material): SubMeshPart[] {
  root.updateMatrixWorld(true);
  const parts: SubMeshPart[] = [];
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const geo = dequantizeGeometry(o.geometry as BufferGeometry);
    geo.applyMatrix4(o.matrixWorld);
    const mat = materialOverride ?? (Array.isArray(o.material) ? o.material[0] : o.material);
    if (mat && materialUsesUv(mat)) ensureBoxProjectedUv(geo);
    geo.computeBoundingSphere();
    if (mat) parts.push({ geometry: geo, material: mat });
  });
  return parts;
}

/**
 * Upgrades alpha-tested foliage materials (oak/pine/birch canopies & Poly Haven ferns) with warm
 * sun-backlit subsurface translucency (`pow(max(0, dot(-V, uSunDir)), 3.0)`) using zero extra textures!
 */
function upgradeFoliageTranslucency(
  srcMat: Material,
  skyUniforms: PhysicalSkyUniforms,
  disposables: Material[],
  strength = 0.26,
  isTree = false,
): Material {
  if (!(srcMat instanceof MeshStandardMaterial) || !srcMat.map) return srcMat;
  const mat = new MeshStandardNodeMaterial({
    map: srcMat.map,
    normalMap: srcMat.normalMap,
    roughnessMap: srcMat.roughnessMap,
    metalnessMap: srcMat.metalnessMap,
    aoMap: srcMat.aoMap,
    roughness: Math.max(0.68, srcMat.roughness),
    metalness: 0.0,
    alphaTest: srcMat.alphaTest > 0 ? srcMat.alphaTest : 0.42,
    side: DoubleSide,
    vertexColors: srcMat.vertexColors,
  });
  mat.name = `${srcMat.name || 'Foliage'}_SSS`;

  const V = normalize(cameraPosition.sub(positionWorld));
  const backDot = max(float(0.0), dot(V.negate(), skyUniforms.uSunDir));
  const sss = pow(backDot, float(3.0)).mul(float(strength));
  const texSample = texture(srcMat.map, uv(0));
  const texRgb = texSample.rgb;

  // Gentle vertex-shader canopy wind sway (cycle-free local coords + dual-frequency gust & leaf flutter)
  const heightW = clamp(positionLocal.y.sub(0.8).div(5.5), float(0.0), float(1.0));
  const tWind = skyUniforms.uWaterTimeS;
  const gust = sin(tWind.mul(1.12).add(positionLocal.x.mul(0.82)).add(positionLocal.z.mul(0.64))).mul(0.11);
  const flutter = cos(tWind.mul(2.75).add(positionLocal.y.mul(1.85)).sub(positionLocal.x.mul(1.35))).mul(0.032);
  const swayed = positionLocal.add(
    vec3(gust.add(flutter).mul(heightW), float(0.0), gust.mul(0.62).sub(flutter.mul(0.7)).mul(heightW)),
  );
  mat.positionNode = isTree ? swayed.add(treePushNode(positionLocal)) : swayed;

  // Subtle per-tree organic hue variation (rich deep forest green <-> warm late-summer olive/gold) + cloud shadow
  const treeVar = sin(positionWorld.x.mul(0.19).add(cos(positionWorld.z.mul(0.17)).mul(1.8)))
    .mul(cos(positionWorld.z.mul(0.21).sub(positionWorld.x.mul(0.13))))
    .mul(0.5)
    .add(0.5);
  const leafTint = mix(vec3(0.86, 0.94, 0.86), vec3(1.12, 1.03, 0.84), treeVar);
  const cloudShade = buildCloudShadowNode(positionWorld.xz, skyUniforms, 0.18);
  // IMPORTANT: in r186 NodeMaterial, colorNode overrides map RGB+A — always preserve texSample.rgb & texSample.a!
  mat.colorNode = texRgb.mul(leafTint).mul(cloudShade);
  mat.opacityNode = texSample.a;

  // Warm golden-olive transmitted leaf glow on backlit canopy edges
  mat.emissiveNode = texRgb.mul(skyUniforms.uSunGlowColor).mul(vec3(1.15, 1.05, 0.52)).mul(sss).mul(cloudShade);
  disposables.push(mat);
  return mat;
}

/** A trunk's own material with the push that sets one tree's crown apart from the next (see treeShape.ts). */
function treeBarkMaterial(src: Material, disposables: Material[]): Material {
  if (!(src instanceof MeshStandardMaterial)) return src;
  const mat = new MeshStandardNodeMaterial({
    map: src.map,
    normalMap: src.normalMap,
    roughnessMap: src.roughnessMap,
    metalnessMap: src.metalnessMap,
    aoMap: src.aoMap,
    color: src.color,
    roughness: src.roughness,
    metalness: src.metalness,
    side: src.side,
    vertexColors: src.vertexColors,
  });
  mat.normalScale.copy(src.normalScale);
  mat.name = `${src.name || 'Bark'}_Tree`;
  mat.positionNode = positionLocal.add(treePushNode(positionLocal));
  disposables.push(mat);
  return mat;
}

/**
 * Matches LOD1/LOD2 materials strictly from LOD0 by object role (`canopy` / `trunk`) FIRST,
 * then by material name (fixes deduplicated placeholder materials on trees).
 */
function applySharedMaterialsFromLod0(
  lod0: Object3D,
  target: Object3D,
  skyUniforms: PhysicalSkyUniforms,
  disposables: Material[],
  isFoliageAsset = false,
  isTree = false,
): void {
  const byName = new Map<string, Material>();
  const byRole = new Map<string, Material>();
  let fallback: Material | null = null;

  lod0.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    let m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!m) return;
    const isLeaf =
      isFoliageAsset &&
      (o.name.toLowerCase().includes('canopy') ||
        o.name.toLowerCase().includes('leaf') ||
        o.name.toLowerCase().includes('fern') ||
        (m instanceof MeshStandardMaterial && m.alphaTest > 0));
    if (isLeaf && !(m instanceof MeshStandardNodeMaterial)) {
      m = upgradeFoliageTranslucency(m, skyUniforms, disposables, 0.26, isTree);
      o.material = m;
    } else if (isTree && !isLeaf && !(m instanceof MeshStandardNodeMaterial)) {
      m = treeBarkMaterial(m, disposables);
      o.material = m;
    }
    if (!fallback) fallback = m;
    if (m.name) byName.set(m.name, m);
    const n = o.name.toLowerCase();
    if (n.includes('canopy') || n.includes('leaf')) byRole.set('canopy', m);
    if (n.includes('trunk') || n.includes('bark')) byRole.set('trunk', m);
  });

  target.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const n = o.name.toLowerCase();
    let matched: Material | undefined;
    if (n.includes('canopy') || n.includes('leaf')) matched = byRole.get('canopy');
    else if (n.includes('trunk') || n.includes('bark')) matched = byRole.get('trunk');
    if (!matched) {
      const cur = Array.isArray(o.material) ? o.material[0] : o.material;
      if (cur?.name) matched = byName.get(cur.name);
    }
    if (matched ?? fallback) {
      o.material = (matched ?? fallback)!;
    }
  });
}

function setShadowProxyFlags(root: Object3D, shadowMat: Material): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    o.material = shadowMat;
    o.castShadow = true;
    o.receiveShadow = false;
    o.layers.set(SHADOW_ONLY_LAYER);
  });
}

function setVisibleMeshFlags(root: Object3D, overrideMat?: Material): void {
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    if (overrideMat) o.material = overrideMat;
    o.castShadow = false;
    o.receiveShadow = true;
    o.layers.set(0);
  });
}

/** Builds a swaying golden wheat field batch across all farm strips on the map (1 draw call!). */
function buildWheatField(
  terrain: TerrainField,
  strips: readonly FarmStripSpec[],
  quality: QualityPreset,
): {
  mesh: InstancedMesh;
  uWindTime: { value: number };
  count: number;
  syncDynamicFarms: (buildings: readonly BuildingEntity[]) => void;
  dispose: () => void;
} {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const stalkCount = 8;
  let vBase = 0;
  for (let s = 0; s < stalkCount; s++) {
    const a = (s / stalkCount) * Math.PI * 2 + 0.25;
    const rad = 0.05 + (s % 2) * 0.11;
    const ox = Math.cos(a) * rad;
    const oz = Math.sin(a) * rad;
    const dx = Math.cos(a + 0.8);
    const dz = Math.sin(a + 0.8);
    const h = 0.78 + (s % 3) * 0.14;
    const lean = 0.22;
    const w0 = 0.068;
    const w1 = 0.052;
    const pts: readonly [number, number, number, number, number, number][] = [
      [ox - dx * w0, -0.02, oz - dz * w0, 0.28, 0.23, 0.08],
      [ox + dx * w0, -0.02, oz + dz * w0, 0.28, 0.23, 0.08],
      [ox + Math.cos(a) * lean * 0.45 - dx * w1, h * 0.58, oz + Math.sin(a) * lean * 0.45 - dz * w1, 0.58, 0.45, 0.14],
      [ox + Math.cos(a) * lean * 0.45 + dx * w1, h * 0.58, oz + Math.sin(a) * lean * 0.45 + dz * w1, 0.58, 0.45, 0.14],
      [ox + Math.cos(a) * lean, h, oz + Math.sin(a) * lean, 0.78, 0.60, 0.19],
    ];
    for (const [px, py, pz, cr, cg, cb] of pts) {
      positions.push(px, py, pz);
      normals.push(Math.cos(a) * 0.22, 0.96, Math.sin(a) * 0.22);
      colors.push(cr, cg, cb);
    }
    indices.push(vBase, vBase + 1, vBase + 3, vBase, vBase + 3, vBase + 2, vBase + 2, vBase + 3, vBase + 4);
    vBase += 5;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);

  const uWindTime = uniform(0.0);
  const mat = new MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    side: DoubleSide,
  });
  mat.name = 'MarchlandWheatFieldMat';
  const bend = clamp(positionLocal.y, float(0.0), float(1.0));
  const sway = sin(uWindTime.mul(1.85).add(positionLocal.x.mul(2.5))).mul(0.065).mul(bend).mul(bend);
  mat.positionNode = positionLocal.add(vec3(sway, float(0.0), sway.mul(0.55)));

  const spacingM = quality === 'ultra' ? 0.44 : quality === 'high' ? 0.56 : quality === 'low' ? 0.78 : quality === 'veryLow' ? 1.65 : 1.15;
  const maxC = quality === 'ultra' ? 4000 : 2400;
  const mesh = new InstancedMesh(geo, mat, maxC);
  mesh.name = 'MarchlandWheatClusters';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  markStaticInstances(mesh);

  const dummy = new Object3D();
  const populateFromStrips = (
    activeStrips: readonly { readonly cx: number; readonly cz: number; readonly lenM: number; readonly widM: number; readonly yawRad: number; readonly growth01: number }[],
  ): number => {
    let seed = 101;
    const nextRand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    let count = 0;
    for (const st of activeStrips) {
      if (st.growth01 <= 0.01) continue;
      const ca = Math.cos(st.yawRad);
      const sa = Math.sin(st.yawRad);
      const nx = Math.max(2, Math.floor((st.lenM - 0.35) / spacingM));
      const nz = Math.max(2, Math.floor((st.widM - 0.35) / spacingM));
      const hScale = 0.28 + 0.82 * st.growth01;
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          if (count >= maxC) break;
          const lx = -st.lenM * 0.46 + (ix + 0.5 + (nextRand() - 0.5) * 0.42) * ((st.lenM * 0.92) / nx);
          const lz = -st.widM * 0.46 + (iz + 0.5 + (nextRand() - 0.5) * 0.42) * ((st.widM * 0.92) / nz);
          const wx = st.cx + lx * ca - lz * sa;
          const wz = st.cz + lx * sa + lz * ca;
          dummy.position.set(wx, terrain.heightAt(wx, wz), wz);
          dummy.rotation.set(0, nextRand() * Math.PI * 2, 0);
          const s = 0.85 + nextRand() * 0.36;
          dummy.scale.set(s, s * (0.9 + nextRand() * 0.25) * hScale, s);
          dummy.updateMatrix();
          mesh.setMatrixAt(count++, dummy.matrix);
        }
      }
    }
    if (count === 0) {
      mesh.setMatrixAt(0, ZERO_MATRIX);
      mesh.count = 1;
      mesh.visible = false;
    } else {
      mesh.visible = true;
      mesh.count = count;
    }
    const uploadCount = Math.max(1, count);
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, uploadCount * 16);
    mesh.instanceMatrix.needsUpdate = true;
    return count;
  };

  const initialCount = populateFromStrips(
    strips.map((s) => ({ ...s, growth01: 1.0 })),
  );

  const syncDynamicFarms = (buildings: readonly BuildingEntity[]): void => {
    const dynStrips: { cx: number; cz: number; lenM: number; widM: number; yawRad: number; growth01: number }[] = [];
    for (const b of buildings) {
      if (b.hp <= 0 || b.buildProgress < 1 || b.type !== 'farm') continue;
      for (let si = 0; si < b.strips.length; si++) {
        const st = b.strips[si]!;
        const tr = computeBuildingStripTransform(b, si);
        const g01 =
          st.phase === 'ready'
            ? 1.0
            : st.phase === 'growing'
              ? Math.max(0.22, st.growth01)
              : st.phase === 'sowing'
                ? 0.18
                : 0.08;
        dynStrips.push({ ...tr, growth01: g01 });
      }
    }
    populateFromStrips(dynStrips);
  };

  return {
    mesh,
    uWindTime,
    count: initialCount,
    syncDynamicFarms,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Builds swaying shoreline reeds tucked along riverbanks & lake margins (1 draw call!). */
function buildShorelineReeds(
  terrain: TerrainField,
  quality: QualityPreset,
): { mesh: InstancedMesh; uWindTime: { value: number }; count: number; dispose: () => void } {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const bladeCount = 6;
  let vBase = 0;
  for (let b = 0; b < bladeCount; b++) {
    const a = (b / bladeCount) * Math.PI * 2;
    const rad = 0.08 + (b % 2) * 0.09;
    const ox = Math.cos(a) * rad;
    const oz = Math.sin(a) * rad;
    const h = 0.92 + (b % 3) * 0.26;
    const lean = 0.24;
    const w = 0.048;
    const dx = -Math.sin(a) * w;
    const dz = Math.cos(a) * w;
    const pts: readonly [number, number, number, number, number, number][] = [
      [ox - dx, -0.04, oz - dz, 0.14, 0.20, 0.08],
      [ox + dx, -0.04, oz + dz, 0.14, 0.20, 0.08],
      [ox + Math.cos(a) * lean * 0.5 - dx * 0.65, h * 0.55, oz + Math.sin(a) * lean * 0.5 - dz * 0.65, 0.24, 0.34, 0.12],
      [ox + Math.cos(a) * lean * 0.5 + dx * 0.65, h * 0.55, oz + Math.sin(a) * lean * 0.5 + dz * 0.65, 0.24, 0.34, 0.12],
      [ox + Math.cos(a) * lean, h, oz + Math.sin(a) * lean, 0.42, 0.44, 0.16],
    ];
    for (const [px, py, pz, cr, cg, cb] of pts) {
      positions.push(px, py, pz);
      normals.push(Math.cos(a) * 0.25, 0.95, Math.sin(a) * 0.25);
      colors.push(cr, cg, cb);
    }
    indices.push(vBase, vBase + 1, vBase + 3, vBase, vBase + 3, vBase + 2, vBase + 2, vBase + 3, vBase + 4);
    vBase += 5;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);

  const uWindTime = uniform(0.0);
  const mat = new MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: DoubleSide,
  });
  mat.name = 'MarchlandShoreReedsMat';
  const bend = clamp(positionLocal.y, float(0.0), float(1.2));
  const sway = sin(uWindTime.mul(1.55).add(positionLocal.z.mul(2.0))).mul(0.09).mul(bend).mul(bend);
  mat.positionNode = positionLocal.add(vec3(sway, float(0.0), sway.mul(0.5)));

  const matrices: Matrix4[] = [];
  const dummy = new Object3D();
  let seed = 707;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const target = quality === 'ultra' ? 1000 : quality === 'high' ? 640 : quality === 'low' ? 260 : quality === 'veryLow' ? 0 : 60;
  const wl = terrain.config.river?.waterLevelM ?? terrain.config.lake.waterLevelM;
  // Reeds grow in beds: once one clump has found the water's edge, the next ones stand around it.
  let bedX = 0;
  let bedZ = 0;
  let bedLeft = 0;
  for (let attempt = 0; attempt < target * 45 && matrices.length < target; attempt++) {
    const inBed = bedLeft > 0;
    if (inBed) bedLeft--;
    const x = inBed ? bedX + (rand() + rand() - 1) * 5.5 : (rand() - 0.5) * 440;
    const z = inBed ? bedZ + (rand() + rand() - 1) * 5.5 : (rand() - 0.5) * 440;
    const h = terrain.heightAt(x, z);
    if (h > wl - (inBed ? 0.34 : 0.16) && h < wl + 0.14) {
      if (!inBed) {
        bedX = x;
        bedZ = z;
        bedLeft = 34;
      }
      dummy.position.set(x, h, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const s = 0.78 + rand() * 0.55;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      matrices.push(dummy.matrix.clone());
    }
  }

  const maxC = Math.max(1, matrices.length);
  const mesh = new InstancedMesh(geo, mat, maxC);
  mesh.name = 'MarchlandShorelineReeds';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  if (matrices.length === 0) {
    mesh.setMatrixAt(0, ZERO_MATRIX);
    mesh.count = 1;
    mesh.visible = false;
  } else {
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]!);
    mesh.count = matrices.length;
  }
  markStaticInstances(mesh);

  return {
    mesh,
    uWindTime,
    count: matrices.length,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Builds the Stage 1/3/4/5 18% grey CalibrationRig on flat clear ground for EV100 checks. */
function buildCalibrationRig(x: number, y: number, z: number): { group: Group; dispose: () => void } {
  const group = new Group();
  group.name = 'CalibrationRig';
  group.position.set(x, y, z);

  const cubeSize = CALIBRATION.cubeSizeM;
  const plinthGeo = new BoxGeometry(4.4, 0.44, 3.2);
  const cardGeo = new BoxGeometry(cubeSize, cubeSize, cubeSize);
  const sphereGeo = new SphereGeometry(0.48, 32, 20);

  const plinthMat = new MeshStandardNodeMaterial({ color: 0x3b3833, roughness: 0.92, metalness: 0.0 });
  const cardMat = new MeshStandardNodeMaterial({
    roughness: CALIBRATION.greyRoughness,
    metalness: 0.0,
  });
  cardMat.name = 'GreyCard18Material';
  cardMat.color.setRGB(CALIBRATION.greyReflectanceLinear, CALIBRATION.greyReflectanceLinear, CALIBRATION.greyReflectanceLinear);

  const diffuseMat = new MeshStandardNodeMaterial({
    roughness: CALIBRATION.greyRoughness,
    metalness: 0.0,
  });
  diffuseMat.color.setRGB(CALIBRATION.greyReflectanceLinear, CALIBRATION.greyReflectanceLinear, CALIBRATION.greyReflectanceLinear);

  const glossyMat = new MeshStandardNodeMaterial({ color: 0x808080, roughness: 0.14, metalness: 0.94 });

  const plinth = new Mesh(plinthGeo, plinthMat);
  plinth.position.y = 0.06;
  plinth.receiveShadow = true;
  group.add(plinth);

  const card = new Mesh(cardGeo, cardMat);
  card.name = 'GreyCard18Cube';
  card.position.set(0, 0.28 + cubeSize * 0.5, -0.15);
  card.castShadow = true;
  card.receiveShadow = true;
  group.add(card);

  const dSphere = new Mesh(sphereGeo, diffuseMat);
  dSphere.position.set(-1.38, 0.76, 0.35);
  dSphere.castShadow = true;
  dSphere.receiveShadow = true;
  group.add(dSphere);

  const gSphere = new Mesh(sphereGeo, glossyMat);
  gSphere.position.set(1.38, 0.76, 0.35);
  gSphere.castShadow = true;
  gSphere.receiveShadow = true;
  group.add(gSphere);

  return {
    group,
    dispose() {
      plinthGeo.dispose();
      cardGeo.dispose();
      sphereGeo.dispose();
      plinthMat.dispose();
      cardMat.dispose();
      diffuseMat.dispose();
      glossyMat.dispose();
    },
  };
}

/** Builds subtle historical stone cairn & heraldic banner poles for the 3 strategic capture points. */
function buildCapturePointMarkers(
  terrain: TerrainField,
  layout: MapLayoutSpec,
  buildingMat: Material,
): { group: Group; dispose: () => void } {
  const group = new Group();
  group.name = 'StrategicCapturePoints';
  const poleGeo = new BoxGeometry(0.14, 5.2, 0.14);
  const flagGeo = new BoxGeometry(1.75, 0.92, 0.06);
  const cairnGeo = new BoxGeometry(1.65, 0.72, 1.65);
  {
    const count = cairnGeo.getAttribute('position').count;
    const uv1 = new Float32Array(count * 2);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      uv1[i * 2] = 8 / 11; // Rubble stone layer
      uv1[i * 2 + 1] = 0.0;
      col[i * 3] = 0.88;
      col[i * 3 + 1] = 0.86;
      col[i * 3 + 2] = 0.82;
    }
    cairnGeo.setAttribute('uv1', new Float32BufferAttribute(uv1, 2));
    cairnGeo.setAttribute('color', new Float32BufferAttribute(col, 3));
  }
  const poleMat = new MeshStandardNodeMaterial({ color: 0x4b3b2c, roughness: 0.88, metalness: 0.0 });
  const flagMat = new MeshStandardNodeMaterial({ color: 0xc29e4a, roughness: 0.84, metalness: 0.0 });

  for (const cp of layout.capturePoints) {
    const y = terrain.heightAt(cp.x, cp.z);
    const holder = new Group();
    holder.name = cp.id;
    holder.position.set(cp.x, y, cp.z);

    const cairn = new Mesh(cairnGeo, buildingMat);
    cairn.position.y = 0.25;
    cairn.receiveShadow = true;
    holder.add(cairn);

    const pole = new Mesh(poleGeo, poleMat);
    pole.position.y = 2.6;
    holder.add(pole);

    const flag = new Mesh(flagGeo, flagMat);
    flag.position.set(0.92, 4.65, 0);
    holder.add(flag);

    group.add(holder);
  }

  return {
    group,
    dispose() {
      poleGeo.dispose();
      flagGeo.dispose();
      cairnGeo.dispose();
      poleMat.dispose();
      flagMat.dispose();
    },
  };
}

/** Helper building a multi-LOD GPU InstancedMesh batch (trees, mossy rocks, walls, cannons, repeated buildings). */
/**
 * One impostor material per billboard texture: a material per chunk gave every
 * tree chunk its own shader build (48 extra programs on a 4×4 chunk map).
 */
const impostorMatByTex = new WeakMap<Texture, MeshStandardNodeMaterial>();

function impostorMaterial(tex: Texture, name: string): MeshStandardNodeMaterial {
  let mat = impostorMatByTex.get(tex);
  if (!mat) {
    mat = new MeshStandardNodeMaterial({ map: tex, alphaTest: 0.45, roughness: 0.94, metalness: 0.0, side: DoubleSide });
    mat.name = `${name}_impostorMat`;
    impostorMatByTex.set(tex, mat);
  }
  return mat;
}

function buildImpostorGeometry(tpl: LodTemplate): BufferGeometry {
  const heightM = tpl.impostorHeightM ?? 10.5;
  const geo = new PlaneGeometry(tpl.impostorWidthM ?? 8.5, heightM);
  const planeUv = geo.getAttribute('uv');
  for (let i = 0; i < planeUv.count; i++) planeUv.setY(i, 1.0 - planeUv.getY(i));
  geo.translate(0, heightM * 0.5 - (tpl.impostorBottomSinkM ?? 0.35), 0);
  return geo;
}

/**
 * Re-uploads only the instances in use. Tree batches are marked static (see
 * shareStaticInstanceShaders) so their matrices come as an attribute sized past
 * the uniform-buffer limit; without a range every LOD swap would upload all of it.
 */
function uploadInstances(m: InstancedMesh): void {
  m.instanceMatrix.clearUpdateRanges();
  m.instanceMatrix.addUpdateRange(0, Math.max(1, m.count) * 16);
  m.instanceMatrix.needsUpdate = true;
}

function createMultiLodBatch(
  scene: Scene,
  namePrefix: string,
  tpl: LodTemplate,
  placements: InstancedPlacement[],
  thresholds: LodThresholds,
  shadowMat: Material,
  materialOverride: Material | undefined,
  shadowDistanceM: number,
  enableShadows = true,
  chunkBoundingSphere?: Sphere,
): MultiLodInstancedBatch {
  const maxC = Math.max(1, placements.length);
  const lodParts = [
    extractStaticParts(tpl.lod0, materialOverride),
    extractStaticParts(tpl.lod1, materialOverride),
    extractStaticParts(tpl.lod2, materialOverride),
  ] as const;
  const shadowGeo = !enableShadows
    ? null
    : (tpl.shadowGeometry ?? extractStaticParts(tpl.shadow, shadowMat)[0]?.geometry ?? null);
  const applyCullSphere = (im: InstancedMesh): void => {
    if (chunkBoundingSphere) {
      im.frustumCulled = true;
      im.boundingSphere = chunkBoundingSphere.clone();
    } else {
      im.frustumCulled = false;
    }
  };

  const lodBuckets: [InstancedMesh[], InstancedMesh[], InstancedMesh[]] = [[], [], []];
  for (let li = 0; li < 3; li++) {
    for (let pi = 0; pi < lodParts[li]!.length; pi++) {
      const part = lodParts[li]![pi]!;
      const im = new InstancedMesh(part.geometry, part.material, maxC);
      im.name = `${namePrefix}_lod${li}_p${pi}`;
      im.castShadow = false;
      im.receiveShadow = true;
      applyCullSphere(im);
      im.setMatrixAt(0, ZERO_MATRIX);
      im.count = 1;
      im.instanceMatrix.needsUpdate = true;
      markStaticInstances(im);
      scene.add(im);
      lodBuckets[li]!.push(im);
    }
  }

  // Optional >100 m matte billboard impostor (trees)
  let impostorMesh: InstancedMesh | null = null;
  let impostorMat: MeshStandardNodeMaterial | null = null;
  let impostorGeo: BufferGeometry | null = null;
  if (tpl.impostorTex) {
    impostorGeo = buildImpostorGeometry(tpl);
    impostorMat = impostorMaterial(tpl.impostorTex, namePrefix.replace(/_-?\d+:-?\d+$/, ''));
    impostorMesh = new InstancedMesh(impostorGeo, impostorMat, maxC);
    impostorMesh.name = `${namePrefix}_impostors`;
    impostorMesh.castShadow = false;
    impostorMesh.receiveShadow = true;
    applyCullSphere(impostorMesh);
    impostorMesh.setMatrixAt(0, ZERO_MATRIX);
    impostorMesh.count = 1;
    impostorMesh.instanceMatrix.needsUpdate = true;
    markStaticInstances(impostorMesh);
    scene.add(impostorMesh);
  }

  // Coarse opaque R7 shadow proxy InstancedMesh (layer 1)
  let shadowMesh: InstancedMesh | null = null;
  if (shadowGeo) {
    shadowMesh = new InstancedMesh(shadowGeo, shadowMat, maxC);
    shadowMesh.name = `${namePrefix}_shadow`;
    shadowMesh.castShadow = true;
    shadowMesh.receiveShadow = false;
    applyCullSphere(shadowMesh);
    shadowMesh.layers.set(SHADOW_ONLY_LAYER);
    shadowMesh.setMatrixAt(0, ZERO_MATRIX);
    shadowMesh.count = 1;
    shadowMesh.instanceMatrix.needsUpdate = true;
    markStaticInstances(shadowMesh);
    scene.add(shadowMesh);
  }

  return {
    placements,
    thresholds,
    lodBuckets,
    impostorMesh,
    shadowMesh,
    impostorMat,
    impostorGeo,
    shadowDistanceM,
    dirtyBuckets: true,
  };
}

/**
 * Builds the complete 560 x 560 m Stage 5 World for any of the 5 campaign/skirmish maps!
 */
/**
 * Builds organic woodland undergrowth bushes tucked along forest edges & glade fringes
 * (ported from FPS/marchland landView.ts buildBushes; 1 single instanced draw call, skipped on Minimal).
 */
function buildForestUndergrowthBushes(
  scene: Scene,
  terrain: TerrainField,
  layout: MapLayoutSpec,
  quality: QualityPreset,
  disposableMats: Material[],
  disposableGeos: BufferGeometry[],
): { meshes: InstancedMesh[]; texture: Texture | null } {
  if (quality === 'minimal' || quality === 'veryLow' || layout.trees.length === 0) return { meshes: [], texture: null };

  const bushGeo = buildLeafyBushGeometry(isHighOrUltra(quality) ? 18 : 12, 0.85, 0.94, 41);
  disposableGeos.push(bushGeo);
  const { material: bushMat, texture: bushTex } = createLeafCardMaterial();
  disposableMats.push(bushMat);

  const maxBushes = quality === 'ultra' ? 520 : quality === 'high' ? 360 : 180;
  const matrices: Matrix4[] = [];
  const tints: Color[] = [];
  let seed = 40413;
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const step = Math.max(1, Math.floor(layout.trees.length / maxBushes));
  for (let i = 0; i < layout.trees.length && matrices.length < maxBushes; i += step) {
    const tr = layout.trees[i]!;
    const a = rand() * Math.PI * 2;
    const dist = 2.6 + rand() * 3.8;
    const bx = tr.x + Math.cos(a) * dist;
    const bz = tr.z + Math.sin(a) * dist;
    if (Math.abs(bx) > terrain.halfSizeM - 10 || Math.abs(bz) > terrain.halfSizeM - 10) continue;
    if (terrain.waterDepthAt(bx, bz) > 0.02 || terrain.isImpassable(bx, bz)) continue;
    let blocked = false;
    for (const b of layout.buildings) {
      if (Math.hypot(bx - b.x, bz - b.z) < Math.max(b.yardRx, b.yardRz) + 3.0) {
        blocked = true;
        break;
      }
    }
    if (blocked) continue;
    const by = terrain.heightAt(bx, bz);
    const sc = 0.72 + rand() * 0.74;
    TEMP_POS.set(bx, by - 0.05, bz);
    TEMP_QUAT.setFromAxisAngle(UP_AXIS, rand() * Math.PI * 2);
    TEMP_SCALE.set(sc, sc * (0.82 + rand() * 0.36), sc);
    matrices.push(new Matrix4().compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE));
    const tone = 0.82 + rand() * 0.34;
    tints.push(new Color(tone, tone * 1.05, tone * 0.88));
  }

  if (matrices.length === 0) return { meshes: [], texture: bushTex };
  const meshes = chunkedInstances(bushGeo, bushMat, { matrices, colours: tints }, 'MarchlandUndergrowthBushes', false, true);
  for (const m of meshes) scene.add(m);
  return { meshes, texture: bushTex };
}

interface AmbientBirdsHandles {
  readonly mesh: InstancedMesh;
  readonly update: (simTimeS: number) => void;
}

/**
 * High-altitude soaring crows/hawks circling lazily above the medieval village & woods (Manor Lords atmosphere).
 * Strictly 1 instanced draw call (16 birds × 8 triangles = 128 triangles total):
 *   - Sculpted body + head/beak + fanned tail + swept inner/outer wings
 *   - Independent per-bird phase (`aBirdPhase`), intermittent wingbeat bursts + calm V-dihedral gliding
 *   - Natural banking roll into turns + terrain-relative altitude (never clips mountain maps!)
 */
function buildAmbientBirds(
  scene: Scene,
  terrain: TerrainField,
  layout: MapLayoutSpec,
  skyUniforms: PhysicalSkyUniforms,
  disposableMats: Material[],
  disposableGeos: BufferGeometry[],
): AmbientBirdsHandles {
  // 8-triangle bird silhouette facing +Z: slender torso/head, fanned wedge tail, swept inner & outer wings
  const positions = new Float32Array([
    // Slender body & head (+Z nose)
    0.0, 0.02, 0.44,   -0.09, 0.0, 0.08,    0.09, 0.0, 0.08,
    -0.09, 0.0, 0.08,   0.0, -0.02, -0.26,  0.09, 0.0, 0.08,
    // Fanned tail feathers (-Z)
    -0.05, 0.0, -0.22, -0.18, 0.01, -0.52,  0.0, 0.01, -0.48,
    0.05, 0.0, -0.22,   0.0, 0.01, -0.48,   0.18, 0.01, -0.52,
    // Left inner + swept outer wing
    -0.07, 0.01, 0.16, -0.54, 0.06, 0.04,  -0.06, 0.0, -0.18,
    -0.54, 0.06, 0.04, -1.08, 0.02, -0.18, -0.22, 0.0, -0.16,
    // Right inner + swept outer wing
    0.07, 0.01, 0.16,   0.06, 0.0, -0.18,   0.54, 0.06, 0.04,
    0.54, 0.06, 0.04,   0.22, 0.0, -0.16,   1.08, 0.02, -0.18,
  ]);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  disposableGeos.push(geo);

  const count = 16;
  const phaseArr = new Float32Array(count);
  let seed = 9187;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    phaseArr[i] = rand() * Math.PI * 2;
  }
  geo.setAttribute('aBirdPhase', new InstancedBufferAttribute(phaseArr, 1));

  const mat = new MeshBasicNodeMaterial({
    color: 0x242220,
    side: DoubleSide,
    fog: true,
  });
  mat.name = 'MarchlandAmbientBirdsMat';
  // Per-bird independent phase + intermittent flap-then-glide bursts (3-4 beats -> 2-3 s dihedral glide!)
  const span = abs(positionLocal.x);
  const bPhase = attribute('aBirdPhase', 'float');
  const t = skyUniforms.uWaterTimeS;
  const glideGate = smoothstep(float(0.05), float(0.55), sin(t.mul(0.68).add(bPhase.mul(2.3))));
  const wingBeat = sin(t.mul(6.4).add(bPhase.mul(5.1))).mul(0.32).mul(glideGate);
  const dihedralGlide = float(0.08).mul(float(1.0).sub(glideGate));
  const wingY = wingBeat.add(dihedralGlide).mul(span).mul(span);
  mat.positionNode = positionLocal.add(vec3(float(0.0), wingY, float(0.0)));
  disposableMats.push(mat);

  interface BirdOrbit {
    readonly cx: number;
    readonly cz: number;
    readonly radiusM: number;
    readonly baseAltM: number;
    readonly omega: number;
    readonly phase: number;
    readonly dir: 1 | -1;
    readonly scale: number;
  }

  const orbits: BirdOrbit[] = [];
  for (let i = 0; i < count; i++) {
    const anchorX = i < 8 ? layout.playerKeepXZ[0] : (rand() - 0.5) * 260;
    const anchorZ = i < 8 ? layout.playerKeepXZ[1] : (rand() - 0.5) * 260;
    const cx = Math.max(-210, Math.min(210, anchorX + (rand() - 0.5) * 90));
    const cz = Math.max(-210, Math.min(210, anchorZ + (rand() - 0.5) * 90));
    const groundY = Math.max(0, terrain.heightAt(cx, cz));
    orbits.push({
      cx,
      cz,
      radiusM: 28 + rand() * 54,
      baseAltM: groundY + 24 + rand() * 18,
      omega: 0.13 + rand() * 0.12,
      phase: phaseArr[i]!,
      dir: rand() > 0.5 ? 1 : -1,
      scale: 0.68 + rand() * 0.36,
    });
  }

  const mesh = new InstancedMesh(geo, mat, count);
  mesh.name = 'MarchlandAmbientBirds';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  markStaticInstances(mesh);
  scene.add(mesh);

  const bPos = new Vector3();
  const bEuler = new Euler();
  const bQuat = new Quaternion();
  const bScale = new Vector3();
  const bMat = new Matrix4();

  const update = (simTimeS: number): void => {
    for (let i = 0; i < count; i++) {
      const o = orbits[i]!;
      const ang = o.phase + simTimeS * o.omega * o.dir;
      const x = o.cx + Math.cos(ang) * o.radiusM;
      const z = o.cz + Math.sin(ang) * o.radiusM;
      const climbWave = Math.sin(ang * 2.0 + o.phase);
      const y = o.baseAltM + climbWave * 2.6;
      // Tangent heading along circular soaring track + natural inward banking roll + gentle climb pitch
      const tx = -Math.sin(ang) * o.dir;
      const tz = Math.cos(ang) * o.dir;
      const yaw = Math.atan2(tx, tz);
      const bankRoll = -o.dir * (0.24 + 0.08 * Math.cos(ang * 2.0 + o.phase));
      const pitch = -Math.cos(ang * 2.0 + o.phase) * 0.07;
      bPos.set(x, y, z);
      bEuler.set(pitch, yaw, bankRoll, 'YXZ');
      bQuat.setFromEuler(bEuler);
      bScale.set(o.scale, o.scale, o.scale);
      bMat.compose(bPos, bQuat, bScale);
      mesh.setMatrixAt(i, bMat);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0);

  return { mesh, update };
}

export async function buildStage5World(
  scene: Scene,
  loader: AssetLoader,
  quality: QualityPreset,
  anisotropy: number,
  skyUniforms: PhysicalSkyUniforms,
  mapId: MapLayoutId,
  onProgress: (loadedBytes: number, totalBytes: number) => void,
  onStage?: (label: string, frac01: number) => void,
): Promise<WorldHandles> {
  const layout = buildMapLayout(mapId);
  const terrain = new TerrainField(layout.terrainConfig);

  const isVeryLow = quality === 'veryLow';
  const isMinimalOrLower = quality === 'minimal' || isVeryLow;
  const enableShadows = QUALITY_PRESETS[quality].shadowCascades > 0;

  // Dynamic GroundWorksMap: 1024x1024 (~0.84 m/texel) on 860 m Three Lords maps (non-minimal), 512x512 (~1.09 m) on 560 m maps!
  const groundWorksRes = layout.terrainConfig.sizeM > 600 && !isMinimalOrLower ? 1024 : 512;
  const groundWorks = new GroundWorksMap(groundWorksRes, layout.terrainConfig.sizeM);
  for (const road of layout.roads) {
    groundWorks.stampRoadPolyline(road, 2.0, 1.8);
  }
  for (const tr of layout.trees) {
    const crownR = tr.species === 'oak' ? 5.0 : tr.species === 'pine' ? 3.8 : 4.0;
    groundWorks.stampTreeCanopy(tr.x, tr.z, crownR * tr.scale, 0.78);
  }
  // Stamp clear rocky gravel pads under all Stone & Iron Ore outcrops so deposits pop visually on meadows!
  for (const oc of layout.outcrops) {
    groundWorks.stampYard(oc.x, oc.z, 7.5, 7.5, 0.76);
  }
  // Keep calibration plinth cleanly surrounded by short grass/clear pad
  groundWorks.stampYard(layout.calibrationXZ[0], layout.calibrationXZ[1], 3.8, 3.8, 0.35);

  const manifest = (await fetch('assets/manifest.json').then((r) => r.json())) as AssetManifest;
  const tracker = createByteProgressTracker(manifest.totalBytes, onProgress);

  // 1. Load 12-layer KTX2 surface library (zero extra textures for all 18 buildings & terrain!)
  const surfaces = await loadSurfaceLibrary(loader, anisotropy, tracker, quality, skyUniforms);

  // 2. Terrain mesh (untiled on High, puddles & cloud shadows) + physical lakes/rivers + 3-ring grass + 360° horizon hills
  const terrainHandles: TerrainRenderHandles = buildTerrainMesh(terrain, groundWorks, surfaces, quality, skyUniforms);
  scene.add(terrainHandles.mesh);

  const waterHandles: LakeWaterHandles = buildLakeWater(terrain, skyUniforms, terrainHandles.heightGrid, quality);
  scene.add(waterHandles.mesh);

  const shadowProxyMat = new MeshStandardNodeMaterial({ color: 0x333333, roughness: 1.0, metalness: 0.0 });
  shadowProxyMat.name = 'Stage5ShadowProxyMat';
  // Leaf clumps are flat: both their sides must stop the light.
  const leafShadowMat = new MeshStandardNodeMaterial({ color: 0x333333, roughness: 1.0, metalness: 0.0, side: DoubleSide });
  leafShadowMat.name = 'Stage5LeafShadowMat';
  leafShadowMat.shadowSide = DoubleSide;
  leafShadowMat.positionNode = positionLocal.add(treePushNode(positionLocal));
  const disposableMats: Material[] = [shadowProxyMat, leafShadowMat];
  const disposableGeos: BufferGeometry[] = [];

  const horizonHandles = buildHorizon(scene, terrain.halfSizeM, quality, disposableMats, disposableGeos);
  const bushHandles = buildForestUndergrowthBushes(scene, terrain, layout, quality, disposableMats, disposableGeos);
  const clearings = new DynamicClearings();
  for (const bm of bushHandles.meshes) clearings.add(bm, 1.1);
  const ambientBirds = buildAmbientBirds(scene, terrain, layout, skyUniforms, disposableMats, disposableGeos);
  if (isVeryLow) ambientBirds.mesh.visible = false;

  const grass = buildGrassField(
    terrain,
    groundWorks,
    terrainHandles.heightTexture,
    terrainHandles.groundWorksTexture,
    quality,
    skyUniforms,
    surfaces.photoTerrain?.albedoArray ?? null,
  );
  for (const gm of grass.meshes) scene.add(gm);

  // Helper to load a 4-LOD static template (or single LOD on minimal/veryLow buildings to cut 99 GLB fetches -> 33!)
  const loadLodTemplate = async (
    basePath: string,
    opts?: {
      overrideMat?: Material;
      impostorUrl?: string;
      impostorW?: number;
      impostorH?: number;
      impostorSink?: number;
      isFoliage?: boolean;
      isTree?: boolean;
      singleLod?: 1 | 2;
    },
  ): Promise<LodTemplate> => {
    if (opts?.singleLod && opts.overrideMat) {
      const gSingle = await loader.loadGlb(`${basePath}_lod${opts.singleLod}.glb`, tracker);
      setVisibleMeshFlags(gSingle.scene, opts.overrideMat);
      const dummyShadow = gSingle.scene.clone(false);
      dummyShadow.visible = false;
      return {
        lod0: gSingle.scene,
        lod1: gSingle.scene,
        lod2: gSingle.scene,
        shadow: dummyShadow,
      };
    }
    const [g0, g1, g2, gSh, impTex] = await Promise.all([
      loader.loadGlb(`${basePath}_lod0.glb`, tracker),
      loader.loadGlb(`${basePath}_lod1.glb`, tracker),
      loader.loadGlb(`${basePath}_lod2.glb`, tracker),
      enableShadows ? loader.loadGlb(`${basePath}_shadow.glb`, tracker) : Promise.resolve(null),
      opts?.impostorUrl ? loader.loadKtx2(opts.impostorUrl, true, tracker) : Promise.resolve(undefined),
    ]);
    if (opts?.overrideMat) {
      setVisibleMeshFlags(g0.scene, opts.overrideMat);
      setVisibleMeshFlags(g1.scene, opts.overrideMat);
      setVisibleMeshFlags(g2.scene, opts.overrideMat);
    } else {
      applySharedMaterialsFromLod0(g0.scene, g1.scene, skyUniforms, disposableMats, opts?.isFoliage, opts?.isTree);
      applySharedMaterialsFromLod0(g0.scene, g2.scene, skyUniforms, disposableMats, opts?.isFoliage, opts?.isTree);
      setVisibleMeshFlags(g0.scene);
      setVisibleMeshFlags(g1.scene);
      setVisibleMeshFlags(g2.scene);
    }
    const shadowScene = gSh ? gSh.scene : g2.scene.clone(false);
    if (gSh) setShadowProxyFlags(shadowScene, shadowProxyMat);
    else shadowScene.visible = false;
    return {
      lod0: g0.scene,
      lod1: g1.scene,
      lod2: g2.scene,
      shadow: shadowScene,
      impostorTex: impTex,
      impostorWidthM: opts?.impostorW,
      impostorHeightM: opts?.impostorH,
      impostorBottomSinkM: opts?.impostorSink,
    };
  };

  // Pre-load all map building kinds + all player-buildable zero-texture templates (~1.1 MB total, 0 extra textures -> 0 mid-play GPU pipelines!)
  const ALWAYS_BUILDABLE_KINDS: readonly BuildingKind[] = [
    'keep_l1',
    'house_l1',
    'woodcutter_l1',
    'sawmill_l1',
    'forester_l1',
    'hunter_l1',
    'quarry_l1',
    'iron_mine_l1',
    'farm_l1',
    'vineyard_l1',
    'winery_l1',
    'windmill_l1',
    'bakery_l1',
    'brewery_l1',
    'pig_farm_l1',
    'butcher_l1',
    'tavern_l1',
    'tannery_l1',
    'smelter_l1',
    'smithy_l1',
    'armourer_l1',
    'fletcher_l1',
    'stable_l1',
    'barracks_l1',
    'gun_foundry_l1',
    'watchtower_l1',
    'gate_l1',
    'chapel_l1',
    'market_l1',
    'well_l1',
    'storehouse_l1',
    'fisher_l1',
  ];
  const usedBuildingKinds = Array.from(new Set([...layout.buildings.map((b) => b.kind), ...ALWAYS_BUILDABLE_KINDS]));
  const buildingTemplates = new Map<BuildingKind, LodTemplate>();
  const buildingSingleLod: 1 | 2 | undefined = isVeryLow ? 2 : quality === 'minimal' ? 1 : undefined;
  // Concurrency 6 keeps HTTP/2 streams full on iPad Safari while cutting boot waterfall in half!
  let bldCursor = 0;
  const bldWorker = async (): Promise<void> => {
    while (bldCursor < usedBuildingKinds.length) {
      const kind = usedBuildingKinds[bldCursor++]!;
      const tpl = await loadLodTemplate(`assets/buildings/${kind}`, {
        overrideMat: surfaces.buildingMaterial,
        singleLod: buildingSingleLod,
      });
      buildingTemplates.set(kind, tpl);
    }
  };
  await Promise.all(Array.from({ length: 6 }, () => bldWorker()));

  // Load wall_segment (always available for dynamic wall construction), 3 tree species, rocks, fern, cannon, and props in parallel!
  // On minimal/veryLow, skip high-poly Poly Haven ferns (379 x 879 = 333k tris); on veryLow also skip decorative barrels/crates/buckets.
  const hasCannons = layout.props.some((p) => p.kind === 'cannon');
  const [
    wallTpl,
    oakTpl,
    pineTpl,
    birchTpl,
    rockATpl,
    rockBTpl,
    boulderTpl,
    cannonTpl,
    fernGltf,
    barrelGltf,
    crateGltf,
    bucketGltf,
    pierGltf,
    stumpGltf,
    saplingGltf,
  ] = await Promise.all([
    loadLodTemplate('assets/buildings/wall_segment', { overrideMat: surfaces.buildingMaterial, singleLod: buildingSingleLod }),
    loadLodTemplate('assets/trees/oak', { impostorUrl: 'assets/trees/oak_impostor.ktx2', impostorW: 11.8, impostorH: 11.8, impostorSink: 0.35, isFoliage: true, isTree: true }),
    loadLodTemplate('assets/trees/pine', { impostorUrl: 'assets/trees/pine_impostor.ktx2', impostorW: 13.0, impostorH: 13.0, impostorSink: 0.40, isFoliage: true, isTree: true }),
    loadLodTemplate('assets/trees/birch', { impostorUrl: 'assets/trees/birch_impostor.ktx2', impostorW: 11.2, impostorH: 11.2, impostorSink: 0.70, isFoliage: true, isTree: true }),
    loadLodTemplate('assets/nature/rock_moss_a'),
    loadLodTemplate('assets/nature/rock_moss_b'),
    loadLodTemplate('assets/nature/boulder'),
    hasCannons ? loadLodTemplate('assets/units/cannon') : Promise.resolve(null),
    isMinimalOrLower ? Promise.resolve(null) : loader.loadGlb('assets/nature/fern_lod0.glb', tracker),
    isVeryLow ? Promise.resolve(null) : loader.loadGlb(quality === 'minimal' ? 'assets/props/barrel_lod2.glb' : 'assets/props/barrel_lod0.glb', tracker),
    isVeryLow ? Promise.resolve(null) : loader.loadGlb('assets/props/crate_lod0.glb', tracker),
    isVeryLow ? Promise.resolve(null) : loader.loadGlb('assets/props/bucket_lod0.glb', tracker),
    loader.loadGlb('assets/props/pier_lod0.glb', tracker),
    loader.loadGlb('assets/trees/stump_lod0.glb', tracker),
    loader.loadGlb('assets/trees/sapling_lod0.glb', tracker),
  ]);

  // Upgrade Poly Haven fern foliage with backlit subsurface translucency!
  fernGltf?.scene.traverse((o: Object3D) => {
    if (!(o instanceof Mesh)) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m) o.material = upgradeFoliageTranslucency(m, skyUniforms, disposableMats, 0.32);
  });

  // 3. Place Buildings: all buildings (including spinning windmills) and wall segments are rendered dynamically by `simRenderer`
  // (`MarchlandBld_*`, `DynBld_*`, and `DynWalls`) from `state.buildings` & `state.walls` so there are zero duplicate GPU pipelines
  // and zero ghost walls/buildings in Tutorial or Skirmish mode! Only `gate_l1` (opening oak gate leaves) uses static LOD actors.
  const lodActors: LodActor[] = [];
  const multiLodBatches: MultiLodInstancedBatch[] = [];
  const windmillSails: Object3D[] = [];
  const smokePositions: Vector3[] = [];
  const staticBuildings: StaticBuildingHook[] = [];
  const staticGates: GateLeafHook[] = [];
  const treeHooks: TreeBatchHook[] = [];
  const animatedBuildingKinds = new Set<BuildingKind>(['gate_l1']);

  // Keep architectural timber framing, chapel belfries & watchtower galleries sharp across full RTS views
  const stage5BuildingLod: LodThresholds = { lod1M: 75, lod2M: 155, hysteresisM: 4.0 };

  // Group buildings by kind
  const buildingsByKind = new Map<BuildingKind, typeof layout.buildings[number][]>();
  for (const b of layout.buildings) {
    const arr = buildingsByKind.get(b.kind) ?? [];
    arr.push(b);
    buildingsByKind.set(b.kind, arr);
  }

  for (const [kind, list] of buildingsByKind) {
    const tpl = buildingTemplates.get(kind)!;

    // Extract any `smoke_0` emitter offset from LOD0
    const findSmokeOffset = (rootObj: Object3D): Vector3 | null => {
      let out: Vector3 | null = null;
      rootObj.updateMatrixWorld(true);
      rootObj.traverse((o) => {
        if (!out && o.name.toLowerCase().includes('smoke')) {
          out = new Vector3();
          o.getWorldPosition(out);
        }
      });
      return out;
    };
    const smokeOffset = findSmokeOffset(tpl.lod0);

    // Non-animated buildings are rendered by simRenderer's pre-warmed DynBld_<kind> instanced pools.
    // Record static chimney smoke for Fortress Donżon (standard Keeps emit dynamic level-matched smoke in simRenderer).
    if (!animatedBuildingKinds.has(kind)) {
      if (smokeOffset && kind === 'fortress_donzon') {
        for (const b of list) {
          const y = terrain.heightAt(b.x, b.z);
          const sx = b.x + smokeOffset.x * Math.cos(b.yawRad) + smokeOffset.z * Math.sin(b.yawRad);
          const sz = b.z - smokeOffset.x * Math.sin(b.yawRad) + smokeOffset.z * Math.cos(b.yawRad);
          smokePositions.push(new Vector3(sx, y + smokeOffset.y, sz));
        }
      }
      continue;
    }

    // Individual LOD actor for animated buildings (Windmill rotating sails, Gate opening oak leaves)
    for (const b of list) {
      const y = terrain.heightAt(b.x, b.z);
      const root = new Group();
      root.name = `Bld_${kind}`;
      root.position.set(b.x, y, b.z);
      root.rotation.y = b.yawRad;

      const n0 = tpl.lod0.clone(true);
      const n1 = tpl.lod1.clone(true);
      const n2 = tpl.lod2.clone(true);
      const sh = tpl.shadow.clone(true);
      n1.visible = false;
      n2.visible = false;
      root.add(n0, n1, n2, sh);
      scene.add(root);

      // Register rotating windmill sails & animated oak gate leaves
      if (kind === 'windmill_l1') {
        for (const node of [n0, n1, n2]) {
          node.traverse((o) => {
            if (o.name.toLowerCase().includes('sails')) windmillSails.push(o);
          });
        }
      } else if (kind === 'gate_l1') {
        for (const node of [n0, n1, n2]) {
          let leafL: Object3D | null = null;
          let leafR: Object3D | null = null;
          node.traverse((o) => {
            if (o.name === 'leaf_l') {
              o.rotation.y = -1.12;
              leafL = o;
            }
            if (o.name === 'leaf_r') {
              o.rotation.y = 1.12;
              leafR = o;
            }
          });
          staticGates.push({ x: b.x, z: b.z, leafL, leafR });
        }
      }

      lodActors.push({
        root,
        lodNodes: [n0, n1, n2],
        shadowNode: sh,
        thresholds: stage5BuildingLod,
        level: 0,
      });
      staticBuildings.push({
        x: b.x,
        z: b.z,
        isGate: kind === 'gate_l1',
        setVisible: (vis) => {
          root.visible = vis;
        },
      });
    }
  }

  // 5. Batched 3-Species Forest (`oak`, `pine`, `birch`, 420-540+ trees in <= 24 draw calls total!)
  // Tighten LOD distances on minimal/veryLow so Adreno 510 / 3 GB tablets spend GPU budget on silhouettes & gameplay.
  const treeLodThresholds: LodThresholds = isVeryLow
    ? { lod1M: 0, lod2M: 14, impostorM: 42, hysteresisM: 2.5 }
    : quality === 'minimal'
      ? { lod1M: 18, lod2M: 42, impostorM: 76, hysteresisM: 3.0 }
      : reachFarther(TREE_LOD_THRESHOLDS, QUALITY_PRESETS[quality].detailReach);
  const propLodThresholds: LodThresholds = isVeryLow
    ? { lod1M: 0, lod2M: 0, hysteresisM: 2.0 }
    : quality === 'minimal'
      ? { lod1M: 12, lod2M: 28, hysteresisM: 2.0 }
      : reachFarther(PROP_LOD_THRESHOLDS, QUALITY_PRESETS[quality].detailReach);

  const treeTpls: Record<'oak' | 'pine' | 'birch', LodTemplate> = {
    oak: oakTpl,
    pine: pineTpl,
    birch: birchTpl,
  };
  horizonHandles.plant(
    (['pine', 'oak'] as const).flatMap((sp) => {
      const tpl = treeTpls[sp];
      if (!tpl.impostorTex) return [];
      const geometry = buildImpostorGeometry(tpl);
      disposableGeos.push(geometry);
      return [{ geometry, material: impostorMaterial(tpl.impostorTex, `Trees_${sp}`) }];
    }),
  );
  for (const sp of ['oak', 'pine', 'birch'] as const) {
    const list = layout.trees.filter((t) => t.species === sp);
    if (list.length === 0) continue;
    if (enableShadows) {
      const crown = extractStaticParts(treeTpls[sp].lod1).find((p) => p.material.alphaTest > 0)?.geometry;
      const trunk = extractStaticParts(treeTpls[sp].lod2).find((p) => p.material.alphaTest === 0)?.geometry ?? null;
      if (crown) {
        treeTpls[sp].shadowGeometry = buildTreeShadowGeometry(
          crown,
          trunk,
          isHighOrUltra(quality) ? TREE_SHADOW_HIGH : TREE_SHADOW_LOW,
          sp.charCodeAt(0),
        );
        disposableGeos.push(treeTpls[sp].shadowGeometry);
      }
    }
    // Bucket trees into 150x150 m spatial chunks (like chunks.ts) so off-screen forests are frustum-culled in camera & CSM shadow passes!
    const chunkMap = new Map<string, InstancedPlacement[]>();
    for (const t of list) {
      const y = terrain.heightAt(t.x, t.z);
      const shape = treeShapeAt(sp, t.x, t.z);
      const pl: InstancedPlacement = {
        x: t.x,
        y,
        z: t.z,
        yawRad: t.yawRad,
        scale: t.scale,
        width: shape.width,
        height: shape.height,
        matrix: treeMatrix(shape, t.x, y, t.z, t.yawRad, t.scale),
        level: 0,
      };
      const key = `${Math.floor(t.x / CHUNK_M)}:${Math.floor(t.z / CHUNK_M)}`;
      let arr = chunkMap.get(key);
      if (!arr) {
        arr = [];
        chunkMap.set(key, arr);
      }
      arr.push(pl);
    }

    const chunkEntries = new Map<string, { placements: InstancedPlacement[]; batch: MultiLodInstancedBatch }>();
    for (const [key, placements] of chunkMap) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const pl of placements) {
        if (pl.x < minX) minX = pl.x;
        if (pl.x > maxX) maxX = pl.x;
        if (pl.y < minY) minY = pl.y;
        if (pl.y > maxY) maxY = pl.y;
        if (pl.z < minZ) minZ = pl.z;
        if (pl.z > maxZ) maxZ = pl.z;
      }
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5 + 5.0;
      const cz = (minZ + maxZ) * 0.5;
      let maxDistSq = 0;
      for (const pl of placements) {
        const dSq = (pl.x - cx) ** 2 + (pl.y + 5.0 - cy) ** 2 + (pl.z - cz) ** 2;
        if (dSq > maxDistSq) maxDistSq = dSq;
      }
      // Pad radius by 14 m to encompass full oak/pine crown height & lateral spread without edge popping
      const sphere = new Sphere(new Vector3(cx, cy, cz), Math.sqrt(maxDistSq) + 14.0);
      const tBatch = createMultiLodBatch(
        scene,
        `Trees_${sp}_${key}`,
        treeTpls[sp],
        placements,
        treeLodThresholds,
        leafShadowMat,
        undefined,
        145,
        enableShadows,
        sphere,
      );
      multiLodBatches.push(tBatch);
      chunkEntries.set(key, { placements, batch: tBatch });
    }

    treeHooks.push({
      species: sp,
      setTreeVisible: (x, z, vis) => {
        const key = `${Math.floor(x / CHUNK_M)}:${Math.floor(z / CHUNK_M)}`;
        const entry = chunkEntries.get(key);
        if (!entry) return;
        for (const pl of entry.placements) {
          if (Math.abs(pl.x - x) < 0.8 && Math.abs(pl.z - z) < 0.8) {
            const wantHidden = !vis;
            if (Boolean(pl.hidden) !== wantHidden) {
              pl.hidden = wantHidden;
              entry.batch.dirtyBuckets = true;
            }
            break;
          }
        }
      },
    });
  }

  // 6. Poly Haven CC0 Photogrammetry Mossy Rocks & Boulders (multi-LOD instanced!)
  // Also flanks every Stone Quarry & Iron Ore outcrop with real photogrammetry boulders at 0 extra draw calls!
  const rockTpls: Record<'rock_moss_a' | 'rock_moss_b' | 'boulder', LodTemplate> = {
    rock_moss_a: rockATpl,
    rock_moss_b: rockBTpl,
    boulder: boulderTpl,
  };
  const outcropBoulders: { kind: 'rock_moss_a' | 'rock_moss_b' | 'boulder'; x: number; z: number; yawRad: number; scale: number }[] = [];
  layout.outcrops.forEach((o, i) => {
    const baseYaw = (i * 1.9 + 0.3) % (Math.PI * 2);
    if (o.kind === 'stone') {
      // 3 flanking photogrammetry boulders around each quarry crag for organic geological silhouette
      outcropBoulders.push(
        { kind: 'boulder', x: o.x + Math.cos(baseYaw + 0.5) * 3.1, z: o.z + Math.sin(baseYaw + 0.5) * 3.1, yawRad: baseYaw + 0.8, scale: 1.55 },
        { kind: 'rock_moss_a', x: o.x + Math.cos(baseYaw + 2.6) * 3.4, z: o.z + Math.sin(baseYaw + 2.6) * 3.4, yawRad: baseYaw + 1.9, scale: 1.45 },
        { kind: 'rock_moss_b', x: o.x + Math.cos(baseYaw + 4.5) * 2.9, z: o.z + Math.sin(baseYaw + 4.5) * 2.9, yawRad: baseYaw + 3.1, scale: 1.35 },
      );
    } else {
      // 2 mossy rocks framing the dark metallic iron-ore seam
      outcropBoulders.push(
        { kind: 'rock_moss_b', x: o.x + Math.cos(baseYaw + 1.1) * 3.2, z: o.z + Math.sin(baseYaw + 1.1) * 3.2, yawRad: baseYaw + 0.4, scale: 1.35 },
        { kind: 'boulder', x: o.x + Math.cos(baseYaw + 3.9) * 3.0, z: o.z + Math.sin(baseYaw + 3.9) * 3.0, yawRad: baseYaw + 2.2, scale: 1.25 },
      );
    }
  });
  for (const rk of ['rock_moss_a', 'rock_moss_b', 'boulder'] as const) {
    const list = [
      ...(isVeryLow ? [] : layout.rocks.filter((r) => r.kind === rk)),
      ...outcropBoulders.filter((r) => r.kind === rk),
    ];
    if (list.length === 0) continue;
    const placements: InstancedPlacement[] = list.map((r) => {
      const y = terrain.heightAt(r.x, r.z) - 0.14 * r.scale;
      TEMP_POS.set(r.x, y, r.z);
      TEMP_QUAT.setFromAxisAngle(UP_AXIS, r.yawRad);
      TEMP_SCALE.set(r.scale, r.scale, r.scale);
      return { x: r.x, y, z: r.z, yawRad: r.yawRad, scale: r.scale, matrix: new Matrix4().compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE), level: 0 };
    });
    multiLodBatches.push(
      createMultiLodBatch(
        scene,
        `Nature_${rk}`,
        rockTpls[rk],
        placements,
        propLodThresholds,
        shadowProxyMat,
        undefined,
        115,
        enableShadows,
      ),
    );
  }

  const staticInstancedMeshes: InstancedMesh[] = [];

  // 6b. Sculpted PBR Stone Quarry & Metallic Iron Ore Outcrops (real KTX2 rock albedo/normal/ORM + moss + ore veins!)
  if (layout.outcrops.length > 0) {
    const buildCraggyRockCluster = (
      specs: readonly [number, number, number, number, number, number, number, number][],
      ridgeAmp: number,
      seedOffset: number,
    ): BufferGeometry => {
      const parts: BufferGeometry[] = [];
      specs.forEach(([tx, ty, tz, sx, sy, sz, ry, rx], idx) => {
        // Detail 1 gives natural cleft rock ridges instead of faceted low-poly balls
        const g = new DodecahedronGeometry(1.0, 1);
        const pos = g.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          let vx = pos.getX(i);
          let vy = pos.getY(i);
          let vz = pos.getZ(i);
          // Stepped geological strata & craggy angular cleavage
          const n1 = Math.sin(vx * 3.4 + idx * 1.9 + seedOffset) * Math.cos(vz * 3.1 - vy * 2.4);
          const n2 = Math.sin(vy * 5.2 + vx * 2.1 - vz * 2.8) * 0.5;
          const strata = Math.sin(vy * 7.5 + idx) * 0.08;
          const rScale = 1.0 + (n1 * 0.65 + n2 * 0.35) * ridgeAmp + strata;
          vx *= rScale * sx;
          vy *= rScale * sy;
          vz *= rScale * sz;
          // Slightly flatten top quarry ledges & flare damp base into earth
          if (vy > sy * 0.52) vy = sy * 0.52 + (vy - sy * 0.52) * 0.55;
          if (vy < 0) {
            vx *= 1.12;
            vz *= 1.12;
          }
          pos.setXYZ(i, vx, vy, vz);
        }
        g.rotateX(rx);
        g.rotateY(ry);
        g.translate(tx, ty, tz);
        const nonIdx = g.index ? g.toNonIndexed() : g;
        nonIdx.computeVertexNormals();
        // Box-projected UVs (world-metre scale) so Poly Haven KTX2 rock textures wrap cleanly with zero stretching!
        const p2 = nonIdx.getAttribute('position');
        const n2 = nonIdx.getAttribute('normal');
        const uvs = new Float32Array(p2.count * 2);
        for (let i = 0; i < p2.count; i++) {
          const px = p2.getX(i);
          const py = p2.getY(i);
          const pz = p2.getZ(i);
          const ax = Math.abs(n2.getX(i));
          const ay = Math.abs(n2.getY(i));
          const az = Math.abs(n2.getZ(i));
          if (ay >= ax && ay >= az) {
            uvs[i * 2] = px * 0.36;
            uvs[i * 2 + 1] = pz * 0.36;
          } else if (ax >= az) {
            uvs[i * 2] = pz * 0.36;
            uvs[i * 2 + 1] = py * 0.36;
          } else {
            uvs[i * 2] = px * 0.36;
            uvs[i * 2 + 1] = py * 0.36;
          }
        }
        nonIdx.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
        parts.push(nonIdx);
        if (nonIdx !== g) g.dispose();
      });
      const merged = mergeGeometries(parts, false)!;
      for (const p of parts) p.dispose();
      return merged;
    };

    // Main quarry crag + flanking ledges + scattered loose quarried boulders around perimeter
    const quarrySpecs: readonly [number, number, number, number, number, number, number, number][] = [
      [0.0, 1.45, 0.0, 2.55, 2.35, 2.05, 0.25, 0.10],
      [-2.15, 1.05, 0.72, 1.95, 1.55, 1.65, 1.05, -0.15],
      [2.10, 1.12, -0.68, 2.05, 1.72, 1.68, 2.15, 0.12],
      [0.48, 0.78, 2.05, 1.85, 1.20, 1.48, 0.85, -0.08],
      [-1.32, 0.74, -1.95, 1.70, 1.18, 1.52, 2.55, 0.14],
      [3.25, 0.42, 1.65, 1.15, 0.68, 0.95, 1.55, -0.10],
      [-3.35, 0.38, -1.15, 1.08, 0.62, 0.92, 0.55, 0.12],
      [1.85, 0.32, 3.10, 0.88, 0.52, 0.78, 2.10, -0.06],
      [-1.95, 0.30, 2.95, 0.75, 0.46, 0.82, 0.95, 0.08],
    ];
    const stoneOutcropGeo = buildCraggyRockCluster(quarrySpecs, 0.20, 1.3);
    disposableGeos.push(stoneOutcropGeo);

    const oreSpecs: readonly [number, number, number, number, number, number, number, number][] = [
      [0.0, 1.65, 0.0, 2.35, 2.65, 1.95, 0.45, 0.16],
      [-1.95, 1.15, 0.85, 1.75, 1.85, 1.55, 1.35, -0.22],
      [2.05, 1.25, -0.75, 1.85, 1.95, 1.58, 2.40, 0.18],
      [0.55, 0.88, 1.95, 1.65, 1.35, 1.38, 0.95, -0.14],
      [-1.25, 0.82, -1.85, 1.58, 1.32, 1.42, 2.75, 0.16],
      [2.95, 0.48, 1.45, 1.10, 0.78, 0.95, 1.75, -0.12],
      [-3.05, 0.44, -1.05, 1.02, 0.72, 0.88, 0.65, 0.14],
    ];
    const oreOutcropGeo = buildCraggyRockCluster(oreSpecs, 0.28, 7.9);
    disposableGeos.push(oreOutcropGeo);

    // 1) Textured Pale Limestone / Granite Stone Quarry Material (Poly Haven KTX2 rock + mossy crevices)
    const stoneMat = new MeshStandardNodeMaterial({ roughness: 1.0, metalness: 0.0 });
    stoneMat.name = 'MarchlandStoneOutcropMat';
    {
      const rUv = uv(0);
      const alb = texture(surfaces.albedoArray, rUv).depth(int(8)).rgb;
      const nor = texture(surfaces.normalArray, rUv).depth(int(8)).rgb;
      const orm = texture(surfaces.ormArray, rUv).depth(int(8));
      const strataBand = sin(positionLocal.y.mul(3.8).add(sin(positionLocal.x.mul(1.7)).mul(1.2))).mul(0.5).add(0.5);
      const limestone = alb.mul(mix(vec3(0.92, 0.94, 0.96), vec3(1.18, 1.15, 1.08), strataBand));
      // Natural moss & damp earth creeping up the lower rock skirt + upward-facing crevices
      const mossMask = clamp(
        float(1.0)
          .sub(smoothstep(float(0.15), float(1.35), positionLocal.y))
          .mul(0.75)
          .add(smoothstep(float(0.62), float(0.92), normalWorld.y).mul(0.32)),
        0.0,
        0.65,
      );
      const mossy = mix(limestone, vec3(0.18, 0.25, 0.11), mossMask.mul(0.55));
      const cloudShade = buildCloudShadowNode(positionWorld.xz, skyUniforms, 0.18);
      stoneMat.colorNode = clamp(mossy.mul(mix(float(0.74), float(1.0), orm.r)).mul(cloudShade), vec3(0.03), vec3(0.82));
      stoneMat.normalNode = normalMap(nor, vec2(1.15, 1.15));
      stoneMat.roughnessNode = clamp(orm.g.mul(0.95), 0.58, 0.96);
      stoneMat.metalnessNode = float(0.04);
    }
    disposableMats.push(stoneMat);

    // 2) Dark ironstone with rusty bands and dull grey ore seams: ore is rock, not polished metal, so it only glints.
    const oreMat = new MeshStandardNodeMaterial({ roughness: 1.0, metalness: 0.0 });
    oreMat.name = 'MarchlandIronOreOutcropMat';
    {
      const rUv = uv(0);
      const alb = texture(surfaces.albedoArray, rUv).depth(int(8)).rgb;
      const nor = texture(surfaces.normalArray, rUv).depth(int(8)).rgb;
      const orm = texture(surfaces.ormArray, rUv).depth(int(8));
      const veinField = sin(
        positionLocal.x.mul(2.8).add(positionLocal.y.mul(3.6)).sub(positionLocal.z.mul(2.2))
          .add(sin(positionLocal.z.mul(4.5).add(positionLocal.y.mul(2.1))).mul(1.1)),
      )
        .mul(0.5)
        .add(0.5);
      const metalVein = smoothstep(float(0.68), float(0.88), veinField);
      const rustHalo = smoothstep(float(0.52), float(0.74), veinField).mul(float(1.0).sub(metalVein));
      const ironstone = alb.mul(vec3(0.62, 0.55, 0.50));
      const withRust = mix(ironstone, alb.mul(vec3(1.05, 0.52, 0.27)), rustHalo.mul(0.75));
      const withIron = mix(withRust, alb.mul(vec3(0.46, 0.47, 0.50)), metalVein.mul(0.8));
      const cloudShade = buildCloudShadowNode(positionWorld.xz, skyUniforms, 0.18);
      oreMat.colorNode = clamp(withIron.mul(mix(float(0.72), float(1.0), orm.r)).mul(cloudShade), vec3(0.02), vec3(0.80));
      oreMat.normalNode = normalMap(nor, vec2(1.25, 1.25));
      oreMat.roughnessNode = mix(clamp(orm.g, 0.62, 0.96), float(0.52), metalVein);
      oreMat.metalnessNode = metalVein.mul(0.22);
    }
    disposableMats.push(oreMat);

    const stoneOutcrops = layout.outcrops.filter((o) => o.kind === 'stone');
    const oreOutcrops = layout.outcrops.filter((o) => o.kind !== 'stone');

    if (stoneOutcrops.length > 0) {
      const stoneMesh = new InstancedMesh(stoneOutcropGeo, stoneMat, stoneOutcrops.length);
      stoneMesh.name = 'MarchlandStoneOutcrops';
      stoneMesh.castShadow = true;
      stoneMesh.receiveShadow = true;
      stoneMesh.frustumCulled = false;
      markStaticInstances(stoneMesh);
      stoneOutcrops.forEach((o, i) => {
        const y = terrain.heightAt(o.x, o.z) - 0.24;
        const yaw = (i * 1.9 + 0.3) % (Math.PI * 2);
        TEMP_POS.set(o.x, y, o.z);
        TEMP_QUAT.setFromAxisAngle(UP_AXIS, yaw);
        TEMP_SCALE.set(1.12, 1.0, 1.12);
        stoneMesh.setMatrixAt(i, TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE));
      });
      stoneMesh.instanceMatrix.needsUpdate = true;
      scene.add(stoneMesh);
      staticInstancedMeshes.push(stoneMesh);
    }

    if (oreOutcrops.length > 0) {
      const oreMesh = new InstancedMesh(oreOutcropGeo, oreMat, oreOutcrops.length);
      oreMesh.name = 'MarchlandIronOreOutcrops';
      oreMesh.castShadow = true;
      oreMesh.receiveShadow = true;
      oreMesh.frustumCulled = false;
      markStaticInstances(oreMesh);
      oreOutcrops.forEach((o, i) => {
        const y = terrain.heightAt(o.x, o.z) - 0.24;
        const yaw = (i * 2.3 + 0.9) % (Math.PI * 2);
        TEMP_POS.set(o.x, y, o.z);
        TEMP_QUAT.setFromAxisAngle(UP_AXIS, yaw);
        TEMP_SCALE.set(1.10, 1.08, 1.10);
        oreMesh.setMatrixAt(i, TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE));
      });
      oreMesh.instanceMatrix.needsUpdate = true;
      scene.add(oreMesh);
      staticInstancedMeshes.push(oreMesh);
    }
  }

  // 7. Poly Haven CC0 Siege Field Cannons (multi-LOD instanced!)
  if (cannonTpl) {
    const cannonList = layout.props.filter((p) => p.kind === 'cannon');
    if (cannonList.length > 0) {
      const placements: InstancedPlacement[] = cannonList.map((p) => {
        const y = terrain.heightAt(p.x, p.z);
        TEMP_POS.set(p.x, y, p.z);
        TEMP_QUAT.setFromAxisAngle(UP_AXIS, p.yawRad);
        TEMP_SCALE.set(p.scale, p.scale, p.scale);
        return { x: p.x, y, z: p.z, yawRad: p.yawRad, scale: p.scale, matrix: new Matrix4().compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE), level: 0 };
      });
      multiLodBatches.push(
        createMultiLodBatch(
          scene,
          'SiegeCannons',
          cannonTpl,
          placements,
          propLodThresholds,
          shadowProxyMat,
          undefined,
          135,
          enableShadows,
        ),
      );
    }
  }

  // 8. Static 1-Draw-Call Batched Props & Forest Ferns (Poly Haven CC0 ferns, crates, buckets, pier, stumps, barrels, carts!)
  const addStaticBatch = (
    name: string,
    sourceRoot: Object3D,
    items: readonly { readonly x: number; readonly z: number; readonly yawRad: number; readonly scale: number; readonly yOverride?: number }[],
    castShadow = false,
    chunkM?: number,
  ): void => {
    if (items.length === 0) return;
    const parts = extractStaticParts(sourceRoot);
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi]!;
      disposableGeos.push(part.geometry);
      const mats: Matrix4[] = new Array(items.length);
      for (let i = 0; i < items.length; i++) {
        const it = items[i]!;
        const y = it.yOverride ?? terrain.heightAt(it.x, it.z);
        TEMP_POS.set(it.x, y, it.z);
        TEMP_QUAT.setFromAxisAngle(UP_AXIS, it.yawRad);
        TEMP_SCALE.set(it.scale, it.scale, it.scale);
        mats[i] = new Matrix4().compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      }
      const chunks = chunkedInstances(part.geometry, part.material, { matrices: mats }, `${name}_p${pi}`, castShadow, true, chunkM);
      for (const ch of chunks) {
        scene.add(ch);
        staticInstancedMeshes.push(ch);
      }
    }
  };

  const ferns: { readonly mesh: InstancedMesh; readonly full: BufferGeometry; readonly far: BufferGeometry }[] = [];
  const fernFar = new Map<BufferGeometry, BufferGeometry>();
  if (fernGltf) {
    const fernsBefore = staticInstancedMeshes.length;
    addStaticBatch('PolyHavenFerns', fernGltf.scene, layout.ferns, false, FERN_CHUNK_M);
    for (let fi = fernsBefore; fi < staticInstancedMeshes.length; fi++) {
      const near = staticInstancedMeshes[fi]!;
      clearings.add(near, 0.85);
      // The same fern from afar: its vertices gathered in cubes of 9 cm, a fraction of its 879 triangles
      const full = near.geometry as BufferGeometry;
      let far = fernFar.get(full);
      if (!far) {
        far = new BufferGeometry();
        for (const [name, attribute] of Object.entries(full.attributes)) far.setAttribute(name, attribute);
        far.setIndex(clusteredIndex(full, FERN_CELL_M));
        disposableGeos.push(far);
        fernFar.set(full, far);
      }
      near.computeBoundingSphere();
      ferns.push({ mesh: near, full, far });
    }
  }
  /** Thins the ferns that stand far off, and leaves out the farthest: under two pixels they only shimmer. */
  const thinFerns = (cull: ViewCull): void => {
    const thinSq = cull.smallFromSq(FERN_CELL_M, 1.6);
    const goneSq = cull.smallFromSq(FERN_HIGH_M, 3);
    for (const f of ferns) {
      const ball = f.mesh.boundingSphere!;
      const nearest = Math.max(0, Math.sqrt(cull.distanceSq(ball.center.x, ball.center.y, ball.center.z)) - ball.radius);
      const geometry = nearest * nearest > thinSq ? f.far : f.full;
      if (f.mesh.geometry !== geometry) f.mesh.geometry = geometry;
      f.mesh.visible = nearest * nearest < goneSq;
    }
  };
  const propSources: Record<string, Object3D | undefined> = {
    barrel: barrelGltf?.scene,
    crate: crateGltf?.scene,
    bucket: bucketGltf?.scene,
    pier: pierGltf.scene,
    stump: stumpGltf.scene,
    sapling: saplingGltf.scene,
  };
  const wl = terrain.config.river?.waterLevelM ?? terrain.config.lake.waterLevelM;
  for (const [pKind, srcRoot] of Object.entries(propSources)) {
    if (!srcRoot) continue;
    const items = layout.props
      .filter((p) => p.kind === pKind)
      .map((p) => ({
        x: p.x,
        z: p.z,
        yawRad: p.yawRad,
        scale: p.scale,
        // Seat wooden pier cleanly just above water level (`wl - 0.15 m`) so its pilings sit submerged!
        yOverride: pKind === 'pier' ? wl - 0.15 : undefined,
      }));
    addStaticBatch(`Prop_${pKind}`, srcRoot, items, enableShadows && pKind === 'pier');
  }

  // 9. GPU-Bone-Instanced MakeHuman CC0 Soldiers & Villagers:
  // Only download & CPU-bake the 6 MB unitInstancer GLBs on `veryLow` (or lazily if `marchlandUnits` fails to load),
  // saving 12 GLB fetches, 6 MB RAM & 3 synchronous bone-bake passes on `minimal`/`low`/`high`!
  const unitSpawns: InstancedUnitSpawn[] = layout.units.map((u) => ({
    archetype: u.archetype,
    team: u.team,
    x: u.x,
    y: terrain.heightAt(u.x, u.z),
    z: u.z,
    yawRad: u.yawRad,
    scale: u.scale,
    clip: u.clip,
    phase01: u.phase01,
    speedMul: u.speedMul,
    tintVar: u.tintVar,
    patrol: u.patrol,
    patrolSpeedMs: 1.45,
    patrolProgress: u.phase01 * (u.patrol?.length ?? 1),
  }));
  const noopUnitInstancer: UnitInstancerHandles = {
    units: unitSpawns,
    update: () => undefined,
    syncFromSim: () => undefined,
    getLodCounts: () => ({ lod0: 0, lod1: 0, lod2: 0 }),
    getUnitCount: () => 0,
    setVisible: () => undefined,
    dispose: () => undefined,
  };
  let unitInstancer: UnitInstancerHandles = isVeryLow
    ? await buildUnitInstancer(scene, loader, unitSpawns, tracker, quality)
    : noopUnitInstancer;

  // 10. Swaying Golden Wheat, Shoreline Reeds, Chimney Smoke, Capture Points, Contact Shadows & Calibration Rig
  const wheat = buildWheatField(terrain, [], quality);
  scene.add(wheat.mesh);

  const reeds = buildShorelineReeds(terrain, quality);
  scene.add(reeds.mesh);

  const smokeHandles: ChimneySmokeHandles = buildChimneySmoke(isVeryLow ? [] : smokePositions, skyUniforms);
  if (isVeryLow) smokeHandles.mesh.visible = false;
  scene.add(smokeHandles.mesh);

  const captureMarkers = buildCapturePointMarkers(terrain, layout, surfaces.buildingMaterial);
  scene.add(captureMarkers.group);

  // Terrain-conforming ambient ground contact shadows (1 draw call anchoring buildings, trees, props & regiments!)
  const contactBatch = new ContactShadowBatch();
  for (const b of layout.buildings) {
    if (b.kind === 'keep_l1' || b.kind === 'fortress_donzon') {
      contactBatch.addRect(b.x, b.z, b.yardRx * 1.15, b.yardRz * 1.15, b.yawRad, 0.92, 0.95);
    }
  }
  for (const tr of layout.trees) {
    contactBatch.addDisc(tr.x, tr.z, 1.45 * tr.scale, 0.72, 0.25);
  }
  for (const p of layout.props) {
    if (p.kind !== 'pier') contactBatch.addDisc(p.x, p.z, p.kind === 'cannon' ? 1.55 : 0.85, 0.78, 0.28);
  }
  const contactShadowMesh = contactBatch.build(
    skyUniforms.uContactShadowGain,
    0.018,
    (x, z) => terrain.heightAt(x, z),
  );
  scene.add(contactShadowMesh);

  const calX = layout.calibrationXZ[0];
  const calZ = layout.calibrationXZ[1];
  const calibrationRig = buildCalibrationRig(calX, terrain.heightAt(calX, calZ), calZ);
  scene.add(calibrationRig.group);

  // Per-frame update state
  let simTimeS = 0;
  let lastImpostorYaw = -999;
  const focusPos = new Vector3();
  const lodSummary: Record<string, number> = { lod0: 0, lod1: 0, lod2: 0, impostor: 0 };

  const update = (dtS: number, cameraPos: Vector3, cameraDir: Vector3, paused: boolean): void => {
    if (!paused) {
      simTimeS += dtS;
      for (const sails of windmillSails) {
        sails.rotation.z -= dtS * 0.58;
      }
      wheat.uWindTime.value = simTimeS;
      reeds.uWindTime.value = simTimeS;
      if (!isVeryLow) smokeHandles.update(simTimeS, cameraPos);
    }

    // Center 3-ring grass field on camera's ground look-target (clamped cleanly within 560 m map)
    const tGround = cameraDir.y < -0.05 ? Math.min(52, Math.max(0, (cameraPos.y - 1.5) / -cameraDir.y)) : 16;
    focusPos.set(
      Math.max(-255, Math.min(255, cameraPos.x + cameraDir.x * tGround)),
      0,
      Math.max(-255, Math.min(255, cameraPos.z + cameraDir.z * tGround)),
    );
    const camAltM = Math.max(0, cameraPos.y - terrain.heightAt(cameraPos.x, cameraPos.z));
    const vh = typeof window !== 'undefined' ? Math.max(360, window.innerHeight || 720) : 720;
    const pixelAngleRad = (2 * Math.tan((44 * Math.PI) / 360)) / vh;
    grass.update(focusPos.x, focusPos.z, simTimeS, camAltM, pixelAngleRad, paused ? 0 : dtS);

    lodSummary.lod0 = 0;
    lodSummary.lod1 = 0;
    lodSummary.lod2 = 0;
    lodSummary.impostor = 0;

    // 1. Hero building LOD switches
    for (const actor of lodActors) {
      const dist = cameraPos.distanceTo(actor.root.position);
      const next = Math.min(2, selectLodLevel(dist, actor.level, actor.thresholds)) as 0 | 1 | 2;
      if (next !== actor.level) {
        actor.level = next;
        actor.lodNodes[0].visible = next === 0;
        actor.lodNodes[1].visible = next === 1;
        actor.lodNodes[2].visible = next === 2;
      }
      if (next === 0) lodSummary.lod0!++;
      else if (next === 1) lodSummary.lod1!++;
      else lodSummary.lod2!++;
    }

    // 2. Multi-LOD Instanced Batches (trees, mossy rocks, walls, repeated buildings, siege cannons)
    const camYaw = Math.atan2(cameraPos.x - focusPos.x, cameraPos.z - focusPos.z);
    const yawChanged = Math.abs(camYaw - lastImpostorYaw) > 0.04;
    if (yawChanged) lastImpostorYaw = camYaw;

    for (const batch of multiLodBatches) {
      let changed = batch.dirtyBuckets;
      const hasImp = batch.impostorMesh !== null;
      for (const p of batch.placements) {
        if (p.hidden) continue;
        const dist = Math.hypot(cameraPos.x - p.x, cameraPos.y - p.y, cameraPos.z - p.z);
        const rawNext = selectLodLevel(dist, p.level, batch.thresholds);
        const next = (hasImp ? rawNext : Math.min(2, rawNext)) as LodLevel;
        if (next !== p.level) {
          p.level = next;
          changed = true;
        }
        if (next === 0) lodSummary.lod0!++;
        else if (next === 1) lodSummary.lod1!++;
        else if (next === 2) lodSummary.lod2!++;
        else lodSummary.impostor!++;
      }

      if (changed || (hasImp && yawChanged)) {
        batch.dirtyBuckets = false;
        const c = [0, 0, 0] as [number, number, number];
        let impCount = 0;
        let shCount = 0;

        for (const p of batch.placements) {
          if (p.hidden) continue;
          if (p.level < 3) {
            const idx = c[p.level as 0 | 1 | 2]++;
            for (const m of batch.lodBuckets[p.level as 0 | 1 | 2]!) {
              m.setMatrixAt(idx, p.matrix);
            }
          } else if (batch.impostorMesh) {
            const billYaw = Math.atan2(cameraPos.x - p.x, cameraPos.z - p.z);
            TEMP_POS.set(p.x, p.y, p.z);
            TEMP_QUAT.setFromAxisAngle(UP_AXIS, billYaw);
            TEMP_SCALE.set(p.scale * (p.width ?? 1), p.scale * (p.height ?? 1), p.scale);
            TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
            batch.impostorMesh.setMatrixAt(impCount++, TEMP_MAT);
          }

          // Only populate shadow proxy within CSM shadow cascade radius -> keeps shadow pass super lean!
          if (batch.shadowMesh) {
            const dSq = (cameraPos.x - p.x) * (cameraPos.x - p.x) + (cameraPos.z - p.z) * (cameraPos.z - p.z);
            if (dSq < batch.shadowDistanceM * batch.shadowDistanceM) {
              batch.shadowMesh.setMatrixAt(shCount++, p.matrix);
            }
          }
        }

        for (let li = 0; li < 3; li++) {
          for (const m of batch.lodBuckets[li]!) {
            if (c[li]! === 0) {
              m.setMatrixAt(0, ZERO_MATRIX);
              m.count = 1;
              m.visible = false;
            } else {
              m.count = c[li]!;
              m.visible = true;
            }
            uploadInstances(m);
          }
        }
        if (batch.impostorMesh) {
          if (impCount === 0) {
            batch.impostorMesh.setMatrixAt(0, ZERO_MATRIX);
            batch.impostorMesh.count = 1;
            batch.impostorMesh.visible = false;
          } else {
            batch.impostorMesh.count = impCount;
            batch.impostorMesh.visible = true;
          }
          uploadInstances(batch.impostorMesh);
        }
        if (batch.shadowMesh) {
          if (shCount === 0) {
            batch.shadowMesh.setMatrixAt(0, ZERO_MATRIX);
            batch.shadowMesh.count = 1;
            batch.shadowMesh.visible = false;
          } else {
            batch.shadowMesh.count = shCount;
            batch.shadowMesh.visible = true;
          }
          uploadInstances(batch.shadowMesh);
        }
      }
    }

    // 3. GPU Bone-Instanced Characters (Stage 5 standalone patrol fallback)
    if (!simDrivenUnits) {
      unitInstancer.update(dtS, cameraPos, paused, (x, z) => terrain.heightAt(x, z));
    }
    const uLod = unitInstancer.getLodCounts();
    lodSummary.lod0! += uLod.lod0 ?? 0;
    lodSummary.lod1! += uLod.lod1 ?? 0;
    lodSummary.lod2! += uLod.lod2 ?? 0;
  };

  let simDrivenUnits = false;

  // Stage 6 Pre-warmed Combat VFX, High-Detail FPS/Marchland Units & Buildings, and Live Dynamic Sim World Synchronizer (all added BEFORE warmUp!)
  // On desktop `high`, overlap unit JSON & building GLB downloads concurrently; on mobile `low`/`minimal`, load sequentially for tight peak RAM.
  // On `veryLow`, skip multi-thousand-tri Marchland soldier JSONs completely and render via ultra-lean LOD2 `unitInstancer` + `combatFx`!
  let marchlandUnits: MarchlandUnitsHandles | null = null;
  let marchlandBuildingLevels: Awaited<ReturnType<typeof loadMarchlandBuildingLevels>>;
  if (isHighOrUltra(quality)) {
    onStage?.('units & buildings…', 0.80);
    let uFrac = 0;
    let bFrac = 0;
    const emitCombined = (label: string): void => {
      onStage?.(label, 0.80 + (uFrac * 0.5 + bFrac * 0.5) * 0.14);
    };
    const [uRes, bRes] = await Promise.all([
      buildMarchlandUnits(scene, quality, (done, total) => {
        uFrac = done / Math.max(1, total);
        emitCombined(`units ${done}/${total}`);
      }).catch((): MarchlandUnitsHandles | null => null),
      loadMarchlandBuildingLevels(loader, quality, (done, total) => {
        bFrac = done / Math.max(1, total);
        emitCombined(`buildings ${done}/${total}`);
      }),
    ]);
    marchlandUnits = uRes;
    marchlandBuildingLevels = bRes;
  } else if (isVeryLow) {
    marchlandUnits = null;
    marchlandBuildingLevels = await loadMarchlandBuildingLevels(loader, quality);
  } else {
    onStage?.('units & troops…', 0.80);
    marchlandUnits = await buildMarchlandUnits(scene, quality, (done, total) => {
      onStage?.(`units ${done}/${total}`, 0.80 + (done / Math.max(1, total)) * 0.08);
    }).catch((): MarchlandUnitsHandles | null => null);

    if (quality !== 'minimal') {
      onStage?.('buildings…', 0.88);
    }
    marchlandBuildingLevels = await loadMarchlandBuildingLevels(loader, quality, (done, total) => {
      onStage?.(`buildings ${done}/${total}`, 0.88 + (done / Math.max(1, total)) * 0.06);
    });
  }
  if (!isVeryLow && !marchlandUnits) {
    unitInstancer = await buildUnitInstancer(scene, loader, unitSpawns, tracker, quality);
  }
  onStage?.('preparing world…', 0.94);
  const combatFx = buildCombatFx(scene, quality === 'minimal' || quality === 'veryLow', (x, z) => terrain.isWater(x, z));
  const simRenderer = buildSimWorldRenderer({
    scene,
    terrain,
    groundWorks,
    syncGroundWorks: () => terrainHandles.syncGroundWorks(),
    syncDynamicFarms: (blds) => wheat.syncDynamicFarms(blds),
    syncDynamicChimneys: isVeryLow ? undefined : (pts) => smokeHandles.setDynamicEmitters(pts),
    skyUniforms,
    quality,
    buildingMaterial: surfaces.buildingMaterial,
    instancedBuildingMaterial: surfaces.instancedBuildingMaterial,
    siteBuildingMaterial: surfaces.siteBuildingMaterial,
    buildingTemplates,
    marchlandBuildingLevels,
    wallTemplate: wallTpl,
    stumpRoot: stumpGltf.scene,
    saplingRoot: saplingGltf.scene,
    staticBuildings,
    staticGates,
    treeHooks,
  });

  const viewCull = new ViewCull();

  const syncSimWorld: WorldHandles['syncSimWorld'] = (
    dtS,
    state,
    cameraPos,
    cameraDir,
    selectedRegimentIds,
    selectedBuildingId,
    formationGhost,
    placementGhost,
    paused,
    camera,
    viewportHeightPx = 1080,
  ) => {
    simDrivenUnits = true;
    const hAt = (x: number, z: number): number => terrain.heightAt(x, z);
    simRenderer.sync(state, placementGhost);
    clearings.sync(state);
    // A shadow reaches the farther into the picture the lower the sun stands
    const sun = skyUniforms.uSunDir.value;
    const shadowReachM = enableShadows ? Math.min(14, (3 * Math.hypot(sun.x, sun.z)) / Math.max(0.1, sun.y)) : 0;
    if (camera) {
      viewCull.set(camera, viewportHeightPx, shadowReachM, !enableShadows, QUALITY_PRESETS[quality].detailReach);
      simRenderer.look(viewCull, shadowReachM);
      thinFerns(viewCull);
    }
    if (marchlandUnits) {
      unitInstancer.setVisible(false);
      marchlandUnits.syncFromSim(state, hAt, state.timeS, viewCull, simRenderer);
    } else {
      unitInstancer.setVisible(true);
      unitInstancer.syncFromSim(state, cameraPos, hAt, state.timeS);
    }
    combatFx.update(
      dtS,
      state,
      cameraPos,
      hAt,
      selectedRegimentIds,
      selectedBuildingId,
      formationGhost,
      placementGhost,
      paused,
      marchlandUnits !== null,
      simRenderer,
    );
    update(dtS, cameraPos, cameraDir, paused);
  };

  // Seed initial LOD matrices & smoke immediately BEFORE renderer.warmUp() so every pipeline compiles at load!
  const initPos = new Vector3(layout.playerKeepXZ[0] + 24, 24, layout.playerKeepXZ[1] + 44);
  const initDir = new Vector3(-0.35, -0.45, -0.82).normalize();
  if (!isVeryLow) smokeHandles.update(0, initPos);
  update(0, initPos, initDir, true);

  return {
    mapId,
    layout,
    terrain,
    groundWorks,
    syncGroundWorks: () => terrainHandles.syncGroundWorks(),
    surfaces,
    manifest,
    grass,
    units: unitInstancer,
    combatFx,
    simRenderer,
    update,
    syncSimWorld,
    getLodSummary: () => ({ ...lodSummary }),
    getWorldMetrics: () => ({
      mapId,
      grassBlades: grass.totalBlades,
      grassTriangles: grass.totalTriangles,
      treeCount: layout.trees.length,
      rockCount: layout.rocks.length,
      fernCount: layout.ferns.length,
      buildingCount: layout.buildings.length,
      unitCount: unitInstancer.getUnitCount(),
      wallSegments: layout.walls.length,
      reedClumps: reeds.count,
      wheatClusters: wheat.count,
    }),
    dispose() {
      marchlandUnits?.dispose();
      combatFx.dispose();
      simRenderer.dispose();
      scene.remove(terrainHandles.mesh);
      terrainHandles.dispose();
      scene.remove(waterHandles.mesh);
      waterHandles.dispose();
      for (const hm of horizonHandles.meshes) scene.remove(hm);
      for (const bm of bushHandles.meshes) scene.remove(bm);
      bushHandles.texture?.dispose();
      scene.remove(ambientBirds.mesh);
      for (const gm of grass.meshes) scene.remove(gm);
      grass.dispose();
      scene.remove(wheat.mesh);
      wheat.dispose();
      scene.remove(reeds.mesh);
      reeds.dispose();
      scene.remove(smokeHandles.mesh);
      smokeHandles.dispose();
      scene.remove(captureMarkers.group);
      captureMarkers.dispose();
      scene.remove(contactShadowMesh);
      contactShadowMesh.geometry.dispose();
      (contactShadowMesh.material as Material).dispose();
      scene.remove(calibrationRig.group);
      calibrationRig.dispose();
      unitInstancer.dispose();
      for (const actor of lodActors) scene.remove(actor.root);
      for (const batch of multiLodBatches) {
        for (const list of batch.lodBuckets) {
          for (const m of list) {
            scene.remove(m);
            m.geometry.dispose();
          }
        }
        if (batch.impostorMesh) scene.remove(batch.impostorMesh);
        batch.impostorGeo?.dispose();
        batch.impostorMat?.dispose();
        if (batch.shadowMesh) {
          scene.remove(batch.shadowMesh);
          batch.shadowMesh.geometry.dispose();
        }
      }
      for (const im of staticInstancedMeshes) scene.remove(im);
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
      surfaces.dispose();
    },
  };
}
