// Pure-TS Deterministic 60 Hz Marchland Simulation Engine (zero three.js or DOM imports!).
// Owns:
//   - TerrainField + MapLayoutSpec + NavGrid (2 m A*) + ForestGrid (12 m clearing)
//   - Fixed 60 Hz step(dtS) driving Economy, Combat, Fair-Economy AI, and Game Modes / Campaign M1–M5
//   - Full deterministic JSON serialization (`toSnapshot` / `fromSnapshot`) + bit-identical `getFingerprint()`!

import {
  ALL_GOODS,
  BUILDING_DEFS,
  CAMPAIGN,
  DIFFICULTY_SETTINGS,
  ECONOMY,
  ERAS,
  SIM,
  START_AGE,
  type BuildingTypeId,
  type EraNumber,
  type GoodId,
} from '../config.ts';
import { getAiProductionMultiplier, getAiReactionIntervalS, stepAiForSide } from './ai.ts';
import { armyCapFrom, countAliveSoldiers, spawnRegiment, stepCombat } from './combat.ts';
import { executeCommand, validateBuildingPlacement } from './commands.ts';
import { countPopulation, spawnCitizen, stepEconomy } from './economy.ts';
import { buildMapLayout, type BuildingKind, type MapLayoutSpec } from './maps.ts';
import { applyMissionSetup, createInitialTutorialSteps, stepScenario } from './modes.ts';
import { NavGrid } from './pathing.ts';
import { walkerOf } from './siege.ts';
import { createWeather, stepWeather } from './weather.ts';
import { stepCaravans } from './caravans.ts';
import { stepWounded } from './wounded.ts';
import { TerrainField } from './terrain.ts';
import { ForestGrid } from './trees.ts';
import type {
  AiPersonality,
  BuildingEntity,
  BuildingLevel,
  CommandResult,
  Difficulty,
  PlacementRejectionReason,
  SideId,
  SideState,
  SimCommand,
  SimInitOptions,
  SimWorldState,
} from './types.ts';

function createEmptyStock(): Record<GoodId, number> {
  const s = {} as Record<GoodId, number>;
  for (const g of ALL_GOODS) s[g] = 0;
  return s;
}

function createSideState(side: SideId, difficulty: Difficulty = 'normal', stockMul = 1): SideState {
  const stock = createEmptyStock();
  const mul = (side === 0 ? DIFFICULTY_SETTINGS[difficulty].playerStockMul : 1.0) * stockMul;
  for (const g of Object.keys(ECONOMY.startingStock) as GoodId[]) {
    stock[g] = Math.round((ECONOMY.startingStock[g] ?? 0) * mul);
  }
  return {
    side,
    stock,
    ledger: [],
    currentBucketProduced: {},
    currentBucketConsumed: {},
    ledgerAccumS: 0,
    unpaidUpkeepS: 0,
    unpaidPenaltyActive: false,
    armyStarving: false,
    hasChapel: false,
    totalKills: 0,
    totalLosses: 0,
    buildingsLost: 0,
    tributePaid: false,
    equipmentOrders: {},
    savedFormations: [],
    transportLevel: 1,
    upgradingTransportTo: null,
    transportUpgradeTimerS: 0,
    generalRegimentId: null,
    generalFellAtS: -1e9,
  };
}

function mapVisualKindToBuildingType(kind: BuildingKind): BuildingTypeId {
  switch (kind) {
    case 'keep_l1':
    case 'fortress_donzon':
      return 'keep';
    case 'house_l1':
      return 'house';
    case 'woodcutter_l1':
      return 'woodcutter';
    case 'sawmill_l1':
      return 'sawmill';
    case 'forester_l1':
      return 'forester';
    case 'hunter_l1':
      return 'hunter';
    case 'quarry_l1':
      return 'quarry';
    case 'iron_mine_l1':
      return 'ironMine';
    case 'farm_l1':
      return 'farm';
    case 'vineyard_l1':
      return 'vineyard';
    case 'winery_l1':
      return 'winery';
    case 'windmill_l1':
      return 'windmill';
    case 'bakery_l1':
      return 'bakery';
    case 'brewery_l1':
      return 'brewery';
    case 'pig_farm_l1':
      return 'pigFarm';
    case 'butcher_l1':
      return 'butcher';
    case 'tavern_l1':
      return 'tavern';
    case 'tannery_l1':
      return 'tannery';
    case 'smelter_l1':
      return 'smelter';
    case 'smithy_l1':
      return 'smithy';
    case 'armourer_l1':
      return 'armourer';
    case 'fletcher_l1':
      return 'fletcher';
    case 'stable_l1':
      return 'stable';
    case 'barracks_l1':
      return 'barracks';
    case 'gun_foundry_l1':
      return 'gunFoundry';
    case 'watchtower_l1':
      return 'watchtower';
    case 'gate_l1':
      return 'gate';
    case 'chapel_l1':
      return 'chapel';
    case 'market_l1':
      return 'market';
    case 'well_l1':
      return 'well';
    case 'storehouse_l1':
      return 'storehouse';
    case 'fisher_l1':
      return 'fisher';
    case 'camp_tent_l1':
      return 'campTent';
    case 'ruin_house':
      return 'ruin';
  }
}

