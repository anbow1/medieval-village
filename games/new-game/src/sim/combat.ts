// Pure-TS Deterministic Regiment Combat, Formations, Morale, Ballistics, Siege & Capture Engine (zero three.js).
// Matches docs/UNITS.md, docs/GAMEPLAY.md §5–§6, and BRIEF.md F15–F17.

import {
  ARMY_CAPTAIN,
  BUILDING_DEFS,
  COMBAT,
  ECONOMY,
  FIRE,
  GREAT,
  GUNS,
  SHATTER,
  SIEGE_GEAR,
  SQUARE_FORMATION,
  STANCES,
  UNIT_DEFS,
  isWatchtowerGarrisonUnit,
  type GoodId,
  type ResourceMap,
  type UnitClass,
  type UnitDef,
  type UnitTypeId,
  WEATHER,
} from '../config.ts';
import { pushAlert } from './alerts.ts';
import { consumeRationsFromStock, findKeep, getChapelMoraleBonus, recordConsumed, recordProduced, spawnCitizen } from './economy.ts';
import { igniteAt } from './fire.ts';
import { misfires, mudAt, mudPace, wetAimMul, wetReloadMul } from './weather.ts';
import { carryOff } from './wounded.ts';
import type { NavGrid } from './pathing.ts';
import {
  beyondEscalade,
  damageEscaladesAt,
  hasReadySiegeGear,
  isFoot,
  isGate,
  plantEscalade,
  stepEscalades,
  stepSiegeGearBuilding,
  waitsForEscalade,
  walkerOf,
} from './siege.ts';
import type { TerrainField } from './terrain.ts';
import type {
  BuildingEntity,
  FormationKind,
  GateEntity,
  RegimentEntity,
  SideId,
  SimWorldState,
  SoldierEntity,
  WallSegmentEntity,
} from './types.ts';

/** Returns a regiment's effective tactical class (dismounted Dragoons fight as foot ranged infantry, not cavalry). */
export function effectiveUnitClass(reg: RegimentEntity): UnitClass {
  if (reg.unitType === 'dragoons' && reg.dismounted) return 'ranged';
  return UNIT_DEFS[reg.unitType].unitClass;
}

/** Deterministic seeded PRNG step mutating `state.rngState` (xorshift32). */
export function nextSimRand(state: SimWorldState): number {
  let x = state.rngState | 0;
  if (x === 0) x = 0x6d2b79f5;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.rngState = x >>> 0;
  return state.rngState / 4294967296;
}

export function normalizeAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function countAliveSoldiers(reg: RegimentEntity): number {
  let n = 0;
  for (const s of reg.soldiers) if (s.alive) n++;
  return n;
}

export function countSideArmyMen(state: SimWorldState, side: SideId): number {
  let n = 0;
  for (const reg of state.regiments) {
    if (reg.side !== side) continue;
    const def = UNIT_DEFS[reg.unitType];
    const alive = countAliveSoldiers(reg);
    if (alive <= 0) continue;
    n += def.unitClass === 'siege' ? Math.ceil((alive / def.count) * def.crewCount) : alive;
  }
  // Garrisoned archers/crossbowmen on watchtowers count toward the army limit (FPS/marchland menAlive)
  for (const b of state.buildings) {
    if (b.side === side && b.hp > 0 && b.type === 'watchtower' && b.garrisonCount > 0) {
      n += b.garrisonCount;
    }
  }
  return n;
}

export function getArmyCap(state: SimWorldState): number {
  return state.scenario.mode === 'campaign' ? COMBAT.campaignArmyCap : (state.scenario.armyCap ?? COMBAT.skirmishArmyCap);
}

/** One of the sizes Skirmish offers, or undefined for the usual one. */
export function armyCapFrom(asked: number | undefined): number | undefined {
  return asked !== undefined && asked !== COMBAT.skirmishArmyCap && (COMBAT.skirmishArmyCaps as readonly number[]).includes(asked) ? asked : undefined;
}

export function getRegimentMaxMen(state: SimWorldState, unitType: UnitTypeId): number {
  const def = UNIT_DEFS[unitType];
  if (def.unitClass === 'siege') return def.count;
  if (state.scenario.mode === 'campaign') return COMBAT.campaignRegimentMaxMen;
  return def.count;
}

/**
 * Manages each side's Army General (marchland `stepGenerals` / `ARMY_CAPTAIN`):
 * - Player choice (`assignGeneral`) stands while that regiment stands.
 * - If the General's regiment routs, shatters, or is wiped out, every living friendly regiment loses
 *   `ARMY_CAPTAIN.fallMoraleShock` (−10) morale at once, an alert fires, and a 120 s cooldown starts.
 * - Once cooldown expires and a side has >= `ARMY_CAPTAIN.minAutoRegiments` (3) eligible standing regiments,
 *   a new General automatically takes command of the strongest regiment.
 */
export function syncArmyCaptains(state: SimWorldState): void {
  for (const side of [0, 1, 2] as const) {
    const sideState = state.sides[side];
    if (!sideState || sideState.absent) continue;
    if (sideState.generalRegimentId === undefined) sideState.generalRegimentId = null;
    if (sideState.generalFellAtS === undefined) sideState.generalFellAtS = -1e9;

    const eligible: RegimentEntity[] = [];
    for (const r of state.regiments) {
      if (r.side !== side) continue;
      const isElig =
        UNIT_DEFS[r.unitType].unitClass !== 'siege' &&
        r.unitType !== 'militia' &&
        r.captainAlive &&
        !r.routing &&
        !r.shattered &&
        r.garrisonedInBuildingId === null &&
        countAliveSoldiers(r) > 0;
      if (isElig) eligible.push(r);
    }

    const curId = sideState.generalRegimentId;
    if (curId !== null) {
      const gen = state.regiments.find((r) => r.id === curId && r.side === side);
      const stillStands =
        gen !== undefined &&
        !gen.routing &&
        !gen.shattered &&
        gen.captainAlive &&
        gen.garrisonedInBuildingId === null &&
        countAliveSoldiers(gen) > 0;
      if (!stillStands) {
        // General routed or fell: army-wide −10 morale shock & 120 s respawn timer
        sideState.generalRegimentId = null;
        sideState.generalFellAtS = state.timeS;
        for (const r of state.regiments) {
          if (r.side === side && countAliveSoldiers(r) > 0) {
            r.morale = Math.max(0, r.morale - ARMY_CAPTAIN.fallMoraleShock);
          }
        }
        const fx = gen?.x ?? findKeep(state, side)?.x ?? 0;
        const fz = gen?.z ?? findKeep(state, side)?.z ?? 0;
        pushAlert(state, 0, 'generalFell', fx, fz, side === 0 ? 'mine' : `enemy:${side}`);
      }
    } else if (
      state.timeS - sideState.generalFellAtS >= ARMY_CAPTAIN.respawnAfterS &&
      eligible.length >= ARMY_CAPTAIN.minAutoRegiments
    ) {
      eligible.sort((a, b) => {
        const da = UNIT_DEFS[a.unitType];
        const db = UNIT_DEFS[b.unitType];
        const sa =
          a.veteranTier * 1500 +
          a.kills * 5 +
          (da.unitClass === 'cavalry' ? 1000 : 0) +
          countAliveSoldiers(a) * da.hp;
        const sb =
          b.veteranTier * 1500 +
          b.kills * 5 +
          (db.unitClass === 'cavalry' ? 1000 : 0) +
          countAliveSoldiers(b) * db.hp;
        if (sb !== sa) return sb - sa;
        return a.id - b.id;
      });
      sideState.generalRegimentId = eligible[0]!.id;
    }

    const activeId = sideState.generalRegimentId;
    for (const r of state.regiments) {
      if (r.side === side) {
        r.isArmyCaptain = activeId !== null && r.id === activeId;
      }
    }
  }
}

/** True when `reg` is the side's Army Captain or within `ARMY_CAPTAIN.auraRadiusM` of a steady friendly Army Captain. */
export function isNearArmyCaptain(state: SimWorldState, reg: RegimentEntity): boolean {
  if (reg.isArmyCaptain && reg.captainAlive && !reg.routing) return true;
  const radSq = ARMY_CAPTAIN.auraRadiusM * ARMY_CAPTAIN.auraRadiusM;
  for (const other of state.regiments) {
    if (
      other.side === reg.side &&
      other.isArmyCaptain &&
      other.captainAlive &&
      !other.routing &&
      other.garrisonedInBuildingId === null &&
      countAliveSoldiers(other) > 0
    ) {
      const dx = other.x - reg.x;
      const dz = other.z - reg.z;
      if (dx * dx + dz * dz <= radSq) return true;
    }
  }
  return false;
}

/**
 * Advances an artillery piece's limbering / unlimbering state machine (marchland `movement.ts`).
 * Returns `true` while the gun is busy hitching or unhitching its team (cannot move or fire).
 */
function stepGunLimber(reg: RegimentEntity, def: UnitDef, wantsMove: boolean, dtS: number): boolean {
  const limberS = def.limberS ?? 0;
  if (limberS <= 0) return false;
  const isLimbered = reg.limbered === true;
  const desiredTarget: 'limbered' | 'unlimbered' = wantsMove ? 'limbered' : 'unlimbered';

  if ((reg.limberTimerS ?? 0) > 0) {
    if (reg.limberTarget && reg.limberTarget !== desiredTarget) {
      // Crew reversed halfway through hitching/unhitching
      reg.limberTarget = desiredTarget;
      reg.limberTimerS = Math.max(0.1, limberS - (reg.limberTimerS ?? 0));
    }
    reg.limberTimerS = (reg.limberTimerS ?? 0) - dtS;
    if (reg.limberTimerS <= 0) {
      reg.limberTimerS = 0;
      reg.limbered = desiredTarget === 'limbered';
      reg.limberTarget = undefined;
      return false;
    }
    reg.currentSpeedMs = 0;
    return true;
  }

  if (wantsMove && !isLimbered) {
    reg.limberTarget = 'limbered';
    reg.limberTimerS = limberS;
    reg.currentSpeedMs = 0;
    return true;
  }
  if (!wantsMove && isLimbered) {
    reg.limberTarget = 'unlimbered';
    reg.limberTimerS = limberS;
    reg.currentSpeedMs = 0;
    return true;
  }
  return false;
}

/** Computes target local (right, forward) formation offsets for each soldier slot. */
export function computeFormationSlotOffset(
  slotIdx: number,
  totalAlive: number,
  width: number,
  formation: FormationKind,
  unitClass: 'infantry' | 'ranged' | 'cavalry' | 'siege',
): { right: number; forward: number } {
  const baseSpacing = unitClass === 'cavalry' ? 2.15 : unitClass === 'siege' ? 4.4 : 1.48;
  const spacing =
    formation === 'loose'
      ? baseSpacing * 1.65
      : formation === 'schiltron' || formation === 'square'
        ? baseSpacing * 0.88
        : baseSpacing;

  if (formation === 'square') {
    // Hollow Infantry Square: distribute soldiers cleanly around the 4 outer faces (front, right, rear, left).
    const perFace = Math.max(1, Math.ceil(totalAlive / 4));
    const face = Math.floor(slotIdx / perFace) % 4;
    const posInFace = slotIdx % perFace;
    const halfSpan = Math.max(spacing * 0.9, (perFace - 1) * spacing * 0.5 + spacing * 0.35);
    const t = perFace <= 1 ? 0 : (posInFace / (perFace - 1)) * 2 - 1;
    if (face === 0) return { right: t * halfSpan, forward: halfSpan };
    if (face === 1) return { right: halfSpan, forward: -t * halfSpan };
    if (face === 2) return { right: -t * halfSpan, forward: -halfSpan };
    return { right: -halfSpan, forward: t * halfSpan };
  }

  if (formation === 'schiltron') {
    const ring = Math.floor(slotIdx / 8);
    const inRing = slotIdx % 8;
    const ringCount = Math.min(8, Math.max(1, totalAlive - ring * 8));
    const angle = (inRing / ringCount) * Math.PI * 2;
    const rad = (ring + 1) * spacing * 1.05;
    return { right: Math.cos(angle) * rad, forward: Math.sin(angle) * rad };
  }

  if (formation === 'wedge') {
    // Triangular spearhead: row 0 = 1 man, row 1 = 2 men, row 2 = 3 men...
    let row = 0;
    let acc = 0;
    while (acc + row + 1 <= slotIdx) {
      acc += row + 1;
      row++;
    }
    const col = slotIdx - acc;
    const colsInRow = row + 1;
    return {
      right: (col - (colsInRow - 1) * 0.5) * spacing * 0.95,
      forward: -row * spacing * 1.1 + spacing,
    };
  }

  const effWidth =
    formation === 'column'
      ? Math.max(2, Math.min(4, width))
      : Math.max(1, Math.min(12, Math.min(width, totalAlive)));
  const row = Math.floor(slotIdx / effWidth);
  const col = slotIdx % effWidth;
  const colsInRow = Math.min(effWidth, totalAlive - row * effWidth);
  const totalRows = Math.ceil(totalAlive / effWidth);
  return {
    right: (col - (colsInRow - 1) * 0.5) * spacing,
    forward: ((totalRows - 1) * 0.5 - row) * spacing * (formation === 'column' ? 1.18 : 1.0),
  };
}

/** Spawns a fresh regiment of `unitType` at `(x, z)` facing `yawRad`. */
export function spawnRegiment(
  state: SimWorldState,
  side: SideId,
  unitType: UnitTypeId,
  x: number,
  z: number,
  yawRad: number,
  opts?: {
    count?: number;
    kills?: number;
    veteranTier?: 0 | 1 | 2;
    noUpkeep?: boolean;
    scenarioTag?: string;
    formation?: FormationKind;
  },
): RegimentEntity {
  const def = UNIT_DEFS[unitType];
  const count = opts?.count ?? def.count;
  const maxMen = Math.max(count, getRegimentMaxMen(state, unitType));
  const width = Math.max(1, Math.min(def.unitClass === 'cavalry' ? 4 : def.unitClass === 'siege' ? 2 : 6, count));
  const formation = opts?.formation ?? 'line';
  const soldiers: SoldierEntity[] = [];

  const fx = Math.sin(yawRad);
  const fz = Math.cos(yawRad);
  const rx = Math.cos(yawRad);
  const rz = -Math.sin(yawRad);

  for (let i = 0; i < count; i++) {
    const off = computeFormationSlotOffset(i, count, width, formation, def.unitClass);
    soldiers.push({
      slotIndex: i,
      alive: true,
      hp: def.hp,
      maxHp: def.hp,
      x: x + rx * off.right + fx * off.forward,
      z: z + rz * off.right + fz * off.forward,
      yawRad,
      travelM: nextSimRand(state) * 2.0,
      clip: 'idle',
      attackAnimTimerS: 0,
      meleeCooldownS: nextSimRand(state) * 0.8,
      rangedCooldownS: def.firearm && def.unitClass !== 'cavalry' && def.unitClass !== 'siege' ? 0 : nextSimRand(state) * 1.2,
      tintVar: 0.92 + nextSimRand(state) * 0.16,
    });
  }

  const vetTier = opts?.veteranTier ?? 0;
  const maxMorale = def.morale + vetTier * COMBAT.vetMaxMoraleBonusPerTier;

  const reg: RegimentEntity = {
    id: state.nextEntityId++,
    side,
    unitType,
    x,
    z,
    yawRad,
    formation,
    stance: 'guard',
    holdFire: false,
    width,
    maxMen,
    soldiers,
    captainAlive: def.unitClass !== 'siege',
    morale: maxMorale,
    maxMorale,
    fatigue: 0,
    routing: false,
    kills: opts?.kills ?? 0,
    veteranTier: vetTier,
    currentSpeedMs: 0,
    chargeTimerS: 0,
    outOfCombatS: 10,
    order: null,
    orderQueue: [],
    path: [],
    refittingTo: null,
    refitTimerS: 0,
    reinforceTimerS: 0,
    garrisonedInBuildingId: null,
    noUpkeep: opts?.noUpkeep,
    scenarioTag: opts?.scenarioTag,
    ammoVolleys: def.firearm ? COMBAT.firearmMaxAmmoVolleys : undefined,
    maxAmmoVolleys: def.firearm ? COMBAT.firearmMaxAmmoVolleys : undefined,
    ammoResupplyTimerS: 0,
    dismounted: false,
    limbered: false,
    limberTimerS: 0,
    routCount: 0,
    shattered: false,
  };
  state.regiments.push(reg);
  return reg;
}

