// Stage 6 Live Dynamic Simulation World Synchronizer (R1, R4, zero mid-play GPU pipelines!):
// Synchronizes newly constructed/upgrading/destroyed buildings, construction scaffolding,
// dynamic stone walls & auto-opening gates, felled trees -> stumps/saplings, and newly laid
// cobbled roads / building yards directly into GroundWorksMap + pre-allocated InstancedMeshes!
// Every InstancedMesh is added to the scene BEFORE renderer.warmUp() with count = 1, scale = 0
// so ZERO GPU pipelines are ever compiled during live gameplay.

import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Scene,
} from 'three/webgpu';
import { abs, clamp, float, length, max, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import { BUILDING_DEFS,
  UNIT_DEFS, type QualityPreset } from '../config.ts';
import { computeBuildingStripTransform } from '../sim/economy.ts';
import type { GroundWorksMap } from '../sim/groundWorks.ts';
import type { BuildingKind } from '../sim/maps.ts';
import type { TerrainField } from '../sim/terrain.ts';
import type { BuildingEntity, SimWorldState } from '../sim/types.ts';
import type { PlacementGhostPreview } from './combatFx.ts';
import {
  buildingModelOf,
  FORTRESS_DONZON_KEY,
  INVADER_CAMP_KEY,
  KEEP_LEVEL_METRICS,
  WALL_SEGMENT_KEY,
  WINDMILL_SAILS_KEY,
  WINDMILL_SAIL_PIVOT,
  type MarchlandBuildingLevelKey,
  type SmokePoint,
} from './marchlandBuildings.ts';
import type { ViewCull } from './viewCull.ts';
import { PATINA_SHARE, SIDE_STEP } from './surfaces.ts';
import { type YardSpot, yardSpots } from './yardSpots.ts';
import type { PhysicalSkyUniforms } from './sky.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { markStaticInstances } from './instancing.ts';
import { createFireView } from './fireView.ts';
import { createWoundedView } from './woundedView.ts';
import { createSiegeGear } from './siegeGear.ts';
import { liftDecal } from './decals.ts';

export interface SimBuildingTemplate {
  readonly lod0: Object3D;
  readonly lod1?: Object3D;
  readonly lod2?: Object3D;
}

export interface TreeBatchHook {
  readonly species: 'oak' | 'pine' | 'birch';
  readonly setTreeVisible: (x: number, z: number, visible: boolean) => void;
}

export interface GateLeafHook {
  readonly x: number;
  readonly z: number;
  readonly leafL: Object3D | null;
  readonly leafR: Object3D | null;
}

export interface StaticBuildingHook {
  readonly x: number;
  readonly z: number;
  readonly isGate?: boolean;
  readonly setVisible: (visible: boolean) => void;
}

export interface SimRendererHandles {
  readonly sync: (state: SimWorldState, placementGhost?: PlacementGhostPreview | null) => void;
  /** Each frame, after `sync`: leaves out the models none of whose buildings show, and thins those that stand far off. */
  readonly look: (cull: ViewCull, shadowReachM: number) => void;
  /** Where goods can lie before a building, in the world's metres from its middle by the plot's own axes. */
  readonly goodsSpots: (b: BuildingEntity) => readonly YardSpot[];
  /** How much larger than its model a building is drawn. */
  readonly scaleOf: (b: BuildingEntity) => number;
  /** The height a building stands at: on a slope, above the bare ground. */
  readonly floorOf: (b: BuildingEntity) => number;
  /** Where the flag on a watchtower's roof stands. */
  readonly flagAt: (b: BuildingEntity, out: Vector3) => Vector3;
  readonly dispose: () => void;
}

/** One model's instanced mesh, with the thinned model it shows when all of its buildings stand far off. */
interface LevelPool {
  readonly mesh: InstancedMesh;
  readonly eraAttr: InstancedBufferAttribute;
  readonly cap: number;
  readonly near: BufferGeometry;
  readonly far: BufferGeometry | null;
  isFar: boolean;
  readonly radiusM: number;
  /** How many buildings it holds now. */
  placed: number;
}

/** A building this many pixels to the metre is drawn thinned: the thinned models leave out what is under 0.15 m or so. */
const FAR_DETAIL_M = 0.15;
const FAR_DETAIL_PX = 1.4;
/** Back to the full model this much nearer, so that it does not flicker between the two. */
const FAR_HYSTERESIS = 0.88;
/** A tall building's shadow reaches farther than a man's: this much on top of the reach the men get. */
const TALL_SHADOW = 3;

/** How much wider than its plot a building's soft shade is, both sides together (m): its rim is faint. */
const SHADE_RIM_M = 5;
/** A plinth is built where the ground under a building falls by more than this, m. */
const PLINTH_FROM_M = 0.08;

/** Every house is up to 5% wider, higher or deeper than its neighbour, so that a street looks built by hand. */
function varied(b: BuildingEntity): readonly [number, number, number] {
  if (b.type !== 'house') return [1, 1, 1];
  return [0.95 + ((b.id * 17) % 11) * 0.01, 0.96 + ((b.id * 13) % 9) * 0.01, 0.95 + ((b.id * 31) % 11) * 0.01];
}

/** How a building sits on its ground. */
interface Seat {
  readonly type: BuildingEntity['type'];
  readonly level: number;
  readonly x: number;
  readonly z: number;
  readonly yawRad: number;
  /** The height it stands at. */
  readonly y: number;
  /** Half the side of its plinth. */
  readonly halfSpan: number;
  /** The lowest ground under it. */
  readonly lowestM: number;
}

/** A workshop's chimney smokes on for this long after its last job, s. */
const SMOKE_AFTER_S = 12;
/** Fires that are never let out. */
const CHIMNEY_ALWAYS: ReadonlySet<string> = new Set(['smelter', 'tavern', 'manufactory']);
/** At most this many bundles of goods lie before a building. */
const GOODS_SPOTS = 6;

const ZERO_MAT = new Matrix4().makeScale(0, 0, 0);
const TEMP_MAT = new Matrix4();
const TEMP_POS = new Vector3();
const TEMP_QUAT = new Quaternion();
const TEMP_EULER = new Euler();
const TEMP_SCALE = new Vector3();
const UP = new Vector3(0, 1, 0);

interface ExtractedPart {
  readonly geometry: BufferGeometry;
  readonly material: Material;
}

function isSailObj(o: Object3D): boolean {
  let cur: Object3D | null = o;
  while (cur) {
    if (cur.name.toLowerCase().includes('sails')) return true;
    cur = cur.parent;
  }
  return false;
}

/** Unpacks quantized Meshopt integer attributes cleanly to Float32 so applyMatrix4 never overflows Int16 and vertex layouts match BldBatch_*. */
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

function extractPartsFromRoot(
  root: Object3D,
  overrideMat?: Material,
  filter?: (o: Object3D) => boolean,
  subtractPivot?: Vector3,
): ExtractedPart[] {
  root.updateMatrixWorld(true);
  const parts: ExtractedPart[] = [];
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    if (filter && !filter(o)) return;
    const rawMat = Array.isArray(o.material) ? o.material[0] : o.material;
    const mat = overrideMat ?? rawMat;
    if (!mat) return;
    const srcGeo = o.geometry as BufferGeometry;
    if (!srcGeo.getAttribute('position')) return;
    if (overrideMat && !srcGeo.getAttribute('uv')) return;
    const g = dequantizeGeometry(srcGeo);
    g.applyMatrix4(o.matrixWorld);
    if (subtractPivot) {
      g.translate(-subtractPivot.x, -subtractPivot.y, -subtractPivot.z);
    }
    parts.push({ geometry: g, material: mat });
  });
  return parts;
}

