// Real vertex-generated Roberts R2 low-discrepancy Bézier grass blades (Marchland PLAYBOOK §5.6).
// Upgraded with all Marchland grassField.ts visual & performance techniques:
//   - 1 shared MeshPhysicalNodeMaterial ({ roughness: 0.9, specularIntensity: 0 }) across all 3 rings (no grazing sky frost!)
//   - InstancedBufferGeometry with compact vec4 tile attribute (zero InstancedMesh 4x4 matrix overhead)
//   - 8-way dihedral tile orientation + Cranley-Patterson toroidal per-tile shift (zero lattice pattern from above)
//   - Proper view-space normalNode (cameraViewMatrix * worldNormal, blended 60% ground-up + 40% faceDirection blade normal)
//   - receivedShadowPositionNode shadow lift (eliminates grainy near-cascade self-shadow acne & CSM cascade seam lines)
//   - Viewport pixel-angular width floor (>= 1.3 px) eliminating sub-pixel TRAA/FXAA shimmer
//   - Altitude cutoff (> 95 m above ground skips grass draw calls cleanly)
//   - 128x128 interactive trampling & cannon blast downwash map (`stamp` / `blow` / `decay`)

import {
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  MeshPhysicalNodeMaterial,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  type Texture,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  cos,
  faceDirection,
  float,
  floor,
  fract,
  int,
  ivec2,
  length,
  max,
  mix,
  mod,
  normalize,
  positionLocal,
  positionWorld,
  select,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { isHighOrUltra, type QualityPreset } from '../config.ts';
import type { GroundWorksMap } from '../sim/groundWorks.ts';
import type { TerrainField } from '../sim/terrain.ts';
import { buildCloudShadowNode, type PhysicalSkyUniforms } from './sky.ts';
import { meadowMeanNode } from './terrainMesh.ts';

/** Roberts R2 2D quasirandom sequence constants (Martin Roberts 2018; any prefix is evenly distributed). */
const R2_G = 1.324717957244746;
const R2_A1 = 1 / R2_G;
const R2_A2 = 1 / (R2_G * R2_G);

const TRAMPLE_N = 128;
const TRAMPLE_CELL_M = 0.45;
const TRAMPLE_SPAN_M = TRAMPLE_N * TRAMPLE_CELL_M;
const ALTITUDE_CUTOFF_M = 95;

interface RingSpec {
  readonly name: string;
  readonly segments: number;
  readonly bladesPerTile: number;
  readonly minRadiusTiles: number;
  readonly maxRadiusTiles: number;
  readonly widthScale: number;
}

export interface GrassFieldHandles {
  readonly meshes: readonly Mesh[];
  readonly totalBlades: number;
  readonly totalTriangles: number;
  readonly update: (
    focusX: number,
    focusZ: number,
    simTimeS: number,
    cameraAltM?: number,
    pixelAngleRad?: number,
    dtS?: number,
  ) => void;
  readonly stamp: (x: number, z: number, radiusM: number, dirX: number, dirZ: number, strength: number) => void;
  readonly blow: (x: number, z: number, radiusM: number, strength: number) => void;
  readonly dispose: () => void;
}

/**
 * Builds one tile geometry containing `bladeCount` R2-ordered tapered Bézier blades
 * (each blade has `segments` stacked quads + pointed tip = `segments * 2 - 1` tris).
 * Per-vertex attributes:
 *   position: (side [-1..+1], t [0..1] along blade height, rank [0..1] in R2 sequence)
 *   aBlade:   (u0 [0..1], v0 [0..1], yawRad, randScale [0.72..1.34])
 */
function buildGrassTileGeometry(tileSizeM: number, bladeCount: number, segments: number): InstancedBufferGeometry {
  const vertsPerBlade = segments * 2 + 1;
  const trisPerBlade = Math.max(1, segments * 2 - 1);

  const positions = new Float32Array(bladeCount * vertsPerBlade * 3);
  const bladeAttr = new Float32Array(bladeCount * vertsPerBlade * 4);
  const indices = new Uint32Array(bladeCount * trisPerBlade * 3);

  let vCursor = 0;
  let iCursor = 0;

  for (let b = 0; b < bladeCount; b++) {
    const rank = (b + 0.5) / bladeCount;
    const u0 = (0.5 + (b + 1) * R2_A1) % 1;
    const v0 = (0.5 + (b + 1) * R2_A2) % 1;
    const h1 = Math.sin(b * 12.9898 + 1.23) * 43758.5453;
    const h2 = Math.sin(b * 78.233 + 4.56) * 43758.5453;
    const jx = (h1 - Math.floor(h1) - 0.5) * 0.12;
    const jz = (h2 - Math.floor(h2) - 0.5) * 0.12;
    const lu = (((u0 + jx) % 1) + 1) % 1;
    const lv = (((v0 + jz) % 1) + 1) % 1;

    const h3 = Math.sin(b * 37.719 + 7.89) * 43758.5453;
    const yaw = (h3 - Math.floor(h3)) * Math.PI * 2;
    const h4 = Math.sin(b * 93.137 + 2.11) * 43758.5453;
    const rScale = 0.72 + (h4 - Math.floor(h4)) * 0.62;

    const baseV = vCursor;
    for (let s = 0; s < segments; s++) {
      const t = s / segments;
      for (const side of [-1, 1]) {
        const p3 = vCursor * 3;
        positions[p3] = side;
        positions[p3 + 1] = t;
        positions[p3 + 2] = rank;
        const p4 = vCursor * 4;
        bladeAttr[p4] = lu;
        bladeAttr[p4 + 1] = lv;
        bladeAttr[p4 + 2] = yaw;
        bladeAttr[p4 + 3] = rScale;
        vCursor++;
      }
    }
    const p3 = vCursor * 3;
    positions[p3] = 0;
    positions[p3 + 1] = 1;
    positions[p3 + 2] = rank;
    const p4 = vCursor * 4;
    bladeAttr[p4] = lu;
    bladeAttr[p4 + 1] = lv;
    bladeAttr[p4 + 2] = yaw;
    bladeAttr[p4 + 3] = rScale;
    vCursor++;

    for (let s = 0; s < segments - 1; s++) {
      const r0 = baseV + s * 2;
      const r1 = r0 + 2;
      indices[iCursor++] = r0;
      indices[iCursor++] = r0 + 1;
      indices[iCursor++] = r1 + 1;
      indices[iCursor++] = r0;
      indices[iCursor++] = r1 + 1;
      indices[iCursor++] = r1;
    }
    const lastRung = baseV + (segments - 1) * 2;
    const tip = baseV + segments * 2;
    indices[iCursor++] = lastRung;
    indices[iCursor++] = lastRung + 1;
    indices[iCursor++] = tip;
  }

  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('aBlade', new Float32BufferAttribute(bladeAttr, 4));
  geo.setIndex(Array.from(indices));
  geo.computeBoundingSphere();
  if (geo.boundingSphere) geo.boundingSphere.radius = tileSizeM * 2;
  return geo;
}

/** Collects tile offsets `(tx, tz)` belonging to an annular ring `[minRadiusTiles, maxRadiusTiles)`. */
function buildRingTileOffsets(minRadiusTiles: number, maxRadiusTiles: number): [number, number][] {
  const out: [number, number][] = [];
  const rCeil = Math.ceil(maxRadiusTiles);
  for (let tz = -rCeil; tz <= rCeil; tz++) {
    for (let tx = -rCeil; tx <= rCeil; tx++) {
      const d = Math.hypot(tx, tz);
      if (d >= minRadiusTiles && d < maxRadiusTiles) {
        out.push([tx, tz]);
      }
    }
  }
  return out;
}

/**
 * Builds the 3-ring Roberts R2 Bézier grass field sharing 1 material, exact R32F height grid,
 * `GroundWorksMap` RGBA8 cover texture, and a 128×128 interactive trampling/blast map.
 */
export function buildGrassField(
  terrain: TerrainField,
  groundWorks: GroundWorksMap,
  heightTexture: DataTexture,
  groundWorksTexture: DataTexture,
  quality: QualityPreset,
  skyUniforms?: PhysicalSkyUniforms,
  groundAlbedo: Texture | null = null,
): GrassFieldHandles {
  if (quality === 'minimal' || quality === 'veryLow') {
    return {
      meshes: [],
      totalBlades: 0,
      totalTriangles: 0,
      update: () => undefined,
      stamp: () => undefined,
      blow: () => undefined,
      dispose: () => undefined,
    };
  }
  const tileSizeM = 3.2;
  const isHigh = isHighOrUltra(quality);
  const isUltra = quality === 'ultra';
  const fieldRadiusM = isUltra ? 66 : 46;

  const ringSpecs: readonly RingSpec[] = [
    {
      name: 'GrassRing0_Near',
      segments: 3,
      bladesPerTile: isUltra ? 900 : isHigh ? 560 : 210,
      minRadiusTiles: 0,
      maxRadiusTiles: isUltra ? 5.2 : 3.8,
      widthScale: 0.90,
    },
    {
      name: 'GrassRing1_Mid',
      segments: 2,
      bladesPerTile: isUltra ? 370 : isHigh ? 230 : 84,
      minRadiusTiles: isUltra ? 5.2 : 3.8,
      maxRadiusTiles: isUltra ? 11 : 7.8,
      widthScale: 1.28,
    },
    {
      name: 'GrassRing2_Far',
      segments: 1,
      bladesPerTile: isUltra ? 150 : isHigh ? 96 : 34,
      minRadiusTiles: isUltra ? 11 : 7.8,
      maxRadiusTiles: isUltra ? 17.6 : 12.2,
      widthScale: 1.72,
    },
  ];

  // 128x128 interactive trampling & cannon blast downwash map (RG = push XZ centered at 128, B = flatten, A = thrash)
  const trampleBytes = new Uint8Array(TRAMPLE_N * TRAMPLE_N * 4);
  for (let i = 0; i < trampleBytes.length; i += 4) {
    trampleBytes[i] = 128;
    trampleBytes[i + 1] = 128;
    trampleBytes[i + 2] = 0;
    trampleBytes[i + 3] = 0;
  }
  const trampleTex = new DataTexture(trampleBytes, TRAMPLE_N, TRAMPLE_N, RGBAFormat, UnsignedByteType);
  trampleTex.minFilter = LinearFilter;
  trampleTex.magFilter = LinearFilter;
  trampleTex.needsUpdate = true;
  let trampleDirty = false;
  let trampleX = 0;
  let trampleZ = 0;

  const uFocusXZ = uniform(new Vector2(0, 0));
  const uWindTimeS = uniform(0.0);
  const uPixelAngle = uniform(0.0012);
  const uTrampleOrigin = uniform(new Vector2(0, 0));

  const gridN = terrain.config.gridResolution;
  const halfWorld = terrain.halfSizeM;
  const cellSize = terrain.cellSizeM;
  const gwHalf = groundWorks.halfSpanM;
  const gwSpan = groundWorks.spanM;
  const waterLevel = terrain.config.lake.waterLevelM;

  // Single shared MeshPhysicalNodeMaterial across all 3 rings (specularIntensity = 0 kills grazing sky Fresnel frost!)
  const mat = new MeshPhysicalNodeMaterial({
    roughness: 0.9,
    metalness: 0.0,
    specularIntensity: 0.0,
    side: DoubleSide,
  });
  mat.name = 'MarchlandGrassMat_Shared';

  const aTileInfo = attribute('aTileInfo', 'vec4'); // (tileOffX, tileOffZ, unused, widthScale)
  const aBlade = attribute('aBlade', 'vec4'); // (u0, v0, yaw, randScale)
  const side = positionLocal.x;
  const t = positionLocal.y;
  const rank = positionLocal.z;

  // World tile anchor snapped to tileSizeM grid -> zero swimming as camera moves
  const snapFocus = floor(uFocusXZ.div(float(tileSizeM))).mul(float(tileSizeM));
  const tileOrigin = snapFocus.add(aTileInfo.xy.mul(float(tileSizeM)));
  const tileId = floor(tileOrigin.div(float(tileSizeM)).add(0.5));

  // 8-way dihedral orientation + Cranley-Patterson toroidal per-tile shift (zero lattice pattern from above!)
  const orientHash = fract(sin(tileId.x.mul(12.9898).add(tileId.y.mul(78.233))).mul(43758.5453));
  const orientCode = floor(orientHash.mul(8.0));
  const swapXY = mod(orientCode, float(2.0)).greaterThanEqual(float(1.0));
  const q1 = select(swapXY, aBlade.yx, aBlade.xy);
  const mx = mod(floor(orientCode.div(float(2.0))), float(2.0));
  const mz = floor(orientCode.div(float(4.0)));
  const qm = vec2(mix(q1.x, float(1.0).sub(q1.x), mx), mix(q1.y, float(1.0).sub(q1.y), mz));
  const cpShift = vec2(
    fract(sin(tileId.x.mul(39.346).add(tileId.y.mul(11.135))).mul(43758.5453)),
    fract(sin(tileId.x.mul(73.156).add(tileId.y.mul(52.235)).add(5.1)).mul(43758.5453)),
  );
  const qTile = fract(qm.add(cpShift));
  const rootXZ = tileOrigin.add(qTile.mul(float(tileSizeM)));

  // Exact terrain height lookup via R32F textureLoad + PlaneGeometry diagonal split (fx + fz <= 1)
  const maxIdx = float(gridN - 2);
  const gx = clamp(rootXZ.x.add(float(halfWorld)).div(float(cellSize)), float(0.0), maxIdx);
  const gz = clamp(rootXZ.y.add(float(halfWorld)).div(float(cellSize)), float(0.0), maxIdx);
  const ix = int(floor(gx));
  const iz = int(floor(gz));
  const fx = fract(gx);
  const fz = fract(gz);

  const h00 = texture(heightTexture).load(ivec2(ix, iz)).r;
  const h10 = texture(heightTexture).load(ivec2(ix.add(int(1)), iz)).r;
  const h01 = texture(heightTexture).load(ivec2(ix, iz.add(int(1)))).r;
  const h11 = texture(heightTexture).load(ivec2(ix.add(int(1)), iz.add(int(1)))).r;

  const triA = h00.add(fx.mul(h10.sub(h00))).add(fz.mul(h01.sub(h00)));
  const triB = h11.add(float(1.0).sub(fx).mul(h01.sub(h11))).add(float(1.0).sub(fz).mul(h10.sub(h11)));
  const groundY = select(fx.add(fz).lessThanEqual(float(1.0)), triA, triB);

  const dHx = h10.sub(h00).div(float(cellSize));
  const dHz = h01.sub(h00).div(float(cellSize));
  const slopeSq = dHx.mul(dHx).add(dHz.mul(dHz));
  const slopeKeep = float(1.0).sub(smoothstep(float(0.08), float(0.24), slopeSq));

  // Sample dynamic groundWorks RGBA8 at vertex stage with explicit .level(0)
  const gwUv = clamp(rootXZ.add(vec2(gwHalf)).div(float(gwSpan)), vec2(0.002), vec2(0.998));
  const inGw = rootXZ.x
    .greaterThan(float(-gwHalf + 0.5))
    .and(rootXZ.x.lessThan(float(gwHalf - 0.5)))
    .and(rootXZ.y.greaterThan(float(-gwHalf + 0.5)))
    .and(rootXZ.y.lessThan(float(gwHalf - 0.5)));
  const gw = texture(groundWorksTexture, gwUv).level(float(0.0));
  const dirtW = inGw.select(gw.r, float(0.0));
  const cobbleW = inGw.select(gw.g, float(0.0));
  const farmW = inGw.select(gw.b, float(0.0));
  const canopyW = inGw.select(gw.a, float(0.0));

  const dryKeep = smoothstep(float(waterLevel + 0.14), float(waterLevel + 0.36), groundY);
  const roadClear = float(1.0).sub(smoothstep(float(0.06), float(0.26), cobbleW));
  const farmClear = float(1.0).sub(smoothstep(float(0.05), float(0.22), farmW));
  const dirtClear = float(1.0).sub(smoothstep(float(0.14), float(0.54), dirtW));
  const canopyClear = float(1.0).sub(canopyW.mul(0.55));

  // Organic two-sine clump field breaks up uniform lawn look
  const clump = sin(rootXZ.x.mul(0.42).add(sin(rootXZ.y.mul(0.37)).mul(1.6)))
    .mul(cos(rootXZ.y.mul(0.48).sub(rootXZ.x.mul(0.29))))
    .mul(0.5)
    .add(0.5);

  const distM = length(rootXZ.sub(uFocusXZ));
  const camDistM = length(rootXZ.sub(cameraPosition.xz));
  const farFrac = smoothstep(float(fieldRadiusM * 0.35), float(fieldRadiusM * 0.95), distM);
  const distFade = float(1.0).sub(smoothstep(float(fieldRadiusM * 0.72), float(fieldRadiusM), distM));
  const densityMask = dryKeep.mul(roadClear).mul(farmClear).mul(dirtClear).mul(canopyClear).mul(slopeKeep);
  const keepFrac = clamp(densityMask.mul(distFade).mul(float(0.68).add(clump.mul(0.45))), float(0.0), float(1.0));
  const rankScale = smoothstep(rank.sub(0.02), rank.add(0.14), keepFrac);

  // Sample 128x128 trampling & cannon blast map
  const trUv = rootXZ.sub(uTrampleOrigin).div(float(TRAMPLE_SPAN_M)).add(0.5);
  const inTrample = trUv.x.greaterThan(0.01).and(trUv.x.lessThan(0.99)).and(trUv.y.greaterThan(0.01)).and(trUv.y.lessThan(0.99));
  const trRaw = texture(trampleTex, clamp(trUv, vec2(0.01), vec2(0.99))).level(float(0.0));
  const trBend = inTrample.select(trRaw.xy.mul(2.0).sub(1.0), vec2(0.0, 0.0));
  const trFlat = inTrample.select(trRaw.z, float(0.0));
  const trThrash = inTrample.select(trRaw.w, float(0.0));

  // Shoreline sedge grows slightly taller near damp lake bank; far blades shorten into ground
  const nearShore = smoothstep(float(waterLevel + 0.95), float(waterLevel + 0.25), groundY).mul(dryKeep);
  const baseHeight = float(0.19)
    .add(clump.mul(0.14))
    .add(nearShore.mul(0.15))
    .mul(aBlade.w)
    .mul(rankScale)
    .mul(float(1.0).sub(farFrac.mul(0.42)))
    .mul(float(1.0).sub(trFlat.mul(0.6)));

  // Widen surviving blades by 1/sqrt(keep) AND enforce >= 1.3 px viewport width floor to kill TRAA/FXAA shimmer!
  const widthComp = clamp(float(1.0).div(sqrt(max(keepFrac, float(0.18)))), float(1.0), float(1.9));
  const baseHalfW = max(float(0.024).mul(aTileInfo.w).mul(widthComp), uPixelAngle.mul(camDistM).mul(0.65));
  const halfWidth = baseHalfW.mul(float(1.0).sub(t.mul(0.86))).mul(rankScale);

  // Travelling wind gust waves + blast thrash bending quadratic Bézier blade smoothly
  const yaw = aBlade.z.add(orientCode.mul(0.785398));
  const faceDirX = cos(yaw);
  const faceDirZ = sin(yaw);
  const sideDirX = faceDirZ.negate();
  const sideDirZ = faceDirX;

  const gustPhase = rootXZ.x.mul(0.18).add(rootXZ.y.mul(0.13)).sub(uWindTimeS.mul(1.85));
  const gust = sin(gustPhase).mul(0.5).add(0.5).mul(sin(gustPhase.mul(0.43).add(1.1)).mul(0.5).add(0.5));
  const windBend = float(0.08).add(gust.mul(0.19)).mul(baseHeight);
  const blastPulse = sin(uWindTimeS.mul(19.0).add(aBlade.z.mul(6.0))).mul(trThrash.mul(0.45)).add(1.25);

  const staticLean = baseHeight.mul(0.56);
  const bendT = t.mul(t);
  const archX = faceDirX.mul(staticLean).add(float(0.86).mul(windBend)).add(trBend.x.mul(baseHeight).mul(blastPulse)).mul(bendT);
  const archZ = faceDirZ.mul(staticLean).add(float(0.51).mul(windBend)).add(trBend.y.mul(baseHeight).mul(blastPulse)).mul(bendT);
  const archY = baseHeight.mul(t).mul(float(1.0).sub(t.mul(0.28)));

  const worldX = rootXZ.x.add(archX).add(sideDirX.mul(side).mul(halfWidth));
  const worldY = groundY.sub(float(0.03)).add(archY);
  const worldZ = rootXZ.y.add(archZ).add(sideDirZ.mul(side).mul(halfWidth));

  mat.positionNode = vec3(worldX, worldY, worldZ);

  // Lift shadow lookup above the blade root to eliminate grainy self-shadowing & CSM cascade split seams (Marchland grassField.ts:324)
  const shadowLift = length(positionWorld.xz.sub(cameraPosition.xz)).mul(0.004).add(0.3);
  mat.receivedShadowPositionNode = positionWorld.add(vec3(0.0, shadowLift, 0.0));

  // Proper VIEW-SPACE shading normal: 60% ground-up + 40% faceDirection-flipped blade normal, transformed by cameraViewMatrix!
  const bladeWorldN = varying(normalize(vec3(faceDirX.mul(0.62), float(0.78), faceDirZ.mul(0.62))), 'vGrassBladeN');
  const nWorld = normalize(vec3(0.0, 1.0, 0.0).mul(0.6).add(bladeWorldN.mul(faceDirection).mul(0.4)));
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(nWorld, float(0.0))).xyz);

  // A blade takes the colour of the meadow under it: dark at the root, a little lighter and drier at the tip. With
  // colours of their own the blades stood out one by one as bright dots on dark ground; the far ones now melt into it.
  const macroCol = sin(rootXZ.x.mul(0.043).add(sin(rootXZ.y.mul(0.039)).mul(2.1)))
    .mul(sin(rootXZ.y.mul(0.051).sub(rootXZ.x.mul(0.034))))
    .mul(0.5)
    .add(0.5);
  const ground = meadowMeanNode(groundAlbedo);
  const tipGreen = ground.mul(mix(vec3(1.22, 1.44, 1.1), vec3(1.5, 1.52, 1.12), macroCol));
  const tipDry = ground.mul(vec3(1.75, 1.5, 1.2));
  const nearTip = mix(tipGreen, tipDry, clamp(aBlade.w.sub(0.84).mul(0.85), float(0.0), float(0.45)));
  const bladeTip = mix(nearTip, ground.mul(1.08), farFrac.mul(0.8));
  // From high up a blade is less than a pixel: it may only be the meadow's colour then, or the picture is speckled.
  const eyeM = length(vec3(rootXZ.x, groundY, rootXZ.y).sub(cameraPosition));
  const tooSmall = smoothstep(float(26.0), float(80.0), eyeM);
  const rootTint = ground.mul(mix(float(0.66), float(0.95), smoothstep(float(9.0), float(32.0), eyeM)));
  const rootBlend = mix(sqrt(clamp(t, float(0.0), float(1.0))), float(1.0), farFrac.mul(0.75));
  const shadeCanopy = mix(float(1.0), float(0.68), canopyW);
  const cloudShade = skyUniforms ? buildCloudShadowNode(rootXZ, skyUniforms, 0.20) : float(1.0);
  const bladeCol = mix(mix(rootTint, bladeTip, rootBlend), ground, tooSmall).mul(shadeCanopy).mul(cloudShade).mul(skyUniforms ? float(1.0).sub(skyUniforms.uWet.mul(0.13)) : float(1.0));
  mat.colorNode = varying(bladeCol, 'vGrassCol');
  mat.aoNode = varying(float(1.0).sub(canopyW.mul(0.45)), 'vGrassAo');

  const meshes: Mesh[] = [];
  const geometries: InstancedBufferGeometry[] = [];
  let totalBlades = 0;
  let totalTriangles = 0;

  for (const spec of ringSpecs) {
    const offsets = buildRingTileOffsets(spec.minRadiusTiles, spec.maxRadiusTiles);
    const geo = buildGrassTileGeometry(tileSizeM, spec.bladesPerTile, spec.segments);
    const infoArr = new Float32Array(offsets.length * 4);
    for (let i = 0; i < offsets.length; i++) {
      infoArr[i * 4] = offsets[i]![0];
      infoArr[i * 4 + 1] = offsets[i]![1];
      infoArr[i * 4 + 2] = 0;
      infoArr[i * 4 + 3] = spec.widthScale;
    }
    geo.setAttribute('aTileInfo', new InstancedBufferAttribute(infoArr, 4));
    geo.instanceCount = offsets.length;

    const mesh = new Mesh(geo, mat);
    mesh.name = spec.name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    meshes.push(mesh);
    geometries.push(geo);

    const ringBlades = offsets.length * spec.bladesPerTile;
    totalBlades += ringBlades;
    totalTriangles += ringBlades * Math.max(1, spec.segments * 2 - 1);
  }

  let decayAccum = 0;

  const stamp = (x: number, z: number, radiusM: number, dirX: number, dirZ: number, strength: number): void => {
    const cx = (x - trampleX) / TRAMPLE_CELL_M + TRAMPLE_N / 2;
    const cz = (z - trampleZ) / TRAMPLE_CELL_M + TRAMPLE_N / 2;
    const r = radiusM / TRAMPLE_CELL_M;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(TRAMPLE_N - 1, Math.ceil(cx + r));
    const z0 = Math.max(0, Math.floor(cz - r));
    const z1 = Math.min(TRAMPLE_N - 1, Math.ceil(cz + r));
    if (x0 > x1 || z0 > z1) return;
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / dLen;
    const nz = dirZ / dLen;
    for (let gzIdx = z0; gzIdx <= z1; gzIdx++) {
      for (let gxIdx = x0; gxIdx <= x1; gxIdx++) {
        const d = Math.hypot(gxIdx - cx, gzIdx - cz) / Math.max(0.5, r);
        if (d >= 1) continue;
        const w = (1 - d * d) * Math.min(1, strength);
        const o = (gzIdx * TRAMPLE_N + gxIdx) * 4;
        const curX = (trampleBytes[o]! - 128) / 127;
        const curZ = (trampleBytes[o + 1]! - 128) / 127;
        const nextX = Math.max(-1, Math.min(1, curX + (nx - curX) * w));
        const nextZ = Math.max(-1, Math.min(1, curZ + (nz - curZ) * w));
        trampleBytes[o] = Math.round(nextX * 127 + 128);
        trampleBytes[o + 1] = Math.round(nextZ * 127 + 128);
        trampleBytes[o + 2] = Math.min(255, Math.max(trampleBytes[o + 2]!, Math.round(w * 215)));
      }
    }
    trampleDirty = true;
  };

  const blow = (x: number, z: number, radiusM: number, strength: number): void => {
    const cx = (x - trampleX) / TRAMPLE_CELL_M + TRAMPLE_N / 2;
    const cz = (z - trampleZ) / TRAMPLE_CELL_M + TRAMPLE_N / 2;
    const r = radiusM / TRAMPLE_CELL_M;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(TRAMPLE_N - 1, Math.ceil(cx + r));
    const z0 = Math.max(0, Math.floor(cz - r));
    const z1 = Math.min(TRAMPLE_N - 1, Math.ceil(cz + r));
    if (x0 > x1 || z0 > z1) return;
    for (let gzIdx = z0; gzIdx <= z1; gzIdx++) {
      for (let gxIdx = x0; gxIdx <= x1; gxIdx++) {
        const dx = gxIdx - cx;
        const dz = gzIdx - cz;
        const d = Math.hypot(dx, dz) / Math.max(0.5, r);
        if (d >= 1) continue;
        const w = (1 - d) * Math.min(1, strength);
        const dl = Math.hypot(dx, dz) || 1;
        const o = (gzIdx * TRAMPLE_N + gxIdx) * 4;
        trampleBytes[o] = Math.round(Math.max(-1, Math.min(1, (dx / dl) * w)) * 127 + 128);
        trampleBytes[o + 1] = Math.round(Math.max(-1, Math.min(1, (dz / dl) * w)) * 127 + 128);
        trampleBytes[o + 2] = Math.min(255, Math.max(trampleBytes[o + 2]!, Math.round(w * 190)));
        trampleBytes[o + 3] = Math.min(255, Math.max(trampleBytes[o + 3]!, Math.round(w * 255)));
      }
    }
    trampleDirty = true;
  };

  return {
    meshes,
    totalBlades,
    totalTriangles,
    update(focusX: number, focusZ: number, simTimeS: number, cameraAltM = 20, pixelAngleRad = 0.0012, dtS = 0.016) {
      const visible = cameraAltM < ALTITUDE_CUTOFF_M;
      for (const m of meshes) m.visible = visible;
      if (!visible) return;
      uFocusXZ.value.set(focusX, focusZ);
      uWindTimeS.value = simTimeS;
      uPixelAngle.value = pixelAngleRad;

      // Recenter trampling window if focus moves > 16 m away
      if (Math.hypot(focusX - trampleX, focusZ - trampleZ) > 16) {
        trampleX = Math.round(focusX / TRAMPLE_CELL_M) * TRAMPLE_CELL_M;
        trampleZ = Math.round(focusZ / TRAMPLE_CELL_M) * TRAMPLE_CELL_M;
        uTrampleOrigin.value.set(trampleX, trampleZ);
        for (let i = 0; i < trampleBytes.length; i += 4) {
          trampleBytes[i] = 128;
          trampleBytes[i + 1] = 128;
          trampleBytes[i + 2] = 0;
          trampleBytes[i + 3] = 0;
        }
        trampleDirty = true;
      }

      // Smooth recovery of flattened grass & blast thrash (~6 Hz decay)
      decayAccum += dtS;
      if (decayAccum >= 0.16) {
        decayAccum = 0;
        let anyActive = false;
        for (let i = 0; i < trampleBytes.length; i += 4) {
          const rx = trampleBytes[i]!;
          const rz = trampleBytes[i + 1]!;
          const fl = trampleBytes[i + 2]!;
          const th = trampleBytes[i + 3]!;
          if (rx !== 128 || rz !== 128 || fl !== 0 || th !== 0) {
            trampleBytes[i] = rx > 128 ? Math.max(128, rx - 3) : Math.min(128, rx + 3);
            trampleBytes[i + 1] = rz > 128 ? Math.max(128, rz - 3) : Math.min(128, rz + 3);
            trampleBytes[i + 2] = Math.max(0, fl - 5);
            trampleBytes[i + 3] = Math.max(0, th - 28);
            anyActive = true;
          }
        }
        if (anyActive) trampleDirty = true;
      }
      if (trampleDirty) {
        trampleTex.needsUpdate = true;
        trampleDirty = false;
      }
    },
    stamp,
    blow,
    dispose() {
      for (const g of geometries) g.dispose();
      mat.dispose();
      trampleTex.dispose();
    },
  };
}
