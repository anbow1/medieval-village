// Pure-TS Fair-Economy AI Controller with 3 Personalities & Tactical Counter-Composition (zero three.js).
// Rules (docs/GAMEPLAY.md §7 & BRIEF.md F19):
//   - Executes ONLY `executeCommand()` (identical economy rules, ZERO free units or hidden resources!).
//   - 3 personalities: `builder` (Gospodarz), `raider` (Zagończyk), `knight` (Rycerz).
//   - 1-minute counter-composition evaluation against opponent's army classes.
//   - Tactical battle control: infantry line, archers behind, flanking cavalry, reserve relieving < 40% morale,
//     plus capture-point dispatch and Keep upgrade before Barracks upgrade!

import {
  AI_AGES,
  AI_ESCALADE,
  AI_TIMBER,
  CARAVAN,
  COMBAT,
  ALL_GOODS,
  BUILDING_DEFS,
  ECONOMY,
  GOOD_VALUE_GOLD,
  isWatchtowerGarrisonUnit,
  POINTS_VICTORY,
  SIEGE_GEAR,
  UNIT_DEFS,
  type BuildingTypeId,
  type GoodId,
  type UnitTypeId,
} from '../config.ts';
import { preyNear } from './caravans.ts';
import { countAliveSoldiers, nextSimRand } from './combat.ts';
import { executeCommand, hasResources, validateBuildingPlacement } from './commands.ts';
import { countPopulation, eraOfKeepLevel, findKeep } from './economy.ts';
import { canRepair } from './fire.ts';
import type { NavGrid } from './pathing.ts';
import { canCarrySiegeGear } from './siege.ts';
import { buildDirtTrackForBuilding, isOutlyingTrackBuilding, planIntersectionStreet } from './streetNet.ts';
import type { TerrainField } from './terrain.ts';
import type { ForestGrid } from './trees.ts';
import type {
  AiPersonality,
  BuildingEntity,
  CommandResult,
  Difficulty,
  RegimentEntity,
  SideId,
  SimCommand,
  SimWorldState,
} from './types.ts';

/** Non-critical surplus goods AI may sell at its Market when treasury runs below 120 gold. */
const AI_SURPLUS_SELL_GOODS: readonly GoodId[] = [
  'grain',
  'flour',
  'grapes',
  'wine',
  'ale',
  'meat',
  'fish',
  'sausages',
  'bread',
  'hides',
  'ironOre',
];

/** Lower score = higher priority target for `r` (ported from Marchland ai.ts `targetScore`). */
function aiTargetScore(r: RegimentEntity, enemy: RegimentEntity): number {
  let score = Math.hypot(enemy.x - r.x, enemy.z - r.z);
  const rDef = UNIT_DEFS[r.unitType];
  const eDef = UNIT_DEFS[enemy.unitType];
  const isCav = rDef.unitClass === 'cavalry' && !r.dismounted;
  if (isCav) {
    if (eDef.ranged || eDef.unitClass === 'siege') score -= 40;
    if (eDef.antiCavBonus > 0) score += 35;
    if (enemy.routing) score -= 15;
  } else {
    if (rDef.antiCavBonus > 0 && eDef.unitClass === 'cavalry' && !enemy.dismounted) score -= 25;
    // Foot does not chase routers while active enemies still stand
    if (enemy.routing) score += 50;
  }
  return score;
}

export function getAiProductionMultiplier(difficulty: Difficulty): number {
  if (difficulty === 'easy') return 0.78;
  if (difficulty === 'hard') return 1.28;
  return 1.0;
}

export function getAiReactionIntervalS(difficulty: Difficulty): number {
  if (difficulty === 'easy') return 6.0;
  if (difficulty === 'hard') return 1.0;
  return 3.0;
}

interface BuildGoal {
  readonly type: BuildingTypeId;
  readonly count: number;
}

function getBuildOrder(personality: AiPersonality): readonly BuildGoal[] {
  const base: BuildGoal[] = [
    { type: 'woodcutter', count: 2 },
    { type: 'house', count: 2 },
    { type: 'hunter', count: 1 },
    { type: 'farm', count: 1 },
    { type: 'windmill', count: 1 },
    { type: 'bakery', count: 1 },
    { type: 'quarry', count: 1 },
    // Game is no food until it is butchered; without sausages the first two regiments starve
    { type: 'butcher', count: 1 },
    { type: 'tannery', count: 1 },
    { type: 'fletcher', count: 1 },
    { type: 'barracks', count: 1 },
    { type: 'farm', count: 2 },
    { type: 'house', count: 4 },
    { type: 'hunter', count: 2 },
    { type: 'ironMine', count: 1 },
    { type: 'smelter', count: 1 },
    { type: 'smithy', count: 1 },
    { type: 'woodcutter', count: 3 },
    { type: 'house', count: 6 },
    { type: 'sawmill', count: 1 },
  ];

  if (personality === 'raider') {
    base.push(
      { type: 'stable', count: 1 },
      { type: 'house', count: 7 },
      { type: 'armourer', count: 1 },
    );
  } else if (personality === 'knight') {
    base.push(
      { type: 'armourer', count: 1 },
      { type: 'stable', count: 1 },
      { type: 'gunFoundry', count: 1 },
      { type: 'chapel', count: 1 },
      { type: 'house', count: 8 },
    );
  } else {
    // builder (Gospodarz)
    base.push(
      { type: 'well', count: 1 },
      { type: 'farm', count: 3 },
      { type: 'house', count: 8 },
      { type: 'armourer', count: 1 },
      { type: 'market', count: 1 },
      { type: 'chapel', count: 1 },
      { type: 'gunFoundry', count: 1 },
    );
  }
  return base;
}

/** Searches candidate spiral positions matching terrain requirements to place a building legally. */
function findLegalSiteForBuilding(
  state: SimWorldState,
  side: SideId,
  bType: BuildingTypeId,
  keepX: number,
  keepZ: number,
  terrain: TerrainField,
  forest: ForestGrid,
): { x: number; z: number; yawRad: number } | null {
  const def = BUILDING_DEFS[bType];

  // Specialized terrain targets: search directly around nearest valid feature
  if (def.terrainReq === 'stone' || def.terrainReq === 'ore') {
    const outcrops = state.outcrops
      .filter((o) => o.kind === def.terrainReq)
      .sort((a, b) => Math.hypot(a.x - keepX, a.z - keepZ) - Math.hypot(b.x - keepX, b.z - keepZ));
    for (const o of outcrops) {
      for (let a = 0; a < 12; a++) {
        const ang = (a / 12) * Math.PI * 2;
        const x = o.x + Math.cos(ang) * 9.5;
        const z = o.z + Math.sin(ang) * 9.5;
        if (validateBuildingPlacement(state, side, bType, x, z, ang, terrain, forest, true) === 'ok') {
          return { x, z, yawRad: Math.atan2(keepX - x, keepZ - z) };
        }
      }
    }
    return null;
  }

  if (def.terrainReq === 'forest') {
    const existingWc = bType === 'woodcutter'
      ? state.buildings.filter((b) => b.side === side && b.type === 'woodcutter' && b.hp > 0)
      : [];
    const nearTrees = state.trees
      .filter((t) => t.state === 'mature' && Math.hypot(t.x - keepX, t.z - keepZ) <= 265)
      .sort((a, b) => Math.hypot(a.x - keepX, a.z - keepZ) - Math.hypot(b.x - keepX, b.z - keepZ))
      .slice(0, 60);
    for (const tree of nearTrees) {
      if (existingWc.some((w) => Math.hypot(tree.x - w.x, tree.z - w.z) < 32)) continue;
      for (let r = 8; r <= 24; r += 5) {
        for (let a = 0; a < 12; a++) {
          const ang = (a / 12) * Math.PI * 2;
          const x = tree.x + Math.cos(ang) * r;
          const z = tree.z + Math.sin(ang) * r;
          if (validateBuildingPlacement(state, side, bType, x, z, ang, terrain, forest, true) === 'ok') {
            return { x, z, yawRad: Math.atan2(keepX - x, keepZ - z) };
          }
        }
      }
    }
    return null;
  }

  // Grid-based town planner: leaves axial streets (|dx| < 8 or |dz| < 8) open, spaces lots cleanly outside
  // Keep L5's footprint for fast logistics, groups related buildings by sector, and faces doorways onto the street!
  const stepM = 14;
  const isFarm = bType === 'farm' || bType === 'vineyard';
  const minR = isFarm ? 26 : 19;
  const maxR = isFarm ? 104 : 84;
  const frontSign = keepX <= 0 ? 1 : -1;

  // Preferred sector direction per building branch so related chains cluster together
  const prefX =
    def.branch === 'military' || def.branch === 'craft'
      ? frontSign
      : def.branch === 'food'
        ? -frontSign
        : 0;
  const prefZ = def.branch === 'food' ? 1 : def.branch === 'craft' ? -1 : 0;

  const candidates: { x: number; z: number; yawRad: number; score: number }[] = [];
  for (let gx = -maxR; gx <= maxR; gx += stepM) {
    for (let gz = -maxR; gz <= maxR; gz += stepM) {
      if (Math.abs(gx) < 8 || Math.abs(gz) < 8) continue; // Keep axial streets clear!
      const dist = Math.hypot(gx, gz);
      if (dist < minR || dist > maxR) continue;
      const x = Math.round((keepX + gx) / 4) * 4;
      const z = Math.round((keepZ + gz) / 4) * 4;
      // Face entrance orthogonally toward the nearest axial street (z = keepZ or x = keepX)
      const yawRad =
        Math.abs(gz) <= Math.abs(gx)
          ? gz < 0
            ? 0.0
            : Math.PI
          : gx < 0
            ? Math.PI * 0.5
            : -Math.PI * 0.5;
      const sectorAlign = (prefX * Math.sign(gx) + prefZ * Math.sign(gz)) * 10;
      const score = dist - sectorAlign;
      candidates.push({ x, z, yawRad, score });
    }
  }
  candidates.sort((a, b) => a.score - b.score);

  for (const c of candidates) {
    if (validateBuildingPlacement(state, side, bType, c.x, c.z, c.yawRad, terrain, forest, true) === 'ok') {
      return { x: c.x, z: c.z, yawRad: c.yawRad };
    }
  }

  // Fallback spiral if grid cells are full
  for (let r = minR; r <= maxR + 16; r += 8) {
    const steps = 16;
    const offset = nextSimRand(state) * Math.PI * 2;
    for (let i = 0; i < steps; i++) {
      const ang = offset + (i / steps) * Math.PI * 2;
      const x = keepX + Math.cos(ang) * r;
      const z = keepZ + Math.sin(ang) * r;
      const yaw = Math.round(Math.atan2(keepX - x, keepZ - z) / (Math.PI * 0.5)) * (Math.PI * 0.5);
      if (validateBuildingPlacement(state, side, bType, x, z, yaw, terrain, forest, true) === 'ok') {
        return { x, z, yawRad: yaw };
      }
    }
  }
  return null;
}