/** Updates veteran tier from kills per man (0.6 -> Tier 1, 1.5 -> Tier 2 per GAMEPLAY.md §6). */
export function refreshRegimentStats(state: SimWorldState, reg: RegimentEntity): void {
  const def = UNIT_DEFS[reg.unitType];
  const alive = Math.max(1, countAliveSoldiers(reg));
  const kpm = reg.kills / alive;
  if (kpm >= COMBAT.vetTier2KillsPerMan) reg.veteranTier = 2;
  else if (kpm >= COMBAT.vetTier1KillsPerMan) reg.veteranTier = 1;
  else reg.veteranTier = 0;

  const sideState = state.sides[reg.side];
  let maxM = def.morale + reg.veteranTier * COMBAT.vetMaxMoraleBonusPerTier;
  if (!reg.captainAlive && def.unitClass !== 'siege') maxM -= COMBAT.missingCaptainMaxMoralePenalty;
  if (isNearArmyCaptain(state, reg)) maxM += ARMY_CAPTAIN.moraleBonus;
  const chapelBonus = getChapelMoraleBonus(state, reg.side);
  if (chapelBonus > 0) maxM += chapelBonus;
  else if (sideState?.hasChapel) maxM += ECONOMY.chapelMoraleBonus;
  if (sideState?.hasCathedral) maxM += GREAT.cathedralMorale;
  if (sideState?.armyStarving && !reg.noUpkeep) maxM -= ECONOMY.starvingArmyMoralePenalty;
  if (sideState?.unpaidPenaltyActive && !reg.noUpkeep) maxM -= COMBAT.unpaidMoralePenalty;
  if (reg.formation === 'loose') maxM -= 6;
  reg.maxMorale = Math.max(12, maxM);
  if (reg.morale > reg.maxMorale) reg.morale = reg.maxMorale;
}

/** Classifies attack arc relative to defender's facing (`front`, `flank`, or `rear`). */
export function classifyAttackArc(
  attackerX: number,
  attackerZ: number,
  defender: RegimentEntity,
): 'front' | 'flank' | 'rear' {
  // Schiltron and Hollow Square have all-round 360-degree frontage against cavalry and flanking!
  if (defender.formation === 'schiltron' || defender.formation === 'square') return 'front';
  const toAttX = attackerX - defender.x;
  const toAttZ = attackerZ - defender.z;
  const len = Math.hypot(toAttX, toAttZ);
  if (len < 1e-4) return 'front';
  const dfx = Math.sin(defender.yawRad);
  const dfz = Math.cos(defender.yawRad);
  const dot = (toAttX * dfx + toAttZ * dfz) / len;
  if (dot >= 0.45) return 'front';
  if (dot <= -0.45) return 'rear';
  return 'flank';
}

export { pushAlert };

function applyDamageToRegiment(
  state: SimWorldState,
  defender: RegimentEntity,
  attacker: RegimentEntity | null,
  rawDamage: number,
  armorPierce: number,
  isMissile: boolean,
  arc: 'front' | 'flank' | 'rear',
  extraMoraleShock = 0,
  isFirearm = false,
  isSiege = false,
): number {
  const def = UNIT_DEFS[defender.unitType];
  const aliveList = defender.soldiers.filter((s) => s.alive);
  if (aliveList.length === 0) return 0;

  // Front-arc shield block for missiles (Shield Wall doubles arrow block, capped at 0.85;
  // musket balls pierce shields just like armour per marchland missiles.ts!)
  if (isMissile && arc === 'front' && def.shieldBlock > 0) {
    const rawBlock =
      defender.stance === 'shieldWall'
        ? Math.min(0.85, def.shieldBlock * STANCES.shieldWall.arrowBlockMul)
        : def.shieldBlock;
    const effBlock = isFirearm ? rawBlock * (1 - armorPierce) : rawBlock;
    if (nextSimRand(state) < effBlock) return 0;
  }

  const effArmor = def.armour * (1 - armorPierce);
  const arcMul = arc === 'rear' ? COMBAT.rearDamageMul : arc === 'flank' ? COMBAT.flankDamageMul : 1.0;
  const squareSiegeMul = isSiege && defender.formation === 'square' ? SQUARE_FORMATION.siegeDamageMul : 1.0;
  const dmg = Math.max(1, rawDamage * (1 - effArmor) * arcMul * squareSiegeMul);

  // Pick a live soldier (weighted toward front ranks)
  const victim = aliveList[Math.floor(nextSimRand(state) * Math.min(aliveList.length, 6))] ?? aliveList[0]!;
  victim.hp -= dmg;
  victim.hurtAtS = state.timeS;

  let killed = 0;
  if (victim.hp <= 0) {
    victim.hp = 0;
    victim.alive = false;
    victim.deadS = 0;
    killed = 1;
    carryOff(state, defender, victim.slotIndex);
    state.sides[defender.side].totalLosses++;
    const defCls = def.unitClass;
    const defLosses = (state.sides[defender.side].lossesByClass ??= {});
    defLosses[defCls] = (defLosses[defCls] ?? 0) + 1;
    if (attacker) {
      attacker.kills++;
      state.sides[attacker.side].totalKills++;
      const attCls = UNIT_DEFS[attacker.unitType].unitClass;
      const attKills = (state.sides[attacker.side].killsByClass ??= {});
      attKills[attCls] = (attKills[attCls] ?? 0) + 1;
      // Kill gold bounty & morale boost (ported from Marchland combat.ts `kill`)
      const bounty = Math.max(2, Math.round(((def.cost.gold ?? 20) / Math.max(1, def.count)) * 0.25));
      state.sides[attacker.side].stock.gold += bounty;
      attacker.morale = Math.min(attacker.maxMorale, attacker.morale + 0.5);
    }

    // Captain survival roll when regiment loses soldiers (higher chance when below 50% strength)
    const remaining = aliveList.length - 1;
    if (defender.captainAlive && def.unitClass !== 'siege') {
      const capChance = remaining === 0 ? 1.0 : 1.0 / Math.max(3, remaining + 2);
      if (nextSimRand(state) < capChance) {
        defender.captainAlive = false;
        defender.morale = Math.max(0, defender.morale - COMBAT.captainDeathMoraleShock);
      }
    }

    // Morale drop proportional to casualty fraction
    const lossFrac = 1 / Math.max(1, defender.maxMen);
    const wedgeFlankExtra = defender.formation === 'wedge' && arc !== 'front' ? 1.35 : 1.0;
    defender.morale = Math.max(0, defender.morale - COMBAT.moraleLossPerCasualtyFrac * lossFrac * wedgeFlankExtra);

    // Track Mission 5/6 lost player artillery pieces
    if (defender.side === 0 && def.unitClass === 'siege') {
      state.scenario.playerCannonsLost++;
    }
  }

  if (extraMoraleShock > 0) {
    defender.morale = Math.max(0, defender.morale - extraMoraleShock);
  }
  defender.outOfCombatS = 0;

  const remainingAlive = countAliveSoldiers(defender);
  if (!defender.routing && defender.morale <= COMBAT.routThresholdMorale && remainingAlive > 0) {
    defender.routing = true;
    defender.routCount = (defender.routCount ?? 0) + 1;
    if (
      defender.routCount >= SHATTER.maxRouts ||
      remainingAlive < defender.maxMen * SHATTER.minStrengthFrac
    ) {
      defender.shattered = true;
    }
    defender.order = null;
    defender.orderQueue = [];
    defender.path = [];
    pushAlert(state, defender.side, 'regimentRout', defender.x, defender.z, defender.unitType);
    // Morale contagion within 35 m (Marchland combat.ts): friendly rout shocks allies (-6), cheers foes (+5)
    for (const other of state.regiments) {
      if (other === defender || other.routing || other.garrisonedInBuildingId !== null) continue;
      if (countAliveSoldiers(other) === 0) continue;
      const dx = other.x - defender.x;
      const dz = other.z - defender.z;
      if (dx * dx + dz * dz > 35 * 35) continue;
      if (other.side === defender.side) {
        other.morale = Math.max(0, other.morale - 6);
      } else {
        other.morale = Math.min(other.maxMorale, other.morale + 5);
      }
    }
  }

  return killed;
}

/** Checks & advances recruitment queues at Keep, Barracks, and Gun Foundry (faster at higher levels). */
function stepRecruitmentQueues(state: SimWorldState, dtS: number): void {
  for (const b of state.buildings) {
    if (b.hp <= 0 || b.buildProgress < 1 || b.recruitQueue.length === 0) continue;
    const head = b.recruitQueue[0]!;
    if (head.arrivedCrew >= head.neededCrew) {
      const speedMul = ECONOMY.recruitSpeedByLevel[Math.max(0, Math.min(4, b.level - 1))]!;
      head.trainTimerS += dtS * speedMul;
      if (head.trainTimerS >= 2.0) {
        const fx = Math.sin(b.yawRad);
        const fz = Math.cos(b.yawRad);
        const spawnX = b.x + fx * 10;
        const spawnZ = b.z + fz * 10;
        const reg = spawnRegiment(state, b.side, head.unitType, spawnX, spawnZ, b.yawRad);
        // Auto-march newly recruited regiment to its trainer's Rally Point (or Stable's Rally Point for cavalry if Barracks has none)
        let rally = b.rallyPoint ?? null;
        if (!rally && b.type === 'barracks' && UNIT_DEFS[head.unitType].unitClass === 'cavalry') {
          const stableWithRally = state.buildings.find(
            (x) => x.side === b.side && x.type === 'stable' && x.hp > 0 && x.buildProgress >= 1 && x.rallyPoint,
          );
          if (stableWithRally?.rallyPoint) rally = stableWithRally.rallyPoint;
        }
        if (rally) {
          const def = UNIT_DEFS[head.unitType];
          let rx = rally.x;
          let rz = rally.z;
          // Respect Militia home-defence radius so a distant Keep rally point clamps cleanly inside patrol range
          if (def.homeDefenceRadiusM !== undefined) {
            const dx = rx - b.x;
            const dz = rz - b.z;
            const d = Math.hypot(dx, dz);
            const maxR = def.homeDefenceRadiusM - 4;
            if (d > maxR && d > 0.01) {
              rx = b.x + (dx / d) * maxR;
              rz = b.z + (dz / d) * maxR;
            }
          }
          if (Math.hypot(rx - spawnX, rz - spawnZ) > 3.5) {
            reg.order = {
              kind: 'march',
              x: rx,
              z: rz,
              facingYawRad: Math.atan2(rx - spawnX, rz - spawnZ),
            };
          }
        }
        b.recruitQueue.shift();
      }
    }
  }
}

/**
 * What one man costs in food and gold beside the usual: where Skirmish allows an army three times as large, a
 * man takes a third, so the town that kept a hundred men keeps three hundred.
 */
export function keepPerMan(state: SimWorldState): number {
  return state.scenario.armyCap ? COMBAT.skirmishArmyCap / state.scenario.armyCap : 1;
}

/** Pays army upkeep (0.2 gold/man/min) and soldier food rations (0.25 rations/man/min) from Keep stock. */
function stepArmyLogistics(state: SimWorldState, dtS: number): void {
  const share = keepPerMan(state);
  for (const s of state.sides) {
    if (s.absent) continue;
    const side = s.side;
    let payingMen = 0;
    for (const reg of state.regiments) {
      if (reg.side !== side || reg.noUpkeep) continue;
      const alive = countAliveSoldiers(reg);
      if (alive <= 0) continue;
      const def = UNIT_DEFS[reg.unitType];
      payingMen += def.unitClass === 'siege' ? Math.ceil((alive / def.count) * def.crewCount) : alive;
    }
    if (side === 0 || state.scenario.mode !== 'campaign') {
      for (const b of state.buildings) {
        if (b.side === side && b.hp > 0 && b.type === 'watchtower' && b.garrisonCount > 0) {
          payingMen += b.garrisonCount;
        }
      }
    }

    if (payingMen === 0) {
      s.armyStarving = false;
      s.unpaidUpkeepS = 0;
      s.unpaidPenaltyActive = false;
      continue;
    }

    // Soldier rations
    const needRations = (payingMen * share * ECONOMY.soldierRationsPerMin / 60) * dtS;
    const fed = consumeRationsFromStock(s, needRations);
    s.armyStarving = !fed;
    if (!fed) {
      const keep = findKeep(state, side);
      if (keep) pushAlert(state, side, 'hunger', keep.x, keep.z, 'army');
    }

    // Soldier gold upkeep
    const needGold = (payingMen * share * COMBAT.upkeepGoldPerManPerMin / 60) * dtS;
    if (s.stock.gold >= needGold) {
      s.stock.gold -= needGold;
      recordConsumed(s, 'gold', needGold);
      s.unpaidUpkeepS = Math.max(0, s.unpaidUpkeepS - dtS * 2);
      if (s.unpaidUpkeepS === 0) s.unpaidPenaltyActive = false;
    } else {
      s.stock.gold = 0;
      s.unpaidUpkeepS += dtS;
      if (s.unpaidUpkeepS >= COMBAT.unpaidGraceS) {
        s.unpaidPenaltyActive = true;
      }
    }
  }
}

/** Handles Keep & garrisoned Watchtower arrows plus automatic twin-leaf gate opening for friendlies. */
function stepFortifications(state: SimWorldState, dtS: number, terrain: TerrainField): void {
  // 1. Auto-opening friendly gates
  const openRadSq = ECONOMY.gateOpenRadiusM * ECONOMY.gateOpenRadiusM;
  for (const g of state.gates) {
    if (g.destroyed || g.hp <= 0) {
      g.openFraction = 1;
      continue;
    }
    let friendlyNear = false;
    for (const c of state.citizens) {
      if (c.side === g.side && (c.x - g.x) * (c.x - g.x) + (c.z - g.z) * (c.z - g.z) <= openRadSq) {
        friendlyNear = true;
        break;
      }
    }
    if (!friendlyNear) {
      for (const r of state.regiments) {
        if (r.side === g.side && countAliveSoldiers(r) > 0 && (r.x - g.x) * (r.x - g.x) + (r.z - g.z) * (r.z - g.z) <= openRadSq * 1.6) {
          friendlyNear = true;
          break;
        }
      }
    }
    const targetOpen = friendlyNear ? 1 : 0;
    g.openFraction += (targetOpen - g.openFraction) * Math.min(1, dtS * 4.5);
  }

  // 2. Keep & Watchtower defensive missile fire
  for (const b of state.buildings) {
    if (b.hp <= 0 || b.buildProgress < 1) continue;
    if (b.type !== 'keep' && b.type !== 'watchtower') continue;

    let rangeM = 0;
    let reloadS = 1.0;
    let dmg = 9;
    let ap = 0;
    let shots = 1;
    let kind: 'arrow' | 'bolt' | 'musketball' = 'arrow';
    let projSpeed = 38;
    let accuracyMul = 1.15;

    if (b.type === 'keep') {
      const kLvl = ECONOMY.keepLevels[b.level - 1]!;
      rangeM = kLvl.arrowRangeM;
      reloadS = kLvl.arrowIntervalS;
      dmg = kLvl.arrowDamage;
    } else if (b.garrisonCount > 0 && b.garrisonType) {
      const uDef = UNIT_DEFS[b.garrisonType];
      if (!uDef.ranged) continue;
      const wIdx = Math.max(0, Math.min(4, b.level - 1));
      rangeM = uDef.ranged.maxRangeM + ECONOMY.watchtowerRangeBonusByLevel[wIdx]!;
      // Garrisoned men fire one after another from the battlements (faster from higher stone towers)
      reloadS = uDef.ranged.reloadS / (Math.max(1, b.garrisonCount) * ECONOMY.watchtowerFireRateByLevel[wIdx]!);
      dmg = uDef.ranged.damage;
      ap = uDef.ranged.armorPierce;
      shots = 1;
      kind =
        uDef.ranged.kind === 'musketball'
          ? 'musketball'
          : uDef.ranged.kind === 'bolt' || b.garrisonType === 'crossbowmen'
            ? 'bolt'
            : 'arrow';
      projSpeed = uDef.ranged.projectileSpeedMs ?? (kind === 'musketball' ? 160 : kind === 'bolt' ? 48 : 38);
      accuracyMul = 1.15 / Math.max(0.5, uDef.ranged.spreadFactor ?? 1.0);
    } else {
      continue;
    }

    b.fireCooldownS -= dtS;
    if (b.fireCooldownS > 0) continue;

    // Nearest enemy regiment in range
    let target: RegimentEntity | null = null;
    let bestDist = rangeM;
    for (const reg of state.regiments) {
      if (reg.side === b.side || reg.garrisonedInBuildingId !== null || countAliveSoldiers(reg) === 0) continue;
      const d = Math.hypot(reg.x - b.x, reg.z - b.z);
      if (d <= bestDist) {
        bestDist = d;
        target = reg;
      }
    }
    if (!target) continue;

    b.fireCooldownS = reloadS;
    const sy = terrain.heightAt(b.x, b.z) + (b.type === 'keep' ? 7.5 : 8.5);
    const ty = terrain.heightAt(target.x, target.z) + 1.1;
    const flightS = Math.max(kind === 'musketball' ? 0.08 : 0.25, bestDist / projSpeed);
    const arcH =
      kind === 'musketball'
        ? Math.min(0.6, bestDist * 0.008)
        : kind === 'bolt'
          ? Math.min(5, bestDist * 0.06)
          : Math.min(14, bestDist * 0.16);

    for (let i = 0; i < shots; i++) {
      state.projectiles.push({
        id: state.nextEntityId++,
        side: b.side,
        kind,
        sourceRegimentId: null,
        x: b.x,
        y: sy,
        z: b.z,
        startX: b.x,
        startY: sy,
        startZ: b.z,
        targetX: target.x + (nextSimRand(state) - 0.5) * 3.0,
        targetY: ty,
        targetZ: target.z + (nextSimRand(state) - 0.5) * 3.0,
        flightTimeS: flightS,
        elapsedS: 0,
        arcHeightM: arcH,
        damage: dmg,
        armorPierce: ap,
        splashRadiusM: 0,
        buildingDamage: 0,
        targetRegimentId: target.id,
        targetBuildingId: null,
        targetWallId: null,
        shooterAccuracyMul: accuracyMul,
      });
      if (kind === 'musketball') {
        state.fxEvents.push({ kind: 'musketShot', x: b.x, y: sy + 0.5, z: b.z, intensity: 1.0 });
      }
    }
  }
}