export interface SimSnapshot {
  readonly version: 1;
  readonly options: SimInitOptions;
  readonly state: SimWorldState;
}

/**
 * Forward-compatible save migration (ported from Marchland save.ts `upgrade`):
 * backfills any newly introduced goods, side/building/regiment fields on older snapshots so saves never crash!
 */
export function upgradeSnapshot(state: SimWorldState): SimWorldState {
  (state as { sideCount?: 2 | 3 }).sideCount ??= 2;
  state.walls ??= [];
  state.gates ??= [];
  state.roads ??= [];
  state.outcrops ??= [];
  state.capturePoints ??= [];
  state.alerts ??= [];
  state.fxEvents ??= [];
  state.timeline ??= [];

  for (const side of state.sides) {
    if (!side) continue;
    side.stock ??= createEmptyStock();
    for (const g of ALL_GOODS) {
      if (side.stock[g] === undefined || !Number.isFinite(side.stock[g])) side.stock[g] = 0;
    }
    side.ledger ??= [];
    side.currentBucketProduced ??= {};
    side.currentBucketConsumed ??= {};
    side.equipmentOrders ??= {};
    side.savedFormations ??= [];
    side.goodPriorities ??= {};
    side.transportLevel ??= 1;
    side.upgradingTransportTo ??= null;
    side.transportUpgradeTimerS ??= 0;
    side.aiWaveMode ??= 'gather';
    side.aiWaveIds ??= [];
    side.aiWaveStartMen ??= 0;
    side.aiStageTimerS ??= 0;
    side.aiWalled ??= false;
    if (side.generalRegimentId === undefined) side.generalRegimentId = null;
    side.generalFellAtS ??= -1e9;
  }

  for (const b of state.buildings) {
    b.inputs ??= {};
    b.yard ??= {};
    b.buildCostNeeded ??= {};
    b.buildCostDelivered ??= {};
    b.strips ??= [];
    b.recruitQueue ??= [];
    b.garrisonRegimentIds ??= [];
    b.garrisonType ??= null;
    b.garrisonCount ??= 0;
    b.pendingOrders ??= 0;
  }

  for (const r of state.regiments) {
    if ((r.unitType as string) === 'landsknechts') r.unitType = 'halberdiers';
    r.orderQueue ??= [];
    r.path ??= [];
    r.trail ??= [];
    r.columnLeftM ??= 0;
    r.lagM ??= 0;
    r.paceCapMs ??= 0;
    r.routCount ??= 0;
    r.shattered ??= false;
    r.waitingAtCrossing ??= false;
    r.crossingWaitS ??= 0;
  }

  return state;
}

export class SimEngine {
  readonly options: SimInitOptions;
  readonly layout: MapLayoutSpec;
  readonly terrain: TerrainField;
  readonly nav: NavGrid;
  readonly forest: ForestGrid;
  state: SimWorldState;
  private navDirty = false;
  /** Optional symmetric AI-vs-AI testing switch (enables fair AI on side 0 as well!). */
  aiControlsSide0 = false;
  aiSide0Personality: AiPersonality = 'builder';

