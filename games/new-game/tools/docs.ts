// Auto-generates reference documentation directly from `src/config.ts` so docs never drift from gameplay rules:
//   - docs/BUILDINGS.md  (English — all 36 buildings, Keep L1-L5, L1-L5 upgrade perks, streets & dirt tracks)
//   - docs/ECONOMY.md    (Polish  — people, transport L1-L3, logistics, food/wine, streets/tracks, L1-L5 scaling)
//   - docs/UNITS.md      (Polish  — all 20 units across 3 Ages, shooters, field artillery, refit paths & counters)
//   - docs/RULES.md      (Polish  — every rule with its numbers, text in tools/rulesDoc.ts)
//
// Run `npm run docs` (tools/write-docs.ts) after any change to `src/config.ts`.
// `tests/docs.test.ts` fails if any generated document on disk differs from what this module produces.

import {
  ALL_GOODS,
  ALL_UNIT_TYPES,
  ARMY_CAPTAIN,
  BUILDING_DEFS,
  COMBAT,
  ECONOMY,
  FOOD_RATIONS_PER_UNIT,
  GREAT,
  GUNS,
  MAX_BUILDING_LEVEL,
  MEDIEVAL_MAX_LEVEL,
  TRANSPORT_LEVELS,
  UNIT_DEFS,
  type BuildingTypeId,
  type GoodId,
  type ResourceMap,
  type UnitTypeId,
} from '../src/config.ts';
import { rulesDoc } from './rulesDoc.ts';

const GOOD_EN: Record<GoodId, string> = {
  gold: 'gold',
  timber: 'timber',
  planks: 'planks',
  stone: 'stone',
  grain: 'grain',
  flour: 'flour',
  bread: 'bread',
  fish: 'fish',
  meat: 'meat',
  sausages: 'sausages',
  hides: 'hides',
  grapes: 'grapes',
  wine: 'wine',
  ale: 'ale',
  ironOre: 'iron ore',
  iron: 'iron',
  weapons: 'weapons',
  leatherArmour: 'leather armour',
  mail: 'mail',
  bows: 'bows',
  horses: 'horses',
  muskets: 'muskets',
  powder: 'powder',
};

const GOOD_PL: Record<GoodId, string> = {
  gold: 'złoto',
  timber: 'drewno',
  planks: 'deski',
  stone: 'kamień',
  grain: 'zboże',
  flour: 'mąka',
  bread: 'chleb',
  fish: 'ryby',
  meat: 'mięso',
  sausages: 'kiełbasy',
  hides: 'skóry',
  grapes: 'winogrona',
  wine: 'wino',
  ale: 'piwo',
  ironOre: 'ruda żelaza',
  iron: 'żelazo',
  weapons: 'broń',
  leatherArmour: 'zbroja skórzana',
  mail: 'kolczuga',
  bows: 'łuk',
  horses: 'koń',
  muskets: 'muszkiety',
  powder: 'proch',
};

function fmtCost(map: ResourceMap, names: Record<GoodId, string>, skipGold = false): string {
  const parts = ALL_GOODS.filter((g) => !(skipGold && g === 'gold') && (map[g] ?? 0) > 0).map(
    (g) => `${Math.round(map[g]!)} ${names[g]}`,
  );
  return parts.length > 0 ? parts.join(', ') : '—';
}

function pct(v: number): string {
  return `${Math.round(v * 100)} %`;
}

function fixed(n: number, digits = 1): string {
  return Number(n.toFixed(digits)).toString();
}

const DOC_BUILDINGS: readonly BuildingTypeId[] = [
  'house',
  'storehouse',
  'market',
  'tavern',
  'chapel',
  'well',
  'cathedral',
  'townHall',
  'manufactory',
  'woodcutter',
  'sawmill',
  'forester',
  'hunter',
  'quarry',
  'farm',
  'fisher',
  'windmill',
  'bakery',
  'brewery',
  'pigFarm',
  'butcher',
  'vineyard',
  'winery',
  'tannery',
  'ironMine',
  'smelter',
  'smithy',
  'armourer',
  'fletcher',
  'stable',
  'gunsmith',
  'powderMill',
  'barracks',
  'gunFoundry',
  'watchtower',
];