/** Updates 3 strategic capture points (20 s uncontested within 30 m -> mine/quarry/village income; supports 2 or 3 sides!). */
function stepCapturePoints(state: SimWorldState, dtS: number): void {
  const radSq = COMBAT.captureRadiusM * COMBAT.captureRadiusM;
  for (const cp of state.capturePoints) {
    let presentSide: SideId | null = null;
    let contested = false;
    for (const reg of state.regiments) {
      if (reg.routing || reg.garrisonedInBuildingId !== null || countAliveSoldiers(reg) === 0) continue;
      const dSq = (reg.x - cp.x) * (reg.x - cp.x) + (reg.z - cp.z) * (reg.z - cp.z);
      if (dSq <= radSq) {
        if (presentSide === null) presentSide = reg.side;
        else if (presentSide !== reg.side) {
          contested = true;
          break;
        }
      }
    }

    const transferCapturedStructures = (newOwner: SideId): void => {
      for (const b of state.buildings) {
        if (b.hp <= 0 || b.type === 'keep' || b.side === newOwner) continue;
        const dSq = (b.x - cp.x) * (b.x - cp.x) + (b.z - cp.z) * (b.z - cp.z);
        if (dSq <= radSq) {
          b.side = newOwner;
          if (b.type === 'watchtower') {
            b.garrisonCount = 0;
            b.garrisonType = null;
            b.garrisonRegimentIds = [];
          }
          state.visualRevision++;
        }
      }
    };

    if (presentSide !== null && !contested) {
      if (cp.owner !== presentSide) {
        if (cp.capturingSide !== presentSide) {
          cp.capturingSide = presentSide;
          cp.captureProgressS = 0;
        }
        cp.captureProgressS += dtS;
        if (cp.captureProgressS >= COMBAT.captureTimeS) {
          cp.owner = presentSide;
          cp.capturingSide = null;
          cp.captureProgressS = 0;
          transferCapturedStructures(presentSide);
          pushAlert(state, presentSide, 'pointCaptured', cp.x, cp.z, cp.label);
        }
      }
    } else if (contested) {
      // Contested: progress pauses (nobody captures)
    } else {
      cp.captureProgressS = Math.max(0, cp.captureProgressS - dtS * 0.5);
    }

    if (cp.owner !== null) {
      const s = state.sides[cp.owner];
      if (s && !s.absent) {
        const income: ResourceMap = COMBAT.captureIncomePerMin[cp.kind];
        for (const g of Object.keys(income) as GoodId[]) {
          const amt = ((income[g] ?? 0) / 60) * dtS;
          s.stock[g] = (s.stock[g] ?? 0) + amt;
          recordProduced(s, g, amt);
        }
      }
    }
  }
}

/** Steps ballistic projectiles in flight and resolves ground/regiment/wall/building impacts. */
function stepProjectiles(state: SimWorldState, dtS: number, nav: NavGrid): boolean {
  let navDirty = false;
  for (let i = state.projectiles.length - 1; i >= 0; i--) {
    const p = state.projectiles[i]!;
    p.elapsedS += dtS;
    const t = Math.min(1, p.elapsedS / Math.max(0.05, p.flightTimeS));
    p.x = p.startX + (p.targetX - p.startX) * t;
    p.z = p.startZ + (p.targetZ - p.startZ) * t;
    p.y = p.startY + (p.targetY - p.startY) * t + 4 * p.arcHeightM * t * (1 - t);

    if (t < 1) continue;

    // Resolve impact!
    const shooter = p.sourceRegimentId !== null ? state.regiments.find((r) => r.id === p.sourceRegimentId) ?? null : null;

    if (p.kind === 'mortar' || p.kind === 'cannonball') {
      state.fxEvents.push({
        kind: 'mortarImpact',
        x: p.targetX,
        y: p.targetY,
        z: p.targetZ,
        intensity: p.kind === 'mortar' ? 1.4 : 1.0,
      });
    }

    // 1. Direct building damage (heavy artillery shot deals GUNS.keepFactor = 3x damage to Keeps!)
    if (p.targetBuildingId !== null && p.buildingDamage > 0) {
      const b = state.buildings.find((x) => x.id === p.targetBuildingId);
      if (b && b.hp > 0 && !b.indestructible) {
        const heavyOnKeep = b.type === 'keep' && (p.kind === 'cannonball' || p.kind === 'mortar');
        const bldDmg = p.buildingDamage * (heavyOnKeep ? GUNS.keepFactor : 1);
        b.hp = Math.max(0, b.hp - bldDmg);
        igniteAt(state, b, FIRE.igniteBy[p.kind], p.id);
        if (b.hp <= 0) {
          state.sides[b.side].buildingsLost++;
          pushAlert(state, b.side, 'buildingLost', b.x, b.z, b.type);
          navDirty = true;
          state.visualRevision++;
        }
      }
    }

    // Siege gear at a wall is as good a mark as the wall
    if (p.buildingDamage > 0 && p.splashRadiusM > 0) damageEscaladesAt(state, p.side, p.targetX, p.targetZ, p.splashRadiusM, p.buildingDamage);

    // 2. Direct wall / gate siege damage
    if (p.targetWallId !== null && p.buildingDamage > 0) {
      const w = state.walls.find((x) => x.id === p.targetWallId);
      if (w && !w.destroyed && w.hp > 0) {
        w.hp = Math.max(0, w.hp - p.buildingDamage);
        state.visualRevision++;
        if (w.hp <= 0) {
          w.destroyed = true;
          navDirty = true;
          if (state.scenario.fortressBreachedAtS === null) state.scenario.fortressBreachedAtS = state.timeS;
          pushAlert(state, w.side, 'wallBreached', w.x, w.z, 'wall');
          state.fxEvents.push({ kind: 'wallCollapse', x: w.x, y: p.targetY, z: w.z, intensity: 1.2 });
        }
      } else {
        const g = state.gates.find((x) => x.id === p.targetWallId);
        if (g && !g.destroyed && g.hp > 0) {
          g.hp = Math.max(0, g.hp - p.buildingDamage);
          state.visualRevision++;
          if (g.hp <= 0) {
            g.destroyed = true;
            navDirty = true;
            if (state.scenario.fortressBreachedAtS === null) state.scenario.fortressBreachedAtS = state.timeS;
            pushAlert(state, g.side, 'wallBreached', g.x, g.z, 'gate');
            state.fxEvents.push({ kind: 'wallCollapse', x: g.x, y: p.targetY, z: g.z, intensity: 1.3 });
          }
        }
      }
    }

    // 3. Regiment hits (direct or splash radius)
    const impactRadius = Math.max(3.2, p.splashRadiusM + 2.2);
    for (const reg of state.regiments) {
      if (reg.side === p.side || reg.garrisonedInBuildingId !== null || countAliveSoldiers(reg) === 0) continue;
      const d = Math.hypot(reg.x - p.targetX, reg.z - p.targetZ);
      const isDirect = reg.id === p.targetRegimentId && d <= 9.0;
      if (!isDirect && d > impactRadius) continue;

      // Accuracy & cover modifiers (loose formation −40%, forest cover −35%)
      let acc =
        p.kind === 'cannonball'
          ? 0.24
          : p.kind === 'mortar'
            ? 0.28
            : p.kind === 'musketball'
              ? 0.26
              : p.kind === 'bolt'
                ? 0.20
                : 0.125;
      acc *= p.shooterAccuracyMul;
      if (reg.formation === 'loose') acc *= 1 - COMBAT.missileLooseReduction;
      if (nav.isForestCellAt(reg.x, reg.z)) {
        if (!p.ignoresForestCover) acc *= 1 - COMBAT.missileForestCover;
        if (reg.unitType === 'riflemen') acc *= 1 - COMBAT.riflemenForestCoverBonus;
      }
      // Realistic historical dispersion: close-range volleys are deadly, long-range shots drop off sharply!
      const flightDist = Math.hypot(p.targetX - p.startX, p.targetZ - p.startZ);
      acc *= Math.max(0.42, Math.min(1.22, 1.22 - flightDist / 105));

      const isFirearm = p.kind === 'musketball';
      const isSiege = p.kind === 'cannonball' || p.kind === 'mortar';
      if ((p.kind === 'arrow' || p.kind === 'bolt') && UNIT_DEFS[reg.unitType].shieldBlock >= 0.2) {
        reg.aiShieldWallTimerS = 4.0;
      }
      if (p.splashRadiusM > 0) {
        // Artillery splash hits dense formations (and deals 1.4x vs packed Squares!) without erasing entire lines per salvo
        const splashRolls = p.kind === 'mortar' ? 2 : 1;
        for (let r = 0; r < splashRolls; r++) {
          if (nextSimRand(state) < acc) {
            const arc = classifyAttackArc(p.startX, p.startZ, reg);
            applyDamageToRegiment(state, reg, shooter, p.damage, p.armorPierce, true, arc, p.kind === 'mortar' ? 3 : 2, false, isSiege);
          }
        }
      } else if (nextSimRand(state) < acc) {
        const arc = classifyAttackArc(p.startX, p.startZ, reg);
        const moraleShock = (isFirearm ? 0.85 : 0.4) + (p.extraMoraleShock ?? 0);
        applyDamageToRegiment(state, reg, shooter, p.damage, p.armorPierce, true, arc, moraleShock, isFirearm, false);
        state.fxEvents.push({ kind: 'arrowHit', x: p.targetX, y: p.targetY, z: p.targetZ, intensity: isFirearm ? 0.7 : 0.5 });
      }
      if (isDirect && p.splashRadiusM === 0) break;
    }

    // 4. Rolling cannonball through-hits: roundshot bounces & skids `rollDistM` past impact, bowling through deep files!
    if (p.kind === 'cannonball' && (p.rollDistM ?? 0) > 0) {
      const fdx = p.targetX - p.startX;
      const fdz = p.targetZ - p.startZ;
      const fLen = Math.hypot(fdx, fdz);
      if (fLen > 1e-3) {
        const dirX = fdx / fLen;
        const dirZ = fdz / fLen;
        const rollDist = p.rollDistM!;
        const rollDistAcc = Math.max(0.42, Math.min(1.15, 1.15 - fLen / 110));
        // Visual dust splashes where the roundshot bounces & skids across the turf!
        const puffCount = rollDist >= 8 ? 3 : 2;
        for (let pi = 1; pi <= puffCount; pi++) {
          const dist = (rollDist * pi) / (puffCount + 0.25);
          state.fxEvents.push({
            kind: 'arrowHit',
            x: p.targetX + dirX * dist,
            y: p.targetY,
            z: p.targetZ + dirZ * dist,
            intensity: Math.max(0.5, 0.85 - pi * 0.12),
          });
        }
        let rollHits = 0;
        for (const reg of state.regiments) {
          if (rollHits >= GUNS.rollMaxHits) break;
          if (reg.side === p.side || reg.garrisonedInBuildingId !== null || countAliveSoldiers(reg) === 0) continue;
          const rx = reg.x - p.targetX;
          const rz = reg.z - p.targetZ;
          const proj = rx * dirX + rz * dirZ;
          if (proj < -1.5 || proj > rollDist + 2.0) continue;
          const lateral = Math.abs(rx * dirZ - rz * dirX);
          if (lateral > 4.2) continue;
          // Count living soldiers lying along the rolling bounce corridor
          const corridorMen = reg.soldiers.filter((s) => {
            if (!s.alive) return false;
            const sx = s.x - p.targetX;
            const sz = s.z - p.targetZ;
            const sp = sx * dirX + sz * dirZ;
            if (sp < 0.2 || sp > rollDist) return false;
            return Math.abs(sx * dirZ - sz * dirX) <= 1.85;
          });
          const attempts = Math.min(GUNS.rollMaxHits - rollHits, Math.max(1, corridorMen.length));
          const arc = classifyAttackArc(p.startX, p.startZ, reg);
          let effRollChance = GUNS.rollHitChance * rollDistAcc;
          if (reg.formation === 'loose') effRollChance *= 1 - COMBAT.missileLooseReduction;
          if (nav.isForestCellAt(reg.x, reg.z)) effRollChance *= 1 - COMBAT.missileForestCover;
          for (let k = 0; k < attempts; k++) {
            if (nextSimRand(state) < effRollChance) {
              const taper = Math.max(0.45, 0.85 - rollHits * 0.18);
              applyDamageToRegiment(
                state,
                reg,
                shooter,
                p.damage * taper,
                p.armorPierce,
                true,
                arc,
                GUNS.rollMoraleShock,
                false,
                true,
              );
              rollHits++;
              if (rollHits >= GUNS.rollMaxHits) break;
            }
          }
        }
      }
    }

    state.projectiles.splice(i, 1);
  }
  return navDirty;
}

