// The wounded (pure TS, deterministic, no three.js).
//
// Not every man who falls is dead: his town carries some of them off to the chapel, or to the Keep where there is
// none. Those who heal go back to a regiment of their own kind that lacks men and rests near by; if none comes for
// them they hand in their arms and go home as townsfolk.

import { ECONOMY, UNIT_DEFS, WOUNDED, type GoodId, type UnitTypeId } from '../config.ts';
import { spawnCitizen } from './economy.ts';
import type { BuildingEntity, RegimentEntity, SideId, SimWorldState } from './types.ts';
import { hash01 } from './weather.ts';

/** Where the side's wounded lie: its best chapel, else the Keep. */
export function infirmaryOf(state: SimWorldState, side: SideId): BuildingEntity | null {
  let best: BuildingEntity | null = null;
  for (const b of state.buildings) {
    if (b.side !== side || b.hp <= 0 || b.buildProgress < 1 || (b.type !== 'chapel' && b.type !== 'keep')) continue;
    const better = !best || (b.type === 'chapel' && best.type === 'keep') || (b.type === best.type && b.level > best.level);
    if (better) best = b;
  }
  return best;
}

export function woundedBeds(infirmary: BuildingEntity): number {
  return infirmary.type === 'chapel' ? WOUNDED.chapelBeds + (infirmary.level - 1) * WOUNDED.bedsPerLevel : WOUNDED.keepBeds;
}

export const healingS = (infirmary: BuildingEntity): number => (infirmary.type === 'chapel' ? WOUNDED.chapelHealS : WOUNDED.keepHealS);

/** A man of `reg` has just fallen: perhaps he is only wounded. Called once for each, with his place in the ranks. */
export function carryOff(state: SimWorldState, reg: RegimentEntity, slotIndex: number): void {
  const sideState = state.sides[reg.side];
  // Hosts that come from beyond the map have no town to be carried to
  if (sideState.absent || UNIT_DEFS[reg.unitType].unitClass === 'siege' || (reg.noUpkeep && reg.side !== 0)) return;
  const infirmary = infirmaryOf(state, reg.side);
  if (!infirmary) return;
  const list = (sideState.wounded ??= []);
  if (list.length >= woundedBeds(infirmary)) return;
  const odds = infirmary.type === 'chapel' ? WOUNDED.chapelShare + (infirmary.level - 1) * WOUNDED.sharePerLevel : WOUNDED.keepShare;
  if (hash01(state.tick, reg.id * 64 + slotIndex) >= odds) return;
  list.push({ unitType: reg.unitType, leftS: healingS(infirmary), waitedS: 0 });
}

/** A resting regiment of this kind near its infirmary, the Keep or a barracks that lacks men. */
function regimentFor(state: SimWorldState, side: SideId, unitType: UnitTypeId): RegimentEntity | null {
  for (const r of state.regiments) {
    if (r.side !== side || r.unitType !== unitType || r.routing || r.garrisonedInBuildingId !== null) continue;
    if (r.outOfCombatS < WOUNDED.quietS || !r.soldiers.some((s) => !s.alive) || !r.soldiers.some((s) => s.alive)) continue;
    const home = state.buildings.some(
      (b) =>
        b.side === side && b.hp > 0 && (b.type === 'keep' || b.type === 'chapel' || b.type === 'barracks') &&
        Math.hypot(b.x - r.x, b.z - r.z) <= WOUNDED.rejoinM,
    );
    if (home) return r;
  }
  return null;
}

export function stepWounded(state: SimWorldState, dtS: number): void {
  for (const sideState of state.sides) {
    const list = sideState.wounded;
    if (!list || list.length === 0) continue;
    const infirmary = infirmaryOf(state, sideState.side);
    if (!infirmary) {
      list.length = 0;
      continue;
    }
    for (const w of list) w.leftS = Math.max(0, w.leftS - dtS);
    // One at a time leaves his bed, or the ranks would fill in a blink
    sideState.woundedGapS = Math.max(0, (sideState.woundedGapS ?? 0) - dtS);
    if (sideState.woundedGapS > 0) continue;
    for (const [i, w] of list.entries()) {
      if (w.leftS > 0) continue;
      const reg = regimentFor(state, sideState.side, w.unitType);
      if (reg) {
        const def = UNIT_DEFS[w.unitType];
        const slot = reg.soldiers.find((s) => !s.alive)!;
        Object.assign(slot, { alive: true, hp: def.hp, maxHp: def.hp, x: reg.x, z: reg.z, clip: 'idle' });
        if (!reg.captainAlive) reg.captainAlive = true;
      } else {
        w.waitedS += WOUNDED.gapS;
        if (w.waitedS < WOUNDED.waitS) continue;
        goHome(state, sideState.side, w.unitType);
      }
      list.splice(i, 1);
      sideState.woundedBack = (sideState.woundedBack ?? 0) + 1;
      break;
    }
    sideState.woundedGapS = WOUNDED.gapS;
  }
}

function goHome(state: SimWorldState, side: SideId, unitType: UnitTypeId): void {
  const s = state.sides[side];
  for (const [g, n] of Object.entries(UNIT_DEFS[unitType].equipPerMan) as [GoodId, number][]) s.stock[g] = (s.stock[g] ?? 0) + n;
  const roomy = state.buildings.find(
    (b) => b.side === side && b.type === 'house' && b.buildProgress >= 1 && b.hp > 0 && b.residents < ECONOMY.houseCapacityByLevel[b.level - 1]!,
  );
  const home = roomy ?? state.buildings.find((b) => b.side === side && b.type === 'keep' && b.hp > 0);
  if (!home) return;
  home.residents++;
  spawnCitizen(state, side, home);
}
