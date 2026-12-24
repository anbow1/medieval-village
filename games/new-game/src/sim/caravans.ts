// Merchant caravans (pure TS, deterministic, no three.js).
//
// Every market sends a wagon with what the town has too much of to buyers beyond the edge of the map, and it comes
// back with gold: more than the market itself would pay. On the road it can be robbed. An enemy regiment that gets to
// it takes the load, unless a regiment of the owner stands by.

import { CARAVAN, GOOD_VALUE_GOLD, type GoodId } from '../config.ts';
import { pushAlert } from './alerts.ts';
import { moveCitizenToward, recordConsumed, recordProduced } from './economy.ts';
import type { NavGrid } from './pathing.ts';
import type { BuildingEntity, CaravanEntity, RegimentEntity, SideId, SimWorldState } from './types.ts';
import { hash01, mudAt, mudPace } from './weather.ts';

/** What the load is worth to whoever has it now. */
export const caravanWorth = (c: CaravanEntity): number =>
  c.phase === 'back' ? c.gold : Math.round(c.amount * GOOD_VALUE_GOLD[c.good] * CARAVAN.lootShare);

/** The good the town has most of above what it keeps for itself, by what it would fetch. */
function surplus(stock: Record<GoodId, number>, lot: number): GoodId | null {
  let best: GoodId | null = null;
  let bestWorth = 0;
  for (const [g, n] of Object.entries(stock) as [GoodId, number][]) {
    if (g === 'gold' || n < (CARAVAN.keeps[g] ?? CARAVAN.keepsEach) + lot) continue;
    const worth = lot * GOOD_VALUE_GOLD[g];
    if (worth > bestWorth) [best, bestWorth] = [g, worth];
  }
  return best;
}

/** Ways out of the map the wagon can reach, the nearest first; none that leads past an enemy Keep. */
function wayOut(state: SimWorldState, nav: NavGrid, from: BuildingEntity, halfM: number, trip: number): { x: number; z: number } | null {
  const rim = halfM - CARAVAN.rimM;
  const foes = state.buildings.filter((b) => b.type === 'keep' && b.side !== from.side && b.hp > 0);
  const spots: { x: number; z: number; d: number }[] = [];
  for (let t = -rim; t <= rim; t += 24) {
    for (const [x, z] of [[t, -rim], [t, rim], [-rim, t], [rim, t]] as const) {
      if (!nav.isWalkableAt(x, z, from.side) || foes.some((k) => Math.hypot(k.x - x, k.z - z) < CARAVAN.clearOfKeepM)) continue;
      spots.push({ x, z, d: Math.hypot(x - from.x, z - from.z) });
    }
  }
  // The road runs through the land between the towns, not out by the back door
  spots.sort((a, b) => Math.abs(a.d - CARAVAN.roadM) - Math.abs(b.d - CARAVAN.roadM));
  for (let i = 0; i < 3; i++) {
    const spot = spots[Math.floor(hash01(state.seed + from.id, trip * 3 + i) * Math.min(6, spots.length))];
    if (!spot) return null;
    const path = nav.findPathBudgeted(from.x, from.z, spot.x, spot.z, from.side, 14_000, 2000);
    const end = path?.[path.length - 1];
    if (end && Math.hypot(end.x - spot.x, end.z - spot.z) < 6) return { x: spot.x, z: spot.z };
  }
  return null;
}

const standing = (r: RegimentEntity): boolean => !r.routing && r.garrisonedInBuildingId === null && r.soldiers.some((s) => s.alive);

/** The regiment that robs the wagon now, if one is there and no one guards it. */
function robber(state: SimWorldState, c: CaravanEntity): RegimentEntity | null {
  let thief: RegimentEntity | null = null;
  for (const r of state.regiments) {
    const d = Math.hypot(r.x - c.driver.x, r.z - c.driver.z);
    if (d > CARAVAN.guardM || !standing(r)) continue;
    if (r.side === c.side) return null;
    if (d <= CARAVAN.robM) thief = r;
  }
  return thief;
}