const BUILDING_EN: Record<BuildingTypeId, { name: string; role: string }> = {
  keep: { name: 'Keep', role: 'The heart of the town: storehouse, first household, passive tax, and last defence.' },
  house: {
    name: 'House',
    role: `Homes for townspeople (${ECONOMY.houseCapacityByLevel.join(' / ')} residents across levels 1–${MAX_BUILDING_LEVEL}). Higher levels raise household tax (×${ECONOMY.houseTaxMulByLevel.join(' / ×')}); fed residents pay tax and attract newcomers.`,
  },
  storehouse: {
    name: 'Storehouse',
    role: `A regional warehouse that shortens carrier walks and upgrades town logistics: +${ECONOMY.storehouseCarrierBonusByLevel.join(' / +')} carrier capacity and ×${ECONOMY.storehouseSpeedMulByLevel.join(' / ×')} carrier speed/handling (levels 1–${MAX_BUILDING_LEVEL}, best active storehouse counts).`,
  },
  market: {
    name: 'Market',
    role: `Trades lots of ${ECONOMY.marketLotSize} goods with passing merchants. Higher levels narrow the buy/sell spread (sell ${ECONOMY.marketSellMulByLevel.map(pct).join(' / ')}, buy ${ECONOMY.marketBuyMulByLevel.map(pct).join(' / ')}) and add passive stall toll income (${ECONOMY.marketTollPerMinByLevel.join(' / ')} gold/min).`,
  },
  tavern: { name: 'Tavern', role: 'Draws ale brewed from grain and sells it for steady gold income alongside town taxes.' },
  chapel: {
    name: 'Chapel',
    role: `Raises morale for every friendly regiment (+${ECONOMY.chapelMoraleByLevel.join(' / +')} morale across levels 1–${MAX_BUILDING_LEVEL}; best active chapel counts).`,
  },
  well: {
    name: 'Well',
    role: `Accelerates newcomer arrival in nearby houses: coverage ${ECONOMY.wellRadiusByLevel.join(' / ')} m and growth interval ×${ECONOMY.wellGrowthMulByLevel.join(' / ×')} across levels 1–${MAX_BUILDING_LEVEL}.`,
  },
  cathedral: {
    name: 'Cathedral',
    role: `Era 1 Great Building (Keep L3, unique): +${GREAT.cathedralMorale} morale to every regiment and ${pct(1 - GREAT.cathedralGrowthMultiplier)} faster house growth.`,
  },
  townHall: {
    name: 'Town Hall',
    role: `Era 2 Great Building (Keep L4, unique): +${pct(GREAT.townHallGoldMultiplier - 1)} gold income from town taxes and Keep revenue.`,
  },
  manufactory: {
    name: 'Manufactory',
    role: `Era 3 Great Building (Keep L5, unique): +${pct(GREAT.manufactoryWorkSpeedMultiplier - 1)} production speed across every workshop.`,
  },
  woodcutter: {
    name: "Woodcutter's Lodge",
    role: `Fells mature trees for timber (${ECONOMY.woodcutterTimberByLevel.join(' / ')} timber/trip within ${ECONOMY.woodcutterFellRadiusByLevel.join(' / ')} m across levels 1–${MAX_BUILDING_LEVEL}).`,
  },
  sawmill: { name: 'Sawmill', role: 'Saws logs into planks (2 timber → 2 planks), required for Keep L4–L5, Great Buildings, and Era 2–3 upgrades.' },
  forester: {
    name: "Forester's Hut",
    role: `Replants felled stumps and speeds sapling regrowth (×${ECONOMY.foresterRegrowMulByLevel.join(' / ×')} within ${ECONOMY.foresterRadiusByLevel.join(' / ')} m across levels 1–${MAX_BUILDING_LEVEL}).`,
  },
  hunter: { name: "Hunter's Lodge", role: 'Stalks forest game for meat and hides before pig farms are established.' },
  quarry: { name: 'Quarry', role: 'Cuts stone from rock outcrops for workshops, roads, walls, gates, mortars, and blackpowder.' },
  farm: {
    name: 'Farm',
    role: `Cultivates rear field strips (${ECONOMY.farmStripsByLevel.join(' / ')} strips, ${ECONOMY.farmGrainByLevel.join(' / ')} grain/harvest, crop growth ×${ECONOMY.cropGrowSpeedByLevel.join(' / ×')} across levels 1–${MAX_BUILDING_LEVEL}).`,
  },
  fisher: {
    name: "Fisher's Hut",
    role: `Catches fish along lakeshores (${ECONOMY.fisherFishByLevel.join(' / ')} fish/trip across levels 1–${MAX_BUILDING_LEVEL}) requiring no mill or bakery.`,
  },
  windmill: { name: 'Windmill', role: 'Grinds grain into flour for bakeries.' },
  bakery: { name: 'Bakery', role: 'Bakes flour into bread, the staple ration of town and army.' },
  brewery: { name: 'Brewery', role: 'Brews grain into ale for taverns.' },
  pigFarm: { name: 'Pig Farm', role: 'Fattens pigs on grain, producing meat for butchers and hides for tanneries.' },
  butcher: { name: 'Butcher', role: 'Turns meat into sausages (each sausage supplies 2 food rations).' },
  vineyard: {
    name: 'Vineyard',
    role: `Plants perennial vine strips behind the press-house (${ECONOMY.farmStripsByLevel.join(' / ')} strips, ${ECONOMY.vineyardGrapesByLevel.join(' / ')} grapes/harvest across levels 1–${MAX_BUILDING_LEVEL}).`,
  },
  winery: { name: 'Winery', role: 'Presses grapes into wine; houses stocked with wine pay ×1.8 tax and grow in 60 % time.' },
  tannery: { name: 'Tannery', role: 'Tans hides into leather armour (order-regulated workshop for the player).' },
  ironMine: { name: 'Iron Mine', role: 'Extracts iron ore from ore outcrops anywhere on the map.' },
  smelter: { name: 'Smelter', role: 'Smelts iron ore with timber charcoal into iron bars.' },
  smithy: { name: 'Smithy', role: 'Forges melee weapons from iron and timber (order-regulated for the player).' },
  armourer: { name: 'Armourer', role: 'Produces heavy mail armour from iron for swordsmen, landsknechts, knights, and cuirassiers (order-regulated).' },
  fletcher: { name: 'Fletcher', role: 'Crafts bows and crossbows from timber (order-regulated).' },
  stable: { name: 'Stable', role: 'Raises warhorses on grain for cavalry and gun teams (order-regulated).' },
  gunsmith: { name: 'Gunsmith', role: 'Era 2 workshop (Keep L4): bores barrels and stocks for muskets and rifles (order-regulated).' },
  powderMill: { name: 'Powder Mill', role: 'Era 2 workshop (Keep L4): grinds timber charcoal and saltpetre stone into blackpowder (order-regulated).' },
  barracks: {
    name: 'Barracks',
    role: `Trains and refits infantry, ranged, and cavalry regiments up to its level (1–${MAX_BUILDING_LEVEL}). Recruitment and refit speed scale ×${ECONOMY.recruitSpeedByLevel.join(' / ×')}.`,
  },
  gunFoundry: {
    name: 'Gun Foundry',
    role: `Casts artillery pieces: Cannon (L1), Mortar (L2), Falconets & Culverins (L4), Horse Guns & Field Guns (L5). Crew call-up scales ×${ECONOMY.recruitSpeedByLevel.join(' / ×')}.`,
  },
  watchtower: {
    name: 'Watchtower',
    role: `Garrisons up to ${ECONOMY.watchtowerGarrisonByLevel.join(' / ')} foot shooters of one kind, extending range by +${ECONOMY.watchtowerRangeBonusByLevel.join(' / +')} m and fire rate ×${ECONOMY.watchtowerFireRateByLevel.join(' / ×')} (levels 1–${MAX_BUILDING_LEVEL}). Sending another shooter type relieves the current garrison automatically.`,
  },
  gate: { name: 'Gate', role: '6 m passage through friendly walls; opens automatically for allies and blocks enemies.' },
  ruin: { name: 'Ruin', role: 'Collapsed structure that can be rebuilt at half price.' },
  campTent: { name: 'Camp Tent', role: 'Bandit or campaign encampment tent.' },
};

