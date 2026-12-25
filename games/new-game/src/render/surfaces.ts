// Stage 2 shared KTX2 surface library (12 layers -> 3 CompressedArrayTextures: albedo, normal, orm).
// Stays well within the WebGPU 16-texture-per-stage limit while giving buildings and ground real
// Poly Haven CC0 photogrammetry albedo, normal, roughness, and AO maps.

import {
  CompressedArrayTexture,
  DataArrayTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardNodeMaterial,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  dot,
  float,
  floor,
  fract,
  int,
  mix,
  normalMap,
  normalWorld,
  positionLocal,
  positionWorld,
  round,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl';
import { isHighOrUltra, type QualityPreset } from '../config.ts';
import type { AssetLoader, ByteProgressTracker } from './assetLoader.ts';
import { buildCloudShadowNode, type PhysicalSkyUniforms } from './sky.ts';

export const SURFACE_LAYERS = [
  'grass',    // 0: forrest_ground_01
  'dirt',     // 1: brown_mud_03
  'cobble',   // 2: cobblestone_02
  'plaster',  // 3: clay_plaster
  'beam',     // 4: dark_wood
  'boards',   // 5: oak_wood_planks
  'thatch',   // 6: reed_roof_04
  'shingles', // 7: roof_slates_02
  'rubble',   // 8: medieval_blocks_03
  'ashlar',   // 9: castle_brick_02_white
  'bark',     // 10: jolcham_oak_bark_01
  'linen',    // 11: rough_linen
] as const;

export type SurfaceLayerName = (typeof SURFACE_LAYERS)[number];

/** 7 Poly Haven photogrammetry terrain biomes + 2 Era 3 architectural surfaces (brick, slate) imported from anbow1/marchland. */
export const PHOTO_TERRAIN_LAYERS = [
  'meadow',       // 0
  'pasture',      // 1
  'dry_grass',    // 2
  'forest_floor', // 3
  'farm_soil',    // 4
  'mud',          // 5
  'rock',         // 6
  'brick',        // 7 (Era 3 red brick facade)
  'slate',        // 8 (Era 3 dark slate roof)
] as const;

export interface PhotoTerrainArrays {
  readonly albedoArray: DataArrayTexture;
  readonly normalArray: DataArrayTexture;
  readonly ormArray: DataArrayTexture;
  dispose(): void;
}

export interface SurfaceLibrary {
  readonly albedoArray: CompressedArrayTexture | DataArrayTexture;
  readonly normalArray: CompressedArrayTexture | DataArrayTexture;
  readonly ormArray: CompressedArrayTexture | DataArrayTexture;
  readonly photoTerrain: PhotoTerrainArrays | null;
  readonly buildingMaterial: MeshStandardNodeMaterial;
  /** Shared instanced building material reading per-instance `aEra` (1=Medieval, 2=Early Modern, 3=19th Century) for ERA_LOOK! */
  readonly instancedBuildingMaterial: MeshStandardNodeMaterial;
  /** Course-by-course shader-clipped material for buildings under construction (`object.userData.cutY`). */
  readonly siteBuildingMaterial: MeshStandardNodeMaterial;
  readonly groundMaterial: MeshStandardNodeMaterial;
  /** Frees JS-heap copies of uploaded GPU texture arrays after warmUp() (~67–226 MB reclaimed on mobile/iPad). */
  releaseCpuCopies(): void;
  dispose(): void;
}

/** Packs 7 photogrammetry JPEG texture sets into 3 GPU DataArrayTextures (512px High, 256px Low; skipped on Minimal). */
async function loadPhotoTerrainArrays(anisotropy: number, size: number): Promise<PhotoTerrainArrays | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const depth = PHOTO_TERRAIN_LAYERS.length;

  const loadImage = (url: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load ${url}`));
      img.src = url;
    });

  const buildArray = async (file: 'color.jpg' | 'normal.jpg' | 'orm.jpg', srgb: boolean): Promise<DataArrayTexture> => {
    const imgs = await Promise.all(
      PHOTO_TERRAIN_LAYERS.map((name) => loadImage(`assets/marchland/photo/${name}/${file}`)),
    );
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('2D canvas unavailable');
    const sliceBytes = size * size * 4;
    const data = new Uint8Array(sliceBytes * depth);
    for (let z = 0; z < depth; z++) {
      ctx.drawImage(imgs[z]!, 0, 0, size, size);
      const px = ctx.getImageData(0, 0, size, size).data;
      data.set(px, z * sliceBytes);
    }
    const arr = new DataArrayTexture(data, size, size, depth);
    arr.format = RGBAFormat;
    arr.type = UnsignedByteType;
    arr.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    arr.wrapS = RepeatWrapping;
    arr.wrapT = RepeatWrapping;
    arr.minFilter = LinearMipmapLinearFilter;
    arr.magFilter = LinearFilter;
    arr.generateMipmaps = true;
    arr.anisotropy = anisotropy;
    arr.needsUpdate = true;
    return arr;
  };

  try {
    const [albedoArray, normalArray, ormArray] = await Promise.all([
      buildArray('color.jpg', true),
      buildArray('normal.jpg', false),
      buildArray('orm.jpg', false),
    ]);
    return {
      albedoArray,
      normalArray,
      ormArray,
      dispose() {
        albedoArray.dispose();
        normalArray.dispose();
        ormArray.dispose();
      },
    };
  } catch {
    return null;
  }
}

function dropTextureCpuCopy(tex: CompressedArrayTexture | DataArrayTexture | null | undefined): void {
  if (!tex) return;
  const img = tex.image as { data?: unknown } | undefined;
  if (img && 'data' in img) img.data = null;
  if (Array.isArray(tex.mipmaps)) {
    for (const m of tex.mipmaps as Array<{ data?: unknown }>) {
      if (m && 'data' in m) m.data = null;
    }
  }
}

/**
 * Loads the 12-layer KTX2 surface library into 3 GPU texture arrays and compiles the shared
 * TSL building material (UV0 box-projected, UV1.x = layer/15, 1-UV1.y = iron metal flag, COLOR_0 = Cycles AO),
 * instanced Era-look building material (per-instance `aEra` shifting L4/L5 roofs & facades with zero extra RAM),
 * course-by-course construction site clipping material, photogrammetry terrain PBR arrays,
 * and dual-scale medieval village ground material.
 */
export async function loadSurfaceLibrary(
  loader: AssetLoader,
  anisotropy: number,
  tracker?: ByteProgressTracker,
  quality: QualityPreset = 'high',
  skyUniforms?: PhysicalSkyUniforms,
): Promise<SurfaceLibrary> {
  const albedoUrls = SURFACE_LAYERS.map((id) => `assets/surfaces/${id}_albedo.ktx2`);
  const normalUrls = SURFACE_LAYERS.map((id) => `assets/surfaces/${id}_normal.ktx2`);
  const ormUrls = SURFACE_LAYERS.map((id) => `assets/surfaces/${id}_orm.ktx2`);

  // Drop mip 0 on Low/Minimal (512px) and mips 0+1 on VeryLow (256px -> 16x smaller VRAM with zero extra files).
  const skipMips = isHighOrUltra(quality) ? 0 : quality === 'veryLow' ? 2 : 1;
  const isMinimalOrLower = quality === 'minimal' || quality === 'veryLow';
  const cheapSurface = quality === 'veryLow';

  // On `minimal` / `veryLow`, skip DataArrayTexture photoTerrain (avoids broken gl.generateMipmap(TEXTURE_2D_ARRAY)
  // on Android 7 Mali-T760 / Adreno 510 drivers, saves 22 MB VRAM & uses pre-mipmapped KTX2 terrain arrays).
  // On `low`, pack photoTerrain at 256x256 (5.5 MB VRAM instead of 22 MB) for smooth 3 GB tablet play.
  const photoPromise = isMinimalOrLower
    ? Promise.resolve(null)
    : loadPhotoTerrainArrays(anisotropy, quality === 'low' ? 256 : 512);

  const [albedoArray, normalArray, ormArray, photoTerrain] = await Promise.all([
    loader.loadKtx2Array(albedoUrls, true, anisotropy, tracker, skipMips),
    loader.loadKtx2Array(normalUrls, false, anisotropy, tracker, skipMips),
    loader.loadKtx2Array(ormUrls, false, anisotropy, tracker, skipMips),
    photoPromise,
  ]);

  const buildingMaterial = createBuildingSurfaceMaterial(albedoArray, normalArray, ormArray, 'static', skyUniforms, photoTerrain, cheapSurface);
  const instancedBuildingMaterial = createBuildingSurfaceMaterial(albedoArray, normalArray, ormArray, 'instancedEra', skyUniforms, photoTerrain, cheapSurface);
  const siteBuildingMaterial = createBuildingSurfaceMaterial(albedoArray, normalArray, ormArray, 'site', skyUniforms, photoTerrain, cheapSurface);
  const groundMaterial = createVillageGroundMaterial(albedoArray, normalArray, ormArray);

  return {
    albedoArray,
    normalArray,
    ormArray,
    photoTerrain,
    buildingMaterial,
    instancedBuildingMaterial,
    siteBuildingMaterial,
    groundMaterial,
    releaseCpuCopies() {
      dropTextureCpuCopy(albedoArray);
      dropTextureCpuCopy(normalArray);
      dropTextureCpuCopy(ormArray);
      if (photoTerrain) {
        dropTextureCpuCopy(photoTerrain.albedoArray);
        dropTextureCpuCopy(photoTerrain.normalArray);
        dropTextureCpuCopy(photoTerrain.ormArray);
      }
    },
    dispose() {
      buildingMaterial.dispose();
      instancedBuildingMaterial.dispose();
      siteBuildingMaterial.dispose();
      groundMaterial.dispose();
      albedoArray.dispose();
      normalArray.dispose();
      ormArray.dispose();
      photoTerrain?.dispose();
    },
  };
}

/** How far apart the owners' numbers stand in an instance's `aEra` (the age is 0 to 3 within it). */
export const SIDE_STEP = 8;
/** The part of `aEra` between two ages that tells one building from another (its tint). */
export const PATINA_SHARE = 0.4;
/** The sides' cloth: blue, red, ochre (the soldiers' colours, linear, brightened as the other tints are). */
const TEAM_CLOTH = [vec3(0.16, 0.34, 0.66), vec3(0.66, 0.12, 0.1), vec3(0.76, 0.5, 0.1)] as const;
const UNCUT_Y = 1e6;

function createBuildingSurfaceMaterial(
  albedoArray: CompressedArrayTexture | DataArrayTexture,
  normalArray: CompressedArrayTexture | DataArrayTexture,
  ormArray: CompressedArrayTexture | DataArrayTexture,
  mode: 'static' | 'instancedEra' | 'site',
  skyUniforms?: PhysicalSkyUniforms,
  photoTerrain?: PhotoTerrainArrays | null,
  cheapSurface = false,
): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    roughness: 1.0,
    metalness: 0.0,
  });
  mat.name =
    mode === 'site'
      ? 'MarchlandBuildingSiteMat'
      : mode === 'instancedEra'
        ? 'MarchlandBuildingEraInstancedMat'
        : 'MarchlandBuildingSurfaceMat';

  const uv0 = uv(0);
  const uv1 = uv(1);

  // UV1.x carries `layer / 15.0` (0..11 KTX2 surfaces, 12 = CC0 red brick, 13 = CC0 dark slate);
  // UV1.y is V-flipped by glTF so `1.0 - uv1.y` is metalFlag.
  const rawLayerFloat = round(clamp(uv1.x.mul(15.0), 0.0, 13.0));
  const ironMask = smoothstep(float(0.45), float(0.85), float(1.0).sub(uv1.y));

  // Era visual remapping (marchland surfaceModel.ts ERA_LOOK):
  //   Era 2 (L4 Early Modern): thatch/shingles -> terracotta red tile, plaster -> limewashed white, rubble -> ashlar
  //   Era 3 (L5 19th Century): thatch/shingles -> CC0 dark slate (13), plaster -> CC0 red brick (12), rubble -> ashlar, timber -> painted slate
  const dressNode =
    mode === 'instancedEra'
      ? attribute('aEra', 'float')
      : mode === 'site'
        ? uniform(1.0).onObjectUpdate((frame) => (frame.object?.userData['era'] as number | undefined) ?? 1.0)
        : float(1.0);
  // An instance carries its owner with its age: side * SIDE_STEP + era (dressOf in simRenderer.ts)
  const sideNode = floor(dressNode.add(0.5).div(SIDE_STEP));
  const eraNode = dressNode.sub(sideNode.mul(SIDE_STEP));
  const ownShare = fract(eraNode).div(PATINA_SHARE);
  const era2Mask = smoothstep(float(1.5), float(1.95), eraNode).mul(float(1.0).sub(smoothstep(float(2.5), float(2.95), eraNode)));
  const era3Mask = smoothstep(float(2.5), float(2.95), eraNode);

  const isPlasterRaw = smoothstep(float(0.5), float(0.05), abs(rawLayerFloat.sub(3.0)));
  const isBeamRaw = smoothstep(float(0.5), float(0.05), abs(rawLayerFloat.sub(4.0)));
  const isBoardsRaw = smoothstep(float(0.5), float(0.05), abs(rawLayerFloat.sub(5.0)));
  const isThatchRaw = smoothstep(float(0.5), float(0.05), abs(rawLayerFloat.sub(6.0)));
  const isShinglesRaw = smoothstep(float(0.5), float(0.05), abs(rawLayerFloat.sub(7.0)));
  const isRubbleRaw = smoothstep(float(0.5), float(0.05), abs(rawLayerFloat.sub(8.0)));
  const isRoofRaw = clamp(isThatchRaw.add(isShinglesRaw), 0.0, 1.0);
  const isTimberRaw = clamp(isBeamRaw.add(isBoardsRaw), 0.0, 1.0);

  // Remap layer index for Era 2 & Era 3 before sampling
  let mappedLayer = rawLayerFloat;
  // Era 2: thatch(6) -> shingles(7), rubble(8) -> ashlar(9)
  mappedLayer = mix(mappedLayer, float(7.0), era2Mask.mul(isThatchRaw));
  mappedLayer = mix(mappedLayer, float(9.0), era2Mask.mul(isRubbleRaw));
  // Era 3: thatch(6) & shingles(7) -> slate(13), plaster(3) -> brick(12), rubble(8) -> ashlar(9)
  mappedLayer = mix(mappedLayer, float(13.0), era3Mask.mul(isRoofRaw));
  mappedLayer = mix(mappedLayer, float(12.0), era3Mask.mul(isPlasterRaw));
  mappedLayer = mix(mappedLayer, float(9.0), era3Mask.mul(isRubbleRaw));

  const layerFloat = round(clamp(mappedLayer, 0.0, 13.0));
  const isBrickLayer = smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(12.0)));
  const isSlateLayer = smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(13.0)));
  const isPhotoLayer = clamp(isBrickLayer.add(isSlateLayer), 0.0, 1.0);

  // Fallback KTX2 slice for brick (ashlar=9) & slate (shingles=7) on minimal preset
  const ktxLayerFloat = mix(mix(layerFloat, float(9.0), isBrickLayer), float(7.0), isSlateLayer);
  const layerIdx = int(round(clamp(ktxLayerFloat, 0.0, 11.0)));

  const ktxAlb = texture(albedoArray, uv0).depth(layerIdx).rgb;
  const ktxNor = cheapSurface ? vec3(0.5, 0.5, 1.0) : texture(normalArray, uv0).depth(layerIdx).rgb;
  const ktxOrm = cheapSurface ? vec3(1.0, 0.84, 0.0) : texture(ormArray, uv0).depth(layerIdx).rgb;

  let albSample = ktxAlb;
  let norSample = ktxNor;
  let ormSample = ktxOrm;
  if (photoTerrain) {
    const photoSlice = int(round(mix(float(7.0), float(8.0), isSlateLayer)));
    const pAlb = texture(photoTerrain.albedoArray, uv0).depth(photoSlice).rgb;
    const pNor = texture(photoTerrain.normalArray, uv0).depth(photoSlice).rgb;
    const pOrm = texture(photoTerrain.ormArray, uv0).depth(photoSlice).rgb;
    albSample = mix(ktxAlb, pAlb, isPhotoLayer);
    norSample = mix(ktxNor, pNor, isPhotoLayer);
    ormSample = mix(ktxOrm, pOrm, isPhotoLayer);
  } else {
    // Minimal preset fallback: warm terracotta brick tint & cool charcoal slate tint
    albSample = mix(albSample, ktxAlb.mul(vec3(0.76, 0.34, 0.24)), isBrickLayer);
    albSample = mix(albSample, ktxAlb.mul(vec3(0.52, 0.56, 0.62)), isSlateLayer);
  }
  // 4: cloth in the owner's colour (banners, awnings, shields on the wall)
  const teamMask = smoothstep(float(3.4), float(3.85), uv1.y);
  const glassMask = smoothstep(float(2.4), float(2.85), uv1.y).mul(float(1.0).sub(teamMask));
  const emberMask = smoothstep(float(1.35), float(1.85), uv1.y).mul(float(1.0).sub(glassMask)).mul(float(1.0).sub(teamMask));

  // Calibrate Poly Haven KTX2 albedos for crisp sunlit RTS readability so wood grain, masonry,
  // roofs, and yard props stay luminous & detailed instead of crushing into muddy shadows.
  const isPlaster = smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(3.0)));
  const isWood = clamp(
    smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(4.0)))
      .add(smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(5.0)))),
    0.0,
    1.0,
  );
  const isRoof = clamp(
    smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(6.0)))
      .add(smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(7.0)))),
    0.0,
    1.0,
  );
  const isStone = clamp(
    smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(8.0)))
      .add(smoothstep(float(0.5), float(0.05), abs(layerFloat.sub(9.0)))),
    0.0,
    1.0,
  );
  const liftPlaster = mix(vec3(1.48, 1.44, 1.38), vec3(1.82, 1.76, 1.64), isPlaster);
  const liftWood = mix(liftPlaster, vec3(1.92, 1.80, 1.64), isWood);
  const liftRoof = mix(liftWood, vec3(1.74, 1.66, 1.56), isRoof);
  const liftStone = mix(liftRoof, vec3(1.62, 1.58, 1.52), isStone);
  const layerLift = mix(liftStone, vec3(1.22, 1.20, 1.18), isPhotoLayer);
  const plasterLifted = clamp(albSample.mul(layerLift), vec3(0.06), vec3(1.18));

  // Apply ERA_LOOK architectural colour grading:
  //   Era 2: warm terracotta red roofs + bright whitewashed plaster
  //   Era 3: real red brick facades + dark slate roofs + painted dark slate timber
  const era2RoofTint = mix(vec3(1.0), vec3(1.56, 0.78, 0.54), era2Mask.mul(isRoofRaw));
  const era2PlasterTint = mix(vec3(1.0), vec3(1.14, 1.11, 1.05), era2Mask.mul(isPlasterRaw));
  const era3RoofTint = mix(vec3(1.0), vec3(0.92, 0.94, 0.98), era3Mask.mul(isRoofRaw));
  const era3WallTint = mix(vec3(1.0), vec3(0.98, 0.96, 0.94), era3Mask.mul(isRubbleRaw));
  const era3TimberTint = mix(vec3(1.0), vec3(0.72, 0.78, 0.86), era3Mask.mul(isTimberRaw));
  const eraTinted = plasterLifted
    .mul(era2RoofTint)
    .mul(era2PlasterTint)
    .mul(era3RoofTint)
    .mul(era3WallTint)
    .mul(era3TimberTint);

  // Procedural leaded-glass window panes: dark slate-blue glass with crisp lead muntin grid & sky sheen!
  const paneUv = fract(uv0.mul(3.6));
  const leadBarX = smoothstep(float(0.09), float(0.03), paneUv.x).add(smoothstep(float(0.91), float(0.97), paneUv.x));
  const leadBarY = smoothstep(float(0.09), float(0.03), paneUv.y).add(smoothstep(float(0.91), float(0.97), paneUv.y));
  const leadGrid = clamp(leadBarX.add(leadBarY), 0.0, 1.0);
  const paneGrad = clamp(paneUv.y, 0.0, 1.0);
  const glassPaneCol = mix(vec3(0.14, 0.22, 0.30), vec3(0.32, 0.46, 0.62), paneGrad);
  const leadedGlassAlb = mix(glassPaneCol, vec3(0.05, 0.05, 0.06), leadGrid.mul(0.85));

  // Forged iron door hinges, steel tools/anvils & straps override albedo/roughness/metalness.
  const ironOrDielectric = mix(eraTinted, vec3(0.42, 0.44, 0.48), ironMask);
  const teamCloth = mix(mix(TEAM_CLOTH[0], TEAM_CLOTH[1], step(float(0.5), sideNode)), TEAM_CLOTH[2], step(float(1.5), sideNode));
  const baseAlb = mix(mix(ironOrDielectric, leadedGlassAlb, glassMask), plasterLifted.mul(teamCloth), teamMask);

  // Multiply by vertex tint/AO (COLOR_0) + crisp micro-AO from ORM.r.
  const vcol = vertexColor().rgb;
  const microAo = mix(float(0.86), float(1.0), ormSample.r);

  // Subtle lower-footing soil & moss weathering (`positionLocal.y < 0.55 m`) — gentle so yard props stay vivid!
  const footNoise = sin(positionWorld.x.mul(1.35).add(sin(positionWorld.z.mul(1.15)).mul(1.6)))
    .mul(sin(positionWorld.z.mul(1.48).sub(positionWorld.x.mul(0.92))))
    .mul(0.5)
    .add(0.5);
  const footHeight = float(1.0).sub(smoothstep(float(-0.1), float(0.55), positionLocal.y.add(footNoise.mul(0.22))));
  const dampMask = footHeight
    .mul(float(0.45).add(footNoise.mul(0.25)))
    .mul(float(1.0).sub(ironMask))
    .mul(float(1.0).sub(emberMask))
    .mul(float(1.0).sub(glassMask));
  const mossTint = mix(vec3(0.58, 0.55, 0.48), vec3(0.46, 0.52, 0.36), footNoise);
  const weatheredAlb = mix(baseAlb, baseAlb.mul(mossTint), dampMask.mul(0.32));

  // Per-building organic patina variation (Manor Lords style: neighboring cottages never share identical tint!)
  const plotCell = floor(positionWorld.xz.div(10.5));
  // An instance brings its own number: by the ground's squares a wall that crosses two of them would change its tint halfway
  const instanced = mode === 'instancedEra';
  const plotHash = instanced ? ownShare : fract(sin(dot(plotCell, vec2(127.1, 311.7))).mul(43758.5453));
  const plotHashB = instanced ? fract(ownShare.mul(7.3)) : fract(sin(dot(plotCell, vec2(269.5, 183.3))).mul(43758.5453));
  const patinaTint = mix(vec3(0.95, 0.97, 0.99), vec3(1.06, 1.03, 0.97), plotHash).mul(
    float(0.96).add(plotHashB.mul(0.08)),
  );
  // Subtle roof eave underside cavity shading + crisp sky-facing bounce lift
  const eaveAo = float(1.0).sub(smoothstep(float(0.12), float(-0.58), normalWorld.y).mul(0.16));
  const skyLift = vec3(0.022, 0.024, 0.026).mul(clamp(normalWorld.y.mul(0.5).add(0.5), 0.0, 1.0));
  // Synced drifting cloud shadow across rooftops & walls
  const cloudShade = skyUniforms && !cheapSurface ? buildCloudShadowNode(positionWorld.xz, skyUniforms, 0.12) : float(1.0);

  const glassVcol = mix(vcol, vec3(1.0), glassMask.mul(0.55));
  const finalColor = clamp(
    weatheredAlb.mul(patinaTint).mul(glassVcol).mul(microAo).mul(eaveAo).mul(cloudShade).add(skyLift),
    vec3(0.03),
    vec3(0.90),
  );
  if (mode === 'site') {
    // Course-by-course construction clipping (FPS/marchland townView.ts): discards geometry above `userData.cutY`
    // and washes out unbuilt courses slightly grey until the last course is laid!
    const cutY = uniform(UNCUT_Y).onObjectUpdate(
      (frame) => (frame.object?.userData['cutY'] as number | undefined) ?? UNCUT_Y,
    );
    mat.maskNode = positionWorld.y.lessThan(cutY);
    const grey = dot(finalColor, vec3(0.299, 0.587, 0.114)).mul(1.08);
    mat.colorNode = mix(finalColor, vec3(grey), float(0.72));
  } else {
    mat.colorNode = finalColor;
    // Warm self-illuminated forge hearths, bread ovens, molten slag & subtle warm candlelit interior hint in leaded glass!
    const emberGlow = vcol.mul(vec3(1.65, 0.95, 0.35)).mul(emberMask);
    const glassInteriorGlow = vec3(0.10, 0.08, 0.04).mul(float(1.0).sub(leadGrid)).mul(glassMask);
    mat.emissiveNode = emberGlow.add(glassInteriorGlow);
  }

  // Crisp normal map relief on stone/wood/roofs, damped on iron, and smooth glossy panes on leaded window glass.
  if (!cheapSurface) {
    const baseNormStr = mix(float(1.18), float(0.45), ironMask);
    const normalStrength = mix(baseNormStr, float(0.06), glassMask);
    mat.normalNode = normalMap(norSample, vec2(normalStrength, normalStrength));
  }

  // Physical roughness & metalness: glossy smooth panes on glass (0.09), satin iron (0.36), matte stone/wood.
  const dielectricRough = cheapSurface
    ? float(0.84)
    : mix(clamp(ormSample.g, 0.42, 0.94), float(0.66), dampMask.mul(0.28));
  const nonGlassRough = mix(dielectricRough, float(0.36), ironMask);
  mat.roughnessNode = mix(nonGlassRough, mix(float(0.09), float(0.55), leadGrid), glassMask);
  const nonGlassMetal = cheapSurface ? mix(float(0.0), float(0.86), ironMask) : mix(clamp(ormSample.b, 0.0, 0.12), float(0.86), ironMask);
  mat.metalnessNode = mix(nonGlassMetal, float(0.22), glassMask);

  return mat;
}

function createVillageGroundMaterial(
  albedoArray: CompressedArrayTexture | DataArrayTexture,
  normalArray: CompressedArrayTexture | DataArrayTexture,
  ormArray: CompressedArrayTexture | DataArrayTexture,
): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    roughness: 1.0,
    metalness: 0.0,
  });
  mat.name = 'MarchlandVillageGroundMat';

  const wp = positionWorld.xz;

  // Real-world tile UVs matching Poly Haven physical texture scales (m per tile).
  const grassUv = wp.div(2.8);
  const dirtUv = wp.div(2.2);
  const cobbleUv = wp.div(1.9);

  // Two-scale organic macro variation breaks up tiling across the 560 m battlefield.
  const macroA = sin(wp.x.mul(0.065).add(sin(wp.y.mul(0.055)).mul(1.8)))
    .mul(sin(wp.y.mul(0.072).sub(wp.x.mul(0.048))))
    .mul(0.5)
    .add(0.5);
  const macroB = sin(wp.x.mul(0.27).add(wp.y.mul(0.19)))
    .mul(sin(wp.y.mul(0.31).sub(wp.x.mul(0.23))))
    .mul(0.5)
    .add(0.5);
  const edgeNoise = macroB.sub(0.5).mul(1.1);

  // Sample grass (0), dirt (1), cobble (2) from the SAME 3 shared texture arrays (0 extra textures).
  const grassAlb = texture(albedoArray, grassUv).depth(int(0)).rgb;
  const dirtAlb = texture(albedoArray, dirtUv).depth(int(1)).rgb;
  const cobbleAlb = texture(albedoArray, cobbleUv).depth(int(2)).rgb;

  const grassNor = texture(normalArray, grassUv).depth(int(0)).rgb;
  const dirtNor = texture(normalArray, dirtUv).depth(int(1)).rgb;
  const cobbleNor = texture(normalArray, cobbleUv).depth(int(2)).rgb;

  const grassOrm = texture(ormArray, grassUv).depth(int(0));
  const dirtOrm = texture(ormArray, dirtUv).depth(int(1));
  const cobbleOrm = texture(ormArray, cobbleUv).depth(int(2));

  // Village lane: gently curving cobbled road in front of the cottage (around z = 4.6 m).
  const laneCenterZ = float(4.6).add(sin(wp.x.mul(0.06)).mul(1.3));
  const laneDist = abs(wp.y.sub(laneCenterZ)).add(edgeNoise.mul(0.45));
  const laneSpan = smoothstep(float(46.0), float(28.0), abs(wp.x));
  const cobbleMask = float(1.0).sub(smoothstep(float(1.15), float(2.05), laneDist)).mul(laneSpan);

  // Trampled warm dirt cottage yard + path connecting cottage porch (0, -2.5) to cobbled lane.
  const yardDx = wp.x.sub(0.6).div(8.8);
  const yardDz = wp.y.add(0.8).div(7.2);
  const yardR = yardDx.mul(yardDx).add(yardDz.mul(yardDz)).add(edgeNoise.mul(0.18));
  const yardDirtMask = float(1.0).sub(smoothstep(float(0.58), float(1.15), yardR));

  // Soft dirt shoulder hugging the cobbled lane edges.
  const shoulderMask = float(1.0).sub(smoothstep(float(1.8), float(3.2), laneDist)).mul(laneSpan);
  const dirtMask = clamp(yardDirtMask.add(shoulderMask.mul(0.75)), 0.0, 1.0);

  // Subtle green-olive meadow lift & macro variation on grass so countryside feels alive in autumn light.
  const meadowTint = mix(vec3(0.88, 0.94, 0.78), vec3(1.14, 1.12, 0.88), macroA);
  const grassCol = grassAlb.mul(meadowTint);
  const dirtCol = dirtAlb.mul(vec3(1.26, 1.14, 0.96)).mul(mix(float(0.88), float(1.10), macroB));
  const cobbleCol = cobbleAlb.mul(mix(float(0.92), float(1.08), macroB));

  // Wet silt bank hugging the organic meadow pond at (-9.4, -0.4) (playbook §6aa: water needs a wet bank).
  const pondLpX = wp.x.add(9.4).div(3.4);
  const pondLpY = wp.y.add(0.4).div(-2.25);
  const pondEdgeWarp = sin(pondLpX.mul(3.1).add(pondLpY.mul(2.4)).add(0.5))
    .mul(0.11)
    .add(sin(pondLpX.mul(5.2).sub(pondLpY.mul(4.1)).add(1.5708)).mul(0.065));
  const pondR = pondLpX.mul(pondLpX).add(pondLpY.mul(pondLpY)).sqrt().add(pondEdgeWarp);
  const wetBankMask = float(1.0).sub(smoothstep(float(0.84), float(1.16), pondR));

  const grassDirtCol = mix(grassCol, dirtCol, clamp(dirtMask.add(wetBankMask.mul(0.9)), 0.0, 1.0));
  const dryFinalCol = mix(grassDirtCol, cobbleCol, cobbleMask);
  // Wet silt darkens albedo ~45% and tightens roughness into damp mud sheen.
  const finalCol = mix(dryFinalCol, dryFinalCol.mul(vec3(0.48, 0.45, 0.4)), wetBankMask);
  mat.colorNode = clamp(finalCol, vec3(0.02), vec3(0.72));

  const grassDirtNor = mix(grassNor, dirtNor, dirtMask);
  const finalNor = mix(grassDirtNor, cobbleNor, cobbleMask);
  mat.normalNode = normalMap(finalNor, vec2(0.85, 0.85));

  const grassDirtRough = mix(grassOrm.g, dirtOrm.g, dirtMask);
  const dryRough = mix(grassDirtRough, cobbleOrm.g, cobbleMask);
  const finalRough = mix(dryRough, float(0.28), wetBankMask);
  mat.roughnessNode = clamp(finalRough, 0.25, 0.96);
  mat.metalnessNode = float(0.0);

  return mat;
}
