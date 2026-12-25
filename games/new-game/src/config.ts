// Single source of truth for Marchland tuning constants (SI units in every identifier).
// Reference values: NUMBERS.md, GUIDE.md, docs/ECONOMY.md, docs/BUILDINGS.md, docs/UNITS.md.

export type QualityPreset = 'ultra' | 'high' | 'low' | 'minimal' | 'veryLow';

/** Everything High has, Ultra has too: ask this, not `=== 'high'`. */
export function isHighOrUltra(q: QualityPreset): boolean {
  return q === 'high' || q === 'ultra';
}
export type ToneMappingChoice = 'neutral' | 'aces' | 'agx';
export type LightingPresetId = 'clearNoon' | 'lateAutumn' | 'goldenHour' | 'overcast';
export type LangCode = 'en' | 'pl';

export interface LightingPresetConfig {
  readonly id: LightingPresetId;
  /** Direct sun illuminance on a perpendicular surface (lux). Source: NUMBERS.md. */
  readonly sunIlluminanceLux: number;
  /** Diffuse hemispherical sky illuminance on a horizontal surface (lux). */
  readonly skyIlluminanceLux: number;
  /** Direct sun colour temperature (kelvin). Source: NUMBERS.md. */
  readonly sunKelvin: number;
  /** Sky zenith/dome colour temperature (kelvin). Source: NUMBERS.md. */
  readonly skyKelvin: number;
  /** Sun elevation above horizon (degrees). */
  readonly sunElevationDeg: number;
  /** Sun compass azimuth clockwise from +Z (degrees). */
  readonly sunAzimuthDeg: number;
  /** Screen-space sun shaft weight (0..1; multiplied by preset sample count). */
  readonly sunShaftStrength: number;
  /** Ground bounce albedo luminance factor for hemisphere/probe lower half. */
  readonly groundBounceFactor: number;
  /** Aerial perspective ground-level extinction coefficient (1/m). */
  readonly fogDensityPerM: number;
  /** Exponential height-fog vertical falloff (1/m; 0.014 -> ~71 m valley mist scale height). */
  readonly fogHeightFalloffPerM: number;
  /** Procedural high-altitude cloud deck coverage (0..1). */
  readonly cloudCoverage: number;
  /** Procedural cloud edge softness (0..1; higher in overcast for smooth cloud deck). */
  readonly cloudSoftness: number;
  /** Ambient ground contact-shadow opacity under foundations, trunks, barrels, and boots (0..1). */
  readonly contactShadowOpacity: number;
}

export interface QualityPresetConfig {
  readonly id: QualityPreset;
  /** Max device pixel ratio (phones use 2x with TRAA + sharpen per GUIDE.md §7). */
  readonly maxDpr: number;
  /** CSM shadow cascade count (High 3–4, Low 2 per GUIDE.md §4). */
  readonly shadowCascades: number;
  /** Shadow map resolution per cascade (px). */
  readonly shadowMapSizePx: number;
  /** Maximum CSM shadow distance from camera (m). */
  readonly shadowMaxFarM: number;
  /** Practical-logarithmic split blend lambda (0 = uniform, 1 = logarithmic). */
  readonly shadowSplitLambda: number;
  /** Extra light-space frustum pull-back margin so behind-camera hills/trees cast cleanly (m). */
  readonly shadowLightMarginM: number;
  /** Base cascade-0 depth bias (CSMShadowNode scales by i + 1 across cascades). */
  readonly shadowBias: number;
  /** World-space normal offset bias to prevent shadow acne on sloping masonry & timber (m). */
  readonly shadowNormalBias: number;
  /** TRAA enabled on every preset (GUIDE.md §2b, §4, §7). */
  readonly traaEnabled: boolean;
  /** CAS-style sharpen amount after tone map + sRGB (~0.30 High, ~0.25 Low). */
  readonly sharpenStrength: number;
  /** Ambient occlusion: the samples a pixel takes. */
  readonly occlusionSamples: number;
  /** How many times farther than usual the full models of men, houses, trees and ferns are drawn. */
  readonly detailReach: number;
  /** Radial sun shaft tap count (High 24, Low 0). */
  readonly sunShaftSamples: number;
  /** Physical bloom intensity (kept subtle so daylight does not haze). */
  readonly bloomStrength: number;
  /** Physical bloom threshold in pre-exposed linear scene units. */
  readonly bloomThreshold: number;
  /** Physical bloom blur radius. */
  readonly bloomRadius: number;
}

export interface GovernorStep {
  readonly label: string;
  readonly renderScale: number;
  readonly sunShaftSamples: number;
  readonly bloomEnabled: boolean;
}

export const SIM = {
  /** Fixed simulation tick interval (60 Hz, GUIDE.md §1). */
  fixedStepS: 1 / 60,
  /** Clamp incoming frame delta to avoid spiral of death after tab switches. */
  maxFrameDtS: 0.1,
  /** Maximum simulation ticks caught up in one visual frame. */
  maxStepsPerFrame: 4,
  defaultSeed: 3,
} as const;

export const WORLD = {
  /** Playable square battlefield side length (m). Standard 2-lord maps use 560 m; Three Lords ('triangle') uses 860 m. */
  sizeM: 560,
  halfSizeM: 280,
  triangleSizeM: 860,
  triangleHalfSizeM: 430,
  triangleRadiusM: 320,
  /** Physical constants (SI). Source: GUIDE.md §4, NUMBERS.md. */
  gravityMs2: 9.81,
  airDensityKgM3: 1.225,
  speedOfSoundMs: 343,
} as const;

export const CAMERA = {
  fovDeg: 45,
  /** Reversed depth handles near 0.25 m .. far 2400 m cleanly without z-fighting. */
  nearM: 0.25,
  farM: 2400,
  minDistanceM: 8,
  /** High enough to frame the full 860 m Three Lords map in strategic overview. */
  maxDistanceM: 820,
  defaultDistanceM: 52,
  /** ~45 deg downward RTS pitch. */
  defaultPitchRad: 0.76,
  minPitchRad: 0.16,
  maxPitchRad: 1.48,
  /** Pan speed at 50 m distance (scales linearly with distance). */
  panSpeedAt50mMs: 42,
  rotateSpeedRadS: 1.8,
  wheelZoomFactor: 0.14,
  /** Exponential smoothing time constant for camera motion (s). */
  smoothTauS: 0.08,
} as const;

export const CALIBRATION = {
  /** Standard photographic 18 % diffuse reflectance card/cube (linear). */
  greyReflectanceLinear: 0.18,
  greyRoughness: 0.9,
  cubeSizeM: 2.0,
  /** Default ground albedo for Stage 1 test slab (dry soil #6b5a47 from NUMBERS.md). */
  groundBaseHex: 0x6b5a47,
  groundRoughness: 0.92,
} as const;

export const EXPOSURE = {
  /** Outdoor auto-exposure floor below preset anchor EV100 (GUIDE.md §2b: ≤ 2.5 stops). */
  outdoorFloorStops: -2.5,
  /** Outdoor auto-exposure ceiling above preset anchor EV100. */
  outdoorCeilStops: 2.0,
  /** Bright-to-dark eye adaptation time constant (s, GUIDE.md §4). */
  adaptDownS: 2.0,
  /** Dark-to-bright eye adaptation time constant (s, GUIDE.md §4). */
  adaptUpS: 0.5,
  /** Default filmic tone mapper (A/B tested vs AgX in Stage 1). */
  defaultToneMapping: 'neutral' as ToneMappingChoice,
} as const;

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetConfig> = {
  clearNoon: {
    id: 'clearNoon',
    sunIlluminanceLux: 100_000,
    skyIlluminanceLux: 22_000,
    sunKelvin: 5400,
    skyKelvin: 11_200,
    sunElevationDeg: 65,
    sunAzimuthDeg: 35,
    sunShaftStrength: 0.22,
    groundBounceFactor: 0.28,
    fogDensityPerM: 0.00045,
    fogHeightFalloffPerM: 0.015,
    cloudCoverage: 0.28,
    cloudSoftness: 0.34,
    contactShadowOpacity: 0.36,
  },
  lateAutumn: {
    id: 'lateAutumn',
    // Default Marchland look (docs/PLAYBOOK.md §2): vibrant late-afternoon early autumn, 30 deg sun, crisp shadows.
    sunIlluminanceLux: 45_000,
    skyIlluminanceLux: 12_500,
    sunKelvin: 4700,
    skyKelvin: 8400,
    sunElevationDeg: 30,
    sunAzimuthDeg: 48,
    sunShaftStrength: 0.48,
    groundBounceFactor: 0.27,
    fogDensityPerM: 0.00092,
    fogHeightFalloffPerM: 0.016,
    cloudCoverage: 0.4,
    cloudSoftness: 0.38,
    contactShadowOpacity: 0.42,
  },
  goldenHour: {
    id: 'goldenHour',
    sunIlluminanceLux: 12_000,
    skyIlluminanceLux: 4_500,
    sunKelvin: 3000,
    skyKelvin: 9800,
    sunElevationDeg: 12,
    sunAzimuthDeg: 65,
    sunShaftStrength: 0.78,
    groundBounceFactor: 0.25,
    fogDensityPerM: 0.00122,
    fogHeightFalloffPerM: 0.017,
    cloudCoverage: 0.45,
    cloudSoftness: 0.42,
    contactShadowOpacity: 0.42,
  },
  overcast: {
    id: 'overcast',
    // Overcast keeps ~19 % directional sky-break key light (GUIDE.md §2b: crisp northern emerald/slate overcast).
    sunIlluminanceLux: 2_000,
    skyIlluminanceLux: 8_500,
    sunKelvin: 5800,
    skyKelvin: 7600,
    sunElevationDeg: 48,
    sunAzimuthDeg: 40,
    sunShaftStrength: 0.0,
    groundBounceFactor: 0.3,
    fogDensityPerM: 0.00135,
    fogHeightFalloffPerM: 0.015,
    cloudCoverage: 0.86,
    cloudSoftness: 0.74,
    contactShadowOpacity: 0.48,
  },
};

export const QUALITY_PRESETS: Record<QualityPreset, QualityPresetConfig> = {
  // For a PC with a graphics card of its own: High with shadows twice as fine and reaching farther, finer
  // occlusion, a denser and wider meadow (grassField.ts), and models that stay whole farther off.
  ultra: {
    id: 'ultra',
    maxDpr: 2,
    shadowCascades: 3,
    shadowMapSizePx: 4096,
    shadowMaxFarM: 440,
    shadowSplitLambda: 0.72,
    shadowLightMarginM: 200,
    shadowBias: -0.00012,
    shadowNormalBias: 0.016,
    traaEnabled: true,
    sharpenStrength: 0.3,
    sunShaftSamples: 40,
    bloomStrength: 0.14,
    bloomThreshold: 1.85,
    bloomRadius: 0.42,
    occlusionSamples: 16,
    detailReach: 1.8,
  },
  high: {
    id: 'high',
    maxDpr: 2,
    shadowCascades: 3,
    shadowMapSizePx: 2048,
    shadowMaxFarM: 320,
    shadowSplitLambda: 0.68,
    shadowLightMarginM: 160,
    shadowBias: -0.00018,
    shadowNormalBias: 0.022,
    traaEnabled: true,
    sharpenStrength: 0.3,
    sunShaftSamples: 24,
    bloomStrength: 0.14,
    bloomThreshold: 1.85,
    bloomRadius: 0.42,
    occlusionSamples: 8,
    detailReach: 1,
  },
  low: {
    id: 'low',
    maxDpr: 1.25,
    shadowCascades: 2,
    shadowMapSizePx: 768,
    shadowMaxFarM: 180,
    shadowSplitLambda: 0.62,
    shadowLightMarginM: 120,
    shadowBias: -0.00032,
    shadowNormalBias: 0.048,
    traaEnabled: false,
    sharpenStrength: 0.0,
    sunShaftSamples: 0,
    bloomStrength: 0.0,
    bloomThreshold: 3.0,
    bloomRadius: 0.0,
    occlusionSamples: 8,
    detailReach: 1,
  },
  minimal: {
    id: 'minimal',
    maxDpr: 0.85,
    shadowCascades: 0,
    shadowMapSizePx: 512,
    shadowMaxFarM: 120,
    shadowSplitLambda: 0.5,
    shadowLightMarginM: 80,
    shadowBias: -0.0003,
    shadowNormalBias: 0.05,
    traaEnabled: false,
    sharpenStrength: 0.0,
    sunShaftSamples: 0,
    bloomStrength: 0.0,
    bloomThreshold: 3.0,
    bloomRadius: 0.0,
    occlusionSamples: 8,
    detailReach: 1,
  },
  veryLow: {
    id: 'veryLow',
    maxDpr: 0.72,
    shadowCascades: 0,
    shadowMapSizePx: 512,
    shadowMaxFarM: 100,
    shadowSplitLambda: 0.5,
    shadowLightMarginM: 80,
    shadowBias: -0.0003,
    shadowNormalBias: 0.05,
    traaEnabled: false,
    sharpenStrength: 0.0,
    sunShaftSamples: 0,
    bloomStrength: 0.0,
    bloomThreshold: 3.0,
    bloomRadius: 0.0,
    occlusionSamples: 8,
    detailReach: 1,
  },
};

