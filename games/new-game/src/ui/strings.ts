// Complete Bilingual UI Strings (Polish & English) for Stage 6 Marchland.
// The Strings interface enforces 100% completeness in both languages.

import type {
  BuildingBranch,
  BuildingTypeId,
  GoodId,
  LangCode,
  LightingPresetId,
  QualityPreset,
  SiegeGearKind,
  UnitTypeId,
} from '../config.ts';
import type { MapLayoutId } from '../sim/terrain.ts';
import type {
  AiPersonality,
  CampaignMissionId,
  Difficulty,
  FormationKind,
  GameMode,
  PlacementRejectionReason,
  SimWorldState,
  StanceKind,
} from '../sim/types.ts';

export interface MissionText {
  readonly title: string;
  readonly objective: string;
  readonly briefing: string;
}

export interface Strings {
  readonly title: string;
  readonly subtitle: string;
  readonly loading: string;
  readonly play: string;
  readonly resume: string;
  readonly restart: string;
  readonly benchmark: string;
  readonly benchmarkRunning: string;
  readonly copy: string;
  readonly copied: string;
  readonly close: string;
  readonly pausedBadge: string;
  readonly pauseBtn: string;
  readonly playBtn: string;
  readonly menuBtn: string;
  readonly qualityLabel: string;
  readonly qualityUltra: string;
  readonly qualityUltraHint: string;
  readonly qualityHigh: string;
  readonly qualityLow: string;
  readonly qualityMinimal: string;
  readonly qualityVeryLow: string;
  readonly offlineDownload: (mb: number) => string;
  readonly offlineProgress: (pct: number, doneMb: number, totalMb: number) => string;
  readonly offlineReady: (mb: number) => string;
  readonly offlineQuota: (doneMb: number, totalMb: number) => string;
  readonly offlineRetry: string;
  readonly difficultyLabel: string;
  readonly langLabel: string;
  readonly lightingLabel: string;
  readonly governorLabel: string;
  readonly volumeLabel: string;
  readonly on: string;
  readonly off: string;
  readonly loadedIn: (seconds: number) => string;
  readonly lightingNames: Record<LightingPresetId, string>;
  readonly mapNames: Record<MapLayoutId, string>;
  readonly modeNames: Record<GameMode, string>;
  readonly difficultyNames: Record<Difficulty, string>;
  readonly personalityNames: Record<AiPersonality, string>;
  readonly startAgeLabel: string;
  readonly fastAgesLabel: string;
  readonly woundedLine: (n: number, beds: number) => string;
  readonly woundedHint: string;
  readonly caravansLabel: string;
  readonly caravansHint: string;
  readonly caravanOut: (load: string, gold: number) => string;
  readonly caravanBack: (gold: number) => string;
  readonly caravansWait: string;
  readonly caravansOff: string;
  readonly caravanAlerts: Readonly<Record<'caravanHome' | 'caravanLost' | 'caravanRobbed', (gold: number) => string>>;
  readonly weatherLabel: string;
  readonly weatherHint: string;
  readonly armySizeLabel: string;
  readonly armySizeHint: string;
  readonly rainNow: string;
  readonly mudNow: string;
  readonly rainBegins: string;
  readonly rainEnds: string;
  readonly pointsVictoryLabel: string;
  readonly pointsVictoryHint: (minutes: number) => string;
  readonly pointsMine: string;
  readonly hoverRouting: string;
  readonly hoverWater: string;
  readonly hoverForest: string;
  readonly pointsLeadAlert: (who: string, secondsLeft: number) => string;
  /** Why the match ended, by `scenario.outcomeReason`. */
  readonly outcomeReasons: Readonly<Record<string, string>>;
  readonly eraNames: readonly [string, string, string];
  readonly controlsHint: string;

  // Tabs & panels
  readonly tabBuild: string;
  readonly tabRecruit: string;
  readonly tabProduction: string;
  readonly branchNames: Record<BuildingBranch, string>;
  readonly toolRoad: string;
  readonly toolWall: string;
  readonly toolGate: string;
  readonly cancelTool: string;
  readonly rotateBtn: string;
  readonly rotateHint: string;
  readonly lineToolHint: string;
  readonly poseToolHint: string;
  readonly multiSelectBtn: string;
  readonly selectAllBtn: string;
  readonly confirmYes: string;
  readonly confirmNo: string;
  readonly confirmTurn: string;
  readonly hintConfirmBuild: string;
  readonly turnOneStreet: string;
  readonly foldHudTip: string;
  readonly unfoldHudTip: string;
  readonly buildHintLine: string;

  // Economy & HUD labels
  readonly popLabel: string;
  readonly freeCarriersLabel: string;
  readonly armyLabel: string;
  readonly upkeepUnpaid: string;
  readonly armyStarving: string;
  readonly bottlenecksTitle: string;
  readonly noBottlenecks: string;
  readonly prodHeaderGood: string;
  readonly prodHeaderStock: string;
  readonly prodHeaderRate: string;
  readonly prodHeaderNet: string;

  // Building inspector
  readonly levelLabel: string;
  readonly hpLabel: string;
  readonly residentsLabel: string;
  readonly upgradeBtn: string;
  readonly upgradeMaxLevel: (lvl: number) => string;
  readonly upgradeNeedsKeep: (lvl: number) => string;
  readonly upgradeMissing: (missingList: string) => string;
  readonly upgradeWaitBuild: (pct: number) => string;
  readonly upgradeInProgress: (targetLvl: number, pct: number) => string;
  readonly sawmillHint: string;
  readonly demolishBtn: string;
  readonly rebuildRuinBtn: string;
  readonly pauseShopBtn: string;
  readonly resumeShopBtn: string;
  readonly marketSell: string;
  readonly marketBuy: string;
  readonly ordersLabel: string;
  readonly orderEquipTitle: string;
  readonly clearOrdersBtn: string;
  readonly transportLabel: string;
  readonly transportLevels: readonly [string, string, string];
  readonly transportUpgradeBtn: string;
  readonly transportUpgrading: (targetName: string, pct: number) => string;
  readonly statusLabels: Record<string, string>;

  // Regiment inspector
  readonly moraleLabel: string;
  readonly fatigueLabel: string;
  readonly ammoLabel: string;
  readonly repairBtn: string;
  readonly repairAllBtn: string;
  readonly repairStopBtn: string;
  readonly repairHint: string;
  readonly siegeGear: Record<SiegeGearKind, { readonly icon: string; readonly name: string }>;
  readonly siegeGearHint: string;
  readonly siegeGearDropHint: string;
  /** What happened, by the kind of alert; kinds left out speak through their detail. */
  readonly alertLabels: Partial<Record<SimWorldState['alerts'][number]['kind'], string>>;
  readonly dismountBtn: string;
  readonly remountBtn: string;
  readonly captainAlive: string;
  readonly captainFallen: string;
  readonly armyCaptainBadge: string;
  readonly makeGeneralBtn: string;
  readonly makeGeneralTip: string;
  readonly generalFellMine: string;
  readonly generalFellEnemy: string;
  readonly veteranLabel: string;
  readonly routingLabel: string;
  readonly shatteredLabel: string;
  readonly limberingLabel: string;
  readonly unlimberingLabel: string;
  readonly limberedLabel: string;
  readonly limberBtn: string;
  readonly unlimberBtn: string;
  readonly cancelPlannedRoadsBtn: string;
  readonly lowPowderWarning: string;
  readonly formations: Record<FormationKind, string>;
  readonly stances: Record<StanceKind, string>;
  readonly ranksLabel: string;
  readonly setPoseBtn: string;
  readonly setPoseHint: string;
  readonly saveFormationBtn: string;
  readonly savedFormationsLabel: string;
  readonly marchBtn: string;
  readonly runBtn: string;
  readonly gallopBtn: string;
  readonly holdFireLabel: string;
  readonly fallbackBtn: string;
  readonly reinforceBtn: string;
  readonly refitBtn: string;
  readonly mergeBtn: string;
  readonly disbandBtn: string;
  readonly priorityHeader: string;
  readonly unitCounterHint: Record<UnitTypeId, string>;
  readonly jumpKeepBtn: string;
  readonly jumpRival1Btn: string;
  readonly jumpRival2Btn: string;
  readonly captureYieldHints: Record<'mine' | 'quarry' | 'village', string>;