  constructor(options: SimInitOptions, restoredState?: SimWorldState) {
    this.options = options;
    this.layout = buildMapLayout(options.mapId);
    this.terrain = new TerrainField(this.layout.terrainConfig);
    this.nav = new NavGrid(this.terrain);

    if (restoredState) {
      this.state = upgradeSnapshot(structuredClone(restoredState));
      this.forest = new ForestGrid(this.state.trees, this.layout.terrainConfig.sizeM);
      this.rebuildNav(false);
      return;
    }

    const seed = options.seed ?? SIM.defaultSeed;
    const mode = options.mode ?? 'skirmish';
    const missionId = mode === 'campaign' ? (options.missionId ?? 1) : null;
    const difficulty = options.difficulty ?? 'normal';
    const aiPersonality = options.aiPersonality ?? (['builder', 'raider', 'knight'] as const)[seed % 3]!;
    const sideCount: 2 | 3 = this.layout.sideCount === 3 ? 3 : 2;
    const startAge: EraNumber =
      mode === 'campaign' ? (missionId === 7 ? 3 : missionId === 6 ? 2 : 1) : (options.startAge ?? 1);
    const fastAges = Boolean(options.fastAges);
    const side2 = createSideState(2, 'normal');
    if (sideCount < 3) side2.absent = true;
    const sides: [SideState, SideState, SideState] = [
      createSideState(0, difficulty, mode === 'defence' ? CAMPAIGN.defenceStockMul : 1),
      createSideState(1, 'normal'),
      side2,
    ];

    const state: SimWorldState = {
      mapId: options.mapId,
      seed,
      tick: 0,
      timeS: 0,
      nextEntityId: 1,
      nextOrderId: 1,
      nextAlertId: 1,
      rngState: (seed * 2654435761) >>> 0 || 1,
      sideCount,
      weather: options.weather && (mode === 'skirmish' || mode === 'defence') ? createWeather(seed) : undefined,
      sides,
      buildings: [],
      walls: [],
      gates: [],
      roads: this.layout.roads.flatMap((poly) => {
        const segs: { x0: number; z0: number; x1: number; z1: number; widthM: number }[] = [];
        for (let i = 0; i + 1 < poly.length; i++) {
          segs.push({
            x0: poly[i]![0],
            z0: poly[i]![1],
            x1: poly[i + 1]![0],
            z1: poly[i + 1]![1],
            widthM: 4.5,
          });
        }
        return segs;
      }),
      trees: this.layout.trees.map((t, idx) => ({
        id: idx + 1,
        species: t.species,
        x: t.x,
        z: t.z,
        yawRad: t.yawRad,
        scale: t.scale,
        state: 'mature',
        regrowTimerS: 0,
        reservedByCitizenId: null,
      })),
      outcrops: [],
      citizens: [],
      regiments: [],
      projectiles: [],
      capturePoints: this.layout.capturePoints.map((cp, idx) => ({
        id: cp.id,
        kind: idx === 0 ? 'village' : idx === 1 ? 'mine' : 'quarry',
        label: cp.label,
        x: cp.x,
        z: cp.z,
        owner: null,
        capturingSide: null,
        captureProgressS: 0,
        incomeAccumS: 0,
      })),
      alerts: [],
      fxEvents: [],
      timeline: [],
      scenario: {
        mode,
        missionId,
        difficulty,
        aiPersonality,
        startAge,
        fastAges,
        pointsVictory: mode === 'skirmish' && Boolean(options.pointsVictory),
        armyCap: mode === 'skirmish' ? armyCapFrom(options.armyCap) : undefined,
        pointsHeldS: [0, 0, 0],
        deadlineS: mode === 'defence' ? CAMPAIGN.defenceWinTimeS : null,
        waveIndex: 0,
        nextWaveTimeS: CAMPAIGN.defenceFirstWaveS,
        firedTriggers: [],
        allEnemyRoutingS: 0,
        playerNoRegimentsS: 0,
        fortressBreachedAtS: null,
        playerCannonsLost: 0,
        tutorialSteps: mode === 'tutorial' ? createInitialTutorialSteps() : [],
        outcome: 'playing',
        outcomeReason: '',
        starsEarned: 0,
      },
      roleAllocTimerS: 0,
      aiTimerS: 0,
      timelineTimerS: 0,
      visualRevision: 1,
    };
    state.nextEntityId = state.trees.length + 10;

    const [pkx, pkz] = this.layout.playerKeepXZ;
    const [ekx, ekz] = this.layout.enemyCenterXZ;
    const thirdKeepXZ = this.layout.thirdKeepXZ;
    // Seed stone & iron ore outcrops directly from shared MapLayoutSpec so 3D rock clusters, minimap & Quarry/Mine placement match 100%
    for (const o of this.layout.outcrops) {
      state.outcrops.push({ kind: o.kind, x: o.x, z: o.z });
    }

    const addCompletedBuilding = (
      side: SideId,
      type: BuildingTypeId,
      x: number,
      z: number,
      yawRad: number,
      isFortressDonzon = false,
      level: BuildingLevel = 1,
    ): BuildingEntity => {
      const def = BUILDING_DEFS[type];
      const maxHp =
        type === 'keep'
          ? (ECONOMY.keepLevels[level - 1]?.maxHp ?? def.maxHp)
          : Math.round(def.maxHp * (1 + (level - 1) * 0.25));
      const b: BuildingEntity = {
        id: state.nextEntityId++,
        side,
        type,
        level,
        x,
        z,
        yawRad,
        hp: maxHp,
        maxHp,
        buildProgress: 1,
        buildCostNeeded: {},
        buildCostDelivered: {},
        upgradingToLevel: null,
        upgradeTimerS: 0,
        paused: false,
        status: 'idle',
        inputs: {},
        yard: {},
        pendingOrders: 0,
        residents: type === 'keep' ? ECONOMY.keepResidents : type === 'house' ? 4 : 0,
        houseFoodRations: type === 'house' ? 5 : 0,
        houseWineCasks: 0,
        hungry: false,
        growthTimerS: 0,
        cycleTimerS: 0,
        yardFullTimerS: 0,
        strips:
          type === 'farm' || type === 'vineyard'
            ? Array.from({ length: ECONOMY.farmStripsByLevel[level - 1] ?? 1 }, () => ({ phase: 'growing' as const, timerS: 20, growth01: 0.35 }))
            : [],
        recruitQueue: [],
        fireCooldownS: 0,
        garrisonRegimentIds: [],
        garrisonType: null,
        garrisonCount: 0,
        isFortressDonzon,
      };
      state.buildings.push(b);
      for (let i = 0; i < b.residents; i++) {
        spawnCitizen(state, side, b);
      }
      return b;
    };

    const keepCoords: readonly (readonly [SideId, number, number])[] = thirdKeepXZ
      ? [
          [0, pkx, pkz],
          [1, ekx, ekz],
          [2, thirdKeepXZ[0], thirdKeepXZ[1]],
        ]
      : [
          [0, pkx, pkz],
          [1, ekx, ekz],
        ];

    if (options.showcaseMode || mode === 'campaign') {
      // Populate from MapLayoutSpec buildings, walls & gates!
      for (const spec of this.layout.buildings) {
        const bType = mapVisualKindToBuildingType(spec.kind);
        if (bType === 'gate') {
          state.gates.push({
            id: state.nextEntityId++,
            side: spec.team,
            x: spec.x,
            z: spec.z,
            yawRad: spec.yawRad,
            hp: ECONOMY.gateHp,
            maxHp: ECONOMY.gateHp,
            openFraction: 0,
            destroyed: false,
          });
        } else {
          addCompletedBuilding(spec.team, bType, spec.x, spec.z, spec.yawRad, spec.kind === 'fortress_donzon');
        }
      }
      for (const w of this.layout.walls) {
        let wSide: SideId = 0;
        let bestD = Infinity;
        for (const [ks, kx, kz] of keepCoords) {
          const d = Math.hypot(w.x - kx, w.z - kz);
          if (d < bestD) {
            bestD = d;
            wSide = ks;
          }
        }
        state.walls.push({
          id: state.nextEntityId++,
          side: wSide,
          x: w.x,
          z: w.z,
          yawRad: w.yawRad,
          hp: ECONOMY.wallSegmentHp,
          maxHp: ECONOMY.wallSegmentHp,
          destroyed: false,
        });
      }

      // Ensure player has a Keep; on Showcase ensure all sides have Keeps + starting regiments!
      if (!state.buildings.some((b) => b.side === 0 && b.type === 'keep')) {
        addCompletedBuilding(0, 'keep', pkx, pkz, thirdKeepXZ ? Math.atan2(-pkx, -pkz) : 0.15);
      }
      if (options.showcaseMode && mode !== 'campaign') {
        if (!state.buildings.some((b) => b.side === 1 && b.type === 'keep')) {
          addCompletedBuilding(1, 'keep', ekx, ekz, thirdKeepXZ ? Math.atan2(-ekx, -ekz) : -Math.PI * 0.5);
        }
        if (thirdKeepXZ && !state.buildings.some((b) => b.side === 2 && b.type === 'keep')) {
          addCompletedBuilding(2, 'keep', thirdKeepXZ[0], thirdKeepXZ[1], Math.atan2(-thirdKeepXZ[0], -thirdKeepXZ[1]));
        }
        if (thirdKeepXZ) {
          for (const [ks, kx, kz] of keepCoords) {
            const ang = Math.atan2(-kx, -kz);
            const fx = Math.sin(ang);
            const fz = Math.cos(ang);
            const rx = Math.cos(ang);
            const rz = -Math.sin(ang);
            spawnRegiment(state, ks, 'swordsmen', kx + fx * 34 - rx * 8, kz + fz * 34 - rz * 8, ang);
            spawnRegiment(state, ks, 'pikemen', kx + fx * 34 + rx * 8, kz + fz * 34 + rz * 8, ang);
            spawnRegiment(state, ks, 'archers', kx + fx * 22, kz + fz * 22, ang);
          }
        } else {
          // Spawn lively opposing medieval armies for immediate playable action!
          spawnRegiment(state, 0, 'swordsmen', pkx + 88, pkz - 2, Math.PI * 0.5);
          spawnRegiment(state, 0, 'pikemen', pkx + 88, pkz + 14, Math.PI * 0.5);
          spawnRegiment(state, 0, 'archers', pkx + 68, pkz - 4, Math.PI * 0.5);
          spawnRegiment(state, 0, 'lightCav', pkx + 68, pkz + 18, Math.PI * 0.5);
          spawnRegiment(state, 1, 'swordsmen', ekx - 42, ekz - 2, -Math.PI * 0.5);
          spawnRegiment(state, 1, 'crossbowmen', ekx - 28, ekz + 10, -Math.PI * 0.5);
          spawnRegiment(state, 1, 'heavyCav', ekx - 40, ekz - 16, -Math.PI * 0.5);
        }
      }
      if (mode === 'campaign' && missionId !== null) {
        applyMissionSetup(state, missionId, options.carryOver);
      }
    } else {
      // Pure minute-one Skirmish / Defence / Tutorial start: Keep + 8 residents + starting stock!
      addCompletedBuilding(0, 'keep', pkx, pkz, thirdKeepXZ ? Math.atan2(-pkx, -pkz) : 0.15);
      if (mode === 'skirmish') {
        addCompletedBuilding(1, 'keep', ekx, ekz, thirdKeepXZ ? Math.atan2(-ekx, -ekz) : -Math.PI * 0.5);
        if (thirdKeepXZ) {
          addCompletedBuilding(2, 'keep', thirdKeepXZ[0], thirdKeepXZ[1], Math.atan2(-thirdKeepXZ[0], -thirdKeepXZ[1]));
        }
      }
      if (mode === 'defence') {
        // The garrison stands before the Keep, on the side the waves come from
        const toFoe = -pkx > 0 ? 1 : -1;
        CAMPAIGN.defenceGarrison[startAge - 1]!.forEach((ut, i) => {
          spawnRegiment(state, 0, ut, pkx + toFoe * 20, pkz + (i - 0.5) * 14, toFoe * Math.PI * 0.5, { noUpkeep: true });
        });
      }
    }

    this.state = state;
    this.forest = new ForestGrid(this.state.trees, this.layout.terrainConfig.sizeM);

    // Starting Age 2 / 3 boost (Skirmish / Defence / Tutorial / Showcase — never Campaign):
    // upgrades every side's Keep, adds Era stock, and places an era-matched Barracks beside each Keep!
    if (startAge > 1 && mode !== 'campaign') {
      const targetKeepLevel = ERAS[startAge - 1]!.keepLevel as BuildingLevel;
      const keepHp = ECONOMY.keepLevels[targetKeepLevel - 1]?.maxHp ?? BUILDING_DEFS.keep.maxHp;
      const extraStock = START_AGE.stock[startAge - 1] ?? {};
      for (const s of state.sides) {
        if (s.absent) continue;
        const keep = state.buildings.find((b) => b.side === s.side && b.type === 'keep' && b.hp > 0);
        if (!keep) continue;
        keep.level = targetKeepLevel;
        keep.maxHp = keepHp;
        keep.hp = keepHp;
        for (const g of Object.keys(extraStock) as GoodId[]) {
          s.stock[g] = (s.stock[g] ?? 0) + (extraStock[g] ?? 0);
        }
        const existingBar = state.buildings.find((b) => b.side === s.side && b.type === 'barracks' && b.hp > 0);
        if (existingBar) {
          existingBar.level = targetKeepLevel;
        } else {
          // Place a completed Barracks at the era's Keep level on the nearest legal site near the Keep
          let placed = false;
          for (let r = 18; r <= 42 && !placed; r += 6) {
            for (let a = 0; a < 16; a++) {
              const ang = keep.yawRad + (a / 16) * Math.PI * 2;
              const bx = Math.round(keep.x + Math.sin(ang) * r);
              const bz = Math.round(keep.z + Math.cos(ang) * r);
              if (validateBuildingPlacement(state, s.side, 'barracks', bx, bz, keep.yawRad, this.terrain, this.forest, false) === 'ok') {
                addCompletedBuilding(s.side, 'barracks', bx, bz, keep.yawRad, false, targetKeepLevel);
                placed = true;
                break;
              }
            }
          }
        }
      }
    }

    this.rebuildNav();
  }