function terrainReqEn(id: BuildingTypeId): string {
  const def = BUILDING_DEFS[id];
  if (def.terrainReq === 'forest') return `within ${def.terrainReqDistM ?? 26} m of forest`;
  if (def.terrainReq === 'lake') return `within ${def.terrainReqDistM ?? 16} m of a lake`;
  if (def.terrainReq === 'stone') return `within ${def.terrainReqDistM ?? 15} m of a stone outcrop`;
  if (def.terrainReq === 'ore') return `within ${def.terrainReqDistM ?? 15} m of an ore outcrop`;
  if (def.terrainReq === 'openRear') return 'open ground behind it for field strips';
  return 'any level ground';
}

function makesEn(id: BuildingTypeId): string {
  const def = BUILDING_DEFS[id];
  if (id === 'house') {
    return `${ECONOMY.houseCapacityByLevel.join(' / ')} residents (L1–${MAX_BUILDING_LEVEL}); ${fixed(ECONOMY.taxPerFedPersonPerMin)} gold/min/resident`;
  }
  if (id === 'barracks') return 'regiments (see UNITS.md)';
  if (id === 'gunFoundry') return 'artillery batteries (see UNITS.md)';
  if (id === 'woodcutter') return `${ECONOMY.woodcutterTimberByLevel.join(' / ')} timber/trip (${ECONOMY.woodcutterChopS} s chop + walk)`;
  if (id === 'fisher') return `${ECONOMY.fisherFishByLevel.join(' / ')} fish/trip (${ECONOMY.fisherTripS} s + walk)`;
  if (id === 'farm') return `${ECONOMY.farmGrainByLevel.join(' / ')} grain/strip; ${ECONOMY.farmStripsByLevel.join(' / ')} strips, ${ECONOMY.farmGrowS} s grow`;
  if (id === 'vineyard') return `${ECONOMY.vineyardGrapesByLevel.join(' / ')} grapes/strip; ${ECONOMY.farmStripsByLevel.join(' / ')} strips, ${ECONOMY.vineyardGrowS} s grow`;
  if (id === 'market') return `10-lot trade (sell ${ECONOMY.marketSellMulByLevel.map(pct).join(' / ')}, buy ${ECONOMY.marketBuyMulByLevel.map(pct).join(' / ')})`;
  if (id === 'chapel') return `+${ECONOMY.chapelMoraleByLevel.join(' / +')} regiment morale`;
  if (id === 'well') return `${ECONOMY.wellRadiusByLevel.join(' / ')} m growth radius (×${ECONOMY.wellGrowthMulByLevel.join(' / ×')})`;
  if (id === 'watchtower') return `${ECONOMY.watchtowerGarrisonByLevel.join(' / ')} slots, +${ECONOMY.watchtowerRangeBonusByLevel.join(' / +')} m range`;
  if (id === 'storehouse') return `regional depot (+${ECONOMY.storehouseCarrierBonusByLevel.join(' / +')} cargo, ×${ECONOMY.storehouseSpeedMulByLevel.join(' / ×')} speed)`;
  if (id === 'cathedral') return `+${GREAT.cathedralMorale} morale, ×${GREAT.cathedralGrowthMultiplier} growth time`;
  if (id === 'townHall') return `×${GREAT.townHallGoldMultiplier} town gold income`;
  if (id === 'manufactory') return `×${GREAT.manufactoryWorkSpeedMultiplier} workshop speed`;
  if (!def.recipe) return '—';
  const ins = fmtCost(def.recipe.inputs, GOOD_EN);
  return `${ins === '—' ? '' : `${ins} → `}${fmtCost(def.recipe.outputs, GOOD_EN)} every ${fixed(def.recipe.cycleS)} s`;
}

const BRANCHES: readonly { name: string; pl: string; ids: readonly BuildingTypeId[] }[] = [
  { name: 'Living and the town', pl: 'Mieszkanie i miasto', ids: ['house', 'storehouse', 'market', 'tavern', 'chapel', 'well'] },
  { name: 'Building materials', pl: 'Budulec', ids: ['woodcutter', 'sawmill', 'forester', 'quarry'] },
  { name: 'Grain and bread', pl: 'Zboże i chleb', ids: ['farm', 'windmill', 'bakery', 'brewery'] },
  { name: 'Meat, sausage and hides', pl: 'Mięso, kiełbasy i skóry', ids: ['hunter', 'pigFarm', 'butcher'] },
  { name: 'Fish', pl: 'Ryby', ids: ['fisher'] },
  { name: 'Wine', pl: 'Wino', ids: ['vineyard', 'winery'] },
  { name: 'Iron, weapons and mail', pl: 'Żelazo, broń i kolczugi', ids: ['ironMine', 'smelter', 'smithy', 'armourer'] },
  { name: 'Leather armour and bows', pl: 'Zbroje skórzane i łuki', ids: ['tannery', 'fletcher'] },
  { name: 'Horses', pl: 'Konie', ids: ['stable'] },
  { name: 'Army and defence', pl: 'Wojsko i obrona', ids: ['barracks', 'gunFoundry', 'watchtower'] },
  { name: 'Firearms (Era 2)', pl: 'Broń palna (epoka 2)', ids: ['gunsmith', 'powderMill'] },
  { name: 'Great buildings (one per Era)', pl: 'Wielkie budowle (jedna na epokę)', ids: ['cathedral', 'townHall', 'manufactory'] },
];

