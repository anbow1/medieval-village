import { describe, expect, it } from 'vitest';
import { COMBAT } from '../src/config.ts';
import { countSideArmyMen, getArmyCap, keepPerMan, spawnRegiment } from '../src/sim/combat.ts';
import { SimEngine } from '../src/sim/engine.ts';
import type { GameMode } from '../src/sim/types.ts';

const match = (armyCap?: number, mode: GameMode = 'skirmish'): SimEngine =>
  new SimEngine({ mapId: 'crossing', mode, disableAi: true, seed: 21, armyCap });

describe('The army limit chosen for a skirmish', () => {
  it('holds in Skirmish only, and only for the sizes on offer', () => {
    expect(getArmyCap(match().state)).toBe(COMBAT.skirmishArmyCap);
    expect(getArmyCap(match(300).state)).toBe(300);
    expect(getArmyCap(match(250).state)).toBe(COMBAT.skirmishArmyCap);
    expect(getArmyCap(match(300, 'defence').state)).toBe(COMBAT.skirmishArmyCap);
    expect(getArmyCap(match(300, 'campaign').state)).toBe(COMBAT.campaignArmyCap);
  });

  it('lets a side recruit past the usual hundred', () => {
    for (const [cap, reason] of [[undefined, 'armyCapReached'], [200, 'ok']] as const) {
      const sim = match(cap);
      while (countSideArmyMen(sim.state, 0) + 12 <= COMBAT.skirmishArmyCap) {
        const reg = spawnRegiment(sim.state, 0, 'swordsmen', 0, 0, 0);
        if (!sim.state.regiments.includes(reg)) sim.state.regiments.push(reg);
      }
      Object.assign(sim.state.sides[0]!.stock, { gold: 999, timber: 999, bows: 99, leatherArmour: 99 });
      const res = sim.execute({ type: 'recruit', side: 0, unitType: 'militia' });
      expect(res.reason === 'armyCapReached').toBe(reason === 'armyCapReached');
    }
  });

  it('costs the town as much to keep as the usual army, man for man less', () => {
    const goldSpent = (cap: number | undefined, regiments: number): number => {
      const sim = match(cap);
      sim.state.regiments.length = 0;
      for (let i = 0; i < regiments; i++) {
        const reg = spawnRegiment(sim.state, 0, 'swordsmen', i * 8, 0, 0);
        if (!sim.state.regiments.includes(reg)) sim.state.regiments.push(reg);
      }
      sim.state.sides[0]!.stock.gold = 500;
      for (let i = 0; i < 100; i++) sim.step(0.1);
      return 500 - sim.state.sides[0]!.stock.gold;
    };
    expect(keepPerMan(match(300).state)).toBeCloseTo(1 / 3, 9);
    expect(keepPerMan(match().state)).toBe(1);
    const idle = goldSpent(undefined, 0);
    expect(goldSpent(300, 6) - idle).toBeCloseTo(goldSpent(undefined, 2) - idle, 3);
  });

  it('survives saving and loading', () => {
    const sim = match(200);
    expect(getArmyCap(SimEngine.fromSnapshot(sim.toSnapshot()).state)).toBe(200);
  });
});