  rebuildNav(invalidatePaths = true): void {
    this.nav.rebuildDynamic(
      this.state.roads,
      this.state.buildings,
      this.state.walls,
      this.state.gates,
      (x, z) => this.forest.isForestAt(x, z),
      this.state.escalades ?? [],
    );
    if (invalidatePaths) {
      // Only invalidate paths that actually cross a newly blocked cell so placing a wall does not trigger an A* storm!
      for (const c of this.state.citizens) {
        if (c.path.length > 0 && c.path.some((p) => !this.nav.isWalkableAt(p.x, p.z, c.side))) {
          c.path = [];
        }
      }
      for (const reg of this.state.regiments) {
        if (reg.path.length > 0 && reg.path.some((p) => !this.nav.isWalkableAt(p.x, p.z, walkerOf(reg)))) {
          reg.path = [];
        }
      }
    }
    this.navDirty = false;
  }

  validatePlacement(
    side: SideId,
    buildingType: BuildingTypeId,
    x: number,
    z: number,
    yawRad: number,
    checkResources = true,
  ): PlacementRejectionReason {
    return validateBuildingPlacement(this.state, side, buildingType, x, z, yawRad, this.terrain, this.forest, checkResources);
  }

  execute(cmd: SimCommand): CommandResult {
    return executeCommand(this.state, cmd, this.terrain, this.nav, this.forest, () => {
      this.navDirty = true;
    });
  }

