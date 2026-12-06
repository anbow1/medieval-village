import { describe, expect, it } from 'vitest';
import { COMBAT } from '../src/config.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { spawnRegiment, stepCombat } from '../src/sim/combat.ts';
import { GroundWorksMap } from '../src/sim/groundWorks.ts';
import { ALL_MAP_IDS } from '../src/sim/maps.ts';
import { stepAiForSide } from '../src/sim/ai.ts';
import { renderMapPreviewSvg } from '../src/ui/mapPreviewSvg.ts';
import { qualityLabel, STRINGS } from '../src/ui/strings.ts';

describe('New gameplay, graphics, UX, and AI upgrades', () => {
  it('uses unified quality labels (Ultra niska / Niska / Średnia / Wysoka in PL)', () => {
    expect(qualityLabel(STRINGS.pl, 'veryLow')).toBe('Ultra niska');
    expect(qualityLabel(STRINGS.pl, 'minimal')).toBe('Niska');
    expect(qualityLabel(STRINGS.pl, 'low')).toBe('Średnia');
    expect(qualityLabel(STRINGS.pl, 'high')).toBe('Wysoka');

    expect(qualityLabel(STRINGS.en, 'veryLow')).toBe('Ultra Low');
    expect(qualityLabel(STRINGS.en, 'minimal')).toBe('Low');
    expect(qualityLabel(STRINGS.en, 'low')).toBe('Medium');
    expect(qualityLabel(STRINGS.en, 'high')).toBe('High');
  });

  it('generates lightweight valid SVG map previews for all 6 maps in PL and EN', () => {
    for (const mapId of ALL_MAP_IDS) {
      for (const lang of ['pl', 'en'] as const) {
        const svg = renderMapPreviewSvg(mapId, lang);
        expect(svg.startsWith('<svg ')).toBe(true);
        expect(svg.endsWith('</svg>')).toBe(true);
        expect(svg).toContain('viewBox=');
        expect(svg).toContain(STRINGS[lang].mapPreviewKeep);
      }
    }
  });

  it('stamps dark artillery craters into GroundWorksMap scorchData and clears grass via dirt channel', () => {
    const gw = new GroundWorksMap(256, 200);
    expect(gw.sampleScorch(10, -15)).toBe(0);
    expect(gw.sample(10, -15).dirt).toBe(0);

    gw.stampCrater(10, -15, 3.6, 0.9);
    expect(gw.sampleScorch(10, -15)).toBeGreaterThan(0.75);
    expect(gw.sample(10, -15).dirt).toBeGreaterThan(0.75);
    // Distant meadow remains untouched
    expect(gw.sampleScorch(50, 50)).toBe(0);
  });

  it('expires stale tree reservations and releases reservations immediately when a woodcutter is conscripted', () => {
    const sim = new SimEngine({ mapId: 'forest', mode: 'skirmish', disableAi: true, seed: 301 });
    const tree = sim.state.trees.find((t) => t.state === 'mature')!;
    const citizen = sim.state.citizens.find((c) => c.side === 0)!;

    // 1. Stale reservation expires via pruneExpiredReservations when timestamp passes
    tree.reservedByCitizenId = citizen.id;
    tree.reservedUntilS = sim.state.timeS + 10;
    const activeSet = new Set<number>([citizen.id]);
    expect(sim.forest.pruneExpiredReservations(sim.state.trees, activeSet, sim.state.timeS + 5)).toBe(0);
    expect(tree.reservedByCitizenId).toBe(citizen.id);

    expect(sim.forest.pruneExpiredReservations(sim.state.trees, activeSet, sim.state.timeS + 12)).toBe(1);
    expect(tree.reservedByCitizenId).toBeNull();
    expect(tree.reservedUntilS).toBeUndefined();

    // 2. Reservation held by a woodcutter who disappears/changes role is pruned immediately
    tree.reservedByCitizenId = 999_999;
    tree.reservedUntilS = sim.state.timeS + 120;
    expect(sim.forest.pruneExpiredReservations(sim.state.trees, activeSet, sim.state.timeS + 1)).toBe(1);
    expect(tree.reservedByCitizenId).toBeNull();

    // 3. Conscripting a citizen with an active workTargetTreeId releases their tree reservation
    tree.reservedByCitizenId = citizen.id;
    tree.reservedUntilS = sim.state.timeS + 60;
    citizen.workTargetTreeId = tree.id;
    sim.forest.releaseCitizenReservation(sim.state.trees, citizen.id);
    expect(tree.reservedByCitizenId).toBeNull();
  });

  it('enforces global per-tick A* expansion budget and smoothly defers excess searches to next tick', () => {
    const sim = new SimEngine({ mapId: 'crossing', mode: 'skirmish', disableAi: true, seed: 302 });
    sim.nav.resetTickBudget(600);
    // Long path across the river ford consumes the tight 600-expansion budget
    const first = sim.nav.findPathBudgeted(-120, -80, 120, 80, 0, 16_000, 300);
    expect(first).not.toBeNull();
    expect(sim.nav.expansionsThisTick).toBeLessThanOrEqual(600);

    // Exhausted budget defers subsequent searches cleanly by returning null
    const second = sim.nav.findPathBudgeted(-120, 80, 120, -80, 0, 16_000, 300);
    expect(second).toBeNull();
    expect(sim.nav.deferredThisTick).toBe(1);

    // Resetting budget on next tick allows search to proceed normally
    sim.nav.resetTickBudget(16_000);
    const nextTick = sim.nav.findPathBudgeted(-120, 80, 120, -80, 0, 16_000, 300);
    expect(nextTick).not.toBeNull();
    expect(nextTick!.length).toBeGreaterThan(0);
  });

  it('sets Rally Point on Barracks and auto-marches newly recruited regiments to the rally point', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 303 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 2000;
    stock.timber = 300;
    stock.stone = 300;
    stock.weapons = 40;
    stock.mail = 40;

    const bRes = sim.execute({
      type: 'placeBuilding',
      side: 0,
      buildingType: 'barracks',
      x: keep.x + 24,
      z: keep.z + 12,
      yawRad: 0,
    });
    expect(bRes.ok).toBe(true);
    const barracks = sim.state.buildings.find((b) => b.id === bRes.createdId)!;
    barracks.buildProgress = 1;
    barracks.level = 2;

    const rallyX = keep.x + 70;
    const rallyZ = keep.z + 20;
    expect(
      sim.execute({ type: 'setRallyPoint', side: 0, buildingId: barracks.id, x: rallyX, z: rallyZ }).ok,
    ).toBe(true);
    expect(barracks.rallyPoint).not.toBeNull();

    // Queue a ready training order so stepRecruitmentQueues spawns it immediately
    barracks.recruitQueue.push({
      orderId: sim.state.nextOrderId++,
      unitType: 'swordsmen',
      neededCrew: 12,
      arrivedCrew: 12,
      trainTimerS: 1.9,
    });

    const beforeIds = new Set(sim.state.regiments.map((r) => r.id));
    sim.step(0.25);
    const spawned = sim.state.regiments.find((r) => r.side === 0 && !beforeIds.has(r.id));
    expect(spawned).toBeDefined();
    expect(spawned!.order?.kind).toBe('march');
    expect(Math.hypot(spawned!.order!.x - rallyX, spawned!.order!.z - rallyZ)).toBeLessThan(6);

    expect(sim.execute({ type: 'clearRallyPoint', side: 0, buildingId: barracks.id }).ok).toBe(true);
    expect(barracks.rallyPoint).toBeNull();
  });

  it('drains cavalry stamina on charge impact and prevents exhausted cavalry from triggering fresh charges', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 304 });
    sim.state.buildings.length = 0;
    sim.state.citizens.length = 0;
    sim.state.regiments.length = 0;

    const cav = spawnRegiment(sim.state, 0, 'cuirassiers', -20, 0, Math.PI * 0.5);
    const inf = spawnRegiment(sim.state, 1, 'swordsmen', 8, 0, -Math.PI * 0.5);
    cav.order = { kind: 'charge', x: inf.x, z: inf.z, targetRegimentId: inf.id };

    for (let i = 0; i < 60; i++) {
      stepCombat(sim.state, 0.1, sim.terrain, sim.nav);
      if (cav.chargeTimerS > 0) break;
    }
    expect(cav.chargeTimerS).toBeGreaterThan(0);
    // Charge impact + gallop immediately consumes a substantial chunk of stamina
    expect(cav.fatigue).toBeGreaterThanOrEqual(COMBAT.fatigueChargeCostCav);

    // Exhausted cavalry (>= fatigueNoChargeThreshold) cannot trigger a fresh shock charge
    const cavTired = spawnRegiment(sim.state, 0, 'heavyCav', -14, 40, Math.PI * 0.5);
    const target2 = spawnRegiment(sim.state, 1, 'swordsmen', 4, 40, -Math.PI * 0.5);
    cavTired.fatigue = 0.92;
    cavTired.order = { kind: 'charge', x: target2.x, z: target2.z, targetRegimentId: target2.id };
    for (let i = 0; i < 60; i++) {
      stepCombat(sim.state, 0.1, sim.terrain, sim.nav);
    }
    expect(cavTired.chargeTimerS).toBe(0);
  });

  it('upgrades Era 2-3 AI houses to L4+ and dispatches pikemen escort near field artillery against cavalry', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', startAge: 2, disableAi: true, seed: 305 });
    const aiKeep = sim.state.buildings.find((b) => b.side === 1 && b.type === 'keep')!;
    aiKeep.level = 4;
    const stock1 = sim.state.sides[1].stock;
    stock1.gold = 3000;
    stock1.timber = 400;
    stock1.planks = 400;
    stock1.stone = 400;
    stock1.iron = 200;

    // Ensure AI has an L3 house eligible for L4 upgrade
    let house = sim.state.buildings.find((b) => b.side === 1 && b.type === 'house');
    if (!house) {
      const hRes = sim.execute({
        type: 'placeBuilding',
        side: 1,
        buildingType: 'house',
        x: aiKeep.x - 18,
        z: aiKeep.z + 14,
        yawRad: 0,
      });
      expect(hRes.ok).toBe(true);
      house = sim.state.buildings.find((b) => b.id === hRes.createdId)!;
    }
    house.level = 3;
    house.buildProgress = 1;

    // Place an AI field gun threatened by player cavalry + a nearby AI pikemen regiment
    const gun = spawnRegiment(sim.state, 1, 'fieldGuns', aiKeep.x - 45, aiKeep.z, -Math.PI * 0.5);
    const pikes = spawnRegiment(sim.state, 1, 'pikemen', aiKeep.x - 62, aiKeep.z + 18, -Math.PI * 0.5);
    const playerCav = spawnRegiment(sim.state, 0, 'hussars', gun.x - 28, gun.z + 10, Math.PI * 0.5);

    stepAiForSide(sim.state, 1, 'builder', 'normal', sim.terrain, sim.nav, sim.forest, () => undefined);

    // 1. AI started upgrading its L3 house toward L4 (Era 2-3 late-game growth)
    expect(house.upgradingToLevel).toBe(4);
    // 2. AI dispatched its pikemen escort to intercept the flanking player cavalry threatening the gun!
    expect(pikes.order?.targetRegimentId).toBe(playerCav.id);
  });

  it('handles single-tap walk attack vs double-tap run/charge for melee and walk/run-to-range fire for ranged units', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 306 });
    sim.state.buildings.length = 0;
    sim.state.citizens.length = 0;
    sim.state.regiments.length = 0;
    sim.state.projectiles.length = 0;

    // 1. Melee infantry: single-tap attack (run: false) walks; double-tap charge (kind: 'charge', run: true) runs!
    const sw = spawnRegiment(sim.state, 0, 'swordsmen', -60, 0, Math.PI * 0.5);
    const enemy = spawnRegiment(sim.state, 1, 'militia', 60, 0, -Math.PI * 0.5);
    enemy.holdFire = true;

    sw.order = { kind: 'attack', x: enemy.x, z: enemy.z, targetRegimentId: enemy.id, run: false };
    stepCombat(sim.state, 0.2, sim.terrain, sim.nav);
    const walkSpd = sw.currentSpeedMs;
    expect(walkSpd).toBeGreaterThan(1.0);
    expect(walkSpd).toBeLessThan(2.0);

    sw.order = { kind: 'charge', x: enemy.x, z: enemy.z, targetRegimentId: enemy.id, run: true };
    stepCombat(sim.state, 0.2, sim.terrain, sim.nav);
    expect(sw.currentSpeedMs).toBeGreaterThan(walkSpd * 1.5);

    // 2. Ranged archers out of range: attack with run: true runs toward target, then STOPS in firing range & shoots!
    const arch = spawnRegiment(sim.state, 0, 'archers', -40, 30, Math.PI * 0.5);
    const tgt2 = spawnRegiment(sim.state, 1, 'militia', 55, 30, -Math.PI * 0.5);
    tgt2.holdFire = true;
    arch.order = { kind: 'attack', x: tgt2.x, z: tgt2.z, targetRegimentId: tgt2.id, run: true };

    // Out of range (95 m > 64 m): runs forward at run speed!
    stepCombat(sim.state, 0.2, sim.terrain, sim.nav);
    expect(arch.currentSpeedMs).toBeGreaterThan(2.2);

    // Advance until archers reach firing range -> must stop and fire arrows without charging into melee!
    let fired = false;
    for (let i = 0; i < 220; i++) {
      stepCombat(sim.state, 0.2, sim.terrain, sim.nav);
      if (sim.state.projectiles.some((p) => p.side === 0)) {
        fired = true;
        break;
      }
    }
    expect(fired).toBe(true);
    expect(Math.hypot(tgt2.x - arch.x, tgt2.z - arch.z)).toBeGreaterThan(30);
    expect(arch.currentSpeedMs).toBe(0);
  });
});