  // Dictionaries
  readonly buildings: Record<BuildingTypeId, string>;
  readonly units: Record<UnitTypeId, string>;
  readonly goods: Record<GoodId, string>;
  readonly placementReasons: Record<PlacementRejectionReason, string>;

  // Modes, Campaign, Save/Load & End Screen
  readonly startCampaignBtn: string;
  readonly startSkirmishBtn: string;
  readonly startDefenceBtn: string;
  readonly startTutorialBtn: string;
  readonly launchMatchBtn: string;
  readonly backBtn: string;
  readonly payTributeBtn: string;
  readonly saveLoadTitle: string;
  readonly saveSlotBtn: string;
  readonly loadSlotBtn: string;
  readonly emptySlot: string;
  readonly exportJsonBtn: string;
  readonly importJsonBtn: string;
  readonly victoryTitle: string;
  readonly defeatTitle: string;
  readonly nextMissionBtn: string;
  readonly returnMenuBtn: string;
  readonly quitGameBtn: string;
  readonly quitGameHint: string;
  readonly killsLabel: string;
  readonly lossesLabel: string;
  readonly timeLabel: string;
  readonly missions: Record<CampaignMissionId, MissionText>;
  readonly tutorialSteps: Record<string, string>;
  readonly waveLabel: (n: number) => string;
  readonly tributeCountdown: (sec: number) => string;

  // Rally point, stamina, bottleneck alerts, map preview & PWA update
  readonly rallyPointBtn: string;
  readonly rallyPointClearBtn: string;
  readonly rallyPointHint: string;
  readonly rallyPointSet: string;
  readonly staminaLabel: string;
  readonly staminaFresh: string;
  readonly staminaWinded: string;
  readonly staminaTired: string;
  readonly staminaExhausted: string;
  readonly bottleneckJumpHint: string;
  readonly pwaUpdateAvailable: string;
  readonly pwaUpdateRefresh: string;
  readonly mapPreviewKeep: string;
  readonly mapPreviewEnemy: string;
  readonly mapPreviewPoint: string;
  readonly mapPreviewFord: string;
}

