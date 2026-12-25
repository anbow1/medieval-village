// Single-height-function 560 x 560 m terrain mesh + height-blended untiled TSL material
// Upgraded with Marchland terrainView.ts realism & mobile performance techniques:
//   - Non-periodic 256x256 tileable fBM RedFormat noise texture sampled twice (37° turn + 1.618x golden scale)
//   - Variance-preserving untiling using actual FLAT_MIP=7 texture mean (instead of broken (a+b)/2)
//   - 3-tier distance scan LOD (near -> 6.3x wide -> FLAT_MIP=7 flat mean) eliminating far shimmer
//   - Drone pasture base + luminance-ratio detail (detailOf) + yellow-spot desaturation
//   - Low / Minimal `cheap` mode skipping normal/ORM array reads & secondary noise/untile samples (~18 vs ~45 reads/px)

import {
  ClampToEdgeWrapping,
  DataTexture,
  FloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardNodeMaterial,
  NearestFilter,
  NoColorSpace,
  PlaneGeometry,
  RGBAFormat,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
  type Node,
  type Texture,
} from 'three/webgpu';
import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  int,
  length,
  max,
  min,
  mix,
  normalMap,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { isHighOrUltra, type QualityPreset } from '../config.ts';
import type { GroundWorksMap } from '../sim/groundWorks.ts';
import type { TerrainField } from '../sim/terrain.ts';
import { buildCloudShadowNode, type PhysicalSkyUniforms } from './sky.ts';
import type { SurfaceLibrary } from './surfaces.ts';

export interface TerrainRenderHandles {
  readonly mesh: Mesh;
  readonly material: MeshStandardNodeMaterial;
  /** R32F height grid texture [gridResolution x gridResolution] shared 1-to-1 with `grassField.ts`. */
  readonly heightTexture: DataTexture;
  /** RGBA8 dynamic ground-works texture [resolution x resolution] shared with `grassField.ts`. */
  readonly groundWorksTexture: DataTexture;
  readonly heightGrid: Float32Array;
  readonly syncGroundWorks: () => void;
  readonly dispose: () => void;
}

const TURN_COS = Math.cos(0.646); // ~37 deg irrational rotation prevents dual-sample repeat alignment
const TURN_SIN = Math.sin(0.646);
const FLAT_MIP = 7;
const FAR_SCALE = 6.3;

