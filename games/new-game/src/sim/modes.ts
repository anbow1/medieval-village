// Pure-TS Game Modes & 5-Mission Campaign Scenario Engine (zero three.js).
// Implements Skirmish, Defence, 7-step Tutorial, and Campaign Missions 1–5 per docs/CAMPAIGN.md & BRIEF.md F20–F21.

import {
  AI_ESCALADE,
  BUILDING_DEFS,
  buildingsOverlapAtMaxLevel,
  CAMPAIGN,
  DEFENCE_GEAR,
  DIFFICULTY_SETTINGS,
  ECONOMY,
  POINTS_VICTORY,
  UNIT_DEFS,
  type BuildingTypeId,
  type UnitTypeId,
} from '../config.ts';
import { countAliveSoldiers, pushAlert, spawnRegiment } from './combat.ts';
import { findKeep, spawnCitizen } from './economy.ts';
import { canCarrySiegeGear } from './siege.ts';
import type {
  BuildingEntity,
  CampaignCarryOver,
  CampaignMissionId,
  RegimentEntity,
  SideId,
  SimWorldState,
  TutorialStepState,
} from './types.ts';

export const TUTORIAL_STEP_IDS = [
  'buildWoodcutter',
  'buildFarmAndHouse',
  'buildMillAndBakery',
  'buildQuarry',
  'recruitMilitia',
  'moveRegiment',
  'buildBarracks',
] as const;

export function createInitialTutorialSteps(): TutorialStepState[] {
  return TUTORIAL_STEP_IDS.map((id) => ({ id, completed: false }));
}

/** Extracts carry-over army (up to 8 veteran regiments) and treasury (50% gold capped at 800) at mission victory. */
export function buildCampaignCarryOver(state: SimWorldState): CampaignCarryOver {
  const playerRegs = state.regiments
    .filter((r) => r.side === 0 && countAliveSoldiers(r) > 0)
    .sort((a, b) => b.veteranTier - a.veteranTier || countAliveSoldiers(b) - countAliveSoldiers(a))
    .slice(0, CAMPAIGN.maxCarryOverRegiments);

  return {
    gold: Math.min(CAMPAIGN.carryOverGoldCap, Math.floor(state.sides[0].stock.gold * CAMPAIGN.carryOverGoldFrac)),
    regiments: playerRegs.map((r) => ({
      unitType: r.unitType,
      aliveMen: countAliveSoldiers(r),
      kills: Math.floor(r.kills),
      veteranTier: r.veteranTier,
    })),
  };
}

/** Places a completed mission-specific building while guaranteeing >= minBuildingClearanceM from every existing building's L5 footprint. */
function placeMissionBuilding(
  state: SimWorldState,
  side: SideId,
  bType: BuildingTypeId,
  x: number,
  z: number,
  yawRad: number,
  level: 1 | 2 | 3 | 4 | 5,
): BuildingEntity {
  const bDef = BUILDING_DEFS[bType];
  const isClear = (cx: number, cz: number): boolean => {
    for (const b of state.buildings) {
      if (b.hp <= 0) continue;
      if (buildingsOverlapAtMaxLevel(bType, cx, cz, yawRad, b.type, b.x, b.z, b.yawRad, ECONOMY.minBuildingClearanceM)) {
        return false;
      }
    }
    return true;
  };
  let px = x;
  let pz = z;
  if (!isClear(px, pz)) {
    outer: for (let rad = 4; rad <= 40; rad += 4) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const cx = Math.round(x + Math.cos(ang) * rad);
        const cz = Math.round(z + Math.sin(ang) * rad);
        if (isClear(cx, cz)) {
          px = cx;
          pz = cz;
          break outer;
        }
      }
    }
  }
  const hpMul = level >= 4 ? 2 : 1;
  const bld: BuildingEntity = {
    id: state.nextEntityId++,
    side,
    type: bType,
    level,
    x: px,
    z: pz,
    yawRad,
    hp: bDef.maxHp * hpMul,
    maxHp: bDef.maxHp * hpMul,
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
    residents: 0,
    houseFoodRations: 0,
    houseWineCasks: 0,
    hungry: false,
    growthTimerS: 0,
    cycleTimerS: 0,
    yardFullTimerS: 0,
    strips: [],
    recruitQueue: [],
    fireCooldownS: 0,
    garrisonRegimentIds: [],
    garrisonType: null,
    garrisonCount: 0,
  };
  state.buildings.push(bld);
  return bld;
}