/** Main 60 Hz Regiment Movement, Formations, Melee, Missile, Morale & Siege step. */
export function stepCombat(
  state: SimWorldState,
  dtS: number,
  terrain: TerrainField,
  nav: NavGrid,
): { navDirty: boolean } {
  let navDirty = false;

  syncArmyCaptains(state);
  stepRecruitmentQueues(state, dtS);
  stepArmyLogistics(state, dtS);
  stepFortifications(state, dtS, terrain);
  stepCapturePoints(state, dtS);
  if (stepProjectiles(state, dtS, nav)) navDirty = true;
  const storm = stepEscalades(state, dtS);
  if (storm) {
    if (storm.navDirty) navDirty = true;
    for (const e of storm.raised) {
      const wall = state.walls.find((w) => w.id === e.wallId);
      if (wall) pushAlert(state, wall.side, 'wallScaled', e.x, e.z, e.kind);
      state.fxEvents.push({ kind: 'buildHammer', x: e.x, y: terrain.heightAt(e.x, e.z) + 2, z: e.z, intensity: 1 });
    }
    for (const e of storm.fallen) {
      // Whoever is on the rungs falls with them
      for (const reg of state.regiments) {
        if (reg.side !== e.side || !isFoot(reg)) continue;
        for (const s of reg.soldiers) {
          if (!s.alive || Math.hypot(s.x - e.x, s.z - e.z) > 2.2) continue;
          applyDamageToRegiment(state, reg, null, SIEGE_GEAR.fallDamage, 1, false, 'front', 1.5);
        }
      }
      state.fxEvents.push({ kind: 'wallCollapse', x: e.x, y: terrain.heightAt(e.x, e.z) + 1.5, z: e.z, intensity: 0.6 });
    }
  }

  const shatteredToDisband: RegimentEntity[] = [];

  // Step every active regiment in alternating order (tick % 2) so side 0 never has a persistent first-strike bias!
  const regCount = state.regiments.length;
  const reverseOrder = (state.tick & 1) === 1;
  for (let ri = 0; ri < regCount; ri++) {
    const reg = state.regiments[reverseOrder ? regCount - 1 - ri : ri]!;
    const aliveMen = countAliveSoldiers(reg);
    if (aliveMen <= 0) continue;
    if (reg.garrisonedInBuildingId !== null) continue;

    const def = UNIT_DEFS[reg.unitType];
    refreshRegimentStats(state, reg);
    reg.outOfCombatS += dtS;
    stepSiegeGearBuilding(reg, dtS);
    if (reg.chargeTimerS > 0) reg.chargeTimerS = Math.max(0, reg.chargeTimerS - dtS);
    if ((reg.aiShieldWallTimerS ?? 0) > 0) reg.aiShieldWallTimerS = Math.max(0, (reg.aiShieldWallTimerS ?? 0) - dtS);

    // 1. Active refitting (20 s base stationary near barracks, accelerated by Barracks level)
    if (reg.refittingTo !== null) {
      let bestBarLvl = 1;
      for (const b of state.buildings) {
        if (b.side === reg.side && b.type === 'barracks' && b.buildProgress >= 1 && b.hp > 0 && Math.hypot(b.x - reg.x, b.z - reg.z) <= 28) {
          if (b.level > bestBarLvl) bestBarLvl = b.level;
        }
      }
      reg.refitTimerS += dtS * ECONOMY.recruitSpeedByLevel[Math.max(0, Math.min(4, bestBarLvl - 1))]!;
      reg.currentSpeedMs = 0;
      if (reg.refitTimerS >= COMBAT.refitDurationS) {
        const newDef = UNIT_DEFS[reg.refittingTo];
        reg.unitType = reg.refittingTo;
        reg.refittingTo = null;
        reg.refitTimerS = 0;
        reg.maxMen = Math.max(aliveMen, getRegimentMaxMen(state, reg.unitType));
        reg.ammoVolleys = newDef.firearm ? COMBAT.firearmMaxAmmoVolleys : undefined;
        reg.maxAmmoVolleys = newDef.firearm ? COMBAT.firearmMaxAmmoVolleys : undefined;
        reg.dismounted = false;
        const moraleFrac = reg.morale / Math.max(1, reg.maxMorale);
        for (const s of reg.soldiers) {
          if (!s.alive) continue;
          const hpFrac = s.hp / Math.max(1, s.maxHp);
          s.maxHp = newDef.hp;
          s.hp = Math.max(1, newDef.hp * hpFrac);
        }
        refreshRegimentStats(state, reg);
        reg.morale = Math.min(reg.maxMorale, reg.maxMorale * moraleFrac);
        state.visualRevision++;
      }
      continue;
    }

    // 2. Routing, Rallying & Permanent Shatter (RULES.md §9)
    const keep = findKeep(state, reg.side);
    const armyCapRallyMul = isNearArmyCaptain(state, reg) ? ARMY_CAPTAIN.rallySpeedMul : 1.0;
    if (reg.routing) {
      const rallyMul = (reg.captainAlive || def.unitClass === 'siege' ? 1.0 : COMBAT.missingCaptainRallySpeedMul) * armyCapRallyMul;
      if (!reg.shattered && reg.outOfCombatS > 4) {
        reg.morale = Math.min(reg.maxMorale, reg.morale + COMBAT.moraleRecoveryOutOfCombatPerS * rallyMul * dtS);
      }
      if (!reg.shattered && reg.morale >= COMBAT.rallyThresholdMorale && aliveMen >= 2) {
        reg.routing = false;
      } else if (keep) {
        const dx = keep.x - reg.x;
        const dz = keep.z - reg.z;
        const d = Math.hypot(dx, dz);
        if (reg.shattered && d <= 48) {
          shatteredToDisband.push(reg);
          continue;
        }
        if (d > 8) {
          const spd = def.runSpeedMs * 1.05 * nav.speedMultiplierAt(reg.x, reg.z);
          const nx = reg.x + (dx / d) * spd * dtS;
          const nz = reg.z + (dz / d) * spd * dtS;
          if (nav.isWalkableAt(nx, nz, walkerOf(reg))) {
            reg.x = nx;
            reg.z = nz;
          }
          reg.yawRad = Math.atan2(dx, dz);
          reg.currentSpeedMs = spd;
        }
      } else if (reg.shattered && reg.outOfCombatS > 12) {
        shatteredToDisband.push(reg);
        continue;
      }
      updateSoldierSlotPositions(reg, dtS, state, nav, true);
      continue;
    }

    // Out-of-combat morale recovery & automatic reinforcement near Barracks/Keep
    if (reg.outOfCombatS >= COMBAT.reinforceOutOfCombatS) {
      const rallyMul = (reg.captainAlive || def.unitClass === 'siege' ? 1.0 : COMBAT.missingCaptainRallySpeedMul) * armyCapRallyMul;
      reg.morale = Math.min(reg.maxMorale, reg.morale + COMBAT.moraleRecoveryOutOfCombatPerS * rallyMul * dtS);

      if (aliveMen < reg.maxMen && def.unitClass !== 'siege') {
        const homeDepot = state.buildings.find(
          (b) =>
            b.side === reg.side &&
            b.hp > 0 &&
            b.buildProgress >= 1 &&
            (reg.unitType === 'militia' ? b.type === 'keep' : b.type === 'barracks') &&
            Math.hypot(b.x - reg.x, b.z - reg.z) <= COMBAT.reinforceRadiusM,
        );
        if (homeDepot && countSideArmyMen(state, reg.side) < getArmyCap(state)) {
          reg.reinforceTimerS += dtS;
          if (reg.reinforceTimerS >= COMBAT.reinforcePerManS) {
            const sideState = state.sides[reg.side];
            const perManGold = Math.ceil((def.cost.gold ?? 0) / def.count);
            let canPay = sideState.stock.gold >= perManGold;
            for (const g of Object.keys(def.equipPerMan) as GoodId[]) {
              if ((sideState.stock[g] ?? 0) < (def.equipPerMan[g] ?? 0)) canPay = false;
            }
            const freeCiv = state.citizens.find((c) => c.side === reg.side && c.role !== 'recruit');
            const totalFree = state.citizens.filter((c) => c.side === reg.side && c.role !== 'recruit').length;
            if (canPay && freeCiv && totalFree > ECONOMY.minFreeCarriers) {
              reg.reinforceTimerS = 0;
              sideState.stock.gold -= perManGold;
              for (const g of Object.keys(def.equipPerMan) as GoodId[]) {
                sideState.stock[g] = Math.max(0, (sideState.stock[g] ?? 0) - (def.equipPerMan[g] ?? 0));
              }
              // Pull 1 townsfolk into regiment
              const homeB = state.buildings.find((b) => b.id === freeCiv.homeBuildingId);
              if (homeB && homeB.residents > 0) homeB.residents--;
              state.citizens = state.citizens.filter((c) => c.id !== freeCiv.id);

              // Revive dead slot or expand up to campaign maxMen (20)
              const deadSlot = reg.soldiers.find((s) => !s.alive);
              if (deadSlot) {
                deadSlot.alive = true;
                deadSlot.hp = def.hp;
                deadSlot.maxHp = def.hp;
                deadSlot.x = reg.x;
                deadSlot.z = reg.z;
              } else if (reg.soldiers.length < reg.maxMen) {
                reg.soldiers.push({
                  slotIndex: reg.soldiers.length,
                  alive: true,
                  hp: def.hp,
                  maxHp: def.hp,
                  x: reg.x,
                  z: reg.z,
                  yawRad: reg.yawRad,
                  travelM: 0,
                  clip: 'idle',
                  attackAnimTimerS: 0,
                  meleeCooldownS: 0.5,
                  rangedCooldownS: 0.5,
                  tintVar: 0.92 + nextSimRand(state) * 0.16,
                });
              }
              // Reinforcement also replaces a fallen Captain (GAMEPLAY.md §6)
              if (!reg.captainAlive) reg.captainAlive = true;
            }
          }
        }
      }
    }

    // 3. Militia 115 m home-defence tether (docs/UNITS.md §1)
    if (def.homeDefenceRadiusM !== undefined && keep) {
      const distKeep = Math.hypot(reg.x - keep.x, reg.z - keep.z);
      if (distKeep > def.homeDefenceRadiusM) {
        reg.order = { kind: 'march', x: keep.x + 14, z: keep.z + 14 };
        reg.orderQueue = [];
        reg.path = [];
      }
    }

    // 4. Locate nearest visible enemy regiment
    let nearestEnemy: RegimentEntity | null = null;
    let nearestEnemyDist = Infinity;
    for (const other of state.regiments) {
      if (other.side === reg.side || other.garrisonedInBuildingId !== null || countAliveSoldiers(other) === 0) continue;
      const d = Math.hypot(other.x - reg.x, other.z - reg.z);
      if (d < nearestEnemyDist) {
        nearestEnemyDist = d;
        nearestEnemy = other;
      }
    }

    // 5. Stance reactions (Guard responds within 12 m; Skirmish kites infantry < 32 m)
    if (!reg.order && nearestEnemy) {
      if (reg.stance === 'skirmish' && def.ranged && nearestEnemyDist < COMBAT.skirmishKeepDistM && !nearestEnemy.routing) {
        const awayX = reg.x - nearestEnemy.x;
        const awayZ = reg.z - nearestEnemy.z;
        const al = Math.max(0.01, Math.hypot(awayX, awayZ));
        const destX = Math.max(-268, Math.min(268, reg.x + (awayX / al) * 16));
        const destZ = Math.max(-268, Math.min(268, reg.z + (awayZ / al) * 16));
        if (nav.isWalkableAt(destX, destZ, walkerOf(reg))) {
          reg.order = { kind: 'run', x: destX, z: destZ };
        }
      } else if (reg.stance === 'guard' && !def.ranged && nearestEnemyDist <= COMBAT.guardRadiusM && !nearestEnemy.routing) {
        if (!def.homeDefenceRadiusM || !keep || Math.hypot(nearestEnemy.x - keep.x, nearestEnemy.z - keep.z) <= def.homeDefenceRadiusM) {
          reg.order = { kind: 'attack', x: nearestEnemy.x, z: nearestEnemy.z, targetRegimentId: nearestEnemy.id };
        }
      }
    }

    // 6. Execute active movement / attack / garrison order (artillery limbers before moving & unlimbers to fire!)
    let inMeleeRange = false;
    let meleeTarget: RegimentEntity | null = null;
    let siegeTargetBuilding: BuildingEntity | null = null;
    let siegeTargetWall: WallSegmentEntity | GateEntity | null = null;

    let gunBusy = false;
    if (def.limberS && def.limberS > 0) {
      let wantsMove = false;
      if (reg.order && reg.order.kind !== 'halt') {
        const ord = reg.order;
        if (ord.kind === 'attack' || ord.kind === 'charge') {
          if (ord.targetRegimentId !== undefined) {
            const tgt = state.regiments.find((r) => r.id === ord.targetRegimentId && countAliveSoldiers(r) > 0 && r.garrisonedInBuildingId === null);
            if (tgt && def.ranged) {
              const d = Math.hypot(tgt.x - reg.x, tgt.z - reg.z);
              wantsMove = d > def.ranged.maxRangeM * 0.92 || d < def.ranged.minRangeM;
            }
          } else if (ord.targetBuildingId !== undefined) {
            const tb = state.buildings.find((b) => b.id === ord.targetBuildingId && b.hp > 0);
            if (tb && def.ranged) {
              const d = Math.hypot(tb.x - reg.x, tb.z - reg.z);
              wantsMove = d > def.ranged.maxRangeM * 0.95 || d < def.ranged.minRangeM;
            }
          } else if (ord.targetWallId !== undefined) {
            const tw =
              state.walls.find((w) => w.id === ord.targetWallId && !w.destroyed && w.hp > 0) ??
              state.gates.find((g) => g.id === ord.targetWallId && !g.destroyed && g.hp > 0) ??
              null;
            if (tw && def.ranged) {
              const d = Math.hypot(tw.x - reg.x, tw.z - reg.z);
              wantsMove = d > def.ranged.maxRangeM * 0.95 || d < def.ranged.minRangeM;
            }
          } else {
            wantsMove = Math.hypot(ord.x - reg.x, ord.z - reg.z) > 2.5;
          }
        } else {
          wantsMove = Math.hypot(ord.x - reg.x, ord.z - reg.z) > 2.5;
        }
      }
      if (reg.manualLimbered === true) {
        wantsMove = true;
      } else if (reg.manualLimbered === false && !wantsMove) {
        wantsMove = false;
      }
      gunBusy = stepGunLimber(reg, def, wantsMove, dtS);
    }

    /** At a wall that bars the way: up the ladders the regiment brought, or batter it down. */
    const stormOrBatter = (barrier: WallSegmentEntity | GateEntity): void => {
      if (isGate(barrier) || !hasReadySiegeGear(reg)) {
        siegeTargetWall = barrier;
        return;
      }
      let nearest = barrier;
      for (const w of state.walls) {
        if (w.side === reg.side || w.destroyed || w.hp <= 0) continue;
        if (Math.hypot(w.x - reg.x, w.z - reg.z) < Math.hypot(nearest.x - reg.x, nearest.z - reg.z)) nearest = w;
      }
      plantEscalade(state, reg, nearest);
    };

    if (reg.order && !gunBusy && waitsForEscalade(state, reg)) {
      // Its ladders are going up: it stands ready at the wall-foot
      reg.currentSpeedMs = 0;
    } else if (reg.order && !gunBusy) {
      const ord = reg.order;
      if (ord.kind === 'halt') {
        reg.order = null;
        reg.path = [];
        reg.currentSpeedMs = 0;
      } else if (ord.kind === 'garrison' && ord.targetBuildingId !== undefined) {
        const tb = state.buildings.find((b) => b.id === ord.targetBuildingId && b.side === reg.side && b.hp > 0);
        if (!tb) {
          reg.order = null;
        } else if (Math.hypot(tb.x - reg.x, tb.z - reg.z) <= 8.5) {
          if (tb.type === 'watchtower' && isWatchtowerGarrisonUnit(reg.unitType)) {
            const towerCap = ECONOMY.watchtowerGarrisonByLevel[Math.max(0, Math.min(4, tb.level - 1))]!;
            // Auto-swap garrison (Marchland 3ec35db): if a different shooter type holds the tower, march them out first!
            if (tb.garrisonCount > 0 && tb.garrisonType !== null && tb.garrisonType !== reg.unitType) {
              const oldType = tb.garrisonType;
              const oldCount = tb.garrisonCount;
              const oldDef = UNIT_DEFS[oldType];
              const exitX = tb.x + Math.sin(tb.yawRad) * (BUILDING_DEFS.watchtower.radiusM + 2.4);
              const exitZ = tb.z + Math.cos(tb.yawRad) * (BUILDING_DEFS.watchtower.radiusM + 2.4);
              // Return to nearest surviving regiment of oldType with dead slots, or spawn a fresh detachment outside
              let remainingOut = oldCount;
              const nearbyMate = state.regiments.find(
                (r) => r.side === reg.side && r.unitType === oldType && r.garrisonedInBuildingId === null && countAliveSoldiers(r) > 0 && Math.hypot(r.x - tb.x, r.z - tb.z) < 42,
              );
              if (nearbyMate) {
                for (const s of nearbyMate.soldiers) {
                  if (!s.alive && remainingOut > 0) {
                    s.alive = true;
                    s.hp = oldDef.hp;
                    s.maxHp = oldDef.hp;
                    s.deadS = 0;
                    s.x = exitX;
                    s.z = exitZ;
                    remainingOut--;
                  }
                }
              }
              if (remainingOut > 0) {
                const spawned = spawnRegiment(state, reg.side, oldType, exitX, exitZ, tb.yawRad);
                for (let si = remainingOut; si < spawned.soldiers.length; si++) {
                  spawned.soldiers[si]!.alive = false;
                  spawned.soldiers[si]!.deadS = 999;
                }
              }
              tb.garrisonCount = 0;
              tb.garrisonType = null;
              tb.garrisonRegimentIds = [];
              state.visualRevision++;
            }

            let room = towerCap - tb.garrisonCount;
            if (room > 0 && (tb.garrisonType === null || tb.garrisonType === reg.unitType)) {
              // FPS/marchland stepGarrisoning: transfer up to `room` soldiers into the tower; the rest stay outside!
              // Take from the rear ranks first so slot 0 (Captain) remains with the remaining soldiers outside if any stay.
              let entered = 0;
              for (let si = reg.soldiers.length - 1; si >= 0 && room > 0; si--) {
                const sol = reg.soldiers[si]!;
                if (!sol.alive) continue;
                sol.alive = false;
                sol.deadS = 999; // Gone inside the tower — no corpse left on the ground
                tb.garrisonCount += 1;
                room -= 1;
                entered += 1;
              }
              if (entered > 0) {
                tb.garrisonType = reg.unitType;
                state.visualRevision++;
              }
            }
          }
          reg.order = null;
          reg.path = [];
          reg.currentSpeedMs = 0;
          if (countAliveSoldiers(reg) === 0) {
            reg.captainAlive = false;
            continue;
          }
        } else {
          moveRegimentAlongPath(state, reg, tb.x, tb.z, false, dtS, nav);
        }
      } else if (ord.kind === 'attack' || ord.kind === 'charge') {
        const isRun = ord.kind === 'charge' || Boolean(ord.run) || Boolean(reg.runMode);
        if (ord.targetRegimentId !== undefined) {
          const tgt = state.regiments.find((r) => r.id === ord.targetRegimentId && countAliveSoldiers(r) > 0 && r.garrisonedInBuildingId === null);
          if (!tgt) {
            reg.order = reg.orderQueue.shift() ?? null;
            reg.path = [];
          } else {
            const d = Math.hypot(tgt.x - reg.x, tgt.z - reg.z);
            const engageDist = Math.max(4.5, def.weaponReachM + 2.6);
            const effMaxRange = def.ranged
              ? def.ranged.maxRangeM * (def.firearm && reg.stance === 'volleyFire' ? STANCES.volleyFire.rangeMul : 1.0)
              : 0;
            if (def.ranged && ord.kind === 'attack' && d <= effMaxRange * 0.94 && d >= def.ranged.minRangeM) {
              // Ranged/siege stops in firing range and shoots! (Guns traverse slowly via aimTurnRadS in §11 rather than snapping.)
              if (!def.limberS) reg.yawRad = Math.atan2(tgt.x - reg.x, tgt.z - reg.z);
              reg.currentSpeedMs = 0;
            } else if (d <= engageDist) {
              inMeleeRange = true;
              meleeTarget = tgt;
              if (!def.limberS) reg.yawRad = Math.atan2(tgt.x - reg.x, tgt.z - reg.z);
              if (
                reg.currentSpeedMs >= COMBAT.chargeMinSpeedMs &&
                reg.chargeTimerS <= 0 &&
                reg.fatigue < COMBAT.fatigueNoChargeThreshold
              ) {
                reg.chargeTimerS = COMBAT.chargeDurationS;
                applyChargeImpact(state, reg, tgt, terrain);
              }
              reg.currentSpeedMs = 0;
            } else {
              const blockedOrDone = moveRegimentAlongPath(state, reg, tgt.x, tgt.z, isRun, dtS, nav);
              if (blockedOrDone && d > engageDist) {
                const bw =
                  state.walls.find((w) => w.side !== reg.side && !w.destroyed && w.hp > 0 && Math.hypot(w.x - reg.x, w.z - reg.z) <= 5.5) ??
                  state.gates.find((g) => g.side !== reg.side && !g.destroyed && g.hp > 0 && Math.hypot(g.x - reg.x, g.z - reg.z) <= 5.5) ??
                  null;
                if (bw) stormOrBatter(bw);
              }
            }
          }
        } else if (ord.targetBuildingId !== undefined) {
          const tb = state.buildings.find((b) => b.id === ord.targetBuildingId && b.hp > 0);
          if (!tb || def.homeDefenceRadiusM !== undefined) {
            reg.order = reg.orderQueue.shift() ?? null;
            reg.path = [];
          } else {
            const d = Math.hypot(tb.x - reg.x, tb.z - reg.z);
            if (def.ranged && d <= def.ranged.maxRangeM * 0.95 && d >= def.ranged.minRangeM) {
              if (!def.limberS) reg.yawRad = Math.atan2(tb.x - reg.x, tb.z - reg.z);
              reg.currentSpeedMs = 0;
              siegeTargetBuilding = tb;
            } else if (d <= BUILDING_DEFS[tb.type].radiusM + 4.5) {
              if (!def.limberS) reg.yawRad = Math.atan2(tb.x - reg.x, tb.z - reg.z);
              reg.currentSpeedMs = 0;
              siegeTargetBuilding = tb;
            } else {
              const blockedOrDone = moveRegimentAlongPath(state, reg, tb.x, tb.z, isRun, dtS, nav);
              if (blockedOrDone && d > BUILDING_DEFS[tb.type].radiusM + 4.5) {
                const bw =
                  state.walls.find((w) => w.side !== reg.side && !w.destroyed && w.hp > 0 && Math.hypot(w.x - reg.x, w.z - reg.z) <= 5.5) ??
                  state.gates.find((g) => g.side !== reg.side && !g.destroyed && g.hp > 0 && Math.hypot(g.x - reg.x, g.z - reg.z) <= 5.5) ??
                  null;
                if (bw) stormOrBatter(bw);
              }
            }
          }
        } else if (ord.targetWallId !== undefined) {
          const tw =
            state.walls.find((w) => w.id === ord.targetWallId && !w.destroyed && w.hp > 0) ??
            state.gates.find((g) => g.id === ord.targetWallId && !g.destroyed && g.hp > 0) ??
            null;
          if (!tw || def.homeDefenceRadiusM !== undefined) {
            reg.order = reg.orderQueue.shift() ?? null;
            reg.path = [];
          } else {
            const d = Math.hypot(tw.x - reg.x, tw.z - reg.z);
            // Ladders of ours already at this stretch of wall: over by them
            const ladder = isFoot(reg)
              ? state.escalades?.find((e) => e.side === reg.side && Math.hypot(e.x - tw.x, e.z - tw.z) <= 7)
              : undefined;
            if (ladder && !hasReadySiegeGear(reg)) {
              const over = beyondEscalade(ladder);
              reg.order = { kind: 'attack', x: over.x, z: over.z };
              reg.path = [];
            } else if (hasReadySiegeGear(reg) && !isGate(tw)) {
              if (d > SIEGE_GEAR.plantM && !moveRegimentAlongPath(state, reg, tw.x, tw.z, isRun, dtS, nav)) {
                // Still on the way there
              } else if (Math.hypot(tw.x - reg.x, tw.z - reg.z) <= SIEGE_GEAR.plantM + 2.5) {
                const over = beyondEscalade(plantEscalade(state, reg, tw));
                reg.order = { kind: 'attack', x: over.x, z: over.z };
                reg.currentSpeedMs = 0;
                reg.yawRad = Math.atan2(tw.x - reg.x, tw.z - reg.z);
              }
            } else if (def.ranged && d <= def.ranged.maxRangeM * 0.95 && d >= def.ranged.minRangeM) {
              if (!def.limberS) reg.yawRad = Math.atan2(tw.x - reg.x, tw.z - reg.z);
              reg.currentSpeedMs = 0;
              siegeTargetWall = tw;
            } else if (d <= 5.2) {
              if (!def.limberS) reg.yawRad = Math.atan2(tw.x - reg.x, tw.z - reg.z);
              reg.currentSpeedMs = 0;
              siegeTargetWall = tw;
            } else {
              moveRegimentAlongPath(state, reg, tw.x, tw.z, isRun, dtS, nav);
            }
          }
        } else {
          // Attack-move toward coordinates: engage any enemy within 18 m
          if (nearestEnemy && nearestEnemyDist <= 18 && !nearestEnemy.routing) {
            reg.order = { kind: ord.kind, x: nearestEnemy.x, z: nearestEnemy.z, targetRegimentId: nearestEnemy.id };
          } else {
            const done = moveRegimentAlongPath(state, reg, ord.x, ord.z, isRun, dtS, nav);
            if (done) {
              const bw =
                state.walls.find((w) => w.side !== reg.side && !w.destroyed && w.hp > 0 && Math.hypot(w.x - reg.x, w.z - reg.z) <= 5.5) ??
                state.gates.find((g) => g.side !== reg.side && !g.destroyed && g.hp > 0 && Math.hypot(g.x - reg.x, g.z - reg.z) <= 5.5) ??
                null;
              if (bw && Math.hypot(ord.x - reg.x, ord.z - reg.z) > 4.5) {
                stormOrBatter(bw);
              } else {
                if (ord.facingYawRad !== undefined) reg.yawRad = ord.facingYawRad;
                reg.order = reg.orderQueue.shift() ?? null;
                reg.path = [];
              }
            }
          }
        }
      } else {
        // March / Run / RetreatFacing / FallbackKeep
        const isRun = ord.kind === 'run' || ord.kind === 'fallbackKeep';
        const done = moveRegimentAlongPath(state, reg, ord.x, ord.z, isRun, dtS, nav, ord.kind === 'retreatFacing');
        if (ord.ranks !== undefined) {
          reg.ranks = Math.max(1, Math.min(8, ord.ranks));
          reg.width = Math.max(1, Math.ceil(aliveMen / reg.ranks));
        } else if (ord.width !== undefined) {
          reg.width = Math.max(1, Math.min(20, ord.width));
          reg.ranks = Math.max(1, Math.ceil(aliveMen / reg.width));
        }
        if (done) {
          if (ord.facingYawRad !== undefined) reg.yawRad = ord.facingYawRad;
          reg.order = reg.orderQueue.shift() ?? null;
          reg.path = [];
          reg.currentSpeedMs = 0;
        }
      }
    } else {
      reg.currentSpeedMs = 0;
    }

    // 7. Automatic close melee engagement if enemy is physically touching (<= 4.6 m)
    if (!inMeleeRange && nearestEnemy && nearestEnemyDist <= Math.max(4.6, def.weaponReachM + 2.4)) {
      inMeleeRange = true;
      meleeTarget = nearestEnemy;
      if (
        reg.currentSpeedMs >= COMBAT.chargeMinSpeedMs &&
        reg.chargeTimerS <= 0 &&
        def.chargeAttackBonus > 0 &&
        reg.fatigue < COMBAT.fatigueNoChargeThreshold
      ) {
        reg.chargeTimerS = COMBAT.chargeDurationS;
        applyChargeImpact(state, reg, nearestEnemy, terrain);
      }
      reg.currentSpeedMs = 0;
    }

    // 7b. Field blackpowder logistics: resupply firearm pouches near Keep/Storehouse/Barracks (or via field courier)
    if (def.firearm) {
      const maxAmmo = reg.maxAmmoVolleys ?? COMBAT.firearmMaxAmmoVolleys;
      if (reg.ammoVolleys === undefined) reg.ammoVolleys = maxAmmo;
      if (reg.ammoVolleys < maxAmmo) {
        reg.ammoResupplyTimerS = (reg.ammoResupplyTimerS ?? 0) + dtS;
        const nearDepot = state.buildings.some(
          (b) =>
            b.side === reg.side &&
            b.hp > 0 &&
            b.buildProgress >= 1 &&
            (b.type === 'keep' || b.type === 'storehouse' || b.type === 'barracks') &&
            Math.hypot(b.x - reg.x, b.z - reg.z) <= COMBAT.firearmResupplyRadiusM,
        );
        const interval = nearDepot ? COMBAT.firearmResupplyIntervalS : COMBAT.firearmResupplyIntervalS * 2;
        if (reg.ammoResupplyTimerS >= interval && (nearDepot || reg.outOfCombatS >= 4)) {
          const sideState = state.sides[reg.side];
          const canUsePowder = reg.noUpkeep || (sideState.stock.powder ?? 0) >= 1;
          if (canUsePowder) {
            reg.ammoResupplyTimerS = 0;
            if (!reg.noUpkeep) {
              sideState.stock.powder = Math.max(0, (sideState.stock.powder ?? 0) - 1);
              recordConsumed(sideState, 'powder', 1);
            }
            reg.ammoVolleys = Math.min(maxAmmo, reg.ammoVolleys + (nearDepot ? 2 : 1));
          } else if (!reg.noUpkeep && (reg.ammoVolleys ?? 0) <= 2 && (sideState.stock.powder ?? 0) < 4) {
            pushAlert(state, reg.side, 'lowPowder', reg.x, reg.z, reg.unitType);
          }
        }
        if (!reg.noUpkeep && (reg.ammoVolleys ?? 0) <= 2 && (state.sides[reg.side].stock.powder ?? 0) < 4) {
          pushAlert(state, reg.side, 'lowPowder', reg.x, reg.z, reg.unitType);
        }
      } else {
        reg.ammoResupplyTimerS = 0;
      }
    }

    // 8. Stamina / Fatigue update (0 = fresh, 1 = exhausted; galloping cavalry tires faster; walking recovers slowly)
    const regEffClass = effectiveUnitClass(reg);
    const regWalkMs = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedWalkMs : def.walkSpeedMs;
    if (inMeleeRange) {
      reg.fatigue = Math.min(1, reg.fatigue + COMBAT.fatigueMeleePerS * dtS);
    } else if (reg.currentSpeedMs > regWalkMs * 1.25) {
      const runDrain = regEffClass === 'cavalry' ? COMBAT.fatigueCavRunPerS : COMBAT.fatigueRunPerS;
      reg.fatigue = Math.min(1, reg.fatigue + runDrain * dtS);
    } else if (reg.currentSpeedMs < 0.2) {
      reg.fatigue = Math.max(0, reg.fatigue - COMBAT.fatigueRecoverIdlePerS * dtS);
    } else {
      reg.fatigue = Math.max(0, reg.fatigue - COMBAT.fatigueRecoverWalkPerS * dtS);
    }

    // 9. Resolve Melee Combat
    if (inMeleeRange && meleeTarget && def.meleeDamage > 0) {
      reg.outOfCombatS = 0;
      const arc = classifyAttackArc(reg.x, reg.z, meleeTarget);
      const tgtDef = UNIT_DEFS[meleeTarget.unitType];
      const tgtEffClass = effectiveUnitClass(meleeTarget);
      const elevDiff = terrain.heightAt(reg.x, reg.z) - terrain.heightAt(meleeTarget.x, meleeTarget.z);
      const uphillPen = elevDiff < -COMBAT.elevationHeightThresholdM ? COMBAT.uphillMeleeAttackPenalty : 0;

      const staminaChargeMul = Math.max(COMBAT.fatigueChargeScaleMin, 1 - reg.fatigue * 0.85) * chargeInMud(state, reg);
      const chargeMul =
        (reg.formation === 'wedge' ? 1.3 : 1.0) *
        (elevDiff > COMBAT.elevationHeightThresholdM ? 1 + COMBAT.downhillChargeBonusFrac : 1.0) *
        staminaChargeMul;
      // Braced pikes/halberds (infantry, antiCavBonus >= 5), Pike Wall, and 360-degree Infantry Squares negate cavalry charges!
      // Unbraced Line Infantry in line formation does NOT negate cavalry charge follow-through — they must form Square.
      const cavBlockedByPikes =
        (regEffClass === 'cavalry' &&
          tgtDef.unitClass === 'infantry' &&
          tgtDef.antiCavBonus >= 5 &&
          arc === 'front' &&
          meleeTarget.currentSpeedMs < 2.2) ||
        (meleeTarget.stance === 'pikeWall' && arc === 'front') ||
        (regEffClass === 'cavalry' && meleeTarget.formation === 'square');

      const chargeAtk = reg.chargeTimerS > 0 && !cavBlockedByPikes ? def.chargeAttackBonus * chargeMul : 0;
      const pikeWallCavMul = reg.stance === 'pikeWall' ? STANCES.pikeWall.antiCavMul : 1.0;
      const baseAntiCav =
        reg.formation === 'square'
          ? Math.max(SQUARE_FORMATION.antiCavFlatBonus, def.antiCavBonus) * SQUARE_FORMATION.antiCavMul
          : def.antiCavBonus * (reg.formation === 'schiltron' ? 1.35 : 1.0) * pikeWallCavMul;
      const antiCavAtk = tgtEffClass === 'cavalry' ? baseAntiCav : 0;
      const arcAtk = arc === 'rear' ? COMBAT.rearAttackBonus : arc === 'flank' ? COMBAT.flankAttackBonus : 0;
      const capPen = !reg.captainAlive ? COMBAT.missingCaptainAttackPenalty : 0;
      const fatPen = reg.fatigue > 0.7 ? COMBAT.fatigueExhaustedAttackPenalty : 0;
      const tgtFatDefPen = meleeTarget.fatigue > 0.75 ? COMBAT.fatigueExhaustedDefencePenalty : 0;
      const shieldDef = arc === 'front' ? (tgtDef.shieldDefence ?? 0) : 0;
      const stanceDef =
        arc === 'front'
          ? meleeTarget.stance === 'pikeWall'
            ? STANCES.pikeWall.defenceBonus
            : meleeTarget.stance === 'shieldWall'
              ? STANCES.shieldWall.defenceBonus
              : meleeTarget.formation === 'square' && regEffClass === 'cavalry'
                ? 2
                : 0
          : 0;
      // Men on the rungs fight one-handed
      const onRungs = nav.climbingAt(reg.x, reg.z, walkerOf(reg)) === 'ladders' ? SIEGE_GEAR.climbAttackPenalty : 0;
      const tgtOnRungs = nav.climbingAt(meleeTarget.x, meleeTarget.z, walkerOf(meleeTarget)) === 'ladders' ? SIEGE_GEAR.climbDefencePenalty : 0;
      const effAtk = def.attack + reg.veteranTier * COMBAT.vetAttackBonusPerTier + chargeAtk + antiCavAtk + arcAtk - capPen - fatPen - uphillPen - onRungs;
      const effDef = tgtDef.defence + shieldDef + stanceDef + meleeTarget.veteranTier * COMBAT.vetDefenceBonusPerTier - tgtFatDefPen - tgtOnRungs - (arc === 'rear' ? 4 : arc === 'flank' ? 2 : 0);

      const hitChance = Math.max(
        COMBAT.minHitChance,
        Math.min(COMBAT.maxHitChance, COMBAT.baseHitChance + (effAtk - effDef) * COMBAT.hitChancePerPoint),
      );

      const hasAntiCav = def.antiCavBonus > 0 || reg.formation === 'square';
      const antiCavDmgBonus =
        tgtEffClass === 'cavalry' && hasAntiCav
          ? Math.max(def.antiCavBonus, reg.formation === 'square' ? SQUARE_FORMATION.antiCavFlatBonus : 0) * 0.55
          : 0;
      const meleeAp = tgtEffClass === 'cavalry' && hasAntiCav ? 0.48 : 0;
      const chargeDmgMul = reg.chargeTimerS > 0 && !cavBlockedByPikes ? 1 + 0.5 * staminaChargeMul : 1.0;
      const swingIntervalS = reg.unitType === 'swordsmen' ? 1.28 : reg.unitType === 'halberdiers' ? 1.54 : COMBAT.meleeSwingIntervalS;

      // Front-rank fighting limit (~7 men fight simultaneously; 3 m pikes bring 2nd rank in!)
      const activeFighters = Math.min(aliveMen, def.weaponReachM >= 2.8 ? 10 : 7);
      let fightersProcessed = 0;
      for (const s of reg.soldiers) {
        if (!s.alive) continue;
        fightersProcessed++;
        if (fightersProcessed > activeFighters) break;
        s.meleeCooldownS -= dtS;
        if (s.meleeCooldownS <= 0) {
          s.meleeCooldownS = swingIntervalS * (0.88 + nextSimRand(state) * 0.24);
          s.clip = 'attack';
          s.attackAnimTimerS = 0.65;
          s.sinceAttackS = 0;
          if (nextSimRand(state) < hitChance) {
            const shock = arc === 'rear' ? 2.6 : arc === 'flank' ? 1.5 : 0.25;
            applyDamageToRegiment(
              state,
              meleeTarget,
              reg,
              (def.meleeDamage + antiCavDmgBonus) * chargeDmgMul,
              meleeAp,
              false,
              arc,
              shock,
            );
            if (nextSimRand(state) < 0.22) {
              state.fxEvents.push({ kind: 'swordClash', x: meleeTarget.x, y: terrain.heightAt(meleeTarget.x, meleeTarget.z) + 1.2, z: meleeTarget.z, intensity: 0.7 });
            }
          }
        }
      }
    }

    // 10. Melee siege vs buildings & walls (when non-militia infantry batters a wall/gate/building)
    if (!def.ranged && (siegeTargetBuilding || siegeTargetWall) && def.meleeDamage > 0) {
      const targetObj = siegeTargetBuilding ?? siegeTargetWall!;
      for (const s of reg.soldiers) {
        if (!s.alive) continue;
        s.meleeCooldownS -= dtS;
        if (s.meleeCooldownS <= 0) {
          s.meleeCooldownS = COMBAT.meleeSwingIntervalS;
          s.clip = 'attack';
          s.attackAnimTimerS = 0.6;
          s.sinceAttackS = 0;
          const bDmg = Math.max(1.5, def.meleeDamage * 0.45);
          if (siegeTargetBuilding && !siegeTargetBuilding.indestructible) {
            siegeTargetBuilding.hp = Math.max(0, siegeTargetBuilding.hp - bDmg);
            igniteAt(state, siegeTargetBuilding, FIRE.torchPerBlow, s.slotIndex);
            if (siegeTargetBuilding.hp <= 0) {
              state.sides[siegeTargetBuilding.side].buildingsLost++;
              pushAlert(state, siegeTargetBuilding.side, 'buildingLost', siegeTargetBuilding.x, siegeTargetBuilding.z, siegeTargetBuilding.type);
              navDirty = true;
              state.visualRevision++;
            }
          } else if (siegeTargetWall && !siegeTargetWall.destroyed) {
            siegeTargetWall.hp = Math.max(0, siegeTargetWall.hp - bDmg);
            if (siegeTargetWall.hp <= 0) {
              siegeTargetWall.destroyed = true;
              navDirty = true;
              state.visualRevision++;
              if (state.scenario.fortressBreachedAtS === null) state.scenario.fortressBreachedAtS = state.timeS;
              pushAlert(state, siegeTargetWall.side, 'wallBreached', targetObj.x, targetObj.z, 'wall');
            }
          }
        }
      }
    }

    // 11. Ranged & Artillery Volleys (not while in melee, moving fast, limbered/limbering, or Hold Fire)
    const gunCanFire = !def.limberS || (!reg.limbered && (reg.limberTimerS ?? 0) <= 0);
    if (def.ranged && !inMeleeRange && !reg.holdFire && reg.currentSpeedMs < 0.6 && gunCanFire) {
      const rSpec = def.ranged;
      const regElev = terrain.heightAt(reg.x, reg.z);
      const isVolleyStance = Boolean(def.firearm && reg.stance === 'volleyFire');
      const rangeStanceMul = isVolleyStance ? STANCES.volleyFire.rangeMul : 1.0;

      // Select target: explicit order target or nearest enemy inside the firing arc (360° in Hollow Square, ±55° frontal in line/column/loose)
      const isSquare360 = reg.formation === 'square';
      let fireRegTarget: RegimentEntity | null = null;
      let fireBldTarget: BuildingEntity | null = siegeTargetBuilding;
      let fireWallTarget: WallSegmentEntity | GateEntity | null = siegeTargetWall;
      const hasExplicitTarget =
        reg.order?.targetRegimentId !== undefined || fireBldTarget !== null || fireWallTarget !== null;

      if (!fireBldTarget && !fireWallTarget) {
        if (reg.order?.targetRegimentId !== undefined) {
          const explicit = state.regiments.find((r) => r.id === reg.order?.targetRegimentId && countAliveSoldiers(r) > 0 && r.garrisonedInBuildingId === null);
          if (explicit) {
            const d = Math.hypot(explicit.x - reg.x, explicit.z - reg.z);
            const effMax =
              rSpec.maxRangeM *
              rangeStanceMul *
              (regElev - terrain.heightAt(explicit.x, explicit.z) > COMBAT.elevationHeightThresholdM ? 1 + COMBAT.downhillRangeBonusFrac : 1);
            if (d >= rSpec.minRangeM && d <= effMax) fireRegTarget = explicit;
          }
        }
        if (!fireRegTarget) {
          // Pick nearest enemy inside range AND inside current firing arc (360° for Hollow Square, ±15° for unlimbered artillery, ±55° for ranged lines)
          let bestDist = Infinity;
          const autoArcHalf = def.limberS ? Math.PI : isSquare360 ? Math.PI : COMBAT.rangedFrontArcRad;
          for (const other of state.regiments) {
            if (other.side === reg.side || other.garrisonedInBuildingId !== null) continue;
            if (countAliveSoldiers(other) === 0) continue;
            const d = Math.hypot(other.x - reg.x, other.z - reg.z);
            if (d < rSpec.minRangeM || d >= bestDist) continue;
            const effMax =
              rSpec.maxRangeM *
              rangeStanceMul *
              (regElev - terrain.heightAt(other.x, other.z) > COMBAT.elevationHeightThresholdM ? 1 + COMBAT.downhillRangeBonusFrac : 1);
            if (d > effMax) continue;
            if (autoArcHalf < Math.PI - 0.01) {
              const ang = Math.atan2(other.x - reg.x, other.z - reg.z);
              if (Math.abs(normalizeAngle(ang - reg.yawRad)) > autoArcHalf) continue;
            }
            bestDist = d;
            fireRegTarget = other;
          }
        }
      }

      const tgtPos = fireRegTarget
        ? { x: fireRegTarget.x, z: fireRegTarget.z }
        : fireBldTarget
          ? { x: fireBldTarget.x, z: fireBldTarget.z }
          : fireWallTarget
            ? { x: fireWallTarget.x, z: fireWallTarget.z }
            : null;

      if (tgtPos) {
        const targetYaw = Math.atan2(tgtPos.x - reg.x, tgtPos.z - reg.z);
        const dYaw = normalizeAngle(targetYaw - reg.yawRad);
        let inArc = true;
        if (def.limberS) {
          // Unlimbered artillery traverses by hand at `aimTurnRadS` and fires only within ±15° (`GUNS.arcRad`)!
          const maxTurn = (def.aimTurnRadS ?? 0.14) * dtS;
          reg.yawRad = normalizeAngle(reg.yawRad + Math.sign(dYaw) * Math.min(Math.abs(dYaw), maxTurn));
          if (Math.abs(dYaw) > GUNS.arcRad) inArc = false;
        } else if (!isSquare360) {
          // Foot & mounted ranged formations fire within their ±55° frontal sector; explicit orders wheel smoothly to bring target into arc
          if (Math.abs(dYaw) > COMBAT.rangedFrontArcRad) {
            if (hasExplicitTarget) {
              const maxTurn = COMBAT.rangedWheelTurnRadS * dtS;
              reg.yawRad = normalizeAngle(reg.yawRad + Math.sign(dYaw) * Math.min(Math.abs(dYaw), maxTurn));
            }
            inArc = false;
          }
        }

        if (inArc) {
          const dist = Math.hypot(tgtPos.x - reg.x, tgtPos.z - reg.z);
          const elevAdvantage = regElev - terrain.heightAt(tgtPos.x, tgtPos.z) > COMBAT.elevationHeightThresholdM;
          const spreadInv = 1 / Math.max(0.4, rSpec.spreadFactor ?? 1.0);
          const dragoonAccMul = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedAccMul : 1.0;
          const volleyAccMul = isVolleyStance ? STANCES.volleyFire.accuracyBonus : 1.0;
          const elevAccMul = def.firearm && elevAdvantage ? 1.08 : 1.0;
          const accMul =
            (1 + reg.veteranTier * COMBAT.vetAccuracyBonusPerTier) *
            spreadInv *
            dragoonAccMul *
            volleyAccMul *
            elevAccMul *
            wetAimMul(state, rSpec.kind);

          const squareReloadMul = reg.formation === 'square' ? SQUARE_FORMATION.reloadMul : 1.0;
          const dragoonReloadMul = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedReloadMul : 1.0;
          const lowAmmoReloadMul =
            def.firearm && (reg.ammoVolleys ?? COMBAT.firearmMaxAmmoVolleys) <= 0.01 ? COMBAT.firearmLowAmmoReloadMul : 1.0;
          const effReloadS = rSpec.reloadS * squareReloadMul * dragoonReloadMul * lowAmmoReloadMul * wetReloadMul(state, rSpec.kind);

          // Foot with firearms fire by ranks (one rank a volley, next COMBAT.volleyGapS later; each volley shakes the target)
          const firesByRanks = Boolean(def.firearm && regEffClass !== 'cavalry' && regEffClass !== 'siege');
          if ((reg.volleyWaitS ?? 0) > 0) {
            reg.volleyWaitS = Math.max(0, (reg.volleyWaitS ?? 0) - dtS);
          }
          const effWidth = Math.max(1, reg.width);
          const numRanks = Math.max(1, Math.ceil(reg.soldiers.length / effWidth));
          let rankNow = firesByRanks ? (reg.volleyRank ?? 0) % numRanks : -1;
          if (firesByRanks && (reg.volleyWaitS ?? 0) <= 0) {
            // Skip empty ranks so decimated formations never stall waiting on a dead rank
            for (let tries = 0; tries < numRanks; tries++) {
              const hasStandingInRank = reg.soldiers.some(
                (s) => s.alive && Math.floor(s.slotIndex / effWidth) === rankNow,
              );
              if (hasStandingInRank) break;
              rankNow = (rankNow + 1) % numRanks;
              reg.volleyRank = rankNow;
            }
          }
          let volleyFired = 0;
          // Always tick reload timers for every living soldier even while another rank is up
          for (const s of reg.soldiers) {
            if (s.alive) s.rangedCooldownS = Math.max(0, s.rangedCooldownS - dtS);
          }
          const rankCanFire =
            !firesByRanks ||
            ((reg.volleyWaitS ?? 0) <= 0 &&
              !reg.soldiers.some(
                (s) => s.alive && Math.floor(s.slotIndex / effWidth) === rankNow && s.rangedCooldownS > 0,
              ));

          for (const s of reg.soldiers) {
            if (!s.alive) continue;
            if (firesByRanks) {
              if (!rankCanFire) continue;
              if (Math.floor(s.slotIndex / effWidth) !== rankNow) continue;
            }
            if (s.rangedCooldownS <= 0) {
              // Rank fires & reloads together; loose shooters/bows reload with natural individual stagger
              s.rangedCooldownS = firesByRanks ? effReloadS : effReloadS * (0.92 + nextSimRand(state) * 0.16);
              if (misfires(state, rSpec.kind, reg.id * 64 + s.slotIndex)) continue;
              volleyFired++;
              if (def.firearm && reg.ammoVolleys !== undefined && reg.ammoVolleys > 0) {
                reg.ammoVolleys = Math.max(0, reg.ammoVolleys - 1 / Math.max(1, aliveMen));
              }
              s.clip = 'attack';
              s.attackAnimTimerS = 0.7;
              s.sinceAttackS = 0;
              const sy = terrain.heightAt(s.x, s.z) + (regEffClass === 'cavalry' ? 2.0 : 1.45);
              const ty = terrain.heightAt(tgtPos.x, tgtPos.z) + 1.05;
              const elevSpreadMul = def.firearm && elevAdvantage ? 0.85 : 1.0;
              const distSpreadMul = 0.75 + dist / 90;
              const spread =
                (rSpec.kind === 'mortar'
                  ? 4.2
                  : rSpec.kind === 'cannonball'
                    ? 3.2
                    : rSpec.kind === 'musketball'
                      ? 3.4 * (rSpec.spreadFactor ?? 1.0)
                      : 3.8) *
                elevSpreadMul *
                distSpreadMul;
              const distNow = Math.hypot(tgtPos.x - s.x, tgtPos.z - s.z);
              const flightS = Math.max(0.08, distNow / rSpec.projectileSpeedMs);
              // Ballistic target velocity leading (Marchland missiles.ts): lead moving enemy regiments by estimated flight time!
              let aimX = tgtPos.x;
              let aimZ = tgtPos.z;
              if (fireRegTarget && fireRegTarget.currentSpeedMs > 0.4) {
                const leadS = Math.min(1.5, flightS * 0.72);
                aimX += Math.sin(fireRegTarget.yawRad) * fireRegTarget.currentSpeedMs * leadS;
                aimZ += Math.cos(fireRegTarget.yawRad) * fireRegTarget.currentSpeedMs * leadS;
              }
              const tx = aimX + (nextSimRand(state) - 0.5) * spread;
              const tz = aimZ + (nextSimRand(state) - 0.5) * spread;
              const arcH =
                rSpec.kind === 'mortar'
                  ? Math.min(48, Math.max(18, dist * 0.36))
                  : rSpec.kind === 'cannonball'
                    ? Math.min(3.5, dist * 0.03)
                    : rSpec.kind === 'musketball'
                      ? Math.min(1.2, dist * 0.012)
                      : rSpec.kind === 'bolt'
                        ? Math.min(5, dist * 0.06)
                        : Math.min(15, dist * 0.16);

              state.projectiles.push({
                id: state.nextEntityId++,
                side: reg.side,
                kind: rSpec.kind,
                sourceRegimentId: reg.id,
                x: s.x,
                y: sy,
                z: s.z,
                startX: s.x,
                startY: sy,
                startZ: s.z,
                targetX: tx,
                targetY: ty,
                targetZ: tz,
                flightTimeS: flightS,
                elapsedS: 0,
                arcHeightM: arcH,
                damage: rSpec.damage,
                armorPierce: rSpec.armorPierce,
                splashRadiusM: rSpec.splashRadiusM,
                buildingDamage: rSpec.buildingDamage,
                targetRegimentId: fireRegTarget?.id ?? null,
                targetBuildingId: fireBldTarget?.id ?? null,
                targetWallId: fireWallTarget?.id ?? null,
                shooterAccuracyMul: accMul,
                extraMoraleShock: isVolleyStance ? STANCES.volleyFire.moraleShockBonus : undefined,
                ignoresForestCover: reg.unitType === 'riflemen' ? true : undefined,
                rollDistM: rSpec.rollDistM,
              });

              if (rSpec.kind === 'cannonball' || rSpec.kind === 'mortar') {
                state.fxEvents.push({ kind: 'cannonMuzzle', x: s.x, y: sy, z: s.z, intensity: rSpec.kind === 'mortar' ? 1.3 : 1.0 });
              } else if (rSpec.kind === 'musketball') {
                state.fxEvents.push({ kind: 'musketShot', x: s.x, y: sy, z: s.z, intensity: 1.0 });
              }
            }
          }

          if (firesByRanks && volleyFired > 0) {
            reg.volleyRank = (rankNow + 1) % numRanks;
            reg.volleyWaitS = COMBAT.volleyGapS;
            if (fireRegTarget) {
              fireRegTarget.morale = Math.max(0, fireRegTarget.morale - COMBAT.volleyShockPerBall * volleyFired);
            }
          }
        }
      }
    }

    // 12. Update individual soldier slot positions & zero-foot-slide `travelM`
    updateSoldierSlotPositions(reg, dtS, state, nav, false);
  }

  // Zero-allocation O(N) spatial-grid physical separation between overlapping soldiers across regiments
  separateActiveSoldiers(state, nav);

  // Disband shattered regiments that have fled back to their Keep / edge (returning surviving citizens to town)
  for (const r of shatteredToDisband) {
    disbandRegimentToTown(state, r);
  }

  // Prune completely wiped-out regiments
  for (let i = state.regiments.length - 1; i >= 0; i--) {
    const r = state.regiments[i]!;
    if (countAliveSoldiers(r) === 0) {
      pushAlert(state, r.side, 'regimentLost', r.x, r.z, r.unitType);
      state.regiments.splice(i, 1);
    }
  }

  return { navDirty };
}

