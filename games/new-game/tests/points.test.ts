import { describe, expect, it } from 'vitest';
import { POINTS_VICTORY } from '../src/config.ts';
import { spawnRegiment } from '../src/sim/combat.ts';
import { SimEngine } from '../src/sim/engine.ts';

const match = (pointsVictory: boolean): SimEngine =>
  new SimEngine({ mapId: 'crossing', mode: 'skirmish', disableAi: true, seed: 21, pointsVictory });
const run = (sim: SimEngine, seconds: number): void => {
  for (let i = 0; i < seconds * 10; i++) sim.step(0.1);
};

describe('Victory by the capture points', () => {
  it('is won by holding most of them long enough, and only when switched on', () => {
    for (const on of [true, false]) {
      const sim = match(on);
      const cps = sim.state.capturePoints;
      cps[0]!.owner = 0;
      run(sim, 5);
      expect(sim.state.scenario.pointsHeldS![0]).toBe(0);
      cps[1]!.owner = 0;
      run(sim, 5);
      expect(sim.state.scenario.pointsHeldS![0]).toBeCloseTo(on ? 5 : 0, 0);
      sim.state.scenario.pointsHeldS![0] = on ? POINTS_VICTORY.holdS - 61 : 0;
      run(sim, 3);
      expect(sim.state.alerts.some((a) => a.kind === 'pointsLead' && a.detail === '0:60')).toBe(on);
      run(sim, 62);
      expect(sim.state.scenario.outcome).toBe(on ? 'victory' : 'playing');
    }
  });

  it('is lost to a rival, runs back when the points are lost and stops while one is being taken', () => {
    const sim = match(true);
    const sc = sim.state.scenario;
    const cps = sim.state.capturePoints;
    cps[0]!.owner = 1;
    cps[1]!.owner = 1;
    run(sim, 20);
    expect(sc.pointsHeldS![1]).toBeCloseTo(20, 0);
    const mine = spawnRegiment(sim.state, 0, 'swordsmen', cps[1]!.x, cps[1]!.z, 0);
    mine.stance = 'hold';
    run(sim, 1);
    const at = sc.pointsHeldS![1];
    run(sim, 10);
    expect(sc.pointsHeldS![1]).toBeCloseTo(at, 1);
    run(sim, 12);
    expect(cps[1]!.owner).toBe(0);
    expect(sc.pointsHeldS![1]).toBeLessThan(at);
    cps[1]!.owner = 1;
    sim.state.regiments = [];
    sc.pointsHeldS![1] = POINTS_VICTORY.holdS - 1;
    run(sim, 3);
    expect(sc.outcome).toBe('defeat');
    expect(sc.outcomeReason).toBe('pointsLost');
  });
});
