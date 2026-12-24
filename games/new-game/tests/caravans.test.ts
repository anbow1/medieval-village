import { describe, expect, it } from 'vitest';
import { CARAVAN, GOOD_VALUE_GOLD, UNIT_DEFS, WOUNDED } from '../src/config.ts';
import { caravanWorth } from '../src/sim/caravans.ts';
import { countAliveSoldiers, spawnRegiment } from '../src/sim/combat.ts';
import { SimEngine } from '../src/sim/engine.ts';
import type { BuildingEntity, SideId } from '../src/sim/types.ts';
import { carryOff, infirmaryOf, woundedBeds } from '../src/sim/wounded.ts';

/** A match with a finished building of `type` for the player, near his Keep. */
function withBuilding(type: 'market' | 'chapel', mapId: 'openField' | 'crossing' = 'openField'): { sim: SimEngine; b: BuildingEntity } {
  const sim = new SimEngine({ mapId, mode: 'skirmish', disableAi: true, seed: 5, showcaseMode: false });
  const st = sim.state;
  const keep = st.buildings.find((x) => x.side === 0 && x.type === 'keep')!;
  Object.assign(st.sides[0].stock, { gold: 500, timber: 300, stone: 300, bread: 400 });
  for (let r = 20; r < 60; r += 4) {
    for (let a = 0; a < 12; a++) {
      const [x, z] = [keep.x + Math.cos(a / 2) * r, keep.z + Math.sin(a / 2) * r];
      const res = sim.execute({ type: 'placeBuilding', side: 0, buildingType: type, x, z, yawRad: 0 });
      if (!res.ok) continue;
      const b = st.buildings.find((q) => q.id === res.createdId)!;
      b.buildProgress = 1;
      b.hp = b.maxHp;
      sim.step();
      return { sim, b };
    }
  }
  throw new Error('no room');
}

const run = (sim: SimEngine, seconds: number, until?: () => boolean): void => {
  for (let i = 0; i < seconds * 30; i++) {
    sim.step(1 / 30);
    if (until?.()) return;
  }
};

describe('Caravans', () => {
  for (const mapId of ['openField', 'crossing'] as const) {
    it(`take surplus goods out of the map and bring back gold (${mapId})`, () => {
      const { sim, b } = withBuilding('market', mapId);
      const st = sim.state;
      const s = st.sides[0].stock;
      s.timber = 150;
      s.stone = 0;
      s.bread = CARAVAN.keepsEach;
      run(sim, CARAVAN.firstS + 40, () => st.caravans!.length > 0);
      const c = st.caravans![0]!;
      expect(c.good).toBe('timber');
      expect(c.gold).toBe(Math.round(CARAVAN.lot * GOOD_VALUE_GOLD.timber * CARAVAN.payMul));
      const [x0, z0] = [c.driver.x, c.driver.z];
      run(sim, 260, () => c.phase !== 'out');
      expect(c.phase).toBe('away');
      expect(Math.hypot(c.driver.x - x0, c.driver.z - z0)).toBeGreaterThan(60);
      run(sim, 280, () => st.caravans!.length === 0);
      expect(st.alerts.some((a) => a.kind === 'caravanHome')).toBe(true);
      expect(b.caravanInS).toBeGreaterThan(CARAVAN.everyS - 5);
    });
  }

  it('are robbed by an enemy regiment, but not under the eyes of a guard', () => {
    for (const guarded of [false, true]) {
      const { sim } = withBuilding('market');
      const st = sim.state;
      st.sides[0].stock.timber = 200;
      run(sim, CARAVAN.firstS + 40, () => st.caravans!.length > 0);
      run(sim, 10);
      const c = st.caravans![0]!;
      const worth = caravanWorth(c);
      const place = (side: SideId, d: number) => {
        const r = spawnRegiment(st, side, 'swordsmen', c.driver.x + d, c.driver.z, 0, { noUpkeep: true });
        r.holdFire = true;
        return r;
      };
      place(1, 5);
      if (guarded) place(0, -8);
      const gold = st.sides[1].stock.gold;
      for (let i = 0; i < 12; i++) sim.step(1 / 60);
      expect(st.caravans!.length).toBe(guarded ? 1 : 0);
      if (!guarded) expect(st.sides[1].stock.gold).toBeGreaterThanOrEqual(gold + worth);
      expect(st.alerts.some((a) => a.kind === 'caravanLost')).toBe(!guarded);
    }
  });

  it('stay at home when the player says so', () => {
    const { sim, b } = withBuilding('market');
    sim.state.sides[0].stock.timber = 300;
    expect(sim.execute({ type: 'setCaravans', side: 0, buildingId: b.id, on: false }).ok).toBe(true);
    run(sim, CARAVAN.firstS + 30);
    expect(sim.state.caravans).toEqual([]);
  });
});

