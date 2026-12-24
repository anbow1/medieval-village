import { describe, expect, it } from 'vitest';
import { FIRE, REPAIR } from '../src/config.ts';
import { spawnRegiment } from '../src/sim/combat.ts';
import { spawnCitizen } from '../src/sim/economy.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { igniteAt, repairCost } from '../src/sim/fire.ts';
import type { BuildingEntity } from '../src/sim/types.ts';

function town(): { sim: SimEngine; keep: BuildingEntity } {
  const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 9 });
  for (const g of Object.keys(sim.state.sides[0].stock)) sim.state.sides[0].stock[g as 'timber'] = 2000;
  return { sim, keep: sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')! };
}

function put(sim: SimEngine, type: 'house' | 'well' | 'storehouse', x: number, z: number): BuildingEntity {
  const before = new Set(sim.state.buildings.map((b) => b.id));
  for (let r = 0; r < 60; r += 2) {
    for (let k = 0; k < 12; k++) {
      const res = sim.execute({ type: 'placeBuilding', side: 0, buildingType: type, x: x + Math.cos(k) * r, z: z + Math.sin(k) * r, yawRad: 0 });
      if (!res.ok) continue;
      const b = sim.state.buildings.find((q) => !before.has(q.id))!;
      b.buildProgress = 1;
      b.hp = b.maxHp;
      b.buildCostNeeded = {};
      return b;
    }
  }
  throw new Error('no site');
}

const run = (sim: SimEngine, seconds: number, until?: () => boolean): number => {
  for (let i = 0; i < seconds * 60; i++) {
    if (until?.()) return i / 60;
    sim.step();
  }
  return seconds;
};

const chase = (sim: SimEngine): void => {
  sim.state.citizens = [];
};

describe('Fires and repairs', () => {
  it('burns a wooden house down when nobody comes, but never the Keep', () => {
    const { sim, keep } = town();
    const house = put(sim, 'house', keep.x + 30, keep.z + 20);
    igniteAt(sim.state, keep, 1e9, 1);
    igniteAt(sim.state, house, 1e9, 1);
    expect(keep.fire ?? 0).toBe(0);
    expect(house.fire).toBe(FIRE.startHeat);
    expect(sim.state.alerts.some((a) => a.kind === 'fire' && a.side === 0)).toBe(true);
    const lost = sim.state.sides[0].buildingsLost;
    const took = run(sim, 240, () => {
      chase(sim);
      return house.hp <= 0;
    });
    expect(took).toBeGreaterThan(70);
    expect(took).toBeLessThan(200);
    expect(sim.state.sides[0].buildingsLost).toBeGreaterThan(lost);
  });

  it('jumps to a close neighbour', () => {
    const { sim, keep } = town();
    const a = put(sim, 'house', keep.x + 30, keep.z + 20);
    const b = put(sim, 'house', keep.x + 30, keep.z + 20);
    Object.assign(b, { x: a.x + 9, z: a.z });
    a.fire = 1;
    a.maxHp = a.hp = 1e6;
    run(sim, 150, () => {
      chase(sim);
      return (b.fire ?? 0) > 0;
    });
    expect(b.fire).toBeGreaterThan(0);
  });

  it('is put out by townsfolk, unless an enemy stands by', () => {
    const save = (enemy: boolean): BuildingEntity => {
      const { sim, keep } = town();
      const house = put(sim, 'house', keep.x + 30, keep.z + 20);
      for (let i = 0; i < 8; i++) spawnCitizen(sim.state, 0, keep);
      if (enemy) {
        const r = spawnRegiment(sim.state, 1, 'swordsmen', house.x + 14, house.z, 0);
        r.stance = 'hold';
        r.holdFire = true;
      }
      keep.fireCooldownS = 1e9;
      house.fire = 0.3;
      run(sim, 60, () => house.hp > 0 && house.fire === 0);
      return house;
    };
    const saved = save(false);
    expect(saved.fire).toBe(0);
    expect(saved.hp).toBeGreaterThan(saved.maxHp * 0.7);
    expect(save(true).fire).toBeGreaterThan(0.3);
  });

  it('mends a building for a share of its cost, and walls for stone', () => {
    const { sim, keep } = town();
    const house = put(sim, 'house', keep.x + 30, keep.z + 20);
    for (let i = 0; i < 8; i++) spawnCitizen(sim.state, 0, keep);
    expect(sim.execute({ type: 'repair', side: 0, buildingId: house.id, on: true }).ok).toBe(false);
    house.hp = house.maxHp * 0.3;
    const cost = repairCost(house);
    expect(cost.timber).toBeGreaterThan(0);
    const timber = sim.state.sides[0].stock.timber;
    expect(sim.execute({ type: 'repair', side: 0, buildingId: house.id, on: true }).ok).toBe(true);
    run(sim, 120, () => house.repairing === false);
    expect(house.hp).toBe(house.maxHp);
    expect(timber - sim.state.sides[0].stock.timber).toBeCloseTo(cost.timber!, -1);

    sim.execute({ type: 'placeWall', side: 0, x0: keep.x - 40, z0: keep.z - 30, x1: keep.x - 40, z1: keep.z - 20 });
    const wall = sim.state.walls.at(-1)!;
    expect(wall.side).toBe(0);
    wall.hp = 100;
    const stone = sim.state.sides[0].stock.stone;
    expect(sim.execute({ type: 'repair', side: 0, buildingId: null, on: true }).ok).toBe(true);
    run(sim, (wall.maxHp - 100) / REPAIR.wallHpPerS + 3);
    expect(wall.hp).toBe(wall.maxHp);
    expect(sim.state.sides[0].stock.stone).toBeLessThan(stone);
    run(sim, 2);
    expect(sim.state.sides[0].repairWalls).toBe(false);
  });
});