/** Tileable periodic value noise for non-repeating terrain fBM texture (Marchland terrainView.ts). */
function hash2(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function tileNoise(x: number, y: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, period, seed);
  const b = hash2(ix + 1, iy, period, seed);
  const c = hash2(ix, iy + 1, period, seed);
  const d = hash2(ix + 1, iy + 1, period, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileFbm(x: number, y: number, period: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += (tileNoise(x * freq, y * freq, period * freq, seed + o * 17) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function buildTiledFbmTexture(sizePx: number): DataTexture {
  const data = new Uint8Array(sizePx * sizePx);
  for (let y = 0; y < sizePx; y++) {
    for (let x = 0; x < sizePx; x++) {
      const n = tileFbm((x / sizePx) * 8, (y / sizePx) * 8, 8, 4, 3);
      data[y * sizePx + x] = Math.min(255, Math.max(0, Math.round((n * 0.5 + 0.5) * 255)));
    }
  }
  const tex = new DataTexture(data, sizePx, sizePx, RedFormat, UnsignedByteType);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function buildTerrainMesh(
  terrain: TerrainField,
  groundWorks: GroundWorksMap,
  surfaces: SurfaceLibrary,
  quality: QualityPreset = 'high',
  skyUniforms?: PhysicalSkyUniforms,
): TerrainRenderHandles {
  const n = terrain.config.gridResolution;
  const meshStep = quality === 'veryLow' ? 4 : quality === 'minimal' ? 2 : 1;
  const segs = Math.max(16, Math.floor((n - 1) / meshStep));
  const size = terrain.config.sizeM;

  const heightGrid = terrain.bakeHeightGrid();

  // Build PlaneGeometry rotated -PI/2 on X: on High/Low maps 1-to-1 to heightGrid;
  // on Minimal (step 2: 39k vs 157k tris) and VeryLow (step 4: 9.8k vs 157k tris) samples exact grid heights.
  const geo = new PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const posAttr = geo.getAttribute('position');
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const ix = Math.max(0, Math.min(n - 1, Math.round((x + terrain.halfSizeM) / terrain.cellSizeM)));
    const iz = Math.max(0, Math.min(n - 1, Math.round((z + terrain.halfSizeM) / terrain.cellSizeM)));
    posAttr.setY(i, heightGrid[iz * n + ix]!);
  }
  posAttr.needsUpdate = true;
  geo.computeVertexNormals();

  const heightTexture = new DataTexture(heightGrid, n, n, RedFormat, FloatType);
  heightTexture.minFilter = NearestFilter;
  heightTexture.magFilter = NearestFilter;
  heightTexture.wrapS = ClampToEdgeWrapping;
  heightTexture.wrapT = ClampToEdgeWrapping;
  heightTexture.generateMipmaps = false;
  heightTexture.needsUpdate = true;

  const groundWorksTexture = new DataTexture(
    groundWorks.data,
    groundWorks.resolution,
    groundWorks.resolution,
    RGBAFormat,
    UnsignedByteType,
  );
  groundWorksTexture.minFilter = LinearFilter;
  groundWorksTexture.magFilter = LinearFilter;
  groundWorksTexture.wrapS = ClampToEdgeWrapping;
  groundWorksTexture.wrapT = ClampToEdgeWrapping;
  groundWorksTexture.generateMipmaps = false;
  groundWorksTexture.needsUpdate = true;

  const scorchTexture = new DataTexture(
    groundWorks.scorchData,
    groundWorks.resolution,
    groundWorks.resolution,
    RedFormat,
    UnsignedByteType,
  );
  scorchTexture.minFilter = LinearFilter;
  scorchTexture.magFilter = LinearFilter;
  scorchTexture.wrapS = ClampToEdgeWrapping;
  scorchTexture.wrapT = ClampToEdgeWrapping;
  scorchTexture.generateMipmaps = false;
  scorchTexture.needsUpdate = true;

  const noiseTex = buildTiledFbmTexture(256);
  const mat = createTerrainMaterial(
    terrain,
    groundWorks,
    groundWorksTexture,
    scorchTexture,
    noiseTex,
    surfaces,
    quality,
    skyUniforms,
  );

  const mesh = new Mesh(geo, mat);
  mesh.name = 'MarchlandTerrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;

  return {
    mesh,
    material: mat,
    heightTexture,
    groundWorksTexture,
    heightGrid,
    syncGroundWorks() {
      groundWorksTexture.needsUpdate = true;
      scorchTexture.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      heightTexture.dispose();
      groundWorksTexture.dispose();
      scorchTexture.dispose();
      noiseTex.dispose();
    },
  };
}

/**
 * The drone pasture is the meadow's base colour: its yellow spots are held back so it stays green, and the blue the
 * photo lost (a third of what living grass reflects) is given back, or the meadow is a dark olive no lawn has.
 */
function pastureGreenOf(pasture: Node<'vec3'>): Node<'vec3'> {
  return vec3(min(pasture.x, pasture.y.mul(0.82)), pasture.y, clamp(pasture.z, pasture.y.mul(0.32), pasture.y.mul(0.58)));
}
const MEADOW_TINT = [1.32, 1.36, 1.3] as const;

/** The meadow's average colour, for what grows on it (the grass blades). Without the photos, their usual green. */
export function meadowMeanNode(groundAlbedo: Texture | null): Node<'vec3'> {
  if (!groundAlbedo) return vec3(0.11, 0.15, 0.06);
  const mean = texture(groundAlbedo, vec2(0.5, 0.5)).depth(int(1)).level(float(FLAT_MIP)).rgb;
  return pastureGreenOf(mean).mul(vec3(...MEADOW_TINT));
}

function createTerrainMaterial(
  terrain: TerrainField,
  groundWorks: GroundWorksMap,
  groundWorksTex: DataTexture,
  scorchTex: DataTexture,
  noiseTex: DataTexture,
  surfaces: SurfaceLibrary,
  quality: QualityPreset,
  skyUniforms?: PhysicalSkyUniforms,
): MeshStandardNodeMaterial {
  const { albedoArray, normalArray, ormArray } = surfaces;
  const ultraCheap = quality === 'veryLow';
  const cheap = quality === 'minimal' || ultraCheap;
  const detailed = isHighOrUltra(quality);
  const mat = new MeshStandardNodeMaterial({
    roughness: 1.0,
    metalness: 0.0,
  });
  mat.name = 'MarchlandTerrainMaterial';

  const wp = positionWorld;
  const xz = wp.xz;
  const camDistM = length(wp.sub(cameraPosition));
  const farFade = smoothstep(float(70.0), float(230.0), camDistM).mul(0.8);
  const veryFarFade = smoothstep(float(280.0), float(520.0), camDistM);
  const detailShare = float(1.0).sub(smoothstep(float(25.0), float(120.0), camDistM)).mul(0.6).add(0.4);

  // Sample dynamic groundWorks RGBA8 (R=dirt yard, G=cobble road, B=farm furrows, A=canopy shade/litter)
  const gwUv = xz.add(vec2(groundWorks.halfSpanM)).div(float(groundWorks.spanM));
  const inGw = gwUv.x
    .greaterThan(0.002)
    .and(gwUv.x.lessThan(0.998))
    .and(gwUv.y.greaterThan(0.002))
    .and(gwUv.y.lessThan(0.998));
  const gwRaw = texture(groundWorksTex, clamp(gwUv, vec2(0.002), vec2(0.998)));
  const gwMask = inGw.select(float(1.0), float(0.0));
  const dirtGw = gwRaw.r.mul(gwMask);
  const cobbleGw = gwRaw.g.mul(gwMask);
  const farmGw = gwRaw.b.mul(gwMask);
  const canopyGw = gwRaw.a.mul(gwMask);

  // Non-periodic tiled fBM noise (sampled twice: straight + 37° turned at 1.618x golden scale)
  const turnedXz = vec2(xz.x.mul(TURN_COS).sub(xz.y.mul(TURN_SIN)), xz.x.mul(TURN_SIN).add(xz.y.mul(TURN_COS)));
  const noiseAt = (sizeM: number, ox: number, oy: number) => {
    const a = texture(noiseTex, xz.div(sizeM).add(vec2(ox, oy))).r;
    if (cheap) return a;
    const b = texture(noiseTex, turnedXz.div(sizeM * 1.618).add(vec2(oy, ox))).r;
    return clamp(a.add(b).sub(1.0).mul(1.35).add(0.5), float(0.0), float(1.0));
  };

  const fineN = noiseAt(19, 0.0, 0.0);
  const coarseN = noiseAt(71, 0.37, 0.11);
  const patchN = ultraCheap ? coarseN : noiseAt(233, 0.71, 0.53);
  const ragged = fineN.mul(0.6).add(coarseN.mul(0.4)).sub(0.5);

  const untileBlend = detailed ? smoothstep(float(0.3), float(0.7), noiseAt(7.3, 0.19, 0.83)) : float(0.5);
  // Variance-preserving spread compensation using ACTUAL texture mipmap mean (FLAT_MIP = 7)
  const untileSpread = untileBlend
    .mul(untileBlend)
    .add(float(1.0).sub(untileBlend).mul(float(1.0).sub(untileBlend)))
    .sqrt()
    .max(0.71);

  const photo = surfaces.photoTerrain;
  const gAlbArr = photo ? photo.albedoArray : albedoArray;
  const gNorArr = photo ? photo.normalArray : normalArray;
  const gOrmArr = photo ? photo.ormArray : ormArray;

  const sampleUntiled = (arr: typeof albedoArray, scaleM: number, layerIdx: number, shift: number) => {
    const uA = xz.div(scaleM).add(vec2(shift, shift * 0.6));
    const a = texture(arr, uA).depth(int(layerIdx)).rgb;
    if (!detailed) return a;
    const uB = turnedXz.div(scaleM * 1.27).add(vec2(0.43 + shift, 0.29));
    const b = texture(arr, uB).depth(int(layerIdx)).rgb;
    const mean = texture(arr, uA).depth(int(layerIdx)).level(float(FLAT_MIP)).rgb;
    return clamp(mix(a, b, untileBlend).sub(mean).div(untileSpread).add(mean), vec3(0.01), vec3(1.0));
  };

  const sampleLod3 = (arr: typeof albedoArray, scaleM: number, layerIdx: number, shift: number) => {
    const near = sampleUntiled(arr, scaleM, layerIdx, shift);
    if (cheap) return near;
    const wide = sampleUntiled(arr, scaleM * FAR_SCALE, layerIdx, shift + 0.31);
    const flat = texture(arr, xz.div(scaleM * FAR_SCALE)).depth(int(layerIdx)).level(float(FLAT_MIP)).rgb;
    return mix(mix(near, wide, farFade), flat, veryFarFade);
  };

  const lumVec = vec3(0.2126, 0.7152, 0.0722);
  const detailRatio = (arr: typeof albedoArray, scaleM: number, layerIdx: number, shift: number) => {
    if (cheap) return vec3(1.0);
    const near = sampleUntiled(arr, scaleM, layerIdx, shift);
    const mean = texture(arr, xz.div(scaleM)).depth(int(layerIdx)).level(float(FLAT_MIP)).rgb;
    const bright = dot(near, lumVec).div(max(dot(mean, lumVec), float(0.02)));
    const tinted = near.div(max(mean, vec3(0.02)));
    return clamp(mix(vec3(bright), tinted, float(0.25)), vec3(0.38), vec3(1.85));
  };

  // Photogrammetry indices: 0=meadow, 1=pasture, 2=dry_grass, 3=forest_floor, 4=farm_soil, 5=mud, 6=rock
  const hillDry = smoothstep(float(2.4), float(7.0), wp.y.add(patchN.sub(0.5).mul(2.8)).add(ragged.mul(1.8)));

  let grassAlb;
  if (photo) {
    // Drone pasture base faded into its mip-7 mean beyond 40 m + yellow-spot desaturation + meadow/dry luminance detail!
    const pastureRaw = sampleUntiled(gAlbArr, 18.0, 1, 0.17);
    const pastureMean = texture(gAlbArr, xz.div(18.0)).depth(int(1)).level(float(FLAT_MIP)).rgb;
    const pastureMix = cheap
      ? pastureRaw
      : mix(pastureMean, pastureRaw, float(1.0).sub(smoothstep(float(12.0), float(42.0), camDistM)).mul(0.5).add(0.06));
    const pastureGreen = pastureGreenOf(pastureMix);
    const meadowDetail = detailRatio(gAlbArr, 2.8, 0, 0.0);
    const dryDetail = detailRatio(gAlbArr, 3.3, 2, 0.19);
    const meadowCol = pastureGreen.mul(mix(vec3(1.0), meadowDetail, detailShare));
    const dryCol = pastureGreen.mul(vec3(1.14, 1.06, 0.78)).mul(mix(vec3(1.0), dryDetail, detailShare));
    grassAlb = mix(meadowCol, dryCol, hillDry);
  } else {
    const meadowNear = sampleLod3(gAlbArr, 2.8, 0, 0.0);
    grassAlb = meadowNear;
  }

  // Broad lush/sere meadow swathes from non-periodic fBM noise
  const lush = smoothstep(float(0.42), float(0.66), ultraCheap ? coarseN : noiseAt(57, 0.13, 0.81));
  const sere = smoothstep(float(0.52), float(0.76), ultraCheap ? fineN : noiseAt(33, 0.63, 0.27));
  const swatheTint = mix(
    mix(vec3(1.0), vec3(0.78, 0.94, 0.68), lush.mul(0.52)),
    vec3(1.18, 1.10, 0.74),
    sere.mul(float(1.0).sub(lush)).mul(0.14),
  );
  const meadowTint = (photo
    ? vec3(...MEADOW_TINT)
    : mix(vec3(0.62, 0.98, 0.44), vec3(0.86, 1.02, 0.48), coarseN)
  ).mul(swatheTint);
  const grassCol = grassAlb.mul(meadowTint);

  const dirtAlb = sampleLod3(gAlbArr, 2.4, photo ? 5 : 1, 0.23);
  const rockAlb = sampleLod3(gAlbArr, 3.4, photo ? 6 : 8, 0.31);
  const litterAlb = sampleLod3(gAlbArr, 2.6, photo ? 3 : 10, 0.11);
  const farmAlb = photo ? sampleLod3(gAlbArr, 2.5, 4, 0.07) : dirtAlb;
  const cobbleAlb = sampleLod3(albedoArray, 2.15, 2, 0.05);

  const dirtCol = dirtAlb.mul(photo ? vec3(0.98, 0.94, 0.88) : vec3(0.94, 0.86, 0.74)).mul(mix(float(0.88), float(1.08), fineN));
  const rutBand = smoothstep(float(0.45), float(0.65), cobbleGw).mul(float(1.0).sub(smoothstep(float(0.76), float(0.92), cobbleGw)));
  const roadCrown = smoothstep(float(0.95), float(1.0), cobbleGw).mul(smoothstep(float(0.45), float(0.75), fineN));
  const cobbleBase = cobbleAlb.mul(vec3(0.92, 0.95, 1.02)).mul(mix(float(0.88), float(1.14), fineN));
  const cobbleCol = mix(cobbleBase.mul(float(1.0).sub(rutBand.mul(0.18))), grassCol.mul(0.82), roadCrown.mul(0.18));
  const rockCol = rockAlb.mul(vec3(0.95, 0.93, 0.89));
  const litterCol = litterAlb.mul(photo ? vec3(0.92, 0.90, 0.85) : vec3(0.72, 0.64, 0.48));

  const furrowWave = sin(xz.x.mul(9.2).add(fineN.mul(0.6))).mul(0.5).add(0.5);
  const farmCol = farmAlb.mul(
    photo
      ? mix(vec3(0.78, 0.74, 0.68), vec3(1.02, 0.96, 0.88), furrowWave)
      : mix(vec3(0.46, 0.39, 0.30), vec3(0.72, 0.61, 0.45), furrowWave),
  );

  // Height- & ragged-noise blended splat weights
  const slope = float(1.0).sub(clamp(normalWorld.y, 0.0, 1.0));
  const rockW = smoothstep(float(0.065), float(0.18), slope.add(ragged.mul(0.04)));
  const litterW = clamp(smoothstep(float(0.28), float(0.72), canopyGw.add(ragged.mul(0.32))).mul(0.92), 0.0, 0.88);
  const cobbleSharp = smoothstep(float(0.22), float(0.68), cobbleGw.add(ragged.mul(0.24)));
  const dirtSharp = smoothstep(float(0.18), float(0.76), dirtGw.add(ragged.mul(0.28)));

  const c1 = mix(grassCol, litterCol, litterW);
  const c2 = mix(c1, dirtCol, dirtSharp);
  const c3 = mix(c2, farmCol, farmGw);
  const c4 = mix(c3, rockCol, clamp(rockW, 0.0, 0.92));
  const dryCol = mix(c4, cobbleCol, cobbleSharp);

  const canopyShade = mix(float(1.0), float(0.68), clamp(canopyGw, 0.0, 1.0));
  const dryShaded = dryCol.mul(canopyShade);

  // Universal wet-silt shoreline band & sandy-gravel shallows
  const waterLevel = terrain.config.river?.waterLevelM ?? terrain.config.lake.waterLevelM;
  const hAboveWater = wp.y.sub(waterLevel);
  const dryRoadKeep = float(1.0).sub(cobbleSharp.mul(0.85));
  const wetSiltMask = float(1.0)
    .sub(smoothstep(float(0.02), float(0.44), abs(hAboveWater.sub(0.10))))
    .mul(dryRoadKeep);
  const lakeBedMask = smoothstep(float(0.06), float(-0.20), hAboveWater);

  const shoreEarth = mix(dryShaded, dirtCol.mul(vec3(0.48, 0.44, 0.37)), wetSiltMask.mul(0.86));
  const lakeBedCol = dirtAlb.mul(vec3(0.88, 0.82, 0.66)).mul(mix(float(0.55), float(1.0), smoothstep(float(-1.2), float(-0.08), hAboveWater)));
  const preScorch = mix(shoreEarth, lakeBedCol, lakeBedMask);

  // Artillery & mortar scorched earth craters (single R8 lookup from dynamic GroundWorks scorchData)
  const scorchW = inGw.select(texture(scorchTex, clamp(gwUv, vec2(0.002), vec2(0.998))).r, float(0.0));
  const craterChar = vec3(0.048, 0.042, 0.036).mul(mix(float(0.82), float(1.18), fineN));
  const baseFinal = mix(preScorch, craterChar, clamp(scorchW.mul(0.92), 0.0, 0.90));

  // Subtle natural darkening outside buildable border blending into distant wooded lowland
  const edgeM = max(abs(wp.x), abs(wp.z));
  const borderFade = smoothstep(float(terrain.halfSizeM - 16), float(terrain.halfSizeM - 2), edgeM);
  const luma = dot(baseFinal, lumVec);
  const borderedCol = mix(baseFinal, mix(baseFinal, vec3(luma), float(0.38)).mul(0.68), borderFade);

  // Damp cart-track ruts & rain puddles (High & Low only)
  const flatGround = float(1.0).sub(smoothstep(float(0.025), float(0.08), slope));
  const aboveWater = smoothstep(float(0.25), float(0.75), hAboveWater);
  const puddleZone = clamp(rutBand.mul(1.15).add(dirtSharp.mul(0.45)), 0.0, 1.0);
  const puddleMask = !cheap
    ? smoothstep(float(0.64), float(0.82), fineN).mul(puddleZone).mul(flatGround).mul(aboveWater)
    : float(0.0);

  const cloudShade = skyUniforms && !ultraCheap ? buildCloudShadowNode(xz, skyUniforms, 0.22) : float(1.0);
  const puddleDarkened = mix(borderedCol, borderedCol.mul(vec3(0.54, 0.56, 0.58)), puddleMask.mul(0.72));
  // Rain: earth and cobbles darken more than grass, the meadow is trodden to mud in patches, water stands in the hollows
  const wet = skyUniforms ? skyUniforms.uWet : float(0.0);
  const bareW = clamp(dirtSharp.add(cobbleSharp).add(farmGw).add(litterW.mul(0.5)), 0.0, 1.0);
  const mudW = smoothstep(float(0.56), float(0.74), fineN.mul(0.55).add(coarseN.mul(0.45)).add(wet.mul(0.08)))
    .mul(wet)
    .mul(float(1.0).sub(cobbleSharp))
    .mul(flatGround)
    .mul(0.5);
  const soaked = mix(puddleDarkened, dirtCol.mul(vec3(0.62, 0.57, 0.5)), mudW).mul(float(1.0).sub(wet.mul(mix(float(0.13), float(0.36), bareW))));
  const rainPool = ultraCheap
    ? float(0.0)
    : smoothstep(float(0.6), float(0.68), fineN.add(wet.mul(0.06)))
        .mul(wet)
        .mul(clamp(bareW.add(mudW), 0.0, 1.0))
        .mul(flatGround)
        .mul(aboveWater);
  const finalCol = mix(soaked, soaked.mul(vec3(0.5, 0.52, 0.55)), rainPool.mul(0.8)).mul(cloudShade);

  mat.colorNode = clamp(finalCol, vec3(0.02), vec3(0.76));

  // On High preset, sample tangent-space normals & ORM maps; on Low/Minimal skip 15 extra texture reads/px for mobile speed!
  if (detailed) {
    const grassNor = texture(gNorArr, xz.div(2.8)).depth(int(0)).rgb;
    const grassOrm = texture(gOrmArr, xz.div(2.8)).depth(int(0));
    const dirtNor = texture(gNorArr, xz.div(2.4)).depth(int(photo ? 5 : 1)).rgb;
    const dirtOrm = texture(gOrmArr, xz.div(2.4)).depth(int(photo ? 5 : 1));
    const cobbleNor = texture(normalArray, xz.div(2.15)).depth(int(2)).rgb;
    const cobbleOrm = texture(ormArray, xz.div(2.15)).depth(int(2));
    const rockNor = texture(gNorArr, xz.div(3.4)).depth(int(photo ? 6 : 8)).rgb;
    const rockOrm = texture(gOrmArr, xz.div(3.4)).depth(int(photo ? 6 : 8));
    const litterNor = texture(gNorArr, xz.div(2.6)).depth(int(photo ? 3 : 10)).rgb;
    const litterOrm = texture(gOrmArr, xz.div(2.6)).depth(int(photo ? 3 : 10));

    const n1 = mix(grassNor, litterNor, litterW);
    const n2 = mix(n1, dirtNor, dirtSharp);
    const n3 = mix(n2, rockNor, clamp(rockW, 0.0, 0.92));
    const dryNor = mix(n3, cobbleNor, cobbleSharp);
    const finalNor = mix(dryNor, vec3(0.5, 0.5, 1.0), max(puddleMask, rainPool).mul(0.92));
    const norScale = float(0.88).mul(float(1.0).sub(farFade.mul(0.72)));
    mat.normalNode = normalMap(finalNor, vec2(norScale, norScale));

    const r1 = mix(grassOrm.g, litterOrm.g, litterW);
    const r2 = mix(r1, dirtOrm.g, dirtSharp);
    const r3 = mix(r2, rockOrm.g, clamp(rockW, 0.0, 0.92));
    const dryRough = mix(r3, cobbleOrm.g, cobbleSharp);
    const shoreRough = mix(dryRough, float(0.42), wetSiltMask.mul(0.85));
    const wetRough = mix(shoreRough, float(0.46), wet.mul(mix(float(0.25), float(0.8), bareW)));
    mat.roughnessNode = clamp(mix(wetRough, float(0.09), max(puddleMask, rainPool)), 0.08, 0.96);

    const a1 = mix(grassOrm.r, litterOrm.r, litterW);
    const a2 = mix(a1, dirtOrm.r, dirtSharp);
    const a3 = mix(a2, rockOrm.r, clamp(rockW, 0.0, 0.92));
    // The scans' occlusion is the dark between single blades and pebbles, half the sky's light on average: a full
    // helping of it blackened every shadow on the ground. A third keeps the grain.
    const scanAo = mix(mix(a3, cobbleOrm.r, cobbleSharp), float(1.0), farFade);
    mat.aoNode = mix(float(1.0), clamp(scanAo, 0.4, 1.0), float(0.35));
  } else {
    const baseRough = mix(float(0.88), float(0.74), cobbleSharp);
    const shoreRough = mix(baseRough, float(0.45), wetSiltMask.mul(0.85));
    const wetRough = mix(shoreRough, float(0.5), wet.mul(mix(float(0.2), float(0.75), bareW)));
    mat.roughnessNode = clamp(mix(wetRough, float(0.12), max(puddleMask, rainPool)), 0.10, 0.95);
  }

  mat.metalnessNode = float(0.0);
  return mat;
}
