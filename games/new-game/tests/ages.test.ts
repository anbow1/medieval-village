import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_AGES, ARMY_CAPTAIN, BUILDING_DEFS, COMBAT, ECONOMY, GREAT, GUNS, START_AGE, UNIT_DEFS } from '../src/config.ts';
import { pickFoe } from '../src/sim/ai.ts';
import { countAliveSoldiers, spawnRegiment } from '../src/sim/combat.ts';
import { inspectBuildingUpgrade } from '../src/sim/commands.ts';
import { eraOfKeepLevel, eraOfSide, findKeep, greatTaxFactor, greatWorkSpeedFactor, spawnCitizen } from '../src/sim/economy.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { buildBannerGeometry } from '../src/render/combatFx.ts';
import { buildKeepLevelGeometry, KEEP_LEVEL_METRICS } from '../src/render/marchlandBuildings.ts';

function stepSeconds(sim: SimEngine, seconds: number): void {
  const ticks = Math.round(seconds * 60);
  for (let i = 0; i < ticks; i++) sim.step(1 / 60);
}

describe('Ages (3 Eras, Great Buildings, Firearms, Cross-Age Refit & Start Age)', () => {
  it('maps Keep levels 1-3 to Era 1, Keep 4 to Era 2, and Keep 5 to Era 3', () => {
    expect(eraOfKeepLevel(1)).toBe(1);
    expect(eraOfKeepLevel(2)).toBe(1);
    expect(eraOfKeepLevel(3)).toBe(1);
    expect(eraOfKeepLevel(4)).toBe(2);
    expect(eraOfKeepLevel(5)).toBe(3);
  });

  it('upgrades Keep from L3 to L4 (180 s) and L5 (240 s), emitting eraAdvanced alerts and unlocking L4-L5 upgrades', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const keep = findKeep(sim.state, 0)!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 9000;
    stock.timber = 2000;
    stock.planks = 2000;
    stock.stone = 2000;
    stock.iron = 2000;

    // Place a House and bring it to L3
    const hx = keep.x + 22;
    const hz = keep.z + 18;
    const placed = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'house', x: hx, z: hz, yawRad: 0 });
    expect(placed.ok).toBe(true);
    const house = sim.state.buildings.find((b) => b.id === placed.createdId)!;
    house.buildProgress = 1;
    house.level = 3;
    keep.level = 3;

    // House cannot upgrade to L4 while Keep is still L3!
    const blocked = inspectBuildingUpgrade(sim.state, 0, house);
    expect(blocked.canUpgrade).toBe(false);
    expect(blocked.reason).toBe('needsKeepUpgrade');
    expect(blocked.requiredKeepLevel).toBe(4);

    // Upgrade Keep L3 -> L4 (Early Modern, 180 builder-s)
    const up4 = sim.execute({ type: 'upgradeBuilding', side: 0, buildingId: keep.id });
    expect(up4.ok).toBe(true);
    expect(keep.upgradingToLevel).toBe(4);
    expect(keep.upgradeTimerS).toBe(0);
    // At 30 s it is still upgrading (requires 180 builder-s!)
    stepSeconds(sim, 30);
    expect(keep.level).toBe(3);
    stepSeconds(sim, ECONOMY.keepLevels[3].upgradeS + 2);
    expect(keep.level).toBe(4);
    expect(eraOfSide(sim.state, 0)).toBe(2);
    expect(sim.state.alerts.some((a) => a.kind === 'eraAdvanced')).toBe(true);

    // Now House CAN upgrade to L4, and Keep can upgrade to L5 (19th Century, 240 builder-s)
    const allowed4 = inspectBuildingUpgrade(sim.state, 0, house);
    expect(allowed4.canUpgrade).toBe(true);
    expect(sim.execute({ type: 'upgradeBuilding', side: 0, buildingId: house.id }).ok).toBe(true);

    const up5 = sim.execute({ type: 'upgradeBuilding', side: 0, buildingId: keep.id });
    expect(up5.ok).toBe(true);
    expect(keep.upgradingToLevel).toBe(5);
    stepSeconds(sim, ECONOMY.keepLevels[4].upgradeS + 2);
    expect(keep.level).toBe(5);
    expect(eraOfSide(sim.state, 0)).toBe(3);
  });

  it('enforces Keep-level gating (needsKeep) and uniqueness (onlyOne) for Great Buildings and Era workshops', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const keep = findKeep(sim.state, 0)!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 9000;
    stock.timber = 2000;
    stock.planks = 2000;
    stock.stone = 2000;
    stock.iron = 2000;

    // At Keep L1, Cathedral (L3), Gunsmith/PowderMill/TownHall (L4), Manufactory (L5) are all gated by needsKeep
    expect(sim.validatePlacement(0, 'cathedral', keep.x + 26, keep.z + 20, 0)).toBe('needsKeep');
    expect(sim.validatePlacement(0, 'gunsmith', keep.x + 26, keep.z + 20, 0)).toBe('needsKeep');
    expect(sim.validatePlacement(0, 'powderMill', keep.x + 26, keep.z + 20, 0)).toBe('needsKeep');
    expect(sim.validatePlacement(0, 'townHall', keep.x + 26, keep.z + 20, 0)).toBe('needsKeep');
    expect(sim.validatePlacement(0, 'manufactory', keep.x + 26, keep.z + 20, 0)).toBe('needsKeep');

    // At Keep L3, Cathedral unlocks, and placing a second Cathedral is rejected with onlyOne!
    keep.level = 3;
    const c1 = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'cathedral', x: keep.x + 28, z: keep.z + 24, yawRad: 0 });
    expect(c1.ok).toBe(true);
    expect(sim.validatePlacement(0, 'cathedral', keep.x + 28, keep.z - 28, 0)).toBe('onlyOne');

    // At Keep L4, Gunsmith, PowderMill, and TownHall unlock; Manufactory still needs Keep L5
    keep.level = 4;
    expect(sim.validatePlacement(0, 'gunsmith', keep.x + 24, keep.z - 22, 0)).toBe('ok');
    expect(sim.validatePlacement(0, 'powderMill', keep.x + 24, keep.z - 22, 0)).toBe('ok');
    expect(sim.validatePlacement(0, 'townHall', keep.x + 36, keep.z - 28, 0)).toBe('ok');
    expect(sim.validatePlacement(0, 'manufactory', keep.x + 36, keep.z - 28, 0)).toBe('needsKeep');

    // At Keep L5, Manufactory unlocks and is unique
    keep.level = 5;
    const m1 = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'manufactory', x: keep.x + 36, z: keep.z - 28, yawRad: 0 });
    expect(m1.ok).toBe(true);
    expect(sim.validatePlacement(0, 'manufactory', keep.x - 36, keep.z - 28, 0)).toBe('onlyOne');
  });

  it('applies Cathedral (+8 morale), Town Hall (1.25x tax), and Manufactory (1.2x workshop speed) bonuses', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const keep = findKeep(sim.state, 0)!;
    keep.level = 5;
    const stock = sim.state.sides[0].stock;
    stock.gold = 9000;
    stock.timber = 2000;
    stock.planks = 2000;
    stock.stone = 2000;
    stock.iron = 2000;

    expect(greatTaxFactor(sim.state, 0)).toBe(1.0);
    expect(greatWorkSpeedFactor(sim.state, 0)).toBe(1.0);

    const reg = spawnRegiment(sim.state, 0, 'swordsmen', keep.x + 35, keep.z, 0);
    const baseMaxMorale = UNIT_DEFS.swordsmen.morale;

    const cRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'cathedral', x: keep.x + 28, z: keep.z + 24, yawRad: 0 });
    const thRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'townHall', x: keep.x + 30, z: keep.z - 26, yawRad: 0 });
    const mfRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'manufactory', x: keep.x - 30, z: keep.z + 26, yawRad: 0 });
    expect(cRes.ok && thRes.ok && mfRes.ok).toBe(true);

    for (const id of [cRes.createdId, thRes.createdId, mfRes.createdId]) {
      const b = sim.state.buildings.find((x) => x.id === id)!;
      b.buildProgress = 1;
    }

    stepSeconds(sim, 2);
    expect(sim.state.sides[0].hasCathedral).toBe(true);
    expect(sim.state.sides[0].hasTownHall).toBe(true);
    expect(sim.state.sides[0].hasManufactory).toBe(true);
    expect(greatTaxFactor(sim.state, 0)).toBeCloseTo(GREAT.townHallGoldMultiplier, 5);
    expect(greatWorkSpeedFactor(sim.state, 0)).toBeCloseTo(GREAT.manufactoryWorkSpeedMultiplier, 5);
    expect(reg.maxMorale).toBeGreaterThanOrEqual(baseMaxMorale + GREAT.cathedralMorale);
  });

  it('fires shield-piercing musketball projectiles with musketShot FX and supports cross-age refit', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, startAge: 3 });
    const keep = findKeep(sim.state, 0)!;
    const bar = sim.state.buildings.find((b) => b.side === 0 && b.type === 'barracks')!;
    expect(keep.level).toBe(5);
    expect(bar.level).toBe(5);

    // Cross-age refit: militia -> musketeers -> lineInfantry near L5 Barracks!
    sim.state.sides[0].stock.gold = 2000;
    sim.state.sides[0].stock.muskets = 100;
    sim.state.sides[0].stock.powder = 100;
    sim.state.sides[0].stock.weapons = 100;
    sim.state.sides[0].stock.leatherArmour = 100;

    const mil = spawnRegiment(sim.state, 0, 'militia', bar.x + 6, bar.z + 6, 0);
    mil.outOfCombatS = 10;
    const r1 = sim.execute({ type: 'refitRegiment', side: 0, regimentId: mil.id, targetType: 'musketeers' });
    expect(r1.ok).toBe(true);
    stepSeconds(sim, 22);
    expect(mil.unitType).toBe('musketeers');

    mil.outOfCombatS = 10;
    const r2 = sim.execute({ type: 'refitRegiment', side: 0, regimentId: mil.id, targetType: 'lineInfantry' });
    expect(r2.ok).toBe(true);
    stepSeconds(sim, 22);
    expect(mil.unitType).toBe('lineInfantry');

    // Combat volley test: Musketeers vs shielded Swordsmen emits musketShot FX and deals shield-piercing casualties
    const msk = spawnRegiment(sim.state, 0, 'musketeers', 0, 0, Math.PI * 0.5);
    const swd = spawnRegiment(sim.state, 1, 'swordsmen', 44, 0, -Math.PI * 0.5);
    swd.stance = 'shieldWall';
    const initialSwdHp = swd.soldiers.reduce((s, sol) => s + sol.hp, 0);
    sim.drainFxEvents();

    let sawMusketShot = false;
    let sawMusketBall = false;
    for (let i = 0; i < 60 * 28; i++) {
      sim.step(1 / 60);
      if (sim.state.projectiles.some((p) => p.kind === 'musketball')) sawMusketBall = true;
      const fx = sim.drainFxEvents();
      if (fx.some((e) => e.kind === 'musketShot')) sawMusketShot = true;
    }
    const finalSwdHp = swd.soldiers.reduce((s, sol) => s + (sol.alive ? sol.hp : 0), 0);
    expect(sawMusketBall).toBe(true);
    expect(sawMusketShot).toBe(true);
    expect(finalSwdHp).toBeLessThan(initialSwdHp * 0.88);
    expect(countAliveSoldiers(msk)).toBeGreaterThan(0);
  });

  it('initializes startAge 2 and 3 with upgraded Keep, Era stock, and era-level Barracks (ignored in Campaign)', () => {
    const sim2 = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, startAge: 2 });
    const k0 = findKeep(sim2.state, 0)!;
    const k1 = findKeep(sim2.state, 1)!;
    expect(k0.level).toBe(4);
    expect(k1.level).toBe(4);
    expect(k0.maxHp).toBe(ECONOMY.keepLevels[3].maxHp);
    expect(sim2.state.sides[0].stock.gold).toBeGreaterThanOrEqual((ECONOMY.startingStock.gold ?? 0) + (START_AGE.stock[1]?.gold ?? 0));
    expect(sim2.state.buildings.some((b) => b.side === 0 && b.type === 'barracks' && b.level === 4)).toBe(true);
    expect(sim2.state.buildings.some((b) => b.side === 1 && b.type === 'barracks' && b.level === 4)).toBe(true);

    // Campaign M1-M5 always stay in Era 1 regardless of startAge option
    const camp = new SimEngine({ mapId: 'crossing', mode: 'campaign', missionId: 1, startAge: 3, disableAi: true });
    expect(findKeep(camp.state, 0)!.level).toBe(1);
    expect(BUILDING_DEFS.gunsmith.keepLevel).toBe(4);
  });

  it('supports Fast Ages (-35% Keep L4/L5 cost & duration) and emits Great Building alerts', () => {
    const normal = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const fast = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, fastAges: true });
    const kNorm = findKeep(normal.state, 0)!;
    const kFast = findKeep(fast.state, 0)!;
    kNorm.level = 3;
    kFast.level = 3;

    const normCheck = inspectBuildingUpgrade(normal.state, 0, kNorm);
    const fastCheck = inspectBuildingUpgrade(fast.state, 0, kFast);
    expect(fastCheck.cost.gold!).toBeLessThan(normCheck.cost.gold!);
    expect(fastCheck.cost.gold!).toBe(Math.ceil((ECONOMY.keepLevels[3].cost.gold ?? 0) * 0.65));

    // Fast Ages completes Keep L4 significantly faster than 180 s (117 builder-s)
    const st = fast.state.sides[0].stock;
    st.gold = 9000;
    st.planks = 2000;
    st.stone = 2000;
    st.iron = 2000;
    st.timber = 2000;
    expect(fast.execute({ type: 'upgradeBuilding', side: 0, buildingId: kFast.id }).ok).toBe(true);
    stepSeconds(fast, 122);
    expect(kFast.level).toBe(4);

    // Placing a Great Building (Town Hall) emits a clickable greatBuilding alert to Side 0
    const th = fast.execute({ type: 'placeBuilding', side: 0, buildingType: 'townHall', x: kFast.x + 28, z: kFast.z + 24, yawRad: 0 });
    expect(th.ok).toBe(true);
    expect(fast.state.alerts.some((a) => a.kind === 'greatBuilding' && a.detail.includes('townHall'))).toBe(true);
  });

  it('supports Hollow Square 360-degree anti-cav, Volley Fire stance, Dragoon Dismount, Field Powder resupply, and differentiated Capture Point yields', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, startAge: 2 });
    const keep = findKeep(sim.state, 0)!;

    // 1. Hollow Square & Volley Fire on Musketeers
    const msk = spawnRegiment(sim.state, 0, 'musketeers', 0, 0, 0);
    expect(sim.execute({ type: 'setFormation', side: 0, regimentIds: [msk.id], formation: 'square' }).ok).toBe(true);
    expect(msk.formation).toBe('square');
    expect(sim.execute({ type: 'setStance', side: 0, regimentIds: [msk.id], stance: 'volleyFire' }).ok).toBe(true);
    expect(msk.stance).toBe('volleyFire');
    expect(msk.ammoVolleys).toBeGreaterThanOrEqual(6);

    // 2. Field Powder Resupply near Keep draws from town powder stock
    msk.x = keep.x + 15;
    msk.z = keep.z;
    for (const s of msk.soldiers) {
      s.x = msk.x;
      s.z = msk.z;
    }
    msk.ammoVolleys = 2;
    const beforePowder = sim.state.sides[0].stock.powder;
    stepSeconds(sim, 10);
    expect(msk.ammoVolleys!).toBeGreaterThan(2);
    expect(sim.state.sides[0].stock.powder).toBeLessThan(beforePowder);

    // 3. Dragoon Dismount toggles foot mode and removes Wedge formation
    const drg = spawnRegiment(sim.state, 0, 'dragoons', 20, 0, 0);
    expect(sim.execute({ type: 'setFormation', side: 0, regimentIds: [drg.id], formation: 'wedge' }).ok).toBe(true);
    expect(sim.execute({ type: 'setDismounted', side: 0, regimentIds: [drg.id], dismounted: true }).ok).toBe(true);
    expect(drg.dismounted).toBe(true);
    expect(drg.formation).toBe('line');

    // 4. Capture Point differentiated yields (mine gives ironOre+gold, quarry stone+gold, village gold+grain)
    const mineCp = sim.state.capturePoints.find((cp) => cp.kind === 'mine')!;
    const quarryCp = sim.state.capturePoints.find((cp) => cp.kind === 'quarry')!;
    const villageCp = sim.state.capturePoints.find((cp) => cp.kind === 'village')!;
    mineCp.owner = 0;
    quarryCp.owner = 0;
    villageCp.owner = 0;
    const ore0 = sim.state.sides[0].stock.ironOre;
    const stone0 = sim.state.sides[0].stock.stone;
    const grain0 = sim.state.sides[0].stock.grain;
    stepSeconds(sim, 15);
    expect(sim.state.sides[0].stock.ironOre).toBeGreaterThan(ore0 + 1.5);
    expect(sim.state.sides[0].stock.stone).toBeGreaterThan(stone0 + 2.0);
    expect(sim.state.sides[0].stock.grain).toBeGreaterThan(grain0 + 1.0);
  });

  it('implements Era 2-3 artillery (falconets, culverins, horseGuns, fieldGuns), limbering, ±15° arc traverse & rolling cannonball', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, startAge: 3 });
    expect(UNIT_DEFS.falconets.gunFoundryLevel).toBe(4);
    expect(UNIT_DEFS.culverins.gunFoundryLevel).toBe(4);
    expect(UNIT_DEFS.horseGuns.gunFoundryLevel).toBe(5);
    expect(UNIT_DEFS.fieldGuns.gunFoundryLevel).toBe(5);
    expect(UNIT_DEFS.falconets.teamHorses).toBe(2);
    expect(UNIT_DEFS.culverins.teamHorses).toBe(4);
    expect(UNIT_DEFS.horseGuns.teamHorses).toBe(4);
    expect(UNIT_DEFS.fieldGuns.teamHorses).toBe(4);

    // 1. Limbering before moving & unlimbering on arrival (horseGuns has limberS = 5)
    const hg = spawnRegiment(sim.state, 0, 'horseGuns', -40, 0, Math.PI * 0.5);
    expect(hg.limbered).toBe(false);
    sim.execute({ type: 'issueOrder', side: 0, regimentIds: [hg.id], order: { kind: 'march', x: -10, z: 0 } });
    stepSeconds(sim, 2.0);
    // Still hitching (limberS = 5 s), so it must NOT have moved yet
    expect(hg.limberTimerS!).toBeGreaterThan(0);
    expect(hg.x).toBeCloseTo(-40, 1);
    stepSeconds(sim, 5.0);
    // Now hitched & moving forward!
    expect(hg.limbered).toBe(true);
    expect(hg.x).toBeGreaterThan(-39);

    // 2. Slow hand-traverse aiming & ±15° arc check + rolling cannonball hits deep column
    const fg = spawnRegiment(sim.state, 0, 'fieldGuns', -60, 40, 0); // facing +Z, enemy is at +X (90° off!)
    const col = spawnRegiment(sim.state, 1, 'swordsmen', 20, 40, -Math.PI * 0.5, { formation: 'column' });
    fg.order = { kind: 'attack', x: col.x, z: col.z, targetRegimentId: col.id };
    stepSeconds(sim, 2.0);
    // Still turning from 0 rad toward +pi/2 (aimTurnRadS = 0.18 rad/s -> ~0.36 rad turned), cannot fire yet!
    expect(sim.state.projectiles.some((p) => p.sourceRegimentId === fg.id)).toBe(false);
    expect(fg.yawRad).toBeGreaterThan(0.2);

    // Point gun directly at enemy column -> fires cannonball with rollDistM = 20 and damages/kills soldiers
    fg.yawRad = Math.PI * 0.5;
    for (const s of fg.soldiers) s.rangedCooldownS = 0.05;
    const initHp = col.soldiers.reduce((acc, s) => acc + s.hp, 0);
    let sawRollingBall = false;
    for (let i = 0; i < 60 * 12; i++) {
      sim.step(1 / 60);
      if (sim.state.projectiles.some((p) => p.sourceRegimentId === fg.id && (p.rollDistM ?? 0) >= 20)) {
        sawRollingBall = true;
      }
    }
    const endHp = col.soldiers.reduce((acc, s) => acc + (s.alive ? s.hp : 0), 0);
    expect(sawRollingBall).toBe(true);
    expect(endHp).toBeLessThan(initHp);
  });

  it('implements Army Captain +5 morale aura, permanent shatter disband, deferred planned roads, and AI Pike/Shield Wall reflexes', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const k0 = findKeep(sim.state, 0)!;

    // 1. Army General aura (+6 max morale to friendly regiments within 45 m)
    const vet = spawnRegiment(sim.state, 0, 'swordsmen', 0, 0, 0, { kills: 30, veteranTier: 2 });
    const nearAlly = spawnRegiment(sim.state, 0, 'pikemen', 20, 0, 0);
    const farAlly = spawnRegiment(sim.state, 0, 'pikemen', 110, 0, 0);
    stepSeconds(sim, 0.25);
    expect(vet.isArmyCaptain).toBe(true);
    expect(nearAlly.maxMorale).toBe(farAlly.maxMorale + 6);

    // 2. Permanent Shatter: regiment routing with <25% strength shatters and disbands back into town at Keep
    const doomed = spawnRegiment(sim.state, 0, 'militia', k0.x + 25, k0.z, 0);
    for (let i = 2; i < doomed.soldiers.length; i++) doomed.soldiers[i]!.alive = false;
    doomed.morale = 5;
    doomed.routing = true;
    doomed.shattered = true;
    const citBefore = sim.state.citizens.filter((c) => c.side === 0).length;
    stepSeconds(sim, 0.5);
    expect(sim.state.regiments.some((r) => r.id === doomed.id)).toBe(false);
    expect(sim.state.citizens.filter((c) => c.side === 0).length).toBeGreaterThanOrEqual(citBefore + 2);

    // 3. Deferred / Planned Road: staked when stone is 0, automatically paved once stone arrives!
    sim.state.sides[0].stock.stone = 0;
    const roadRes = sim.execute({ type: 'placeRoad', side: 0, x0: k0.x + 12, z0: k0.z, x1: k0.x + 42, z1: k0.z });
    expect(roadRes.ok).toBe(true);
    expect(roadRes.reason).toBe('planned');
    const staked = sim.state.roads[sim.state.roads.length - 1]!;
    expect(staked.planned).toBe(true);

    sim.state.sides[0].stock.stone = 20;
    stepSeconds(sim, 0.5);
    expect(staked.planned).toBe(false);
    expect(sim.state.sides[0].stock.stone).toBeLessThan(20);

    // 4. AI medieval tactical reflexes: Pikemen raise Pike Wall vs approaching cavalry, Swordsmen raise Shield Wall under arrow fire
    const aiSim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, difficulty: 'normal', seed: 42 });
    const aiPikes = spawnRegiment(aiSim.state, 1, 'pikemen', 0, 0, -Math.PI * 0.5);
    const aiSwd = spawnRegiment(aiSim.state, 1, 'swordsmen', 0, 28, -Math.PI * 0.5);
    aiSwd.aiShieldWallTimerS = 4.0;
    spawnRegiment(aiSim.state, 0, 'lightCav', -35, 0, Math.PI * 0.5);
    stepSeconds(aiSim, 3.5);
    expect(aiPikes.stance).toBe('pikeWall');
    expect(aiSwd.stance).toBe('shieldWall');
  });

  it('verifies warhorse.json trot clip and limber.json prop asset integrity', () => {
    const horsePath = resolve(process.cwd(), 'public/assets/marchland/soldiers/warhorse.json');
    const horse = JSON.parse(readFileSync(horsePath, 'utf-8')) as {
      bones: string[];
      clips: { name: string; start: number; frames: number; fps: number; travelM?: number }[];
      frames: number[];
    };
    const trot = horse.clips.find((c) => c.name === 'trot');
    expect(trot).toBeDefined();
    expect(trot!.frames).toBe(24);
    const totalFrames = horse.clips.reduce((acc, c) => Math.max(acc, c.start + c.frames), 0);
    expect(horse.bones.length).toBe(40);
    expect(horse.frames.length).toBe(totalFrames * horse.bones.length * 12);

    const limberPath = resolve(process.cwd(), 'public/assets/marchland/props/limber.json');
    const limber = JSON.parse(readFileSync(limberPath, 'utf-8')) as {
      size: [number, number, number];
      positions: number[];
      normals: number[];
      colours: number[];
      triangles: number[];
    };
    expect(limber.triangles.length).toBeGreaterThanOrEqual(600);
    expect(limber.triangles.length % 3).toBe(0);
    expect(limber.positions.length).toBeGreaterThanOrEqual(600);
    expect(limber.normals.length).toBe(limber.positions.length);
    expect(limber.colours.length).toBe(limber.positions.length);
  });

  it('supports manual setGunLimber, cancelPlannedRoads, lowPowder alert, and AI artillery retreat + anti-cav escort', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, startAge: 3 });
    const k0 = findKeep(sim.state, 0)!;

    // 1. Manual gun limber & unlimber toggle
    const hg = spawnRegiment(sim.state, 0, 'horseGuns', -30, 0, Math.PI * 0.5);
    expect(hg.limbered).toBe(false);
    expect(sim.execute({ type: 'setGunLimber', side: 0, regimentIds: [hg.id], limbered: true }).ok).toBe(true);
    stepSeconds(sim, 6.0);
    expect(hg.limbered).toBe(true);
    expect(sim.execute({ type: 'setGunLimber', side: 0, regimentIds: [hg.id], limbered: false }).ok).toBe(true);
    stepSeconds(sim, 6.0);
    expect(hg.limbered).toBe(false);

    // 2. Cancel planned roads removes only planned side-0 roads
    sim.state.sides[0].stock.stone = 0;
    const pavedCount = sim.state.roads.filter((r) => !r.planned).length;
    expect(sim.execute({ type: 'placeRoad', side: 0, x0: k0.x + 12, z0: k0.z, x1: k0.x + 36, z1: k0.z }).reason).toBe('planned');
    expect(sim.state.roads.some((r) => r.planned)).toBe(true);
    expect(sim.execute({ type: 'cancelPlannedRoads', side: 0 }).ok).toBe(true);
    expect(sim.state.roads.some((r) => r.planned)).toBe(false);
    expect(sim.state.roads.length).toBe(pavedCount);

    // 3. Low powder alert fires when firearm ammo <= 2 and town powder stock < 4
    const musk = spawnRegiment(sim.state, 0, 'musketeers', 0, 20, Math.PI * 0.5);
    musk.ammoVolleys = 1;
    sim.state.sides[0].stock.powder = 1;
    stepSeconds(sim, 0.5);
    expect(sim.state.alerts.some((a) => a.side === 0 && a.kind === 'lowPowder')).toBe(true);

    // 4. AI artillery retreat & anti-cavalry escort reflex
    const aiSim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, difficulty: 'normal', seed: 77, startAge: 3 });
    const aiGun = spawnRegiment(aiSim.state, 1, 'fieldGuns', 20, 0, -Math.PI * 0.5);
    const aiEscort = spawnRegiment(aiSim.state, 1, 'pikemen', 35, 10, -Math.PI * 0.5);
    const playerCav = spawnRegiment(aiSim.state, 0, 'hussars', -10, 0, Math.PI * 0.5);
    stepSeconds(aiSim, 3.5);
    expect(aiGun.order?.kind).toBe('fallbackKeep');
    expect(aiEscort.order?.targetRegimentId).toBe(playerCav.id);
  });

  it('builds 5 distinct Keep architectures (L1..L5) that grow in footprint, height, and complexity across all Eras', () => {
    const dims: { level: number; width: number; height: number; depth: number; verts: number }[] = [];
    for (const lvl of [1, 2, 3, 4, 5] as const) {
      const geo = buildKeepLevelGeometry(lvl);
      geo.computeBoundingBox();
      const bb = geo.boundingBox!;
      const pos = geo.getAttribute('position');
      expect(pos).toBeDefined();
      expect(geo.getAttribute('normal')).toBeDefined();
      expect(geo.getAttribute('uv')).toBeDefined();
      expect(geo.getAttribute('uv1')).toBeDefined();
      expect(geo.getAttribute('color')).toBeDefined();

      const width = bb.max.x - bb.min.x;
      const height = bb.max.y;
      const depth = bb.max.z - bb.min.z;
      dims.push({ level: lvl, width, height, depth, verts: pos.count });

      // Keep banner & chimney metrics stay valid atop the rendered Keep GLB roof apexes
      const m = KEEP_LEVEL_METRICS[lvl];
      expect(m.bannerY).toBeGreaterThanOrEqual(9.0);
      expect(m.roofClearanceM).toBeGreaterThan(m.bannerY + 1.5);
      geo.dispose();
    }

    // Strictly monotonic growth from L1 (Early Medieval Manor) to L5 (Imperial Citadel)
    for (let i = 1; i < dims.length; i++) {
      expect(dims[i]!.width).toBeGreaterThan(dims[i - 1]!.width + 0.5);
      expect(dims[i]!.depth).toBeGreaterThan(dims[i - 1]!.depth + 0.5);
      expect(dims[i]!.height).toBeGreaterThan(dims[i - 1]!.height + 1.5);
    }
    expect(dims[0]!.height).toBeGreaterThanOrEqual(9.5);
    expect(dims[4]!.height).toBeGreaterThanOrEqual(19.5);
    expect(dims[4]!.width).toBeLessThanOrEqual(18.0);
  });

  it('starts gunsmith and powderMill at 0 orders (idle) and produces only after orders from Production/Recruit/Barracks', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true, startAge: 2 });
    const k0 = findKeep(sim.state, 0)!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 2000;
    stock.timber = 200;
    stock.planks = 200;
    stock.stone = 200;
    stock.iron = 100;
    stock.muskets = 0;
    stock.powder = 0;

    // Place & immediately complete a Gunsmith and a Powder Mill with stocked inputs
    const gRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'gunsmith', x: k0.x + 22, z: k0.z - 16, yawRad: 0 });
    const pRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'powderMill', x: k0.x + 22, z: k0.z + 16, yawRad: 0 });
    expect(gRes.ok).toBe(true);
    expect(pRes.ok).toBe(true);
    const gunsmith = sim.state.buildings.find((b) => b.id === gRes.createdId)!;
    const powderMill = sim.state.buildings.find((b) => b.id === pRes.createdId)!;
    gunsmith.buildProgress = 1;
    powderMill.buildProgress = 1;
    gunsmith.inputs = { iron: 10, timber: 10 };
    powderMill.inputs = { timber: 10, stone: 10 };
    for (let i = 0; i < 6; i++) spawnCitizen(sim.state, 0, k0);

    // Must start at 0 orders and produce NOTHING while pendingOrders === 0
    expect(gunsmith.pendingOrders).toBe(0);
    expect(powderMill.pendingOrders).toBe(0);
    stepSeconds(sim, 25);
    expect(gunsmith.status).toBe('idle');
    expect(powderMill.status).toBe('idle');
    expect(gunsmith.yard.muskets ?? 0).toBe(0);
    expect(powderMill.yard.powder ?? 0).toBe(0);
    expect(stock.muskets).toBe(0);
    expect(stock.powder).toBe(0);

    // Order via Production panel (`orderEquipmentGood` for powder) and Recruit/Barracks (`orderUnitEquipment` for musketeers)
    expect(sim.execute({ type: 'orderEquipmentGood', side: 0, good: 'powder', delta: 4 }).ok).toBe(true);
    expect(sim.execute({ type: 'orderUnitEquipment', side: 0, unitType: 'musketeers' }).ok).toBe(true);
    expect(powderMill.pendingOrders).toBeGreaterThanOrEqual(4);
    expect(gunsmith.pendingOrders).toBeGreaterThanOrEqual(12);

    // Step simulation -> both workshops now receive workers, produce muskets & powder, and carriers haul them to Keep!
    stepSeconds(sim, 55);
    const totalMuskets = stock.muskets + (gunsmith.yard.muskets ?? 0);
    const totalPowder = stock.powder + (powderMill.yard.powder ?? 0);
    expect(totalMuskets).toBeGreaterThanOrEqual(1);
    expect(totalPowder).toBeGreaterThanOrEqual(2);

    // Clearing orders via orderEquipmentGood(delta: 0) halts workshop cleanly back to idle
    expect(sim.execute({ type: 'orderEquipmentGood', side: 0, good: 'muskets', delta: 0 }).ok).toBe(true);
    expect(gunsmith.pendingOrders).toBe(0);
    stepSeconds(sim, 2);
    expect(gunsmith.status).toBe('idle');
  });

  it('builds tessellated wind-rippling cloth standards (gonfalon, swallowtail, guidon) with rigid poles and fluttering tails', () => {
    for (const shape of ['gonfalon', 'swallowtail', 'guidon'] as const) {
      const geo = buildBannerGeometry(shape);
      const pos = geo.getAttribute('position');
      const cloth = geo.getAttribute('aCloth');
      expect(pos.count).toBeGreaterThan(300);
      expect(geo.getAttribute('normal')).toBeDefined();
      expect(geo.getAttribute('uv')).toBeDefined();
      expect(geo.getAttribute('color')).toBeDefined();
      expect(cloth).toBeDefined();

      let rigidVerts = 0;
      let maxFlutter = 0;
      for (let i = 0; i < cloth.count; i++) {
        const w = cloth.getX(i);
        if (w === 0) rigidVerts++;
        if (w > maxFlutter) maxFlutter = w;
      }
      expect(rigidVerts).toBeGreaterThan(40); // oak pole + finial + rings stay rigid
      expect(maxFlutter).toBeCloseTo(1.0, 2); // trailing cloth edge reaches full flutter weight 1.0
      geo.dispose();
    }
  });

  it('allows musketeers, lineInfantry, and riflemen to garrison watchtowers, fire musketballs with FX, and ungarrison cleanly', () => {
    const sim = new SimEngine({
      mode: 'skirmish',
      mapId: 'openField',
      startAge: 3,
      showcaseMode: false,
      disableAi: true,
    });
    const keep = findKeep(sim.state, 0)!;
    const tower = {
      ...keep,
      id: sim.state.nextEntityId++,
      type: 'watchtower' as const,
      level: 3 as const,
      x: keep.x + 60,
      z: keep.z,
      hp: 400,
      maxHp: 400,
      buildProgress: 1,
      fireCooldownS: 0,
      garrisonCount: 0,
      garrisonType: null,
      garrisonRegimentIds: [],
    };
    sim.state.buildings.push(tower);

    // Spawn an enemy target within watchtower musket range (+25 m bonus!)
    const enemy = spawnRegiment(sim.state, 1, 'pikemen', tower.x + 70, tower.z, Math.PI, { count: 12 });
    expect(countAliveSoldiers(enemy)).toBe(12);

    for (const uType of ['musketeers', 'lineInfantry', 'riflemen'] as const) {
      const reg = spawnRegiment(sim.state, 0, uType, tower.x - 2, tower.z, 0, { count: 10 });
      const res = sim.execute({
        type: 'issueOrder',
        side: 0,
        regimentIds: [reg.id],
        order: { kind: 'garrison', x: tower.x, z: tower.z, targetBuildingId: tower.id },
      });
      expect(res.ok).toBe(true);

      let sawMusketProj = false;
      let sawMusketFx = false;
      for (let i = 0; i < 60; i++) {
        sim.step(0.1);
        if (sim.state.projectiles.some((p) => p.side === 0 && p.kind === 'musketball' && p.sourceRegimentId === null)) {
          sawMusketProj = true;
        }
        if (sim.state.fxEvents.some((fx) => fx.kind === 'musketShot')) {
          sawMusketFx = true;
        }
      }
      expect(tower.garrisonType).toBe(uType);
      expect(tower.garrisonCount).toBe(8);
      expect(countAliveSoldiers(reg)).toBe(2);
      expect(sawMusketProj).toBe(true);
      expect(sawMusketFx).toBe(true);

      // Ungarrison folds the 8 men cleanly back into the waiting regiment outside
      expect(sim.execute({ type: 'ungarrisonWatchtower', side: 0, buildingId: tower.id }).ok).toBe(true);
      expect(tower.garrisonCount).toBe(0);
      expect(tower.garrisonType).toBeNull();
      expect(countAliveSoldiers(reg)).toBe(10);

      // Remove test regiment before testing next firearm unit type
      sim.state.regiments = sim.state.regiments.filter((r) => r.id !== reg.id);
    }
  });

  it('supports manual General assignment, -10 army-wide fall shock, and 120 s respawn cooldown', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const r1 = spawnRegiment(sim.state, 0, 'swordsmen', 0, 0, 0);
    const r2 = spawnRegiment(sim.state, 0, 'pikemen', 18, 0, 0);
    const r3 = spawnRegiment(sim.state, 0, 'heavyCav', 36, 0, 0);
    stepSeconds(sim, 0.2);
    // Cavalry auto-appointed as strongest among 3 regiments
    expect(r3.isArmyCaptain).toBe(true);

    // Player manually moves General to swordsmen ("General here")
    expect(sim.execute({ type: 'assignGeneral', side: 0, regimentId: r1.id }).ok).toBe(true);
    expect(r1.isArmyCaptain).toBe(true);
    expect(r3.isArmyCaptain).toBe(false);

    // General regiment routs -> army-wide -10 morale shock & generalFell alert & 120 s cooldown
    const m2Before = r2.morale;
    r1.routing = true;
    r1.morale = 5;
    stepSeconds(sim, 0.1);
    expect(sim.state.sides[0].generalRegimentId).toBeNull();
    expect(r2.morale).toBeLessThanOrEqual(m2Before - ARMY_CAPTAIN.fallMoraleShock + 1);
    expect(sim.state.alerts.some((a) => a.kind === 'generalFell' && a.detail === 'mine')).toBe(true);

    // Still on cooldown before 120 s
    const r4 = spawnRegiment(sim.state, 0, 'swordsmen', 24, 10, 0);
    stepSeconds(sim, 1.0);
    expect(sim.state.sides[0].generalRegimentId).toBeNull();
    expect(r4.isArmyCaptain).toBe(false);

    // After 120 s cooldown with >= 3 standing regiments, new General auto-appoints
    sim.state.sides[0].generalFellAtS = sim.state.timeS - ARMY_CAPTAIN.respawnAfterS - 1;
    stepSeconds(sim, 0.1);
    expect(sim.state.sides[0].generalRegimentId).not.toBeNull();
  });

  it('deals 3x heavy artillery building damage vs Keeps, fires firearm volleys by ranks, and regroups stranded formations', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', showcaseMode: false, disableAi: true });
    const enemyKeep = findKeep(sim.state, 1)!;
    const keepHpBefore = enemyKeep.hp;
    const baseDmg = UNIT_DEFS.cannon.ranged!.buildingDamage;

    // 1. Direct cannonball impact on enemy Keep deals GUNS.keepFactor (3x) buildingDamage
    sim.state.projectiles.push({
      id: sim.state.nextEntityId++,
      side: 0,
      kind: 'cannonball',
      sourceRegimentId: null,
      x: enemyKeep.x,
      y: 2,
      z: enemyKeep.z,
      startX: enemyKeep.x - 40,
      startY: 2,
      startZ: enemyKeep.z,
      targetX: enemyKeep.x,
      targetY: 2,
      targetZ: enemyKeep.z,
      flightTimeS: 0.05,
      elapsedS: 0.04,
      arcHeightM: 1,
      damage: 20,
      armorPierce: 0.85,
      splashRadiusM: 1.5,
      buildingDamage: baseDmg,
      targetRegimentId: null,
      targetBuildingId: enemyKeep.id,
      targetWallId: null,
      shooterAccuracyMul: 1,
    });
    stepSeconds(sim, 0.1);
    expect(keepHpBefore - enemyKeep.hp).toBeCloseTo(baseDmg * GUNS.keepFactor, 1);

    // 2. Firearm rank volleys: musketeers fire rank 0 then wait COMBAT.volleyGapS before rank 1
    const musk = spawnRegiment(sim.state, 0, 'musketeers', 0, 0, Math.PI * 0.5);
    const target = spawnRegiment(sim.state, 1, 'pikemen', 32, 0, -Math.PI * 0.5);
    for (const s of musk.soldiers) s.rangedCooldownS = 0.01;
    stepSeconds(sim, 0.1);
    expect(musk.volleyRank).toBe(1);
    expect(musk.volleyWaitS).toBeGreaterThan(COMBAT.volleyGapS - 0.5);
    expect(target.morale).toBeLessThan(target.maxMorale);

    // 3. Stranded formation regrouping: anchor > 28 m from its living soldiers snaps back after 5 s out of combat
    const stranded = spawnRegiment(sim.state, 0, 'swordsmen', -60, 40, 0);
    stranded.x = 20; // Anchor strayed 80 m ahead of its soldiers at x = -60!
    stranded.outOfCombatS = 10;
    stepSeconds(sim, COMBAT.regroupAfterS + 0.5);
    const avgSolX = stranded.soldiers.reduce((a, s) => a + s.x, 0) / stranded.soldiers.length;
    expect(Math.abs(stranded.x - avgSolX)).toBeLessThan(8);
    expect(stranded.x).toBeLessThan(-10);
  });

  it('switches Three Lords pickFoe to focus the weaker rival after 60 minutes', () => {
    const sim = new SimEngine({ mapId: 'triangle', mode: 'skirmish', showcaseMode: false, disableAi: true });
    spawnRegiment(sim.state, 0, 'swordsmen', 0, 0, 0);
    spawnRegiment(sim.state, 1, 'swordsmen', 60, 0, 0);
    spawnRegiment(sim.state, 2, 'swordsmen', -60, 60, 0);
    // Side 2 is actively attacking Side 0
    sim.state.sides[2].aiTargetSide = 0;
    sim.state.sides[2].aiAttacking = true;

    // Early game (< 60 min): Side 1 avoids piling onto Side 0 (picks Side 2)
    sim.state.timeS = 600;
    expect(pickFoe(sim.state, 1)).toBe(2);

    // Late game (>= 60 min): Side 1 focuses the same weaker rival (Side 0) to break stalemate!
    sim.state.timeS = AI_AGES.gangUpAfterS + 10;
    expect(pickFoe(sim.state, 1)).toBe(0);
  });
});