/** Returns true if `side` is still in the match (not absent and its Keep still stands). */
function isSideStanding(state: SimWorldState, side: SideId): boolean {
  const s = state.sides[side];
  if (!s || s.absent) return false;
  return findKeep(state, side) !== null;
}

/**
 * Picks which rival lord `side` should march against on 2- or 3-lord maps:
 * 1. If any enemy has troops within 110 m of our Keep, prioritize the biggest threat near home.
 * 2. Otherwise pick the weaker surviving rival (by living men + distance/8), penalizing a rival
 *    that another AI is already attacking by `+AI_AGES.sharedFoeMen` so two AIs don't blindly pile on one lord!
 */
export function pickFoe(state: SimWorldState, side: SideId): SideId | null {
  const others = state.sides
    .map((s) => s.side)
    .filter((s) => s !== side && isSideStanding(state, s));
  if (others.length <= 1) return others[0] ?? null;

  const ownKeep = findKeep(state, side);
  const kx = ownKeep?.x ?? 0;
  const kz = ownKeep?.z ?? 0;
  const near = new Map<SideId, number>();
  const men = new Map<SideId, number>();

  for (const r of state.regiments) {
    if (r.side === side) continue;
    const alive = countAliveSoldiers(r);
    if (alive === 0) continue;
    men.set(r.side, (men.get(r.side) ?? 0) + alive);
    if (Math.hypot(r.x - kx, r.z - kz) < 110) {
      near.set(r.side, (near.get(r.side) ?? 0) + alive);
    }
  }

  let best = others[0]!;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const s of others) {
    const threat = near.get(s) ?? 0;
    const foeKeep = findKeep(state, s);
    const dist = foeKeep ? Math.hypot(foeKeep.x - kx, foeKeep.z - kz) : 0;
    const marchedOn = state.sides.some(
      (other) => other.side !== side && !other.absent && other.aiTargetSide === s && other.aiAttacking,
    );
    const lateThreeLords = state.timeS >= AI_AGES.gangUpAfterS;
    const taken = marchedOn ? (lateThreeLords ? -AI_AGES.sharedFoeMen : AI_AGES.sharedFoeMen) : 0;
    const score = threat > 0 ? -threat : (men.get(s) ?? 0) + taken + dist / 8;
    if (score < bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best;
}

function agesOpen(state: SimWorldState): boolean {
  const openTimeS = state.scenario.fastAges ? AI_AGES.fastAgesAfterS : AI_AGES.agesAfterS;
  return (state.scenario.startAge ?? 1) >= 2 || state.timeS >= openTimeS;
}

function unitEra(u: UnitTypeId): number {
  const bl = UNIT_DEFS[u].barracksLevel;
  return bl >= 5 ? 3 : bl >= 4 ? 2 : 1;
}

const AGES_BUILD_ORDER: readonly BuildingTypeId[] = [
  'cathedral',
  'gunsmith',
  'powderMill',
  'townHall',
  'manufactory',
];

const MODERNISE_TARGETS: Partial<Record<UnitTypeId, readonly UnitTypeId[]>> = {
  militia: ['lineInfantry', 'musketeers', 'swordsmen', 'pikemen'],
  pikemen: ['lineInfantry', 'musketeers'],
  swordsmen: ['lineInfantry', 'musketeers'],
  halberdiers: ['lineInfantry', 'musketeers'],
  archers: ['riflemen', 'musketeers'],
  crossbowmen: ['riflemen', 'musketeers'],
  musketeers: ['lineInfantry'],
  lightCav: ['hussars', 'dragoons'],
  heavyCav: ['cuirassiers', 'hussars'],
  cuirassiers: ['hussars'],
  dragoons: ['hussars'],
};

/** Evaluates opponent's army classes and picks the highest-priority affordable counter regiment! */
export function pickCounterUnit(
  state: SimWorldState,
  side: SideId,
  personality: AiPersonality,
  barracksLevel: number,
  foundryLevel: number,
  targetFoe?: SideId | null,
): UnitTypeId | null {
  const enemySide: SideId = targetFoe ?? pickFoe(state, side) ?? (side === 0 ? 1 : 0);
  let enemyCav = 0;
  let enemyHeavy = 0;
  let enemyRanged = 0;
  for (const r of state.regiments) {
    if (r.side !== enemySide || countAliveSoldiers(r) === 0) continue;
    const d = UNIT_DEFS[r.unitType];
    if (d.unitClass === 'cavalry') enemyCav++;
    else if (d.unitClass === 'ranged') enemyRanged++;
    else if (d.armour >= 0.30 || r.unitType === 'halberdiers') enemyHeavy++;
  }

  const ownMilitia = state.regiments.filter((r) => r.side === side && r.unitType === 'militia').length;
  const sideState = state.sides[side];
  if (!sideState) return null;
  const stock = sideState.stock;

  const candidates: UnitTypeId[] = [];
  // Later ages prioritize the age's own firearm, modern cavalry, and mobile artillery arms first!
  if (barracksLevel >= 5 || foundryLevel >= 5) {
    candidates.push('lineInfantry', 'riflemen', 'hussars', 'cuirassiers', 'horseGuns', 'fieldGuns', 'cannon');
  } else if (barracksLevel >= 4 || foundryLevel >= 4) {
    candidates.push('musketeers', 'cuirassiers', 'dragoons', 'falconets', 'culverins', 'pikemen', 'halberdiers', 'cannon');
  }

  if (enemyCav >= 2) candidates.push('pikemen', 'halberdiers');
  if (enemyHeavy >= 2) candidates.push('riflemen', 'musketeers', 'crossbowmen', 'halberdiers');
  if (enemyRanged >= 2) candidates.push('hussars', 'cuirassiers', 'dragoons', 'lightCav', 'heavyCav', 'swordsmen');

  if (personality === 'raider') {
    candidates.push('hussars', 'dragoons', 'horseGuns', 'falconets', 'lightCav', 'archers', 'pikemen', 'swordsmen');
  } else if (personality === 'knight') {
    candidates.push('cuirassiers', 'heavyCav', 'fieldGuns', 'culverins', 'swordsmen', 'crossbowmen', 'cannon', 'pikemen', 'archers');
  } else {
    candidates.push('lineInfantry', 'musketeers', 'fieldGuns', 'culverins', 'swordsmen', 'crossbowmen', 'pikemen', 'archers', 'halberdiers', 'cannon');
  }
  if (ownMilitia < 2) candidates.push('militia');

  // Artillery is a support arm: cap at <= 1 gun per AI_AGES.regimentsPerGun (2) other regiments so guns don't starve musketeer powder
  let ownGuns = 0;
  let ownOther = 0;
  for (const r of state.regiments) {
    if (r.side !== side || countAliveSoldiers(r) === 0) continue;
    if (UNIT_DEFS[r.unitType].unitClass === 'siege') ownGuns++;
    else ownOther++;
  }
  for (const b of state.buildings) {
    if (b.side !== side || b.hp <= 0) continue;
    for (const q of b.recruitQueue) {
      if (UNIT_DEFS[q.unitType].unitClass === 'siege') ownGuns++;
      else ownOther++;
    }
  }
  const gunsFull = ownGuns * AI_AGES.regimentsPerGun >= ownOther + 1;

  for (const u of candidates) {
    const def = UNIT_DEFS[u];
    if (gunsFull && def.unitClass === 'siege') continue;
    if (def.gunFoundryLevel > 0 && foundryLevel < def.gunFoundryLevel) continue;
    if (def.barracksLevel > 0 && barracksLevel < def.barracksLevel) continue;
    if (hasResources(stock, def.cost)) return u;
  }
  return null;
}

/** Runs one fair-economy AI decision cycle for `side` (supports 2- or 3-lord maps and AI-vs-AI!). */
/**
 * Before a wave marches on a walled town its foot knocks ladders together, and a rich lord adds one siege tower.
 * They set them up by themselves wherever a wall bars their way (see `stormOrBatter` in combat.ts).
 */
function prepareEscalade(
  state: SimWorldState,
  side: SideId,
  regs: readonly RegimentEntity[],
  enemyKeep: BuildingEntity,
  execute: (cmd: SimCommand) => CommandResult,
): void {
  let walls = 0;
  for (const w of state.walls) {
    if (w.side === enemyKeep.side && !w.destroyed && w.hp > 0 && Math.hypot(w.x - enemyKeep.x, w.z - enemyKeep.z) < 100) walls++;
  }
  if (walls < AI_ESCALADE.minWallSegments) return;
  const stormers = regs.filter((r) => canCarrySiegeGear(r) && !r.siegeGear && !UNIT_DEFS[r.unitType].ranged);
  let timber = state.sides[side].stock.timber - AI_ESCALADE.keepTimber;
  for (let i = 0; i < stormers.length && i < AI_ESCALADE.maxGear; i++) {
    const wantsTower = i === 0 && walls >= AI_ESCALADE.towerWallSegments && timber >= (SIEGE_GEAR.tower.cost.timber ?? 0);
    const id = stormers[i]!.id;
    if (wantsTower && execute({ type: 'buildSiegeGear', side, regimentIds: [id], gear: 'tower' }).ok) {
      timber -= SIEGE_GEAR.tower.cost.timber ?? 0;
      continue;
    }
    if (timber < (SIEGE_GEAR.ladders.cost.timber ?? 0)) break;
    if (execute({ type: 'buildSiegeGear', side, regimentIds: [id], gear: 'ladders' }).ok) timber -= SIEGE_GEAR.ladders.cost.timber ?? 0;
  }
}

export function stepAiForSide(
  state: SimWorldState,
  side: SideId,
  personality: AiPersonality,
  difficulty: Difficulty,
  terrain: TerrainField,
  nav: NavGrid,
  forest: ForestGrid,
  onNavDirty: () => void,
): void {
  const sideState = state.sides[side];
  if (!sideState || sideState.absent) return;
  const keep = findKeep(state, side);
  if (!keep) return;

  const enemySide = pickFoe(state, side);
  sideState.aiTargetSide = enemySide ?? undefined;
  const enemyKeep = enemySide !== null ? findKeep(state, enemySide) : null;
  const sideBuildings = state.buildings.filter((b) => b.side === side && b.hp > 0);
  const constructingCount = sideBuildings.filter((b) => b.buildProgress < 1).length;
  const keepEra = eraOfKeepLevel(keep.level);
  const barracks = sideBuildings.find((b) => b.type === 'barracks' && b.buildProgress >= 1);
  const stock = sideState.stock;

  // 0a. Surplus Market selling when treasury runs low (< 120 gold)
  if (stock.gold < 120 && sideBuildings.some((b) => b.type === 'market' && b.buildProgress >= 1)) {
    let bestSell: GoodId | null = null;
    for (const g of AI_SURPLUS_SELL_GOODS) {
      if ((stock[g] ?? 0) >= 32 && (bestSell === null || (stock[g] ?? 0) > (stock[bestSell] ?? 0))) {
        bestSell = g;
      }
    }
    if (bestSell) {
      executeCommand(state, { type: 'marketTrade', side, good: bestSell, action: 'sell' }, terrain, nav, forest, onNavDirty);
    }
    // Era 2+ arms procurement: buy iron, muskets, or powder when short and treasury holds reserve gold (marchland a1e8c52)
    if (keepEra >= 2 && keep.upgradingToLevel === null && (stock.gold ?? 0) >= AI_AGES.armsReserveGold + 60) {
      let buyGood: GoodId | null = null;
      if ((stock.muskets ?? 0) < AI_AGES.armsMusketTarget && (stock.iron ?? 0) < AI_AGES.armsIronTarget) {
        buyGood = 'iron';
      } else if ((stock.muskets ?? 0) < AI_AGES.armsMusketTarget) {
        buyGood = 'muskets';
      } else if ((stock.powder ?? 0) < 18) {
        buyGood = 'powder';
      }
      if (buyGood) {
        executeCommand(state, { type: 'marketTrade', side, good: buyGood, action: 'buy' }, terrain, nav, forest, onNavDirty);
      }
    }
  }

  // 0a. Mend what the last attack left standing, once it is over and there is timber to spare
  if ((stock.timber ?? 0) >= AI_ESCALADE.keepTimber && state.buildings.some((b) => b.side === side && !b.repairing && canRepair(b) && b.hp < b.maxHp * 0.85)) {
    const threatened = state.regiments.some((r) => r.side !== side && !r.routing && Math.hypot(r.x - keep.x, r.z - keep.z) < 90 && countAliveSoldiers(r) > 0);
    if (!threatened) executeCommand(state, { type: 'repair', side, buildingId: null, on: true }, terrain, nav, forest, onNavDirty);
  }

  // 0b. Defensive front wall & flexible gate placement across enemy approach once Keep >= L2 & stone >= 42 (Marchland 4c615af)
  if (!sideState.aiWalled && keep.level >= 2 && (stock.stone ?? 0) >= 42 && enemyKeep) {
    sideState.aiWalled = true;
    const toX = enemyKeep.x - keep.x;
    const toZ = enemyKeep.z - keep.z;
    const toD = Math.max(1, Math.hypot(toX, toZ));
    const fx = toX / toD;
    const fz = toZ / toD;
    const rx = -fz;
    const rz = fx;
    const cx = keep.x + fx * 56;
    const cz = keep.z + fz * 56;
    const halfW = 18;
    const wx0 = cx - rx * halfW;
    const wz0 = cz - rz * halfW;
    const wx1 = cx + rx * halfW;
    const wz1 = cz + rz * halfW;
    // Check wall corridor is dry & clear of existing buildings
    let clear = true;
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const sx = wx0 + (wx1 - wx0) * t;
      const sz = wz0 + (wz1 - wz0) * t;
      if (terrain.waterDepthAt(sx, sz) > 0.05 || terrain.isImpassable(sx, sz)) {
        clear = false;
        break;
      }
      if (state.buildings.some((b) => b.hp > 0 && Math.hypot(b.x - sx, b.z - sz) < BUILDING_DEFS[b.type].radiusM + 4)) {
        clear = false;
        break;
      }
    }
    if (clear) {
      // Pick the first clear gate offset along the wall (center first, then ±6, ±12 m) so an obstacle at center never leaves a wall gateless
      const gateOffsets = [0, 6, -6, 12, -12] as const;
      let chosenOff = 0;
      for (const off of gateOffsets) {
        const gx = cx + rx * off;
        const gz = cz + rz * off;
        if (terrain.waterDepthAt(gx, gz) <= 0.05 && !terrain.isImpassable(gx, gz)) {
          chosenOff = off;
          break;
        }
      }
      const gX = cx + rx * chosenOff;
      const gZ = cz + rz * chosenOff;
      if (chosenOff - 3.5 > -halfW + 1.5) {
        executeCommand(state, { type: 'placeWall', side, x0: wx0, z0: wz0, x1: gX - rx * 3.5, z1: gZ - rz * 3.5 }, terrain, nav, forest, onNavDirty);
      }
      if (chosenOff + 3.5 < halfW - 1.5) {
        executeCommand(state, { type: 'placeWall', side, x0: gX + rx * 3.5, z0: gZ + rz * 3.5, x1: wx1, z1: wz1 }, terrain, nav, forest, onNavDirty);
      }
      for (const off of gateOffsets) {
        const gx = cx + rx * off;
        const gz = cz + rz * off;
        const gRes = executeCommand(state, { type: 'placeGate', side, x: gx, z: gz, yawRad: Math.atan2(fx, fz) }, terrain, nav, forest, onNavDirty);
        if (gRes.ok) break;
      }
    }
  } else if (
    sideState.aiWalled &&
    enemyKeep &&
    !state.gates.some((g) => g.side === side && !g.destroyed && g.hp > 0) &&
    state.walls.some((w) => w.side === side && !w.destroyed) &&
    (stock.timber ?? 0) >= 20 &&
    (stock.stone ?? 0) >= 12
  ) {
    // Retry flexible gate placement along existing front wall if timber arrived later
    const toX = enemyKeep.x - keep.x;
    const toZ = enemyKeep.z - keep.z;
    const toD = Math.max(1, Math.hypot(toX, toZ));
    const fx = toX / toD;
    const fz = toZ / toD;
    const rx = -fz;
    const rz = fx;
    const cx = keep.x + fx * 56;
    const cz = keep.z + fz * 56;
    for (const off of [0, 6, -6, 12, -12] as const) {
      const gRes = executeCommand(
        state,
        { type: 'placeGate', side, x: cx + rx * off, z: cz + rz * off, yawRad: Math.atan2(fx, fz) },
        terrain,
        nav,
        forest,
        onNavDirty,
      );
      if (gRes.ok) break;
    }
  }

  // 0. In Era 2+ with a Barracks, prioritize Gunsmith, Powder Mill & Market before expanding medieval chains
  let placedAgesBuilding = false;
  if (constructingCount < 2 && keepEra >= 2 && barracks) {
    for (const gType of ['gunsmith', 'powderMill', 'market'] as const) {
      if (sideBuildings.some((b) => b.type === gType)) continue;
      const def = BUILDING_DEFS[gType];
      if (!hasResources(stock, def.cost)) continue;
      const site = findLegalSiteForBuilding(state, side, gType, keep.x, keep.z, terrain, forest);
      if (!site) continue;
      const res = executeCommand(
        state,
        { type: 'placeBuilding', side, buildingType: gType, x: site.x, z: site.z, yawRad: site.yawRad },
        terrain,
        nav,
        forest,
        onNavDirty,
      );
      if (res.ok) {
        placedAgesBuilding = true;
        break;
      }
    }
  }

  let lacking: GoodId | null = null;
  // 1. Fair-economy building construction (max 2 concurrent sites; check materials so workshops never starve!)
  if (!placedAgesBuilding && constructingCount < 2) {
    const order = getBuildOrder(personality);
    for (const goal of order) {
      const existing = sideBuildings.filter((b) => b.type === goal.type).length;
      if (existing >= goal.count) continue;
      const def = BUILDING_DEFS[goal.type];
      if ((stock.gold ?? 0) < (def.cost.gold ?? 0)) break;
      if (goal.type !== 'woodcutter' && (stock.timber ?? 0) < (def.cost.timber ?? 0)) {
        lacking = 'timber';
        break;
      }
      if (goal.type !== 'quarry' && (stock.stone ?? 0) < (def.cost.stone ?? 0)) {
        lacking = 'stone';
        break;
      }
      const site = findLegalSiteForBuilding(state, side, goal.type, keep.x, keep.z, terrain, forest);
      if (!site) continue;
      const res = executeCommand(
        state,
        { type: 'placeBuilding', side, buildingType: goal.type, x: site.x, z: site.z, yawRad: site.yawRad },
        terrain,
        nav,
        forest,
        onNavDirty,
      );
      if (res.ok) {
        const created = state.buildings.find((b) => b.id === res.createdId);
        if (created && !isOutlyingTrackBuilding(created.type) && (stock.stone ?? 0) >= 40) {
          // Plan intersection-to-intersection chessboard avenue segments via Dijkstra (reusing paved avenues at 0.08x cost!)
          const legs = planIntersectionStreet(state, side, created, terrain, nav);
          if (legs && legs.length > 0) {
            for (const leg of legs) {
              if ((stock.stone ?? 0) < 25) break;
              executeCommand(
                state,
                { type: 'placeRoad', side, x0: leg.x0, z0: leg.z0, x1: leg.x1, z1: leg.z1 },
                terrain,
                nav,
                forest,
                onNavDirty,
              );
            }
          }
        }
        placedAgesBuilding = true;
        break;
      }
    }
  }

  // Carriers fetch first what the next building waits for, or it would lie in the quarry's yard for good
  // and bring grain and game to the bakery and the butcher first while the men go hungry
  for (const g of ['timber', 'stone', 'bread', 'sausages'] as const) {
    const isFood = g === 'bread' || g === 'sausages';
    const wanted = isFood ? (sideState.armyStarving || (stock[g] ?? 0) < 4 ? 1 : 0) : lacking === g ? 1 : 0;
    if ((sideState.goodPriorities?.[g] ?? 0) !== wanted) {
      executeCommand(state, { type: 'setGoodPriority', side, good: g, priority: wanted }, terrain, nav, forest, onNavDirty);
    }
  }

  // With the timber yard full the woodcutters rest: their hands and the carriers' are worth more elsewhere
  const timberFull = (stock.timber ?? 0) > AI_TIMBER.restAbove;
  if (timberFull || (stock.timber ?? 0) < AI_TIMBER.workBelow) {
    for (const b of sideBuildings) {
      if (b.type !== 'woodcutter' || b.buildProgress < 1 || b.paused === timberFull) continue;
      executeCommand(state, { type: 'togglePauseBuilding', side, buildingId: b.id }, terrain, nav, forest, onNavDirty);
    }
  }

  // 1a. Link any outlying farm/gatherer without a track to the nearest paved street (free 1.2x trodden trail)
  for (const b of sideBuildings) {
    if (!isOutlyingTrackBuilding(b.type)) continue;
    if (buildDirtTrackForBuilding(state, side, b, terrain, nav, onNavDirty)) break;
  }

  // 1b. Great Buildings, Era 2+ Iron expansion & later-age workshops once Ages are open
  if (!placedAgesBuilding && constructingCount < 2 && agesOpen(state)) {
    // In Era 2+ (or Keep L3 preparing for Era 2), expand iron supply with a 2nd ironMine & 2nd smelter so musketeers never stall!
    if (keep.level >= 3) {
      for (const ironType of ['ironMine', 'smelter'] as const) {
        const count = sideBuildings.filter((b) => b.type === ironType).length;
        if (count >= 2) continue;
        const def = BUILDING_DEFS[ironType];
        if (!hasResources(stock, def.cost)) continue;
        const site = findLegalSiteForBuilding(state, side, ironType, keep.x, keep.z, terrain, forest);
        if (!site) continue;
        const res = executeCommand(
          state,
          { type: 'placeBuilding', side, buildingType: ironType, x: site.x, z: site.z, yawRad: site.yawRad },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
        if (res.ok) {
          placedAgesBuilding = true;
          break;
        }
      }
    }
    if (!placedAgesBuilding) {
      for (const aType of AGES_BUILD_ORDER) {
        const def = BUILDING_DEFS[aType];
        if (keep.level < (def.keepLevel ?? 1)) continue;
        if (sideBuildings.some((b) => b.type === aType)) continue;
        if (!hasResources(stock, def.cost)) continue;
        const site = findLegalSiteForBuilding(state, side, aType, keep.x, keep.z, terrain, forest);
        if (!site) continue;
        const res = executeCommand(
          state,
          { type: 'placeBuilding', side, buildingType: aType, x: site.x, z: site.z, yawRad: site.yawRad },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
        if (res.ok) break;
      }
    }
  }

  // 2. Keep upgrade (L1->L3 normally; L3->L5 once Ages are open, buying missing planks/iron/stone at Market!)
  const maxKeepTarget = agesOpen(state) ? 5 : 3;
  if (keep.level < maxKeepTarget && keep.upgradingToLevel === null) {
    const minTimeForLevel = keep.level === 1 ? 260 : keep.level === 2 ? 580 : 0;
    if (state.timeS >= minTimeForLevel) {
      const nextKeep = ECONOMY.keepLevels[keep.level as 1 | 2 | 3 | 4];
      if (nextKeep && keep.level >= 3 && sideBuildings.some((b) => b.type === 'market' && b.buildProgress >= 1)) {
        const keepCost: Partial<Record<GoodId, number>> = nextKeep.cost;
        const keepGold = keepCost.gold ?? 0;
        for (const g of ALL_GOODS) {
          if (g === 'gold') continue;
          const req = keepCost[g] ?? 0;
          if (req <= 0 || (stock[g] ?? 0) >= req) continue;
          const lotPrice = Math.round(ECONOMY.marketLotSize * GOOD_VALUE_GOLD[g] * ECONOMY.marketBuyMul);
          if (stock.gold - lotPrice >= keepGold) {
            executeCommand(state, { type: 'marketTrade', side, good: g, action: 'buy' }, terrain, nav, forest, onNavDirty);
            break;
          }
        }
      }
      executeCommand(state, { type: 'upgradeBuilding', side, buildingId: keep.id }, terrain, nav, forest, onNavDirty);
    }
  }
  if (barracks && barracks.level < keep.level && barracks.upgradingToLevel === null) {
    executeCommand(state, { type: 'upgradeBuilding', side, buildingId: barracks.id }, terrain, nav, forest, onNavDirty);
  }
  const foundryUp = sideBuildings.find((b) => b.type === 'gunFoundry' && b.buildProgress >= 1);
  if (foundryUp && foundryUp.level < keep.level && foundryUp.upgradingToLevel === null) {
    executeCommand(state, { type: 'upgradeBuilding', side, buildingId: foundryUp.id }, terrain, nav, forest, onNavDirty);
  }
  // In Era 2-3, consistently upgrade houses (so AI never hits pop cap after 25 min!) and core workshops up to L4-L5!
  const popPre = countPopulation(state, side);
  if (keep.level >= 2 && (popPre.total >= popPre.capacity - 4 || keepEra >= 2)) {
    const houseMaxLvl = keepEra >= 2 ? keep.level : Math.min(3, keep.level);
    const houseToUp = sideBuildings
      .filter((b) => b.type === 'house' && b.buildProgress >= 1 && b.upgradingToLevel === null && b.level < houseMaxLvl)
      .sort((a, b) => a.level - b.level)[0];
    if (houseToUp) {
      executeCommand(state, { type: 'upgradeBuilding', side, buildingId: houseToUp.id }, terrain, nav, forest, onNavDirty);
    }
  }
  if (keepEra >= 2) {
    const lateShopTypes: readonly BuildingTypeId[] = [
      'ironMine',
      'smelter',
      'gunsmith',
      'powderMill',
      'farm',
      'windmill',
      'bakery',
      'sawmill',
      'smithy',
      'stable',
      'armourer',
    ];
    const shopToUp = sideBuildings
      .filter(
        (b) =>
          lateShopTypes.includes(b.type) &&
          b.buildProgress >= 1 &&
          b.upgradingToLevel === null &&
          b.level < keep.level,
      )
      .sort((a, b) => {
        if (a.level !== b.level) return a.level - b.level;
        return lateShopTypes.indexOf(a.type) - lateShopTypes.indexOf(b.type);
      })[0];
    if (shopToUp) {
      executeCommand(state, { type: 'upgradeBuilding', side, buildingId: shopToUp.id }, terrain, nav, forest, onNavDirty);
    }
  }

  // 2b. Regulate armament workshop orders through Barracks (`orderUnitEquipment`) when equipment stock + pendingOrders are low
  const orderUnits: UnitTypeId[] =
    personality === 'raider'
      ? ['archers', 'pikemen', 'lightCav', 'swordsmen']
      : personality === 'knight'
        ? ['pikemen', 'archers', 'swordsmen', 'heavyCav']
        : ['pikemen', 'archers', 'swordsmen', 'crossbowmen'];
  if (keepEra >= 2) orderUnits.unshift('musketeers', 'cuirassiers', 'dragoons');
  if (keepEra >= 3) orderUnits.unshift('lineInfantry', 'riflemen', 'hussars');

  for (const u of orderUnits) {
    const uDef = UNIT_DEFS[u];
    for (const eqGood of ['weapons', 'bows', 'leatherArmour', 'mail', 'horses', 'muskets', 'powder'] as const) {
      const req = uDef.cost[eqGood] ?? 0;
      if (req <= 0) continue;
      const wType =
        eqGood === 'weapons'
          ? 'smithy'
          : eqGood === 'bows'
            ? 'fletcher'
            : eqGood === 'leatherArmour'
              ? 'tannery'
              : eqGood === 'mail'
                ? 'armourer'
                : eqGood === 'horses'
                  ? 'stable'
                  : eqGood === 'muskets'
                    ? 'gunsmith'
                    : 'powderMill';
      const shops = sideBuildings.filter((b) => b.type === wType);
      if (shops.length === 0) continue;
      const pending = shops.reduce((s, b) => s + (b.pendingOrders ?? 0), 0);
      if ((stock[eqGood] ?? 0) + pending < req) {
        executeCommand(state, { type: 'orderUnitEquipment', side, unitType: u }, terrain, nav, forest, onNavDirty);
        break;
      }
    }
  }
  // Keep AI Powder Mills producing field resupply powder when active firearm regiments need ammo
  if (keepEra >= 2 && state.regiments.some((r) => r.side === side && UNIT_DEFS[r.unitType].firearm)) {
    const pMills = sideBuildings.filter((b) => b.type === 'powderMill');
    if (pMills.length > 0) {
      const pendingPow = pMills.reduce((s, b) => s + (b.pendingOrders ?? 0), 0);
      if ((stock.powder ?? 0) + pendingPow < 16) {
        executeCommand(state, { type: 'orderEquipmentGood', side, good: 'powder', delta: 12 }, terrain, nav, forest, onNavDirty);
      }
    }
  }

  // 3. Recruitment & Militia/Cross-Age modernization refitting
  const pop = countPopulation(state, side);
  const barracksLvl = barracks ? barracks.level : 0;
  const foundry = sideBuildings.find((b) => b.type === 'gunFoundry' && b.buildProgress >= 1);
  const foundryLvl = foundry ? foundry.level : 0;

  // Keep-upgrade gold-saving gate (Marchland ai.ts): once smithy stands & >= 2 regiments exist, hold recruiting to fund Keep L2/L4/L5 unless defending!
  const nonMilitiaCount = state.regiments.filter(
    (r) => r.side === side && countAliveSoldiers(r) > 0 && UNIT_DEFS[r.unitType].homeDefenceRadiusM === undefined,
  ).length;
  const homeUnderAttack = state.regiments.some(
    (e) => e.side !== side && !e.routing && countAliveSoldiers(e) > 0 && Math.hypot(e.x - keep.x, e.z - keep.z) < 95,
  );
  const wantKeepSave =
    !homeUnderAttack &&
    keep.upgradingToLevel === null &&
    nonMilitiaCount >= 2 &&
    ((keep.level === 1 && state.timeS >= 240 && sideBuildings.some((b) => b.type === 'smithy')) ||
      (agesOpen(state) && keep.level >= 3 && keep.level < 5));
  const nextKeepDef = ECONOMY.keepLevels[keep.level as 1 | 2 | 3 | 4];
  const savingForKeep = wantKeepSave && nextKeepDef !== undefined && stock.gold < (nextKeepDef.cost.gold ?? 0) + 30;

  // More mouths would only starve the men already under arms
  const hungry = sideState.armyStarving && !homeUnderAttack;
  if (!savingForKeep && !hungry && pop.total >= ECONOMY.minFreeCarriers + 6) {
    const unitChoice = pickCounterUnit(state, side, personality, barracksLvl, foundryLvl, enemySide);
    if (unitChoice) {
      executeCommand(state, { type: 'recruit', side, unitType: unitChoice }, terrain, nav, forest, onNavDirty);
    }
  }

  // Refit militia or outdated Era 1/2 regiments near Barracks when arms & barracks level are ready!
  if (barracks) {
    let refitted = false;
    for (const r of state.regiments) {
      if (refitted) break;
      if (r.side !== side || r.refittingTo !== null || r.routing || r.outOfCombatS < 3) continue;
      if (Math.hypot(r.x - barracks.x, r.z - barracks.z) > 40) continue;
      const isMilitia = r.unitType === 'militia';
      if (!isMilitia && unitEra(r.unitType) >= keepEra) continue;
      const targets = MODERNISE_TARGETS[r.unitType] ?? [];
      for (const tgt of targets) {
        if (!UNIT_DEFS[r.unitType].refitTargets.includes(tgt)) continue;
        if (barracks.level < UNIT_DEFS[tgt].barracksLevel) continue;
        const res = executeCommand(
          state,
          { type: 'refitRegiment', side, regimentId: r.id, targetType: tgt },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
        if (res.ok) {
          refitted = true;
          break;
        }
      }
    }
  }

  // 4. Tactical Field Orders (Defence against ANY foe, Capture Points, Towers, Reinforce, 3-Phase Wave Assaults!)
  const ownRegs = state.regiments.filter(
    (r) => r.side === side && !r.routing && r.garrisonedInBuildingId === null && countAliveSoldiers(r) > 0,
  );
  if (ownRegs.length === 0) {
    sideState.aiAttacking = false;
    sideState.aiWaveMode = 'gather';
    return;
  }

  const allHostileRegs = state.regiments.filter(
    (r) => r.side !== side && !r.routing && r.garrisonedInBuildingId === null && countAliveSoldiers(r) > 0,
  );
  const foeRegs = enemySide !== null ? allHostileRegs.filter((r) => r.side === enemySide) : [];

  // 4.0 Tactical Stance & Formation reflexes (RULES.md §11 & PLAN §3.2):
  //   - Pike/halberd infantry braces Pike Wall vs approaching cavalry (< 55 m)
  //   - Shielded infantry raises Shield Wall for 4 s when taking arrow/bolt fire
  //   - Musketeers / Line Infantry form Hollow Square vs nearby cavalry (< 26 m) & Volley Fire vs infantry!
  if (difficulty !== 'easy') {
    for (const r of ownRegs) {
      const rDef = UNIT_DEFS[r.unitType];
      if (rDef.unitClass === 'infantry' && rDef.antiCavBonus > 0) {
        const cavApproaching = allHostileRegs.some(
          (e) =>
            UNIT_DEFS[e.unitType].unitClass === 'cavalry' &&
            !e.dismounted &&
            Math.hypot(e.x - r.x, e.z - r.z) < 55,
        );
        if (cavApproaching && r.stance !== 'pikeWall') {
          executeCommand(state, { type: 'setStance', side, regimentIds: [r.id], stance: 'pikeWall' }, terrain, nav, forest, onNavDirty);
        } else if (!cavApproaching && r.stance === 'pikeWall') {
          const cavStillClose = allHostileRegs.some(
            (e) =>
              UNIT_DEFS[e.unitType].unitClass === 'cavalry' &&
              !e.dismounted &&
              Math.hypot(e.x - r.x, e.z - r.z) < 68,
          );
          if (!cavStillClose) {
            executeCommand(state, { type: 'setStance', side, regimentIds: [r.id], stance: 'guard' }, terrain, nav, forest, onNavDirty);
          }
        }
      } else if (rDef.unitClass === 'infantry' && rDef.shieldBlock >= 0.2) {
        if ((r.aiShieldWallTimerS ?? 0) > 0 && r.stance !== 'shieldWall') {
          executeCommand(state, { type: 'setStance', side, regimentIds: [r.id], stance: 'shieldWall' }, terrain, nav, forest, onNavDirty);
        } else if ((r.aiShieldWallTimerS ?? 0) <= 0 && r.stance === 'shieldWall') {
          executeCommand(state, { type: 'setStance', side, regimentIds: [r.id], stance: 'guard' }, terrain, nav, forest, onNavDirty);
        }
      }

      if (r.unitType !== 'musketeers' && r.unitType !== 'lineInfantry') continue;
      const pinnedInMelee = allHostileRegs.some((e) => Math.hypot(e.x - r.x, e.z - r.z) < 7.5);
      const fwdX = Math.sin(r.yawRad);
      const fwdZ = Math.cos(r.yawRad);
      const nearCav =
        !pinnedInMelee &&
        r.currentSpeedMs < 1.2 &&
        allHostileRegs.some((e) => {
          if (UNIT_DEFS[e.unitType].unitClass !== 'cavalry' || e.dismounted) return false;
          const dx = e.x - r.x;
          const dz = e.z - r.z;
          const dist = Math.hypot(dx, dz);
          if (dist < 1e-4) return false;
          if (difficulty === 'hard' && dist < 22) return true;
          // Normal AI only reacts in time to cavalry spotted approaching from the front (not surprise flank/rear charges!)
          const dot = (dx * fwdX + dz * fwdZ) / dist;
          return dist >= 8 && dist < 24 && dot > 0.25;
        });
      if (nearCav && r.formation !== 'square') {
        executeCommand(state, { type: 'setFormation', side, regimentIds: [r.id], formation: 'square' }, terrain, nav, forest, onNavDirty);
      } else if (!nearCav && r.formation === 'square') {
        const cavStillClose = allHostileRegs.some(
          (e) =>
            UNIT_DEFS[e.unitType].unitClass === 'cavalry' &&
            !e.dismounted &&
            Math.hypot(e.x - r.x, e.z - r.z) < 38,
        );
        if (!cavStillClose) {
          executeCommand(state, { type: 'setFormation', side, regimentIds: [r.id], formation: 'line' }, terrain, nav, forest, onNavDirty);
        }
      }
      const nearInf = allHostileRegs.some((e) => Math.hypot(e.x - r.x, e.z - r.z) < 62);
      if (nearInf && r.stance !== 'volleyFire') {
        executeCommand(state, { type: 'setStance', side, regimentIds: [r.id], stance: 'volleyFire' }, terrain, nav, forest, onNavDirty);
      }
    }

    // 4.0b Artillery protection: tighter pikemen/anti-cav escort screening near field guns + intercept flanking cavalry (< 68 m)!
    const assignedGunEscorts = new Set<number>();
    const activeGuns = ownRegs.filter((r) => UNIT_DEFS[r.unitType].unitClass === 'siege');
    for (const gun of activeGuns) {
      const nearCav = allHostileRegs
        .filter((e) => UNIT_DEFS[e.unitType].unitClass === 'cavalry' && !e.dismounted && Math.hypot(e.x - gun.x, e.z - gun.z) < 68)
        .sort((a, b) => Math.hypot(a.x - gun.x, a.z - gun.z) - Math.hypot(b.x - gun.x, b.z - gun.z))[0];

      // Pick best dedicated anti-cav escort (prefer pikemen > halberdiers > lineInfantry)
      const escort = ownRegs
        .filter(
          (r) =>
            r.id !== gun.id &&
            !assignedGunEscorts.has(r.id) &&
            (r.unitType === 'pikemen' || r.unitType === 'halberdiers' || r.unitType === 'lineInfantry') &&
            Math.hypot(r.x - gun.x, r.z - gun.z) < 95,
        )
        .sort((a, b) => {
          const priA = a.unitType === 'pikemen' ? 0 : a.unitType === 'halberdiers' ? 1 : 2;
          const priB = b.unitType === 'pikemen' ? 0 : b.unitType === 'halberdiers' ? 1 : 2;
          if (priA !== priB) return priA - priB;
          return Math.hypot(a.x - gun.x, a.z - gun.z) - Math.hypot(b.x - gun.x, b.z - gun.z);
        })[0];

      if (nearCav) {
        const cavDist = Math.hypot(nearCav.x - gun.x, nearCav.z - gun.z);
        if (cavDist < 42 && gun.order?.kind !== 'fallbackKeep') {
          executeCommand(
            state,
            { type: 'issueOrder', side, regimentIds: [gun.id], order: { kind: 'fallbackKeep', x: keep.x, z: keep.z } },
            terrain,
            nav,
            forest,
            onNavDirty,
          );
        }
        if (escort) {
          assignedGunEscorts.add(escort.id);
          // Position between the gun and incoming cavalry (or intercept directly)
          const gx = gun.x + ((nearCav.x - gun.x) / Math.max(1, cavDist)) * Math.min(16, cavDist * 0.5);
          const gz = gun.z + ((nearCav.z - gun.z) / Math.max(1, cavDist)) * Math.min(16, cavDist * 0.5);
          if (escort.order?.targetRegimentId !== nearCav.id) {
            executeCommand(
              state,
              {
                type: 'issueOrder',
                side,
                regimentIds: [escort.id],
                order:
                  cavDist < 34
                    ? { kind: 'attack', x: nearCav.x, z: nearCav.z, targetRegimentId: nearCav.id }
                    : { kind: 'march', x: gx, z: gz, facingYawRad: Math.atan2(nearCav.x - gx, nearCav.z - gz) },
              },
              terrain,
              nav,
              forest,
              onNavDirty,
            );
          }
        }
      } else if (escort && enemyKeep) {
        // Proactive tight screen: keep 1 pikemen/halberdier/line regiment within ~18 m in front/flank of deployed field guns!
        assignedGunEscorts.add(escort.id);
        const toFoeX = enemyKeep.x - gun.x;
        const toFoeZ = enemyKeep.z - gun.z;
        const toFoeD = Math.max(1, Math.hypot(toFoeX, toFoeZ));
        const screenX = gun.x + (toFoeX / toFoeD) * 14;
        const screenZ = gun.z + (toFoeZ / toFoeD) * 14;
        if (Math.hypot(escort.x - screenX, escort.z - screenZ) > 22 && escort.order === null) {
          executeCommand(
            state,
            {
              type: 'issueOrder',
              side,
              regimentIds: [escort.id],
              order: { kind: 'march', x: screenX, z: screenZ, facingYawRad: Math.atan2(toFoeX, toFoeZ) },
            },
            terrain,
            nav,
            forest,
            onNavDirty,
          );
        }
      }
    }
  }

  // 4a. Defend Keep if ANY enemy enters < 95 m (per-class targetScore picks optimal defender matchup!)
  const homeThreats = allHostileRegs.filter((e) => Math.hypot(e.x - keep.x, e.z - keep.z) < 95);
  if (homeThreats.length > 0) {
    sideState.aiAttacking = false;
    sideState.aiWaveMode = 'gather';
    for (const r of ownRegs) {
      if (r.stance === 'pikeWall' || r.formation === 'square') continue;
      let bestThreat = homeThreats[0]!;
      let bestScore = Infinity;
      for (const t of homeThreats) {
        const sc = aiTargetScore(r, t);
        if (sc < bestScore) {
          bestScore = sc;
          bestThreat = t;
        }
      }
      if (!r.order || r.order.targetRegimentId !== bestThreat.id) {
        executeCommand(
          state,
          {
            type: 'issueOrder',
            side,
            regimentIds: [r.id],
            order: {
              kind: UNIT_DEFS[r.unitType].unitClass === 'cavalry' ? 'charge' : 'attack',
              x: bestThreat.x,
              z: bestThreat.z,
              targetRegimentId: bestThreat.id,
            },
          },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
      }
    }
    return;
  }

  // 4a2. Watchtower auto-garrisoning (`manTowers`) & Home Barracks reinforcement (`reinforceHome`) in quiet times!
  const mobileRegs = ownRegs.filter((r) => UNIT_DEFS[r.unitType].homeDefenceRadiusM === undefined);
  if (mobileRegs.length >= 3) {
    const emptyTower = sideBuildings.find((b) => {
      if (b.type !== 'watchtower' || b.buildProgress < 1) return false;
      const cap = ECONOMY.watchtowerGarrisonByLevel[Math.max(0, Math.min(4, b.level - 1))]!;
      return b.garrisonCount < cap;
    });
    if (emptyTower) {
      const shooter = mobileRegs.find(
        (r) =>
          !r.order &&
          isWatchtowerGarrisonUnit(r.unitType) &&
          (emptyTower.garrisonType === null || emptyTower.garrisonType === r.unitType) &&
          Math.hypot(r.x - keep.x, r.z - keep.z) < 95,
      );
      if (shooter) {
        executeCommand(
          state,
          {
            type: 'issueOrder',
            side,
            regimentIds: [shooter.id],
            order: { kind: 'garrison', x: emptyTower.x, z: emptyTower.z, targetBuildingId: emptyTower.id },
          },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
      }
    }
  }
  // Reinforce battered idle home regiments (>= 25% missing men) by marching them to Barracks/Keep
  for (const r of ownRegs) {
    if (r.order !== null || r.refittingTo !== null || r.outOfCombatS < 6) continue;
    const def = UNIT_DEFS[r.unitType];
    if (def.unitClass === 'siege') continue;
    const alive = countAliveSoldiers(r);
    if (alive >= r.maxMen * 0.75 && r.captainAlive) continue;
    const depot = r.unitType === 'militia' ? keep : barracks;
    if (!depot) continue;
    if (Math.hypot(r.x - depot.x, r.z - depot.z) > 22 && Math.hypot(r.x - keep.x, r.z - keep.z) < 120) {
      executeCommand(
        state,
        {
          type: 'issueOrder',
          side,
          regimentIds: [r.id],
          order: { kind: 'march', x: depot.x + Math.sin(depot.yawRad) * 14, z: depot.z + Math.cos(depot.yawRad) * 14 },
        },
        terrain,
        nav,
        forest,
        onNavDirty,
      );
      break;
    }
  }

  // 4b. Send 1 free non-militia unit to capture nearest unowned strategic point!
  const unownedCp = state.capturePoints
    .filter((cp) => cp.owner !== side)
    .sort((a, b) => Math.hypot(a.x - keep.x, a.z - keep.z) - Math.hypot(b.x - keep.x, b.z - keep.z))[0];
  if (unownedCp && mobileRegs.length >= 2) {
    const scout = mobileRegs.find(
      (r) => !r.order && r.stance !== 'pikeWall' && r.formation !== 'square' && UNIT_DEFS[r.unitType].unitClass !== 'siege',
    );
    if (scout) {
      executeCommand(
        state,
        { type: 'issueOrder', side, regimentIds: [scout.id], order: { kind: 'march', x: unownedCp.x, z: unownedCp.z } },
        terrain,
        nav,
        forest,
        onNavDirty,
      );
    }
  }

  // 4b2. An enemy about to win by the points: regiments at home march on the nearest one he holds
  if (state.scenario.pointsVictory) {
    const leader = state.sides.find((s) => s.side !== side && !s.absent && (state.scenario.pointsHeldS?.[s.side] ?? 0) > POINTS_VICTORY.aiContestsAfterS);
    const prize = leader
      ? state.capturePoints
          .filter((cp) => cp.owner === leader.side)
          .sort((a, b) => Math.hypot(a.x - keep.x, a.z - keep.z) - Math.hypot(b.x - keep.x, b.z - keep.z))[0]
      : undefined;
    if (prize) {
      const band = mobileRegs.filter((r) => !r.order && UNIT_DEFS[r.unitType].unitClass !== 'siege').slice(0, 3);
      if (band.length >= 2) {
        executeCommand(
          state,
          { type: 'issueOrder', side, regimentIds: band.map((r) => r.id), order: { kind: 'attack', x: prize.x, z: prize.z } },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
      }
    }
  }

  // 4b3. A merchant's wagon passing near home: one idle regiment goes after it
  const idle = mobileRegs.filter((r) => !r.order && UNIT_DEFS[r.unitType].unitClass !== 'siege');
  const prey = idle.length > 0 ? preyNear(state, side, keep.x, keep.z, CARAVAN.aiHuntsM) : null;
  if (prey) {
    const [px, pz] = [prey.driver.x, prey.driver.z];
    const hunter = idle.reduce((a, b) => (Math.hypot(b.x - px, b.z - pz) < Math.hypot(a.x - px, a.z - pz) ? b : a));
    executeCommand(state, { type: 'issueOrder', side, regimentIds: [hunter.id], order: { kind: 'march', x: px, z: pz } }, terrain, nav, forest, onNavDirty);
  }

  // 4c. Structured 3-phase wave lifecycle: gather -> stage (battle line 115 m short of enemy Keep) -> assault (+ 70% casualty retreat!)
  // Where larger armies are allowed the waves grow with them
  const waveThreshold = Math.round((personality === 'raider' ? 2 : personality === 'knight' ? 3 : 4) * Math.max(1, (state.scenario.armyCap ?? 0) / COMBAT.skirmishArmyCap));
  let waveMode = sideState.aiWaveMode ?? 'gather';

  if (waveMode === 'gather') {
    // Three Lords after 60 min: if another AI is actively storming our common foe, join immediately with >= 3 regiments!
    const joiningAlliedAssault =
      state.timeS >= AI_AGES.gangUpAfterS &&
      mobileRegs.length >= AI_AGES.joinWithRegiments &&
      enemySide !== null &&
      state.sides.some(
        (other) =>
          other.side !== side &&
          !other.absent &&
          other.aiTargetSide === enemySide &&
          other.aiWaveMode === 'assault',
      );
    if ((mobileRegs.length >= waveThreshold || joiningAlliedAssault) && enemyKeep) {
      sideState.aiWaveMode = 'stage';
      sideState.aiWaveIds = mobileRegs.map((r) => r.id);
      sideState.aiWaveStartMen = mobileRegs.reduce((s, r) => s + countAliveSoldiers(r), 0);
      sideState.aiStageTimerS = 0;
      waveMode = 'stage';
      prepareEscalade(state, side, mobileRegs, enemyKeep, (cmd) => executeCommand(state, cmd, terrain, nav, forest, onNavDirty));
    } else {
      sideState.aiAttacking = false;
      return;
    }
  }

  if (!enemyKeep) {
    sideState.aiWaveMode = 'gather';
    sideState.aiAttacking = false;
    return;
  }

  const waveIdSet = new Set(sideState.aiWaveIds ?? []);
  const waveRegs = mobileRegs.filter((r) => waveIdSet.has(r.id));
  const waveAliveMen = waveRegs.reduce((s, r) => s + countAliveSoldiers(r), 0);

  // Retreat home when wave suffers >= 70% casualties (or is wiped out)
  if (waveRegs.length === 0 || waveAliveMen < (sideState.aiWaveStartMen ?? 1) * 0.3) {
    for (const r of waveRegs) {
      executeCommand(
        state,
        { type: 'issueOrder', side, regimentIds: [r.id], order: { kind: 'fallbackKeep', x: keep.x, z: keep.z } },
        terrain,
        nav,
        forest,
        onNavDirty,
      );
    }
    sideState.aiWaveMode = 'gather';
    sideState.aiWaveIds = [];
    sideState.aiAttacking = false;
    return;
  }

  const reactDt = getAiReactionIntervalS(difficulty);
  if (waveMode === 'stage') {
    sideState.aiAttacking = true;
    const dxK = keep.x - enemyKeep.x;
    const dzK = keep.z - enemyKeep.z;
    const distK = Math.max(1, Math.hypot(dxK, dzK));
    const stageDist = Math.min(115, distK * 0.45);
    const stageX = enemyKeep.x + (dxK / distK) * stageDist;
    const stageZ = enemyKeep.z + (dzK / distK) * stageDist;
    const backX = dxK / distK;
    const backZ = dzK / distK;
    const rx = -dzK / distK;
    const rz = dxK / distK;
    const facingYaw = Math.atan2(-dxK, -dzK);

    // Draw up as a structured battle line (marchland a1e8c52):
    // Front center = pikes/melee, beside = firearm foot, outer wings = cavalry, rear (+13 m) = bows & artillery!
    const frontCenter: RegimentEntity[] = [];
    const frontShot: RegimentEntity[] = [];
    const wingsCav: RegimentEntity[] = [];
    const rearSupport: RegimentEntity[] = [];
    for (const r of waveRegs) {
      const d = UNIT_DEFS[r.unitType];
      if (d.unitClass === 'siege' || (d.unitClass === 'ranged' && !d.firearm)) rearSupport.push(r);
      else if (d.unitClass === 'cavalry') wingsCav.push(r);
      else if (d.firearm) frontShot.push(r);
      else frontCenter.push(r);
    }
    // Interleave front line: [leftCav..., leftShot..., centerMelee..., rightShot..., rightCav...]
    const frontOrdered: RegimentEntity[] = [];
    const halfCav = Math.ceil(wingsCav.length / 2);
    const halfShot = Math.ceil(frontShot.length / 2);
    frontOrdered.push(...wingsCav.slice(0, halfCav));
    frontOrdered.push(...frontShot.slice(0, halfShot));
    frontOrdered.push(...frontCenter);
    frontOrdered.push(...frontShot.slice(halfShot));
    frontOrdered.push(...wingsCav.slice(halfCav));

    const stageTargets = new Map<number, { x: number; z: number }>();
    for (let i = 0; i < frontOrdered.length; i++) {
      const off = (i - (frontOrdered.length - 1) * 0.5) * 11;
      stageTargets.set(frontOrdered[i]!.id, { x: stageX + rx * off, z: stageZ + rz * off });
    }
    for (let i = 0; i < rearSupport.length; i++) {
      const off = (i - (rearSupport.length - 1) * 0.5) * 12;
      stageTargets.set(rearSupport[i]!.id, {
        x: stageX + backX * 13 + rx * off,
        z: stageZ + backZ * 13 + rz * off,
      });
    }

    let arrivedCount = 0;
    for (const r of waveRegs) {
      const tgt = stageTargets.get(r.id) ?? { x: stageX, z: stageZ };
      if (Math.hypot(r.x - stageX, r.z - stageZ) <= 42) {
        arrivedCount++;
      } else if (r.order === null) {
        executeCommand(
          state,
          { type: 'issueOrder', side, regimentIds: [r.id], order: { kind: 'march', x: tgt.x, z: tgt.z, facingYawRad: facingYaw } },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
      }
    }

    sideState.aiStageTimerS = (sideState.aiStageTimerS ?? 0) + reactDt;
    const maxStageS = personality === 'raider' ? 6 : 14;
    const enemyNearStage = foeRegs.some((e) => Math.hypot(e.x - stageX, e.z - stageZ) < 65);
    if (arrivedCount >= Math.ceil(waveRegs.length * 0.7) || sideState.aiStageTimerS >= maxStageS || enemyNearStage) {
      sideState.aiWaveMode = 'assault';
      waveMode = 'assault';
    } else {
      return;
    }
  }

  // Phase 3: Assault with per-class targetScore + artillery Keep battering + flanking cavalry + morale relief!
  if (waveMode === 'assault') {
    sideState.aiAttacking = true;
    const useFlankAndRelief = difficulty !== 'easy';
    // Morale relief: pull back battered regiment (< 40% morale)
    if (useFlankAndRelief) {
      for (const r of waveRegs) {
        if (r.morale < r.maxMorale * 0.4 && r.outOfCombatS < 3) {
          executeCommand(
            state,
            { type: 'issueOrder', side, regimentIds: [r.id], order: { kind: 'fallbackKeep', x: keep.x, z: keep.z } },
            terrain,
            nav,
            forest,
            onNavDirty,
          );
        }
      }
    }

    // Include newly recruited reinforcements that joined while assaulting
    const assaultRegs = mobileRegs.length > waveRegs.length ? mobileRegs : waveRegs;
    for (const r of assaultRegs) {
      if (r.stance === 'pikeWall' || r.formation === 'square') continue;
      // Keep attacking an already-valid standing target
      if (r.order !== null) {
        if (r.order.targetRegimentId !== undefined) {
          const curTgt = state.regiments.find(
            (e) => e.id === r.order?.targetRegimentId && !e.routing && countAliveSoldiers(e) > 0,
          );
          if (curTgt) continue;
        } else if (r.order.kind !== 'march') {
          continue;
        }
      }

      const def = UNIT_DEFS[r.unitType];
      // Storming a town, artillery batters the enemy Keep and only switches to enemy regiments closing within AI_AGES.gunGuardM (40 m)!
      let bestEnemy: RegimentEntity | null = null;
      let bestScore = Infinity;
      const gunOnlyClose = def.unitClass === 'siege';
      for (const e of foeRegs) {
        if (gunOnlyClose && Math.hypot(e.x - r.x, e.z - r.z) > AI_AGES.gunGuardM) continue;
        const sc = aiTargetScore(r, e);
        if (sc < bestScore) {
          bestScore = sc;
          bestEnemy = e;
        }
      }

      if (bestEnemy) {
        // Flanking cavalry arcs around enemy line on Normal/Hard!
        if (useFlankAndRelief && def.unitClass === 'cavalry' && Math.hypot(r.x - bestEnemy.x, r.z - bestEnemy.z) > 28) {
          const flankX = bestEnemy.x + Math.cos(bestEnemy.yawRad) * 24;
          const flankZ = bestEnemy.z - Math.sin(bestEnemy.yawRad) * 24;
          executeCommand(
            state,
            { type: 'issueOrder', side, regimentIds: [r.id], order: { kind: 'charge', x: flankX, z: flankZ } },
            terrain,
            nav,
            forest,
            onNavDirty,
          );
          executeCommand(
            state,
            { type: 'issueOrder', side, regimentIds: [r.id], order: { kind: 'charge', x: bestEnemy.x, z: bestEnemy.z, targetRegimentId: bestEnemy.id }, queue: true },
            terrain,
            nav,
            forest,
            onNavDirty,
          );
        } else {
          executeCommand(
            state,
            {
              type: 'issueOrder',
              side,
              regimentIds: [r.id],
              order: { kind: def.unitClass === 'cavalry' ? 'charge' : 'attack', x: bestEnemy.x, z: bestEnemy.z, targetRegimentId: bestEnemy.id },
            },
            terrain,
            nav,
            forest,
            onNavDirty,
          );
        }
      } else {
        executeCommand(
          state,
          {
            type: 'issueOrder',
            side,
            regimentIds: [r.id],
            order: { kind: 'attack', x: enemyKeep.x, z: enemyKeep.z, targetBuildingId: enemyKeep.id },
          },
          terrain,
          nav,
          forest,
          onNavDirty,
        );
      }
    }
  }
}
