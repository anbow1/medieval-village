import { describe, expect, it } from 'vitest';
import { WEATHER } from '../src/config.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { countAliveSoldiers, spawnRegiment } from '../src/sim/combat.ts';
import { igniteAt } from '../src/sim/fire.ts';
import { createWeather, mudAt, stepWeather } from '../src/sim/weather.ts';
import type { UnitTypeId } from '../src/config.ts';

const open = (weather: boolean): SimEngine =>
  new SimEngine({ mapId: 'openField', mode: 'skirmish', difficulty: 'normal', seed: 5, showcaseMode: false, disableAi: true, weather });

/** Holds the sky as it is for the length of a test. */
function hold(sim: SimEngine, rain: number, mud: number): void {
  sim.state.weather = { raining: rain > 0, spell: 1, nextChangeS: 1e9, rain, mud };
}

function shootOut(rain: number, unit: UnitTypeId): number {
  const sim = open(true);
  hold(sim, rain, 0);
  const st = sim.state;
  const x = 0;
  const z = -60;
  const foe = spawnRegiment(st, 1, 'pikemen', x + 45, z, -Math.PI / 2, { noUpkeep: true });
  const own = spawnRegiment(st, 0, unit, x, z, Math.PI / 2, { noUpkeep: true });
  own.order = null;
  const before = countAliveSoldiers(foe);
  let hp = foe.soldiers.reduce((a, s) => a + s.hp, 0);
  for (let i = 0; i < 60 * 40; i++) {
    foe.order = null;
    foe.morale = foe.maxMorale;
    sim.step(1 / 60);
  }
  hp -= foe.soldiers.reduce((a, s) => a + (s.alive ? s.hp : 0), 0);
  expect(before).toBeGreaterThan(0);
  return hp;
}

describe('Weather', () => {
  it('showers come and go by the seed, wet the ground, and it dries again', () => {
    const sim = open(true);
    const st = sim.state;
    let wettest = 0;
    let showers = 0;
    let was = false;
    while (st.timeS < 40 * 60) {
      st.timeS += 1;
      stepWeather(st, 1);
      if (st.weather!.raining && !was) showers++;
      was = st.weather!.raining;
      wettest = Math.max(wettest, st.weather!.mud);
      if (st.timeS < WEATHER.firstRainS[0]) expect(st.weather!.rain).toBe(0);
    }
    expect(showers).toBeGreaterThanOrEqual(2);
    expect(showers).toBeLessThanOrEqual(6);
    expect(wettest).toBeGreaterThan(0.9);
    expect(createWeather(5)).toEqual(createWeather(5));
    expect(createWeather(5).nextChangeS).not.toBe(createWeather(6).nextChangeS);
    expect(open(false).state.weather).toBeUndefined();
  });

  it('rain spoils muskets much more than bows', () => {
    const muskets = shootOut(1, 'musketeers') / shootOut(0, 'musketeers');
    const bows = shootOut(1, 'archers') / shootOut(0, 'archers');
    expect(muskets).toBeLessThan(0.75);
    expect(bows).toBeGreaterThan(muskets);
    expect(bows).toBeLessThan(1);
  });

  it('mud slows horses on the turf, not on a street', () => {
    const ride = (mud: number): number => {
      const sim = open(true);
      hold(sim, 0, mud);
      const r = spawnRegiment(sim.state, 0, 'lightCav', -20, -90, Math.PI / 2, { noUpkeep: true });
      sim.execute({ type: 'issueOrder', side: 0, regimentIds: [r.id], order: { kind: 'move', x: 90, z: -90 } as never });
      const x0 = r.x;
      for (let i = 0; i < 60 * 8; i++) {
        sim.state.weather!.mud = mud;
        sim.step(1 / 60);
      }
      return r.x - x0;
    };
    const dry = ride(0);
    const wet = ride(1);
    expect(dry).toBeGreaterThan(15);
    expect(wet / dry).toBeGreaterThan(0.6);
    expect(wet / dry).toBeLessThan(0.85);
    const sim = open(true);
    hold(sim, 0, 1);
    expect(mudAt(sim.state, { isAnyRoadAt: () => true } as never, 0, 0)).toBe(0);
    expect(mudAt(sim.state, { isAnyRoadAt: () => false } as never, 0, 0)).toBe(1);
  });

  it('wet thatch seldom catches fire', () => {
    const caught = (rain: number): number => {
      const sim = open(true);
      hold(sim, rain, 0);
      const keep = sim.state.buildings.find((b) => b.side === 0)!;
      const house = { ...keep, id: 9999, type: 'house' as const, fire: 0 };
      let n = 0;
      for (let i = 0; i < 400; i++) {
        house.fire = 0;
        sim.state.tick = i;
        igniteAt(sim.state, house, 0.5, 7);
        if (house.fire > 0) n++;
      }
      return n;
    };
    expect(caught(1)).toBeLessThan(caught(0) * 0.35);
  });
});