const EN: Strings = {
  title: 'Marchland',
  subtitle: 'Medieval Town-Builder & Tactical Regiment RTS',
  loading: 'Loading…',
  play: 'Play Skirmish',
  resume: 'Resume',
  restart: 'Restart',
  benchmark: 'Benchmark',
  benchmarkRunning: 'Running benchmark…',
  copy: 'Copy Table',
  copied: 'Copied',
  close: 'Close',
  pausedBadge: 'ACTIVE PAUSE',
  pauseBtn: 'Pause',
  playBtn: 'Play',
  menuBtn: 'Menu',
  qualityLabel: 'Graphics',
  qualityUltra: 'Ultra (PC)',
  qualityUltraHint: 'For a PC with a graphics card of its own: denser and wider grass, shadows twice as sharp, full detail farther off.',
  qualityHigh: 'High',
  qualityLow: 'Medium',
  qualityMinimal: 'Low',
  qualityVeryLow: 'Ultra Low',
  offlineDownload: (mb) => `Save offline (~${mb} MB)`,
  offlineProgress: (pct, doneMb, totalMb) => `Saving offline: ${pct}% (${doneMb}/${totalMb} MB)`,
  offlineReady: (mb) => `Ready offline (${mb} MB)`,
  offlineQuota: (doneMb, totalMb) => `Storage limit (${doneMb}/${totalMb} MB)`,
  offlineRetry: 'Offline save incomplete — tap to retry',
  difficultyLabel: 'Difficulty',
  langLabel: 'Language',
  lightingLabel: 'Lighting',
  governorLabel: 'Frame governor',
  volumeLabel: 'Volume',
  on: 'On',
  off: 'Off',
  loadedIn: (s) => `Loaded in ${s.toFixed(2)} s`,
  lightingNames: {
    clearNoon: 'Clear Noon (100k lx)',
    lateAutumn: 'Late Autumn (30°)',
    goldenHour: 'Golden Hour (12°)',
    overcast: 'Overcast (8k lx)',
  },
  mapNames: {
    crossing: 'River Crossing (M1)',
    openField: 'Open Field',
    forest: 'Ancient Forest (M2)',
    valley: 'Mountain Valley (M3–M4)',
    fortress: 'Citadel Fortress (M5)',
    triangle: 'Three Lords (860 m)',
  },
  modeNames: {
    skirmish: 'Skirmish',
    defence: 'Defence (9 min + 10 waves)',
    tutorial: 'Tutorial (7 Steps)',
    campaign: 'Campaign (7 Missions)',
  },
  difficultyNames: {
    easy: 'Easy',
    normal: 'Medium',
    hard: 'Hard',
  },
  personalityNames: {
    builder: 'Builder (Town Economy)',
    raider: 'Raider (Fast Flanking)',
    knight: 'Knight (Heavy Cavalry & Siege)',
  },
  startAgeLabel: 'Starting Age',
  fastAgesLabel: 'Fast Ages (-35% Era cost & time)',
  woundedLine: (n, beds) => `Wounded here: ${n} / ${beds} beds. They heal and go back to their regiment.`,
  woundedHint: 'Wounded men. Healed, they return to a regiment of their kind resting near the Keep, a barracks or the chapel. A chapel saves more of them and heals faster.',
  caravansLabel: 'Caravans',
  caravansHint: 'The market sends what you have too much of to the edge of the map and gets more gold for it than you would here. An enemy regiment can rob the wagon; one of yours beside it keeps it safe.',
  caravanOut: (load, gold) => `A caravan is taking ${load} away, for ${gold} g`,
  caravanBack: (gold) => `A caravan is coming back with ${gold} g`,
  caravansWait: 'The next caravan leaves when you have goods to spare',
  caravansOff: 'No caravans leave',
  caravanAlerts: {
    caravanHome: (g) => `The caravan is home: +${g} g`,
    caravanLost: (g) => `The enemy has robbed your caravan (${g} g)`,
    caravanRobbed: (g) => `Enemy caravan taken: +${g} g`,
  },
  armySizeLabel: 'Army limit',
  armySizeHint: 'Skirmish: how many men each side may have. In a larger army a man eats less and takes less pay, and the enemy gathers more regiments before he attacks. 300 is for a strong computer.',
  weatherLabel: 'Weather',
  weatherHint: 'Rain: muskets misfire and load slowly, bows aim worse, fires die down. Mud: cavalry, guns and carts are slow off the streets and tracks, and cavalry charges are weaker.',
  rainNow: 'Rain',
  mudNow: 'Mud',
  rainBegins: 'It begins to rain: muskets misfire, the ground turns to mud',
  rainEnds: 'The rain is over; the ground will dry soon',
  pointsVictoryLabel: 'Victory by points',
  pointsVictoryHint: (m) => `Hold most of the capture points (mine, quarry, village) for ${m} minutes and you win. The clock stops while an enemy is taking one.`,
  pointsMine: 'You',
  hoverRouting: 'routing',
  hoverWater: 'Water / ford',
  hoverForest: 'Forest (−35% missile accuracy)',
  pointsLeadAlert: (who, left) => `${who}: ${Math.round(left / 60)} min to win by the points`,
  outcomeReasons: {
    armyLost: 'No army left in the field.',
    bastionCaptured: 'The bastion is taken.',
    campCleared: 'The enemy camp is cleared.',
    campLost: 'Your camp has fallen.',
    defenceSurvived: 'The town withstood every wave.',
    enemyKeepDestroyed: 'The last enemy Keep has fallen.',
    fortressCaptured: 'The Fortress is taken.',
    greatArmyRaised: 'The great army stands ready.',
    imperialCorpsBroken: 'The Imperial Corps is broken.',
    invadersDefeated: 'The invaders are beaten.',
    keepLost: 'Your Keep has fallen.',
    pointsHeld: 'You held the capture points.',
    pointsLost: 'A rival held the capture points for too long.',
    tributePaid: 'The tribute is paid.',
    tutorialComplete: 'You know the ropes.',
    villageRetaken: 'The village is retaken.',
  },
  eraNames: ['Middle Ages', 'Early Modern', '19th Century'],
  controlsHint: 'L-drag: select · R-click: order · R-hold+drag / Ctrl: position & facing · Shift: queue · Space: Active Pause · G: road · R: rotate · Ctrl+1–9: groups',

  tabBuild: 'Build',
  tabRecruit: 'Recruit',
  tabProduction: 'Economy',
  branchNames: {
    town: 'Town',
    materials: 'Materials',
    food: 'Food',
    craft: 'Craft',
    military: 'Military',
  },
  toolRoad: 'Cobbled Road',
  toolWall: 'Stone Wall',
  toolGate: 'Gatehouse',
  cancelTool: 'Cancel',
  rotateBtn: '↻ Rotate',
  rotateHint: 'R: Rotate · Right-click: Cancel',
  lineToolHint: 'Tap start point → tap end point',
  poseToolHint: 'Touch spot & drag finger to set facing',
  multiSelectBtn: '+ Multi',
  selectAllBtn: 'All',
  confirmYes: '✓ Yes',
  confirmNo: '✕ No',
  confirmTurn: '↻ Turn',
  hintConfirmBuild: 'Build here? Yes / No · Turn: door another way · Tap elsewhere: move',
  turnOneStreet: 'On the grid, doors face a street: only one street borders this square (toggle Grid [T] or pick a corner)',
  foldHudTip: 'Collapse command panel',
  unfoldHudTip: 'Expand command panel',
  buildHintLine: 'Click map to place · R: rotate door · T: street grid · Right-click: cancel',

  popLabel: 'Pop',
  freeCarriersLabel: 'Free',
  armyLabel: 'Army',
  upkeepUnpaid: 'UNPAID UPKEEP (-15 Morale)',
  armyStarving: 'NO FOOD (-25 Morale)',
  bottlenecksTitle: 'Bottlenecks (click to jump)',
  noBottlenecks: 'All workshops flowing smoothly.',
  prodHeaderGood: 'Good',
  prodHeaderStock: 'Stock',
  prodHeaderRate: '/min',
  prodHeaderNet: 'Net',

  levelLabel: 'Lvl',
  hpLabel: 'HP',
  residentsLabel: 'Residents',
  upgradeBtn: 'Upgrade',
  upgradeMaxLevel: (lvl) => `Max level reached (L${lvl})`,
  upgradeNeedsKeep: (lvl) => `Cannot upgrade: requires Keep L${lvl} first`,
  upgradeMissing: (list) => `Missing resources: ${list}`,
  upgradeWaitBuild: (pct) => `Finish construction (${pct}%) to upgrade`,
  upgradeInProgress: (lvl, pct) => `Upgrading → L${lvl} (${pct}%)`,
  transportLabel: 'Transport',
  transportLevels: ['On Foot (8)', 'Handcarts (14)', 'Horse & Wagon (20, +35%)'],
  transportUpgradeBtn: 'Upgrade Transport',
  transportUpgrading: (nextName, pct) => `Upgrading transport → ${nextName} (${pct}%)`,
  sawmillHint: 'Sawmill',
  demolishBtn: 'Demolish (50%)',
  rebuildRuinBtn: 'Rebuild (50%)',
  pauseShopBtn: 'Pause',
  resumeShopBtn: 'Resume',
  marketSell: 'Sell 10',
  marketBuy: 'Buy 10',
  ordersLabel: 'Orders',
  orderEquipTitle: 'Order equipment for unit (click icon):',
  clearOrdersBtn: 'Zero orders',
  statusLabels: {
    constructing: 'Constructing',
    upgrading: 'Upgrading',
    working: 'Working',
    paused: 'Paused',
    noWorker: 'No Worker',
    noInput: 'Needs Input',
    yardFull: 'Yard Full',
    idle: 'Idle',
    burning: 'On fire!',
    ruin: 'Ruin',
  },

  moraleLabel: 'Morale',
  fatigueLabel: 'Fatigue',
  ammoLabel: 'Powder',
  repairBtn: 'Repair',
  repairAllBtn: 'Repair everything',
  repairStopBtn: 'Stop repairs',
  repairHint: 'Builders mend it for a share of its cost. Walls need stone and no enemy near.',
  siegeGear: { ladders: { icon: '🪜', name: 'Ladders' }, tower: { icon: '🏰', name: 'Siege tower' } },
  siegeGearHint: 'Then order an attack on the enemy wall: the regiment sets it up and goes over. Horse and guns cannot follow.',
  siegeGearDropHint: 'Tap to leave it behind.',
  alertLabels: {
    enemyInVillage: 'Enemy in the village',
    enemyAtKeep: 'Enemy at the Keep',
    hunger: 'The army is hungry',
    regimentRout: 'Regiment is fleeing',
    regimentLost: 'Regiment lost',
    buildingLost: 'Building lost',
    wallBreached: 'The wall is breached',
    wallScaled: 'Enemy climbing the wall',
    fire: 'Fire',
    yardFull: 'Yard is full',
    pointCaptured: 'Point captured',
    tributePaid: 'Tribute paid',
    townFell: 'A town has fallen',
  },
  dismountBtn: 'Dismount',
  remountBtn: 'Mount',
  captainAlive: 'Captain alive',
  captainFallen: 'Captain fallen (-1 Atk, -10 Morale)',
  armyCaptainBadge: 'Army General (+6 Morale aura 45 m)',
  makeGeneralBtn: '👑 General here',
  makeGeneralTip: 'Assign the Army General to ride with this regiment (+6 Morale within 45 m; −10 army-wide morale if it breaks or falls)',
  generalFellMine: 'Our General has fallen! (−10 army morale)',
  generalFellEnemy: 'Enemy General has fallen!',
  veteranLabel: 'Veteran',
  routingLabel: 'ROUTING',
  shatteredLabel: 'SHATTERED',
  limberingLabel: 'Limbering',
  unlimberingLabel: 'Unlimbering',
  limberedLabel: 'Limbered',
  limberBtn: 'Limber',
  unlimberBtn: 'Unlimber',
  cancelPlannedRoadsBtn: 'Cancel Planned Roads',
  lowPowderWarning: 'LOW POWDER',
  formations: {
    line: 'Line',
    column: 'Column',
    schiltron: 'Schiltron',
    wedge: 'Wedge',
    loose: 'Loose',
    square: 'Square',
  },
  stances: {
    hold: 'Hold',
    guard: 'Guard',
    skirmish: 'Skirmish',
    shieldWall: 'Shield Wall',
    pikeWall: 'Pike Wall',
    volleyFire: 'Volley Fire',
  },
  ranksLabel: 'Ranks',
  setPoseBtn: '⌖ Position',
  setPoseHint: 'Tap button or long-press battlefield & drag to position unit and rotate front facing',
  saveFormationBtn: '⚑ Save Formation',
  savedFormationsLabel: 'Formations',
  marchBtn: 'March',
  runBtn: 'Run (R)',
  gallopBtn: 'Gallop (R)',
  holdFireLabel: 'Hold Fire',
  fallbackBtn: 'Fall Back',
  reinforceBtn: 'Reinforce',
  refitBtn: 'Refit',
  mergeBtn: 'Merge',
  disbandBtn: 'Disband',
  priorityHeader: 'Pri.',
  jumpKeepBtn: 'Keep',
  jumpRival1Btn: 'Crimson',
  jumpRival2Btn: 'Ochre',
  captureYieldHints: {
    mine: '+8 Iron Ore, +6 Gold/min',
    quarry: '+10 Stone, +6 Gold/min',
    village: '+18 Gold, +6 Grain/min',
  },
  unitCounterHint: {
    militia: 'Cheap home defence (115 m keep limit). Refit at Barracks later.',
    pikemen: 'Counters Light & Heavy Cavalry cleanly; weak to Swordsmen.',
    archers: '80 m indirect volleys shred Militia & unshielded foes; weak to Cavalry.',
    swordsmen: 'Counters Pikemen, Halberdiers & Militia; vulnerable to Heavy Cavalry.',
    halberdiers: 'Heavy pikemen with 3.6 m pike and large shield; forms both Pike Wall & Shield Wall.',
    crossbowmen: '60% armour-piercing bolts counter heavy armour; weak to Cavalry.',
    lightCav: 'Fast flanker countering Archers, Crossbows & Siege; weak to Pikemen.',
    heavyCav: 'Devastating flank shock vs Swordsmen & Ranged; countered by Pikemen.',
    cannon: '88 m rolling shot breaches walls & towers; 12 s limber, protect from Cavalry.',
    mortar: '112 m high-arc siege shells over walls; minimum range 35 m, 20 s limber.',
    musketeers: 'Era 2 matchlock volleys pierce 75% of armour & shields; protect with Pikes from Cavalry.',
    cuirassiers: 'Era 2 breastplate heavy shock cavalry; crushes Musketeers & Swordsmen, weak to Pikes.',
    dragoons: 'Era 2 mounted carbine skirmishers; can dismount to fight on foot as steady musketeers.',
    falconets: 'Era 2 light 2-horse brass field guns (110 m, 6 s limber); quick-firing anti-infantry rolling shot.',
    culverins: 'Era 2 heavy 4-horse long-barrelled battery (170 m, 15 s limber); shatters walls and deep ranks.',
    lineInfantry: 'Era 3 flintlock & bayonet line; deadly volleys AND anti-cavalry bayonets.',
    riflemen: 'Era 3 long-range 130 m sharpshooters; ignore forest cover, vulnerable to Cavalry.',
    hussars: 'Era 3 swift shock cavalry; shreds Riflemen & Artillery, weak to Line bayonets & Pikes.',
    horseGuns: 'Era 3 swift 4-horse battery (140 m, 5 s limber, 2.8 m/s); redeploys rapidly to flank Squares.',
    fieldGuns: 'Era 3 heavy 12-pounder 4-horse battery (210 m, 20 m rolling shot); dominates long-range duels.',
  },

  buildings: {
    keep: 'Keep',
    house: 'House',
    storehouse: 'Storehouse',
    market: 'Market',
    tavern: 'Tavern',
    chapel: 'Chapel',
    well: 'Well',
    cathedral: 'Cathedral',
    townHall: 'Town Hall',
    manufactory: 'Manufactory',
    woodcutter: 'Woodcutter',
    sawmill: 'Sawmill',
    forester: 'Forester',
    hunter: 'Hunter',
    quarry: 'Quarry',
    farm: 'Farm',
    fisher: 'Fisher',
    windmill: 'Windmill',
    bakery: 'Bakery',
    brewery: 'Brewery',
    pigFarm: 'Pig Farm',
    butcher: 'Butcher',
    vineyard: 'Vineyard',
    winery: 'Winery',
    tannery: 'Tannery',
    ironMine: 'Iron Mine',
    smelter: 'Smelter',
    smithy: 'Smithy',
    armourer: 'Armourer',
    fletcher: 'Fletcher',
    stable: 'Stable',
    gunsmith: 'Gunsmith',
    powderMill: 'Powder Mill',
    barracks: 'Barracks',
    gunFoundry: 'Gun Foundry',
    watchtower: 'Watchtower',
    gate: 'Gatehouse',
    ruin: 'Ruined House',
    campTent: 'Bandit Camp',
  },
  units: {
    militia: 'Militia',
    pikemen: 'Pikemen',
    archers: 'Archers',
    swordsmen: 'Swordsmen',
    halberdiers: 'Landsknechts',
    crossbowmen: 'Crossbowmen',
    lightCav: 'Light Cavalry',
    heavyCav: 'Heavy Cavalry',
    cannon: 'Field Cannon',
    mortar: 'Siege Mortar',
    musketeers: 'Musketeers',
    cuirassiers: 'Cuirassiers',
    dragoons: 'Dragoons',
    falconets: 'Falconets',
    culverins: 'Culverins',
    lineInfantry: 'Line Infantry',
    riflemen: 'Riflemen',
    hussars: 'Hussars',
    horseGuns: 'Horse Artillery',
    fieldGuns: 'Field Battery',
  },
  goods: {
    gold: 'Gold',
    timber: 'Timber',
    planks: 'Planks',
    stone: 'Stone',
    grain: 'Grain',
    flour: 'Flour',
    bread: 'Bread',
    fish: 'Fish',
    meat: 'Meat',
    sausages: 'Sausages',
    hides: 'Hides',
    grapes: 'Grapes',
    wine: 'Wine',
    ale: 'Ale',
    ironOre: 'Iron Ore',
    iron: 'Iron',
    weapons: 'Weapons',
    leatherArmour: 'Leather',
    mail: 'Mail',
    bows: 'Bows',
    horses: 'Horses',
    muskets: 'Muskets',
    powder: 'Gunpowder',
  },
  placementReasons: {
    ok: 'Valid placement',
    outOfBounds: 'Outside map border',
    water: 'Cannot build in water',
    mountain: 'Impassable mountain slope',
    tooSteep: 'Ground too steep (> 2.2 m rise)',
    outOfReach: 'Outside Keep build reach',
    tooCloseEnemyKeep: 'Too close to enemy Keep (< 90 m)',
    blocked: 'Blocked by existing structure',
    needsForest: 'Must be <= 26 m from forest',
    needsLake: 'Must be <= 16 m from water',
    needsStone: 'Must be <= 15 m from stone outcrop',
    needsOre: 'Must be <= 15 m from iron ore',
    needsKeep: 'Requires a higher Keep level / Era',
    onlyOne: 'Unique Great Building (only 1 per town)',
    maxBuildings: 'Building cap (64) reached',
    insufficientResources: 'Not enough gold',
  },

  startCampaignBtn: 'Campaign (7 Missions)',
  startSkirmishBtn: 'Skirmish',
  startDefenceBtn: 'Defence',
  startTutorialBtn: 'Tutorial',
  launchMatchBtn: 'Start Match',
  backBtn: 'Back',
  payTributeBtn: 'Pay Tribute (600g / 200 Bread / 40 Wpn)',
  saveLoadTitle: 'Save & Load Game',
  saveSlotBtn: 'Save',
  loadSlotBtn: 'Load',
  emptySlot: 'Empty slot',
  exportJsonBtn: 'Export JSON',
  importJsonBtn: 'Import JSON',
  victoryTitle: 'VICTORY',
  defeatTitle: 'DEFEAT',
  nextMissionBtn: 'Next Mission',
  returnMenuBtn: 'Main Menu',
  quitGameBtn: 'Quit game',
  quitGameHint: 'Closes the program. F11 switches between full screen and a window.',
  killsLabel: 'Enemy Defeated',
  lossesLabel: 'Own Losses',
  timeLabel: 'Time',
  missions: {
    1: {
      title: 'I. The Border Tribute',
      objective: 'Pay tribute (600g, 200 bread, 40 weapons) before 30:00 — or repel the invader host.',
      briefing: 'An imperial envoy demands heavy tribute across the river crossing. Build a living village economy and either deliver the tribute in time or prepare your militia and pikes at the ford.',
    },
    2: {
      title: 'II. The Dark Wood',
      objective: 'Clear the bandit camp in the eastern forest clearing.',
      briefing: 'Raiders strike our woodcutters from a fortified clearing in the ancient woods. Scout the flanks before advancing — raiding parties return to reinforce at 5 and 10 minutes.',
    },
    3: {
      title: 'III. The Valley Village',
      objective: 'Capture and hold the central valley village for 20 seconds.',
      briefing: 'Between twin rocky ridges lies the breadbasket village. Seize it before the enemy relief host marches through the eastern pass at minute 12.',
    },
    4: {
      title: 'IV. Raising the Great Host',
      objective: 'Upgrade Keep to Level 3 and muster 160 soldiers across 10 regiments.',
      briefing: 'Starting from your newly conquered central town and Keep, rebuild the ruins, expand your economy, repel small raids after minute 25, and muster an army worthy of storming the citadel.',
    },
    5: {
      title: 'V. The Citadel Donżon',
      objective: 'Breach the fortress walls and defeat the inner courtyard guard.',
      briefing: 'Your army and siege train await at the southern settlement across the river. Build up your supply base first, then cross the ford with cannons and mortars to breach the twin stone rings.',
    },
    6: {
      title: 'VI. The Gunpowder Bastion',
      objective: 'Silence the Era 2 bastion cannons and defeat the Gunpowder Guard.',
      briefing: 'A new age has dawned. Command an Early Modern host of Musketeers, Dragoons, Cuirassiers and field guns against a fortified gunpowder bastion. Keep your Powder Mill supplied and form Squares against enemy cavalry sorties!',
    },
    7: {
      title: 'VII. The Grand Battery',
      objective: 'Break the 19th-Century Imperial Grand Battery and defeat the Crimson Corps.',
      briefing: 'Steel and blackpowder rule the open field. Command Line Infantry, Riflemen, Hussars, Horse Guns and Field Guns in a decisive Era 3 clash. Watch your flanks for a Hussar charge at minute 8 and keep your Manufactory and Powder Mill running!',
    },
  },
  tutorialSteps: {
    buildWoodcutter: '1. Place a Woodcutter near forest trees',
    buildFarmAndHouse: '2. Build a Farm and a House for townsfolk',
    buildMillAndBakery: '3. Build a Windmill and Bakery for bread',
    buildQuarry: '4. Build a Quarry beside a pale grey Stone Outcrop (◇ on minimap)',
    recruitMilitia: '5. Recruit a Militia regiment from the Keep',
    moveRegiment: '6. Select your regiment and right-click to march',
    buildBarracks: '7. Construct a Barracks to unlock trained troops',
  },
  waveLabel: (n) => `Wave ${n} / 10`,
  tributeCountdown: (sec) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  },
  rallyPointBtn: 'Rally Point',
  rallyPointClearBtn: 'Clear Rally',
  rallyPointHint: 'Click / tap ground to set rally point (or right-click directly)',
  rallyPointSet: 'Rally point set',
  staminaLabel: 'Stamina',
  staminaFresh: 'Fresh',
  staminaWinded: 'Winded',
  staminaTired: 'Tired',
  staminaExhausted: 'Exhausted',
  bottleneckJumpHint: 'Click to jump camera to stalled workshop',
  pwaUpdateAvailable: 'Update available',
  pwaUpdateRefresh: 'Refresh',
  mapPreviewKeep: 'Your Keep',
  mapPreviewEnemy: 'Enemy',
  mapPreviewPoint: 'Capture Pt',
  mapPreviewFord: 'Ford / Bridge',
};