  /** Advances deterministic simulation by exactly `dtS` (usually `1/60 s`). */
  step(dtS = SIM.fixedStepS): void {
    this.nav.resetTickBudget();
    if (this.navDirty) this.rebuildNav();

    this.state.tick++;
    this.state.timeS += dtS;
    stepWeather(this.state, dtS);

    const aiProdMul = getAiProductionMultiplier(this.state.scenario.difficulty);
    const { forestChanged, burntDown } = stepEconomy(this.state, dtS, this.terrain, this.nav, this.forest, aiProdMul);
    if (forestChanged || burntDown) this.navDirty = true;

    stepCaravans(this.state, dtS, this.nav, this.terrain.halfSizeM);
    stepWounded(this.state, dtS);

    const { navDirty: combatNavDirty } = stepCombat(this.state, dtS, this.terrain, this.nav);
    if (combatNavDirty) this.navDirty = true;

    // Fair-economy AI (Skirmish & AI-vs-AI tests; supports 2 or 3 sides with distinct personalities!)
    if (!this.options.disableAi && this.state.scenario.mode === 'skirmish') {
      this.state.aiTimerS += dtS;
      const reactS = getAiReactionIntervalS(this.state.scenario.difficulty);
      if (this.state.aiTimerS >= reactS) {
        this.state.aiTimerS -= reactS;
        const personalities: readonly AiPersonality[] = ['builder', 'raider', 'knight'];
        const p1Idx = Math.max(0, personalities.indexOf(this.state.scenario.aiPersonality));
        for (const s of this.state.sides) {
          if (s.absent) continue;
          if (s.side === 0 && !this.aiControlsSide0) continue;
          const pers: AiPersonality =
            s.side === 0
              ? this.aiSide0Personality
              : s.side === 1
                ? this.state.scenario.aiPersonality
                : personalities[(p1Idx + 1) % personalities.length]!;
          stepAiForSide(
            this.state,
            s.side,
            pers,
            this.state.scenario.difficulty,
            this.terrain,
            this.nav,
            this.forest,
            () => {
              this.navDirty = true;
            },
          );
        }
      }
    }

    stepScenario(this.state, dtS);

    // Sample timeline telemetry every 30 s for end-screen graphs
    this.state.timelineTimerS += dtS;
    if (this.state.timelineTimerS >= 30) {
      this.state.timelineTimerS -= 30;
      const p0Pop = countPopulation(this.state, 0).total;
      const p1Pop = countPopulation(this.state, 1).total;
      const p0Army = this.state.regiments.filter((r) => r.side === 0).reduce((s, r) => s + countAliveSoldiers(r), 0);
      const p1Army = this.state.regiments.filter((r) => r.side === 1).reduce((s, r) => s + countAliveSoldiers(r), 0);
      const hasP2 = (this.state.sideCount ?? 2) >= 3;
      this.state.timeline.push({
        timeS: Math.round(this.state.timeS),
        p0Pop,
        p0Army,
        p0Gold: Math.floor(this.state.sides[0].stock.gold),
        p1Pop,
        p1Army,
        p1Gold: Math.floor(this.state.sides[1].stock.gold),
        ...(hasP2
          ? {
              p2Pop: countPopulation(this.state, 2).total,
              p2Army: this.state.regiments.filter((r) => r.side === 2).reduce((s, r) => s + countAliveSoldiers(r), 0),
              p2Gold: Math.floor(this.state.sides[2].stock.gold),
            }
          : {}),
      });
    }

    if (this.navDirty) this.rebuildNav();
  }