export function buildingsDoc(): string {
  const rows = DOC_BUILDINGS.map((id, i) => {
    const def = BUILDING_DEFS[id];
    const en = BUILDING_EN[id];
    return `| ${i + 2} | **${en.name}** | ${fmtCost(def.cost, GOOD_EN)} | ${terrainReqEn(id)} | ${makesEn(id)} | ${def.workers > 0 ? def.workers : '—'} | ${def.maxHp} |`;
  });
  const roles = DOC_BUILDINGS.map((id) => `- **${BUILDING_EN[id].name}** — ${BUILDING_EN[id].role}`);
  const keepSummary = ECONOMY.keepLevels
    .map(
      (k) =>
        `Level ${k.level}: reach ${k.reachM} m (farms ${k.farmReachM} m), barracks up to L${k.maxBarracksLevel}, ${k.maxHp} HP, arrow every ${k.arrowIntervalS} s (${k.arrowRangeM} m, ${k.arrowDamage} dmg), ${ECONOMY.keepTaxPerMinByLevel[k.level - 1]} gold/min${k.level > 1 ? `; costs ${fmtCost(k.cost, GOOD_EN)} (${k.upgradeS} s)` : ''}`,
    )
    .join('. ');

  const branchLines: string[] = [];
  for (const br of BRANCHES) {
    branchLines.push(`### ${br.name} (${br.pl})`, '');
    for (const id of br.ids) {
      branchLines.push(`- **${BUILDING_EN[id].name}** — ${makesEn(id)}.`);
    }
    branchLines.push('');
  }

  return `# Marchland — buildings

*Generated by \`npm run docs\` from \`games/new-game/src/config.ts\`. Do not edit by hand: change the
config (or the text in \`games/new-game/tools/docs.ts\`) and regenerate.*

## 1. In the game now

| # | Building | Price (level 1) | Ground it needs | What it gives | Workers | Hit points |
|---|---|---|---|---|---|---|
| 1 | **Keep** | — (each side starts with one) | — | Town warehouse; ${ECONOMY.keepResidents} residents; ${ECONOMY.keepTaxPerMinByLevel.join(' / ')} gold/min; defensive archers (${ECONOMY.keepLevels[0].arrowRangeM}–${ECONOMY.keepLevels[4].arrowRangeM} m). ${ECONOMY.keepLevels.length} levels (3 Ages). Lose it and the game is lost | — | ${ECONOMY.keepLevels.map((k) => k.maxHp).join(' / ')} |
${rows.join('\n')}
| ${DOC_BUILDINGS.length + 2} | **Paved Road** | ${fixed(ECONOMY.roadStonePer10M)} stone per 10 m | own land, not water | People walk ${fixed(ECONOMY.roadSpeedMultiplier)}× faster and A* prefers it | — | — |
| ${DOC_BUILDINGS.length + 3} | **Dirt Track** | Free (auto-trodden for outlying buildings) | clear straight line ≤ 65 m to a paved road | Trodden earth trail (${fixed(ECONOMY.trackSpeedMultiplier)}× speed); automatically pruned if cut by a new building | — | — |
| ${DOC_BUILDINGS.length + 4} | **Gate** | ${fmtCost(ECONOMY.gateCost, GOOD_EN)} | own land, wall opening or open ground | ${fixed(ECONOMY.gateWidthM)} m opening: opens automatically for allies within ${ECONOMY.gateOpenRadiusM} m; blocks enemies like a wall | — | ${ECONOMY.gateHp} |
| ${DOC_BUILDINGS.length + 5} | **Wall** | ${ECONOMY.wallStonePer10M} stone per 10 m | ≥ ${ECONOMY.enemyKeepMinDistM} m from enemy keep, dry clear ground | Blocks both sides; ${ECONOMY.wallSegmentHp} HP per ${fixed(ECONOMY.wallSegmentLenM)} m segment | — | ${ECONOMY.wallSegmentHp} / 2 m |

What each is for:

- **Keep** — ${BUILDING_EN.keep.role}
${roles.join('\n')}
- **Paved Road** — Drawn point-to-point (or auto-planned intersection-to-intersection on the AI's chessboard street grid); deferred planned roads wait for stone without failing.
- **Dirt Track** — Free ${fixed(ECONOMY.trackSpeedMultiplier)}× country trail linking outlying farms, woodcutters, quarries, mines, and watchtowers straight to the nearest paved street.
- **Gate** — ${BUILDING_EN.gate.role}
- **Wall** — Continuous stone defence with smoothed diagonal axes; leave gaps or insert gates for friendly sorties.

Rules common to all buildings:

- **The keep's levels (3 Ages).** ${keepSummary}. Levels 4 and 5 open Era 2 (Early Modern) and Era 3 (19th Century).
- **Free placement.** Within ${ECONOMY.keepLevels[0].reachM}–${ECONOMY.keepLevels[4].reachM} m of own keep (farms/vineyards +60 m; +${ECONOMY.ownBuildingExtendM} m around own buildings; woodcutters, quarries, mines, and watchtowers anywhere on the map), ≥ ${ECONOMY.enemyKeepMinDistM} m from any enemy keep, max ground rise ${ECONOMY.maxGroundRiseM} m, ≥ ${ECONOMY.minBuildingClearanceM} m clear of buildings and field strips. Cap: ${ECONOMY.maxBuildingsPerSide} buildings per side.
- **Five meaningful levels.** Level ${MAX_BUILDING_LEVEL} is the top (above level ${MEDIEVAL_MAX_LEVEL}, a building cannot exceed its Keep's level). Upgrade cost multipliers: ×${ECONOMY.levelCostMul.join(' / ×')}; work speed multipliers: ×${ECONOMY.levelSpeedMul.join(' / ×')}; bonus output efficiency: +${ECONOMY.levelOutputBonus.map(pct).join(' / +')}; input buffer ${ECONOMY.workshopInputMaxByLevel.join(' / ')}; yard cap ${ECONOMY.workshopYardMaxByLevel.join(' / ')}. An upgrade takes ${ECONOMY.upgradeBuilderS} builder-seconds once materials are delivered.
- **Built by hand.** Gold is paid upfront; timber, planks, and stone are hauled by carriers, and up to ${ECONOMY.maxBuildersPerSite} builders raise the site in proportion to delivered materials.
- **Demolition** refunds ${pct(ECONOMY.demolishRefundFrac)} of base cost plus goods lying in the yard.

## 2. By branch

${branchLines.join('\n')}## 3. Production chains

\`\`\`
Farm ──grain──► Windmill ──flour──► Bakery ──bread──► houses, keep, army
     ├─grain──► Pig Farm ──meat──► Butcher ──sausages──► houses, keep, army
     │                   └─hides─► Tannery ──leather armour──► pikemen, archers, crossbowmen, light cav, musketeers, dragoons
     └─grain──► Stable ──horses──► cavalry & horse-drawn artillery
Fisher's Hut ──fish──► houses, keep, army
Vineyard ──grapes──► Winery ──wine──► houses (×${ECONOMY.wineTaxMultiplier} tax, ${pct(ECONOMY.wineGrowthMultiplier)} growth time)
Woodcutter ──timber──► buildings, Sawmill ──planks──► Keep L4–L5 & Great Buildings
           └─► Smithy, Fletcher, Gunsmith, Powder Mill, Militia, Artillery
Quarry ──stone──► buildings, paved roads, walls, gates, mortars, Powder Mill
Iron Mine ──ore──► Smelter (+ timber) ──iron──► Smithy (+ timber) ──weapons──► melee & cavalry regiments
                                        ├─► Armourer ──mail──► swordsmen, landsknechts, heavy cav, cuirassiers
                                        ├─► Gun Foundry (+ timber, stone, powder) ──► all 6 artillery types
                                        └─► Gunsmith (+ timber) ──muskets──► musketeers, dragoons, line infantry, riflemen
Powder Mill (2 timber + 1 stone) ──powder──► Era 2–3 firearm regiments & artillery
Fletcher ──bows──► archers, crossbowmen
\`\`\`
`;
}