/** Deterministic lightweight RNG for organic vineyard leaf card placement. */
function makeVineRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Paints a 256×256 alpha-cutout vine leaf spray card (ported from FPS/marchland foliage.ts). */
function createVineLeafTexture(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const rand = makeVineRng(41);
    const count = 280;
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const r = Math.sqrt(rand()) * size * 0.45;
      const x = size * 0.5 + Math.cos(a) * r;
      const y = size * 0.5 + Math.sin(a) * r;
      const depth = i / count;
      const light = 0.48 + depth * 0.48 + (rand() - 0.5) * 0.14;
      const hue = (rand() - 0.5) * 0.08;
      const cr = Math.round(255 * Math.min(1, light * (1 + hue)));
      const cg = Math.round(255 * Math.min(1, light));
      const cb = Math.round(255 * Math.min(1, light * (1 - hue)));
      ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rand() * Math.PI * 2);
      // Palmate grapevine leaf silhouette (3 overlapping soft lobes)
      const rx = 6.5 + rand() * 5.5;
      const ry = 4.2 + rand() * 3.2;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.ellipse(rx * 0.35, -ry * 0.4, rx * 0.55, ry * 0.55, 0.5, 0, Math.PI * 2);
      ctx.ellipse(-rx * 0.35, -ry * 0.4, rx * 0.55, ry * 0.55, -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

/** Layer 1: Oak trellis posts, training wires, and gnarled woody vine trunks for 2 parallel 9.6 m vineyard rows. */
function buildVineTrellisPostsGeometry(): BufferGeometry {
  const geos: BufferGeometry[] = [];
  const pushBox = (w: number, h: number, d: number, x: number, y: number, z: number, r: number, g: number, b: number) => {
    const raw = new BoxGeometry(w, h, d);
    raw.translate(x, y, z);
    const box = raw.index ? raw.toNonIndexed() : raw;
    const cnt = box.getAttribute('position').count;
    const cols = new Float32Array(cnt * 3);
    for (let i = 0; i < cnt; i++) {
      cols[i * 3] = r;
      cols[i * 3 + 1] = g;
      cols[i * 3 + 2] = b;
    }
    box.setAttribute('color', new Float32BufferAttribute(cols, 3));
    geos.push(box);
  };

  for (const rz of [-0.75, 0.75]) {
    // 5 slim oak trellis stakes along the 9.6 m row
    for (const px of [-4.6, -2.3, 0.0, 2.3, 4.6]) {
      pushBox(0.09, 1.42, 0.09, px, 0.71, rz, 0.37, 0.28, 0.21);
    }
    // Two horizontal training wires
    pushBox(9.3, 0.025, 0.025, 0.0, 1.15, rz, 0.32, 0.27, 0.22);
    pushBox(9.3, 0.022, 0.022, 0.0, 0.72, rz, 0.32, 0.27, 0.22);
    // Woody vine trunks rising between stakes
    for (const vx of [-3.45, -1.15, 1.15, 3.45]) {
      pushBox(0.11, 0.56, 0.11, vx, 0.28, rz, 0.33, 0.23, 0.16);
      pushBox(0.07, 0.32, 0.07, vx - 0.14, 0.62, rz + 0.03, 0.35, 0.25, 0.17);
      pushBox(0.07, 0.32, 0.07, vx + 0.14, 0.62, rz - 0.03, 0.35, 0.25, 0.17);
    }
  }
  const merged = mergeGeometries(geos, false) ?? new BoxGeometry(1, 1, 1);
  for (const g of geos) g.dispose();
  return merged;
}

/** Layer 2: Organic tilted vine leaf cards trained along the 2 trellis wires (ported from FPS/marchland vineRowGeometry). */
function buildVineLeafRowGeometry(): BufferGeometry {
  const rand = makeVineRng(137);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const lengthM = 9.2;
  const steps = 18;
  for (const rz of [-0.75, 0.75]) {
    for (let i = 0; i < steps; i++) {
      const x = -lengthM * 0.5 + (i + 0.5) * (lengthM / steps) + (rand() - 0.5) * 0.18;
      for (const side of [-1, 1, 0]) {
        const y = side === 0 ? 1.12 + (rand() - 0.5) * 0.08 : 0.62 + rand() * 0.38;
        const s = side === 0 ? 0.78 : 0.92;
        const nx = (rand() - 0.5) * 0.55;
        const ny = side === 0 ? 1 : 0.52;
        const nz = side === 0 ? 0 : side;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const base = pos.length / 3;
        const ax: readonly [number, number, number] = [1, 0, 0];
        const bx: readonly [number, number, number] = side === 0 ? [0, 0, 1] : [0, 1, -side * 0.45];
        const cz = rz + side * 0.19;
        for (const [a, b] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ] as const) {
          pos.push(
            x + (ax[0] * a + bx[0] * b) * s * 0.5,
            y + (ax[1] * a + bx[1] * b) * s * 0.5,
            cz + (ax[2] * a + bx[2] * b) * s * 0.5,
          );
          nor.push(nx / nl, ny / nl, nz / nl);
          uv.push((a + 1) * 0.5, (b + 1) * 0.5);
          const shade = 0.52 + 0.45 * Math.min(1, y / 1.15);
          col.push(shade, shade, shade);
        }
        index.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Layer 3: Sculpted hanging grape bunches under the foliage canopy (tinted per-instance from young green to deep purple). */
function buildVineGrapeClustersGeometry(): BufferGeometry {
  const geos: BufferGeometry[] = [];
  for (const rz of [-0.75, 0.75]) {
    for (let i = 0; i < 12; i++) {
      const gx = -4.2 + i * 0.76;
      const side = i % 2 === 0 ? 1 : -1;
      const gz = rz + side * 0.22;
      // 3 tapered berry-cluster lobules forming a recognizable hanging conical grape bunch!
      const parts: readonly (readonly [number, number, number, number])[] = [
        [0, 0.66, 0, 0.085],
        [-0.045, 0.61, 0.025, 0.072],
        [0.045, 0.60, -0.02, 0.07],
        [0, 0.52, 0.01, 0.06],
      ];
      for (const [ox, oy, oz, rad] of parts) {
        const sph = new IcosahedronGeometry(rad, 0);
        sph.scale(0.95, 1.25, 0.95);
        sph.translate(gx + ox, oy, gz + oz);
        const nonIdx = sph.index ? sph.toNonIndexed() : sph;
        geos.push(nonIdx);
      }
    }
  }
  const merged = mergeGeometries(geos, false) ?? new BoxGeometry(0.1, 0.1, 0.1);
  for (const g of geos) g.dispose();
  return merged;
}

function createPreWarmedPool(
  scene: Scene,
  name: string,
  parts: readonly ExtractedPart[],
  capacity: number,
  castShadow = true,
): InstancedMesh[] {
  const out: InstancedMesh[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const im = new InstancedMesh(p.geometry, p.material, capacity);
    im.name = `${name}_p${i}`;
    im.castShadow = castShadow;
    im.receiveShadow = true;
    im.frustumCulled = false;
    markStaticInstances(im);
    im.setMatrixAt(0, ZERO_MAT);
    im.count = 1;
    im.instanceMatrix.needsUpdate = true;
    scene.add(im);
    out.push(im);
  }
  return out;
}

/** The soft shade under a figure where there are no shadow maps, across and along (m, edge to edge; the outer half is the fade). */
const SHADE_MAN = [1.5, 1.5] as const;
const SHADE_HORSE = [2.2, 4.6] as const;
const SHADE_GUN = [3.0, 4.6] as const;
/** How far off from the sun it lies, as a share of its width. */
const SHADE_AWAY = 0.16;

function commitPool(meshes: readonly InstancedMesh[], count: number): void {
  const uploadCount = Math.max(1, count);
  for (const m of meshes) {
    if (count === 0) {
      m.setMatrixAt(0, ZERO_MAT);
      m.count = 1;
      m.visible = false;
    } else {
      m.visible = true;
      m.count = count;
    }
    m.instanceMatrix.clearUpdateRanges();
    m.instanceMatrix.addUpdateRange(0, uploadCount * 16);
    m.instanceMatrix.needsUpdate = true;
  }
}

/** Builds a unit rubble-stone plinth (1 x 1 x 1 spanning y = -1..0) compatible with surfaces.buildingMaterial (layer 8). */
function buildPlinthGeometry(): BufferGeometry {
  const raw = new BoxGeometry(1, 1, 1);
  raw.translate(0, -0.5, 0);
  const g = raw.index ? raw.toNonIndexed() : raw;
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const cnt = pos.count;
  const uv0 = new Float32Array(cnt * 2);
  const uv1 = new Float32Array(cnt * 2);
  const col = new Float32Array(cnt * 3);
  for (let i = 0; i < cnt; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    if (ny >= nx && ny >= nz) {
      uv0[i * 2] = x * 2.2;
      uv0[i * 2 + 1] = z * 2.2;
    } else if (nx >= nz) {
      uv0[i * 2] = z * 2.2;
      uv0[i * 2 + 1] = y * 1.1;
    } else {
      uv0[i * 2] = x * 2.2;
      uv0[i * 2 + 1] = y * 1.1;
    }
    uv1[i * 2] = 8 / 15.0; // Rubble stone layer
    uv1[i * 2 + 1] = 1.0; // non-iron
    col[i * 3] = 0.78;
    col[i * 3 + 1] = 0.75;
    col[i * 3 + 2] = 0.69;
  }
  g.setAttribute('uv', new Float32BufferAttribute(uv0, 2));
  g.setAttribute('uv1', new Float32BufferAttribute(uv1, 2));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  return g;
}

export function buildSimWorldRenderer(opts: {
  readonly scene: Scene;
  readonly terrain: TerrainField;
  readonly groundWorks: GroundWorksMap;
  readonly syncGroundWorks: () => void;
  readonly syncDynamicFarms?: (buildings: readonly BuildingEntity[]) => void;
  readonly syncDynamicChimneys?: (positions: readonly Vector3[]) => void;
  readonly skyUniforms?: PhysicalSkyUniforms;
  readonly quality?: QualityPreset;
  readonly buildingMaterial: Material;
  readonly instancedBuildingMaterial?: Material;
  readonly siteBuildingMaterial?: Material;
  readonly buildingTemplates: ReadonlyMap<BuildingKind, SimBuildingTemplate>;
  readonly marchlandBuildingLevels?: ReadonlyMap<MarchlandBuildingLevelKey, BufferGeometry>;
  readonly wallTemplate: SimBuildingTemplate | null;
  readonly stumpRoot: Object3D;
  readonly saplingRoot: Object3D;
  readonly staticBuildings: readonly StaticBuildingHook[];
  readonly staticGates: readonly GateLeafHook[];
  readonly treeHooks: readonly TreeBatchHook[];
}): SimRendererHandles {
  const {
    scene,
    terrain,
    groundWorks,
    syncGroundWorks,
    syncDynamicFarms,
    syncDynamicChimneys,
    skyUniforms,
    quality = 'high',
    buildingMaterial,
    instancedBuildingMaterial,
    siteBuildingMaterial,
    buildingTemplates,
    marchlandBuildingLevels,
    wallTemplate,
    stumpRoot,
    saplingRoot,
    staticBuildings,
    staticGates,
    treeHooks,
  } = opts;

  const dynBuildingMat = instancedBuildingMaterial ?? buildingMaterial;
  const attachEraAttr = (geo: BufferGeometry, cap: number): InstancedBufferAttribute => {
    const arr = new Float32Array(cap);
    arr.fill(1.0);
    const attr = new InstancedBufferAttribute(arr, 1);
    attr.setUsage(DynamicDrawUsage);
    geo.setAttribute('aEra', attr);
    return attr;
  };
  /** What an instance wears: its owner's colour and its age, in one number for the shader (surfaces.ts). */
  const dressOf = (b: BuildingEntity): number => {
    const era =
      b.level >= 5 || b.type === 'manufactory'
        ? 3
        : b.level === 4 || b.type === 'gunsmith' || b.type === 'powderMill' || b.type === 'townHall'
          ? 2
          : 1;
    // The fraction gives each building a tint of its own (surfaces.ts)
    return b.side * SIDE_STEP + era + ((b.id * 0.618) % 1) * PATINA_SHARE;
  };

  const disposableGeos: BufferGeometry[] = [];
  const allMeshes: InstancedMesh[] = [];
  const siteSlots: Mesh[] = [];

  // 1. Pre-warmed dynamic building pools for every loaded BuildingKind (0 new pipelines in play!)
  const dynamicBuildingPools = new Map<
    BuildingKind,
    { meshes: InstancedMesh[]; eraAttrs: InstancedBufferAttribute[]; cap: number }
  >();
  let nativeSailPool: {
    meshes: InstancedMesh[];
    eraAttrs: InstancedBufferAttribute[];
    cap: number;
    pivot: readonly [number, number, number];
  } | null = null;
  for (const [kind, tpl] of buildingTemplates) {
    const bldRoot: Object3D =
      quality === 'veryLow' ? (tpl.lod2 ?? tpl.lod1 ?? tpl.lod0) : quality === 'minimal' ? (tpl.lod1 ?? tpl.lod0) : tpl.lod0;
    const bodyFilter = kind === 'windmill_l1' ? (o: Object3D) => !isSailObj(o) : undefined;
    const parts = extractPartsFromRoot(bldRoot, dynBuildingMat, bodyFilter);
    const cap =
      kind === 'house_l1' || kind === 'farm_l1' || kind === 'watchtower_l1' || kind === 'camp_tent_l1' || kind === 'ruin_house'
        ? 48
        : 20;
    const eraAttrs: InstancedBufferAttribute[] = [];
    for (const p of parts) {
      p.geometry.computeBoundingBox();
      eraAttrs.push(attachEraAttr(p.geometry, cap));
      disposableGeos.push(p.geometry);
    }
    const meshes = createPreWarmedPool(scene, `DynBld_${kind}`, parts, cap, true);
    allMeshes.push(...meshes);
    dynamicBuildingPools.set(kind, { meshes, eraAttrs, cap });

    // Extract articulated spinning sails for native windmill_l1 fallback (minimal / veryLow presets)
    if (kind === 'windmill_l1') {
      bldRoot.updateMatrixWorld(true);
      const measuredPivot = new Vector3(0, 6.95, 2.52);
      let foundPivot = false;
      bldRoot.traverse((o) => {
        if (!foundPivot && o.name.toLowerCase().includes('sails')) {
          o.getWorldPosition(measuredPivot);
          foundPivot = true;
        }
      });
      const sailParts = extractPartsFromRoot(bldRoot, dynBuildingMat, isSailObj, measuredPivot);
      if (sailParts.length > 0) {
        const sailCap = 24;
        const sailEraAttrs: InstancedBufferAttribute[] = [];
        for (const p of sailParts) {
          p.geometry.computeBoundingBox();
          sailEraAttrs.push(attachEraAttr(p.geometry, sailCap));
          disposableGeos.push(p.geometry);
        }
        const sailMeshes = createPreWarmedPool(scene, 'DynWindmillSails', sailParts, sailCap, true);
        allMeshes.push(...sailMeshes);
        nativeSailPool = {
          meshes: sailMeshes,
          eraAttrs: sailEraAttrs,
          cap: sailCap,
          pivot: [measuredPivot.x, measuredPivot.y, measuredPivot.z],
        };
      }
    }
  }

  // 1b. Pre-warmed high-detail L1/L2/L3 architectural pools from FPS/marchland with per-instance ERA_LOOK!
  const marchlandLevelPools = new Map<
    MarchlandBuildingLevelKey,
    LevelPool
  >();
  const hasPool = (key: MarchlandBuildingLevelKey): boolean => marchlandLevelPools.has(key);
  let marchlandSailPool: {
    mesh: InstancedMesh;
    eraAttr: InstancedBufferAttribute;
    cap: number;
    pivot: readonly [number, number, number];
  } | null = null;
  if (marchlandBuildingLevels) {
    for (const [key, geo] of marchlandBuildingLevels) {
      geo.computeBoundingBox();
      disposableGeos.push(geo);
      if (key === WALL_SEGMENT_KEY) continue;
      if (key === WINDMILL_SAILS_KEY) {
        const cap = 24;
        const eraAttr = attachEraAttr(geo, cap);
        const im = new InstancedMesh(geo, dynBuildingMat, cap);
        im.name = 'MarchlandBld_windmill_sails';
        im.castShadow = true;
        im.receiveShadow = true;
        im.frustumCulled = false;
        markStaticInstances(im);
        im.setMatrixAt(0, ZERO_MAT);
        im.count = 1;
        im.instanceMatrix.needsUpdate = true;
        scene.add(im);
        allMeshes.push(im);
        const rawPivot = geo.userData['pivot'] as readonly [number, number, number] | undefined;
        marchlandSailPool = {
          mesh: im,
          eraAttr,
          cap,
          pivot: rawPivot ?? WINDMILL_SAIL_PIVOT,
        };
        continue;
      }
      const cap =
        key === FORTRESS_DONZON_KEY || key === INVADER_CAMP_KEY
          ? 4
          : key.startsWith('house_') || key.startsWith('farm_') || key.startsWith('watchtower_')
            ? 48
            : 20;
      const eraAttr = attachEraAttr(geo, cap);
      const im = new InstancedMesh(geo, dynBuildingMat, cap);
      im.name = `MarchlandBld_${key}`;
      im.castShadow = true;
      im.receiveShadow = true;
      im.frustumCulled = false;
      markStaticInstances(im);
      im.setMatrixAt(0, ZERO_MAT);
      im.count = 1;
      im.instanceMatrix.needsUpdate = true;
      scene.add(im);
      allMeshes.push(im);
      const far = geo.userData['far'] as BufferGeometry | undefined;
      if (far) {
        far.setAttribute('aEra', eraAttr);
        disposableGeos.push(far);
      }
      marchlandLevelPools.set(key, {
        mesh: im,
        eraAttr,
        cap,
        near: geo,
        far: far ?? null,
        isFar: false,
        radiusM: geo.boundingSphere?.radius ?? 12,
        placed: 0,
      });
    }
  }

  // 1c. Pre-warmed rubble-stone plinths under buildings on slopes (1 draw call, shared buildingMaterial!)
  const plinthGeo = buildPlinthGeometry();
  disposableGeos.push(plinthGeo);
  const dynPlinthMesh = new InstancedMesh(plinthGeo, buildingMaterial, 160);
  dynPlinthMesh.name = 'DynBuildingPlinths';
  dynPlinthMesh.castShadow = true;
  dynPlinthMesh.receiveShadow = true;
  dynPlinthMesh.frustumCulled = false;
  markStaticInstances(dynPlinthMesh);
  dynPlinthMesh.setMatrixAt(0, ZERO_MAT);
  dynPlinthMesh.count = 1;
  dynPlinthMesh.instanceMatrix.needsUpdate = true;
  scene.add(dynPlinthMesh);
  allMeshes.push(dynPlinthMesh);

  // 1d. Pre-warmed course-by-course construction site slots (zero mid-play shader compiles!)
  if (siteBuildingMaterial) {
    for (let i = 0; i < 16; i++) {
      const m = new Mesh(plinthGeo, siteBuildingMaterial);
      m.name = `ConstructionSiteSlot_${i}`;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      // Keep slot 0 visible at scale 0 before warmUp() so siteBuildingMaterial compiles during load!
      m.visible = i === 0;
      m.scale.set(0, 0, 0);
      m.userData['cutY'] = 1e6;
      scene.add(m);
      siteSlots.push(m);
    }
  }

  // 2. Pre-warmed dynamic walls (prefers sculpted marchland `wall.glb` with 2 m slope plinth; falls back to wallTemplate)
  let dynWallMeshes: InstancedMesh[] = [];
  const marchlandWallGeo = marchlandBuildingLevels?.get(WALL_SEGMENT_KEY);
  if (marchlandWallGeo) {
    dynWallMeshes = createPreWarmedPool(scene, 'DynWalls', [{ geometry: marchlandWallGeo, material: buildingMaterial }], 520, true);
    allMeshes.push(...dynWallMeshes);
  } else if (wallTemplate) {
    const wParts = extractPartsFromRoot(wallTemplate.lod0, buildingMaterial);
    for (const p of wParts) disposableGeos.push(p.geometry);
    dynWallMeshes = createPreWarmedPool(scene, 'DynWalls', wParts, 520, true);
    allMeshes.push(...dynWallMeshes);
  }

  const stumpParts = extractPartsFromRoot(stumpRoot);
  for (const p of stumpParts) disposableGeos.push(p.geometry);
  const dynStumpMeshes = createPreWarmedPool(scene, 'DynStumps', stumpParts, 160, false);
  allMeshes.push(...dynStumpMeshes);

  const saplingParts = extractPartsFromRoot(saplingRoot);
  for (const p of saplingParts) disposableGeos.push(p.geometry);
  const dynSaplingMeshes = createPreWarmedPool(scene, 'DynSaplings', saplingParts, 160, false);
  allMeshes.push(...dynSaplingMeshes);

  // 2b. Instanced fallen masonry rubble heap for breached/destroyed wall segments (Marchland wallView.ts)
  const rubbleParts: BufferGeometry[] = [];
  const rubbleBlocks: readonly (readonly [number, number, number, number, number, number, number])[] = [
    [0.0, 0.28, 0.0, 2.2, 0.56, 1.5, 0.12],
    [-0.95, 0.22, 0.32, 1.3, 0.44, 1.1, -0.35],
    [0.92, 0.24, -0.28, 1.35, 0.48, 1.05, 0.42],
    [-0.35, 0.48, -0.18, 0.95, 0.36, 0.82, 0.72],
    [0.45, 0.44, 0.24, 0.88, 0.34, 0.76, -0.58],
    [0.08, 0.62, 0.04, 0.65, 0.26, 0.58, 0.25],
  ];
  for (const [rx, ry, rz, sx, sy, sz, rotY] of rubbleBlocks) {
    const rb = new BoxGeometry(sx, sy, sz);
    rb.rotateY(rotY);
    rb.translate(rx, ry, rz);
    rubbleParts.push(rb);
  }
  const wallRubbleGeo = mergeGeometries(rubbleParts, false) ?? new BoxGeometry(2.2, 0.5, 1.4);
  for (const rb of rubbleParts) rb.dispose();
  disposableGeos.push(wallRubbleGeo);
  const wallRubbleMat = new MeshStandardNodeMaterial({
    color: 0x7a756c,
    roughness: 0.94,
    metalness: 0.0,
  });
  wallRubbleMat.name = 'MarchlandWallRubbleMat';
  const dynWallRubbleMesh = new InstancedMesh(wallRubbleGeo, wallRubbleMat, 220);
  dynWallRubbleMesh.name = 'DynWallRubble';
  dynWallRubbleMesh.castShadow = false;
  dynWallRubbleMesh.receiveShadow = true;
  dynWallRubbleMesh.frustumCulled = false;
  markStaticInstances(dynWallRubbleMesh);
  dynWallRubbleMesh.setMatrixAt(0, ZERO_MAT);
  dynWallRubbleMesh.count = 1;
  dynWallRubbleMesh.instanceMatrix.needsUpdate = true;
  scene.add(dynWallRubbleMesh);
  allMeshes.push(dynWallRubbleMesh);

  // 3. Multi-storey wooden plank scaffolding with walkways, safety rails & front ladder (Marchland townView.ts)
  const beamGeos: BufferGeometry[] = [];
  const addBeam = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const b = new BoxGeometry(w, h, d);
    b.translate(x, y, z);
    beamGeos.push(b);
  };
  const postW = 0.042;
  // 8 vertical timber poles around perimeter
  for (const px of [-0.52, 0, 0.52]) {
    for (const pz of [-0.52, 0.52]) {
      addBeam(postW, 1.0, postW, px, 0.5, pz);
    }
  }
  addBeam(postW, 1.0, postW, -0.52, 0.5, 0);
  addBeam(postW, 1.0, postW, 0.52, 0.5, 0);
  // Two storey plank walkways + hand rails
  for (const deckY of [0.42, 0.78]) {
    addBeam(1.08, 0.025, 0.14, 0, deckY, 0.52);
    addBeam(1.08, 0.025, 0.14, 0, deckY, -0.52);
    addBeam(0.14, 0.025, 1.08, -0.52, deckY, 0);
    addBeam(0.14, 0.025, 1.08, 0.52, deckY, 0);
    // Safety rails above each deck
    const railY = deckY + 0.14;
    addBeam(1.08, postW * 0.55, postW * 0.55, 0, railY, 0.56);
    addBeam(1.08, postW * 0.55, postW * 0.55, 0, railY, -0.56);
    addBeam(postW * 0.55, postW * 0.55, 1.08, -0.56, railY, 0);
    addBeam(postW * 0.55, postW * 0.55, 1.08, 0.56, railY, 0);
  }
  // Front wooden ladder leaning on +Z side
  addBeam(0.024, 0.92, 0.024, 0.14, 0.46, 0.61);
  addBeam(0.024, 0.92, 0.024, 0.28, 0.46, 0.61);
  for (let rung = 1; rung <= 6; rung++) {
    addBeam(0.15, 0.018, 0.018, 0.21, rung * 0.135, 0.61);
  }
  const scafGeo = mergeGeometries(beamGeos, false) ?? new BoxGeometry(1, 1, 1);
  for (const bg of beamGeos) bg.dispose();
  disposableGeos.push(scafGeo);
  const scafMat = new MeshStandardNodeMaterial({
    color: 0x86633d,
    roughness: 0.92,
    metalness: 0.0,
  });
  scafMat.name = 'MarchlandScaffoldMat';
  const dynScafMesh = new InstancedMesh(scafGeo, scafMat, 24);
  dynScafMesh.name = 'DynScaffold';
  dynScafMesh.frustumCulled = false;
  markStaticInstances(dynScafMesh);
  dynScafMesh.setMatrixAt(0, ZERO_MAT);
  dynScafMesh.count = 1;
  dynScafMesh.instanceMatrix.needsUpdate = true;
  scene.add(dynScafMesh);
  allMeshes.push(dynScafMesh);

  const siegeGear = createSiegeGear(scene, (x, z) => terrain.heightAt(x, z));

  // 4. Pre-warmed 3-Layer Realistic Vineyards (ported from FPS/marchland vinesView.ts: oak trellises, alpha leaf cards & ripening grape bunches!)
  const vinePostGeo = buildVineTrellisPostsGeometry();
  const vineLeafGeo = buildVineLeafRowGeometry();
  const vineGrapeGeo = buildVineGrapeClustersGeometry();
  disposableGeos.push(vinePostGeo, vineLeafGeo, vineGrapeGeo);

  const vinePostMat = new MeshStandardNodeMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
  });
  vinePostMat.name = 'MarchlandVinePostsMat';

  const vineLeafTex = createVineLeafTexture();
  const vineLeafMat = new MeshStandardNodeMaterial({
    name: 'MarchlandVineLeavesMat',
    map: vineLeafTex,
    alphaTest: 0.42,
    side: DoubleSide,
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.0,
  });

  const vineGrapeMat = new MeshStandardNodeMaterial({
    name: 'MarchlandVineGrapesMat',
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.04,
  });

  const VINE_CAP = 128;
  const dynVinePostMesh = new InstancedMesh(vinePostGeo, vinePostMat, VINE_CAP);
  dynVinePostMesh.name = 'DynVineyardPosts';
  const dynVineLeafMesh = new InstancedMesh(vineLeafGeo, vineLeafMat, VINE_CAP);
  dynVineLeafMesh.name = 'DynVineyardLeaves';
  const dynVineGrapeMesh = new InstancedMesh(vineGrapeGeo, vineGrapeMat, VINE_CAP);
  dynVineGrapeMesh.name = 'DynVineyardGrapes';

  const vineTint = new Color();
  const leafGreen = new Color(0x4b7d26);
  const leafAutumn = new Color(0xa59234);
  for (const vm of [dynVinePostMesh, dynVineLeafMesh, dynVineGrapeMesh]) {
    vm.castShadow = vm !== dynVineGrapeMesh;
    vm.receiveShadow = true;
    vm.frustumCulled = false;
    markStaticInstances(vm);
    vm.setMatrixAt(0, ZERO_MAT);
    vm.setColorAt(0, vineTint.setRGB(1, 1, 1));
    vm.count = 1;
    vm.instanceMatrix.needsUpdate = true;
    if (vm.instanceColor) vm.instanceColor.needsUpdate = true;
    scene.add(vm);
    allMeshes.push(vm);
  }

  const treeHookBySpecies = new Map<string, TreeBatchHook>();
  for (const th of treeHooks) treeHookBySpecies.set(th.species, th);

  // 5. Pre-warmed Dynamic Grounding Contact Shadows (1 draw call for built structures + 1 on Minimal for units!)
  // Ensures newly built player/AI houses, towers, and walls stay visually anchored in overcast & low/minimal modes.
  const contactQuadGeo = new PlaneGeometry(1, 1);
  contactQuadGeo.rotateX(-Math.PI / 2);
  disposableGeos.push(contactQuadGeo);

  const noShadowMaps = quality === 'minimal' || quality === 'veryLow';
  const contactGainNode = skyUniforms ? skyUniforms.uContactShadowGain : float(0.45);
  const bldContactMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  bldContactMat.name = 'MarchlandDynBuildingContactMat';
  liftDecal(bldContactMat);
  {
    const lp = uv(0).mul(2.0).sub(vec2(1.0));
    const inner = float(0.62);
    const excess = max(abs(lp).sub(vec2(inner)), vec2(0.0));
    const d = length(excess).div(float(1.0).sub(inner));
    const fall = float(1.0).sub(smoothstep(float(0.0), float(1.0), d));
    bldContactMat.colorNode = vec3(0.025, 0.02, 0.015);
    // Without shadow maps this shade stands for the building's shadow too: darker
    bldContactMat.opacityNode = clamp(
      fall.mul(fall).mul(contactGainNode).mul(noShadowMaps ? 1.35 : 0.88),
      0.0,
      noShadowMaps ? 0.7 : 0.56,
    );
  }
  const DYN_BLD_CONTACT_CAP = 240;
  const dynBldContactMesh = new InstancedMesh(contactQuadGeo, bldContactMat, DYN_BLD_CONTACT_CAP);
  dynBldContactMesh.name = 'DynBuildingContactShadows';
  dynBldContactMesh.castShadow = false;
  dynBldContactMesh.receiveShadow = false;
  dynBldContactMesh.frustumCulled = false;
  dynBldContactMesh.renderOrder = 2;
  markStaticInstances(dynBldContactMesh);
  dynBldContactMesh.setMatrixAt(0, ZERO_MAT);
  dynBldContactMesh.count = 1;
  dynBldContactMesh.instanceMatrix.needsUpdate = true;
  scene.add(dynBldContactMesh);
  allMeshes.push(dynBldContactMesh);

  /** The way shadows fall on the ground, by how long they are at most one unit. */
  const shadeAway = (): { x: number; z: number } => {
    const sun = skyUniforms?.uSunDir.value;
    if (!sun) return { x: 0, z: 0 };
    const flat = Math.hypot(sun.x, sun.z);
    const reach = Math.min(1, flat / Math.max(0.2, sun.y)) / Math.max(1e-3, flat);
    return { x: -sun.x * reach, z: -sun.z * reach };
  };

  let unitContactMat: MeshBasicNodeMaterial | null = null;
  let dynUnitContactMesh: InstancedMesh | null = null;
  const DYN_UNIT_CONTACT_CAP = 640;
  if (noShadowMaps) {
    // On Minimal preset (iPad 7, shadow maps OFF), soft radial ground shadows under troops & villagers
    // eliminate floating silhouettes at just 1 tiny instanced draw call!
    unitContactMat = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    unitContactMat.name = 'MarchlandMinimalUnitContactMat';
    liftDecal(unitContactMat);
    const lp = uv(0).mul(2.0).sub(vec2(1.0));
    const fall = float(1.0).sub(smoothstep(float(0.15), float(1.0), length(lp)));
    unitContactMat.colorNode = vec3(0.02, 0.018, 0.014);
    unitContactMat.opacityNode = fall.mul(0.5);

    dynUnitContactMesh = new InstancedMesh(contactQuadGeo, unitContactMat, DYN_UNIT_CONTACT_CAP);
    dynUnitContactMesh.name = 'DynMinimalUnitContactShadows';
    dynUnitContactMesh.castShadow = false;
    dynUnitContactMesh.receiveShadow = false;
    dynUnitContactMesh.frustumCulled = false;
    dynUnitContactMesh.renderOrder = 2;
    dynUnitContactMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    markStaticInstances(dynUnitContactMesh);
    dynUnitContactMesh.setMatrixAt(0, ZERO_MAT);
    dynUnitContactMesh.count = 1;
    dynUnitContactMesh.instanceMatrix.needsUpdate = true;
    scene.add(dynUnitContactMesh);
    allMeshes.push(dynUnitContactMesh);
  }

  const chimneyEmitters: Vector3[] = [];
  /** The chimneys of the plain templates, from the `smoke` point each carries. */
  const templateSmoke = new Map<BuildingKind, readonly SmokePoint[]>();
  for (const [kind, tpl] of buildingTemplates) {
    tpl.lod0.updateMatrixWorld(true);
    tpl.lod0.traverse((o) => {
      if (templateSmoke.has(kind) || !o.name.toLowerCase().includes('smoke')) return;
      o.getWorldPosition(TEMP_POS);
      templateSmoke.set(kind, [[TEMP_POS.x, TEMP_POS.y, TEMP_POS.z]]);
    });
  }
  /** Where a building's chimneys are, or undefined for the models built in code, which do not say. */
  const HEARTHS: ReadonlySet<string> = new Set(['house', 'bakery', 'tavern', 'brewery', 'smelter', 'smithy', 'armourer', 'gunsmith', 'gunFoundry', 'manufactory', 'butcher', 'hunter']);
  const smokeOf = (key: MarchlandBuildingLevelKey | null, b: BuildingEntity): readonly SmokePoint[] | undefined =>
    key
      ? (marchlandLevelPools.get(key)?.near.userData['smoke'] as readonly SmokePoint[] | undefined)
      : templateSmoke.get(BUILDING_DEFS[b.type].modelKind);

  const spotsByGeometry = new WeakMap<BufferGeometry, readonly YardSpot[]>();
  const spotsAnywhere = yardSpots(null, GOODS_SPOTS);
  const goodsSpots = (b: BuildingEntity): readonly YardSpot[] => {
    const { key } = buildingModelOf(hasPool, b);
    const geo = key
      ? marchlandLevelPools.get(key)?.near
      : dynamicBuildingPools.get(BUILDING_DEFS[b.type].modelKind)?.meshes[0]?.geometry;
    if (!geo) return spotsAnywhere;
    let spots = spotsByGeometry.get(geo);
    if (!spots) {
      spots = yardSpots(geo, GOODS_SPOTS);
      spotsByGeometry.set(geo, spots);
    }
    return spots;
  };
  const wallBoxes = new WeakMap<BufferGeometry, Box3>();
  /** The box about a model's walls and roof: about whatever stands above 45% of its height, down to the ground. */
  const wallsOf = (geo: BufferGeometry): Box3 => {
    let box = wallBoxes.get(geo);
    if (!box) {
      box = new Box3();
      const at = geo.getAttribute('position');
      const from = (geo.boundingBox?.max.y ?? 6) * 0.45;
      for (let i = 0; i < at.count; i++) {
        if (at.getY(i) >= from) box.expandByPoint(TEMP_POS.set(at.getX(i), at.getY(i), at.getZ(i)));
      }
      if (box.isEmpty()) box.set(new Vector3(-3, 0, -3), new Vector3(3, 6, 3));
      box.min.y = 0;
      wallBoxes.set(geo, box);
    }
    return box;
  };

  const flagTops = new WeakMap<BufferGeometry, Vector3>();
  /** Where a watchtower's flag flies: on its model's highest point, in the world. */
  const flagAt = (b: BuildingEntity, out: Vector3): Vector3 => {
    const { key, scale } = buildingModelOf(hasPool, b);
    const geo = key
      ? marchlandLevelPools.get(key)?.near
      : dynamicBuildingPools.get(BUILDING_DEFS[b.type].modelKind)?.meshes[0]?.geometry;
    let top = geo ? flagTops.get(geo) : undefined;
    if (!top) {
      top = new Vector3(0, 0, 0);
      const at = geo?.getAttribute('position');
      for (let i = 0; at && i < at.count; i++) if (at.getY(i) > top.y) top.set(at.getX(i), at.getY(i), at.getZ(i));
      if (geo) flagTops.set(geo, top);
    }
    const c = Math.cos(b.yawRad) * scale;
    const s = Math.sin(b.yawRad) * scale;
    return out.set(b.x + top.x * c + top.z * s, floorOf(b) + top.y * scale, b.z - top.x * s + top.z * c);
  };

  const seats = new Map<number, Seat>();
  /** Where a building stands: on the highest ground under it, on a plinth down to the lowest. Worked out once for each level. */
  const seatOf = (b: BuildingEntity): Seat => {
    const known = seats.get(b.id);
    if (known && known.type === b.type && known.level === b.level && known.x === b.x && known.z === b.z && known.yawRad === b.yawRad) return known;
    const keepTier = b.type === 'keep' && !b.isFortressDonzon ? Math.max(1, Math.min(5, b.level)) : 0;
    const mul = keepTier
      ? [0.64, 0.68, 0.72, 0.86, 0.96][keepTier - 1]!
      : b.level >= 4 ? 0.96 : b.level === 3 ? 0.9 : b.level === 2 ? 0.84 : 0.78;
    const halfSpan = Math.max(2.4, BUILDING_DEFS[b.type].radiusM * mul);
    const centerY = terrain.heightAt(b.x, b.z);
    let lowestM = centerY;
    let highestM = centerY;
    if (b.type !== 'fisher') {
      const cb = Math.cos(b.yawRad);
      const sb = Math.sin(b.yawRad);
      for (const sx of [-halfSpan, 0, halfSpan]) {
        for (const sz of [-halfSpan, 0, halfSpan]) {
          const h = terrain.heightAt(b.x + sx * cb + sz * sb, b.z - sx * sb + sz * cb);
          lowestM = Math.min(lowestM, h);
          highestM = Math.max(highestM, h);
        }
      }
    }
    // Lifted no more than this, so that it never looks perched on a steep edge, nor buried in the slope above it
    const y = b.type === 'fisher' ? centerY : Math.min(centerY + 0.85, highestM);
    const seat = { type: b.type, level: b.level, x: b.x, z: b.z, yawRad: b.yawRad, y, halfSpan, lowestM };
    seats.set(b.id, seat);
    return seat;
  };
  const floorOf = (b: BuildingEntity): number => seatOf(b).y;
  const scaleOf = (b: BuildingEntity): number => buildingModelOf(hasPool, b).scale;

  const fireBox = new Box3();
  const boxOf = (b: BuildingEntity): Box3 => {
    const { key, scale } = buildingModelOf(hasPool, b);
    const geo = key
      ? marchlandLevelPools.get(key)?.near
      : dynamicBuildingPools.get(BUILDING_DEFS[b.type].modelKind)?.meshes[0]?.geometry;
    const r = BUILDING_DEFS[b.type].radiusM * 0.6;
    if (!geo) return fireBox.set(new Vector3(-r, 0, -r), new Vector3(r, 5, r));
    const box = wallsOf(geo);
    return fireBox.set(box.min.clone().multiplyScalar(scale), box.max.clone().multiplyScalar(scale));
  };
  const fires = createFireView(scene, boxOf, floorOf);
  const wounded = createWoundedView(scene, boxOf, (x, z) => terrain.heightAt(x, z));

  /** When each building last had someone at home or at work (the game's clock). */
  const busyAtS = new Map<number, number>();
  const smoking = new Set<number>();
  let smokeSignature = '';
  /** Smoke tells which houses are lived in and which workshops are at work; it hangs on a while between two jobs. */
  const syncSmoke = (state: SimWorldState): void => {
    if (!syncDynamicChimneys) return;
    let signature = `${state.visualRevision}`;
    smoking.clear();
    for (const b of state.buildings) {
      if (b.hp <= 0 || b.buildProgress < 1 || b.type === 'ruin') continue;
      const busy = b.type === 'house' ? b.residents > 0 : b.type === 'keep' || CHIMNEY_ALWAYS.has(b.type) || b.status === 'working';
      if (busy) busyAtS.set(b.id, state.timeS);
      const last = busyAtS.get(b.id);
      if (last === undefined || state.timeS < last || state.timeS - last > SMOKE_AFTER_S) continue;
      smoking.add(b.id);
      signature += `,${b.id}`;
    }
    if (signature === smokeSignature) return;
    smokeSignature = signature;
    chimneyEmitters.length = 0;
    for (const b of state.buildings) {
      if (b.buildProgress >= 1 && smoking.has(b.id) && chimneyEmitters.length < 48) {
        const y = floorOf(b);
        if (b.type === 'keep' && !b.isFortressDonzon) {
          const kl = Math.max(1, Math.min(5, b.level)) as 1 | 2 | 3 | 4 | 5;
          const km = KEEP_LEVEL_METRICS[kl];
          const c = Math.cos(b.yawRad);
          const s = Math.sin(b.yawRad);
          chimneyEmitters.push(
            new Vector3(b.x + km.chimneyX * c + km.chimneyZ * s, y + km.chimneyY, b.z - km.chimneyX * s + km.chimneyZ * c),
          );
        } else {
          const { key, scale } = buildingModelOf(hasPool, b);
          const smoke = smokeOf(key, b);
          if (smoke) {
            const vary = varied(b);
            const c = Math.cos(b.yawRad) * scale;
            const s = Math.sin(b.yawRad) * scale;
            for (const [sx, sy, sz] of smoke) {
              if (chimneyEmitters.length >= 48) break;
              const lx = sx * vary[0];
              const lz = sz * vary[2];
              chimneyEmitters.push(new Vector3(b.x + lx * c + lz * s, y + sy * scale * vary[1], b.z - lx * s + lz * c));
            }
          } else if (HEARTHS.has(b.type)) {
            const roofH = b.type === 'manufactory' ? 12.7 : b.type === 'tavern' ? 7.0 : b.level >= 2 ? 6.6 : 5.4;
            const off = b.type === 'manufactory' ? -4.8 : 0.95;
            chimneyEmitters.push(new Vector3(b.x + Math.cos(b.yawRad) * off, y + roofH, b.z - Math.sin(b.yawRad) * off));
          }
        }
      }
    }
    syncDynamicChimneys(chimneyEmitters);
  };

  const look = (cull: ViewCull, shadowReachM: number): void => {
    const nearSq = cull.smallFromSq(FAR_DETAIL_M, FAR_DETAIL_PX);
    for (const pool of marchlandLevelPools.values()) {
      if (pool.placed === 0) continue;
      const at = pool.mesh.instanceMatrix.array;
      let seen = false;
      let nearestSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < pool.placed; i++) {
        const x = at[i * 16 + 12]!;
        const y = at[i * 16 + 13]!;
        const z = at[i * 16 + 14]!;
        seen ||= cull.sees(x, y, z, pool.radiusM * 1.12 + shadowReachM * (TALL_SHADOW - 1));
        nearestSq = Math.min(nearestSq, cull.distanceSq(x, y, z));
      }
      pool.mesh.visible = seen;
      if (!seen || !pool.far) continue;
      const far = nearestSq > nearSq * (pool.isFar ? FAR_HYSTERESIS ** 2 : 1);
      if (far !== pool.isFar) {
        pool.isFar = far;
        pool.mesh.geometry = far ? pool.far : pool.near;
      }
    }
  };

  // Track which static animated Stage 5 buildings (windmill, gate) exist at boot so we never double-render them
  const matchStaticBuilding = (x: number, z: number): StaticBuildingHook | null => {
    for (const sb of staticBuildings) {
      if (!sb.isGate && Math.abs(sb.x - x) < 1.2 && Math.abs(sb.z - z) < 1.2) return sb;
    }
    return null;
  };

  const stampedBuildingIds = new Set<number>();
  const stampedStripCounts = new Map<number, number>();
  const hiddenTreeIds = new Set<number>();
  const stampedRoadKeys = new Set<string>();
  const windmillAngles = new Map<number, number>();
  let lastWindmillSimTimeS = -1;
  let lastRevision = -1;
  let lastConstructingHash = -1;
  let lastGhostHash = -1;

  const sync = (state: SimWorldState, placementGhost?: PlacementGhostPreview | null): void => {
    // Animate static gate oak leaves every frame smoothly from `gate.openFraction` (0..1)!
    for (const g of state.gates) {
      for (const sg of staticGates) {
        if (Math.abs(sg.x - g.x) < 2.2 && Math.abs(sg.z - g.z) < 2.2) {
          const swing = g.destroyed ? 1.48 : g.openFraction * 1.32;
          if (sg.leafL) sg.leafL.rotation.y = -swing;
          if (sg.leafR) sg.leafR.rotation.y = swing;
        }
      }
    }

    // Spin articulated windmill sails every frame (all tiers L1-L5, player & AI, high/low/minimal presets)
    if (marchlandSailPool || nativeSailPool) {
      if (lastWindmillSimTimeS >= 0 && state.timeS < lastWindmillSimTimeS) {
        windmillAngles.clear();
      }
      const dtSim =
        lastWindmillSimTimeS >= 0 && state.timeS >= lastWindmillSimTimeS
          ? Math.min(0.25, state.timeS - lastWindmillSimTimeS)
          : 0;
      lastWindmillSimTimeS = state.timeS;

      let mSailCount = 0;
      let nSailCount = 0;

      const pushSail = (
        useMarchland: boolean,
        bx: number,
        by: number,
        bz: number,
        yawRad: number,
        sc: number,
        angle: number,
        era: number,
      ): void => {
        if (useMarchland && marchlandSailPool) {
          if (mSailCount >= marchlandSailPool.cap) return;
          const [px, py, pz] = marchlandSailPool.pivot;
          const cosY = Math.cos(yawRad);
          const sinY = Math.sin(yawRad);
          TEMP_POS.set(bx + (px * cosY + pz * sinY) * sc, by + py * sc, bz + (-px * sinY + pz * cosY) * sc);
          TEMP_EULER.set(0, yawRad, angle, 'YXZ');
          TEMP_QUAT.setFromEuler(TEMP_EULER);
          TEMP_SCALE.set(sc, sc, sc);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          marchlandSailPool.mesh.setMatrixAt(mSailCount, TEMP_MAT);
          marchlandSailPool.eraAttr.setX(mSailCount, era);
          mSailCount++;
        } else if (nativeSailPool) {
          if (nSailCount >= nativeSailPool.cap) return;
          const [px, py, pz] = nativeSailPool.pivot;
          const cosY = Math.cos(yawRad);
          const sinY = Math.sin(yawRad);
          TEMP_POS.set(bx + (px * cosY + pz * sinY) * sc, by + py * sc, bz + (-px * sinY + pz * cosY) * sc);
          TEMP_EULER.set(0, yawRad, angle, 'YXZ');
          TEMP_QUAT.setFromEuler(TEMP_EULER);
          TEMP_SCALE.set(sc, sc, sc);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          for (let pi = 0; pi < nativeSailPool.meshes.length; pi++) {
            nativeSailPool.meshes[pi]!.setMatrixAt(nSailCount, TEMP_MAT);
            nativeSailPool.eraAttrs[pi]?.setX(nSailCount, era);
          }
          nSailCount++;
        }
      };

      for (const b of state.buildings) {
        if (b.hp <= 0 || b.buildProgress < 1) continue;
        if (b.type !== 'windmill' && b.type !== 'powderMill') continue;
        // Skip only if handled by a visible un-upgraded static Stage 5 windmill actor
        if (matchStaticBuilding(b.x, b.z) && b.upgradingToLevel === null && b.level === 1) continue;

        const { key: millKey, scale: sc } = buildingModelOf(hasPool, b);
        const hasMarchlandBody = millKey !== null;
        // Dedicated Era 2-3 procedural powderMill mesh has its own architecture (no windmill sails);
        // only attach native windmill sails when falling back to `windmill_l1` on minimal preset.
        if (b.type === 'powderMill' && hasMarchlandBody) continue;

        const speed = b.paused ? 0 : b.status === 'working' ? 1.25 : 0.42;
        const prevAngle = windmillAngles.get(b.id) ?? ((b.id * 1.13) % (Math.PI * 2));
        const angle = prevAngle - dtSim * speed;
        windmillAngles.set(b.id, angle);

        const y = floorOf(b);
        const era = dressOf(b);
        if (b.type === 'windmill' && hasMarchlandBody && marchlandSailPool) {
          pushSail(true, b.x, y, b.z, b.yawRad, sc, angle, era);
        } else if (nativeSailPool) {
          pushSail(false, b.x, y, b.z, b.yawRad, sc, angle, era);
        }
      }

      // Attach gently turning sails to live Windmill placement ghost preview too
      if (
        placementGhost &&
        placementGhost.active &&
        placementGhost.mode === 'building' &&
        (placementGhost.buildingType === 'windmill' ||
          (placementGhost.buildingType === 'powderMill' && !marchlandLevelPools.has('powderMill_1')))
      ) {
        const useMarchlandGhost =
          placementGhost.buildingType === 'windmill' && marchlandLevelPools.has('windmill_1') && marchlandSailPool !== null;
        const gy = terrain.heightAt(placementGhost.x, placementGhost.z) + 0.04;
        const ghostAngle = -(state.timeS * 0.42 + 0.35);
        const ghostEra = placementGhost.buildingType === 'powderMill' ? 2 : 1;
        pushSail(useMarchlandGhost, placementGhost.x, gy, placementGhost.z, placementGhost.yawRad, 1.0, ghostAngle, ghostEra);
      }

      if (marchlandSailPool) {
        commitPool([marchlandSailPool.mesh], mSailCount);
        marchlandSailPool.eraAttr.needsUpdate = true;
      }
      if (nativeSailPool) {
        commitPool(nativeSailPool.meshes, nSailCount);
        for (const ea of nativeSailPool.eraAttrs) ea.needsUpdate = true;
      }
    }

    syncSmoke(state);

    // Minimal preset (no shadow maps): keep soft grounding discs under live troops & villagers every frame
    if (dynUnitContactMesh) {
      let uc = 0;
      const away = shadeAway();
      const at = (x: number, z: number): number => terrain.heightAt(x, z);
      const lay = (x: number, z: number, yaw: number, across: number, along: number): void => {
        if (uc >= DYN_UNIT_CONTACT_CAP) return;
        // His shadow starts at his feet and falls away from the sun
        const cx = x + away.x * SHADE_AWAY * across;
        const cz = z + away.z * SHADE_AWAY * across;
        const s = Math.sin(yaw) * along;
        const c = Math.cos(yaw) * along;
        const wx = Math.cos(yaw) * across;
        const wz = -Math.sin(yaw) * across;
        // The two sides follow the ground's slope, so the edges neither sink nor hover
        const riseW = at(cx + wx / 2, cz + wz / 2) - at(cx - wx / 2, cz - wz / 2);
        const riseL = at(cx + s / 2, cz + c / 2) - at(cx - s / 2, cz - c / 2);
        TEMP_MAT.set(wx, 0, s, cx, riseW, 1, riseL, at(cx, cz) + 0.05, wz, 0, c, cz, 0, 0, 0, 1);
        dynUnitContactMesh.setMatrixAt(uc++, TEMP_MAT);
      };
      for (const reg of state.regiments) {
        if (reg.garrisonedInBuildingId !== null) continue;
        const cls = UNIT_DEFS[reg.unitType].unitClass;
        const [across, along] =
          cls === 'siege' ? SHADE_GUN : cls === 'cavalry' && !reg.dismounted ? SHADE_HORSE : SHADE_MAN;
        for (const s of reg.soldiers) {
          if (s.alive) lay(s.x, s.z, s.yawRad, across, along);
        }
      }
      for (const v of state.citizens) lay(v.x, v.z, v.yawRad, SHADE_MAN[0], SHADE_MAN[1]);
      for (const c of state.caravans ?? []) {
        if (c.phase !== 'away') lay(c.driver.x + Math.cos(c.driver.yawRad), c.driver.z - Math.sin(c.driver.yawRad), c.driver.yawRad, SHADE_GUN[0], SHADE_GUN[1]);
      }
      commitPool([dynUnitContactMesh], uc);
    }

    // Check if any building is currently constructing/upgrading, if farm/vineyard crops grew, or if placementGhost moved!
    let constructingHash = 0;
    for (const b of state.buildings) {
      if (b.hp <= 0) continue;
      if (b.buildProgress < 1) {
        constructingHash += Math.round(b.buildProgress * 100) * (b.id & 31);
      }
      if (b.upgradingToLevel !== null) {
        constructingHash += (Math.round(b.upgradeTimerS * 10) + 500) * (b.id & 31);
      }
      if ((b.type === 'farm' || b.type === 'vineyard') && b.buildProgress >= 1) {
        for (let si = 0; si < b.strips.length; si++) {
          const st = b.strips[si]!;
          const pCode = st.phase === 'ready' ? 4 : st.phase === 'growing' ? 3 : st.phase === 'sowing' ? 2 : 1;
          constructingHash += (pCode * 37 + Math.round(st.growth01 * 20)) * ((b.id + si) & 31);
        }
      }
    }
    const ghostHash =
      placementGhost && placementGhost.active && (placementGhost.mode === 'building' || placementGhost.mode === 'gate')
        ? Math.round(placementGhost.x * 10) * 73856093 ^
          Math.round(placementGhost.z * 10) * 19349663 ^
          Math.round(placementGhost.yawRad * 100)
        : 0;

    if (
      state.visualRevision === lastRevision &&
      constructingHash === lastConstructingHash &&
      ghostHash === lastGhostHash
    ) {
      return;
    }
    lastRevision = state.visualRevision;
    lastConstructingHash = constructingHash;
    lastGhostHash = ghostHash;

    // 1. Stamp newly paved roads & free dirt tracks (skipping planned roads until stone arrives!), buildings & farm strips into GroundWorksMap!
    let gwDirty = false;
    for (let i = 0; i < state.roads.length; i++) {
      const rd = state.roads[i]!;
      if (rd.planned) continue;
      const rKey = `${rd.x0.toFixed(1)},${rd.z0.toFixed(1)},${rd.x1.toFixed(1)},${rd.z1.toFixed(1)},${rd.track ? 't' : 'r'}`;
      if (stampedRoadKeys.has(rKey)) continue;
      if (rd.track) {
        groundWorks.stampTrackPolyline([[rd.x0, rd.z0], [rd.x1, rd.z1]], Math.max(0.95, rd.widthM * 0.4), 0.7);
      } else {
        groundWorks.stampRoadPolyline([[rd.x0, rd.z0], [rd.x1, rd.z1]], rd.widthM * 0.42, 1.2);
      }
      stampedRoadKeys.add(rKey);
      gwDirty = true;
    }
    for (const b of state.buildings) {
      if (b.hp > 0 && !stampedBuildingIds.has(b.id)) {
        stampedBuildingIds.add(b.id);
        const r = BUILDING_DEFS[b.type].radiusM * 1.15;
        groundWorks.stampYard(b.x, b.z, r, r, 0.88);
        gwDirty = true;
      }
      if (b.hp > 0 && b.buildProgress >= 1 && (b.type === 'farm' || b.type === 'vineyard')) {
        const prevStrips = stampedStripCounts.get(b.id) ?? 0;
        if (b.strips.length > prevStrips) {
          for (let si = prevStrips; si < b.strips.length; si++) {
            const st = computeBuildingStripTransform(b, si);
            groundWorks.stampFarmStrip(st.cx, st.cz, st.lenM, st.widM, st.yawRad);
          }
          stampedStripCounts.set(b.id, b.strips.length);
          gwDirty = true;
        }
      }
    }
    if (gwDirty) {
      syncGroundWorks();
    }

    // 2. Sync static animated building/gate visibility (hide if destroyed, absent, or currently upgrading/scaled!)
    for (const sb of staticBuildings) {
      if (sb.isGate) {
        const aliveGate = state.gates.some(
          (g) => !g.destroyed && g.hp > 0 && Math.abs(g.x - sb.x) < 2.2 && Math.abs(g.z - sb.z) < 2.2,
        );
        sb.setVisible(aliveGate);
      } else {
        const aliveStatic = state.buildings.some(
          (b) =>
            b.hp > 0 &&
            b.buildProgress >= 1 &&
            b.upgradingToLevel === null &&
            b.level === 1 &&
            b.type !== 'ruin' &&
            Math.abs(b.x - sb.x) < 1.2 &&
            Math.abs(b.z - sb.z) < 1.2,
        );
        sb.setVisible(aliveStatic);
      }
    }

    // 3. Pack all non-static buildings (plus upgraded/constructing static buildings & live placement ghost!) into pre-warmed pools
    const poolCounts = new Map<BuildingKind, number>();
    for (const k of dynamicBuildingPools.keys()) poolCounts.set(k, 0);
    const marchlandCounts = new Map<MarchlandBuildingLevelKey, number>();
    for (const k of marchlandLevelPools.keys()) marchlandCounts.set(k, 0);
    let scafCount = 0;
    let vinePostCount = 0;
    let vineLeafCount = 0;
    let vineGrapeCount = 0;
    let plinthCount = 0;
    let siteSlotIdx = 0;

    for (const b of state.buildings) {
      if (b.hp <= 0) continue;

      // 9-point rotated footprint ground sampling (Marchland townView.ts groundUnder):
      // seat building at uphill max height so walls never bury into slopes, with stone plinth down to min height!
      const { y, halfSpan, lowestM } = seatOf(b);
      if (plinthCount < 160 && b.type !== 'fisher') {
        const drop = y - lowestM;
        if (drop > PLINTH_FROM_M) {
          const span = halfSpan * 2.02;
          TEMP_POS.set(b.x, y + 0.08, b.z);
          TEMP_QUAT.setFromAxisAngle(UP, b.yawRad);
          TEMP_SCALE.set(span, drop + 0.45, span);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          dynPlinthMesh.setMatrixAt(plinthCount++, TEMP_MAT);
        }
      }

      // Render 3-layer realistic staked grapevine trellises, ripening leaf canopy cards & hanging grape bunches!
      if (b.type === 'vineyard' && b.buildProgress >= 1) {
        for (let si = 0; si < b.strips.length && vinePostCount < VINE_CAP; si++) {
          const st = b.strips[si]!;
          const tr = computeBuildingStripTransform(b, si);
          const vy = terrain.heightAt(tr.cx, tr.cz);
          const ripe = st.phase === 'ready';
          const growth = ripe ? 1 : st.phase === 'growing' ? st.growth01 : st.phase === 'sowing' ? 0.15 : 0.05;
          const canopyH = 0.52 + 0.50 * Math.min(1, growth * 1.45);
          const bunch = ripe ? 1 : Math.max(0, (growth - 0.3) / 0.7);

          TEMP_POS.set(tr.cx, vy, tr.cz);
          TEMP_QUAT.setFromAxisAngle(UP, b.yawRad);
          TEMP_SCALE.set(1.0, 1.0, 1.0);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          dynVinePostMesh.setMatrixAt(vinePostCount, TEMP_MAT);
          dynVinePostMesh.setColorAt(vinePostCount, vineTint.setRGB(1, 1, 1));
          vinePostCount++;

          TEMP_SCALE.set(1.0, canopyH, 1.0);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          dynVineLeafMesh.setMatrixAt(vineLeafCount, TEMP_MAT);
          dynVineLeafMesh.setColorAt(vineLeafCount, vineTint.copy(leafGreen).lerp(leafAutumn, bunch * 0.28));
          vineLeafCount++;

          if (bunch > 0.05 && vineGrapeCount < VINE_CAP) {
            const gScale = 0.45 + 0.65 * bunch;
            TEMP_SCALE.set(1.0, gScale * canopyH, gScale);
            TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
            dynVineGrapeMesh.setMatrixAt(vineGrapeCount, TEMP_MAT);
            // Green young berries darken cleanly into deep vintage purple!
            dynVineGrapeMesh.setColorAt(
              vineGrapeCount,
              vineTint.setRGB(0.35 - 0.18 * bunch, 0.45 - 0.37 * bunch, 0.12 + 0.19 * bunch),
            );
            vineGrapeCount++;
          }
        }
      }

      // If an un-upgraded L1 static animated building (e.g. windmill) sits here and isn't upgrading, don't double-draw
      const staticMatch = matchStaticBuilding(b.x, b.z);
      if (staticMatch && b.buildProgress >= 1 && b.upgradingToLevel === null && b.level === 1 && b.type !== 'ruin') {
        continue;
      }

      const scaleY = b.buildProgress < 1 ? 0.22 + 0.78 * b.buildProgress : 1.0;
      const model = buildingModelOf(hasPool, b);
      const mKey = model.key;
      const levelScale = model.scale;
      const mPool = mKey ? marchlandLevelPools.get(mKey) : undefined;

      // Course-by-course shader construction clipping for active construction sites!
      const bEra = dressOf(b);
      if (b.buildProgress < 1 && siteSlotIdx < siteSlots.length) {
        const kind: BuildingKind = b.isFortressDonzon ? 'fortress_donzon' : BUILDING_DEFS[b.type].modelKind;
        const fallbackPool = dynamicBuildingPools.get(kind);
        const siteGeo = mPool ? mPool.mesh.geometry : fallbackPool?.meshes[0]?.geometry;
        if (siteGeo) {
          const slot = siteSlots[siteSlotIdx++]!;
          slot.geometry = siteGeo;
          slot.position.set(b.x, y, b.z);
          slot.rotation.set(0, b.yawRad, 0);
          slot.scale.set(levelScale, levelScale, levelScale);
          const topH = (siteGeo.boundingBox?.max.y ?? 6.5) * levelScale;
          const footingM = 0.35;
          const cutH = b.buildProgress < 0.12
            ? (b.buildProgress / 0.12) * footingM
            : footingM + ((b.buildProgress - 0.12) / 0.88) * Math.max(2.0, topH - footingM);
          slot.userData['cutY'] = y + cutH;
          slot.userData['era'] = bEra;
          slot.visible = true;
        }
      } else if (mPool && mKey) {
        const idx = marchlandCounts.get(mKey) ?? 0;
        if (idx < mPool.cap) {
          TEMP_POS.set(b.x, y, b.z);
          TEMP_QUAT.setFromAxisAngle(UP, b.yawRad);
          const [hxVar, hyVar, hzVar] = varied(b);
          TEMP_SCALE.set(levelScale * hxVar, scaleY * levelScale * hyVar, levelScale * hzVar);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          mPool.mesh.setMatrixAt(idx, TEMP_MAT);
          mPool.eraAttr.setX(idx, bEra);
          marchlandCounts.set(mKey, idx + 1);
        }
      } else {
        const kind: BuildingKind = b.isFortressDonzon ? 'fortress_donzon' : BUILDING_DEFS[b.type].modelKind;
        const pool = dynamicBuildingPools.get(kind);
        if (!pool) continue;
        const idx = poolCounts.get(kind) ?? 0;
        if (idx >= pool.cap) continue;
        const [hxVar, , hzVar] = varied(b);
        TEMP_POS.set(b.x, y, b.z);
        TEMP_QUAT.setFromAxisAngle(UP, b.yawRad);
        TEMP_SCALE.set(levelScale * hxVar, scaleY * levelScale, levelScale * hzVar);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        for (let pi = 0; pi < pool.meshes.length; pi++) {
          pool.meshes[pi]!.setMatrixAt(idx, TEMP_MAT);
          pool.eraAttrs[pi]?.setX(idx, bEra);
        }
        poolCounts.set(kind, idx + 1);
      }

      if ((b.buildProgress < 1 || b.upgradingToLevel !== null) && scafCount < 24) {
        // About the walls themselves (not the yard's fences and stalls), and ahead of the courses laid
        const model = buildingModelOf(hasPool, b);
        const geo = model.key
          ? marchlandLevelPools.get(model.key)?.near
          : dynamicBuildingPools.get(b.isFortressDonzon ? 'fortress_donzon' : BUILDING_DEFS[b.type].modelKind)?.meshes[0]?.geometry;
        const box = geo ? wallsOf(geo) : null;
        const plain = BUILDING_DEFS[b.type].radiusM * 1.45;
        const wide = box ? (box.max.x - box.min.x) * model.scale + 1.1 : plain;
        const deep = box ? (box.max.z - box.min.z) * model.scale + 1.1 : plain;
        const full = box ? Math.max(3.2, box.max.y * model.scale * 0.85) : 6;
        const midX = box ? ((box.max.x + box.min.x) / 2) * model.scale : 0;
        const midZ = box ? ((box.max.z + box.min.z) / 2) * model.scale : 0;
        const prog = b.buildProgress < 1 ? b.buildProgress : 0.75;
        const cy = Math.cos(b.yawRad);
        const sy = Math.sin(b.yawRad);
        TEMP_POS.set(b.x + midX * cy + midZ * sy, y, b.z - midX * sy + midZ * cy);
        TEMP_QUAT.setFromAxisAngle(UP, b.yawRad);
        TEMP_SCALE.set(wide, Math.min(full, full * (0.45 + 0.75 * prog)), deep);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        dynScafMesh.setMatrixAt(scafCount++, TEMP_MAT);
      }
    }

    for (let i = siteSlotIdx; i < siteSlots.length; i++) {
      siteSlots[i]!.visible = false;
    }

    // Dynamic player-built gates (drawn via DynBld_gate_l1 pool if not matching static gate)
    const gatePool = dynamicBuildingPools.get('gate_l1');
    if (gatePool) {
      for (const g of state.gates) {
        if (g.destroyed || g.hp <= 0) continue;
        const isStatic = staticGates.some((sg) => Math.abs(sg.x - g.x) < 2.2 && Math.abs(sg.z - g.z) < 2.2);
        if (isStatic) continue;
        const idx = poolCounts.get('gate_l1') ?? 0;
        if (idx >= gatePool.cap) break;
        const y = terrain.heightAt(g.x, g.z);
        TEMP_POS.set(g.x, y, g.z);
        TEMP_QUAT.setFromAxisAngle(UP, g.yawRad);
        TEMP_SCALE.set(1, 1, 1);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        for (let pi = 0; pi < gatePool.meshes.length; pi++) {
          gatePool.meshes[pi]!.setMatrixAt(idx, TEMP_MAT);
          gatePool.eraAttrs[pi]?.setX(idx, g.side * SIDE_STEP + 1);
        }
        poolCounts.set('gate_l1', idx + 1);
      }
    }

    // Live 3D building / gate placement preview right under the player's cursor rotating live with R!
    if (placementGhost && placementGhost.active && (placementGhost.mode === 'building' || placementGhost.mode === 'gate')) {
      const ghostType = placementGhost.buildingType ?? 'house';
      const mGhostKey = `${ghostType}_1` as MarchlandBuildingLevelKey;
      const mGhostPool = placementGhost.mode === 'building' ? marchlandLevelPools.get(mGhostKey) : undefined;
      const ghostEra =
        ghostType === 'manufactory' ? 3 : ghostType === 'gunsmith' || ghostType === 'powderMill' || ghostType === 'townHall' ? 2 : 1;
      if (mGhostPool) {
        const idx = marchlandCounts.get(mGhostKey) ?? 0;
        if (idx < mGhostPool.cap) {
          const y = terrain.heightAt(placementGhost.x, placementGhost.z);
          TEMP_POS.set(placementGhost.x, y + 0.04, placementGhost.z);
          TEMP_QUAT.setFromAxisAngle(UP, placementGhost.yawRad);
          TEMP_SCALE.set(1, 1, 1);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          mGhostPool.mesh.setMatrixAt(idx, TEMP_MAT);
          mGhostPool.eraAttr.setX(idx, ghostEra);
          marchlandCounts.set(mGhostKey, idx + 1);
        }
      } else {
        const ghostKind: BuildingKind =
          placementGhost.mode === 'gate'
            ? 'gate_l1'
            : BUILDING_DEFS[ghostType].modelKind;
        const gPool = dynamicBuildingPools.get(ghostKind);
        if (gPool) {
          const idx = poolCounts.get(ghostKind) ?? 0;
          if (idx < gPool.cap) {
            const y = terrain.heightAt(placementGhost.x, placementGhost.z);
            TEMP_POS.set(placementGhost.x, y + 0.04, placementGhost.z);
            TEMP_QUAT.setFromAxisAngle(UP, placementGhost.yawRad);
            TEMP_SCALE.set(1, 1, 1);
            TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
            for (let pi = 0; pi < gPool.meshes.length; pi++) {
              gPool.meshes[pi]!.setMatrixAt(idx, TEMP_MAT);
              gPool.eraAttrs[pi]?.setX(idx, ghostEra);
            }
            poolCounts.set(ghostKind, idx + 1);
          }
        }
      }
    }

    for (const [kind, pool] of dynamicBuildingPools) {
      commitPool(pool.meshes, poolCounts.get(kind) ?? 0);
      for (const ea of pool.eraAttrs) ea.needsUpdate = true;
    }
    // Invader's war camp ring (camp_1.glb) behind the Crimson host in Campaign Missions 1 & 2
    if (
      state.scenario.mode === 'campaign' &&
      (state.scenario.missionId === 1 || state.scenario.missionId === 2)
    ) {
      const campPool = marchlandLevelPools.get(INVADER_CAMP_KEY);
      if (campPool && campPool.cap > 0) {
        const cx = state.scenario.missionId === 2 ? 160 : 152;
        const cz = 6;
        const cy = terrain.heightAt(cx, cz);
        TEMP_POS.set(cx, cy, cz);
        TEMP_QUAT.setFromAxisAngle(UP, -Math.PI * 0.5);
        TEMP_SCALE.set(1, 1, 1);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        campPool.mesh.setMatrixAt(0, TEMP_MAT);
        campPool.eraAttr.setX(0, SIDE_STEP);
        marchlandCounts.set(INVADER_CAMP_KEY, 1);
      }
    }

    for (const [key, pool] of marchlandLevelPools) {
      pool.placed = marchlandCounts.get(key) ?? 0;
      commitPool([pool.mesh], pool.placed);
      pool.eraAttr.needsUpdate = true;
    }
    commitPool([dynPlinthMesh], plinthCount);
    commitPool([dynScafMesh], scafCount);
    commitPool([dynVinePostMesh], vinePostCount);
    commitPool([dynVineLeafMesh], vineLeafCount);
    commitPool([dynVineGrapeMesh], vineGrapeCount);
    if (dynVinePostMesh.instanceColor) dynVinePostMesh.instanceColor.needsUpdate = true;
    if (dynVineLeafMesh.instanceColor) dynVineLeafMesh.instanceColor.needsUpdate = true;
    if (dynVineGrapeMesh.instanceColor) dynVineGrapeMesh.instanceColor.needsUpdate = true;

    // Sync swaying 3D golden wheat stalks on all player/AI Farm strips!
    if (syncDynamicFarms) {
      syncDynamicFarms(state.buildings);
    }

    // Sync dynamic grounding contact shadows for all active built buildings 
    let bldContactCount = 0;
    for (const b of state.buildings) {
      if (b.hp <= 0 || b.type === 'ruin') continue;
      if (b.buildProgress >= 0.25 && bldContactCount < DYN_BLD_CONTACT_CAP && !matchStaticBuilding(b.x, b.z)) {
        const keepTier = (b.type === 'keep' && !b.isFortressDonzon ? Math.max(1, Math.min(5, b.level)) : null) as 1 | 2 | 3 | 4 | 5 | null;
        const tierMul = keepTier
          ? (keepTier === 1 ? 0.66 : keepTier === 2 ? 0.70 : keepTier === 3 ? 0.76 : keepTier === 4 ? 0.90 : 1.0)
          : b.level >= 4 ? 1.0 : b.level === 3 ? 0.92 : b.level === 2 ? 0.86 : 0.80;
        const rad = BUILDING_DEFS[b.type].radiusM * tierMul;
        const span = Math.max(3.4, rad * 2.15);
        const y = terrain.heightAt(b.x, b.z);
        // Where it is the only shadow, it is drawn off from the sun and reaches farther
        const off = noShadowMaps ? shadeAway() : null;
        // Under the level models it follows the model's own plot, which is wider than the walls
        const { key, scale } = buildingModelOf(hasPool, b);
        const box = off && key ? marchlandLevelPools.get(key)?.near.boundingBox : null;
        const seat = seatOf(b);
        const least = off ? Math.max(span + 1.6, seat.y - seat.lowestM > PLINTH_FROM_M ? seat.halfSpan * 2 + SHADE_RIM_M : 0) : span;
        const wide = box ? Math.max(least, (box.max.x - box.min.x) * scale + SHADE_RIM_M) : least;
        const deep = box ? Math.max(least, (box.max.z - box.min.z) * scale + SHADE_RIM_M) : least;
        const midX = box ? ((box.max.x + box.min.x) / 2) * scale : 0;
        const midZ = box ? ((box.max.z + box.min.z) / 2) * scale : 0;
        const cy = Math.cos(b.yawRad);
        const sy = Math.sin(b.yawRad);
        TEMP_POS.set(
          b.x + midX * cy + midZ * sy + (off ? off.x * 0.9 : 0),
          y + 0.035,
          b.z - midX * sy + midZ * cy + (off ? off.z * 0.9 : 0),
        );
        TEMP_QUAT.setFromAxisAngle(UP, b.yawRad);
        TEMP_SCALE.set(wide, 1, deep);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        dynBldContactMesh.setMatrixAt(bldContactCount++, TEMP_MAT);
      }
    }
    commitPool([dynBldContactMesh], bldContactCount);

    // 4. All active walls (smoothed along neighbor principal axis + crumbling vertically with damage) + masonry rubble heaps!
    if (dynWallMeshes.length > 0) {
      let wCount = 0;
      let rCount = 0;
      const walls = state.walls;
      for (let wi = 0; wi < walls.length; wi++) {
        const w = walls[wi]!;
        const y = terrain.heightAt(w.x, w.z);
        if (w.destroyed || w.hp <= 0) {
          if (rCount < 220) {
            TEMP_POS.set(w.x, y - 0.04, w.z);
            TEMP_QUAT.setFromAxisAngle(UP, w.yawRad);
            TEMP_SCALE.set(1.05, 1.0, 1.05);
            TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
            dynWallRubbleMesh.setMatrixAt(rCount++, TEMP_MAT);
          }
          continue;
        }
        if (wCount >= 520) continue;
        // Smooth diagonal wall staircases using 2x2 covariance principal axis of neighboring wall segments within 6.2 m (Marchland wallView.ts)
        let cnt = 0;
        let mx = 0;
        let mz = 0;
        let sxx = 0;
        let szz = 0;
        let sxz = 0;
        for (let nj = 0; nj < walls.length; nj++) {
          const nb = walls[nj]!;
          const dx = nb.x - w.x;
          const dz = nb.z - w.z;
          if (dx * dx + dz * dz > 6.2 * 6.2) continue;
          // Only average neighbors belonging to the same wall run (within ±35° of this segment's yaw)
          let dYaw = nb.yawRad - w.yawRad;
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          if (Math.abs(dYaw) > 0.62 && Math.abs(Math.abs(dYaw) - Math.PI) > 0.62) continue;
          cnt++;
          mx += dx;
          mz += dz;
          sxx += dx * dx;
          szz += dz * dz;
          sxz += dx * dz;
        }
        let smoothYaw = w.yawRad;
        let stretchX = 1.06;
        if (cnt >= 3) {
          mx /= cnt;
          mz /= cnt;
          const cxx = sxx / cnt - mx * mx;
          const czz = szz / cnt - mz * mz;
          const cxz = sxz / cnt - mx * mz;
          if (Math.abs(cxx - czz) + Math.abs(cxz) > 0.05) {
            const axisAngle = 0.5 * Math.atan2(2 * cxz, cxx - czz);
            smoothYaw = -axisAngle;
            stretchX = Math.min(1.24, 1.06 / Math.max(0.75, Math.max(Math.abs(Math.cos(axisAngle)), Math.abs(Math.sin(axisAngle)))));
          }
        }
        const hpShare = Math.max(0.15, Math.min(1, w.hp / Math.max(1, w.maxHp)));
        const crumbleY = 0.52 + 0.48 * hpShare;
        TEMP_POS.set(w.x, y, w.z);
        TEMP_QUAT.setFromAxisAngle(UP, smoothYaw);
        TEMP_SCALE.set(stretchX, crumbleY, 1);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        for (const m of dynWallMeshes) m.setMatrixAt(wCount, TEMP_MAT);
        wCount++;
        // Scatter fallen masonry rubble at the base of heavily damaged walls (< 50% HP)
        if (hpShare < 0.5 && rCount < 220) {
          const rScale = 0.55 + (0.5 - hpShare) * 0.85;
          TEMP_POS.set(w.x, y - 0.05, w.z);
          TEMP_QUAT.setFromAxisAngle(UP, smoothYaw + 0.4);
          TEMP_SCALE.set(rScale * 1.05, rScale * 0.72, rScale * 1.18);
          TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
          dynWallRubbleMesh.setMatrixAt(rCount++, TEMP_MAT);
        }
      }
      // Also drop breach rubble where stone gates were shattered
      for (let gi = 0; gi < state.gates.length && rCount < 220; gi++) {
        const g = state.gates[gi]!;
        if (!g.destroyed && g.hp > 0) continue;
        const gy = terrain.heightAt(g.x, g.z);
        TEMP_POS.set(g.x, gy - 0.04, g.z);
        TEMP_QUAT.setFromAxisAngle(UP, g.yawRad);
        TEMP_SCALE.set(1.45, 0.95, 1.35);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        dynWallRubbleMesh.setMatrixAt(rCount++, TEMP_MAT);
      }
      commitPool(dynWallMeshes, wCount);
      commitPool([dynWallRubbleMesh], rCount);
    }

    siegeGear.sync(state);
    fires.sync(state);
    wounded.sync(state);

    // 5. Felled Trees -> Stumps & Saplings (hide mature tree in world batch + render stump/sapling!)
    let stumpCount = 0;
    let saplingCount = 0;
    for (const tr of state.trees) {
      if (tr.state === 'mature') {
        if (hiddenTreeIds.has(tr.id)) {
          hiddenTreeIds.delete(tr.id);
          treeHookBySpecies.get(tr.species)?.setTreeVisible(tr.x, tr.z, true);
        }
        continue;
      }
      if (!hiddenTreeIds.has(tr.id)) {
        hiddenTreeIds.add(tr.id);
        treeHookBySpecies.get(tr.species)?.setTreeVisible(tr.x, tr.z, false);
      }
      const y = terrain.heightAt(tr.x, tr.z);
      TEMP_POS.set(tr.x, y, tr.z);
      TEMP_QUAT.setFromAxisAngle(UP, tr.yawRad);
      if (tr.state === 'stump' && stumpCount < 160) {
        TEMP_SCALE.set(tr.scale * 0.9, tr.scale * 0.9, tr.scale * 0.9);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        for (const m of dynStumpMeshes) m.setMatrixAt(stumpCount, TEMP_MAT);
        stumpCount++;
      } else if (tr.state === 'sapling' && saplingCount < 160) {
        const gScale = 0.55 + Math.min(1, tr.regrowTimerS / 600) * 1.1;
        TEMP_SCALE.set(gScale, gScale, gScale);
        TEMP_MAT.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
        for (const m of dynSaplingMeshes) m.setMatrixAt(saplingCount, TEMP_MAT);
        saplingCount++;
      }
    }
    commitPool(dynStumpMeshes, stumpCount);
    commitPool(dynSaplingMeshes, saplingCount);
  };

  return {
    sync,
    look,
    goodsSpots,
    scaleOf,
    floorOf,
    flagAt,
    dispose() {
      siegeGear.dispose();
      wounded.dispose();
      fires.dispose();
      for (const m of allMeshes) scene.remove(m);
      for (const sm of siteSlots) scene.remove(sm);
      for (const g of disposableGeos) g.dispose();
      scafMat.dispose();
      wallRubbleMat.dispose();
      vinePostMat.dispose();
      vineLeafMat.dispose();
      vineGrapeMat.dispose();
      vineLeafTex.dispose();
      bldContactMat.dispose();
      unitContactMat?.dispose();
    },
  };
}