describe('The wounded', () => {
  const fell = (sim: SimEngine, n: number) => {
    const st = sim.state;
    const keep = st.buildings.find((x) => x.side === 0 && x.type === 'keep')!;
    const reg = spawnRegiment(st, 0, 'swordsmen', keep.x + 16, keep.z, 0);
    for (const s of reg.soldiers.slice(-n)) {
      s.alive = false;
      s.hp = 0;
      carryOff(st, reg, s.slotIndex);
    }
    return reg;
  };

  it('are more often saved by a chapel, up to its beds, and never from guns', () => {
    const { sim, b } = withBuilding('chapel');
    const st = sim.state;
    expect(infirmaryOf(st, 0)).toBe(b);
    const count = (): number => {
      let n = 0;
      const reg = spawnRegiment(st, 0, 'swordsmen', 0, 0, 0, { noUpkeep: true });
      for (let i = 0; i < 1000; i++) {
        st.sides[0].wounded = [];
        st.tick = i;
        carryOff(st, reg, i % 12);
        n += st.sides[0].wounded.length;
      }
      return n / 1000;
    };
    expect(count()).toBeCloseTo(WOUNDED.chapelShare, 1);
    b.hp = 0;
    expect(count()).toBeCloseTo(WOUNDED.keepShare, 1);
    b.hp = b.maxHp;
    const reg = spawnRegiment(st, 0, 'swordsmen', 0, 0, 0);
    for (let i = 0; i < 400; i++) {
      st.tick = i;
      carryOff(st, reg, 0);
    }
    expect(st.sides[0].wounded!.length).toBe(woundedBeds(b));
    st.sides[0].wounded = [];
    const guns = spawnRegiment(st, 0, 'cannon', 0, 0, 0);
    for (let i = 0; i < 50; i++) carryOff(st, guns, i);
    expect(st.sides[0].wounded!.length).toBe(0);
  });

  it('heal and go back to their regiment, or home if it is gone', () => {
    const { sim } = withBuilding('chapel');
    const st = sim.state;
    const reg = fell(sim, 8);
    const hurt = st.sides[0].wounded!.length;
    expect(hurt).toBeGreaterThan(0);
    const left = countAliveSoldiers(reg);
    run(sim, WOUNDED.chapelHealS - 5);
    expect(countAliveSoldiers(reg)).toBe(left);
    run(sim, 10 + hurt * WOUNDED.gapS);
    expect(st.sides[0].wounded!.length).toBe(0);
    expect(countAliveSoldiers(reg)).toBe(left + hurt);

    st.sides[0].wounded = [{ unitType: 'swordsmen', leftS: 0, waitedS: 0 }];
    st.regiments = [];
    const people = st.citizens.filter((c) => c.side === 0).length;
    const arms = st.sides[0].stock.weapons;
    run(sim, WOUNDED.waitS + 6);
    expect(st.sides[0].wounded.length).toBe(0);
    expect(st.citizens.filter((c) => c.side === 0).length).toBeGreaterThan(people);
    expect(st.sides[0].stock.weapons).toBeCloseTo(arms + (UNIT_DEFS.swordsmen.equipPerMan.weapons ?? 0), 3);
  });
});