function applyChargeImpact(
  state: SimWorldState,
  attacker: RegimentEntity,
  defender: RegimentEntity,
  terrain: TerrainField,
): void {
  const def = UNIT_DEFS[attacker.unitType];
  const tgtDef = UNIT_DEFS[defender.unitType];
  const attClass = effectiveUnitClass(attacker);
  const arc = classifyAttackArc(attacker.x, attacker.z, defender);

  // Charge into braced polearms (pikemen/halberdiers, antiCavBonus >= 5), Pike Wall, OR 360-degree Hollow Square severely punishes cavalry!
  // Unbraced Line Infantry in line formation does NOT block a cavalry charge — they MUST form Hollow Square!
  const blockedBySquare = attClass === 'cavalry' && defender.formation === 'square';
  const blockedByPikes =
    attClass === 'cavalry' &&
    tgtDef.unitClass === 'infantry' &&
    tgtDef.antiCavBonus >= 5 &&
    arc === 'front' &&
    (defender.currentSpeedMs < 2.2 || defender.stance === 'pikeWall');
  if (blockedBySquare || blockedByPikes) {
    const mult = blockedBySquare
      ? SQUARE_FORMATION.antiCavMul
      : defender.stance === 'pikeWall'
        ? STANCES.pikeWall.antiCavMul
        : 1.0;
    const antiBonus = blockedBySquare ? Math.max(SQUARE_FORMATION.antiCavFlatBonus, tgtDef.antiCavBonus) : tgtDef.antiCavBonus;
    const counterHits = Math.min(6, Math.ceil(countAliveSoldiers(defender) * 0.42));
    const counterShock = blockedBySquare ? 22 : 16;
    for (let k = 0; k < counterHits; k++) {
      applyDamageToRegiment(
        state,
        attacker,
        defender,
        (tgtDef.meleeDamage + antiBonus * 0.85) * mult,
        0.48,
        false,
        'front',
        k === 0 ? counterShock : 0,
      );
    }
    return;
  }

  const elevDiff = terrain.heightAt(attacker.x, attacker.z) - terrain.heightAt(defender.x, defender.z);
  const downhillMul = elevDiff > COMBAT.elevationHeightThresholdM ? 1 + COMBAT.downhillChargeBonusFrac : 1.0;
  const wedgeMul = attacker.formation === 'wedge' ? 1.3 : 1.0;
  const staminaChargeMul = Math.max(COMBAT.fatigueChargeScaleMin, 1 - attacker.fatigue * 0.85) * chargeInMud(state, attacker);
  const arcShock = arc === 'rear' ? COMBAT.rearMoraleShock : arc === 'flank' ? COMBAT.flankMoraleShock : 0;
  const shock =
    (def.chargeMoraleShock * (attClass === 'cavalry' ? 1.45 : 1.0) * wedgeMul * staminaChargeMul + arcShock) *
    downhillMul;

  const impactSwings = Math.min(countAliveSoldiers(attacker), attClass === 'cavalry' ? 10 : 5);
  for (let i = 0; i < impactSwings; i++) {
    applyDamageToRegiment(
      state,
      defender,
      attacker,
      (def.meleeDamage * 1.85 + def.chargeAttackBonus * 1.15) * wedgeMul * downhillMul * staminaChargeMul,
      attClass === 'cavalry' ? 0.38 : 0.0,
      false,
      arc,
      i === 0 ? shock : 0,
    );
  }
  // Executing a shock charge drains a burst of stamina so heavy cavalry / cuirassiers cannot cycle-charge endlessly!
  const chargeCost = attClass === 'cavalry' ? COMBAT.fatigueChargeCostCav : COMBAT.fatigueChargeCostInf;
  attacker.fatigue = Math.min(1, attacker.fatigue + chargeCost);
  state.fxEvents.push({
    kind: 'horn',
    x: attacker.x,
    y: terrain.heightAt(attacker.x, attacker.z) + 1.5,
    z: attacker.z,
    intensity: 1.0,
  });
}

