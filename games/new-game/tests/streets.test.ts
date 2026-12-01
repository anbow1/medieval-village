import { describe, expect, it } from 'vitest';
import { ECONOMY } from '../src/config.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { buildDirtTrackForBuilding, planIntersectionStreet, pruneDisconnectedTracks } from '../src/sim/streetNet.ts';

describe('Marchland Street Network, Free Dirt Tracks & Head-On Cart Spacing', () => {
  it('plans intersection-to-intersection chessboard streets to the Keep and reuses already-paved avenues', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 404 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].stock.gold = 2000;
    sim.state.sides[0].stock.timber = 500;
    sim.state.sides[0].stock.stone = 500;

    // Place a house on chessboard square (+2, +2) from the Keep
    const res = sim.execute({
      type: 'placeBuilding',
      side: 0,
      buildingType: 'house',
      x: keep.x + 32,
      z: keep.z + 32,
      yawRad: Math.PI,
    });
    expect(res.ok).toBe(true);
    const house = sim.state.buildings.find((b) => b.id === res.createdId)!;

    const legs = planIntersectionStreet(sim.state, 0, house, sim.terrain, sim.nav);
    expect(legs).not.toBeNull();
    expect(legs!.length).toBeGreaterThanOrEqual(2);
    // Every planned street leg must be strictly axis-aligned (no diagonal L-shortcuts)
    for (const leg of legs!) {
      const dx = Math.abs(leg.x1 - leg.x0);
      const dz = Math.abs(leg.z1 - leg.z0);
      expect(Math.min(dx, dz)).toBeLessThan(0.05);
    }

    // Pave all planned legs and verify re-planning finds 0 remaining unpaved legs
    for (const leg of legs!) {
      expect(sim.execute({ type: 'placeRoad', side: 0, x0: leg.x0, z0: leg.z0, x1: leg.x1, z1: leg.z1 }).ok).toBe(true);
    }
    const after = planIntersectionStreet(sim.state, 0, house, sim.terrain, sim.nav);
    expect(after).not.toBeNull();
    expect(after!.length).toBe(0);
  });

  it('treads free 1.2x dirt tracks for outlying buildings and prunes tracks severed by a new building', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 405 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].stock.gold = 2000;
    sim.state.sides[0].stock.timber = 500;
    sim.state.sides[0].stock.stone = 500;

    // Lay a paved road running east from Keep
    expect(sim.execute({ type: 'placeRoad', side: 0, x0: keep.x + 12, z0: keep.z, x1: keep.x + 76, z1: keep.z }).ok).toBe(true);
    expect(sim.nav.speedMultiplierAt(keep.x + 56, keep.z)).toBeCloseTo(ECONOMY.roadSpeedMultiplier, 5);

    // Place an outlying Watchtower 34 m south of the paved road (facing north toward the road)
    const stoneBefore = sim.state.sides[0].stock.stone;
    const towerRes = sim.execute({
      type: 'placeBuilding',
      side: 0,
      buildingType: 'watchtower',
      x: keep.x + 64,
      z: keep.z + 34,
      yawRad: Math.PI, // facing -Z toward road
    });
    expect(towerRes.ok).toBe(true);
    // Watchtower stone is hauled by carriers later, and the auto-trodden dirt track costs 0 stone
    expect(sim.state.sides[0].stock.stone).toBe(stoneBefore);

    const tracks = sim.state.roads.filter((r) => r.track);
    expect(tracks.length).toBeGreaterThanOrEqual(1);
    const track = tracks[tracks.length - 1]!;
    const midX = (track.x0 + track.x1) * 0.5;
    const midZ = (track.z0 + track.z1) * 0.5;
    expect(sim.nav.speedMultiplierAt(midX, midZ)).toBeCloseTo(ECONOMY.trackSpeedMultiplier, 5);
    // Paved road keeps 1.4x speed even where the dirt track meets it
    expect(sim.nav.speedMultiplierAt(keep.x + 64, keep.z)).toBeCloseTo(ECONOMY.roadSpeedMultiplier, 5);

    // Place a Well right across the middle of the dirt track -> track is pruned cleanly!
    const cutRes = sim.execute({
      type: 'placeBuilding',
      side: 0,
      buildingType: 'well',
      x: midX,
      z: midZ,
      yawRad: 0,
    });
    expect(cutRes.ok, `cutRes rejected: ${cutRes.reason}`).toBe(true);
    expect(sim.state.roads.filter((r) => r.track)).toHaveLength(0);

    // Manual prune check returns 0 when no severed tracks remain
    expect(pruneDisconnectedTracks(sim.state, sim.nav, () => {})).toBe(0);
    // Manual track creation check still works cleanly if an outlying building is free to connect
    const tower2Res = sim.execute({
      type: 'placeBuilding',
      side: 0,
      buildingType: 'watchtower',
      x: keep.x + 72,
      z: keep.z + 24,
      yawRad: Math.PI,
    });
    expect(tower2Res.ok).toBe(true);
    expect(sim.state.roads.filter((r) => r.track).length).toBeGreaterThanOrEqual(1);
    // Calling buildDirtTrackForBuilding again on an already-connected tower returns null (no duplicate tracks)
    const tower2 = sim.state.buildings.find((b) => b.id === tower2Res.createdId)!;
    expect(buildDirtTrackForBuilding(sim.state, 0, tower2, sim.terrain, sim.nav, () => {})).toBeNull();
  });

  it('does not brake oncoming head-on L2 handcarts while still spacing same-direction trailing carts', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 406 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].transportLevel = 2;
    sim.state.sides[0].stock.gold = 2000;
    sim.state.sides[0].stock.timber = 500;
    sim.state.sides[0].stock.stone = 500;

    // Place two finished buildings far west and east so carriers walk cleanly along +X and -X
    const wRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'storehouse', x: keep.x - 40, z: keep.z, yawRad: 0 });
    const eRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'storehouse', x: keep.x + 40, z: keep.z, yawRad: 0 });
    expect(wRes.ok && eRes.ok).toBe(true);
    const westB = sim.state.buildings.find((b) => b.id === wRes.createdId)!;
    const eastB = sim.state.buildings.find((b) => b.id === eRes.createdId)!;
    westB.buildProgress = 1;
    eastB.buildProgress = 1;

    const carriers = sim.state.citizens.filter((c) => c.side === 0 && c.role === 'carrier');
    expect(carriers.length).toBeGreaterThanOrEqual(2);
    const c1 = carriers[0]!;
    const c2 = carriers[1]!;

    // Scenario 1: Head-on oncoming carts (c1 heading +X toward eastB, c2 heading -X toward westB, 1.5 m apart)
    c1.x = keep.x;
    c1.z = keep.z + 18;
    c1.yawRad = Math.PI * 0.5; // +X
    c1.path = [{ x: eastB.x, z: keep.z + 18 }];
    c1.carryJob = { fromBuildingId: westB.id, toBuildingId: eastB.id, good: 'timber', amount: 4, pickedUp: true, transferTimerS: 0, forConstruction: false };

    c2.x = keep.x + 1.5;
    c2.z = keep.z + 18;
    c2.yawRad = -Math.PI * 0.5; // -X (opposite direction!)
    c2.path = [{ x: westB.x, z: keep.z + 18 }];
    c2.carryJob = { fromBuildingId: eastB.id, toBuildingId: westB.id, good: 'timber', amount: 4, pickedUp: true, transferTimerS: 0, forConstruction: false };

    const startXHeadOn = c1.x;
    sim.step(0.5);
    const headOnDist = c1.x - startXHeadOn;

    // Scenario 2: Same-direction trailing carts (both heading +X, c2 1.5 m directly ahead of c1)
    c1.x = keep.x;
    c1.z = keep.z + 18;
    c1.yawRad = Math.PI * 0.5;
    c1.path = [{ x: eastB.x, z: keep.z + 18 }];
    c1.carryJob = { fromBuildingId: westB.id, toBuildingId: eastB.id, good: 'timber', amount: 4, pickedUp: true, transferTimerS: 0, forConstruction: false };

    c2.x = keep.x + 1.5;
    c2.z = keep.z + 18;
    c2.yawRad = Math.PI * 0.5; // SAME direction (+X)!
    c2.path = [{ x: eastB.x, z: keep.z + 18 }];
    c2.carryJob = { fromBuildingId: westB.id, toBuildingId: eastB.id, good: 'timber', amount: 4, pickedUp: true, transferTimerS: 0, forConstruction: false };

    const startXTrail = c1.x;
    sim.step(0.5);
    const trailDist = c1.x - startXTrail;

    // Head-on cart runs at full speed (~1.0 m in 0.5 s), noticeably faster than the trailing cart (~0.45 m in 0.5 s)
    expect(headOnDist).toBeGreaterThan(trailDist * 1.45);
  });
});
