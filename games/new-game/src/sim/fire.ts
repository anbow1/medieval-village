// Fires in the town and the mending of what was damaged (pure TS, deterministic, no three.js).
//
// Bombs, arrows and torches set houses alight (`igniteAt`). A fire grows, eats the building and jumps to close
// neighbours; townsfolk run to put it out unless an enemy is near, faster by a well. What is left can be repaired for
// a share of its cost, by the same hands that build. Chance comes from the clock and the building, not from the
// battle's own dice, so a fire changes nothing else in a fight.

import { BUILDING_DEFS, ECONOMY, FIRE, REPAIR, WEATHER, type GoodId, type ResourceMap } from '../config.ts';
import { pushAlert } from './alerts.ts';
import { rainOf } from './weather.ts';
import type { BuildingEntity, GateEntity, SideId, SimWorldState, WallSegmentEntity } from './types.ts';

/** 0..1, the same for the same moment, building and purpose. */
function chance(state: SimWorldState, id: number, salt: number): number {
  let h = Math.imul(state.tick ^ Math.imul(id, 0x9e3779b1), 0x85ebca6b) ^ Math.imul(salt + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export const isBurning = (b: BuildingEntity): boolean => (b.fire ?? 0) > 0;

const canBurn = (b: BuildingEntity): boolean =>
  b.hp > 0 && !b.indestructible && b.buildProgress >= 0.3 && b.type !== 'ruin' && !FIRE.neverBurns.includes(b.type);

/** How readily it burns: stone houses poorly. */
const tinder = (b: BuildingEntity): number => (FIRE.stone.includes(b.type) ? FIRE.stoneMul : 1);

function kindle(state: SimWorldState, b: BuildingEntity): void {
  if (isBurning(b)) {
    b.fire = Math.min(1, b.fire! + FIRE.startHeat * 0.5);
    return;
  }
  b.fire = FIRE.startHeat;
  state.visualRevision++;
  pushAlert(state, b.side, 'fire', b.x, b.z, b.type);
}

/** A hit that may set the building alight: `odds` is the chance on dry wood. */
export function igniteAt(state: SimWorldState, b: BuildingEntity, odds: number, salt: number): void {
  if (canBurn(b) && chance(state, b.id, salt) < odds * tinder(b) * wetness(state)) kindle(state, b);
}

/** What the weather leaves of a fire's chances. */
const wetness = (state: SimWorldState): number => 1 - (1 - WEATHER.fireChanceLeft) * rainOf(state);

/** What it costs to make good the damage, and nothing for what is whole. */
export function repairCost(b: BuildingEntity): ResourceMap {
  const share = REPAIR.costShare * Math.max(0, 1 - b.hp / b.maxHp);
  const out: ResourceMap = {};
  for (const [g, n] of Object.entries(BUILDING_DEFS[b.type].cost) as [GoodId, number][]) {
    if (n * share > 0.05) out[g] = Math.max(1, Math.round(n * share));
  }
  return out;
}

export const canRepair = (b: BuildingEntity): boolean =>
  b.hp > 0 && b.hp < b.maxHp - 0.5 && b.buildProgress >= 1 && b.upgradingToLevel === null && b.type !== 'ruin';

/** Hands are wanted here besides building: a fire to put out, or damage to mend. */
export const wantsHands = (b: BuildingEntity): boolean => isBurning(b) || (b.repairing === true && canRepair(b));

function enemyNear(state: SimWorldState, side: SideId, x: number, z: number, withinM: number): boolean {
  for (const r of state.regiments) {
    if (r.side === side || r.routing || r.garrisonedInBuildingId !== null) continue;
    if (Math.abs(r.x - x) > withinM || Math.abs(r.z - z) > withinM) continue;
    if (r.soldiers.some((s) => s.alive)) return true;
  }
  return false;
}

/** Takes a share `part` of `cost` from the stock, or nothing if any of it is missing. */
function payShare(stock: Record<GoodId, number>, cost: ResourceMap, part: number): boolean {
  const goods = Object.entries(cost) as [GoodId, number][];
  if (goods.some(([g, n]) => (stock[g] ?? 0) < n * part)) return false;
  for (const [g, n] of goods) stock[g] -= n * part;
  return true;
}

/** One step of every fire and repair. `hands` is how many townsfolk are at work at each building. Returns true when a building burnt down. */
export function stepFiresAndRepairs(state: SimWorldState, dtS: number, hands: ReadonlyMap<number, number>): boolean {
  let burntDown = false;
  for (const b of state.buildings) {
    if (b.hp <= 0) continue;
    if (b.fire) {
      const n = Math.min(FIRE.maxHelpers, hands.get(b.id) ?? 0);
      const well = n > 0 && state.buildings.some((w) => w.type === 'well' && w.side === b.side && w.hp > 0 && w.buildProgress >= 1 && Math.hypot(w.x - b.x, w.z - b.z) < FIRE.wellM);
      b.fire = Math.min(1, b.fire + (FIRE.growPerS * tinder(b) * wetness(state) - FIRE.rainPerS * (1 - wetness(state)) - n * FIRE.dousePerS * (well ? FIRE.wellMul : 1)) * dtS);
      if (b.fire <= 0) {
        b.fire = 0;
        state.visualRevision++;
        continue;
      }
      b.hp -= b.maxHp * FIRE.burnPerS * b.fire * tinder(b) * dtS;
      if (b.hp <= 0) {
        b.hp = 0;
        b.fire = 0;
        state.sides[b.side].buildingsLost++;
        pushAlert(state, b.side, 'buildingLost', b.x, b.z, b.type);
        state.fxEvents.push({ kind: 'wallCollapse', x: b.x, y: 2, z: b.z, intensity: 1.2 });
        state.visualRevision++;
        burntDown = true;
      }
    } else if (b.repairing) {
      if (!canRepair(b)) {
        b.repairing = false;
        if (b.hp >= b.maxHp - 0.5) b.hp = b.maxHp;
        continue;
      }
      const n = Math.min(ECONOMY.maxBuildersPerSite, hands.get(b.id) ?? 0);
      const part = (n * dtS) / REPAIR.builderS;
      if (n > 0 && payShare(state.sides[b.side].stock, BUILDING_DEFS[b.type].cost, part * REPAIR.costShare)) {
        b.hp = Math.min(b.maxHp, b.hp + b.maxHp * part);
      }
    }
  }

  // Once a second: the fires jump, and masons mend the walls
  if (state.tick % 60 !== 0) return burntDown;
  for (const b of state.buildings) {
    if (b.hp <= 0 || (b.fire ?? 0) < FIRE.spreadsFrom) continue;
    for (const o of state.buildings) {
      if (o === b || isBurning(o) || !canBurn(o)) continue;
      const gap = Math.hypot(o.x - b.x, o.z - b.z) - BUILDING_DEFS[b.type].radiusM - BUILDING_DEFS[o.type].radiusM;
      if (gap <= FIRE.spreadGapM && chance(state, o.id, b.id) < FIRE.spreadPerS * b.fire! * tinder(o) * wetness(state)) kindle(state, o);
    }
  }
  for (const s of state.sides) {
    if (s.repairWalls && !s.absent) stepWallRepair(state, s.side);
  }
  return burntDown;
}

const isDamaged = (w: WallSegmentEntity | GateEntity): boolean => !w.destroyed && w.hp > 0 && w.hp < w.maxHp;

/** Damaged wall and gates that stand: what the masons have before them. */
export function damagedWalls(state: SimWorldState, side: SideId): (WallSegmentEntity | GateEntity)[] {
  return [...state.walls, ...state.gates].filter((w) => w.side === side && isDamaged(w));
}

/** Masons mend a few pieces at once, wherever no enemy is near, as long as there is stone. */
function stepWallRepair(state: SimWorldState, side: SideId): void {
  const all = damagedWalls(state, side);
  const s = state.sides[side];
  if (all.length === 0) {
    s.repairWalls = false;
    return;
  }
  let busy = 0;
  for (const w of all) {
    if (busy >= REPAIR.wallsAtOnce) break;
    if (enemyNear(state, side, w.x, w.z, REPAIR.safeM)) continue;
    const gain = Math.min(REPAIR.wallHpPerS, w.maxHp - w.hp);
    const stone = gain * REPAIR.stonePerWallHp;
    if (s.stock.stone < stone) return;
    s.stock.stone -= stone;
    w.hp += gain;
    busy++;
  }
  if (busy > 0) state.visualRevision++;
}