// ---- Zero-allocation Spatial Grid for O(N) soldier separation (ported from Marchland movement.ts) ----
const SEP_CELL_M = 2.0;
const SEP_MAX_SOLDIERS = 2400;
let sepHalfM = 0;
let sepGridN = 0;
let sepHead = new Int32Array(0);
const sepNext = new Int32Array(SEP_MAX_SOLDIERS);
const sepDirtyCells = new Int32Array(SEP_MAX_SOLDIERS);
const sepSoldiers: (SoldierEntity | null)[] = new Array(SEP_MAX_SOLDIERS).fill(null);
const sepSides = new Uint8Array(SEP_MAX_SOLDIERS);
const sepRadii = new Float32Array(SEP_MAX_SOLDIERS);

function separateActiveSoldiers(state: SimWorldState, nav: NavGrid): void {
  if (state.regiments.length === 0) return;
  const halfM = nav.halfM;
  const gridN = Math.ceil((halfM * 2) / SEP_CELL_M);
  if (gridN !== sepGridN || halfM !== sepHalfM) {
    sepHalfM = halfM;
    sepGridN = gridN;
    sepHead = new Int32Array(gridN * gridN).fill(-1);
  }
  let count = 0;
  let dirtyCount = 0;

  for (const reg of state.regiments) {
    if (reg.garrisonedInBuildingId !== null) continue;
    const effClass = effectiveUnitClass(reg);
    const rad = effClass === 'cavalry' ? 0.56 : effClass === 'siege' ? 0.85 : 0.36;
    for (const s of reg.soldiers) {
      if (!s.alive || count >= SEP_MAX_SOLDIERS) continue;
      const gx = Math.max(0, Math.min(gridN - 1, Math.floor((s.x + halfM) / SEP_CELL_M)));
      const gz = Math.max(0, Math.min(gridN - 1, Math.floor((s.z + halfM) / SEP_CELL_M)));
      const cell = gz * gridN + gx;
      const prev = sepHead[cell]!;
      if (prev === -1) sepDirtyCells[dirtyCount++] = cell;
      const idx = count++;
      sepSoldiers[idx] = s;
      sepSides[idx] = reg.side;
      sepRadii[idx] = rad;
      sepNext[idx] = prev;
      sepHead[cell] = idx;
    }
  }

  for (let i = 0; i < count; i++) {
    const a = sepSoldiers[i]!;
    const sideA = sepSides[i]! as SideId;
    const rA = sepRadii[i]!;
    const cx = Math.max(0, Math.min(gridN - 1, Math.floor((a.x + halfM) / SEP_CELL_M)));
    const cz = Math.max(0, Math.min(gridN - 1, Math.floor((a.z + halfM) / SEP_CELL_M)));
    const z0 = cz > 0 ? cz - 1 : 0;
    const z1 = cz + 1 < gridN ? cz + 1 : gridN - 1;
    const x0 = cx > 0 ? cx - 1 : 0;
    const x1 = cx + 1 < gridN ? cx + 1 : gridN - 1;

    for (let gz = z0; gz <= z1; gz++) {
      const row = gz * gridN;
      for (let gx = x0; gx <= x1; gx++) {
        for (let j = sepHead[row + gx]!; j >= 0; j = sepNext[j]!) {
          if (j <= i) continue;
          const b = sepSoldiers[j]!;
          const minD = rA + sepRadii[j]!;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= minD * minD) continue;
          let ox = 0;
          let oz = 0;
          if (d2 < 1e-6) {
            ox = minD * 0.25;
          } else {
            const d = Math.sqrt(d2);
            const push = Math.min(0.16, (minD - d) * 0.35) / d;
            ox = dx * push;
            oz = dz * push;
          }
          const ax = a.x - ox;
          const az = a.z - oz;
          const bx = b.x + ox;
          const bz = b.z + oz;
          if (nav.isWalkableAt(ax, az, sideA)) {
            a.x = ax;
            a.z = az;
          }
          const sideB = sepSides[j]! as SideId;
          if (nav.isWalkableAt(bx, bz, sideB)) {
            b.x = bx;
            b.z = bz;
          }
        }
      }
    }
  }

  // O(count) cleanup: reset ONLY touched grid buckets instead of filling 78,400 cells!
  for (let k = 0; k < dirtyCount; k++) {
    sepHead[sepDirtyCells[k]!] = -1;
  }
}