/** Applies Campaign Mission 1–7 starting units, scenario flags, ruins, walls, and carry-over armies! */
export function applyMissionSetup(
  state: SimWorldState,
  missionId: CampaignMissionId,
  carryOver?: CampaignCarryOver,
): void {
  const diffCfg = DIFFICULTY_SETTINGS[state.scenario.difficulty];
  const scaleEnemyMen = (base: number): number => Math.max(4, Math.min(20, Math.round(base * diffCfg.enemyArmyMul)));

  // Mission 4: Start exclusively inside the conquered central city (118, 0) — single unified settlement with Keep & starting stock!
  if (missionId === 4) {
    // Remove disconnected old western town & eastern camp tents so logistics stay cleanly centered in the conquered city
    const removedIds = new Set<number>();
    state.buildings = state.buildings.filter((b) => {
      if (b.x < 40 || b.x > 180) {
        removedIds.add(b.id);
        return false;
      }
      return true;
    });
    state.citizens = state.citizens.filter((c) => !removedIds.has(c.homeBuildingId));

    // Place Player Keep right in the conquered central city plaza (118, 0) with 8 starting residents!
    const keepDef = BUILDING_DEFS.keep;
    const conqueredKeep: BuildingEntity = {
      id: state.nextEntityId++,
      side: 0,
      type: 'keep',
      level: 1,
      x: 118,
      z: 0,
      yawRad: Math.PI * 0.5,
      hp: keepDef.maxHp,
      maxHp: keepDef.maxHp,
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
      residents: ECONOMY.keepResidents,
      houseFoodRations: 0,
      houseWineCasks: 0,
      hungry: false,
      growthTimerS: 0,
      cycleTimerS: 0,
      yardFullTimerS: 0,
      strips: [],
      recruitQueue: [],
      fireCooldownS: 0,
      garrisonRegimentIds: [],
      garrisonType: null,
      garrisonCount: 0,
      isFortressDonzon: false,
    };
    state.buildings.push(conqueredKeep);
    for (let i = 0; i < ECONOMY.keepResidents; i++) {
      spawnCitizen(state, 0, conqueredKeep);
    }

    const ruinTargets: readonly BuildingTypeId[] = ['house', 'house', 'house', 'bakery', 'windmill', 'market'];
    let rIdx = 0;
    for (const b of state.buildings) {
      if (b.x >= 60 && b.x <= 170) {
        b.side = 0;
        if (b.type === 'ruin') {
          b.ruinTargetType = ruinTargets[rIdx % ruinTargets.length]!;
          rIdx++;
        }
      }
    }
    // Flip any surviving citizens of the central city houses to player side 0
    for (const c of state.citizens) {
      if (c.x >= 60 && c.x <= 170) c.side = 0;
    }

    // Generous conquered-city starting resources scaled by difficulty!
    const stock = state.sides[0].stock;
    stock.gold = Math.max(stock.gold, Math.round(420 * diffCfg.playerStockMul));
    stock.timber = Math.max(stock.timber, Math.round(120 * diffCfg.playerStockMul));
    stock.stone = Math.max(stock.stone, Math.round(60 * diffCfg.playerStockMul));
    stock.bread = Math.max(stock.bread, Math.round(60 * diffCfg.playerStockMul));
    state.visualRevision++;
  }

  const playerKeep = findKeep(state, 0);
  const px = playerKeep?.x ?? -100;
  const pz = playerKeep?.z ?? 0;

  // Apply carried-over treasury & veteran regiments (missions 2–5)
  if (carryOver) {
    state.sides[0].stock.gold = Math.max(state.sides[0].stock.gold, carryOver.gold + 200);
    for (let i = 0; i < carryOver.regiments.length; i++) {
      const cr = carryOver.regiments[i]!;
      const isFortressCamp = missionId === 5 || missionId === 6;
      const sx = isFortressCamp ? -24 + (i % 4) * 16 : px + 24 + (i % 4) * 11;
      const sz = isFortressCamp ? 142 + Math.floor(i / 4) * 12 : pz - 16 + Math.floor(i / 4) * 14;
      const syaw = isFortressCamp ? Math.PI : Math.PI * 0.5;
      spawnRegiment(state, 0, cr.unitType, sx, sz, syaw, {
        count: cr.aliveMen,
        kills: cr.kills,
        veteranTier: cr.veteranTier,
      });
    }
  }

  if (missionId === 1) {
    // Mission 1: Tribute — 30 min deadline; visible Crimson host across the river watching!
    state.scenario.deadlineS = CAMPAIGN.m1DeadlineS;
    const enemyUnits: readonly (readonly [UnitTypeId, number, number])[] = [
      ['heavyCav', 92, -22],
      ['heavyCav', 92, 32],
      ['swordsmen', 86, -4],
      ['swordsmen', 86, 12],
      ['swordsmen', 100, 6],
      ['halberdiers', 94, -2],
      ['halberdiers', 94, 14],
      ['crossbowmen', 108, -2],
      ['crossbowmen', 112, 6],
      ['crossbowmen', 108, 14],
    ];
    for (const [ut, x, z] of enemyUnits) {
      spawnRegiment(state, 1, ut, x, z, -Math.PI * 0.5, { count: scaleEnemyMen(18), noUpkeep: true, scenarioTag: 'm1_invader' });
    }
    pushAlert(state, 0, 'missionInfo', 86, 0, 'M1: Pay 600g / 200 bread / 40 weapons within 30 min');
  } else if (missionId === 2) {
    // Mission 2: Camp Across the River — fortified eastern war camp palisade (open western approach gate) + 3 camp regs + 2 flanking raiders
    const addPalisadeLine = (x0: number, z0: number, x1: number, z1: number): void => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const dist = Math.hypot(dx, dz);
      const segs = Math.max(1, Math.ceil(dist / 1.9));
      const yaw = Math.atan2(-dz, dx);
      for (let i = 0; i < segs; i++) {
        const t = segs === 1 ? 0.5 : (i + 0.5) / segs;
        state.walls.push({
          id: state.nextEntityId++,
          side: 1,
          x: x0 + dx * t,
          z: z0 + dz * t,
          yawRad: yaw,
          hp: Math.round(ECONOMY.wallSegmentHp * 0.65),
          maxHp: Math.round(ECONOMY.wallSegmentHp * 0.65),
          destroyed: false,
        });
      }
    };
    // North, South, East perimeter + Western front wings leaving a 12 m entrance gap at (78, 0..12)
    addPalisadeLine(78, -18, 132, -18);
    addPalisadeLine(78, 30, 132, 30);
    addPalisadeLine(132, -18, 132, 30);
    addPalisadeLine(78, -18, 78, -2);
    addPalisadeLine(78, 14, 78, 30);
    state.visualRevision++;

    spawnRegiment(state, 1, 'swordsmen', 92, 0, -Math.PI * 0.5, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm2_camp' });
    spawnRegiment(state, 1, 'pikemen', 92, 12, -Math.PI * 0.5, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm2_camp' });
    spawnRegiment(state, 1, 'crossbowmen', 106, 6, -Math.PI * 0.5, { count: scaleEnemyMen(14), noUpkeep: true, scenarioTag: 'm2_camp' });
    spawnRegiment(state, 1, 'lightCav', 135, -105, -Math.PI * 0.5, { count: scaleEnemyMen(10), noUpkeep: true, scenarioTag: 'm2_raider_n' });
    spawnRegiment(state, 1, 'lightCav', 135, 110, -Math.PI * 0.5, { count: scaleEnemyMen(10), noUpkeep: true, scenarioTag: 'm2_raider_s' });
    if (state.regiments.filter((r) => r.side === 0).length === 0) {
      spawnRegiment(state, 0, 'swordsmen', px + 26, pz - 8, Math.PI * 0.5, { count: 16 });
      spawnRegiment(state, 0, 'pikemen', px + 26, pz + 8, Math.PI * 0.5, { count: 16 });
      spawnRegiment(state, 0, 'archers', px + 14, pz, Math.PI * 0.5, { count: 16 });
    }
    pushAlert(state, 0, 'missionInfo', 92, 6, 'M2: Clear the fortified enemy war camp across the river');
  } else if (missionId === 3) {
    // Mission 3: Retaking the Village (Valley) — 5 enemy regiments + 4-crossbow tower at central village (x=118)
    const vx = 118;
    const vz = 0;
    const defs: readonly [UnitTypeId, number, number][] = [
      ['swordsmen', vx - 14, vz - 6],
      ['pikemen', vx - 14, vz + 8],
      ['halberdiers', vx + 4, vz - 10],
      ['crossbowmen', vx + 8, vz + 8],
      ['archers', vx + 16, vz],
    ];
    for (const [ut, x, z] of defs) {
      spawnRegiment(state, 1, ut, x, z, -Math.PI * 0.5, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm3_garrison' });
    }
    // Garrison village watchtower with 4 crossbowmen
    const vTower = state.buildings.find((b) => b.type === 'watchtower' && Math.hypot(b.x - vx, b.z - vz) < 40);
    if (vTower) {
      vTower.side = 1;
      vTower.garrisonType = 'crossbowmen';
      vTower.garrisonCount = 4;
    }
    pushAlert(state, 0, 'missionInfo', vx, vz, 'M3: Hold the central village square for 20 s');
  } else if (missionId === 4) {
    pushAlert(state, 0, 'missionInfo', 118, 0, 'M4: Rebuild the conquered city, reach Keep L3 & 160 soldiers (small raids after 25 min)');
  } else if (missionId === 5) {
    // Mission 5: The Fortress — 2x wall/gate HP, 2 crossbowmen per tower, indestructible Donżon.
    // Player army & siege guns wait safely on the southern settlement side of the river (z = 136..158)
    // so the player can expand their southern settlement & economic base before crossing the ford!
    for (const w of state.walls) {
      w.maxHp = Math.round(ECONOMY.wallSegmentHp * CAMPAIGN.m5WallHpMul);
      w.hp = w.maxHp;
    }
    for (const g of state.gates) {
      g.maxHp = Math.round(ECONOMY.gateHp * CAMPAIGN.m5WallHpMul);
      g.hp = g.maxHp;
    }
    for (const b of state.buildings) {
      if (b.side === 1 && b.type === 'watchtower') {
        b.garrisonType = 'crossbowmen';
        b.garrisonCount = 2;
      }
      if (b.side === 1 && b.type === 'keep') {
        b.indestructible = true;
        b.isFortressDonzon = true;
      }
    }

    // Starting siege base resources scaled by difficulty
    const stock = state.sides[0].stock;
    stock.gold = Math.max(stock.gold, Math.round(450 * diffCfg.playerStockMul));
    stock.timber = Math.max(stock.timber, Math.round(120 * diffCfg.playerStockMul));
    stock.stone = Math.max(stock.stone, Math.round(60 * diffCfg.playerStockMul));
    stock.bread = Math.max(stock.bread, Math.round(60 * diffCfg.playerStockMul));

    // Player siege battery & waiting assault regiments stationed south of the river (z = 136..158) beside the southern camp!
    spawnRegiment(state, 0, 'cannon', -12, 148, Math.PI, { count: 2 });
    spawnRegiment(state, 0, 'cannon', 12, 148, Math.PI, { count: 2 });
    spawnRegiment(state, 0, 'mortar', -22, 156, Math.PI, { count: 1 });
    spawnRegiment(state, 0, 'mortar', 22, 156, Math.PI, { count: 1 });
    if (state.regiments.filter((r) => r.side === 0 && r.unitType !== 'cannon' && r.unitType !== 'mortar').length === 0) {
      const defaults: readonly [UnitTypeId, number, number][] = [
        ['swordsmen', -26, 138],
        ['swordsmen', 26, 138],
        ['pikemen', -12, 136],
        ['halberdiers', 12, 136],
        ['crossbowmen', 0, 142],
        ['heavyCav', -36, 148],
      ];
      for (const [ut, x, z] of defaults) {
        spawnRegiment(state, 0, ut, x, z, Math.PI, { count: 16 });
      }
    }

    // Fortress Defenders: outer bailey garrison, gate sortie force, and 2 elite Courtyard Heavy Cav Guard!
    spawnRegiment(state, 1, 'heavyCav', -12, -26, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm5_guard' });
    spawnRegiment(state, 1, 'heavyCav', 12, -26, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm5_guard' });
    spawnRegiment(state, 1, 'heavyCav', -16, 12, 0, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm5_sortie' });
    spawnRegiment(state, 1, 'swordsmen', 16, 12, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm5_sortie' });
    spawnRegiment(state, 1, 'pikemen', -32, -10, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm5_bailey' });
    spawnRegiment(state, 1, 'halberdiers', 32, -10, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm5_bailey' });
    spawnRegiment(state, 1, 'crossbowmen', 0, -2, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm5_bailey' });

    pushAlert(state, 0, 'missionInfo', 0, 160, 'M5: Expand your southern camp, then cross the ford to storm the Fortress');
  } else if (missionId === 6) {
    // Mission 6: The Gunpowder Bastion (Era 2 siege on Fortress map!)
    // Both Player and Crimson Bastion operate in Era 2 (Keep L4, Barracks L4, blackpowder garrisons & field cannons!).
    for (const w of state.walls) {
      w.maxHp = Math.round(ECONOMY.wallSegmentHp * CAMPAIGN.m5WallHpMul);
      w.hp = w.maxHp;
    }
    for (const g of state.gates) {
      g.maxHp = Math.round(ECONOMY.gateHp * CAMPAIGN.m5WallHpMul);
      g.hp = g.maxHp;
    }
    const keepL4Hp = ECONOMY.keepLevels[3]!.maxHp;
    for (const b of state.buildings) {
      if (b.type === 'keep') {
        b.level = 4;
        b.maxHp = keepL4Hp;
        b.hp = keepL4Hp;
        if (b.side === 1) {
          b.indestructible = true;
          b.isFortressDonzon = true;
        }
      } else if (b.type === 'barracks') {
        b.level = 4;
      } else if (b.side === 1 && b.type === 'watchtower') {
        b.garrisonType = 'musketeers';
        b.garrisonCount = 3;
      }
    }

    // Add Era 2 Gunsmith & Powder Mill in player's southern siege camp (cleanly south of camp tents at z = 172!)
    const campSites: readonly (readonly [BuildingTypeId, number, number])[] = [
      ['gunsmith', -34, 188],
      ['powderMill', 34, 188],
    ];
    for (const [bType, bx, bz] of campSites) {
      placeMissionBuilding(state, 0, bType, bx, bz, Math.PI, 4);
    }

    // Generous Era 2 war chest scaled by difficulty
    const stock = state.sides[0].stock;
    stock.gold = Math.max(stock.gold, Math.round(900 * diffCfg.playerStockMul));
    stock.timber = Math.max(stock.timber, Math.round(160 * diffCfg.playerStockMul));
    stock.planks = Math.max(stock.planks, Math.round(120 * diffCfg.playerStockMul));
    stock.stone = Math.max(stock.stone, Math.round(140 * diffCfg.playerStockMul));
    stock.iron = Math.max(stock.iron, Math.round(80 * diffCfg.playerStockMul));
    stock.bread = Math.max(stock.bread, Math.round(90 * diffCfg.playerStockMul));
    stock.muskets = Math.max(stock.muskets, Math.round(36 * diffCfg.playerStockMul));
    stock.powder = Math.max(stock.powder, Math.round(72 * diffCfg.playerStockMul));

    // Player Era 2 siege battery & assault corps south of the river (culverins + falconets + mortar!)
    spawnRegiment(state, 0, 'culverins', -14, 148, Math.PI, { count: 2 });
    spawnRegiment(state, 0, 'falconets', 14, 148, Math.PI, { count: 2 });
    spawnRegiment(state, 0, 'mortar', 0, 156, Math.PI, { count: 1 });
    if (state.regiments.filter((r) => r.side === 0 && UNIT_DEFS[r.unitType].unitClass !== 'siege').length === 0) {
      const defaults: readonly [UnitTypeId, number, number][] = [
        ['musketeers', -24, 138],
        ['musketeers', 24, 138],
        ['pikemen', -10, 136],
        ['pikemen', 10, 136],
        ['dragoons', -36, 146],
        ['cuirassiers', 36, 146],
      ];
      for (const [ut, x, z] of defaults) {
        spawnRegiment(state, 0, ut, x, z, Math.PI, { count: 14 });
      }
    }

    // Crimson Era 2 Gunpowder Bastion defenders + counter-battery culverins & falconets!
    spawnRegiment(state, 1, 'cuirassiers', -14, -26, 0, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm6_guard' });
    spawnRegiment(state, 1, 'musketeers', 0, -24, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm6_guard' });
    spawnRegiment(state, 1, 'cuirassiers', 14, -26, 0, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm6_guard' });
    spawnRegiment(state, 1, 'culverins', -22, -14, 0, { count: 2, noUpkeep: true, scenarioTag: 'm6_battery' });
    spawnRegiment(state, 1, 'falconets', 22, -14, 0, { count: 2, noUpkeep: true, scenarioTag: 'm6_battery' });
    spawnRegiment(state, 1, 'dragoons', -18, 12, 0, { count: scaleEnemyMen(10), noUpkeep: true, scenarioTag: 'm6_sortie' });
    spawnRegiment(state, 1, 'musketeers', 18, 12, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm6_sortie' });
    spawnRegiment(state, 1, 'pikemen', -32, -8, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm6_bailey' });
    spawnRegiment(state, 1, 'musketeers', 32, -8, 0, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm6_bailey' });

    pushAlert(state, 0, 'missionInfo', 0, 160, 'M6: Silence the Era 2 bastion culverins & crush the Gunpowder Guard');
  } else if (missionId === 7) {
    // Mission 7: Grand Battery (Era 3 — 19th Century open-field decisive battle on 'openField')
    const keepL5Hp = ECONOMY.keepLevels[4]!.maxHp;
    const p0Keep = findKeep(state, 0);
    const p1Keep = findKeep(state, 1);
    const px = p0Keep?.x ?? -134;
    const pz = p0Keep?.z ?? 0;
    const ex = p1Keep?.x ?? 136;
    const ez = p1Keep?.z ?? 0;

    for (const b of state.buildings) {
      if (b.type === 'keep') {
        b.level = 5;
        b.maxHp = keepL5Hp;
        b.hp = keepL5Hp;
      } else if (b.type === 'barracks') {
        b.level = 5;
      }
    }

    // Add Era 3 military-industrial annex along the clear open eastern flank of the town (zero overlap with houses/trees!)
    const m7Sites: readonly (readonly [BuildingTypeId, number, number, number, 1 | 2 | 3 | 4 | 5])[] = [
      ['gunFoundry', px + 50, pz - 28, 0.0, 5],
      ['manufactory', px + 68, pz - 28, 0.0, 5],
      ['gunsmith', px + 50, pz + 28, Math.PI, 5],
      ['powderMill', px + 68, pz + 28, Math.PI, 5],
    ];
    for (const [bType, bx, bz, yaw, lvl] of m7Sites) {
      placeMissionBuilding(state, 0, bType, bx, bz, yaw, lvl);
    }
    state.sides[0].hasManufactory = true;

    const stock = state.sides[0].stock;
    stock.gold = Math.max(stock.gold, Math.round(1100 * diffCfg.playerStockMul));
    stock.timber = Math.max(stock.timber, Math.round(180 * diffCfg.playerStockMul));
    stock.planks = Math.max(stock.planks, Math.round(140 * diffCfg.playerStockMul));
    stock.stone = Math.max(stock.stone, Math.round(140 * diffCfg.playerStockMul));
    stock.iron = Math.max(stock.iron, Math.round(110 * diffCfg.playerStockMul));
    stock.bread = Math.max(stock.bread, Math.round(100 * diffCfg.playerStockMul));
    stock.muskets = Math.max(stock.muskets, Math.round(48 * diffCfg.playerStockMul));
    stock.powder = Math.max(stock.powder, Math.round(96 * diffCfg.playerStockMul));

    // Player Era 3 Grand Corps deployed cleanly on the open plain in front of the industrial annex!
    spawnRegiment(state, 0, 'fieldGuns', px + 68, pz - 8, Math.PI * 0.5, { count: 2 });
    spawnRegiment(state, 0, 'horseGuns', px + 68, pz + 8, Math.PI * 0.5, { count: 2 });
    if (state.regiments.filter((r) => r.side === 0 && UNIT_DEFS[r.unitType].unitClass !== 'siege').length === 0) {
      const corps: readonly [UnitTypeId, number, number][] = [
        ['lineInfantry', px + 80, pz - 14],
        ['lineInfantry', px + 80, pz + 14],
        ['riflemen', px + 80, pz - 36],
        ['riflemen', px + 80, pz + 36],
        ['hussars', px + 66, pz - 46],
        ['hussars', px + 66, pz + 46],
      ];
      for (const [ut, rx, rz] of corps) {
        spawnRegiment(state, 0, ut, rx, rz, Math.PI * 0.5, { count: 14 });
      }
    }

    // Crimson Era 3 Imperial Corps & Grand Battery across the open field!
    spawnRegiment(state, 1, 'fieldGuns', ex - 44, ez - 12, -Math.PI * 0.5, { count: 2, noUpkeep: true, scenarioTag: 'm7_battery' });
    spawnRegiment(state, 1, 'fieldGuns', ex - 44, ez + 12, -Math.PI * 0.5, { count: 2, noUpkeep: true, scenarioTag: 'm7_battery' });
    spawnRegiment(state, 1, 'horseGuns', ex - 36, ez, -Math.PI * 0.5, { count: 2, noUpkeep: true, scenarioTag: 'm7_battery' });
    spawnRegiment(state, 1, 'lineInfantry', ex - 58, ez - 22, -Math.PI * 0.5, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'lineInfantry', ex - 58, ez, -Math.PI * 0.5, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'lineInfantry', ex - 58, ez + 22, -Math.PI * 0.5, { count: scaleEnemyMen(16), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'riflemen', ex - 68, ez - 36, -Math.PI * 0.5, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'riflemen', ex - 68, ez + 36, -Math.PI * 0.5, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'cuirassiers', ex - 50, ez - 46, -Math.PI * 0.5, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'cuirassiers', ex - 50, ez + 46, -Math.PI * 0.5, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm7_guard' });
    spawnRegiment(state, 1, 'hussars', ex - 30, ez - 66, -Math.PI * 0.5, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm7_flank' });
    spawnRegiment(state, 1, 'hussars', ex - 30, ez + 66, -Math.PI * 0.5, { count: scaleEnemyMen(12), noUpkeep: true, scenarioTag: 'm7_flank' });

    pushAlert(state, 0, 'missionInfo', px, pz, 'M7: Break the Imperial Grand Battery & destroy the Crimson Era 3 Corps');
  }
}

function orderRegimentsTo(regs: readonly RegimentEntity[], x: number, z: number, targetBldId?: number): void {
  for (const r of regs) {
    if (r.routing || countAliveSoldiers(r) === 0) continue;
    r.order = {
      kind: 'attack',
      x,
      z,
      targetBuildingId: targetBldId,
    };
    r.path = [];
  }
}

/** Steps scenario triggers, Tutorial auto-steps, Defence waves, Campaign M1–M6 & victory/defeat evaluation! */
export function stepScenario(state: SimWorldState, dtS: number): void {
  const sc = state.scenario;
  if (sc.outcome !== 'playing') return;

  const p0Keep = findKeep(state, 0);
  const enemyMul = DIFFICULTY_SETTINGS[sc.difficulty].enemyArmyMul;
  const scaleMen = (base: number): number => Math.max(4, Math.min(20, Math.round(base * enemyMul)));

  // 1. Tutorial 7 state-driven auto-completing steps (BRIEF.md F20)
  if (sc.mode === 'tutorial') {
    const p0Blds = state.buildings.filter((b) => b.side === 0 && b.hp > 0);
    const has = (t: BuildingTypeId) => p0Blds.some((b) => b.type === t);
    const checks: Record<string, boolean> = {
      buildWoodcutter: has('woodcutter'),
      buildFarmAndHouse: has('farm') && has('house'),
      buildMillAndBakery: has('windmill') && has('bakery'),
      buildQuarry: has('quarry'),
      recruitMilitia: state.regiments.some((r) => r.side === 0) || p0Blds.some((b) => b.recruitQueue.length > 0),
      moveRegiment: state.regiments.some((r) => r.side === 0 && (r.order !== null || r.soldiers.some((s) => s.travelM > 4))),
      buildBarracks: has('barracks'),
    };
    let allDone = true;
    for (let i = 0; i < sc.tutorialSteps.length; i++) {
      const step = sc.tutorialSteps[i]!;
      if (!step.completed && checks[step.id]) {
        sc.tutorialSteps[i] = { id: step.id, completed: true };
      }
      if (!sc.tutorialSteps[i]!.completed) allDone = false;
    }
    if (allDone) {
      sc.outcome = 'victory';
      sc.outcomeReason = 'tutorialComplete';
      sc.starsEarned = 3;
    }
    if (!p0Keep) {
      sc.outcome = 'defeat';
      sc.outcomeReason = 'keepLost';
    }
    return;
  }

  // 2. Defence mode: time to prepare, then ten growing waves (CAMPAIGN.defence*; what they bring depends on the Era)
  if (sc.mode === 'defence') {
    if (!p0Keep) {
      sc.outcome = 'defeat';
      sc.outcomeReason = 'keepLost';
      return;
    }
    if (state.timeS >= sc.nextWaveTimeS && sc.waveIndex < 10) {
      sc.waveIndex++;
      sc.nextWaveTimeS = state.timeS + CAMPAIGN.defenceWaveIntervalS;
      const sx = -p0Keep.x > 0 ? 195 : -195;
      const sz = 0;
      const baseCount = CAMPAIGN.defenceWaveRegiments[sc.waveIndex - 1]!;
      const waveCount = Math.max(1, Math.round(baseCount * enemyMul));
      const era = sc.startAge ?? 1;
      let pool: readonly UnitTypeId[];
      if (era >= 3) {
        pool =
          sc.waveIndex <= 3
            ? ['musketeers', 'pikemen', 'dragoons', 'falconets']
            : sc.waveIndex <= 6
              ? ['lineInfantry', 'cuirassiers', 'dragoons', 'horseGuns']
              : ['lineInfantry', 'riflemen', 'hussars', 'cuirassiers', 'horseGuns', 'fieldGuns'];
      } else if (era === 2) {
        pool =
          sc.waveIndex <= 3
            ? ['pikemen', 'musketeers', 'crossbowmen']
            : sc.waveIndex <= 6
              ? ['musketeers', 'cuirassiers', 'dragoons', 'falconets']
              : ['musketeers', 'lineInfantry', 'riflemen', 'cuirassiers', 'hussars', 'culverins'];
      } else {
        pool =
          sc.waveIndex <= 2
            ? ['archers', 'pikemen']
            : sc.waveIndex <= 4
              ? ['pikemen', 'swordsmen', 'archers', 'crossbowmen']
              : sc.waveIndex <= 7
                ? ['swordsmen', 'halberdiers', 'crossbowmen', 'lightCav']
                : ['swordsmen', 'halberdiers', 'musketeers', 'heavyCav', 'crossbowmen', 'mortar'];
      }
      const spawned: RegimentEntity[] = [];
      for (let k = 0; k < waveCount; k++) {
        const ut = pool[(sc.waveIndex + k) % pool.length]!;
        const countOpt = UNIT_DEFS[ut].unitClass === 'siege' ? undefined : scaleMen(CAMPAIGN.defenceWaveMen[sc.waveIndex - 1]!);
        spawned.push(
          spawnRegiment(state, 1, ut, sx, sz + (k - waveCount * 0.5) * 14, Math.atan2(p0Keep.x - sx, p0Keep.z - sz), {
            count: countOpt,
            noUpkeep: true,
          }),
        );
      }
      // Against a walled town the wave brings ladders, later a siege tower
      const walled = state.walls.filter((w) => w.side === 0 && !w.destroyed && w.hp > 0).length >= AI_ESCALADE.minWallSegments;
      if (walled && sc.waveIndex >= DEFENCE_GEAR.laddersFromWave) {
        let towers = sc.waveIndex >= DEFENCE_GEAR.towerFromWave ? 1 : 0;
        for (const r of spawned) {
          if (!canCarrySiegeGear(r) || UNIT_DEFS[r.unitType].ranged) continue;
          r.siegeGear = towers-- > 0 ? 'tower' : 'ladders';
          r.siegeGearLeftS = 0;
        }
      }
      orderRegimentsTo(spawned, p0Keep.x, p0Keep.z, p0Keep.id);
      pushAlert(state, 0, 'waveIncoming', sx, sz, `Wave ${sc.waveIndex}/10`);
    }
    if (state.timeS >= CAMPAIGN.defenceWinTimeS) {
      sc.outcome = 'victory';
      sc.outcomeReason = 'defenceSurvived';
      sc.starsEarned = state.sides[0].buildingsLost === 0 ? 3 : state.sides[0].totalLosses < 40 ? 2 : 1;
    }
    return;
  }

  // 3. Campaign Missions 1–6
  if (sc.mode === 'campaign' && sc.missionId !== null) {
    const m = sc.missionId;

    if (m === 1) {
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'keepLost';
        return;
      }
      if (state.sides[0].tributePaid) {
        sc.outcome = 'victory';
        sc.outcomeReason = 'tributePaid';
        const p0Regs = state.regiments.filter((r) => r.side === 0 && countAliveSoldiers(r) > 0).length;
        sc.starsEarned = p0Regs >= 4 ? 3 : 2;
        return;
      }
      // Deadline elapsed -> invader host assaults player town!
      if (state.timeS >= CAMPAIGN.m1DeadlineS) {
        if (!sc.firedTriggers.includes('m1_assault')) {
          sc.firedTriggers.push('m1_assault');
          const invaders = state.regiments.filter((r) => r.side === 1);
          orderRegimentsTo(invaders, p0Keep.x, p0Keep.z, p0Keep.id);
          pushAlert(state, 0, 'enemyAtKeep', p0Keep.x, p0Keep.z, 'Tribute deadline expired — invader host attacks!');
        }
        const activeInvaders = state.regiments.filter((r) => r.side === 1 && !r.routing && countAliveSoldiers(r) > 0);
        if (activeInvaders.length === 0) {
          sc.allEnemyRoutingS += dtS;
          if (sc.allEnemyRoutingS >= CAMPAIGN.routWinS || state.regiments.filter((r) => r.side === 1).length === 0) {
            sc.outcome = 'victory';
            sc.outcomeReason = 'invadersDefeated';
            sc.starsEarned = 3;
          }
        } else {
          sc.allEnemyRoutingS = 0;
        }
      }
      return;
    }

    if (m === 2) {
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'keepLost';
        return;
      }
      // Flanking raiders return to reinforce the camp at min 5 and min 10!
      if (state.timeS >= 300 && !sc.firedTriggers.includes('m2_raider_n')) {
        sc.firedTriggers.push('m2_raider_n');
        orderRegimentsTo(state.regiments.filter((r) => r.scenarioTag === 'm2_raider_n'), 96, 4);
      }
      if (state.timeS >= 600 && !sc.firedTriggers.includes('m2_raider_s')) {
        sc.firedTriggers.push('m2_raider_s');
        orderRegimentsTo(state.regiments.filter((r) => r.scenarioTag === 'm2_raider_s'), 96, 8);
      }
      const campEnemies = state.regiments.filter(
        (r) => r.side === 1 && countAliveSoldiers(r) > 0 && Math.hypot(r.x - 96, r.z - 6) < 65,
      );
      if (campEnemies.length === 0 && state.timeS > 5) {
        sc.outcome = 'victory';
        sc.outcomeReason = 'campCleared';
        const totalInitial = Math.max(1, state.sides[0].totalLosses + state.regiments.filter((r) => r.side === 0).reduce((s, r) => s + countAliveSoldiers(r), 0));
        sc.starsEarned = state.sides[0].totalLosses / totalInitial < 0.3 ? 3 : 2;
      }
      return;
    }

    if (m === 3) {
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'keepLost';
        return;
      }
      // Min 12 enemy relief arrives from east mountain pass
      if (state.timeS >= CAMPAIGN.m3ReliefTimeS && !sc.firedTriggers.includes('m3_relief')) {
        sc.firedTriggers.push('m3_relief');
        const relief = [
          spawnRegiment(state, 1, 'heavyCav', 210, -8, -Math.PI * 0.5, { count: scaleMen(14), noUpkeep: true, scenarioTag: 'm3_relief' }),
          spawnRegiment(state, 1, 'swordsmen', 216, 4, -Math.PI * 0.5, { count: scaleMen(16), noUpkeep: true, scenarioTag: 'm3_relief' }),
          spawnRegiment(state, 1, 'crossbowmen', 222, 12, -Math.PI * 0.5, { count: scaleMen(14), noUpkeep: true, scenarioTag: 'm3_relief' }),
        ];
        orderRegimentsTo(relief, 118, 0);
        pushAlert(state, 0, 'waveIncoming', 210, 0, 'Enemy relief force enters the eastern pass!');
      }
      // +3 min after relief: if village still enemy-held, march on player town!
      if (state.timeS >= CAMPAIGN.m3ReliefTimeS + CAMPAIGN.m3MarchDelayS && !sc.firedTriggers.includes('m3_march')) {
        sc.firedTriggers.push('m3_march');
        orderRegimentsTo(state.regiments.filter((r) => r.side === 1), p0Keep.x, p0Keep.z, p0Keep.id);
      }
      // Win when central village capture point is held by Player for 20 s!
      const villageCp = state.capturePoints.find((cp) => cp.kind === 'village') ?? state.capturePoints[0];
      if (villageCp && villageCp.owner === 0) {
        // Flip surviving central village buildings to player!
        for (const b of state.buildings) {
          if (Math.hypot(b.x - villageCp.x, b.z - villageCp.z) < 48 && b.hp > 0) b.side = 0;
        }
        sc.outcome = 'victory';
        sc.outcomeReason = 'villageRetaken';
        sc.starsEarned = state.timeS < CAMPAIGN.m3ReliefTimeS ? 3 : 2;
      }
      return;
    }

    if (m === 4) {
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'keepLost';
        return;
      }
      // Small raids starting after minute 25 (min 25, 30, 35), scaled by difficulty!
      const raidSizes = [1, 2, 2] as const;
      for (let i = 0; i < 3; i++) {
        const key = `m4_raid_${i}`;
        if (state.timeS >= CAMPAIGN.m4RaidTimesS[i]! && !sc.firedTriggers.includes(key)) {
          sc.firedTriggers.push(key);
          const spawned: RegimentEntity[] = [];
          const types: readonly UnitTypeId[] = ['lightCav', 'swordsmen', 'crossbowmen'];
          const regCount = Math.max(1, Math.round(raidSizes[i]! * enemyMul));
          for (let k = 0; k < regCount; k++) {
            spawned.push(spawnRegiment(state, 1, types[(i + k) % types.length]!, 215, -10 + k * 12, -Math.PI * 0.5, { count: scaleMen(12), noUpkeep: true }));
          }
          orderRegimentsTo(spawned, p0Keep.x, p0Keep.z, p0Keep.id);
          pushAlert(state, 0, 'waveIncoming', 215, 0, `Small raid ${i + 1}/3 advancing from the pass!`);
        }
      }
      // Win: Keep L3 AND >= 160 soldiers in >= 10 regiments!
      const p0Regs = state.regiments.filter((r) => r.side === 0 && countAliveSoldiers(r) > 0);
      const totalMen = p0Regs.reduce((s, r) => s + countAliveSoldiers(r), 0);
      if (p0Keep.level >= 3 && p0Regs.length >= CAMPAIGN.m4TargetRegiments && totalMen >= CAMPAIGN.m4TargetMen) {
        sc.outcome = 'victory';
        sc.outcomeReason = 'greatArmyRaised';
        sc.starsEarned = state.sides[0].buildingsLost === 0 ? 3 : 2;
      }
      return;
    }

    if (m === 5) {
      // Loss: camp lost (Keep destroyed) OR 60 s with zero living player regiments!
      const p0Regs = state.regiments.filter((r) => r.side === 0 && countAliveSoldiers(r) > 0);
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'campLost';
        return;
      }
      if (p0Regs.length === 0) {
        sc.playerNoRegimentsS += dtS;
        if (sc.playerNoRegimentsS >= 60) {
          sc.outcome = 'defeat';
          sc.outcomeReason = 'armyLost';
          return;
        }
      } else {
        sc.playerNoRegimentsS = 0;
      }

      // Trigger 1: Gate sortie when any player artillery comes within trigger distance of Donżon (0, -48)!
      if (!sc.firedTriggers.includes('m5_sortie')) {
        const gunNear = p0Regs.find(
          (r) => UNIT_DEFS[r.unitType].unitClass === 'siege' && Math.hypot(r.x - 0, r.z - -48) <= CAMPAIGN.m5SortieTriggerM,
        );
        if (gunNear) {
          sc.firedTriggers.push('m5_sortie');
          orderRegimentsTo(state.regiments.filter((r) => r.scenarioTag === 'm5_sortie'), gunNear.x, gunNear.z);
          pushAlert(state, 0, 'enemyInVillage', gunNear.x, gunNear.z, 'Fortress sortie charging your siege guns!');
        }
      }

      // Trigger 2: Min 15 rear relief force behind player camp!
      if (state.timeS >= CAMPAIGN.m5ReliefTimeS && !sc.firedTriggers.includes('m5_relief')) {
        sc.firedTriggers.push('m5_relief');
        const relief = [
          spawnRegiment(state, 1, 'heavyCav', -45, 225, 0, { count: scaleMen(14), noUpkeep: true, scenarioTag: 'm5_relief' }),
          spawnRegiment(state, 1, 'swordsmen', 0, 228, 0, { count: scaleMen(16), noUpkeep: true, scenarioTag: 'm5_relief' }),
          spawnRegiment(state, 1, 'crossbowmen', 45, 225, 0, { count: scaleMen(14), noUpkeep: true, scenarioTag: 'm5_relief' }),
        ];
        orderRegimentsTo(relief, p0Keep.x, p0Keep.z, p0Keep.id);
        pushAlert(state, 0, 'waveIncoming', 0, 225, 'Enemy relief army arrives behind your camp!');
      }

      // Trigger 3: Enemy interior Barracks spawns 1 regiment every 5 min while standing!
      const spawnIdx = Math.floor(state.timeS / CAMPAIGN.m5BarracksSpawnS);
      if (spawnIdx >= 1 && !sc.firedTriggers.includes(`m5_bar_${spawnIdx}`)) {
        const enemyBar = state.buildings.find((b: BuildingEntity) => b.side === 1 && b.type === 'barracks' && b.hp > 0);
        if (enemyBar) {
          sc.firedTriggers.push(`m5_bar_${spawnIdx}`);
          const rot: readonly UnitTypeId[] = ['swordsmen', 'crossbowmen', 'pikemen'];
          spawnRegiment(state, 1, rot[spawnIdx % 3]!, enemyBar.x, enemyBar.z + 8, 0, { count: scaleMen(14), noUpkeep: true });
        }
      }

      // Victory: Courtyard Guard defeated!
      const guardsAlive = state.regiments.filter((r) => r.scenarioTag === 'm5_guard' && countAliveSoldiers(r) > 0);
      if (guardsAlive.length === 0) {
        sc.outcome = 'victory';
        sc.outcomeReason = 'fortressCaptured';
        const fastBreachAndGunsSafe =
          sc.fortressBreachedAtS !== null &&
          sc.fortressBreachedAtS <= CAMPAIGN.m5BreachStarTimeS &&
          sc.playerCannonsLost === 0;
        sc.starsEarned = fastBreachAndGunsSafe ? 3 : 2;
      }
      return;
    }

    if (m === 6) {
      const p0Regs = state.regiments.filter((r) => r.side === 0 && countAliveSoldiers(r) > 0);
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'campLost';
        return;
      }
      if (p0Regs.length === 0) {
        sc.playerNoRegimentsS += dtS;
        if (sc.playerNoRegimentsS >= 60) {
          sc.outcome = 'defeat';
          sc.outcomeReason = 'armyLost';
          return;
        }
      } else {
        sc.playerNoRegimentsS = 0;
      }

      // Trigger 1: Dragoon & Musketeer sortie when player artillery advances within 165 m of Bastion Donżon!
      if (!sc.firedTriggers.includes('m6_sortie')) {
        const gunNear = p0Regs.find(
          (r) => UNIT_DEFS[r.unitType].unitClass === 'siege' && Math.hypot(r.x - 0, r.z - -48) <= 165,
        );
        if (gunNear) {
          sc.firedTriggers.push('m6_sortie');
          orderRegimentsTo(state.regiments.filter((r) => r.scenarioTag === 'm6_sortie'), gunNear.x, gunNear.z);
          pushAlert(state, 0, 'enemyInVillage', gunNear.x, gunNear.z, 'Bastion dragoons & musketeers sortie against your guns!');
        }
      }

      // Trigger 2: Min 11 Era 2 relief army arrives behind southern camp
      if (state.timeS >= CAMPAIGN.m6ReliefTimeS && !sc.firedTriggers.includes('m6_relief')) {
        sc.firedTriggers.push('m6_relief');
        const relief = [
          spawnRegiment(state, 1, 'dragoons', -45, 225, 0, { count: scaleMen(10), noUpkeep: true, scenarioTag: 'm6_relief' }),
          spawnRegiment(state, 1, 'musketeers', 0, 228, 0, { count: scaleMen(16), noUpkeep: true, scenarioTag: 'm6_relief' }),
          spawnRegiment(state, 1, 'cuirassiers', 45, 225, 0, { count: scaleMen(10), noUpkeep: true, scenarioTag: 'm6_relief' }),
        ];
        orderRegimentsTo(relief, p0Keep.x, p0Keep.z, p0Keep.id);
        pushAlert(state, 0, 'waveIncoming', 0, 225, 'Enemy Era 2 relief force arrives behind your camp!');
      }

      // Trigger 3: Enemy interior Barracks L4 spawns Era 2 regiments every 4.5 min while standing!
      const spawnIdx = Math.floor(state.timeS / CAMPAIGN.m6BarracksSpawnS);
      if (spawnIdx >= 1 && !sc.firedTriggers.includes(`m6_bar_${spawnIdx}`)) {
        const enemyBar = state.buildings.find((b: BuildingEntity) => b.side === 1 && b.type === 'barracks' && b.hp > 0);
        if (enemyBar) {
          sc.firedTriggers.push(`m6_bar_${spawnIdx}`);
          const rot: readonly UnitTypeId[] = ['musketeers', 'cuirassiers', 'pikemen'];
          spawnRegiment(state, 1, rot[spawnIdx % 3]!, enemyBar.x, enemyBar.z + 8, 0, { count: scaleMen(14), noUpkeep: true });
        }
      }

      // Victory: Courtyard Gunpowder Guard defeated!
      const guardsAlive = state.regiments.filter((r) => r.scenarioTag === 'm6_guard' && countAliveSoldiers(r) > 0);
      if (guardsAlive.length === 0) {
        sc.outcome = 'victory';
        sc.outcomeReason = 'bastionCaptured';
        const fastAndSafe =
          sc.fortressBreachedAtS !== null &&
          sc.fortressBreachedAtS <= 720 &&
          sc.playerCannonsLost === 0;
        sc.starsEarned = fastAndSafe ? 3 : 2;
      }
      return;
    }

    if (m === 7) {
      const p0Regs = state.regiments.filter((r) => r.side === 0 && countAliveSoldiers(r) > 0);
      if (!p0Keep) {
        sc.outcome = 'defeat';
        sc.outcomeReason = 'keepLost';
        return;
      }
      if (p0Regs.length === 0) {
        sc.playerNoRegimentsS += dtS;
        if (sc.playerNoRegimentsS >= 60) {
          sc.outcome = 'defeat';
          sc.outcomeReason = 'armyLost';
          return;
        }
      } else {
        sc.playerNoRegimentsS = 0;
      }

      // Trigger 1: Minute 8 Hussar flank charge sweeping toward player artillery/Keep!
      if (state.timeS >= 480 && !sc.firedTriggers.includes('m7_flank')) {
        sc.firedTriggers.push('m7_flank');
        const flankers = state.regiments.filter((r) => r.scenarioTag === 'm7_flank' && countAliveSoldiers(r) > 0);
        const playerGun = p0Regs.find((r) => UNIT_DEFS[r.unitType].unitClass === 'siege');
        if (flankers.length > 0) {
          orderRegimentsTo(flankers, playerGun ? playerGun.x : p0Keep.x, playerGun ? playerGun.z : p0Keep.z, playerGun ? undefined : p0Keep.id);
          pushAlert(state, 0, 'waveIncoming', flankers[0]!.x, flankers[0]!.z, 'Crimson Hussars charging your flanks!');
        }
      }

      // Victory: Crimson Keep destroyed OR all Imperial Guard & Grand Battery regiments defeated!
      const enemyKeep = findKeep(state, 1);
      const imperialLeft = state.regiments.filter(
        (r) => (r.scenarioTag === 'm7_guard' || r.scenarioTag === 'm7_battery') && countAliveSoldiers(r) > 0,
      );
      if (!enemyKeep || imperialLeft.length === 0) {
        sc.outcome = 'victory';
        sc.outcomeReason = 'imperialCorpsBroken';
        sc.starsEarned = sc.playerCannonsLost === 0 && state.sides[0].buildingsLost === 0 ? 3 : 2;
      }
      return;
    }
  }

  // 4a. Skirmish won by the capture points: most of them held long enough
  if (sc.pointsVictory && state.capturePoints.length > 0) {
    const held = (sc.pointsHeldS ??= [0, 0, 0]);
    const need = Math.floor(state.capturePoints.length / 2) + 1;
    for (const s of state.sides) {
      if (s.absent) continue;
      const own = state.capturePoints.filter((cp) => cp.owner === s.side);
      const before = held[s.side];
      if (own.length < need) {
        held[s.side] = Math.max(0, before - POINTS_VICTORY.decayPerS * dtS);
        continue;
      }
      // An enemy taking one of them stops the clock
      if (own.some((cp) => cp.capturingSide !== null && cp.captureProgressS > 0)) continue;
      const now = (held[s.side] = before + dtS);
      const left = POINTS_VICTORY.holdS - now;
      for (const at of POINTS_VICTORY.warnAtS) {
        if (left <= at && POINTS_VICTORY.holdS - before > at) pushAlert(state, 0, 'pointsLead', own[0]!.x, own[0]!.z, `${s.side}:${at}`);
      }
      if (left <= 0) {
        sc.outcome = s.side === 0 ? 'victory' : 'defeat';
        sc.outcomeReason = s.side === 0 ? 'pointsHeld' : 'pointsLost';
        if (s.side === 0) sc.starsEarned = state.sides[0].buildingsLost === 0 ? 3 : 2;
        return;
      }
    }
  }

  // 4. Skirmish victory / defeat: lose Keep -> defeat; on 3-lord maps knock out fallen AI towns, win when all foes are gone!
  if (!p0Keep) {
    sc.outcome = 'defeat';
    sc.outcomeReason = 'keepLost';
    return;
  }

  let anyFoeStanding = false;
  for (const s of state.sides) {
    if (s.side === 0) continue;
    if (s.absent) continue;
    const foeKeep = findKeep(state, s.side);
    if (!foeKeep) {
      if ((state.sideCount ?? state.sides.length) >= 3) {
        fallTown(state, s.side);
      }
    } else {
      anyFoeStanding = true;
    }
  }

  if (!anyFoeStanding) {
    sc.outcome = 'victory';
    sc.outcomeReason = 'enemyKeepDestroyed';
    sc.starsEarned = state.sides[0]!.buildingsLost === 0 ? 3 : 2;
  }
}

/** Knocks a defeated faction out of a Three Lords match when its Keep falls: clears army/citizens and turns remaining buildings to ruins. */
export function fallTown(state: SimWorldState, side: SideId): void {
  const s = state.sides[side];
  if (!s || s.absent) return;
  s.absent = true;
  s.aiAttacking = false;
  s.aiTargetSide = undefined;

  let alertX = 0;
  let alertZ = 0;
  let count = 0;
  for (const b of state.buildings) {
    if (b.side !== side || b.hp <= 0) continue;
    alertX += b.x;
    alertZ += b.z;
    count++;
    b.type = 'ruin';
    b.hp = Math.min(b.hp, BUILDING_DEFS.ruin.maxHp);
    b.maxHp = BUILDING_DEFS.ruin.maxHp;
    b.buildProgress = 1;
    b.upgradingToLevel = null;
    b.recruitQueue = [];
    b.residents = 0;
    b.garrisonCount = 0;
    b.garrisonType = null;
    b.garrisonRegimentIds = [];
  }
  state.regiments = state.regiments.filter((r) => r.side !== side);
  state.citizens = state.citizens.filter((c) => c.side !== side);
  for (const cp of state.capturePoints) {
    if (cp.owner === side) cp.owner = null;
    if (cp.capturingSide === side) {
      cp.capturingSide = null;
      cp.captureProgressS = 0;
    }
  }
  if (count > 0) {
    alertX /= count;
    alertZ /= count;
  }
  pushAlert(state, 0, 'townFell', alertX, alertZ, `side:${side}`);
  state.visualRevision++;
}
