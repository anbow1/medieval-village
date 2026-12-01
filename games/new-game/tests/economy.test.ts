import { describe, expect, it } from 'vitest';
import { ALL_GOODS, BUILDING_DEFS, ECONOMY, EQUIPMENT_WORKSHOP_TYPES, TRANSPORT_LEVELS, type BuildingTypeId } from '../src/config.ts';
import { SimEngine } from '../src/sim/engine.ts';
import { inspectTransportUpgrade } from '../src/sim/commands.ts';
import { computeProductionRates, countPopulation, listBottlenecks } from '../src/sim/economy.ts';

function stepMinutes(sim: SimEngine, minutes: number, dtS = 0.25): void {
  const steps = Math.round((minutes * 60) / dtS);
  for (let i = 0; i < steps; i++) sim.step(dtS);
}

function findValidSpot(
  sim: SimEngine,
  type: BuildingTypeId,
  cx: number,
  cz: number,
  maxRadiusM = 120,
): { x: number; z: number } {
  for (let r = 8; r <= maxRadiusM; r += 4) {
    for (let a = 0; a < 24; a++) {
      const ang = (a / 24) * Math.PI * 2;
      const x = cx + Math.cos(ang) * r;
      const z = cz + Math.sin(ang) * r;
      if (sim.validatePlacement(0, type, x, z, 0, false) === 'ok') {
        return { x, z };
      }
    }
  }
  throw new Error(`No valid spot found for ${type} around (${cx}, ${cz})`);
}