// ---- True Crossing Queue for Fords & Gates (Marchland movement.ts `passages` + 30 s anti-deadlock) ----
interface CrossingPassage {
  readonly x: number;
  readonly z: number;
  readonly radiusM: number;
}
const QUEUE_APPROACH_M = 7.5;
const QUEUE_MAX_WAIT_S = 30.0;
const QUEUE_PUSH_S = 45.0;
let cachedPassageNav: NavGrid | null = null;
let cachedPassageVersion = -1;
const cachedPassages: CrossingPassage[] = [];

function getPassages(state: SimWorldState, nav: NavGrid): readonly CrossingPassage[] {
  if (cachedPassageNav === nav && cachedPassageVersion === nav.version) return cachedPassages;
  cachedPassageNav = nav;
  cachedPassageVersion = nav.version;
  cachedPassages.length = 0;

  // 1. Every intact gate is a narrow crossing passage
  for (const g of state.gates) {
    if (g.destroyed || g.hp <= 0) continue;
    cachedPassages.push({ x: g.x, z: g.z, radiusM: 4.2 });
  }

  for (const e of state.escalades ?? []) {
    if (e.raised) cachedPassages.push({ x: e.x, z: e.z, radiusM: 3.6 });
  }

  // 2. Discover narrow walkable ford bridges flanked by water on opposite sides (skip in O(1) on dry maps!)
  if (!nav.hasWater) return cachedPassages;
  const n = nav.n;
  const flags = nav.flags;
  const fordPoints: { x: number; z: number }[] = [];
  for (let gz = 2; gz < n - 2; gz += 2) {
    for (let gx = 2; gx < n - 2; gx += 2) {
      const f = flags[gz * n + gx]!;
      if ((f & 1) !== 0) continue; // CELL_BLOCKED
      const wL = (flags[gz * n + (gx - 2)]! & 2) !== 0 || (flags[gz * n + (gx - 3)]! & 2) !== 0;
      const wR = (flags[gz * n + (gx + 2)]! & 2) !== 0 || (flags[gz * n + (gx + 3)]! & 2) !== 0;
      const wU = (flags[(gz - 2) * n + gx]! & 2) !== 0 || (flags[(gz - 3) * n + gx]! & 2) !== 0;
      const wD = (flags[(gz + 2) * n + gx]! & 2) !== 0 || (flags[(gz + 3) * n + gx]! & 2) !== 0;
      if ((wL && wR) || (wU && wD)) {
        fordPoints.push({ x: nav.cellToWorld(gx), z: nav.cellToWorld(gz) });
      }
    }
  }
  // Cluster ford points within 16 m into single ford passages
  const used = new Uint8Array(fordPoints.length);
  for (let i = 0; i < fordPoints.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let sx = fordPoints[i]!.x;
    let sz = fordPoints[i]!.z;
    let cnt = 1;
    for (let j = i + 1; j < fordPoints.length; j++) {
      if (used[j]) continue;
      if (Math.hypot(fordPoints[j]!.x - sx / cnt, fordPoints[j]!.z - sz / cnt) <= 16) {
        used[j] = 1;
        sx += fordPoints[j]!.x;
        sz += fordPoints[j]!.z;
        cnt++;
      }
    }
    if (cnt >= 2) {
      cachedPassages.push({ x: sx / cnt, z: sz / cnt, radiusM: 7.5 });
    }
  }

  return cachedPassages;
}

function segmentPassesNear(x0: number, z0: number, x1: number, z1: number, cx: number, cz: number, r: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len2 = dx * dx + dz * dz;
  const t = len2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((cx - x0) * dx + (cz - z0) * dz) / len2));
  return Math.hypot(x0 + dx * t - cx, z0 + dz * t - cz) < r;
}

function mustWaitAtCrossing(state: SimWorldState, reg: RegimentEntity, wpX: number, wpZ: number, nav: NavGrid): boolean {
  const passages = getPassages(state, nav);
  if (passages.length === 0) return false;
  for (const p of passages) {
    const mine = Math.hypot(reg.x - p.x, reg.z - p.z);
    if (mine < p.radiusM || mine > p.radiusM + QUEUE_APPROACH_M) continue;
    if (!segmentPassesNear(reg.x, reg.z, wpX, wpZ, p.x, p.z, p.radiusM)) continue;
    for (const o of state.regiments) {
      if (o === reg || o.side !== reg.side || o.routing || o.garrisonedInBuildingId !== null) continue;
      if (countAliveSoldiers(o) === 0) continue;
      // Another friendly regiment is actively moving inside the passage
      if (!o.waitingAtCrossing && o.currentSpeedMs > 0.15 && Math.hypot(o.x - p.x, o.z - p.z) < p.radiusM) {
        return true;
      }
      // Or another friendly regiment is closer to the front of the queue
      const oWp = o.path[0];
      if (!oWp) continue;
      const theirs = Math.hypot(o.x - p.x, o.z - p.z);
      if (theirs >= p.radiusM && theirs <= p.radiusM + QUEUE_APPROACH_M && segmentPassesNear(o.x, o.z, oWp.x, oWp.z, p.x, p.z, p.radiusM)) {
        if (theirs < mine - 0.1 || (Math.abs(theirs - mine) <= 0.1 && o.id < reg.id)) return true;
      }
    }
  }
  return false;
}

/** Samples a world point + forward tangent `backM` meters behind the head of a regiment's breadcrumb trail. */
function sampleSnakeTrail(
  trail: readonly number[],
  headX: number,
  headZ: number,
  headYaw: number,
  backM: number,
): { x: number; z: number; fx: number; fz: number } {
  let rem = backM;
  let px = headX;
  let pz = headZ;
  let fx = Math.sin(headYaw);
  let fz = Math.cos(headYaw);
  for (let i = trail.length - 2; i >= 0; i -= 2) {
    const tx = trail[i]!;
    const tz = trail[i + 1]!;
    const dx = px - tx;
    const dz = pz - tz;
    const seg = Math.hypot(dx, dz);
    if (seg < 1e-4) continue;
    fx = dx / seg;
    fz = dz / seg;
    if (rem <= seg) {
      const t = rem / seg;
      return { x: px - dx * t, z: pz - dz * t, fx, fz };
    }
    rem -= seg;
    px = tx;
    pz = tz;
  }
  return { x: px - fx * rem, z: pz - fz * rem, fx, fz };
}

/** A regiment that found no way to a place stands this long before it looks again, if the place is still the same. */
const NO_WAY_RETRY_S = 1;
const NO_WAY_SAME_M = 6;

const pacedAs = (cls: ReturnType<typeof effectiveUnitClass>): 'foot' | 'horse' | 'guns' =>
  cls === 'cavalry' ? 'horse' : cls === 'siege' ? 'guns' : 'foot';

/** What deep mud leaves of a charge: horses lose their run-up, men on foot little. */
const chargeInMud = (state: SimWorldState, reg: RegimentEntity): number =>
  effectiveUnitClass(reg) === 'cavalry' ? 1 - WEATHER.mudChargeLoss * (state.weather?.mud ?? 0) : 1;