export function stepCaravans(state: SimWorldState, dtS: number, nav: NavGrid, halfM: number): void {
  const caravans = (state.caravans ??= []);

  for (const b of state.buildings) {
    if (b.type !== 'market' || b.hp <= 0 || b.buildProgress < 1 || b.paused || b.noCaravans) continue;
    b.caravanInS = (b.caravanInS ?? CARAVAN.firstS) - dtS;
    if (b.caravanInS > 0 || caravans.some((c) => c.marketId === b.id)) continue;
    b.caravanInS = CARAVAN.retryS;
    const stock = state.sides[b.side].stock;
    const lot = CARAVAN.lot + (b.level - 1) * CARAVAN.lotPerLevel;
    const good = surplus(stock, lot);
    if (!good) continue;
    const trip = (b.caravanTrips = (b.caravanTrips ?? 0) + 1);
    const out = wayOut(state, nav, b, halfM, trip);
    if (!out) continue;
    stock[good] -= lot;
    recordConsumed(state.sides[b.side], good, lot);
    const id = state.nextEntityId++;
    const x = b.x + Math.sin(b.yawRad) * 7;
    const z = b.z + Math.cos(b.yawRad) * 7;
    caravans.push({
      id, side: b.side, marketId: b.id, phase: 'out', good, amount: lot,
      gold: Math.round(lot * GOOD_VALUE_GOLD[good] * (CARAVAN.payMul + (b.level - 1) * CARAVAN.payPerLevel)),
      outX: out.x, outZ: out.z, awayS: 0,
      driver: {
        id, side: b.side, role: 'carrier', homeBuildingId: b.id, assignedBuildingId: null, x, z, yawRad: b.yawRad, travelM: 0,
        fleeing: false, fleeClearTimerS: 0, path: [], carryJob: null, recruitTargetBuildingId: null, recruitOrderId: null,
        workPhase: 'atShop', workTargetX: x, workTargetZ: z, workTargetTreeId: null, workTimerS: 0, carryingGood: good, carryingAmount: lot,
      },
    });
  }

  for (let i = caravans.length - 1; i >= 0; i--) {
    const c = caravans[i]!;
    const market = state.buildings.find((b) => b.id === c.marketId && b.hp > 0);
    if (c.phase === 'away') {
      c.awayS -= dtS;
      if (c.awayS > 0) continue;
      c.phase = 'back';
      c.driver.carryingGood = 'gold';
      c.driver.path = [];
    }
    if (!market) {
      caravans.splice(i, 1);
      continue;
    }
    const thief = (state.tick + c.id) % 10 === 0 ? robber(state, c) : null;
    if (thief) {
      const worth = caravanWorth(c);
      if (!state.sides[thief.side].absent) state.sides[thief.side].stock.gold += worth;
      pushAlert(state, c.side, 'caravanLost', c.driver.x, c.driver.z, `${worth}`);
      pushAlert(state, thief.side, 'caravanRobbed', c.driver.x, c.driver.z, `${worth}`);
      caravans.splice(i, 1);
      market.caravanInS = CARAVAN.afterRobberyS;
      continue;
    }
    const pace = CARAVAN.pace * mudPace(mudAt(state, nav, c.driver.x, c.driver.z), 'carts');
    if (c.phase === 'out') {
      if (!moveCitizenToward(c.driver, c.outX, c.outZ, dtS, nav, true, 4, pace)) continue;
      c.phase = 'away';
      c.awayS = CARAVAN.awayS;
    } else if (moveCitizenToward(c.driver, market.x, market.z, dtS, nav, true, 8, pace)) {
      state.sides[c.side].stock.gold += c.gold;
      recordProduced(state.sides[c.side], 'gold', c.gold);
      pushAlert(state, c.side, 'caravanHome', market.x, market.z, `${c.gold}`);
      caravans.splice(i, 1);
      market.caravanInS = CARAVAN.everyS;
    }
  }
}

/** A wagon of another side within reach of `side`'s men at `x, z`, for the computer to go after. */
export function preyNear(state: SimWorldState, side: SideId, x: number, z: number, withinM: number): CaravanEntity | null {
  let best: CaravanEntity | null = null;
  let bestD = withinM;
  for (const c of state.caravans ?? []) {
    if (c.side === side || c.phase === 'away') continue;
    const d = Math.hypot(c.driver.x - x, c.driver.z - z);
    if (d < bestD) [best, bestD] = [c, d];
  }
  return best;
}