export function economyDoc(): string {
  const transportLines = TRANSPORT_LEVELS.map(
    (t) =>
      `  - **Poziom ${t.level}** (${t.level === 1 ? 'pieszo' : t.level === 2 ? 'taczki' : 'wozy konne'}): udźwig ${t.capacity} szt., tempo ×${fixed(t.pace, 2)}${t.level > 1 ? ` (wymaga Zamku poz. ${t.keepLevel}, koszt: ${fmtCost(t.cost, GOOD_PL)}, ${t.seconds} s)` : ''}`,
  );
  return `# Marchland — ekonomia

*Plik generowany przez \`npm run docs\` z \`games/new-game/src/config.ts\`. Nie poprawiaj ręcznie:
zmień konfigurację (albo tekst w \`games/new-game/tools/docs.ts\`) i wygeneruj ponownie.*

## 1. Zasada

Miasto to ludzie, towary i drogi między nimi. Nic nie pojawia się w magazynie
samo: zboże trzeba zebrać z pola, przynieść do piekarni, upiec i roznieść po
domach. Im dłuższa droga, tym wolniej działa cały łańcuch — dlatego układ miasta,
ulice i składy są decyzją gracza, a nie ozdobą.

## 2. Ludzie

- Zamek ma własną załogę: ${ECONOMY.keepResidents} osób na start. Chata mieści ${ECONOMY.houseCapacityByLevel.join(' / ')} osób (poziomy 1–${MAX_BUILDING_LEVEL}), a wyższe poziomy podnoszą podatek (×${ECONOMY.houseTaxMulByLevel.join(' / ×')}).
- Najedzona chata z wolnym miejscem przyjmuje nowego mieszkańca co ${ECONOMY.newcomerIntervalS} s (studnia skraca ten czas do ×${ECONOMY.wellGrowthMulByLevel.join(' / ×')} w promieniu ${ECONOMY.wellRadiusByLevel.join(' / ')} m, a wino do ×${ECONOMY.wineGrowthMultiplier}).
- Role przydzielane co sekundę:
  1. **pracownik** — po jednym na czynny budynek produkcyjny (najbliższy wolny człowiek),
  2. **budowniczy** — ${pct(ECONOMY.builderShareOfFree)} wolnych rąk podczas budowy (maks. ${ECONOMY.maxBuildersPerSite} na plac),
  3. **tragarz** — wszyscy pozostali (miasto zawsze zachowuje co najmniej ${ECONOMY.minFreeCarriers} tragarzy),
  4. **rekrut** — wezwany do koszar lub ludwisarni.
- Podatek bazowy: ${fixed(ECONOMY.taxPerFedPersonPerMin)} zł/min od najedzonego mieszkańca; zamek daje ${ECONOMY.keepTaxPerMinByLevel.join(' / ')} zł/min (poziomy 1–${MAX_BUILDING_LEVEL}).
- Ucieczka przed zagrożeniem: gdy wróg zbliży się na ${ECONOMY.workerFleeRadiusM} m, cywile uciekają do zamku i wracają ${ECONOMY.workerReturnDelayS} s po odejściu zagrożenia.
- Prędkość marszu cywilów: ${fixed(ECONOMY.citizenWalkSpeedMs)} m/s (bruk ×${fixed(ECONOMY.roadSpeedMultiplier)}, polna droga ×${fixed(ECONOMY.trackSpeedMultiplier)}, las ×${fixed(ECONOMY.forestSpeedMultiplier)}).

## 3. Transport i logistyka

- **Zamek** i każdy ukończony **Skład** tworzą wspólną sieć magazynów. Skład podnosi udźwig tragarzy (+${ECONOMY.storehouseCarrierBonusByLevel.join(' / +')}) i tempo obsługi (×${ECONOMY.storehouseSpeedMulByLevel.join(' / ×')}).
- **Rozbudowa transportu**:
${transportLines.join('\n')}
- Wózki i wozy jadące w tym samym kierunku zachowują odstęp, a nadjeżdżające z naprzeciwka mijają się bez hamowania.
- Magazyn wejściowy warsztatu mieści ${ECONOMY.workshopInputMaxByLevel.join(' / ')} szt., a podwórze wyjściowe ${ECONOMY.workshopYardMaxByLevel.join(' / ')} szt. (poziomy 1–${MAX_BUILDING_LEVEL}); tragarze odbierają towar od ${ECONOMY.yardPickupThreshold} szt.

## 4. Jedzenie i wino

- Mieszkaniec zjada ${ECONOMY.residentRationsPerMin} racji/min, żołnierz ${ECONOMY.soldierRationsPerMin} racji/min.
- Wartość racji: chleb = ${FOOD_RATIONS_PER_UNIT.bread}, ryba = ${FOOD_RATIONS_PER_UNIT.fish}, kiełbasa = ${FOOD_RATIONS_PER_UNIT.sausages}.
- Głodna chata pracuje z prędkością ${pct(ECONOMY.hungryWorkSpeedMul)} i nie płaci podatku; głodne wojsko traci ${ECONOMY.starvingArmyMoralePenalty} morale.
- Chata z winem (cel: ${ECONOMY.houseWineTargetCasks} beczułki, zużycie ${ECONOMY.residentWinePerMin}/min/os.) daje podatek ×${ECONOMY.wineTaxMultiplier} i rośnie w ${pct(ECONOMY.wineGrowthMultiplier)} czasu.

## 5. Ulice, polne drogi i rozbudowa

- **Ulice brukowane**: ${fixed(ECONOMY.roadStonePer10M)} kamienia za 10 m, prędkość ×${fixed(ECONOMY.roadSpeedMultiplier)}. Komputer planuje ulice na szachownicy od skrzyżowania do skrzyżowania (Dijkstra z kosztem 0,08× dla istniejącego bruku).
- **Polne drogi (darmowe)**: budynki poza siatką miejską (zagrody, winnice, drwale, kamieniołomy, kopalnie, wieże) automatycznie wydeptują prostą drogę polną (×${fixed(ECONOMY.trackSpeedMultiplier)}) do najbliższej ulicy w promieniu 65 m. Przecięcie drogi polnej nowym budynkiem automatycznie ją usuwa.
- **Rozbudowa budynków (poziomy 1–${MAX_BUILDING_LEVEL})**: koszt ×${ECONOMY.levelCostMul.join(' / ×')}, tempo pracy ×${ECONOMY.levelSpeedMul.join(' / ×')}, premia wydajności wyjścia +${ECONOMY.levelOutputBonus.map(pct).join(' / +')}, czas pracy budowniczych ${ECONOMY.upgradeBuilderS} s.
- **Targ**: handel pakietami po ${ECONOMY.marketLotSize} szt.; kolejne poziomy zawężają marżę (sprzedaż ${ECONOMY.marketSellMulByLevel.map(pct).join(' / ')}, kupno ${ECONOMY.marketBuyMulByLevel.map(pct).join(' / ')}) i dają myto targowe (${ECONOMY.marketTollPerMinByLevel.join(' / ')} zł/min).
- **Rozbiórka** zwraca ${pct(ECONOMY.demolishRefundFrac)} kosztu bazowego i towar z podwórza.

## 6. Start partii

Każda strona zaczyna z zamkiem, ${ECONOMY.keepResidents} mieszkańcami i zapasem: ${fmtCost(ECONOMY.startingStock, GOOD_PL)}.
`;
}