function moveRegimentAlongPath(
  state: SimWorldState,
  reg: RegimentEntity,
  destX: number,
  destZ: number,
  run: boolean,
  dtS: number,
  nav: NavGrid,
  keepFacing = false,
): boolean {
  const def = UNIT_DEFS[reg.unitType];
  if (reg.path.length === 0) {
    if (nav.hasSafeClearLine(reg.x, reg.z, destX, destZ, walkerOf(reg))) {
      reg.path = [{ x: destX, z: destZ }];
    } else {
      // No way there a moment ago: the whole map was searched for nothing, so do not search it again every tick
      const shut = reg.noWay;
      if (shut && state.timeS < shut.untilS && Math.hypot(destX - shut.x, destZ - shut.z) < NO_WAY_SAME_M) {
        reg.currentSpeedMs = 0;
        reg.waitingAtCrossing = false;
        return true;
      }
      const planned = nav.findPathBudgeted(reg.x, reg.z, destX, destZ, walkerOf(reg), 16_000, 600);
      if (planned === null) {
        // Global per-frame A* budget reached: defer replanning to the next tick cleanly without cancelling order!
        reg.currentSpeedMs = 0;
        return false;
      }
      reg.path = planned;
      const end = planned[planned.length - 1];
      const nowhere = !end || (Math.hypot(end.x - reg.x, end.z - reg.z) < 1.5 && Math.hypot(destX - reg.x, destZ - reg.z) > 4);
      reg.noWay = nowhere ? { x: destX, z: destZ, untilS: state.timeS + NO_WAY_RETRY_S } : undefined;
    }
  }

  const wp = reg.path[0];
  if (!wp) {
    // Destination is sealed behind an impassable wall or river and we are already at the closest reachable cell!
    reg.currentSpeedMs = 0;
    reg.waitingAtCrossing = false;
    return true;
  }

  // True Crossing Queue at fords & gates (1 friendly regiment at a time + 30 s anti-deadlock timer!)
  const pushing = (reg.crossingPushUntilS ?? -1) > state.timeS;
  const waiting = !pushing && mustWaitAtCrossing(state, reg, wp.x, wp.z, nav);
  reg.crossingWaitS = waiting ? (reg.crossingWaitS ?? 0) + dtS : 0;
  if ((reg.crossingWaitS ?? 0) > QUEUE_MAX_WAIT_S) {
    reg.crossingWaitS = 0;
    reg.crossingPushUntilS = state.timeS + QUEUE_PUSH_S;
  }
  reg.waitingAtCrossing = waiting;
  if (waiting) {
    if (!keepFacing) reg.yawRad = Math.atan2(wp.x - reg.x, wp.z - reg.z);
    reg.currentSpeedMs = 0;
    return false;
  }

  const dx = wp.x - reg.x;
  const dz = wp.z - reg.z;
  const dist = Math.hypot(dx, dz);

  let formSpeedMul = 1.0;
  if (reg.formation === 'column') formSpeedMul = 1.2;
  else if (reg.formation === 'schiltron') formSpeedMul = 0.5;
  else if (reg.formation === 'square') formSpeedMul = SQUARE_FORMATION.speedMul;
  const stanceSpeedMul =
    reg.stance === 'shieldWall'
      ? STANCES.shieldWall.speedMul
      : reg.stance === 'pikeWall'
        ? STANCES.pikeWall.speedMul
        : 1.0;
  const effClass = effectiveUnitClass(reg);
  const fatigueMul = 1 - reg.fatigue * (effClass === 'cavalry' ? 0.34 : 0.24);
  const climbing = nav.climbingAt(reg.x, reg.z, walkerOf(reg));
  const gearMul = hasReadySiegeGear(reg) ? SIEGE_GEAR[reg.siegeGear!].carrySpeedMul : 1.0;
  const terrainMul = climbing ? SIEGE_GEAR[climbing].climbSpeedMul : nav.speedMultiplierAt(reg.x, reg.z) * mudPace(mudAt(state, nav, reg.x, reg.z), pacedAs(effClass));
  // Cohesion lag throttle: slow down slightly if rear stragglers lag > 6.5 m behind slots
  const cohesionMul = (reg.lagM ?? 0) > 6.5 ? 0.78 : 1.0;
  const walkMs = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedWalkMs : def.walkSpeedMs;
  const runMs = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedRunMs : def.runSpeedMs;
  const baseSpd =
    run && !climbing && !(gearMul < 0.6) && reg.stance !== 'shieldWall' && reg.stance !== 'pikeWall' && reg.formation !== 'square' ? runMs : walkMs;
  let speed = baseSpd * formSpeedMul * stanceSpeedMul * fatigueMul * terrainMul * cohesionMul * gearMul;
  // Synchronized saved-formation march speed cap
  if ((reg.paceCapMs ?? 0) > 0) {
    speed = Math.min(speed, reg.paceCapMs! * terrainMul);
  }
  const step = speed * dtS;

  // Record breadcrumb trail every 2 m (up to 40 points = 80 numbers) for bending snake-column marching!
  const trail = (reg.trail ??= []);
  const lastTx = trail[trail.length - 2];
  const lastTz = trail[trail.length - 1];
  if (lastTx === undefined || lastTz === undefined || Math.hypot(reg.x - lastTx, reg.z - lastTz) >= 2.0) {
    trail.push(reg.x, reg.z);
    if (trail.length > 80) trail.splice(0, 2);
  }

  let movedM = 0;
  if (dist <= Math.max(0.55, step)) {
    if (nav.isWalkableAt(wp.x, wp.z, walkerOf(reg))) {
      movedM = dist;
      reg.x = wp.x;
      reg.z = wp.z;
    }
    reg.currentSpeedMs = speed;
    if ((reg.columnLeftM ?? 0) > 0) reg.columnLeftM = Math.max(0, reg.columnLeftM! - movedM);
    if (reg.path.length > 0) reg.path.shift();
    return reg.path.length === 0;
  }

  const nx = reg.x + (dx / dist) * step;
  const nz = reg.z + (dz / dist) * step;
  if (nav.isWalkableAt(nx, nz, walkerOf(reg))) {
    reg.x = nx;
    reg.z = nz;
    movedM = step;
  } else if (!nav.isWalkableAt(reg.x, reg.z, walkerOf(reg))) {
    // Escaping a newly placed building/wall footprint: step directly toward nearest walkable ground!
    const safe = nav.nearestWalkableWorld(reg.x, reg.z, walkerOf(reg), destX, destZ, 12);
    if (safe) {
      const sdx = safe.x - reg.x;
      const sdz = safe.z - reg.z;
      const sd = Math.hypot(sdx, sdz);
      if (sd <= Math.max(0.4, step)) {
        reg.x = safe.x;
        reg.z = safe.z;
        movedM = sd;
      } else {
        reg.x += (sdx / sd) * step;
        reg.z += (sdz / sd) * step;
        movedM = step;
      }
    }
    reg.path = [];
  } else {
    // Recompute safe path around newly built obstacle/wall (budget-capped to avoid frame hitches)
    const replanned = nav.findPathBudgeted(reg.x, reg.z, destX, destZ, walkerOf(reg), 16_000, 600);
    if (replanned === null) {
      reg.path = [];
      reg.currentSpeedMs = 0;
      return false;
    }
    reg.path = replanned;
    if (reg.path.length === 0) {
      reg.currentSpeedMs = 0;
      return true;
    }
  }
  if ((reg.columnLeftM ?? 0) > 0) reg.columnLeftM = Math.max(0, reg.columnLeftM! - movedM);
  if (!keepFacing) {
    reg.yawRad = Math.atan2(dx, dz);
  }
  reg.currentSpeedMs = speed;
  return false;
}

function updateSoldierSlotPositions(
  reg: RegimentEntity,
  dtS: number,
  state: SimWorldState,
  nav: NavGrid,
  isRouting: boolean,
): void {
  const def = UNIT_DEFS[reg.unitType];
  const aliveList = reg.soldiers.filter((s) => s.alive);
  const totalAlive = aliveList.length;
  if (totalAlive === 0) return;

  // Automatically narrow into bending snake-column when crossing a narrow ford or 6 m gate,
  // and hold column via `columnLeftM` until the rear rank clears the chokepoint!
  const nearNarrowEdge =
    !nav.isWalkableAt(reg.x + 3.2, reg.z, walkerOf(reg)) ||
    !nav.isWalkableAt(reg.x - 3.2, reg.z, walkerOf(reg)) ||
    !nav.isWalkableAt(reg.x, reg.z + 3.2, walkerOf(reg)) ||
    !nav.isWalkableAt(reg.x, reg.z - 3.2, walkerOf(reg));

  const effClass = effectiveUnitClass(reg);
  const rankStepM = effClass === 'cavalry' ? 2.4 : effClass === 'siege' ? 3.2 : 1.35;
  const colFiles = Math.min(2, totalAlive);
  const colLenM = Math.max(0, Math.ceil(totalAlive / Math.max(1, colFiles)) - 1) * rankStepM;
  if (nearNarrowEdge && reg.currentSpeedMs > 0.25) {
    reg.columnLeftM = Math.max(reg.columnLeftM ?? 0, colLenM + 3.0);
  } else if (reg.order === null || reg.order.kind === 'halt') {
    reg.columnLeftM = 0;
  }

  const baseWidth =
    reg.ranks && reg.ranks >= 1
      ? Math.max(1, Math.ceil(totalAlive / reg.ranks))
      : reg.width;
  reg.width = baseWidth;
  const inSnakeColumn = !isRouting && ((nearNarrowEdge && reg.currentSpeedMs > 0.25) || (reg.columnLeftM ?? 0) > 0 || reg.formation === 'column');
  const effFormation: FormationKind = inSnakeColumn ? 'column' : reg.formation;
  const effWidth = inSnakeColumn ? Math.min(2, baseWidth) : baseWidth;

  const fx = Math.sin(reg.yawRad);
  const fz = Math.cos(reg.yawRad);
  const rx = Math.cos(reg.yawRad);
  const rz = -Math.sin(reg.yawRad);
  const regMoving = reg.currentSpeedMs > 0.12;
  const walkMs = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedWalkMs : def.walkSpeedMs;
  const runMs = reg.unitType === 'dragoons' && reg.dismounted ? COMBAT.dragoonDismountedRunMs : def.runSpeedMs;
  const baseCatchUp = regMoving
    ? Math.max(reg.currentSpeedMs * 1.3, walkMs * 1.05)
    : walkMs * 1.15;
  const maxCatchUp = Math.max(runMs * 1.3, walkMs * 1.3);
  const useTrailSnake = inSnakeColumn && reg.trail && reg.trail.length >= 4 && regMoving;
  const fileStepM = effClass === 'cavalry' ? 1.85 : effClass === 'siege' ? 3.2 : 1.1;

  for (const s of reg.soldiers) {
    if (!s.alive) {
      s.deadS = (s.deadS ?? 0) + dtS;
      s.speedMs = 0;
    }
  }

  let worstLag = 0;
  for (let idx = 0; idx < totalAlive; idx++) {
    const s = aliveList[idx]!;
    s.sinceAttackS = (s.sinceAttackS ?? 99) + dtS;

    let tx: number;
    let tz: number;
    if (useTrailSnake) {
      const rank = Math.floor(idx / Math.max(1, effWidth));
      const col = idx % Math.max(1, effWidth);
      const rankCount = Math.min(effWidth, totalAlive - rank * effWidth);
      const rightOff = (col - (rankCount - 1) * 0.5) * fileStepM;
      const sample = sampleSnakeTrail(reg.trail!, reg.x, reg.z, reg.yawRad, rank * rankStepM);
      tx = sample.x + sample.fz * rightOff;
      tz = sample.z - sample.fx * rightOff;
    } else {
      const off = computeFormationSlotOffset(idx, totalAlive, effWidth, effFormation, effClass);
      tx = reg.x + rx * off.right + fx * off.forward;
      tz = reg.z + rz * off.right + fz * off.forward;
    }

    // Guarantee individual soldier slot stays strictly walkable (never steps into water or inside a wall!)
    if (!nav.isWalkableAt(tx, tz, walkerOf(reg))) {
      tx = reg.x;
      tz = reg.z;
    }

    const dx = tx - s.x;
    const dz = tz - s.z;
    const dist = Math.hypot(dx, dz);
    if (dist > worstLag) worstLag = dist;

    if (s.attackAnimTimerS > 0) {
      s.attackAnimTimerS = Math.max(0, s.attackAnimTimerS - dtS);
    }

    // Smooth FPS/marchland catch-up: match regiment gait cleanly instead of overshooting & snapping to 0 every other tick!
    const desiredSpeed = dist > 1.2 ? maxCatchUp : baseCatchUp;
    const rungs = nav.climbingAt(s.x, s.z, walkerOf(reg));
    const maxStep = (rungs ? Math.min(desiredSpeed, walkMs * SIEGE_GEAR[rungs].climbSpeedMul * 1.25) : desiredSpeed) * dtS;
    const moveThreshold = regMoving ? 0.015 : 0.06;

    if (dist > moveThreshold) {
      const move = Math.min(dist, maxStep);
      const nx = s.x + (dx / dist) * move;
      const nz = s.z + (dz / dist) * move;
      if (nav.isWalkableAt(nx, nz, walkerOf(reg))) {
        s.x = nx;
        s.z = nz;
      } else {
        s.x = reg.x;
        s.z = reg.z;
      }
      s.travelM += move;
      const instSpeed = dtS > 1e-4 ? move / dtS : reg.currentSpeedMs;
      const targetSpeed = regMoving ? Math.max(instSpeed, reg.currentSpeedMs * 0.9) : instSpeed;
      const prevSpeed = s.speedMs ?? targetSpeed;
      s.speedMs = prevSpeed + (targetSpeed - prevSpeed) * Math.min(1, dtS * 8);
      if (isRouting || dist > 0.7) {
        const targetYaw = Math.atan2(dx, dz);
        let diff = targetYaw - s.yawRad;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        s.yawRad += diff * Math.min(1, dtS * 8);
      } else {
        let diff = reg.yawRad - s.yawRad;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        s.yawRad += diff * Math.min(1, dtS * 10);
      }
      if (s.attackAnimTimerS <= 0) s.clip = 'walk';
    } else {
      let diff = reg.yawRad - s.yawRad;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      s.yawRad += diff * Math.min(1, dtS * 10);
      const prevSpeed = s.speedMs ?? 0;
      const targetSpeed = regMoving ? reg.currentSpeedMs : 0;
      s.speedMs = prevSpeed + (targetSpeed - prevSpeed) * Math.min(1, dtS * 8);
      if (regMoving) {
        s.travelM += reg.currentSpeedMs * dtS;
        if (s.attackAnimTimerS <= 0) s.clip = 'walk';
      } else {
        if (s.speedMs < 0.05) s.speedMs = 0;
        if (s.attackAnimTimerS <= 0) s.clip = 'idle';
      }
    }
  }
  reg.lagM = worstLag;

  // Stranded formation regrouping (marchland 4c615af): if living soldiers are trapped far behind
  // their anchor (or behind a wall/water) for >= 5 s out of combat, snap anchor back to the
  // soldier nearest their centroid, clear trail/path, and replan in column through the gate/ford!
  if (!reg.routing && reg.garrisonedInBuildingId === null) {
    let sumX = 0;
    let sumZ = 0;
    let aliveCnt = 0;
    for (const s of reg.soldiers) {
      if (!s.alive) continue;
      sumX += s.x;
      sumZ += s.z;
      aliveCnt++;
    }
    if (aliveCnt > 0) {
      const cx = sumX / aliveCnt;
      const cz = sumZ / aliveCnt;
      const centroidLag = Math.hypot(reg.x - cx, reg.z - cz);
      const effLag = Math.max(worstLag, centroidLag);
      const blocked =
        effLag > COMBAT.regroupWalledLagM && !nav.hasSafeClearLine(cx, cz, reg.x, reg.z, walkerOf(reg));
      // Men still queueing at the ladders are not lost
      const atLadders = state.escalades?.some((e) => e.side === reg.side && Math.hypot(e.x - cx, e.z - cz) < 14) === true;
      const strayed = !atLadders && (effLag > COMBAT.regroupLagM || blocked);
      reg.strayS = strayed && reg.outOfCombatS >= 1.5 ? (reg.strayS ?? 0) + dtS : 0;
      if (reg.strayS >= COMBAT.regroupAfterS) {
        reg.strayS = 0;
        let bestS = reg.soldiers[0]!;
        let bestD2 = Infinity;
        for (const s of reg.soldiers) {
          if (!s.alive) continue;
          const d2 = (s.x - cx) * (s.x - cx) + (s.z - cz) * (s.z - cz);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestS = s;
          }
        }
        reg.x = bestS.x;
        reg.z = bestS.z;
        reg.path = [];
        if (reg.trail) reg.trail.length = 0;
        reg.columnLeftM = Math.max(reg.columnLeftM ?? 0, 14);
      }
    }
  }
}

/** Disbands a regiment, returning alive soldiers to town citizens and equipment to Keep stock. */
export function disbandRegimentToTown(state: SimWorldState, reg: RegimentEntity): void {
  const def = UNIT_DEFS[reg.unitType];
  const alive = countAliveSoldiers(reg);
  const keep = findKeep(state, reg.side);
  const s = state.sides[reg.side];

  // Return equipment
  for (const g of Object.keys(def.equipPerMan) as GoodId[]) {
    s.stock[g] = (s.stock[g] ?? 0) + (def.equipPerMan[g] ?? 0) * alive;
  }

  // Return people to town houses / Keep
  const returnPeople = def.unitClass === 'siege' ? Math.ceil((alive / def.count) * def.crewCount) : alive;
  if (keep) {
    for (let i = 0; i < returnPeople; i++) {
      const house = state.buildings.find(
        (b) =>
          b.side === reg.side &&
          b.type === 'house' &&
          b.buildProgress >= 1 &&
          b.hp > 0 &&
          b.residents < ECONOMY.houseCapacityByLevel[b.level - 1]!,
      );
      const home = house ?? keep;
      home.residents++;
      spawnCitizen(state, reg.side, home);
    }
  }

  state.regiments = state.regiments.filter((r) => r.id !== reg.id);
}