  /** Drains per-frame audio/visual FX events (cannon blasts, mortar impacts, sword clashes, etc.). */
  drainFxEvents(): SimWorldState['fxEvents'] {
    if (this.state.fxEvents.length === 0) return [];
    const copy = this.state.fxEvents.slice();
    this.state.fxEvents.length = 0;
    return copy;
  }

  /** Serializes full deterministic simulation state for save/load (BRIEF.md F22). */
  toSnapshot(): string {
    const snap: SimSnapshot = {
      version: 1,
      options: this.options,
      state: this.state,
    };
    return JSON.stringify(snap);
  }

  /** Restores an exact bit-deterministic `SimEngine` from a snapshot string. */
  static fromSnapshot(json: string): SimEngine {
    const snap = JSON.parse(json) as SimSnapshot;
    if (snap.version !== 1) throw new Error(`Unsupported snapshot version: ${String(snap.version)}`);
    return new SimEngine(snap.options, snap.state);
  }

  /** Deterministic numeric fingerprint (FNV-1a 32-bit over core state) verifying save/load determinism! */
  getFingerprint(): string {
    let h = 0x811c9dc5;
    const mix = (v: number): void => {
      const iv = Math.round(v * 1000) | 0;
      h ^= iv & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (iv >> 8) & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (iv >> 16) & 0xff;
      h = Math.imul(h, 0x01000193);
      h ^= (iv >> 24) & 0xff;
      h = Math.imul(h, 0x01000193);
    };
    mix(this.state.tick);
    mix(this.state.rngState);
    for (const s of this.state.sides) {
      mix(s.stock.gold);
      mix(s.stock.timber);
      mix(s.stock.stone);
      mix(s.stock.bread);
      mix(s.stock.weapons);
      mix(s.totalKills);
      mix(s.totalLosses);
    }
    for (const b of this.state.buildings) {
      mix(b.id);
      mix(b.hp);
      mix(b.buildProgress);
      mix(b.residents);
      mix(b.houseFoodRations);
    }
    for (const c of this.state.citizens) {
      mix(c.id);
      mix(c.x);
      mix(c.z);
    }
    for (const r of this.state.regiments) {
      mix(r.id);
      mix(r.x);
      mix(r.z);
      mix(r.morale);
      mix(countAliveSoldiers(r));
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
}