const UNIT_PL: Record<UnitTypeId, { name: string; era: 1 | 2 | 3; use: string }> = {
  militia: { name: 'Milicja z tarczami', era: 1, use: 'Jednostka startowa z zamku: włócznia i drewniana tarcza, bez zbroi. Chroni miasto, potem do przezbrojenia.' },
  pikemen: { name: 'Pikinierzy', era: 1, use: 'Skórzana zbroja, 3 m pika i mała tarcza. Zatrzymują szarżę jazdy od czoła; słabsi wobec strzelców.' },
  archers: { name: 'Łucznicy', era: 1, use: 'Szybki ostrzał lekko zbrojnych z daleka; w zwarciu bezbronni, trzymać za piechotą lub w wieżach.' },
  swordsmen: { name: 'Miecznicy', era: 1, use: 'Ciężka piechota w kolczudze z tarczą: wygrywają zwarcie z każdą piechotą i dobrze znoszą strzały.' },
  halberdiers: { name: 'Lancknechci', era: 1, use: 'Ciężcy pikinierzy z 3,6 m piką i dużą tarczą: zatrzymują każdą jazdę, znoszą ostrzał (Ściana Pik i Ściana Tarcz), kontrowani w zwarciu przez mieczników.' },
  crossbowmen: { name: 'Kusznicy', era: 1, use: 'Bełt przebija kolczugę (60 %): odpowiedź na ciężkozbrojnych i rycerzy.' },
  lightCav: { name: 'Lekka jazda', era: 1, use: 'Szybkie zagony na strzelców, artylerię i wsie oraz pościg za uciekającymi.' },
  heavyCav: { name: 'Rycerze', era: 1, use: 'Ciężka jazda z kopią i tarczą: potężna szarża łamiąca piechotę z flanki; nie szarżować na piki od czoła.' },
  cannon: { name: 'Armaty', era: 1, use: 'Dwa działa polowe (ludwisarnia poz. 1): kula na wprost przebija pancerz, toczy się przez szyk i burzy mury.' },
  mortar: { name: 'Moździerz', era: 1, use: 'Jedno ciężkie działo (ludwisarnia poz. 2): stromy tor nad murami, wysokie obrażenia budynków i murów.' },
  musketeers: { name: 'Muszkieterowie', era: 2, use: 'Epoka 2: salwa muszkietowa przebija kolczugi i tarcze; słabi w walce wręcz.' },
  cuirassiers: { name: 'Kirasjerzy', era: 2, use: 'Epoka 2: ciężka jazda w kirysie z pałaszem; potężna szarża i wysokie morale.' },
  dragoons: { name: 'Dragoni', era: 2, use: 'Epoka 2: konni muszkieterowie zdolni do strzału z siodła lub spieszenia się jako celna piechota.' },
  falconets: { name: 'Falkonety', era: 2, use: 'Epoka 2: lekkie działa zaprzęgowe (2 konie), szybkie w manewrze i wsparciu piechoty.' },
  culverins: { name: 'Kolubryny', era: 2, use: 'Epoka 2: dalekosiężne ciężkie działa (4 konie) do ognia kontrbateryjnego i oblężeń.' },
  lineInfantry: { name: 'Piechota liniowa', era: 3, use: 'Epoka 3: karabin z bagnetem i szyk czworoboku 360° przeciw jeździe.' },
  riflemen: { name: 'Strzelcy', era: 3, use: 'Epoka 3: gwintowany karabin o największym zasięgu piechoty i celności, z premią osłony w lesie.' },
  hussars: { name: 'Huzarzy', era: 3, use: 'Epoka 3: najszybsza lekka jazda z szablą do oskrzydleń, niszczenia baterii i pościgu.' },
  horseGuns: { name: 'Działa konne', era: 3, use: 'Epoka 3: mobilna bateria (4 konie, szybkie przodkowanie 5 s) dotrzymująca kroku jeździe.' },
  fieldGuns: { name: 'Armaty polowe', era: 3, use: 'Epoka 3: ciężka bateria o największym zasięgu i 20 m toczeniu kuli przez kolumnę.' },
};