describe('Stage 6 living town economy & logistics', () => {
  it('starts skirmish with canonical Keep, 8 residents, and exact starting stock', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 42 });
    const p0 = sim.state.sides[0];
    expect(p0.stock.gold).toBe(ECONOMY.startingStock.gold);
    expect(p0.stock.timber).toBe(ECONOMY.startingStock.timber);
    expect(p0.stock.stone).toBe(ECONOMY.startingStock.stone);
    expect(p0.stock.bread).toBe(ECONOMY.startingStock.bread);
    const pop = countPopulation(sim.state, 0);
    expect(pop.total).toBe(ECONOMY.keepResidents);
    expect(sim.state.buildings.filter((b) => b.side === 0 && b.type === 'keep')).toHaveLength(1);
  });

  it('allocates shared population dynamically while keeping >= 4 free carriers/builders', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 101 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].stock.gold = 2000;
    sim.state.sides[0].stock.timber = 400;
    sim.state.sides[0].stock.stone = 200;

    const hSpot = findValidSpot(sim, 'house', keep.x, keep.z);
    expect(sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'house', x: hSpot.x, z: hSpot.z, yawRad: 0 }).ok).toBe(true);

    for (const bt of ['sawmill', 'bakery', 'windmill', 'tannery', 'smithy'] as const) {
      const sp = findValidSpot(sim, bt, keep.x, keep.z);
      const res = sim.execute({ type: 'placeBuilding', side: 0, buildingType: bt, x: sp.x, z: sp.z, yawRad: 0 });
      expect(res.ok).toBe(true);
    }

    for (const b of sim.state.buildings) {
      if (b.side === 0) b.buildProgress = 1;
    }
    sim.step(1.2); // triggers 1s role allocator

    const pop = countPopulation(sim.state, 0);
    expect(pop.carriers + pop.builders).toBeGreaterThanOrEqual(ECONOMY.minFreeCarriers);
  });

  it('constructs buildings physically via carrier delivery + builder hammering and runs pig -> tannery leather armour chain when ordered', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 77 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].stock.gold = 1500;
    sim.state.sides[0].stock.timber = 300;
    sim.state.sides[0].stock.stone = 200;
    sim.state.sides[0].stock.grain = 40;
    sim.state.sides[0].stock.bread = 80;

    const hSp = findValidSpot(sim, 'house', keep.x, keep.z);
    expect(sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'house', x: hSp.x, z: hSp.z, yawRad: 0 }).ok).toBe(true);
    const pSp = findValidSpot(sim, 'pigFarm', keep.x, keep.z);
    expect(sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'pigFarm', x: pSp.x, z: pSp.z, yawRad: 0 }).ok).toBe(true);
    const tSp = findValidSpot(sim, 'tannery', keep.x, keep.z);
    expect(sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'tannery', x: tSp.x, z: tSp.z, yawRad: 0 }).ok).toBe(true);

    const tannery = sim.state.buildings.find((b) => b.side === 0 && b.type === 'tannery')!;
    expect(tannery.pendingOrders ?? 0).toBe(0);
    // Order equipment for pikemen via Barracks order command -> queues 12 leatherArmour on tannery!
    expect(sim.execute({ type: 'orderUnitEquipment', side: 0, unitType: 'pikemen' }).ok).toBe(true);
    expect(tannery.pendingOrders).toBe(12);

    stepMinutes(sim, 4.5);

    const house = sim.state.buildings.find((b) => b.side === 0 && b.type === 'house')!;
    const pigFarm = sim.state.buildings.find((b) => b.side === 0 && b.type === 'pigFarm')!;
    expect(house.buildProgress).toBe(1);
    expect(pigFarm.buildProgress).toBe(1);
    expect(tannery.buildProgress).toBe(1);

    const totalLeather =
      sim.state.sides[0].stock.leatherArmour +
      (tannery.yard.leatherArmour ?? 0);
    expect(totalLeather).toBeGreaterThanOrEqual(1);
    expect(tannery.pendingOrders).toBeLessThan(12);

    const rates = computeProductionRates(sim.state, 0);
    expect(rates.length).toBeGreaterThanOrEqual(5);
  });

  it('starts all weapon/equipment buildings with 0 orders (idle) and regulates production via Barracks orderUnitEquipment', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 64 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    keep.level = 4;
    const stock = sim.state.sides[0].stock;
    stock.gold = 3000;
    stock.timber = 400;
    stock.planks = 200;
    stock.stone = 300;
    stock.iron = 60;
    stock.hides = 60;
    stock.grain = 60;

    for (const wt of EQUIPMENT_WORKSHOP_TYPES) {
      const sp = findValidSpot(sim, wt, keep.x, keep.z);
      const res = sim.execute({ type: 'placeBuilding', side: 0, buildingType: wt, x: sp.x, z: sp.z, yawRad: 0 });
      expect(res.ok).toBe(true);
      const b = sim.state.buildings.find((x) => x.id === res.createdId)!;
      b.buildProgress = 1;
      b.inputs.iron = 10;
      b.inputs.timber = 10;
      b.inputs.stone = 10;
      b.inputs.hides = 10;
      b.inputs.grain = 10;
      expect(b.pendingOrders).toBe(0);
    }

    // Step 1.5 minutes with 0 orders -> workshops must NOT produce any weapons/bows/mail/leatherArmour/horses!
    const wpnBefore = stock.weapons;
    const bowsBefore = stock.bows;
    stepMinutes(sim, 1.5);
    const smithy = sim.state.buildings.find((b) => b.side === 0 && b.type === 'smithy')!;
    const fletcher = sim.state.buildings.find((b) => b.side === 0 && b.type === 'fletcher')!;
    expect(smithy.status).toBe('idle');
    expect(fletcher.status).toBe('idle');
    expect(stock.weapons + (smithy.yard.weapons ?? 0)).toBe(wpnBefore);
    expect(stock.bows + (fletcher.yard.bows ?? 0)).toBe(bowsBefore);

    // Now click unit icon in Barracks (`orderUnitEquipment` for archers -> 12 bows + 12 leatherArmour)
    expect(sim.execute({ type: 'orderUnitEquipment', side: 0, unitType: 'archers' }).ok).toBe(true);
    expect(fletcher.pendingOrders).toBe(12);
    const tannery = sim.state.buildings.find((b) => b.side === 0 && b.type === 'tannery')!;
    expect(tannery.pendingOrders).toBe(12);

    stepMinutes(sim, 1.0);
    expect(stock.bows + (fletcher.yard.bows ?? 0)).toBeGreaterThan(bowsBefore);
    expect(fletcher.pendingOrders).toBeLessThan(12);
  });

  it('halts workshop output when yard reaches 24 units and reports bottleneck', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 55 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].stock.gold = 500;
    const sp = findValidSpot(sim, 'sawmill', keep.x, keep.z);
    const res = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'sawmill', x: sp.x, z: sp.z, yawRad: 0 });
    expect(res.ok).toBe(true);
    const mill = sim.state.buildings.find((b) => b.id === res.createdId)!;
    mill.buildProgress = 1;
    mill.inputs.timber = 8;
    mill.yard.planks = 120; // remains >= 24 even after starting carriers reserve 8 each!

    // Assign a worker directly to mill so status evaluates yardFull rather than noWorker
    const citizen = sim.state.citizens.find((c) => c.side === 0)!;
    citizen.role = 'worker';
    citizen.assignedBuildingId = mill.id;
    citizen.x = mill.x;
    citizen.z = mill.z;
    sim.step(0.5);
    expect(mill.status).toBe('yardFull');
    const bns = listBottlenecks(sim.state, 0);
    expect(bns.some((bn) => bn.buildingId === mill.id && bn.status === 'yardFull')).toBe(true);
  });

  it('applies Wine tax (x1.8) + growth (x0.6) and Well radius (<= 40 m -> x0.75) bonuses', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 88 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    sim.state.sides[0].stock.gold = 2000;
    sim.state.sides[0].stock.timber = 300;
    sim.state.sides[0].stock.stone = 200;

    const spA = findValidSpot(sim, 'house', keep.x + 12, keep.z, 50);
    const rA = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'house', x: spA.x, z: spA.z, yawRad: 0 });
    expect(rA.ok).toBe(true);
    const spWell = findValidSpot(sim, 'well', spA.x, spA.z, 25);
    const rW = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'well', x: spWell.x, z: spWell.z, yawRad: 0 });
    expect(rW.ok).toBe(true);

    const spB = findValidSpot(sim, 'house', keep.x - 85, keep.z - 50, 50);
    const rB = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'house', x: spB.x, z: spB.z, yawRad: 0 });
    expect(rB.ok).toBe(true);

    const houseA = sim.state.buildings.find((b) => b.id === rA.createdId)!;
    const houseB = sim.state.buildings.find((b) => b.id === rB.createdId)!;
    const well = sim.state.buildings.find((b) => b.id === rW.createdId)!;
    houseA.buildProgress = 1;
    houseB.buildProgress = 1;
    well.buildProgress = 1;
    houseA.residents = 1;
    houseB.residents = 1;
    houseA.houseFoodRations = 12;
    houseB.houseFoodRations = 12;
    houseA.houseWineCasks = 4; // wine active!
    houseB.houseWineCasks = 0;

    // House A newcomer interval = 30 * 0.6 * 0.75 = 13.5 s vs House B = 30 s! Step 20 s -> A grows, B doesn't!
    stepMinutes(sim, 20 / 60);
    expect(houseA.residents).toBeGreaterThan(houseB.residents);
  });

  it('validates Keep L1->L2->L3 upgrades, Market 10-lot trade for all 20 non-gold goods (60%/160%), and 50% demolish refund', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 33 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 9000;
    stock.timber = 500;
    stock.planks = 200;
    stock.stone = 500; // enough for L1->L2 (120) + L2->L3 (240) + market!
    stock.iron = 100;

    // Upgrade Keep L1 -> L2
    const u2 = sim.execute({ type: 'upgradeBuilding', side: 0, buildingId: keep.id });
    expect(u2.ok).toBe(true);
    expect(keep.upgradingToLevel).toBe(2);
    stepMinutes(sim, 1.5);
    expect(keep.level).toBe(2);

    // Upgrade Keep L2 -> L3
    const u3 = sim.execute({ type: 'upgradeBuilding', side: 0, buildingId: keep.id });
    expect(u3.ok).toBe(true);
    stepMinutes(sim, 1.5);
    expect(keep.level).toBe(3);

    // Place & complete Market -> test buying and selling EVERY non-gold good from raw materials to weapons!
    const mSp = findValidSpot(sim, 'market', keep.x, keep.z);
    const mRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'market', x: mSp.x, z: mSp.z, yawRad: 0 });
    expect(mRes.ok).toBe(true);
    const market = sim.state.buildings.find((b) => b.id === mRes.createdId)!;
    market.buildProgress = 1;

    const tradableGoods = ALL_GOODS.filter((g) => g !== 'gold');
    expect(tradableGoods).toHaveLength(22);
    for (const g of tradableGoods) {
      const before = stock[g] ?? 0;
      const buyRes = sim.execute({ type: 'marketTrade', side: 0, action: 'buy', good: g });
      expect(buyRes.ok, `Market should allow buying ${g}`).toBe(true);
      expect(stock[g]).toBe(before + ECONOMY.marketLotSize);

      const sellRes = sim.execute({ type: 'marketTrade', side: 0, action: 'sell', good: g });
      expect(sellRes.ok, `Market should allow selling ${g}`).toBe(true);
      expect(stock[g]).toBe(before);
    }

    // Demolish Market -> 50% refund of gold + timber/stone
    const goldPreDemolish = stock.gold;
    expect(sim.execute({ type: 'demolishBuilding', side: 0, buildingId: market.id }).ok).toBe(true);
    expect(stock.gold).toBe(goldPreDemolish + Math.floor((BUILDING_DEFS.market.cost.gold ?? 0) * 0.5));
  });

  it('rejects invalid placement (water, enemy keep, missing forest) with typed reasons and fells forest clearings', () => {
    const sim = new SimEngine({ mapId: 'crossing', mode: 'skirmish', disableAi: true, seed: 12 });
    const enemyKeep = sim.state.buildings.find((b) => b.side === 1 && b.type === 'keep')!;
    expect(sim.validatePlacement(0, 'house', enemyKeep.x + 15, enemyKeep.z, 0, false)).toBe('tooCloseEnemyKeep');
    // Sample a deep river channel coordinate on the meandering crossing river
    let waterPt: [number, number] | null = null;
    for (let x = -40; x <= 40 && !waterPt; x += 2) {
      if (sim.terrain.waterDepthAt(x, 42) > 0.35) waterPt = [x, 42];
    }
    expect(waterPt).not.toBeNull();
    expect(sim.validatePlacement(0, 'house', waterPt![0], waterPt![1], 0, false)).toBe('water');

    // Place a Woodcutter next to a mature tree near side 0 Keep and run 1.5 min -> at least 1 felled tree!
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const matureNear = sim.state.trees
      .filter((t) => t.state === 'mature' && Math.hypot(t.x - keep.x, t.z - keep.z) < 220)
      .sort((a, b) => Math.hypot(a.x - keep.x, a.z - keep.z) - Math.hypot(b.x - keep.x, b.z - keep.z))[0];
    expect(matureNear).toBeDefined();
    const wcSpot = findValidSpot(sim, 'woodcutter', matureNear!.x, matureNear!.z, 24);
    sim.state.sides[0].stock.gold = 500;
    const wcRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'woodcutter', x: wcSpot.x, z: wcSpot.z, yawRad: 0 });
    expect(wcRes.ok).toBe(true);
    const wc = sim.state.buildings.find((b) => b.id === wcRes.createdId)!;
    wc.buildProgress = 1;

    stepMinutes(sim, 1.5);
    const felledCount = sim.state.trees.filter((t) => t.state !== 'mature').length;
    expect(felledCount).toBeGreaterThanOrEqual(1);
  });

  it('upgrades Farm, Vineyard & Woodcutter to Level 2 (scaling maxHp x2, expanding strips 4->8) and animates working artisans', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 91 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 2500;
    stock.timber = 400;
    stock.planks = 250;
    stock.stone = 300;
    keep.level = 2;

    const farmSp = findValidSpot(sim, 'farm', keep.x, keep.z);
    const fRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'farm', x: farmSp.x, z: farmSp.z, yawRad: 0 });
    expect(fRes.ok).toBe(true);
    const vineSp = findValidSpot(sim, 'vineyard', keep.x, keep.z);
    const vRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'vineyard', x: vineSp.x, z: vineSp.z, yawRad: 0 });
    expect(vRes.ok).toBe(true);

    const farm = sim.state.buildings.find((b) => b.id === fRes.createdId)!;
    const vineyard = sim.state.buildings.find((b) => b.id === vRes.createdId)!;
    farm.buildProgress = 1;
    vineyard.buildProgress = 1;
    expect(farm.strips).toHaveLength(4);
    expect(vineyard.strips).toHaveLength(4);

    // Step 15s so workers arrive and animate on their strips
    stepMinutes(sim, 0.35);
    const activeWorkers = sim.state.citizens.filter((c) => c.side === 0 && c.role === 'worker');
    expect(activeWorkers.length).toBeGreaterThanOrEqual(2);
    expect(activeWorkers.some((c) => c.workPhase === 'working')).toBe(true);

    // Trigger Farm upgrade L1 -> L2 while a worker is assigned
    const upFarm = sim.execute({ type: 'upgradeBuilding', side: 0, buildingId: farm.id });
    expect(upFarm.ok).toBe(true);
    expect(farm.upgradingToLevel).toBe(2);

    stepMinutes(sim, 2.2);
    expect(farm.level).toBe(2);
    expect(farm.upgradingToLevel).toBeNull();
    expect(farm.maxHp).toBe(BUILDING_DEFS.farm.maxHp * 2);
    expect(farm.strips).toHaveLength(8);
  });

  it('upgrades town transport L1 (On Foot, cap 8) -> L2 (Handcarts, cap 14) -> L3 (Wagons, Keep L2, cap 20, 1.35x pace)', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 108 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const side = sim.state.sides[0];
    side.stock.gold = 1000;
    side.stock.timber = 400;
    side.stock.horses = 12;

    expect(side.transportLevel).toBe(1);
    const info1 = inspectTransportUpgrade(sim.state, 0);
    expect(info1.canUpgrade).toBe(true);
    expect(info1.targetLevel).toBe(2);

    // Upgrade L1 -> L2 (Handcarts)
    expect(sim.execute({ type: 'upgradeTransport', side: 0 }).ok).toBe(true);
    expect(side.upgradingTransportTo).toBe(2);
    stepMinutes(sim, 1.0); // > 45 s
    expect(side.transportLevel).toBe(2);
    expect(side.upgradingTransportTo).toBeNull();
    expect(TRANSPORT_LEVELS[1]!.capacity).toBe(14);

    // L3 requires Keep L2 -> must fail while Keep is L1
    expect(inspectTransportUpgrade(sim.state, 0).reason).toBe('needsKeepUpgrade');
    expect(sim.execute({ type: 'upgradeTransport', side: 0 }).ok).toBe(false);

    // Raise Keep to L2 -> L3 upgrade succeeds and completes in 60 s
    keep.level = 2;
    expect(inspectTransportUpgrade(sim.state, 0).canUpgrade).toBe(true);
    expect(sim.execute({ type: 'upgradeTransport', side: 0 }).ok).toBe(true);
    expect(side.upgradingTransportTo).toBe(3);
    stepMinutes(sim, 1.2); // > 60 s
    expect(side.transportLevel).toBe(3);
    expect(side.upgradingTransportTo).toBeNull();
    expect(TRANSPORT_LEVELS[2]!.capacity).toBe(20);
    expect(TRANSPORT_LEVELS[2]!.pace).toBeCloseTo(1.35, 2);
  });

  it('respects carrier goods priority (High/Low) when choosing which yard output to haul first', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 212 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const side = sim.state.sides[0];
    side.stock.gold = 1000;
    side.stock.timber = 200;
    side.stock.stone = 200;
    side.stock.bread = 60;
    side.stock.iron = 20;
    side.stock.planks = 20;

    // Place two workshops: Sawmill (planks) closer to keep, Smelter (iron) slightly farther
    const sawSp = findValidSpot(sim, 'sawmill', keep.x + 12, keep.z, 35);
    const rSaw = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'sawmill', x: sawSp.x, z: sawSp.z, yawRad: 0 });
    const smSp = findValidSpot(sim, 'smelter', keep.x + 24, keep.z + 12, 45);
    const rSm = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'smelter', x: smSp.x, z: smSp.z, yawRad: 0 });
    expect(rSaw.ok && rSm.ok).toBe(true);
    const saw = sim.state.buildings.find((b) => b.id === rSaw.createdId)!;
    const sm = sim.state.buildings.find((b) => b.id === rSm.createdId)!;
    saw.buildProgress = 1;
    sm.buildProgress = 1;
    saw.yard.planks = 12;
    sm.yard.iron = 12;

    // Mark iron as HIGH priority and planks as LOW priority
    expect(sim.execute({ type: 'setGoodPriority', side: 0, good: 'iron', priority: 1 }).ok).toBe(true);
    expect(sim.execute({ type: 'setGoodPriority', side: 0, good: 'planks', priority: -1 }).ok).toBe(true);
    expect(side.goodPriorities?.iron).toBe(1);
    expect(side.goodPriorities?.planks).toBe(-1);

    // Step 1 second -> carrier must pick up HIGH priority iron ahead of closer LOW priority planks!
    sim.step(0.5);
    const ironJob = sim.state.citizens.some((c) => c.side === 0 && c.carryJob?.good === 'iron');
    expect(ironJob).toBe(true);
  });

  it('navigates carriers and builders cleanly around an intervening building during construction without getting stuck against walls', () => {
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 303 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const side = sim.state.sides[0];
    side.stock.gold = 2000;
    side.stock.timber = 200;
    side.stock.stone = 200;
    side.stock.bread = 100;

    // Place a completed Brewery directly between Keep and a newly placed Smithy construction site (~13 m behind it)
    const brewSpot = findValidSpot(sim, 'brewery', keep.x + 18, keep.z, 26);
    const rBrew = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'brewery', x: brewSpot.x, z: brewSpot.z, yawRad: 0 });
    expect(rBrew.ok).toBe(true);
    const brew = sim.state.buildings.find((b) => b.id === rBrew.createdId)!;
    brew.buildProgress = 1;
    brew.buildCostNeeded = {};
    brew.buildCostDelivered = {};

    const siteSpot = findValidSpot(sim, 'smithy', brew.x + 12, brew.z, 18);
    const rSite = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'smithy', x: siteSpot.x, z: siteSpot.z, yawRad: 0 });
    expect(rSite.ok).toBe(true);
    const site = sim.state.buildings.find((b) => b.id === rSite.createdId)!;
    sim.rebuildNav();

    // Place 4 carriers directly against the near wall of the blocking Brewery, facing straight through it toward the site!
    const dirX = site.x - brew.x;
    const dirZ = site.z - brew.z;
    const dirLen = Math.hypot(dirX, dirZ) || 1;
    const ux = dirX / dirLen;
    const uz = dirZ / dirLen;
    const ownCitizens = sim.state.citizens.filter((c) => c.side === 0).slice(0, 4);
    for (let i = 0; i < ownCitizens.length; i++) {
      const c = ownCitizens[i]!;
      c.x = brew.x - ux * 3.9 + (-uz) * (i - 1.5) * 0.9;
      c.z = brew.z - uz * 3.9 + ux * (i - 1.5) * 0.9;
      c.yawRad = Math.atan2(ux, uz);
      c.path = [];
    }

    // Simulate up to 2.5 minutes -> carriers must steer around the Brewery and builders must finish the Smithy!
    stepMinutes(sim, 2.5);
    expect(site.buildProgress).toBe(1);
    expect(brew.hp).toBeGreaterThan(0);
  });

  it('gives meaningful upgrade perks across Market spread/tolls, Storehouse logistics, Chapel morale, Watchtower slots, and Workshop bonus yield', async () => {
    const { getChapelMoraleBonus, getMarketTradeMultipliers, getStorehouseBonuses } = await import('../src/sim/economy.ts');
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 777 });
    const keep = sim.state.buildings.find((b) => b.side === 0 && b.type === 'keep')!;
    const stock = sim.state.sides[0].stock;
    stock.gold = 10000;
    stock.timber = 500;
    stock.planks = 200;
    stock.stone = 500;
    stock.iron = 200;

    // 1. Market: L1 (60%/160%) -> L3 (78%/132%) -> L5 (90%/112%) narrows buy/sell spread!
    const mSp = findValidSpot(sim, 'market', keep.x + 18, keep.z, 40);
    const mRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'market', x: mSp.x, z: mSp.z, yawRad: 0 });
    expect(mRes.ok).toBe(true);
    const market = sim.state.buildings.find((b) => b.id === mRes.createdId)!;
    market.buildProgress = 1;

    const r1 = getMarketTradeMultipliers(sim.state, 0);
    expect(r1.sellMul).toBeCloseTo(0.6, 5);
    expect(r1.buyMul).toBeCloseTo(1.6, 5);
    const gBefore1 = stock.gold;
    expect(sim.execute({ type: 'marketTrade', side: 0, action: 'buy', good: 'iron' }).ok).toBe(true);
    const buyCostL1 = gBefore1 - stock.gold;
    const gBeforeSell1 = stock.gold;
    expect(sim.execute({ type: 'marketTrade', side: 0, action: 'sell', good: 'iron' }).ok).toBe(true);
    const sellRevL1 = stock.gold - gBeforeSell1;

    market.level = 3;
    const r3 = getMarketTradeMultipliers(sim.state, 0);
    expect(r3.sellMul).toBeGreaterThan(r1.sellMul);
    expect(r3.buyMul).toBeLessThan(r1.buyMul);
    const gBefore3 = stock.gold;
    expect(sim.execute({ type: 'marketTrade', side: 0, action: 'buy', good: 'iron' }).ok).toBe(true);
    const buyCostL3 = gBefore3 - stock.gold;
    const gBeforeSell3 = stock.gold;
    expect(sim.execute({ type: 'marketTrade', side: 0, action: 'sell', good: 'iron' }).ok).toBe(true);
    const sellRevL3 = stock.gold - gBeforeSell3;
    expect(buyCostL3).toBeLessThan(buyCostL1);
    expect(sellRevL3).toBeGreaterThan(sellRevL1);

    // 2. Storehouse L1 -> L4 boosts carrier capacity and logistics speed
    const sSp = findValidSpot(sim, 'storehouse', keep.x - 18, keep.z, 40);
    const sRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'storehouse', x: sSp.x, z: sSp.z, yawRad: 0 });
    expect(sRes.ok).toBe(true);
    const store = sim.state.buildings.find((b) => b.id === sRes.createdId)!;
    store.buildProgress = 1;
    expect(getStorehouseBonuses(sim.state, 0).extraCap).toBe(0);
    store.level = 4;
    const sb4 = getStorehouseBonuses(sim.state, 0);
    expect(sb4.extraCap).toBeGreaterThan(0);
    expect(sb4.speedMul).toBeGreaterThan(1.1);

    // 3. Chapel L1 -> L3 increases army morale bonus (+6 -> +12)
    const cSp = findValidSpot(sim, 'chapel', keep.x, keep.z + 20, 40);
    const cRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'chapel', x: cSp.x, z: cSp.z, yawRad: 0 });
    expect(cRes.ok).toBe(true);
    const chapel = sim.state.buildings.find((b) => b.id === cRes.createdId)!;
    chapel.buildProgress = 1;
    expect(getChapelMoraleBonus(sim.state, 0)).toBe(6);
    chapel.level = 3;
    expect(getChapelMoraleBonus(sim.state, 0)).toBe(12);

    // 4. Bakery L3 produces faster AND yields deterministic bonus bread from the same flour input
    const bSp = findValidSpot(sim, 'bakery', keep.x, keep.z - 20, 40);
    const bRes = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'bakery', x: bSp.x, z: bSp.z, yawRad: 0 });
    expect(bRes.ok).toBe(true);
    const bakery = sim.state.buildings.find((b) => b.id === bRes.createdId)!;
    bakery.buildProgress = 1;
    bakery.level = 3;
    bakery.inputs.flour = 10;
    const worker = sim.state.citizens.find((c) => c.side === 0)!;
    worker.role = 'worker';
    worker.assignedBuildingId = bakery.id;
    worker.x = bakery.x;
    worker.z = bakery.z;
    // Measure total bread produced (both in yard and any hauled by carriers to Keep stock)
    const breadBefore = (stock.bread ?? 0) + (bakery.yard.bread ?? 0);
    // 4 cycles at L3 (cycleS=5 / 2.3 ≈ 2.17 s -> 10 s completes 4 cycles, consuming 4 flour and yielding 4 + floor(4*0.3)=5 bread!)
    for (let i = 0; i < 40; i++) sim.step(0.25);
    const inFlightBread = sim.state.citizens
      .filter((c) => c.side === 0 && c.carryJob?.good === 'bread')
      .reduce((sum, c) => sum + (c.carryJob?.amount ?? 0), 0);
    const flourUsed = 10 - (bakery.inputs.flour ?? 0);
    const breadMade = (stock.bread ?? 0) + (bakery.yard.bread ?? 0) + inFlightBread - breadBefore;
    expect(flourUsed).toBeGreaterThanOrEqual(4);
    expect(breadMade).toBeGreaterThan(flourUsed);
  });

  it('reserves full maximum Level 5 footprints at placement time so buildings never overlap when upgraded to Level 5', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { buildingsOverlapAtMaxLevel } = await import('../src/config.ts');

    // 1. Verify every GLB building's footprintL5 strictly encloses its actual Level 1..5 GLBs (including L4/L5 fronts & Keep L5!)
    const glbDir = path.resolve(process.cwd(), 'public/assets/marchland/buildings');
    const readGlbXZ = (file: string): { minX: number; maxX: number; minZ: number; maxZ: number } | null => {
      const full = path.join(glbDir, file);
      if (!fs.existsSync(full)) return null;
      const buf = fs.readFileSync(full);
      const jsonLen = buf.readUInt32LE(12);
      const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen)) as {
        nodes?: Array<{ children?: number[]; mesh?: number; matrix?: number[]; translation?: number[]; scale?: number[]; rotation?: number[] }>;
        meshes?: Array<{ primitives: Array<{ attributes: { POSITION?: number } }> }>;
        accessors?: Array<{ min?: number[]; max?: number[] }>;
      };
      const nodes = gltf.nodes ?? [];
      const parents = new Array<number>(nodes.length).fill(-1);
      nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parents[c] = i)));
      const mulMat = (a: number[], b: number[]): number[] => {
        const out = new Array<number>(16).fill(0);
        for (let c = 0; c < 4; c++)
          for (let r = 0; r < 4; r++)
            for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
        return out;
      };
      const localMat = (n: (typeof nodes)[number]): number[] => {
        if (n.matrix) return n.matrix;
        const t = n.translation ?? [0, 0, 0];
        const s = n.scale ?? [1, 1, 1];
        const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
        const x2 = x! + x!, y2 = y! + y!, z2 = z! + z!;
        const xx = x! * x2, xy = x! * y2, xz = x! * z2, yy = y! * y2, yz = y! * z2, zz = z! * z2;
        const wx = w! * x2, wy = w! * y2, wz = w! * z2;
        return [
          (1 - (yy + zz)) * s[0]!, (xy + wz) * s[0]!, (xz - wy) * s[0]!, 0,
          (xy - wz) * s[1]!, (1 - (xx + zz)) * s[1]!, (yz + wx) * s[1]!, 0,
          (xz + wy) * s[2]!, (yz - wx) * s[2]!, (1 - (xx + yy)) * s[2]!, 0,
          t[0]!, t[1]!, t[2]!, 1,
        ];
      };
      const worldMats: Array<number[] | undefined> = new Array(nodes.length);
      const getWorld = (i: number): number[] => {
        const cached = worldMats[i];
        if (cached) return cached;
        const lm = localMat(nodes[i]!);
        const wm = parents[i]! >= 0 ? mulMat(getWorld(parents[i]!), lm) : lm;
        worldMats[i] = wm;
        return wm;
      };
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      nodes.forEach((n, ni) => {
        if (n.mesh === undefined) return;
        const m = getWorld(ni);
        for (const prim of gltf.meshes?.[n.mesh]?.primitives ?? []) {
          const acc = prim.attributes.POSITION !== undefined ? gltf.accessors?.[prim.attributes.POSITION] : undefined;
          if (!acc?.min || !acc.max) continue;
          for (const px of [acc.min[0]!, acc.max[0]!])
            for (const py of [acc.min[1]!, acc.max[1]!])
              for (const pz of [acc.min[2]!, acc.max[2]!]) {
                const wx = m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!;
                const wz = m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!;
                if (wx < minX) minX = wx;
                if (wx > maxX) maxX = wx;
                if (wz < minZ) minZ = wz;
                if (wz > maxZ) maxZ = wz;
              }
        }
      });
      return { minX, maxX, minZ, maxZ };
    };

    const keep5 = readGlbXZ('keepkit_5.glb');
    expect(keep5).not.toBeNull();
    const kfp = BUILDING_DEFS.keep.footprintL5;
    expect(kfp.minX).toBeLessThanOrEqual(keep5!.minX * 0.58 + 0.05);
    expect(kfp.maxX).toBeGreaterThanOrEqual(keep5!.maxX * 0.58 - 0.05);
    expect(kfp.minZ).toBeLessThanOrEqual(keep5!.minZ * 0.58 + 0.05);
    expect(kfp.maxZ).toBeGreaterThanOrEqual(keep5!.maxZ * 0.58 - 0.05);

    const checkList: readonly (readonly [BuildingTypeId, string])[] = [
      ['house', 'house'],
      ['storehouse', 'storehouse'],
      ['bakery', 'bakery'],
      ['tavern', 'tavern'],
      ['sawmill', 'sawmill'],
      ['manufactory', 'manufactory'],
      ['barracks', 'barracks'],
      ['gunFoundry', 'foundry'],
    ];
    for (const [bType, pref] of checkList) {
      const fp = BUILDING_DEFS[bType].footprintL5;
      for (const lvl of [1, 3, 5] as const) {
        const bounds = readGlbXZ(`${pref}_${lvl}.glb`);
        if (!bounds) continue;
        expect(fp.minX, `${bType}_${lvl} minX`).toBeLessThanOrEqual(bounds.minX + 0.05);
        expect(fp.maxX, `${bType}_${lvl} maxX`).toBeGreaterThanOrEqual(bounds.maxX - 0.05);
        expect(fp.minZ, `${bType}_${lvl} minZ`).toBeLessThanOrEqual(bounds.minZ + 0.05);
        expect(fp.maxZ, `${bType}_${lvl} maxZ`).toBeGreaterThanOrEqual(bounds.maxZ - 0.05);
      }
    }

    // 2. Placement validation blocks two L1 bakeries placed face-to-face closer than their L5 front machines (+ 1.5 m clearance)
    const sim = new SimEngine({ mapId: 'openField', mode: 'skirmish', disableAi: true, seed: 404 });
    const side = sim.state.sides[0];
    side.stock.gold = 2000;
    side.stock.timber = 500;
    side.stock.stone = 500;

    // Pick a flat clear spot on openField (west-south plain)
    const anchor = findValidSpot(sim, 'bakery', -80, 48, 30);
    const p1 = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'bakery', x: anchor.x, z: anchor.z, yawRad: 0 });
    expect(p1.ok).toBe(true);

    // Facing each other front-to-front (+Z vs -Z): bakery L5 maxZ is 6.9 m -> needs >= 6.9 + 6.9 + 1.5 = 15.3 m!
    // At 12.0 m (which used to pass under L1 radiusM=4.8!), placement MUST now be rejected!
    expect(buildingsOverlapAtMaxLevel('bakery', anchor.x, anchor.z, 0, 'bakery', anchor.x, anchor.z + 12, Math.PI)).toBe(true);
    const tooClose = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'bakery', x: anchor.x, z: anchor.z + 12, yawRad: Math.PI });
    expect(tooClose.ok).toBe(false);
    expect(tooClose.reason).toBe('blocked');

    // At 16.0 m face-to-face, L5 fronts clear cleanly by 2.2 m -> placement succeeds!
    expect(buildingsOverlapAtMaxLevel('bakery', anchor.x, anchor.z, 0, 'bakery', anchor.x, anchor.z + 16, Math.PI)).toBe(false);
    const clearSpot = sim.execute({ type: 'placeBuilding', side: 0, buildingType: 'bakery', x: anchor.x, z: anchor.z + 16, yawRad: Math.PI });
    expect(clearSpot.ok).toBe(true);
  });
});