/** FrameGovernor quality steps: uniforms & render scale only, never recompiles shaders. */
export const GOVERNOR_STEPS: Record<QualityPreset, readonly GovernorStep[]> = {
  ultra: [
    { label: 'L0 100%', renderScale: 1.0, sunShaftSamples: 40, bloomEnabled: true },
    { label: 'L1 24-shafts', renderScale: 1.0, sunShaftSamples: 24, bloomEnabled: true },
    { label: 'L2 87%', renderScale: 0.87, sunShaftSamples: 0, bloomEnabled: true },
    { label: 'L3 76%', renderScale: 0.76, sunShaftSamples: 0, bloomEnabled: true },
    { label: 'L4 67%', renderScale: 0.67, sunShaftSamples: 0, bloomEnabled: true },
    { label: 'L5 58%', renderScale: 0.58, sunShaftSamples: 0, bloomEnabled: false },
  ],
  high: [
    { label: 'L0 100%', renderScale: 1.0, sunShaftSamples: 24, bloomEnabled: true },
    { label: 'L1 no-shafts', renderScale: 1.0, sunShaftSamples: 0, bloomEnabled: true },
    { label: 'L2 87%', renderScale: 0.87, sunShaftSamples: 0, bloomEnabled: true },
    { label: 'L3 76%', renderScale: 0.76, sunShaftSamples: 0, bloomEnabled: true },
    { label: 'L4 67%', renderScale: 0.67, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L5 58%', renderScale: 0.58, sunShaftSamples: 0, bloomEnabled: false },
  ],
  low: [
    { label: 'L0 100%', renderScale: 1.0, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L1 85%', renderScale: 0.85, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L2 72%', renderScale: 0.72, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L3 64%', renderScale: 0.64, sunShaftSamples: 0, bloomEnabled: false },
  ],
  minimal: [
    { label: 'L0 100%', renderScale: 1.0, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L1 85%', renderScale: 0.85, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L2 75%', renderScale: 0.75, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L3 65%', renderScale: 0.65, sunShaftSamples: 0, bloomEnabled: false },
  ],
  veryLow: [
    { label: 'L0 100%', renderScale: 1.0, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L1 85%', renderScale: 0.85, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L2 72%', renderScale: 0.72, sunShaftSamples: 0, bloomEnabled: false },
    { label: 'L3 60%', renderScale: 0.60, sunShaftSamples: 0, bloomEnabled: false },
  ],
};

/** Difficulty scaling: starting stock multiplier for the player & enemy attacking army size multiplier. */
export const DIFFICULTY_SETTINGS = {
  easy:   { playerStockMul: 1.45, enemyArmyMul: 0.7,  aiProdMul: 0.78, aiReactS: 6.0 },
  normal: { playerStockMul: 1.0,  enemyArmyMul: 1.0,  aiProdMul: 1.0,  aiReactS: 3.0 },
  hard:   { playerStockMul: 0.75, enemyArmyMul: 1.35, aiProdMul: 1.28, aiReactS: 1.0 },
} as const;

export const BENCH = {
  /** Real hardware frames per spot (docs/graphics-playbook.md §9.2). */
  settleFrames: 45,
  sampleFrames: 120,
  /** Shortened counts when running `?bench&fast` on software GPUs. */
  fastSettleFrames: 3,
  fastSampleFrames: 5,
} as const;

// ============================================================================
// Stage 6 — Canonical Economy, Buildings (31), Units (10), Combat & Campaign
// Single source of truth matching docs/{ECONOMY,BUILDINGS,UNITS,GAMEPLAY,CAMPAIGN}.md.
// ============================================================================

export type GoodId =
  | 'gold'
  | 'timber'
  | 'planks'
  | 'stone'
  | 'grain'
  | 'flour'
  | 'bread'
  | 'fish'
  | 'meat'
  | 'sausages'
  | 'hides'
  | 'grapes'
  | 'wine'
  | 'ale'
  | 'ironOre'
  | 'iron'
  | 'weapons'
  | 'leatherArmour'
  | 'mail'
  | 'bows'
  | 'horses'
  | 'muskets'
  | 'powder';

export const ALL_GOODS: readonly GoodId[] = [
  'gold',
  'timber',
  'planks',
  'stone',
  'grain',
  'flour',
  'bread',
  'fish',
  'meat',
  'sausages',
  'hides',
  'grapes',
  'wine',
  'ale',
  'ironOre',
  'iron',
  'weapons',
  'leatherArmour',
  'mail',
  'bows',
  'horses',
  'muskets',
  'powder',
];

export const FOOD_GOODS: readonly GoodId[] = ['bread', 'fish', 'sausages'];

export type ResourceMap = Partial<Record<GoodId, number>>;

/** Base trade value in gold per unit (Market trades 10-lots at 60% sell / 160% buy). */
export const GOOD_VALUE_GOLD: Record<GoodId, number> = {
  gold: 1,
  timber: 2,
  planks: 3,
  stone: 3,
  grain: 2,
  flour: 3,
  bread: 4,
  fish: 4,
  meat: 4,
  sausages: 7,
  hides: 4,
  grapes: 4,
  wine: 8,
  ale: 5,
  ironOre: 4,
  iron: 7,
  weapons: 10,
  leatherArmour: 9,
  mail: 14,
  bows: 8,
  horses: 16,
  muskets: 14,
  powder: 4,
};

/** Food ration value per unit (bread = 1, fish = 1, sausages = 2 per docs/ECONOMY.md §4). */
export const FOOD_RATIONS_PER_UNIT: Partial<Record<GoodId, number>> = {
  bread: 1,
  fish: 1,
  sausages: 2,
};

/** Three Ages (ported from anbow1/marchland docs/AGES.md): Middle Ages (Keep 1-3), Early Modern (Keep 4), 19th Century (Keep 5). */
export type EraNumber = 1 | 2 | 3;
export const MEDIEVAL_MAX_LEVEL = 3;
export const MAX_BUILDING_LEVEL = 5;

export const ERAS = [
  { era: 1 as EraNumber, keepLevel: 1 as const, name: 'middleAges' as const },
  { era: 2 as EraNumber, keepLevel: 4 as const, name: 'earlyModern' as const },
  { era: 3 as EraNumber, keepLevel: 5 as const, name: 'industrial' as const },
] as const;

/** Extra starting warehouse stock when launching a skirmish in Era 2 or Era 3 (marchland START_AGE). */
export const START_AGE = {
  stock: [
    {} as ResourceMap,
    { gold: 1500, timber: 300, planks: 200, stone: 400, iron: 60, grain: 60, bread: 40, muskets: 24, powder: 48 } as ResourceMap,
    { gold: 2200, timber: 400, planks: 300, stone: 600, iron: 120, grain: 80, bread: 60, muskets: 36, powder: 72 } as ResourceMap,
  ] as readonly ResourceMap[],
} as const;

/** Great Building permanent town bonuses (unique: one of each per side; marchland GREAT). */
export const GREAT = {
  cathedralMorale: 8,
  cathedralGrowthMultiplier: 0.75,
  townHallGoldMultiplier: 1.25,
  manufactoryWorkSpeedMultiplier: 1.2,
} as const;

/** Three-lord & Ages AI tuning constants (marchland AI). */
export const AI_AGES = {
  /** In a standard Era 1 match, AI begins saving for Era 2/3 after 50 minutes (immediately if startAge >= 2). */
  agesAfterS: 50 * 60,
  /** Fast Ages mode: AI starts saving for Era 2/3 after 25 minutes and Keep L4/L5 cost & duration are 0.65x. */
  fastAgesAfterS: 25 * 60,
  fastAgesCostMul: 0.65,
  fastAgesTimeMul: 0.65,
  /** On Three Lords ('triangle'), a side another AI is already attacking counts as this many men stronger (flipped after gangUpAfterS). */
  sharedFoeMen: 40,
  /** After 60 min on a 3-lord map with all lords standing, two AIs focus the weaker rival and join assaults immediately. */
  gangUpAfterS: 3600,
  /** Minimum mobile regiments needed to immediately join another AI's active assault after gangUpAfterS. */
  joinWithRegiments: 3,
  /** During an assault, AI artillery batters the enemy Keep and only switches to enemy regiments closer than this (m). */
  gunGuardM: 40,
  /** AI builds at most 1 artillery piece per this many other regiments so guns don't starve musketeer powder. */
  regimentsPerGun: 2,
  /** Era 2+ market buying targets so late-age AI armies keep iron, muskets & powder flowing. */
  armsMusketTarget: 24,
  armsIronTarget: 16,
  armsReserveGold: 160,
} as const;

export const ECONOMY = {
  /** Starting stock per side (docs/ECONOMY.md §9). */
  startingStock: { gold: 340, timber: 90, stone: 40, bread: 40 } as ResourceMap,
  /** Starting Keep household residents. */
  keepResidents: 8,
  /** House capacity per level 1–5 (marchland PEOPLE.houseResidents). */
  houseCapacityByLevel: [8, 12, 16, 20, 24] as readonly [number, number, number, number, number],
  /** Seconds between newcomers into a fed house with room. */
  newcomerIntervalS: 30,
  /** Wine speeds house growth to 60% of normal time. */
  wineGrowthMultiplier: 0.6,
  /** Well within 40 m accelerates house growth by 25% (0.75× time). */
  wellRadiusM: 40,
  wellGrowthMultiplier: 0.75,
  /** Resident tax per fed person per minute (gold). */
  taxPerFedPersonPerMin: 1.2,
  /** Wine multiplies household tax by 1.8×. */
  wineTaxMultiplier: 1.8,
  /** Keep passive income per minute (gold). */
  keepTaxPerMin: 24,
  /** Food rations eaten per minute by residents and soldiers. */
  residentRationsPerMin: 0.3,
  soldierRationsPerMin: 0.25,
  /** Target rations stocked in each house pantry. */
  houseFoodTargetRations: 5,
  /** Wine casks stocked per house & consumption per minute per resident. */
  houseWineTargetCasks: 3,
  residentWinePerMin: 0.05,
  /** Hungry house work speed multiplier (50%). */
  hungryWorkSpeedMul: 0.5,
  /** Morale penalty when Keep food store is empty. */
  starvingArmyMoralePenalty: 25,
  /** Carrier & worker locomotion (m/s). */
  citizenWalkSpeedMs: 2.0,
  roadSpeedMultiplier: 1.4,
  trackSpeedMultiplier: 1.2,
  forestSpeedMultiplier: 0.7,
  /** Carrier capacity & load/unload duration (s). */
  carrierCapacity: 8,
  carrierTransferS: 1.0,
  /** Workshop input & yard output capacities (L1 base + per-level expansion). */
  workshopInputMax: 8,
  workshopInputMaxByLevel: [8, 12, 16, 20, 24] as readonly [number, number, number, number, number],
  workshopYardMax: 24,
  workshopYardMaxByLevel: [24, 34, 44, 56, 68] as readonly [number, number, number, number, number],
/** A yard's goods wait the longer the more of them the town has: this many points a unit, up to the limit (4 points = 1 m of the way). */
  plentyPenaltyPerUnit: 1.2,
  plentyMaxPenalty: 240,
  yardPickupThreshold: 4,
  /** Role allocator guarantees at least 4 free carriers (+1 builder if building). */
  minFreeCarriers: 4,
  builderShareOfFree: 0.3,
  maxBuildersPerSite: 3,
  /** Worker threat flee distance & return delay (s). */
  workerFleeRadiusM: 32,
  workerReturnDelayS: 6,
  /** Building level multipliers (L1–L5; L4–L5 require matching Keep era) & upgrade builder-seconds. */
  levelCostMul: [1.0, 1.5, 2.5, 3.5, 5.0] as readonly [number, number, number, number, number],
  levelSpeedMul: [1.0, 1.6, 2.3, 2.9, 3.5] as readonly [number, number, number, number, number],
  /** Deterministic bonus output efficiency per recipe cycle by level (L1: +0%, L2: +15%, L3: +30%, L4: +50%, L5: +75%). */
  levelOutputBonus: [0, 0.15, 0.3, 0.5, 0.75] as readonly [number, number, number, number, number],
  /** House tax multiplier by level (wealthier burghers in upgraded stone houses). */
  houseTaxMulByLevel: [1.0, 1.12, 1.25, 1.4, 1.55] as readonly [number, number, number, number, number],
  /** Keep passive income per minute by Keep level (gold/min). */
  keepTaxPerMinByLevel: [24, 32, 42, 54, 68] as readonly [number, number, number, number, number],
  /** Storehouse carrier cargo bonus & logistics speed multiplier (from highest active Storehouse level). */
  storehouseCarrierBonusByLevel: [0, 2, 4, 6, 8] as readonly [number, number, number, number, number],
  storehouseSpeedMulByLevel: [1.0, 1.06, 1.12, 1.18, 1.25] as readonly [number, number, number, number, number],
  /** Barracks & Gun Foundry recruitment / refit speed multiplier by level. */
  recruitSpeedByLevel: [1.0, 1.25, 1.55, 1.85, 2.2] as readonly [number, number, number, number, number],
  upgradeBuilderS: 15,
  buildBaseBuilderS: 14,
  demolishRefundFrac: 0.5,
  /** Keep L1–5 parameters (L1–3 Middle Ages, L4 Early Modern, L5 19th Century; marchland KEEP_LEVELS). */
  keepLevels: [
    { level: 1, reachM: 280, farmReachM: 340, maxBarracksLevel: 1, maxHp: 1800, arrowIntervalS: 1.0, arrowRangeM: 55, arrowDamage: 9, cost: {} as ResourceMap, upgradeS: 0 },
    { level: 2, reachM: 330, farmReachM: 390, maxBarracksLevel: 2, maxHp: 2600, arrowIntervalS: 0.75, arrowRangeM: 58, arrowDamage: 11, cost: { gold: 250, timber: 60, stone: 120 } as ResourceMap, upgradeS: 60 },
    { level: 3, reachM: 380, farmReachM: 440, maxBarracksLevel: 3, maxHp: 3600, arrowIntervalS: 0.5, arrowRangeM: 62, arrowDamage: 13, cost: { gold: 500, timber: 100, stone: 240 } as ResourceMap, upgradeS: 60 },
    { level: 4, reachM: 420, farmReachM: 480, maxBarracksLevel: 4, maxHp: 4800, arrowIntervalS: 0.4, arrowRangeM: 66, arrowDamage: 16, cost: { gold: 1200, planks: 200, stone: 400, iron: 40 } as ResourceMap, upgradeS: 180 },
    { level: 5, reachM: 460, farmReachM: 520, maxBarracksLevel: 5, maxHp: 6000, arrowIntervalS: 0.3, arrowRangeM: 70, arrowDamage: 20, cost: { gold: 2200, planks: 300, stone: 600, iron: 120 } as ResourceMap, upgradeS: 240 },
  ] as const,
  /** Placement rules (docs/ECONOMY.md §7). */
  ownBuildingExtendM: 70,
  enemyKeepMinDistM: 90,
  maxGroundRiseM: 2.2,
  minBuildingClearanceM: 1.5,
  maxBuildingsPerSide: 64,
  /** Market trade lot size, narrowing buy/sell spread by highest Market level, and passive stall toll income (gold/min). */
  marketLotSize: 10,
  marketSellMul: 0.6,
  marketBuyMul: 1.6,
  marketSellMulByLevel: [0.6, 0.7, 0.78, 0.84, 0.9] as readonly [number, number, number, number, number],
  marketBuyMulByLevel: [1.6, 1.45, 1.32, 1.22, 1.12] as readonly [number, number, number, number, number],
  marketTollPerMinByLevel: [0, 6, 12, 20, 30] as readonly [number, number, number, number, number],
  /** Chapel morale bonus by highest active Chapel level. */
  chapelMoraleBonus: 6,
  chapelMoraleByLevel: [6, 9, 12, 15, 18] as readonly [number, number, number, number, number],
  /** Well coverage radius (m) & newcomer growth interval multiplier by level. */
  wellRadiusByLevel: [40, 52, 65, 78, 92] as readonly [number, number, number, number, number],
  wellGrowthMulByLevel: [0.75, 0.65, 0.56, 0.48, 0.42] as readonly [number, number, number, number, number],
  /** Watchtower garrison slots, extra ranged reach (m) & fire rate multiplier by level. */
  watchtowerGarrisonCap: 4,
  watchtowerGarrisonByLevel: [4, 6, 8, 10, 12] as readonly [number, number, number, number, number],
  watchtowerRangeBonusM: 12,
  watchtowerRangeBonusByLevel: [12, 16, 20, 25, 30] as readonly [number, number, number, number, number],
  watchtowerFireRateByLevel: [1.0, 1.15, 1.3, 1.45, 1.6] as readonly [number, number, number, number, number],
  /** Road, Wall & Gate costs and HP. */
  roadStonePer10M: 1.0,
  wallStonePer10M: 15,
  wallSegmentLenM: 2.0,
  wallSegmentHp: 260,
  gateCost: { timber: 20, stone: 12 } as ResourceMap,
  gateWidthM: 6.0,
  gateHp: 400,
  gateOpenRadiusM: 9.0,
  /** Forest felling & regrowth (docs/GAMEPLAY.md) with per-level radius & yield scaling. */
  woodcutterFellRadiusM: 48,
  woodcutterFellRadiusByLevel: [48, 56, 64, 74, 84] as readonly [number, number, number, number, number],
  woodcutterTimberPerTree: 8,
  woodcutterTimberByLevel: [8, 10, 12, 14, 16] as readonly [number, number, number, number, number],
  woodcutterChopS: 8,
  saplingRegrowS: 600,
  foresterRegrowMultiplier: 2.0,
  foresterRegrowMulByLevel: [2.0, 2.8, 3.6, 4.5, 5.5] as readonly [number, number, number, number, number],
  foresterRadiusM: 42,
  foresterRadiusByLevel: [42, 54, 66, 78, 90] as readonly [number, number, number, number, number],
  forestCellSizeM: 12,
  /** Farm & Vineyard strip cycles (docs/ECONOMY.md §5–6) with per-level yield & growth speed. */
  farmClearS: 7,
  farmSowS: 5,
  farmGrowS: 60,
  farmHarvestS: 6,
  farmGrainPerStrip: 6,
  farmGrainByLevel: [6, 7, 8, 10, 12] as readonly [number, number, number, number, number],
  farmStripsByLevel: [4, 8, 12, 12, 12] as readonly [number, number, number, number, number],
  vineyardPlantS: 15,
  vineyardGrowS: 110,
  vineyardHarvestS: 7,
  vineyardGrapesPerStrip: 3,
  vineyardGrapesByLevel: [3, 4, 5, 6, 7] as readonly [number, number, number, number, number],
  cropGrowSpeedByLevel: [1.0, 1.12, 1.25, 1.4, 1.55] as readonly [number, number, number, number, number],
  fisherTripS: 10,
  fisherFishPerTrip: 3,
  fisherFishByLevel: [3, 4, 5, 6, 8] as readonly [number, number, number, number, number],
} as const;

export type BuildingTypeId =
  | 'keep'
  | 'house'
  | 'storehouse'
  | 'market'
  | 'tavern'
  | 'chapel'
  | 'well'
  | 'woodcutter'
  | 'sawmill'
  | 'forester'
  | 'hunter'
  | 'quarry'
  | 'farm'
  | 'fisher'
  | 'windmill'
  | 'bakery'
  | 'brewery'
  | 'pigFarm'
  | 'butcher'
  | 'vineyard'
  | 'winery'
  | 'tannery'
  | 'ironMine'
  | 'smelter'
  | 'smithy'
  | 'armourer'
  | 'fletcher'
  | 'stable'
  | 'barracks'
  | 'gunFoundry'
  | 'gunsmith'
  | 'powderMill'
  | 'cathedral'
  | 'townHall'
  | 'manufactory'
  | 'watchtower'
  | 'gate'
  | 'ruin'
  | 'campTent';

export type BuildingBranch =
  | 'town'
  | 'materials'
  | 'food'
  | 'craft'
  | 'military';

export type TerrainRequirement = 'any' | 'forest' | 'lake' | 'stone' | 'ore' | 'openRear';

export interface BuildingRecipe {
  readonly inputs: ResourceMap;
  readonly outputs: ResourceMap;
  readonly cycleS: number;
}

export interface BuildingFootprintBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

export interface BuildingDef {
  readonly id: BuildingTypeId;
  readonly branch: BuildingBranch;
  /** Visual 3D model template key from `maps.ts` (`BuildingKind`). */
  readonly modelKind:
    | 'keep_l1'
    | 'house_l1'
    | 'woodcutter_l1'
    | 'sawmill_l1'
    | 'forester_l1'
    | 'hunter_l1'
    | 'quarry_l1'
    | 'iron_mine_l1'
    | 'farm_l1'
    | 'vineyard_l1'
    | 'winery_l1'
    | 'windmill_l1'
    | 'bakery_l1'
    | 'brewery_l1'
    | 'pig_farm_l1'
    | 'butcher_l1'
    | 'tavern_l1'
    | 'tannery_l1'
    | 'smelter_l1'
    | 'smithy_l1'
    | 'armourer_l1'
    | 'fletcher_l1'
    | 'stable_l1'
    | 'barracks_l1'
    | 'gun_foundry_l1'
    | 'watchtower_l1'
    | 'gate_l1'
    | 'chapel_l1'
    | 'market_l1'
    | 'well_l1'
    | 'storehouse_l1'
    | 'fisher_l1'
    | 'camp_tent_l1'
    | 'ruin_house'
    | 'fortress_donzon';
  readonly cost: ResourceMap;
  readonly maxHp: number;
  readonly workers: number;
  readonly radiusM: number;
  /** Exact local-space XZ bounds reserved for the building's maximum Level 5 geometry (including L4/L5 front machines & Keep bastions). */
  readonly footprintL5: BuildingFootprintBox;
  readonly terrainReq: TerrainRequirement;
  readonly terrainReqDistM?: number;
  /** True if woodcutter/quarry/mine/watchtower can be placed anywhere >= 90 m from enemy keep. */
  readonly anywhereOnMap?: boolean;
  /** True if farm/vineyard gets +60 m keep reach bonus. */
  readonly farmReachBonus?: boolean;
  /** Minimum Keep level required to construct this building (Era 2–3 workshops & Great Buildings). */
  readonly keepLevel?: number;
  /** One per side (Great Building of an Era). */
  readonly unique?: boolean;
  /** Optional custom builder-seconds override for monumental Great Buildings. */
  readonly buildBuilderS?: number;
  readonly maxLevel: 1 | 3 | 5;
  readonly buildable: boolean;
  readonly recipe?: BuildingRecipe;
}

/** All 36 gameplay buildings + Gate, Ruin, Camp Tent (including Era 2-3 Gunsmith, Powder Mill & 3 Great Buildings). */
export const BUILDING_DEFS: Record<BuildingTypeId, BuildingDef> = {
  keep:        { id: 'keep',        branch: 'town',      modelKind: 'keep_l1',        cost: {}, maxHp: 1800, workers: 0, radiusM: 11.5, footprintL5: { minX: -11.4, maxX: 11.4, minZ: -8.1, maxZ: 9.4 }, terrainReq: 'any', maxLevel: 5, buildable: false },
  house:       { id: 'house',       branch: 'town',      modelKind: 'house_l1',       cost: { gold: 40, timber: 10 }, maxHp: 250, workers: 0, radiusM: 5.0, footprintL5: { minX: -4.6, maxX: 5.4, minZ: -4.6, maxZ: 5.7 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  storehouse:  { id: 'storehouse',  branch: 'town',      modelKind: 'storehouse_l1',  cost: { gold: 60, timber: 40, stone: 10 }, maxHp: 400, workers: 1, radiusM: 6.0, footprintL5: { minX: -7.4, maxX: 6.0, minZ: -3.5, maxZ: 6.8 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  market:      { id: 'market',      branch: 'town',      modelKind: 'market_l1',      cost: { gold: 80, timber: 40, stone: 20 }, maxHp: 400, workers: 1, radiusM: 6.0, footprintL5: { minX: -4.2, maxX: 4.2, minZ: -5.2, maxZ: 5.8 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  tavern:      { id: 'tavern',      branch: 'town',      modelKind: 'tavern_l1',      cost: { gold: 80, timber: 30, stone: 10 }, maxHp: 300, workers: 1, radiusM: 5.6, footprintL5: { minX: -4.8, maxX: 6.5, minZ: -3.6, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { ale: 1 }, outputs: { gold: 2 }, cycleS: 5 } },
  chapel:      { id: 'chapel',      branch: 'town',      modelKind: 'chapel_l1',      cost: { gold: 120, timber: 20, stone: 50 }, maxHp: 450, workers: 1, radiusM: 5.8, footprintL5: { minX: -5.4, maxX: 5.4, minZ: -5.4, maxZ: 5.8 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  well:        { id: 'well',        branch: 'town',      modelKind: 'well_l1',        cost: { gold: 25, stone: 15 }, maxHp: 200, workers: 1, radiusM: 3.4, footprintL5: { minX: -2.5, maxX: 2.5, minZ: -2.5, maxZ: 4.2 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  cathedral:   { id: 'cathedral',   branch: 'town',      modelKind: 'chapel_l1',      cost: { gold: 900, planks: 120, stone: 500 }, maxHp: 2400, workers: 0, radiusM: 7.2, footprintL5: { minX: -4.6, maxX: 4.6, minZ: -6.1, maxZ: 5.8 }, terrainReq: 'any', keepLevel: 3, unique: true, buildBuilderS: 240, maxLevel: 1, buildable: true },
  townHall:    { id: 'townHall',    branch: 'town',      modelKind: 'market_l1',      cost: { gold: 1500, planks: 200, stone: 500, iron: 40 }, maxHp: 2600, workers: 0, radiusM: 6.8, footprintL5: { minX: -5.4, maxX: 5.4, minZ: -3.7, maxZ: 5.6 }, terrainReq: 'any', keepLevel: 4, unique: true, buildBuilderS: 240, maxLevel: 1, buildable: true },
  manufactory: { id: 'manufactory', branch: 'town',      modelKind: 'smelter_l1',     cost: { gold: 2400, planks: 300, stone: 600, iron: 160 }, maxHp: 2800, workers: 0, radiusM: 7.2, footprintL5: { minX: -7.2, maxX: 5.9, minZ: -7.4, maxZ: 6.9 }, terrainReq: 'any', keepLevel: 5, unique: true, buildBuilderS: 300, maxLevel: 1, buildable: true },
  woodcutter:  { id: 'woodcutter',  branch: 'materials', modelKind: 'woodcutter_l1',  cost: { gold: 30 }, maxHp: 250, workers: 1, radiusM: 5.2, footprintL5: { minX: -5.3, maxX: 5.2, minZ: -4.9, maxZ: 6.0 }, terrainReq: 'forest', terrainReqDistM: 26, anywhereOnMap: true, maxLevel: 5, buildable: true },
  sawmill:     { id: 'sawmill',     branch: 'materials', modelKind: 'sawmill_l1',     cost: { gold: 60, timber: 30, stone: 10 }, maxHp: 300, workers: 1, radiusM: 6.0, footprintL5: { minX: -7.6, maxX: 4.8, minZ: -4.6, maxZ: 6.1 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { timber: 2 }, outputs: { planks: 2 }, cycleS: 6 } },
  forester:    { id: 'forester',    branch: 'materials', modelKind: 'forester_l1',    cost: { gold: 35, timber: 10 }, maxHp: 250, workers: 1, radiusM: 5.2, footprintL5: { minX: -5.5, maxX: 5.0, minZ: -5.2, maxZ: 5.2 }, terrainReq: 'forest', terrainReqDistM: 26, maxLevel: 5, buildable: true },
  hunter:      { id: 'hunter',      branch: 'food',      modelKind: 'hunter_l1',      cost: { gold: 40, timber: 10 }, maxHp: 250, workers: 1, radiusM: 5.0, footprintL5: { minX: -5.3, maxX: 5.6, minZ: -5.3, maxZ: 4.5 }, terrainReq: 'forest', terrainReqDistM: 26, maxLevel: 5, buildable: true, recipe: { inputs: {}, outputs: { meat: 1, hides: 1 }, cycleS: 14 } },
  quarry:      { id: 'quarry',      branch: 'materials', modelKind: 'quarry_l1',      cost: { gold: 40, timber: 10 }, maxHp: 300, workers: 1, radiusM: 5.6, footprintL5: { minX: -5.3, maxX: 6.0, minZ: -4.5, maxZ: 6.8 }, terrainReq: 'stone', terrainReqDistM: 15, anywhereOnMap: true, maxLevel: 5, buildable: true, recipe: { inputs: {}, outputs: { stone: 1 }, cycleS: 4.8 } },
  farm:        { id: 'farm',        branch: 'food',      modelKind: 'farm_l1',        cost: { gold: 40, timber: 10 }, maxHp: 250, workers: 1, radiusM: 5.8, footprintL5: { minX: -5.9, maxX: 5.7, minZ: -5.4, maxZ: 6.8 }, terrainReq: 'openRear', farmReachBonus: true, maxLevel: 5, buildable: true },
  fisher:      { id: 'fisher',      branch: 'food',      modelKind: 'fisher_l1',      cost: { gold: 40, timber: 10 }, maxHp: 250, workers: 1, radiusM: 5.2, footprintL5: { minX: -5.2, maxX: 5.1, minZ: -5.1, maxZ: 5.8 }, terrainReq: 'lake', terrainReqDistM: 16, maxLevel: 5, buildable: true },
  windmill:    { id: 'windmill',    branch: 'food',      modelKind: 'windmill_l1',    cost: { gold: 70, timber: 30 }, maxHp: 300, workers: 1, radiusM: 6.2, footprintL5: { minX: -7.8, maxX: 7.8, minZ: -5.9, maxZ: 6.4 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { grain: 2 }, outputs: { flour: 2 }, cycleS: 6 } },
  bakery:      { id: 'bakery',      branch: 'food',      modelKind: 'bakery_l1',      cost: { gold: 50, timber: 15, stone: 5 }, maxHp: 300, workers: 1, radiusM: 5.4, footprintL5: { minX: -4.5, maxX: 6.8, minZ: -3.5, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { flour: 1 }, outputs: { bread: 1 }, cycleS: 5 } },
  brewery:     { id: 'brewery',     branch: 'food',      modelKind: 'brewery_l1',     cost: { gold: 60, timber: 25, stone: 10 }, maxHp: 300, workers: 1, radiusM: 5.6, footprintL5: { minX: -5.6, maxX: 4.1, minZ: -4.6, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { grain: 2 }, outputs: { ale: 2 }, cycleS: 8 } },
  pigFarm:     { id: 'pigFarm',     branch: 'food',      modelKind: 'pig_farm_l1',    cost: { gold: 60, timber: 20 }, maxHp: 250, workers: 1, radiusM: 5.8, footprintL5: { minX: -4.8, maxX: 4.8, minZ: -5.6, maxZ: 6.4 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { grain: 1 }, outputs: { meat: 2, hides: 1 }, cycleS: 12 } },
  butcher:     { id: 'butcher',     branch: 'food',      modelKind: 'butcher_l1',     cost: { gold: 60, timber: 15, stone: 10 }, maxHp: 300, workers: 1, radiusM: 5.2, footprintL5: { minX: -3.7, maxX: 5.9, minZ: -3.1, maxZ: 6.6 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { meat: 1 }, outputs: { sausages: 1 }, cycleS: 5 } },
  vineyard:    { id: 'vineyard',    branch: 'food',      modelKind: 'vineyard_l1',    cost: { gold: 70, timber: 20 }, maxHp: 250, workers: 1, radiusM: 5.2, footprintL5: { minX: -3.7, maxX: 4.7, minZ: -3.0, maxZ: 6.8 }, terrainReq: 'openRear', farmReachBonus: true, maxLevel: 5, buildable: true },
  winery:      { id: 'winery',      branch: 'food',      modelKind: 'winery_l1',      cost: { gold: 90, timber: 20, stone: 20 }, maxHp: 300, workers: 1, radiusM: 5.8, footprintL5: { minX: -4.2, maxX: 7.3, minZ: -3.4, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { grapes: 3 }, outputs: { wine: 2 }, cycleS: 12 } },
  tannery:     { id: 'tannery',     branch: 'craft',     modelKind: 'tannery_l1',     cost: { gold: 60, timber: 15, stone: 10 }, maxHp: 300, workers: 1, radiusM: 5.2, footprintL5: { minX: -4.1, maxX: 5.1, minZ: -3.0, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { hides: 1 }, outputs: { leatherArmour: 1 }, cycleS: 8 } },
  ironMine:    { id: 'ironMine',    branch: 'materials', modelKind: 'iron_mine_l1',   cost: { gold: 80, timber: 25 }, maxHp: 300, workers: 1, radiusM: 6.0, footprintL5: { minX: -5.5, maxX: 5.5, minZ: -5.6, maxZ: 6.8 }, terrainReq: 'ore', terrainReqDistM: 15, anywhereOnMap: true, maxLevel: 5, buildable: true, recipe: { inputs: {}, outputs: { ironOre: 1 }, cycleS: 6 } },
  smelter:     { id: 'smelter',     branch: 'craft',     modelKind: 'smelter_l1',     cost: { gold: 90, timber: 20, stone: 30 }, maxHp: 350, workers: 1, radiusM: 6.0, footprintL5: { minX: -4.7, maxX: 5.0, minZ: -5.6, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { timber: 1, ironOre: 2 }, outputs: { iron: 2 }, cycleS: 9 } },
  smithy:      { id: 'smithy',      branch: 'craft',     modelKind: 'smithy_l1',      cost: { gold: 80, timber: 20, stone: 20 }, maxHp: 350, workers: 1, radiusM: 5.8, footprintL5: { minX: -4.8, maxX: 5.1, minZ: -5.9, maxZ: 6.5 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { timber: 1, iron: 1 }, outputs: { weapons: 1 }, cycleS: 7 } },
  armourer:    { id: 'armourer',    branch: 'craft',     modelKind: 'armourer_l1',    cost: { gold: 120, timber: 20, stone: 40 }, maxHp: 350, workers: 1, radiusM: 5.4, footprintL5: { minX: -4.2, maxX: 5.9, minZ: -3.6, maxZ: 6.8 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { iron: 2 }, outputs: { mail: 1 }, cycleS: 12 } },
  fletcher:    { id: 'fletcher',    branch: 'craft',     modelKind: 'fletcher_l1',    cost: { gold: 60, timber: 20 }, maxHp: 250, workers: 1, radiusM: 5.2, footprintL5: { minX: -3.7, maxX: 4.7, minZ: -4.0, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { timber: 1 }, outputs: { bows: 1 }, cycleS: 8 } },
  stable:      { id: 'stable',      branch: 'craft',     modelKind: 'stable_l1',      cost: { gold: 100, timber: 40, stone: 10 }, maxHp: 300, workers: 1, radiusM: 6.0, footprintL5: { minX: -4.6, maxX: 4.6, minZ: -5.6, maxZ: 6.8 }, terrainReq: 'any', maxLevel: 5, buildable: true, recipe: { inputs: { grain: 3 }, outputs: { horses: 1 }, cycleS: 25 } },
  gunsmith:    { id: 'gunsmith',    branch: 'craft',     modelKind: 'smithy_l1',      cost: { gold: 160, planks: 30, stone: 40 }, maxHp: 400, workers: 1, radiusM: 5.6, footprintL5: { minX: -5.4, maxX: 4.5, minZ: -4.3, maxZ: 6.9 }, terrainReq: 'any', keepLevel: 4, buildBuilderS: 24, maxLevel: 5, buildable: true, recipe: { inputs: { iron: 1, timber: 1 }, outputs: { muskets: 1 }, cycleS: 10 } },
  powderMill:  { id: 'powderMill',  branch: 'craft',     modelKind: 'windmill_l1',    cost: { gold: 140, planks: 30, stone: 30 }, maxHp: 300, workers: 1, radiusM: 6.4, footprintL5: { minX: -5.8, maxX: 4.9, minZ: -6.2, maxZ: 6.9 }, terrainReq: 'any', keepLevel: 4, buildBuilderS: 22, maxLevel: 5, buildable: true, recipe: { inputs: { timber: 2, stone: 1 }, outputs: { powder: 2 }, cycleS: 9 } },
  barracks:    { id: 'barracks',    branch: 'military',  modelKind: 'barracks_l1',    cost: { gold: 100, timber: 30, stone: 30 }, maxHp: 450, workers: 0, radiusM: 6.5, footprintL5: { minX: -4.8, maxX: 6.4, minZ: -4.3, maxZ: 6.3 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  gunFoundry:  { id: 'gunFoundry',  branch: 'military',  modelKind: 'gun_foundry_l1', cost: { gold: 150, timber: 40, stone: 60 }, maxHp: 500, workers: 1, radiusM: 6.0, footprintL5: { minX: -3.8, maxX: 5.0, minZ: -5.3, maxZ: 6.9 }, terrainReq: 'any', maxLevel: 5, buildable: true },
  watchtower:  { id: 'watchtower',  branch: 'military',  modelKind: 'watchtower_l1',  cost: { gold: 40, timber: 15, stone: 60 }, maxHp: 900, workers: 0, radiusM: 3.8, footprintL5: { minX: -3.1, maxX: 4.3, minZ: -3.1, maxZ: 3.9 }, terrainReq: 'any', anywhereOnMap: true, maxLevel: 5, buildable: true },
  gate:        { id: 'gate',        branch: 'military',  modelKind: 'gate_l1',        cost: { timber: 20, stone: 12 }, maxHp: 400, workers: 0, radiusM: 3.2, footprintL5: { minX: -3.2, maxX: 3.2, minZ: -3.2, maxZ: 3.2 }, terrainReq: 'any', anywhereOnMap: true, maxLevel: 1, buildable: true },
  ruin:        { id: 'ruin',        branch: 'town',      modelKind: 'ruin_house',     cost: {}, maxHp: 150, workers: 0, radiusM: 4.8, footprintL5: { minX: -4.6, maxX: 5.4, minZ: -4.6, maxZ: 5.7 }, terrainReq: 'any', maxLevel: 1, buildable: false },
  campTent:    { id: 'campTent',    branch: 'military',  modelKind: 'camp_tent_l1',   cost: {}, maxHp: 220, workers: 0, radiusM: 3.8, footprintL5: { minX: -3.8, maxX: 3.8, minZ: -3.8, maxZ: 3.8 }, terrainReq: 'any', maxLevel: 1, buildable: false },
};

/** Returns the 4 world-space XZ corners of a building's reserved Level 5 bounding box (optionally padded outward by `padM`). */
export function buildingFootprintL5Corners(
  type: BuildingTypeId,
  x: number,
  z: number,
  yawRad: number,
  padM = 0,
): readonly [readonly [number, number], readonly [number, number], readonly [number, number], readonly [number, number]] {
  const fp = BUILDING_DEFS[type].footprintL5;
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const minX = fp.minX - padM;
  const maxX = fp.maxX + padM;
  const minZ = fp.minZ - padM;
  const maxZ = fp.maxZ + padM;
  return [
    [x + minX * c + minZ * s, z - minX * s + minZ * c],
    [x + maxX * c + minZ * s, z - maxX * s + minZ * c],
    [x + maxX * c + maxZ * s, z - maxX * s + maxZ * c],
    [x + minX * c + maxZ * s, z - minX * s + maxZ * c],
  ];
}

/** Returns the world-space center and circumradius of a building's reserved Level 5 bounding box. */
export function buildingFootprintL5CenterAndRadius(
  type: BuildingTypeId,
  x: number,
  z: number,
  yawRad: number,
): { readonly cx: number; readonly cz: number; readonly radiusM: number; readonly halfW: number; readonly halfD: number } {
  const fp = BUILDING_DEFS[type].footprintL5;
  const lx = (fp.minX + fp.maxX) * 0.5;
  const lz = (fp.minZ + fp.maxZ) * 0.5;
  const halfW = (fp.maxX - fp.minX) * 0.5;
  const halfD = (fp.maxZ - fp.minZ) * 0.5;
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  return {
    cx: x + lx * c + lz * s,
    cz: z - lx * s + lz * c,
    radiusM: Math.hypot(halfW, halfD),
    halfW,
    halfD,
  };
}

/**
 * Exact 2D Separating Axis Theorem (SAT) overlap test between two buildings' rotated maximum Level 5 footprints,
 * padded by `clearanceM` so buildings placed at Level 1 can NEVER clip into each other when upgraded to Level 5
 * at any rotation angle.
 */
export function buildingsOverlapAtMaxLevel(
  typeA: BuildingTypeId,
  ax: number,
  az: number,
  yawA: number,
  typeB: BuildingTypeId,
  bx: number,
  bz: number,
  yawB: number,
  clearanceM: number = ECONOMY.minBuildingClearanceM,
): boolean {
  const halfPad = clearanceM * 0.5;
  const ca = buildingFootprintL5Corners(typeA, ax, az, yawA, halfPad);
  const cb = buildingFootprintL5Corners(typeB, bx, bz, yawB, halfPad);
  const cosA = Math.cos(yawA);
  const sinA = Math.sin(yawA);
  const cosB = Math.cos(yawB);
  const sinB = Math.sin(yawB);
  const axes: readonly (readonly [number, number])[] = [
    [cosA, -sinA],
    [sinA, cosA],
    [cosB, -sinB],
    [sinB, cosB],
  ];
  for (let i = 0; i < 4; i++) {
    const [nx, nz] = axes[i]!;
    let aMin = Infinity;
    let aMax = -Infinity;
    for (let j = 0; j < 4; j++) {
      const p = ca[j]!;
      const d = p[0] * nx + p[1] * nz;
      if (d < aMin) aMin = d;
      if (d > aMax) aMax = d;
    }
    let bMin = Infinity;
    let bMax = -Infinity;
    for (let j = 0; j < 4; j++) {
      const p = cb[j]!;
      const d = p[0] * nx + p[1] * nz;
      if (d < bMin) bMin = d;
      if (d > bMax) bMax = d;
    }
    if (aMax <= bMin || bMax <= aMin) return false;
  }
  return true;
}

/** O(1) rotated local-space point-in-box check against a building's reserved Level 5 footprint padded by `padM`. */
export function pointNearBuildingFootprintL5(
  type: BuildingTypeId,
  bx: number,
  bz: number,
  yawRad: number,
  px: number,
  pz: number,
  padM = 0,
): boolean {
  const fp = BUILDING_DEFS[type].footprintL5;
  const dx = px - bx;
  const dz = pz - bz;
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const lx = dx * c - dz * s;
  const lz = dx * s + dz * c;
  return lx >= fp.minX - padM && lx <= fp.maxX + padM && lz >= fp.minZ - padM && lz <= fp.maxZ + padM;
}

/** Military equipment goods produced by order-regulated armament workshops (started at 0 orders, ordered via Barracks). */
export const EQUIPMENT_GOODS: readonly GoodId[] = [
  'weapons',
  'bows',
  'mail',
  'leatherArmour',
  'horses',
];

export const EQUIPMENT_WORKSHOP_TYPES: readonly BuildingTypeId[] = [
  'smithy',
  'fletcher',
  'armourer',
  'tannery',
  'stable',
  'gunsmith',
  'powderMill',
];

export const GOOD_TO_WORKSHOP: Partial<Record<GoodId, BuildingTypeId>> = {
  weapons: 'smithy',
  bows: 'fletcher',
  mail: 'armourer',
  leatherArmour: 'tannery',
  horses: 'stable',
  muskets: 'gunsmith',
  powder: 'powderMill',
};

export function isEquipmentWorkshop(type: BuildingTypeId): boolean {
  return (
    type === 'smithy' ||
    type === 'fletcher' ||
    type === 'armourer' ||
    type === 'tannery' ||
    type === 'stable' ||
    type === 'gunsmith' ||
    type === 'powderMill'
  );
}

/** Era 2+ blackpowder armament workshops (order-regulated subset of equipment workshops). */
export function isFirearmWorkshop(type: BuildingTypeId): boolean {
  return type === 'gunsmith' || type === 'powderMill';
}

export interface TransportLevelDef {
  readonly level: 1 | 2 | 3;
  readonly capacity: number;
  readonly pace: number;
  readonly keepLevel: number;
  readonly seconds: number;
  readonly cost: ResourceMap;
}

/**
 * Transport upgrade levels (imported from FPS/marchland):
 *   - L1: On foot (8 goods, 1.0x speed)
 *   - L2: Handcarts / Taczki (14 goods, 1.0x speed; 120g + 60 timber, 45 s)
 *   - L3: Horse & Wagon / Wozy konne (20 goods, 1.35x speed; Keep L2, 260g + 100 timber + 6 horses, 60 s)
 */
export const TRANSPORT_LEVELS: readonly TransportLevelDef[] = [
  { level: 1, capacity: ECONOMY.carrierCapacity, pace: 1.0, keepLevel: 1, seconds: 0, cost: {} },
  { level: 2, capacity: 14, pace: 1.0, keepLevel: 1, seconds: 45, cost: { gold: 120, timber: 60 } },
  { level: 3, capacity: 20, pace: 1.35, keepLevel: 2, seconds: 60, cost: { gold: 260, timber: 100, horses: 6 } },
];

/** Tactical stance bonuses imported from FPS/marchland (Shield Wall, Pike Wall, and Era 2–3 Volley Fire). */
export const STANCES = {
  shieldWall: { arrowBlockMul: 2.0, speedMul: 0.65, defenceBonus: 1 },
  pikeWall: { antiCavMul: 2.0, defenceBonus: 3, speedMul: 0.35, negatesFrontalCharge: true },
  volleyFire: { rangeMul: 0.9, moraleShockBonus: 1.2, cadenceStaggerFrac: 0.5, accuracyBonus: 1.08 },
} as const;

/** Hollow Infantry Square formation (360-degree anti-cavalry defense, slow movement, vulnerable to artillery). */
export const SQUARE_FORMATION = {
  speedMul: 0.35,
  reloadMul: 1.54, // ~35% lower fire rate while packed in hollow square
  antiCavMul: 1.8,
  antiCavFlatBonus: 6,
  siegeDamageMul: 1.4,
} as const;

/** Carrier goods priority weights, cart lane spacing, and Keep loading bays (FPS/marchland). */
export const CARRIER_PRIORITY = { high: 1500, low: -900 } as const;
export const CART_SPACING = { wagonGapM: 5.5, barrowGapM: 2.6, laneM: 1.8 } as const;
export const KEEP_BAYS = { count: 10, outM: 2.5, idleFromM: 9 } as const;

/** Barracks regiment reinforcement rules (FPS/marchland REINFORCE). */
export const REINFORCE = { radiusM: 36, quietS: 10, minSeconds: 8 } as const;

/** Artillery firing arc (±15°), Keep battering multiplier (3×), rolling cannonball hits, Army General aura & shatter thresholds. */
export const GUNS = {
  arcRad: (15 * Math.PI) / 180,
  /** Heavy shot (cannonball / mortar shell) deals 3× building damage to Keeps (marchland GUNS.keepFactor). */
  keepFactor: 3,
  rollHitChance: 0.28,
  rollMaxHits: 2,
  rollMoraleShock: 1.1,
} as const;

export const ARMY_CAPTAIN = {
  auraRadiusM: 45,
  moraleBonus: 6,
  rallySpeedMul: 1.25,
  /** Morale shock suffered by every friendly regiment when the General's regiment routs or is wiped out. */
  fallMoraleShock: 10,
  /** Seconds before a new General automatically takes command after the previous General falls. */
  respawnAfterS: 120,
  /** Minimum eligible standing regiments before a General auto-appoints to the strongest regiment. */
  minAutoRegiments: 3,
} as const;

export const SHATTER = {
  maxRouts: 3,
  minStrengthFrac: 0.25,
} as const;

export type UnitTypeId =
  | 'militia'
  | 'pikemen'
  | 'archers'
  | 'swordsmen'
  | 'halberdiers'
  | 'crossbowmen'
  | 'lightCav'
  | 'heavyCav'
  | 'cannon'
  | 'mortar'
  | 'musketeers'
  | 'cuirassiers'
  | 'dragoons'
  | 'falconets'
  | 'culverins'
  | 'lineInfantry'
  | 'riflemen'
  | 'hussars'
  | 'horseGuns'
  | 'fieldGuns';

export const MEDIEVAL_UNIT_TYPES: readonly UnitTypeId[] = [
  'militia',
  'pikemen',
  'archers',
  'swordsmen',
  'halberdiers',
  'crossbowmen',
  'lightCav',
  'heavyCav',
  'cannon',
  'mortar',
];

export const ALL_UNIT_TYPES: readonly UnitTypeId[] = [
  ...MEDIEVAL_UNIT_TYPES,
  'musketeers',
  'cuirassiers',
  'dragoons',
  'falconets',
  'culverins',
  'lineInfantry',
  'riflemen',
  'hussars',
  'horseGuns',
  'fieldGuns',
];

/** Foot ranged units eligible to garrison Watchtowers (Era 1 bows/crossbows + Era 2–3 firearms). */
export type WatchtowerGarrisonUnitType =
  | 'archers'
  | 'crossbowmen'
  | 'musketeers'
  | 'lineInfantry'
  | 'riflemen';

export function isWatchtowerGarrisonUnit(t: UnitTypeId): t is WatchtowerGarrisonUnitType {
  return (
    t === 'archers' ||
    t === 'crossbowmen' ||
    t === 'musketeers' ||
    t === 'lineInfantry' ||
    t === 'riflemen'
  );
}

export type UnitClass = 'infantry' | 'ranged' | 'cavalry' | 'siege';

export interface UnitDef {
  readonly id: UnitTypeId;
  readonly unitClass: UnitClass;
  readonly visualArchetype: 'swordsman' | 'archer' | 'citizen';
  /** Required Barracks level (0 = Keep, 1–3 = Era 1, 4 = Era 2, 5 = Era 3; gunFoundryLevel for artillery). */
  readonly barracksLevel: number;
  readonly gunFoundryLevel: number;
  /** Number of fighting models (guns for artillery) and townspeople crew drawn from town. */
  readonly count: number;
  readonly crewCount: number;
  /** Full regiment recruitment cost (docs/UNITS.md §2). */
  readonly cost: ResourceMap;
  /** Per-man equipment list (used for refit diff & disband return). */
  readonly equipPerMan: ResourceMap;
  readonly hp: number;
  readonly attack: number;
  readonly defence: number;
  /** Frontal melee defence bonus from carrying a shield (FPS/marchland shieldDefence). */
  readonly shieldDefence?: number;
  /** Armour damage mitigation fraction (0..0.45). */
  readonly armour: number;
  readonly meleeDamage: number;
  readonly morale: number;
  readonly walkSpeedMs: number;
  readonly runSpeedMs: number;
  /** Front-arc missile shield block probability (0..0.80). */
  readonly shieldBlock: number;
  /** Bonus melee attack against cavalry (pikemen +8, halberdiers +6, lineInfantry +6). */
  readonly antiCavBonus: number;
  /** Melee weapon reach (m). */
  readonly weaponReachM: number;
  /** Cavalry/infantry charge attack bonus & morale shock. */
  readonly chargeAttackBonus: number;
  readonly chargeMoraleShock: number;
  /** True for firearm units (musket ball pierces shields & armour, gunshot & smoke FX). */
  readonly firearm?: boolean;
  /** Seconds to limber/unlimber an artillery piece before moving or firing (marchland GUNS). */
  readonly limberS?: number;
  /** Hand-traverse aiming angular speed when unlimbered (rad/s). */
  readonly aimTurnRadS?: number;
  /** Number of draft horses drawing a limbered gun (0 = crew/oxen off-board, 2 or 4 = visible horse team). */
  readonly teamHorses?: number;
  /** Ranged / siege weapon parameters (undefined for pure melee). */
  readonly ranged?: {
    readonly minRangeM: number;
    readonly maxRangeM: number;
    readonly damage: number;
    readonly armorPierce: number;
    readonly reloadS: number;
    readonly splashRadiusM: number;
    readonly buildingDamage: number;
    readonly projectileSpeedMs: number;
    /** Accuracy multiplier relative to baseline firearm/ranged spread (< 1 = tighter aim, e.g. riflemen 0.6). */
    readonly spreadFactor?: number;
    /** Rolling cannonball bounce/skid distance past impact point (m), bowling through ranks. */
    readonly rollDistM?: number;
    readonly kind: 'arrow' | 'bolt' | 'cannonball' | 'mortar' | 'musketball';
  };
  /** Militia home-defence radius limit (115 m, no building attacks). */
  readonly homeDefenceRadiusM?: number;
  /** Valid refit target types across all eras (marchland REARM.paths). */
  readonly refitTargets: readonly UnitTypeId[];
  /** Approximate gold-equivalent cost for balance-matrix cheaper-counter verification. */
  readonly valueGold: number;
}

/**
 * Canonical 20 Marchland regiment types across 3 Ages (imported & tuned from anbow1/marchland):
 *   Era 1 (Middle Ages): militia, pikemen, archers, swordsmen, halberdiers, crossbowmen, lightCav, heavyCav, cannon, mortar
 *   Era 2 (Early Modern, Barracks/Foundry L4): musketeers, cuirassiers, dragoons, falconets, culverins
 *   Era 3 (19th Century, Barracks/Foundry L5): lineInfantry, riflemen, hussars, horseGuns, fieldGuns
 */
export const UNIT_DEFS: Record<UnitTypeId, UnitDef> = {
  militia: {
    id: 'militia', unitClass: 'infantry', visualArchetype: 'swordsman',
    barracksLevel: 0, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 30, timber: 12 }, equipPerMan: { timber: 1 },
    hp: 24, attack: 4, defence: 5, shieldDefence: 1, armour: 0.0, meleeDamage: 4, morale: 45,
    walkSpeedMs: 1.4, runSpeedMs: 3.1, shieldBlock: 0.20, antiCavBonus: 0, weaponReachM: 1.6,
    chargeAttackBonus: 1, chargeMoraleShock: 1, homeDefenceRadiusM: 115,
    refitTargets: ['pikemen', 'archers', 'swordsmen', 'halberdiers', 'crossbowmen', 'musketeers', 'lineInfantry', 'riflemen'],
    valueGold: 54,
  },
  pikemen: {
    id: 'pikemen', unitClass: 'infantry', visualArchetype: 'swordsman',
    barracksLevel: 1, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 50, leatherArmour: 12, weapons: 12 }, equipPerMan: { leatherArmour: 1, weapons: 1 },
    hp: 30, attack: 6, defence: 7, shieldDefence: 1.5, armour: 0.20, meleeDamage: 5, morale: 60,
    walkSpeedMs: 1.4, runSpeedMs: 2.9, shieldBlock: 0.35, antiCavBonus: 8, weaponReachM: 3.0,
    chargeAttackBonus: 1, chargeMoraleShock: 2,
    refitTargets: ['halberdiers', 'swordsmen', 'musketeers', 'lineInfantry'],
    valueGold: 278,
  },
  archers: {
    id: 'archers', unitClass: 'ranged', visualArchetype: 'archer',
    barracksLevel: 1, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 50, leatherArmour: 12, bows: 12 }, equipPerMan: { leatherArmour: 1, bows: 1 },
    hp: 24, attack: 3, defence: 3, armour: 0.20, meleeDamage: 3, morale: 50,
    walkSpeedMs: 1.4, runSpeedMs: 3.1, shieldBlock: 0.0, antiCavBonus: 0, weaponReachM: 1.4,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    ranged: { minRangeM: 6, maxRangeM: 64, damage: 20, armorPierce: 0.0, reloadS: 6, splashRadiusM: 0, buildingDamage: 1.5, projectileSpeedMs: 45, kind: 'arrow' },
    refitTargets: ['crossbowmen', 'musketeers', 'riflemen'],
    valueGold: 254,
  },
  swordsmen: {
    id: 'swordsmen', unitClass: 'infantry', visualArchetype: 'swordsman',
    barracksLevel: 2, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 90, weapons: 12, mail: 12 }, equipPerMan: { weapons: 1, mail: 1 },
    hp: 36, attack: 9, defence: 9, shieldDefence: 2, armour: 0.40, meleeDamage: 7, morale: 75,
    walkSpeedMs: 1.4, runSpeedMs: 2.7, shieldBlock: 0.35, antiCavBonus: 0, weaponReachM: 1.6,
    chargeAttackBonus: 2, chargeMoraleShock: 3,
    refitTargets: ['halberdiers', 'musketeers', 'lineInfantry'],
    valueGold: 378,
  },
  halberdiers: {
    id: 'halberdiers', unitClass: 'infantry', visualArchetype: 'swordsman',
    barracksLevel: 2, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 100, weapons: 12, mail: 12 }, equipPerMan: { weapons: 1, mail: 1 },
    hp: 34, attack: 7, defence: 6, shieldDefence: 1.5, armour: 0.35, meleeDamage: 6, morale: 70,
    walkSpeedMs: 1.4, runSpeedMs: 2.7, shieldBlock: 0.45, antiCavBonus: 8, weaponReachM: 3.6,
    chargeAttackBonus: 2, chargeMoraleShock: 3,
    refitTargets: ['swordsmen', 'musketeers', 'lineInfantry'],
    valueGold: 388,
  },
  crossbowmen: {
    id: 'crossbowmen', unitClass: 'ranged', visualArchetype: 'archer',
    barracksLevel: 2, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 80, timber: 12, leatherArmour: 12, bows: 12 }, equipPerMan: { timber: 1, leatherArmour: 1, bows: 1 },
    hp: 26, attack: 4, defence: 5, armour: 0.20, meleeDamage: 4, morale: 55,
    walkSpeedMs: 1.4, runSpeedMs: 2.9, shieldBlock: 0.30, antiCavBonus: 0, weaponReachM: 1.4,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    ranged: { minRangeM: 6, maxRangeM: 56, damage: 30, armorPierce: 0.60, reloadS: 10, splashRadiusM: 0, buildingDamage: 2.0, projectileSpeedMs: 60, kind: 'bolt' },
    refitTargets: ['musketeers', 'riflemen'],
    valueGold: 308,
  },
  lightCav: {
    id: 'lightCav', unitClass: 'cavalry', visualArchetype: 'swordsman',
    barracksLevel: 2, gunFoundryLevel: 0, count: 8, crewCount: 8,
    cost: { gold: 100, leatherArmour: 8, weapons: 8, horses: 8 }, equipPerMan: { leatherArmour: 1, weapons: 1, horses: 1 },
    hp: 40, attack: 7, defence: 5, shieldDefence: 1, armour: 0.20, meleeDamage: 6, morale: 65,
    walkSpeedMs: 3.6, runSpeedMs: 8.5, shieldBlock: 0.20, antiCavBonus: 0, weaponReachM: 1.9,
    chargeAttackBonus: 8, chargeMoraleShock: 9,
    refitTargets: ['heavyCav', 'dragoons', 'hussars'],
    valueGold: 380,
  },
  heavyCav: {
    id: 'heavyCav', unitClass: 'cavalry', visualArchetype: 'swordsman',
    barracksLevel: 3, gunFoundryLevel: 0, count: 8, crewCount: 8,
    cost: { gold: 160, weapons: 8, mail: 8, horses: 8 }, equipPerMan: { weapons: 1, mail: 1, horses: 1 },
    hp: 52, attack: 10, defence: 9, shieldDefence: 2, armour: 0.45, meleeDamage: 8, morale: 85,
    walkSpeedMs: 3.6, runSpeedMs: 7.5, shieldBlock: 0.30, antiCavBonus: 0, weaponReachM: 2.1,
    chargeAttackBonus: 12, chargeMoraleShock: 15,
    refitTargets: ['cuirassiers', 'hussars'],
    valueGold: 480,
  },
  cannon: {
    id: 'cannon', unitClass: 'siege', visualArchetype: 'citizen',
    barracksLevel: 0, gunFoundryLevel: 1, count: 2, crewCount: 6,
    cost: { gold: 140, timber: 12, iron: 12 }, equipPerMan: {},
    hp: 80, attack: 0, defence: 0, armour: 0.0, meleeDamage: 0, morale: 55,
    walkSpeedMs: 0.9, runSpeedMs: 0.9, shieldBlock: 0.70, antiCavBonus: 0, weaponReachM: 1.5,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    limberS: 12, aimTurnRadS: 0.12, teamHorses: 0,
    ranged: { minRangeM: 10, maxRangeM: 72, damage: 28, armorPierce: 0.80, reloadS: 15, splashRadiusM: 1.1, buildingDamage: 24, projectileSpeedMs: 105, rollDistM: 9, kind: 'cannonball' },
    refitTargets: [],
    valueGold: 248,
  },
  mortar: {
    id: 'mortar', unitClass: 'siege', visualArchetype: 'citizen',
    barracksLevel: 0, gunFoundryLevel: 2, count: 1, crewCount: 5,
    cost: { gold: 200, stone: 8, iron: 10 }, equipPerMan: {},
    hp: 120, attack: 0, defence: 0, armour: 0.0, meleeDamage: 0, morale: 60,
    walkSpeedMs: 0.6, runSpeedMs: 0.6, shieldBlock: 0.80, antiCavBonus: 0, weaponReachM: 1.5,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    limberS: 20, aimTurnRadS: 0.08, teamHorses: 0,
    ranged: { minRangeM: 28, maxRangeM: 90, damage: 18, armorPierce: 0.45, reloadS: 20, splashRadiusM: 2.6, buildingDamage: 80, projectileSpeedMs: 50, kind: 'mortar' },
    refitTargets: [],
    valueGold: 294,
  },
  // ---- Era 2 · Early Modern (Keep 4, Barracks/Foundry 4) ----
  musketeers: {
    id: 'musketeers', unitClass: 'ranged', visualArchetype: 'archer',
    barracksLevel: 4, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 110, muskets: 12, powder: 12, leatherArmour: 12 }, equipPerMan: { muskets: 1, powder: 1, leatherArmour: 1 },
    hp: 28, attack: 5, defence: 5, armour: 0.20, meleeDamage: 4, morale: 60,
    walkSpeedMs: 1.4, runSpeedMs: 3.0, shieldBlock: 0.0, antiCavBonus: 0, weaponReachM: 1.4,
    chargeAttackBonus: 0, chargeMoraleShock: 0, firearm: true,
    ranged: { minRangeM: 5, maxRangeM: 58, damage: 38, armorPierce: 0.75, reloadS: 12, splashRadiusM: 0, buildingDamage: 2.0, projectileSpeedMs: 150, spreadFactor: 1.45, kind: 'musketball' },
    refitTargets: ['lineInfantry', 'riflemen'],
    valueGold: 434,
  },
  cuirassiers: {
    id: 'cuirassiers', unitClass: 'cavalry', visualArchetype: 'swordsman',
    barracksLevel: 4, gunFoundryLevel: 0, count: 8, crewCount: 8,
    cost: { gold: 190, horses: 8, weapons: 8, mail: 8, powder: 8 }, equipPerMan: { horses: 1, weapons: 1, mail: 1, powder: 1 },
    hp: 54, attack: 10, defence: 9, armour: 0.45, meleeDamage: 8, morale: 85,
    walkSpeedMs: 3.6, runSpeedMs: 7.6, shieldBlock: 0.25, antiCavBonus: 0, weaponReachM: 2.0,
    chargeAttackBonus: 12, chargeMoraleShock: 14,
    refitTargets: ['hussars'],
    valueGold: 542,
  },
  dragoons: {
    id: 'dragoons', unitClass: 'cavalry', visualArchetype: 'swordsman',
    barracksLevel: 4, gunFoundryLevel: 0, count: 10, crewCount: 10,
    cost: { gold: 130, horses: 10, muskets: 10, powder: 10, leatherArmour: 10 }, equipPerMan: { horses: 1, muskets: 1, powder: 1, leatherArmour: 1 },
    hp: 44, attack: 7, defence: 6, armour: 0.20, meleeDamage: 5, morale: 70,
    walkSpeedMs: 3.6, runSpeedMs: 8.0, shieldBlock: 0.0, antiCavBonus: 0, weaponReachM: 1.9,
    chargeAttackBonus: 7, chargeMoraleShock: 6, firearm: true,
    ranged: { minRangeM: 5, maxRangeM: 54, damage: 36, armorPierce: 0.70, reloadS: 11, splashRadiusM: 0, buildingDamage: 1.0, projectileSpeedMs: 150, spreadFactor: 1.5, kind: 'musketball' },
    refitTargets: ['hussars'],
    valueGold: 560,
  },
  falconets: {
    id: 'falconets', unitClass: 'siege', visualArchetype: 'citizen',
    barracksLevel: 0, gunFoundryLevel: 4, count: 2, crewCount: 4,
    cost: { gold: 110, timber: 6, iron: 8, powder: 6 }, equipPerMan: {},
    hp: 60, attack: 0, defence: 0, armour: 0.0, meleeDamage: 0, morale: 60,
    walkSpeedMs: 1.8, runSpeedMs: 1.8, shieldBlock: 0.60, antiCavBonus: 0, weaponReachM: 1.5,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    limberS: 6, aimTurnRadS: 0.30, teamHorses: 2,
    ranged: { minRangeM: 8, maxRangeM: 85, damage: 26, armorPierce: 0.80, reloadS: 11, splashRadiusM: 0.9, buildingDamage: 16, projectileSpeedMs: 120, rollDistM: 8, kind: 'cannonball' },
    refitTargets: [],
    valueGold: 220,
  },
  culverins: {
    id: 'culverins', unitClass: 'siege', visualArchetype: 'citizen',
    barracksLevel: 0, gunFoundryLevel: 4, count: 2, crewCount: 6,
    cost: { gold: 220, timber: 10, iron: 16, powder: 12 }, equipPerMan: {},
    hp: 90, attack: 0, defence: 0, armour: 0.0, meleeDamage: 0, morale: 60,
    walkSpeedMs: 0.9, runSpeedMs: 0.9, shieldBlock: 0.70, antiCavBonus: 0, weaponReachM: 1.5,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    limberS: 15, aimTurnRadS: 0.10, teamHorses: 4,
    ranged: { minRangeM: 12, maxRangeM: 122, damage: 34, armorPierce: 0.85, reloadS: 15, splashRadiusM: 1.1, buildingDamage: 42, projectileSpeedMs: 140, rollDistM: 11, kind: 'cannonball' },
    refitTargets: [],
    valueGold: 400,
  },
  // ---- Era 3 · 19th Century (Keep 5, Barracks/Foundry 5) ----
  lineInfantry: {
    id: 'lineInfantry', unitClass: 'ranged', visualArchetype: 'archer',
    barracksLevel: 5, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 120, muskets: 12, powder: 12 }, equipPerMan: { muskets: 1, powder: 1 },
    hp: 32, attack: 8, defence: 7, armour: 0.05, meleeDamage: 6, morale: 72,
    walkSpeedMs: 1.4, runSpeedMs: 3.0, shieldBlock: 0.0, antiCavBonus: 3, weaponReachM: 1.9,
    chargeAttackBonus: 2, chargeMoraleShock: 3, firearm: true,
    ranged: { minRangeM: 5, maxRangeM: 66, damage: 36, armorPierce: 0.85, reloadS: 10, splashRadiusM: 0, buildingDamage: 2.0, projectileSpeedMs: 170, spreadFactor: 1.35, kind: 'musketball' },
    refitTargets: ['riflemen'],
    valueGold: 336,
  },
  riflemen: {
    id: 'riflemen', unitClass: 'ranged', visualArchetype: 'archer',
    barracksLevel: 5, gunFoundryLevel: 0, count: 12, crewCount: 12,
    cost: { gold: 150, muskets: 12, powder: 12, iron: 12 }, equipPerMan: { muskets: 1, powder: 1, iron: 1 },
    hp: 26, attack: 3, defence: 3, armour: 0.05, meleeDamage: 4, morale: 50,
    walkSpeedMs: 1.4, runSpeedMs: 3.2, shieldBlock: 0.0, antiCavBonus: 0, weaponReachM: 1.4,
    chargeAttackBonus: 0, chargeMoraleShock: 0, firearm: true,
    ranged: { minRangeM: 5, maxRangeM: 92, damage: 36, armorPierce: 0.85, reloadS: 20, splashRadiusM: 0, buildingDamage: 1.0, projectileSpeedMs: 200, spreadFactor: 0.78, kind: 'musketball' },
    refitTargets: ['lineInfantry'],
    valueGold: 450,
  },
  hussars: {
    id: 'hussars', unitClass: 'cavalry', visualArchetype: 'swordsman',
    barracksLevel: 5, gunFoundryLevel: 0, count: 8, crewCount: 8,
    cost: { gold: 150, horses: 8, weapons: 8 }, equipPerMan: { horses: 1, weapons: 1 },
    hp: 46, attack: 10, defence: 7, armour: 0.10, meleeDamage: 7, morale: 90,
    walkSpeedMs: 3.8, runSpeedMs: 9.2, shieldBlock: 0.0, antiCavBonus: 0, weaponReachM: 1.9,
    chargeAttackBonus: 12, chargeMoraleShock: 12,
    refitTargets: [],
    valueGold: 358,
  },
  horseGuns: {
    id: 'horseGuns', unitClass: 'siege', visualArchetype: 'citizen',
    barracksLevel: 0, gunFoundryLevel: 5, count: 2, crewCount: 6,
    cost: { gold: 150, timber: 6, iron: 10, powder: 8 }, equipPerMan: {},
    hp: 70, attack: 0, defence: 0, armour: 0.0, meleeDamage: 0, morale: 65,
    walkSpeedMs: 2.8, runSpeedMs: 2.8, shieldBlock: 0.65, antiCavBonus: 0, weaponReachM: 1.5,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    limberS: 5, aimTurnRadS: 0.30, teamHorses: 4,
    ranged: { minRangeM: 8, maxRangeM: 102, damage: 28, armorPierce: 0.82, reloadS: 11, splashRadiusM: 1.0, buildingDamage: 20, projectileSpeedMs: 150, rollDistM: 9, kind: 'cannonball' },
    refitTargets: [],
    valueGold: 280,
  },
  fieldGuns: {
    id: 'fieldGuns', unitClass: 'siege', visualArchetype: 'citizen',
    barracksLevel: 0, gunFoundryLevel: 5, count: 2, crewCount: 8,
    cost: { gold: 260, timber: 10, iron: 20, powder: 16 }, equipPerMan: {},
    hp: 100, attack: 0, defence: 0, armour: 0.0, meleeDamage: 0, morale: 65,
    walkSpeedMs: 1.4, runSpeedMs: 1.4, shieldBlock: 0.70, antiCavBonus: 0, weaponReachM: 1.5,
    chargeAttackBonus: 0, chargeMoraleShock: 0,
    limberS: 10, aimTurnRadS: 0.18, teamHorses: 4,
    ranged: { minRangeM: 12, maxRangeM: 142, damage: 36, armorPierce: 0.88, reloadS: 13, splashRadiusM: 1.2, buildingDamage: 48, projectileSpeedMs: 170, rollDistM: 20, kind: 'cannonball' },
    refitTargets: [],
    valueGold: 480,
  },
};

export const COMBAT = {
  /** Army caps & barracks queue limits (docs/UNITS.md & docs/CAMPAIGN.md). */
  skirmishArmyCap: 100,
  /** What Skirmish offers to choose from; the largest only where there is a mouse. */
  skirmishArmyCaps: [100, 200, 300],
  campaignArmyCap: 200,
  campaignRegimentMaxMen: 20,
  barracksQueueMax: 3,
  /** Upkeep in gold per soldier per minute; > 60 s unpaid applies −15 max morale. */
  upkeepGoldPerManPerMin: 0.2,
  unpaidGraceS: 60,
  unpaidMoralePenalty: 15,
  /** Refit & reinforcement parameters (docs/UNITS.md §5 & GAMEPLAY.md §6). */
  refitRadiusM: 40,
  refitDurationS: 20,
  reinforceRadiusM: 40,
  reinforceOutOfCombatS: 5,
  reinforcePerManS: 2.5,
  /** Melee cadence & hit probability tuning (calibrated for 45–75 s equal duels!). */
  meleeSwingIntervalS: 1.45,
  baseHitChance: 0.40,
  hitChancePerPoint: 0.042,
  minHitChance: 0.08,
  maxHitChance: 0.80,
  /** Flank & rear combat bonuses (GAMEPLAY.md §6: flank charge breaks in 10–15 s!). */
  flankAttackBonus: 5,
  rearAttackBonus: 9,
  flankMoraleShock: 14,
  rearMoraleShock: 24,
  flankDamageMul: 1.35,
  rearDamageMul: 1.65,
  /** Elevation modifiers (GAMEPLAY.md §5). */
  elevationHeightThresholdM: 1.2,
  downhillRangeBonusFrac: 0.15,
  downhillChargeBonusFrac: 0.25,
  uphillMeleeAttackPenalty: 1,
  /** Charge impact speed threshold & brace negation vs pikes/halberds. */
  chargeMinSpeedMs: 3.2,
  chargeDurationS: 4.5,
  /** Missile accuracy & directional firing-arc tuning (normal formations fire ±55° forward; Hollow Square fires 360°). */
  missileBaseAccuracy: 0.27,
  missileLooseReduction: 0.40,
  missileForestCover: 0.35,
  rangedFrontArcRad: (55 * Math.PI) / 180,
  rangedWheelTurnRadS: 1.8,
  /** Riflemen skirmishers ignore forest accuracy penalties and gain +15% cover when standing in woods. */
  riflemenForestCoverBonus: 0.15,
  /** Field blackpowder logistics (8 full volleys carried; auto-resupplied within 55 m of Keep/Storehouse/Barracks or via town powder stock). */
  firearmMaxAmmoVolleys: 8,
  firearmResupplyRadiusM: 55,
  firearmResupplyIntervalS: 8,
  firearmLowAmmoReloadMul: 1.8,
  /** Foot with firearms fire by ranks (one rank a volley, the next volleyGapS later; each shot shakes enemy morale). */
  volleyGapS: 4.0,
  volleyShockPerBall: 0.35,
  /** Stranded formation regrouping: anchor returns to living soldiers & replans in column if lagging out of combat. */
  regroupLagM: 28,
  regroupWalledLagM: 8,
  regroupAfterS: 5.0,
  /** Dismounted Dragoons fight as steady foot musketeers (no anti-cav vulnerability, +25% accuracy, -20% reload time). */
  dragoonDismountedWalkMs: 1.5,
  dragoonDismountedRunMs: 3.1,
  dragoonDismountedAccMul: 1.25,
  dragoonDismountedReloadMul: 0.8,
  /** Morale recovery, rout & rally thresholds. */
  routThresholdMorale: 10,
  rallyThresholdMorale: 36,
  moraleRecoveryOutOfCombatPerS: 2.6,
  moraleLossPerCasualtyFrac: 46,
  /** Fatigue / Stamina (0 = fresh / 100% stamina, 1 = exhausted / 0% stamina). */
  fatigueRunPerS: 0.014,
  fatigueCavRunPerS: 0.026,
  fatigueMeleePerS: 0.018,
  fatigueChargeCostCav: 0.22,
  fatigueChargeCostInf: 0.12,
  fatigueRecoverIdlePerS: 0.025,
  fatigueRecoverWalkPerS: 0.006,
  fatigueExhaustedAttackPenalty: 2,
  fatigueExhaustedDefencePenalty: 2,
  fatigueNoChargeThreshold: 0.82,
  fatigueChargeScaleMin: 0.25,
  /** Captain bonuses & death shock (docs/GAMEPLAY.md §6). */
  captainDeathMoraleShock: 12,
  missingCaptainAttackPenalty: 1,
  missingCaptainMaxMoralePenalty: 10,
  missingCaptainRallySpeedMul: 0.5,
  /** Two Veteran tiers (0.6 and 1.5 kills/man: +1 atk/def, +8 max morale, +12% accuracy each). */
  vetTier1KillsPerMan: 0.6,
  vetTier2KillsPerMan: 1.5,
  vetAttackBonusPerTier: 1,
  vetDefenceBonusPerTier: 1,
  vetMaxMoraleBonusPerTier: 8,
  vetAccuracyBonusPerTier: 0.12,
  /** Guard stance response radius (m) & Skirmish kite distance (m). */
  guardRadiusM: 12,
  skirmishKeepDistM: 32,
  /** Strategic capture points (docs/GAMEPLAY.md §5 & marchland RULES.md §2). */
  captureRadiusM: 30,
  captureTimeS: 20,
  captureIncomePerMin: {
    mine: { ironOre: 8, gold: 6 } as ResourceMap,
    quarry: { stone: 10, gold: 6 } as ResourceMap,
    village: { gold: 18, grain: 6 } as ResourceMap,
  },
} as const;

/** Ladders and siege towers, carried by foot regiments to an enemy wall. */
export type SiegeGearKind = 'ladders' | 'tower';

export const SIEGE_GEAR = {
  ladders: {
    cost: { timber: 14 } as ResourceMap,
    keepLevel: 1,
    /** Seconds the regiment stands knocking it together, and raising it at the wall. */
    buildS: 10,
    raiseS: 5,
    hp: 220,
    /** March speed of the regiment carrying it, and of men going over the wall by it. */
    carrySpeedMul: 0.88,
    climbSpeedMul: 0.34,
    /** Damage per second while a defending regiment works at it with nobody holding the wall-foot. */
    pushedOffPerS: 34,
  },
  tower: {
    cost: { timber: 40, planks: 12, leatherArmour: 4 } as ResourceMap,
    keepLevel: 2,
    buildS: 40,
    raiseS: 8,
    hp: 1100,
    carrySpeedMul: 0.45,
    climbSpeedMul: 0.68,
    pushedOffPerS: 22,
  },
  /** Width of the way over the wall (half, m) and how far it reaches to either side of the wall (m). */
  halfWidthM: 2.1,
  reachM: 3.8,
  /** How near to the wall the gear is set up (m), and how near defenders must be to throw it down (m). */
  plantM: 5.4,
  defendM: 7.5,
  /** Men on the rungs fight badly, and fall when the ladder goes. */
  climbAttackPenalty: 3,
  climbDefencePenalty: 2,
  fallDamage: 16,
  /** Where the regiment goes once over (m behind the wall). */
  beyondM: 11,
} as const;

/** Fires in the town (sim/fire.ts). Heat runs from 0 to 1. */
export const FIRE = {
  startHeat: 0.16,
  /** From a spark to full blaze in about 70 s if nobody comes. */
  growPerS: 0.012,
  /** Share of the building eaten each second at full heat. */
  burnPerS: 0.011,
  stopsWorkFrom: 0.2,
  spreadsFrom: 0.55,
  spreadGapM: 3.5,
  spreadPerS: 0.03,
  /** Each of the townsfolk at the fire takes this much heat off it, more with a well at hand. */
  dousePerS: 0.0065,
  maxHelpers: 7,
  helpWithinM: 60,
  wellM: 45,
  wellMul: 1.6,
  /** A downpour alone puts a fire out in under a minute. */
  rainPerS: 0.03,
  igniteBy: { arrow: 0.012, bolt: 0.004, cannonball: 0.05, mortar: 0.22, musketball: 0 },
  torchPerBlow: 0.0045,
  neverBurns: ['keep', 'well', 'quarry', 'gate', 'ruin'] as readonly string[],
  stone: ['chapel', 'cathedral', 'watchtower', 'townHall', 'ironMine'] as readonly string[],
  stoneMul: 0.4,
} as const;

/** Mending: buildings by the builders for a share of their cost, walls and gates by masons for stone. */
export const REPAIR = {
  costShare: 0.4,
  /** One pair of hands takes this long from ruin to whole. */
  builderS: 75,
  wallHpPerS: 9,
  wallsAtOnce: 4,
  stonePerWallHp: 0.006,
  safeM: 40,
} as const;

/** Rain and mud. Seconds between showers, how much they slow and spoil at their worst (0..1 = share lost). */
export const WEATHER = {
  firstRainS: [360, 660] as readonly [number, number],
  rainS: [100, 210] as readonly [number, number],
  dryS: [300, 620] as readonly [number, number],
  /** Clouds gather and part in this long; the ground turns to mud, and dries, in these. */
  gatherS: 18,
  soakS: 60,
  dryUpS: 150,
  /** Share of musket shots that do not go off in full rain. */
  misfire: 0.35,
  reloadSlows: { musketball: 0.3, cannonball: 0.15, mortar: 0.15, arrow: 0.1, bolt: 0.1 } as Partial<Record<string, number>>,
  bowAimLoss: 0.15,
  mudSlows: { foot: 0.1, horse: 0.25, guns: 0.35, carts: 0.25 },
  /** Share of a charge's force that deep mud swallows. */
  mudChargeLoss: 0.45,
  /** What full rain leaves of a fire's chances to catch and grow. */
  fireChanceLeft: 0.15,
} as const;

/** The wounded: which share of the fallen is saved, how many beds there are, how long they lie, how they come back. */
export const WOUNDED = {
  keepShare: 0.2,
  keepBeds: 6,
  keepHealS: 150,
  chapelShare: 0.4,
  sharePerLevel: 0.04,
  chapelBeds: 12,
  bedsPerLevel: 4,
  chapelHealS: 75,
  /** A regiment that rests this long, this near to the Keep, a barracks or the chapel takes its men back. */
  quietS: 8,
  rejoinM: 45,
  /** One man every so many seconds; whom nobody fetches in `waitS` goes home as a townsman. */
  gapS: 2,
  waitS: 60,
} as const;

/** Merchant caravans from the markets to the edge of the map and back. */
export const CARAVAN = {
  firstS: 40,
  everyS: 70,
  retryS: 15,
  afterRobberyS: 150,
  /** Units in a load at market level 1, and more for each level. */
  lot: 12,
  lotPerLevel: 3,
  /** Paid for the goods' value (the market itself pays 0.6-0.9). */
  payMul: 1.25,
  payPerLevel: 0.08,
  /** What the town keeps back of each good, and of some of them more. */
  keepsEach: 30,
  keeps: { timber: 90, stone: 70, planks: 40, grain: 40 } as Partial<Record<GoodId, number>>,
  /** Of a load of goods a robber gets this share of the value; gold he gets whole. */
  lootShare: 0.8,
  robM: 9,
  guardM: 24,
  pace: 1.15,
  awayS: 20,
  /** How far from the rim the wagon turns, the length of road it looks for, and how wide it passes enemy Keeps. */
  rimM: 12,
  roadM: 190,
  clearOfKeepM: 90,
  /** The computer sends one idle regiment after a wagon this near to its Keep. */
  aiHuntsM: 150,
} as const;

/** The computer's woodcutters stop above this much timber in store and start again below the lower mark. */
export const AI_TIMBER = { restAbove: 150, workBelow: 80 } as const;

/** When the computer brings ladders and towers: how much wall is worth it, how many it builds, the timber it keeps back. */
export const AI_ESCALADE = { minWallSegments: 8, towerWallSegments: 16, maxGear: 3, keepTimber: 25 } as const;

/** The enemy waves of Defence bring ladders against a walled town from this wave on, and a siege tower from the later one. */
export const DEFENCE_GEAR = { laddersFromWave: 2, towerFromWave: 6 } as const;

/** Skirmish won by holding most of the capture points (switched on in the menu). */
export const POINTS_VICTORY = {
  /** This long in all, and what others' time falls back by each second they do not hold them. */
  holdS: 480,
  decayPerS: 1.5,
  /** Everyone is told when this much is left. */
  warnAtS: [240, 60],
  /** The computer goes for the points itself once an enemy has held them this long. */
  aiContestsAfterS: 90,
} as const;

export const CAMPAIGN = {
  /** Carry-over limits between missions (docs/CAMPAIGN.md §2 & §6). */
  maxCarryOverRegiments: 8,
  carryOverGoldFrac: 0.5,
  carryOverGoldCap: 800,
  /** Mission 1 tribute requirement & timer (30 min = 1800 s). */
  m1Tribute: { gold: 600, bread: 200, weapons: 40 } as ResourceMap,
  m1DeadlineS: 1800,
  routWinS: 180,
  /** Mission 3 relief timer (12 min = 720 s). */
  m3ReliefTimeS: 720,
  m3MarchDelayS: 180,
  /** Mission 4 target & small raid timers starting after 25 min (25, 30, 35 min). */
  m4TargetMen: 160,
  m4TargetRegiments: 10,
  m4RaidTimesS: [1500, 1800, 2100] as readonly [number, number, number],
  /** Mission 5 Fortress sortie, relief & barracks spawn timers. */
  m5WallHpMul: 2.0,
  m5SortieTriggerM: 155,
  m5SortieReturnS: 150,
  m5ReliefTimeS: 900,
  m5BarracksSpawnS: 300,
  m5BreachStarTimeS: 600,
  /** Mission 6: The Gunpowder Bastion (Era 2 siege & counter-battery). */
  m6ReliefTimeS: 660,
  m6BarracksSpawnS: 270,
  /** Defence mode: 9 min to prepare, then ten waves, one every 2.5 min; whoever stands at 34 min has won. */
  defenceFirstWaveS: 540,
  defenceWaveIntervalS: 150,
  defenceWinTimeS: 2040,
  /** The town starts with this much more in store than in a Skirmish. */
  defenceStockMul: 1.6,
  /** The Keep's own garrison by starting age; the player has it from the start and need not feed or pay it. */
  defenceGarrison: [['archers', 'pikemen'], ['musketeers', 'pikemen'], ['lineInfantry', 'riflemen']],
  /** Regiments and men in each of them, wave by wave, on Normal. */
  defenceWaveRegiments: [1, 1, 1, 2, 2, 2, 3, 3, 4, 5],
  defenceWaveMen: [12, 14, 16, 12, 13, 14, 14, 15, 15, 16],
} as const;