const CLASS_PL: Record<'infantry' | 'ranged' | 'cavalry' | 'siege', string> = {
  infantry: 'piechota',
  ranged: 'strzelcy',
  cavalry: 'jazda',
  siege: 'artyleria',
};

export function unitsDoc(): string {
  const table = ALL_UNIT_TYPES.map((id) => {
    const d = UNIT_DEFS[id];
    const pl = UNIT_PL[id];
    const req = d.gunFoundryLevel > 0 ? `L${d.gunFoundryLevel} (ludw.)` : `K${d.barracksLevel}`;
    const men = d.unitClass === 'siege' ? `${d.count} (${d.crewCount} ludzi)` : `${d.count}`;
    const equip = fmtCost(d.cost, GOOD_PL, true);
    const price = `${d.cost.gold ?? 0} zł${equip !== '—' ? ` + ${equip}` : ''}`;
    return `| **${pl.name}** | E${pl.era} · ${CLASS_PL[d.unitClass]} | ${req} | ${men} | ${price} | ${d.hp} | ${d.attack} / ${d.defence} | ${pct(d.armour)} | ${d.meleeDamage} | ${d.morale} | ${fixed(d.walkSpeedMs)} / ${fixed(d.runSpeedMs)} |`;
  });

  const shooters = ALL_UNIT_TYPES.filter((id) => UNIT_DEFS[id].ranged !== undefined).map((id) => {
    const d = UNIT_DEFS[id];
    const r = d.ranged!;
    return `| **${UNIT_PL[id].name}** | ${r.minRangeM}–${r.maxRangeM} m | ${r.damage} | ${pct(r.armorPierce)} | ${r.reloadS} s | ${r.splashRadiusM > 0 ? `${fixed(r.splashRadiusM)} m` : '—'} | ${fixed(r.buildingDamage)} |`;
  });

  const guns = ALL_UNIT_TYPES.filter((id) => UNIT_DEFS[id].unitClass === 'siege').map((id) => {
    const d = UNIT_DEFS[id];
    const turnDeg = Math.round(((d.aimTurnRadS ?? 0.12) * 180) / Math.PI);
    const horses = d.teamHorses && d.teamHorses > 0 ? `${d.teamHorses} konie` : 'obsługa piesza';
    return `| **${UNIT_PL[id].name}** | ${d.limberS ?? 0} s | ${turnDeg}°/s | ${horses} | ${fixed(d.walkSpeedMs)} m/s | ${d.ranged?.rollDistM ? `${d.ranged.rollDistM} m` : '—'} |`;
  });

  const roles = ALL_UNIT_TYPES.map((id) => {
    const d = UNIT_DEFS[id];
    const notes: string[] = [];
    if (d.homeDefenceRadiusM) notes.push(`straż domowa do ${d.homeDefenceRadiusM} m od zamku`);
    if (d.antiCavBonus > 0) notes.push(`+${d.antiCavBonus} przeciw jeździe`);
    if (d.chargeAttackBonus >= 5) notes.push(`szarża +${d.chargeAttackBonus} ataku, wstrząs ${d.chargeMoraleShock}`);
    if (d.shieldBlock > 0) notes.push(`${pct(d.shieldBlock)} blok pocisków`);
    if (d.weaponReachM >= 2.2) notes.push(`zasięg broni ${fixed(d.weaponReachM)} m`);
    if (d.firearm) notes.push('broń palna');
    return `- **${UNIT_PL[id].name}** — ${UNIT_PL[id].use}${notes.length > 0 ? ` *(${notes.join('; ')})*` : ''}`;
  });

  const refits = ALL_UNIT_TYPES.filter((id) => UNIT_DEFS[id].refitTargets.length > 0).map(
    (id) => `- **${UNIT_PL[id].name}** → ${UNIT_DEFS[id].refitTargets.map((t) => UNIT_PL[t].name).join(', ')}`,
  );

  const arcDeg = Math.round((GUNS.arcRad * 180) / Math.PI);
  const rangedArcDeg = Math.round((COMBAT.rangedFrontArcRad * 180) / Math.PI);

  return `# Marchland — jednostki

*Plik generowany przez \`npm run docs\` z \`games/new-game/src/config.ts\`. Nie poprawiaj ręcznie:
zmień konfigurację (albo tekst w \`games/new-game/tools/docs.ts\`) i wygeneruj ponownie.*

## 1. Zasady wspólne

- Limit armii: ${COMBAT.skirmishArmyCap} żołnierzy na stronę w potyczce (do wyboru ${COMBAT.skirmishArmyCaps.join(', ')}; ${COMBAT.campaignArmyCap} w kampanii). Kolejka koszar: maks. ${COMBAT.barracksQueueMax} rozkazy.
- **Straż domowa**: milicja działa do ${UNIT_DEFS.militia.homeDefenceRadiusM} m od własnego zamku i nie atakuje budynków; po przezbrojeniu staje się pełnoprawnym wojskiem.
- Wyżywienie: ${ECONOMY.soldierRationsPerMin} racji/min z magazynu zamku; głodne wojsko traci ${ECONOMY.starvingArmyMoralePenalty} morale.
- **Kąt ostrzału i salwy szeregami**: strzelcy w linii strzelają w przednim sektorze ±${rangedArcDeg}° (po zaznaczeniu widać dokładny łuk zasięgu na ziemi); piechota z bronią palną strzela **szeregami** (odstęp ${fixed(COMBAT.volleyGapS)} s między szeregami, każda salwa obniża morale celu); w **czworoboku** piechota liniowa prowadzi ogień 360° i zatrzymuje szarże jazdy z każdej strony.
- **Wódz armii**: jedzie z wybranym oddziałem („Wódz tutaj”, inaczej automatycznie z najsilniejszym od ${ARMY_CAPTAIN.minAutoRegiments} oddziałów): +${ARMY_CAPTAIN.moraleBonus} morale w promieniu ${ARMY_CAPTAIN.auraRadiusM} m i 1,5× wyższy sztandar; ucieczka lub zagłada jego oddziału odejmuje całej armii ${ARMY_CAPTAIN.fallMoraleShock} morale (nowy wódz po ${ARMY_CAPTAIN.respawnAfterS} s).

## 2. Tabela wszystkich 20 jednostek (3 Epoki)

| Jednostka | Epoka · Klasa | Wymagania | Ludzi | Cena regimentu | Życie | Atak / obrona | Pancerz | Obrażenia | Morale | Marsz / bieg (m/s) |
|---|---|---|---|---|---|---|---|---|---|---|
${table.join('\n')}

## 3. Strzelcy i artyleria

| Jednostka | Zasięg | Obrażenia | Przebicie pancerza | Przeładowanie | Rozprysk | Obrażenia budynków |
|---|---|---|---|---|---|---|
${shooters.join('\n')}

Zamek broni się sam: zasięg ${ECONOMY.keepLevels[0].arrowRangeM}–${ECONOMY.keepLevels[4].arrowRangeM} m, strzała co ${ECONOMY.keepLevels[0].arrowIntervalS}–${ECONOMY.keepLevels[4].arrowIntervalS} s (${ECONOMY.keepLevels[0].arrowDamage}–${ECONOMY.keepLevels[4].arrowDamage} obr.).

### Artyleria w polu

Działo strzela w łuku ±${arcDeg}° od kierunku lufy; poza łukiem obsługa najpierw je obraca. Przed marszem działo **przodkuje**, a na pozycji **odprzodkowuje**. Ciężkie kule i pociski moździerzowe zadają **${GUNS.keepFactor}×** obrażeń budynków przeciwko Zamkowi oraz toczą się za punktem trafienia przez głębokie kolumny (do ${GUNS.rollMaxHits} dodatkowych trafień).

| Działo | Przodkowanie | Obrót | Zaprzęg | Marsz | Toczenie kuli |
|---|---|---|---|---|---|
${guns.join('\n')}

## 4. Do czego służą

${roles.join('\n')}

## 5. Przezbrojenie (także między epokami)

Oddział w promieniu ${COMBAT.refitRadiusM} m od własnych koszar (poza walką) można przezbroić w ${COMBAT.refitDurationS} s, dopłacając tylko różnicę w ekwipunku i złocie:

${refits.join('\n')}

## 6. Kamień-papier-nożyce

- **Pikinierzy i Lancknechci** zatrzymują **jazdę** od czoła; **Lancknechci** dodatkowo blokują strzały dużą tarczą (Ściana Tarcz / Ściana Pik).
- **Miecznicy** wygrywają zwarcie z pikinierami i lancknechtami.
- **Jazda** rozjeżdża strzelców i artylerię oraz łamie szyk z flanki (+${COMBAT.flankAttackBonus} ataku, -${COMBAT.flankMoraleShock} morale) i od tyłu (+${COMBAT.rearAttackBonus} ataku, -${COMBAT.rearMoraleShock} morale).
- **Kusznicy, muszkieterowie i strzelcy** przebijają ciężkie pancerze; **czworobok** piechoty liniowej zatrzymuje szarże kawalerii.
`;
}

export const DOCS: readonly { path: string; render: () => string }[] = [
  { path: 'docs/BUILDINGS.md', render: buildingsDoc },
  { path: 'docs/ECONOMY.md', render: economyDoc },
  { path: 'docs/UNITS.md', render: unitsDoc },
  { path: 'docs/RULES.md', render: rulesDoc },
];
