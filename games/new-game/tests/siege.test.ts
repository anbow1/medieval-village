import { describe, expect, it } from 'vitest';
import { SIEGE_GEAR, UNIT_DEFS } from '../src/config.ts';
import { countAliveSoldiers, spawnRegiment } from '../src/sim/combat.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { escaladeLiftM } from '../src/sim/siege.ts';
import type { RegimentEntity, SideId } from '../src/sim/types.ts';

/** An enemy town with a closed square of wall about its Keep. */
function walledTown(): { sim: SimEngine; cx: number; cz: number; half: number } {
  const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 5 });
  const keep = sim.state.buildings.find((b) => b.side === 1 && b.type === 'keep')!;
  sim.state.sides[1].stock.stone = 5000;
  const half = 26;
  const c = [
    [-half, -half],
    [half, -half],
    [half, half],
    [-half, half],
  ] as const;
  for (let i = 0; i < 4; i++) {
    const [a, b] = [c[i]!, c[(i + 1) % 4]!];
    const ext = 0.8 / (2 * half);
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const res = sim.execute({
      type: 'placeWall', side: 1,
      x0: keep.x + a[0] - dx * ext, z0: keep.z + a[1] - dz * ext, x1: keep.x + b[0] + dx * ext, z1: keep.z + b[1] + dz * ext,
    });
    expect(res.reason).toBe('ok');
  }
  sim.step();
  return { sim, cx: keep.x, cz: keep.z, half };
}

const inside = (r: RegimentEntity, cx: number, cz: number, half: number): number =>
  r.soldiers.filter((s) => s.alive && Math.abs(s.x - cx) < half - 1 && Math.abs(s.z - cz) < half - 1).length;

const run = (sim: SimEngine, seconds: number, until?: () => boolean): void => {
  for (let i = 0; i < seconds * 60; i++) {
    sim.step();
    if (until?.()) return;
  }
};