const PL: Strings = {
  title: 'Marchland',
  subtitle: 'Średniowieczna gra osadnicza i taktyczny RTS',
  loading: 'Wczytywanie…',
  play: 'Potyczka',
  resume: 'Wznów',
  restart: 'Od nowa',
  benchmark: 'Benchmark',
  benchmarkRunning: 'Trwa pomiar…',
  copy: 'Kopiuj tabelę',
  copied: 'Skopiowano',
  close: 'Zamknij',
  pausedBadge: 'AKTYWNA PAUZA',
  pauseBtn: 'Pauza',
  playBtn: 'Start',
  menuBtn: 'Menu',
  qualityLabel: 'Grafika',
  qualityUltra: 'Ultra (PC)',
  qualityUltraHint: 'Na komputer z osobną kartą graficzną: gęstsza i szersza trawa, dwa razy ostrzejsze cienie, pełne szczegóły z większej odległości.',
  qualityHigh: 'Wysoka',
  qualityLow: 'Średnia',
  qualityMinimal: 'Niska',
  qualityVeryLow: 'Ultra niska',
  offlineDownload: (mb) => `Zapisz offline (~${mb} MB)`,
  offlineProgress: (pct, doneMb, totalMb) => `Zapisywanie offline: ${pct}% (${doneMb}/${totalMb} MB)`,
  offlineReady: (mb) => `Gotowe offline (${mb} MB)`,
  offlineQuota: (doneMb, totalMb) => `Limit pamięci (${doneMb}/${totalMb} MB)`,
  offlineRetry: 'Niepełny zapis offline — ponów',
  difficultyLabel: 'Poziom trudności',
  langLabel: 'Język',
  lightingLabel: 'Światło',
  governorLabel: 'Regulator klatek',
  volumeLabel: 'Głośność',
  on: 'Wł.',
  off: 'Wył.',
  loadedIn: (s) => `Wczytano w ${s.toFixed(2)} s`,
  lightingNames: {
    clearNoon: 'Południe (100 tys. lx)',
    lateAutumn: 'Późne popołudnie (30°)',
    goldenHour: 'Złota godzina (12°)',
    overcast: 'Pochmurno (8 tys. lx)',
  },
  mapNames: {
    crossing: 'Przeprawa (M1)',
    openField: 'Otwarte pole',
    forest: 'Bór (M2)',
    valley: 'Dolina (M3–M4)',
    fortress: 'Twierdza (M5)',
    triangle: 'Trzech panów (860 m)',
  },
  modeNames: {
    skirmish: 'Potyczka',
    defence: 'Obrona (9 min + 10 fal)',
    tutorial: 'Samouczek (7 kroków)',
    campaign: 'Kampania (7 misji)',
  },
  difficultyNames: {
    easy: 'Łatwy',
    normal: 'Średni',
    hard: 'Trudny',
  },
  personalityNames: {
    builder: 'Gospodarz (Rozwój osady)',
    raider: 'Zagończyk (Szybkie najazdy)',
    knight: 'Rycerz (Ciężka jazda i oblężenie)',
  },
  startAgeLabel: 'Epoka startowa',
  fastAgesLabel: 'Szybkie epoki (-35% kosztu i czasu)',
  woundedLine: (n, beds) => `Ranni: ${n} / ${beds} posłań. Wyleczeni wracają do swojego pułku.`,
  woundedHint: 'Ranni. Wyleczeni wracają do pułku tego samego rodzaju, który odpoczywa przy donżonie, koszarach lub kaplicy. Kaplica ratuje ich więcej i leczy szybciej.',
  caravansLabel: 'Karawany',
  caravansHint: 'Targ wysyła nadmiar towarów na skraj mapy i dostaje za nie więcej złota niż na miejscu. Wrogi pułk może ograbić wóz; twój pułk obok go ochroni.',
  caravanOut: (load, gold) => `Karawana wiezie ${load}, zarobi ${gold} zł`,
  caravanBack: (gold) => `Karawana wraca, wiezie ${gold} zł`,
  caravansWait: 'Następna karawana ruszy, gdy będzie nadmiar towarów',
  caravansOff: 'Karawany nie wyruszają',
  caravanAlerts: {
    caravanHome: (g) => `Karawana wróciła: +${g} zł`,
    caravanLost: (g) => `Wróg ograbił twoją karawanę (${g} zł)`,
    caravanRobbed: (g) => `Zdobyta karawana wroga: +${g} zł`,
  },
  armySizeLabel: 'Limit armii',
  armySizeHint: 'Potyczka: ilu ludzi może mieć każda strona. W większej armii żołnierz mniej je i bierze mniejszy żołd, a przeciwnik zbiera więcej oddziałów, zanim uderzy. 300 jest dla mocnego komputera.',
  weatherLabel: 'Pogoda',
  weatherHint: 'Deszcz: muszkiety zawodzą i wolniej się ładują, łuki gorzej celują, pożary gasną. Błoto: konnica, działa i wozy zwalniają poza ulicami i drogami, a szarże są słabsze.',
  rainNow: 'Deszcz',
  mudNow: 'Błoto',
  rainBegins: 'Zaczyna padać: muszkiety zawodzą, ziemia zmienia się w błoto',
  rainEnds: 'Deszcz ustał, ziemia wkrótce wyschnie',
  pointsVictoryLabel: 'Zwycięstwo przez punkty',
  pointsVictoryHint: (m) => `Utrzymaj większość punktów (kopalnia, kamieniołom, wieś) przez ${m} minut, a wygrasz. Zegar stoi, gdy wróg któryś zajmuje.`,
  pointsMine: 'Ty',
  hoverRouting: 'ucieczka',
  hoverWater: 'Woda / bród',
  hoverForest: 'Las (−35% celności pocisków)',
  pointsLeadAlert: (who, left) => `${who}: ${Math.round(left / 60)} min do zwycięstwa przez punkty`,
  outcomeReasons: {
    armyLost: 'W polu nie została żadna armia.',
    bastionCaptured: 'Bastion zdobyty.',
    campCleared: 'Obóz wroga rozbity.',
    campLost: 'Twój obóz padł.',
    defenceSurvived: 'Osada przetrwała wszystkie fale.',
    enemyKeepDestroyed: 'Padł ostatni donżon wroga.',
    fortressCaptured: 'Twierdza zdobyta.',
    greatArmyRaised: 'Wielka armia gotowa.',
    imperialCorpsBroken: 'Korpus cesarski rozbity.',
    invadersDefeated: 'Najeźdźcy pobici.',
    keepLost: 'Twój donżon padł.',
    pointsHeld: 'Punkty strategiczne utrzymane.',
    pointsLost: 'Rywal zbyt długo trzymał punkty strategiczne.',
    tributePaid: 'Danina zapłacona.',
    tutorialComplete: 'Znasz już podstawy.',
    villageRetaken: 'Wieś odbita.',
  },
  eraNames: ['Średniowiecze', 'Wczesna nowożytność', 'XIX wiek'],
  controlsHint: 'LPM: zaznacz · PPM: rozkaz · Przytrzymaj PPM+obrót / Ctrl: pozycja i kierunek · Shift: kolejka · Spacja: Pauza · G: droga · R: obrót · Ctrl+1–9: grupy',

  tabBuild: 'Budowa',
  tabRecruit: 'Rekrutacja',
  tabProduction: 'Produkcja',
  branchNames: {
    town: 'Osada',
    materials: 'Surowce',
    food: 'Żywność',
    craft: 'Rzemiosło',
    military: 'Wojsko',
  },
  toolRoad: 'Droga brukowana',
  toolWall: 'Mur kamienny',
  toolGate: 'Brama',
  cancelTool: 'Anuluj',
  rotateBtn: '↻ Obróć',
  rotateHint: 'R: Obrót · PPM: Anuluj',
  lineToolHint: 'Stuknij start → stuknij koniec',
  poseToolHint: 'Dotknij miejsca i przeciągnij kierunek',
  multiSelectBtn: '+ Wiele',
  selectAllBtn: 'Wszystkie',
  confirmYes: '✓ Tak',
  confirmNo: '✕ Nie',
  confirmTurn: '↻ Obróć',
  hintConfirmBuild: 'Postawić tutaj? Tak / Nie · Obróć: drzwi w inną stronę · Stuknij indziej: przesuń',
  turnOneStreet: 'Na siatce drzwi patrzą na ulicę: tu jest tylko jedna (wyłącz siatkę [T] albo wybierz róg)',
  foldHudTip: 'Zwiń panel poleceń',
  unfoldHudTip: 'Rozwiń panel poleceń',
  buildHintLine: 'Kliknij mapę aby postawić · R: obróć drzwi · T: siatka ulic · PPM: anuluj',

  popLabel: 'Ludność',
  freeCarriersLabel: 'Wolni',
  armyLabel: 'Wojsko',
  upkeepUnpaid: 'BRAK ŻOŁDU (-15 Morale)',
  armyStarving: 'GŁÓD WOJSKA (-25 Morale)',
  bottlenecksTitle: 'Wąskie gardła (kliknij, aby skoczyć)',
  noBottlenecks: 'Wszystkie warsztaty pracują płynnie.',
  prodHeaderGood: 'Towar',
  prodHeaderStock: 'Stan',
  prodHeaderRate: '/min',
  prodHeaderNet: 'Netto',

  levelLabel: 'Poz.',
  hpLabel: 'PZ',
  residentsLabel: 'Mieszkańcy',
  upgradeBtn: 'Ulepsz',
  upgradeMaxLevel: (lvl) => `Maksymalny poziom (P${lvl})`,
  upgradeNeedsKeep: (lvl) => `Nie można ulepszyć: wymaga Grodu Poz. ${lvl}`,
  upgradeMissing: (list) => `Brakuje surowców: ${list}`,
  upgradeWaitBuild: (pct) => `Dokończ budowę (${pct}%), aby ulepszyć`,
  upgradeInProgress: (lvl, pct) => `Trwa ulepszanie → P${lvl} (${pct}%)`,
  sawmillHint: 'Tartak',
  demolishBtn: 'Wyburz (50%)',
  rebuildRuinBtn: 'Odbuduj (50%)',
  pauseShopBtn: 'Wstrzymaj',
  resumeShopBtn: 'Wznów',
  marketSell: 'Sprzedaj 10',
  marketBuy: 'Kup 10',
  ordersLabel: 'Zamówienia',
  orderEquipTitle: 'Zamów wyposażenie dla jednostki (kliknij ikonę):',
  clearOrdersBtn: 'Zeruj zamówienia',
  transportLabel: 'Transport',
  transportLevels: ['Pieszo (8)', 'Taczki (14)', 'Wozy konne (20, +35% pr.)'],
  transportUpgradeBtn: 'Ulepsz transport',
  transportUpgrading: (name, pct) => `Ulepszanie transportu → ${name} (${pct}%)`,
  statusLabels: {
    constructing: 'W budowie',
    upgrading: 'Ulepszanie',
    working: 'Pracuje',
    paused: 'Wstrzymany',
    noWorker: 'Brak pracownika',
    noInput: 'Brak surowców',
    yardFull: 'Pełny plac',
    idle: 'Bezczynny',
    burning: 'Płonie!',
    ruin: 'Ruina',
  },

  moraleLabel: 'Morale',
  fatigueLabel: 'Zmęczenie',
  ammoLabel: 'Proch',
  repairBtn: 'Napraw',
  repairAllBtn: 'Napraw wszystko',
  repairStopBtn: 'Przerwij naprawę',
  repairHint: 'Budowniczowie naprawiają za część kosztu budowy. Mury wymagają kamienia i spokoju od wroga.',
  siegeGear: { ladders: { icon: '🪜', name: 'Drabiny' }, tower: { icon: '🏰', name: 'Wieża oblężnicza' } },
  siegeGearHint: 'Potem rozkaż atak na mur wroga: pułk przystawi sprzęt i przejdzie górą. Konnica i działa tamtędy nie przejdą.',
  siegeGearDropHint: 'Dotknij, aby porzucić.',
  alertLabels: {
    enemyInVillage: 'Wróg we wsi',
    enemyAtKeep: 'Wróg pod donżonem',
    hunger: 'Wojsko głoduje',
    regimentRout: 'Pułk ucieka',
    regimentLost: 'Utracony pułk',
    buildingLost: 'Utracony budynek',
    wallBreached: 'Wyłom w murze',
    wallScaled: 'Wróg wchodzi na mur',
    fire: 'Pożar',
    yardFull: 'Pełny skład',
    pointCaptured: 'Punkt zdobyty',
    tributePaid: 'Danina zapłacona',
    townFell: 'Miasto upadło',
  },
  dismountBtn: 'Spiesz',
  remountBtn: 'Na koń',
  captainAlive: 'Kapitan żywy',
  captainFallen: 'Kapitan poległ (-1 Atak, -10 Morale)',
  armyCaptainBadge: 'Wódz Armii (+6 Morale w promieniu 45 m)',
  makeGeneralBtn: '👑 Wódz tutaj',
  makeGeneralTip: 'Przenieś Wodza armii do tego oddziału (+6 Morale w promieniu 45 m; −10 morale całej armii gdy oddział ucieknie lub polegnie)',
  generalFellMine: 'Wódz poległ! (−10 morale armii)',
  generalFellEnemy: 'Wódz wroga poległ!',
  veteranLabel: 'Weteran',
  routingLabel: 'UCIEKA',
  shatteredLabel: 'ROZBITY',
  limberingLabel: 'Zaprzęga',
  unlimberingLabel: 'Odprzęga',
  limberedLabel: 'W zaprzęgu',
  limberBtn: 'Zaprzęgnij',
  unlimberBtn: 'Rozstaw',
  cancelPlannedRoadsBtn: 'Anuluj plan. drogi',
  lowPowderWarning: 'BRAK PROCHU',
  formations: {
    line: 'Linia',
    column: 'Kolumna',
    schiltron: 'Jeż',
    wedge: 'Klin',
    loose: 'Luźny',
    square: 'Czworobok',
  },
  stances: {
    hold: 'Stój',
    guard: 'Warta',
    skirmish: 'Harcownik',
    shieldWall: 'Mur tarcz',
    pikeWall: 'Ściana pik',
    volleyFire: 'Ogień salwowy',
  },
  ranksLabel: 'Szeregi',
  setPoseBtn: '⌖ Ustaw szyk',
  setPoseHint: 'Tapnij przycisk lub przytrzymaj palec na mapie i przeciągnij, aby ustawić miejsce i front oddziału',
  saveFormationBtn: '⚑ Zapisz formację',
  savedFormationsLabel: 'Formacje',
  marchBtn: 'Marsz',
  runBtn: 'Bieg (R)',
  gallopBtn: 'Galop (R)',
  holdFireLabel: 'Wstrzymaj ogień',
  fallbackBtn: 'Odwrót',
  reinforceBtn: 'Uzupełnij',
  refitBtn: 'Przezbrój',
  mergeBtn: 'Połącz',
  disbandBtn: 'Rozwiąż',
  priorityHeader: 'Prio.',
  jumpKeepBtn: 'Gród',
  jumpRival1Btn: 'Karmazyn',
  jumpRival2Btn: 'Ochra',
  captureYieldHints: {
    mine: '+8 Rudy, +6 Złota/min',
    quarry: '+10 Kamienia, +6 Złota/min',
    village: '+18 Złota, +6 Zboża/min',
  },
  unitCounterHint: {
    militia: 'Milicja z dzidą i tarczą (limit 115 m od grodu). Przezbrój później w koszarach.',
    pikemen: 'Skórznie, pika i mniejsza tarcza — kontrują lekką i ciężką jazdę.',
    archers: 'Skórznie i długi łuk — salwy na 80 m niszczą milicję i nieosłoniętych.',
    swordsmen: 'Pełna zbroja, miecz i tarcza — dominują w walce piechoty; słabi na rycerzy.',
    halberdiers: 'Lancknechci w półzbroi z piką 3,6 m i dużą tarczą — stają w ścianie pik i tarcz.',
    crossbowmen: 'Skórznie i kusza — bełty przebijają 60% pancerza ciężkozbrojnych.',
    lightCav: 'Skórznie, piki, miecze i tarcze — szybkie oskrzydlenie strzelców i dział.',
    heavyCav: 'Rycerze ciężkozbrojni z kopią, mieczem i tarczą — miażdżąca szarża.',
    cannon: 'Płaski ogień 88 m z rykoszetem burzy mury i baszty; zaprzęg 12 s, chroń przed jazdą.',
    mortar: 'Stromy ostrzał 112 m ponad murami; min. zasięg 35 m, rozstawianie 20 s.',
    musketeers: 'Epoka II: salwy muszkietów przebijają 75% pancerza i tarcz; osłaniaj pikinierami przed jazdą.',
    cuirassiers: 'Epoka II: kirys i szarża ciężkiej jazdy; rozbija muszkieterów i mieczników, słabsi na piki.',
    dragoons: 'Epoka II: konni strzelcy z karabinkiem; mogą się spieszyć i walczyć jak muszkieterzy.',
    falconets: 'Epoka II: lekkie działa 2-konne (110 m, zaprzęg 6 s); szybki ogień z rykoszetem przeciw piechocie.',
    culverins: 'Epoka II: ciężkie kolubryny 4-konne (170 m, zaprzęg 15 s); dalekosiężny ostrzał murów i kolumn.',
    lineInfantry: 'Epoka III: karabiny skałkowe i bagnety — zabójcze salwy ORAZ skuteczna obrona przed jazdą.',
    riflemen: 'Epoka III: gwintowane sztucery na 130 m — ignorują osłonę lasu, słabi na jazdę.',
    hussars: 'Epoka III: błyskawiczna szarża kawalerii — miażdży strzelców i działa, słabi na bagnety i piki.',
    horseGuns: 'Epoka III: szybka artyleria konna 4-konna (140 m, zaprzęg 5 s, 2,8 m/s); błyskawicznie flankuje czworoboki.',
    fieldGuns: 'Epoka III: ciężka bateria 12-funtowa (210 m, 20 m rykoszetu); dominuje w pojedynkach artyleryjskich.',
  },

  buildings: {
    keep: 'Gród',
    house: 'Dom',
    storehouse: 'Magazyn',
    market: 'Targ',
    tavern: 'Karczma',
    chapel: 'Kaplica',
    well: 'Studnia',
    cathedral: 'Katedra',
    townHall: 'Ratusz',
    manufactory: 'Manufaktura',
    woodcutter: 'Drwal',
    sawmill: 'Tartak',
    forester: 'Leśniczówka',
    hunter: 'Łowczy',
    quarry: 'Kamieniołom',
    farm: 'Gospodarstwo',
    fisher: 'Chata rybaka',
    windmill: 'Młyn',
    bakery: 'Piekarnia',
    brewery: 'Browar',
    pigFarm: 'Chlewnia',
    butcher: 'Rzeźnik',
    vineyard: 'Winnica',
    winery: 'Winiarnia',
    tannery: 'Garbarnia',
    ironMine: 'Kopalnia żelaza',
    smelter: 'Huta',
    smithy: 'Kuźnia',
    armourer: 'Płatnerz',
    fletcher: 'Łuczarz',
    stable: 'Stajnia',
    gunsmith: 'Rusznikarz',
    powderMill: 'Prochownia',
    barracks: 'Koszary',
    gunFoundry: 'Ludwisarnia',
    watchtower: 'Baszta',
    gate: 'Brama',
    ruin: 'Ruiny domu',
    campTent: 'Obóz rozbójników',
  },
  units: {
    militia: 'Milicja',
    pikemen: 'Pikinierzy',
    archers: 'Łucznicy',
    swordsmen: 'Miecznicy',
    halberdiers: 'Lancknechci',
    crossbowmen: 'Kusznicy',
    lightCav: 'Lekka jazda',
    heavyCav: 'Rycerze ciężkozbrojni',
    cannon: 'Działo polowe',
    mortar: 'Moździerz',
    musketeers: 'Muszkieterzy',
    cuirassiers: 'Kirasjerzy',
    dragoons: 'Dragoni',
    falconets: 'Falkonety',
    culverins: 'Kolubryny',
    lineInfantry: 'Piechota liniowa',
    riflemen: 'Strzelcy',
    hussars: 'Huzarzy',
    horseGuns: 'Artyleria konna',
    fieldGuns: 'Bateria polowa',
  },
  goods: {
    gold: 'Złoto',
    timber: 'Drewno',
    planks: 'Deski',
    stone: 'Kamień',
    grain: 'Zboże',
    flour: 'Mąka',
    bread: 'Chleb',
    fish: 'Ryby',
    meat: 'Mięso',
    sausages: 'Kiełbasy',
    hides: 'Skóry',
    grapes: 'Winogrona',
    wine: 'Wino',
    ale: 'Piwo',
    ironOre: 'Ruda żelaza',
    iron: 'Żelazo',
    weapons: 'Broń',
    leatherArmour: 'Skórznie',
    mail: 'Kolczugi',
    bows: 'Łuki',
    horses: 'Konie',
    muskets: 'Muszkiety',
    powder: 'Proch',
  },
  placementReasons: {
    ok: 'Miejsce prawidłowe',
    outOfBounds: 'Poza granicą mapy',
    water: 'Nie można budować na wodzie',
    mountain: 'Niedostępny stok górski',
    tooSteep: 'Zbyt stromy teren (> 2,2 m różnicy)',
    outOfReach: 'Poza zasięgiem grodu',
    tooCloseEnemyKeep: 'Zbyt blisko grodu wroga (< 90 m)',
    blocked: 'Miejsce zajęte przez inny obiekt',
    needsForest: 'Wymaga lasu w promieniu 26 m',
    needsLake: 'Wymaga wody w promieniu 16 m',
    needsStone: 'Wymaga skał w promieniu 15 m',
    needsOre: 'Wymaga rudy żelaza w promieniu 15 m',
    needsKeep: 'Wymaga wyższego poziomu Grodu / Epoki',
    onlyOne: 'Unikalna Wielka Budowla (tylko 1 na osadę)',
    maxBuildings: 'Osiągnięto limit 64 budynków',
    insufficientResources: 'Za mało złota',
  },

  startCampaignBtn: 'Kampania (7 misji)',
  startSkirmishBtn: 'Potyczka',
  startDefenceBtn: 'Obrona',
  startTutorialBtn: 'Samouczek',
  launchMatchBtn: 'Rozpocznij grę',
  backBtn: 'Wstecz',
  payTributeBtn: 'Zapłać daninę (600 zł / 200 chleba / 40 broni)',
  saveLoadTitle: 'Zapis i wczytanie gry',
  saveSlotBtn: 'Zapisz',
  loadSlotBtn: 'Wczytaj',
  emptySlot: 'Pusty slot',
  exportJsonBtn: 'Eksport JSON',
  importJsonBtn: 'Import JSON',
  victoryTitle: 'ZWYCIĘSTWO',
  defeatTitle: 'PORAŻKA',
  nextMissionBtn: 'Następna misja',
  returnMenuBtn: 'Menu główne',
  quitGameBtn: 'Wyjdź z gry',
  quitGameHint: 'Zamyka program. F11 przełącza pełny ekran i okno.',
  killsLabel: 'Pokonani wrogowie',
  lossesLabel: 'Straty własne',
  timeLabel: 'Czas',
  missions: {
    1: {
      title: 'I. Danina pograniczna',
      objective: 'Zapłać daninę (600 zł, 200 chleba, 40 broni) przed 30:00 — lub odeprzyj najazd.',
      briefing: 'Wysłannik sąsiedniego pana żąda ciężkiej daniny za przeprawą. Rozbuduj żywą osadę i albo spłać daninę na czas, albo zablokuj bród pikinierami.',
    },
    2: {
      title: 'II. Mroczny Bór',
      objective: 'Zniszcz obóz rozbójników na wschodniej polanie.',
      briefing: 'Rozbójnicy nękają drwali z ufortyfikowanej polany w głębi boru. Pilnuj skrzydeł — patrole wracają na odsiecz w 5. i 10. minucie.',
    },
    3: {
      title: 'III. Osada w Dolinie',
      objective: 'Zdobądź i utrzymaj środkową osadę przez 20 sekund.',
      briefing: 'Między dwoma grzbietami leży spichlerz doliny. Zajmij osadę zanim z przełęczy wschodniej nadciągnie odsiecz w 12. minucie.',
    },
    4: {
      title: 'IV. Wielki Zaciąg',
      objective: 'Ulepsz Gród do poziomu 3 i wystaw 160 żołnierzy w 10 oddziałach.',
      briefing: 'Zaczynasz w zdobytym środkowym mieście z własnym Grodem i zapasami. Odbuduj ruiny, rozwiń gospodarkę, odeprzyj drobne najazdy po 25. minucie i wystaw wielką armię.',
    },
    5: {
      title: 'V. Donżon Twierdzy',
      objective: 'Wyłom mur twierdzy i pokonaj gwardię na wewnętrznym dziedzińcu.',
      briefing: 'Twoje oddziały i artyleria czekają przy południowej osadzie po Twojej stronie rzeki. Najpierw rozbuduj zaplecze, potem przepraw działa i moździerze i zdobądź twierdzę.',
    },
    6: {
      title: 'VI. Bastion Epoki Prochu',
      objective: 'Uciszyć działa bastionu Epoki 2 i pokonać Gwardię Prochową.',
      briefing: 'Nadeszła nowa epoka. Poprowadź wczesnonowożytną armię muszkieterów, dragonów, kirasjerów i dział polowych przeciw ufortyfikowanemu bastionowi. Dbaj o dostawy prochu z Prochowni i formuj Czworobok przeciw wypadom jazdy!',
    },
    7: {
      title: 'VII. Pole Artylerii',
      objective: 'Przełam XIX-wieczną Wielką Baterię i rozbij Korpus Karmazynu.',
      briefing: 'Stal i proch rządzą otwartym polem. Poprowadź Piechotę Liniową, Strzelców, Huzarów, Artylerię Konną i Polową w decydującej bitwie Epoki 3. Pilnuj skrzydeł przed szarżą huzarów w 8. minucie i utrzymuj produkcję Manufaktury oraz Prochowni!',
    },
  },
  tutorialSteps: {
    buildWoodcutter: '1. Postaw Drwala obok lasu',
    buildFarmAndHouse: '2. Zbuduj Gospodarstwo i Dom dla osadników',
    buildMillAndBakery: '3. Postaw Młyn i Piekarnię do wypieku chleba',
    buildQuarry: '4. Postaw Kamieniołom przy jasnoszarych skałach kamienia (◇ na minimapie)',
    recruitMilitia: '5. Zrekrutuj Pospolite ruszenie w Grodzie',
    moveRegiment: '6. Zaznacz oddział i wyślij go PPM w marsz',
    buildBarracks: '7. Zbuduj Koszary dla wyszkolonego wojska',
  },
  waveLabel: (n) => `Fala ${n} / 10`,
  tributeCountdown: (sec) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  },
  rallyPointBtn: 'Punkt zbiórki',
  rallyPointClearBtn: 'Usuń zbiórkę',
  rallyPointHint: 'Kliknij / tapnij teren, aby ustawić punkt zbiórki (lub PPM bezpośrednio)',
  rallyPointSet: 'Ustawiono punkt zbiórki',
  staminaLabel: 'Kondycja',
  staminaFresh: 'Świeży',
  staminaWinded: 'Zadyszka',
  staminaTired: 'Zmęczony',
  staminaExhausted: 'Wyczerpany',
  bottleneckJumpHint: 'Kliknij, aby przenieść kamerę na zablokowany warsztat',
  pwaUpdateAvailable: 'Dostępna aktualizacja',
  pwaUpdateRefresh: 'Odśwież',
  mapPreviewKeep: 'Twój Gród',
  mapPreviewEnemy: 'Wróg',
  mapPreviewPoint: 'Punkt przejęcia',
  mapPreviewFord: 'Bród / Most',
};

export const STRINGS: Record<LangCode, Strings> = { en: EN, pl: PL };

export function qualityLabel(s: Strings, q: QualityPreset): string {
  if (q === 'ultra') return s.qualityUltra;
  if (q === 'high') return s.qualityHigh;
  if (q === 'low') return s.qualityLow;
  if (q === 'veryLow') return s.qualityVeryLow;
  return s.qualityMinimal;
}