describe('Storming walls with ladders and siege towers', () => {
  it('knocks ladders together, raises them at the wall and takes every man over; nobody else gets a way in', () => {
    const { sim, cx, cz, half } = walledTown();
    const st = sim.state;
    const reg = spawnRegiment(st, 0, 'swordsmen', cx - half - 30, cz, Math.PI / 2);
    const horse = spawnRegiment(st, 0, 'heavyCav', cx - half - 34, cz + 16, Math.PI / 2);
    // The Keep's own arrows would thin the storm; this is about the way in
    st.buildings.find((b) => b.side === 1 && b.type === 'keep')!.fireCooldownS = 1e9;
    st.sides[0].stock.timber = 100;
    expect(sim.execute({ type: 'buildSiegeGear', side: 0, regimentIds: [horse.id], gear: 'ladders' }).ok).toBe(false);
    expect(sim.execute({ type: 'buildSiegeGear', side: 0, regimentIds: [reg.id], gear: 'ladders' }).ok).toBe(true);
    expect(st.sides[0].stock.timber).toBe(100 - SIEGE_GEAR.ladders.cost.timber!);
    run(sim, SIEGE_GEAR.ladders.buildS + 3);
    expect(reg.siegeGearLeftS).toBe(0);

    const wall = st.walls.reduce((a, b) => (Math.hypot(b.x - (cx - half), b.z - cz) < Math.hypot(a.x - (cx - half), a.z - cz) ? b : a));
    sim.execute({ type: 'issueOrder', side: 0, regimentIds: [reg.id], order: { kind: 'attack', x: wall.x, z: wall.z, targetWallId: wall.id } });
    run(sim, 60, () => (st.escalades?.length ?? 0) > 0);
    expect(st.escalades?.length).toBe(1);
    expect(reg.siegeGear).toBeNull();
    run(sim, SIEGE_GEAR.ladders.raiseS + 1);
    expect(st.escalades![0]!.raised).toBe(true);
    run(sim, 90, () => inside(reg, cx, cz, half) === countAliveSoldiers(reg));
    expect(inside(reg, cx, cz, half)).toBe(countAliveSoldiers(reg));
    expect(countAliveSoldiers(reg)).toBe(UNIT_DEFS.swordsmen.count);
    // The wall still stands: it was climbed, not breached
    expect(wall.destroyed).toBe(false);

    // Horse cannot climb, and neither can the other side or its townsfolk
    const e = st.escalades![0]!;
    for (const w of [0, 1, 4] as const) expect(sim.nav.isWalkableAt(e.x, e.z, w)).toBe(false);
    expect(sim.nav.isWalkableAt(e.x, e.z, 3)).toBe(true);
    sim.execute({ type: 'issueOrder', side: 0, regimentIds: [horse.id], order: { kind: 'march', x: cx - 14, z: cz } });
    run(sim, 25);
    expect(inside(horse, cx, cz, half)).toBe(0);
  });

  it('lets defenders at the wall-foot throw ladders down, but not a breach', () => {
    const { sim, cx, cz, half } = walledTown();
    const st = sim.state;
    const reg = spawnRegiment(st, 0, 'swordsmen', cx - half - 6, cz, Math.PI / 2);
    spawnRegiment(st, 1, 'pikemen', cx - half + 5, cz, -Math.PI / 2);
    st.buildings.find((b) => b.side === 1 && b.type === 'keep')!.fireCooldownS = 1e9;
    reg.siegeGear = 'ladders';
    const wall = st.walls.reduce((a, b) => (Math.hypot(b.x - reg.x, b.z - reg.z) < Math.hypot(a.x - reg.x, a.z - reg.z) ? b : a));
    sim.execute({ type: 'issueOrder', side: 0, regimentIds: [reg.id], order: { kind: 'attack', x: wall.x, z: wall.z, targetWallId: wall.id } });
    run(sim, 20, () => (st.escalades?.length ?? 0) > 0);
    expect(st.escalades?.length).toBe(1);
    run(sim, 14);
    expect(st.escalades?.length).toBe(0);
    expect(inside(reg, cx, cz, half)).toBe(0);
  });

  it('a siege tower needs a Keep of level 2, slows the march and survives where ladders fall', () => {
    const { sim, cx, cz, half } = walledTown();
    const st = sim.state;
    const mine = (type: SideId) => st.buildings.find((b) => b.side === type && b.type === 'keep')!;
    const [a, b] = [spawnRegiment(st, 0, 'pikemen', cx - half - 40, cz - 8, Math.PI / 2), spawnRegiment(st, 0, 'pikemen', cx - half - 40, cz + 8, Math.PI / 2)];
    Object.assign(st.sides[0].stock, { timber: 200, planks: 50, leatherArmour: 10 });
    expect(sim.execute({ type: 'buildSiegeGear', side: 0, regimentIds: [a.id], gear: 'tower' }).reason).toBe('needsKeepLevel');
    mine(0).level = 2;
    expect(sim.execute({ type: 'buildSiegeGear', side: 0, regimentIds: [a.id], gear: 'tower' }).ok).toBe(true);
    a.siegeGearLeftS = 0;
    const [ax, bx] = [a.x, b.x];
    for (const r of [a, b]) sim.execute({ type: 'issueOrder', side: 0, regimentIds: [r.id], order: { kind: 'march', x: r.x + 30, z: r.z } });
    run(sim, 8);
    expect(a.x - ax).toBeGreaterThan(1);
    expect(a.x - ax).toBeLessThan((b.x - bx) * 0.6);
    expect(SIEGE_GEAR.tower.hp / SIEGE_GEAR.tower.pushedOffPerS).toBeGreaterThan(5 * (SIEGE_GEAR.ladders.hp / SIEGE_GEAR.ladders.pushedOffPerS));
  });

  it('draws climbers up one side of the wall and down the other', () => {
    const e = { id: 1, side: 0 as const, kind: 'ladders' as const, wallId: 1, x: 10, z: 5, yawRad: Math.PI / 2, hp: 1, maxHp: 1, raiseS: 9, raised: true };
    const at = (x: number, z = 5): number => escaladeLiftM([e], 0, x, z, 4);
    expect(at(10)).toBe(4);
    expect(at(8.2)).toBeGreaterThan(0.5);
    expect(at(8.2)).toBeLessThan(4);
    expect(at(6)).toBe(0);
    expect(at(14)).toBe(0);
    expect(at(10, 9)).toBe(0);
    expect(escaladeLiftM([e], 1, 10, 5, 4)).toBe(0);
  });

  it('keeps ladders and towers through a save and stays deterministic', () => {
    const { sim, cx, cz, half } = walledTown();
    const reg = spawnRegiment(sim.state, 0, 'swordsmen', cx - half - 6, cz, Math.PI / 2);
    reg.siegeGear = 'ladders';
    const wall = sim.state.walls.reduce((a, b) => (Math.hypot(b.x - reg.x, b.z - reg.z) < Math.hypot(a.x - reg.x, a.z - reg.z) ? b : a));
    sim.execute({ type: 'issueOrder', side: 0, regimentIds: [reg.id], order: { kind: 'attack', x: wall.x, z: wall.z, targetWallId: wall.id } });
    run(sim, 12);
    expect(sim.state.escalades!.length).toBe(1);
    const copy = SimEngine.fromSnapshot(sim.toSnapshot());
    run(sim, 15);
    run(copy, 15);
    expect(copy.getFingerprint()).toBe(sim.getFingerprint());
  });
});
