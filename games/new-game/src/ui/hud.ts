// Stage 6 Complete Bilingual Medieval RTS HUD, Minimap, Menus, Campaign & End-Screen Charts.
// All DOM lives cleanly inside #loading, #ui, #hud, and #stats (title-safe & mobile-landscape responsive).

import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import {
  ALL_GOODS,
  ALL_UNIT_TYPES,
  BUILDING_DEFS,
  CAMPAIGN,
  COMBAT,
  ECONOMY,
  EQUIPMENT_GOODS,
  GOOD_TO_WORKSHOP,
  GOOD_VALUE_GOLD,
  isEquipmentWorkshop,
  POINTS_VICTORY,
  SIEGE_GEAR,
  TRANSPORT_LEVELS,
  UNIT_DEFS,
  WORLD,
  type BuildingBranch,
  type BuildingTypeId,
  type EraNumber,
  type GoodId,
  type LangCode,
  type LightingPresetId,
  type QualityPreset,
  type ResourceMap,
  type SiegeGearKind,
  type UnitTypeId,
} from '../config.ts';
import type { PlacementTool, TouchPendingPlacementView } from '../app/input.ts';
import { countAliveSoldiers, countSideArmyMen, getArmyCap } from '../sim/combat.ts';
import { hasResources, inspectBuildingUpgrade, inspectRegimentReinforce, inspectTransportUpgrade } from '../sim/commands.ts';
import { computeProductionRates, countFoodRationsInStock, countPopulation, eraOfSide, findKeep, getMarketTradeMultipliers, listBottlenecks } from '../sim/economy.ts';
import { ALL_MAP_IDS } from '../sim/maps.ts';
import { canRepair, damagedWalls, repairCost } from '../sim/fire.ts';
import { infirmaryOf, woundedBeds } from '../sim/wounded.ts';
import { canCarrySiegeGear } from '../sim/siege.ts';
import type { TerrainField, MapLayoutId } from '../sim/terrain.ts';
import type {
  AiPersonality,
  BuildingEntity,
  CampaignMissionId,
  Difficulty,
  FormationKind,
  GameMode,
  PlacementRejectionReason,
  RegimentEntity,
  SimCommand,
  SimWorldState,
  StanceKind,
} from '../sim/types.ts';
import { listSaveSlots, loadCampaignProgress } from './campaignStore.ts';
import { goodSvgIcon } from './icons.ts';
import { renderMapPreviewSvg } from './mapPreviewSvg.ts';
import { offlineManager, type OfflineStatus } from './offlineCache.ts';
import { setPwaUpdaterLang } from './pwaUpdate.ts';
import { qualityLabel, STRINGS, type Strings } from './strings.ts';

/** A mouse, so a computer: what only a strong machine draws well is offered there. */
function onPc(): boolean {
  return !window.matchMedia?.('(pointer: coarse)').matches;
}

export interface HudCallbacks {
  readonly onLaunchGame: (cfg: {
    mode: GameMode;
    mapId: MapLayoutId;
    difficulty: Difficulty;
    aiPersonality: AiPersonality;
    missionId?: CampaignMissionId;
    startAge?: EraNumber;
    fastAges?: boolean;
    pointsVictory?: boolean;
    weather?: boolean;
    armyCap?: number;
    showcaseMode?: boolean;
  }) => void;
  readonly onResume: () => void;
  readonly onRestart: () => void;
  readonly onTogglePause: () => void;
  readonly onSetSpeed: (speed: 0.5 | 1 | 2) => void;
  readonly onOpenPauseMenu: () => void;
  readonly onRunBenchmark: () => void;
  readonly onRotateCamera: (deltaYawRad: number) => void;
  readonly onJumpCamera: (x: number, z: number) => void;
  readonly onMinimapOrder: (x: number, z: number) => void;
  readonly onChangeLighting: (preset: LightingPresetId) => void;
  readonly onToggleGovernor: (enabled: boolean) => void;
  readonly onChangeQuality: (quality: QualityPreset) => void;
  readonly onChangeLang: (lang: LangCode) => void;
  readonly onChangeVolume: (vol01: number) => void;
  readonly onExecute: (cmd: SimCommand) => boolean;
  readonly onSelectTool: (tool: PlacementTool) => void;
  readonly onRotatePlacement: () => void;
  readonly onConfirmTouchPlacement?: () => void;
  readonly onCancelTouchPlacement?: () => void;
  readonly onSelectRegiment: (id: number, additive: boolean, jump: boolean) => void;
  readonly onSelectBuilding?: (id: number | null) => void;
  readonly onToggleMultiSelect: () => void;
  readonly onSelectAllRegiments: () => void;
  readonly onSaveSlot: (slot: 1 | 2 | 3) => void;
  readonly onLoadSlot: (slot: 1 | 2 | 3) => void;
  readonly onExportSave: () => void;
  readonly onImportSave: (json: string) => void;
  readonly onNextMission: () => void;
}

export interface PerfSnapshot {
  readonly fps: number;
  readonly frameMs: number;
  readonly governorLabel: string;
  readonly governorEnabled: boolean;
  readonly renderScale: number;
  readonly cpuSummary: string;
  readonly gpuSummary: string;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly ev100: number;
  readonly lightingPreset: LightingPresetId;
  readonly quality: QualityPreset;
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly toneMapping: string;
  readonly simTimeS: number;
  readonly paused: boolean;
}

const LIGHTING_ORDER: readonly LightingPresetId[] = ['clearNoon', 'lateAutumn', 'goldenHour', 'overcast'];
const BUILD_BRANCHES: readonly BuildingBranch[] = ['town', 'materials', 'food', 'craft', 'military'];
const MARKET_GOODS: readonly GoodId[] = ALL_GOODS.filter((g) => g !== 'gold');
const RANK_CHOICES: readonly number[] = [1, 2, 3, 4, 6];

const GOOD_ICONS: Record<GoodId, string> = {
  gold: goodSvgIcon('gold'),
  timber: goodSvgIcon('timber'),
  planks: goodSvgIcon('planks'),
  stone: goodSvgIcon('stone'),
  grain: goodSvgIcon('grain'),
  flour: goodSvgIcon('flour'),
  bread: goodSvgIcon('bread'),
  fish: goodSvgIcon('fish'),
  meat: goodSvgIcon('meat'),
  sausages: goodSvgIcon('sausages'),
  grapes: goodSvgIcon('grapes'),
  wine: goodSvgIcon('wine'),
  ale: goodSvgIcon('ale'),
  hides: goodSvgIcon('hides'),
  leatherArmour: goodSvgIcon('leatherArmour'),
  ironOre: goodSvgIcon('ironOre'),
  iron: goodSvgIcon('iron'),
  weapons: goodSvgIcon('weapons'),
  mail: goodSvgIcon('mail'),
  bows: goodSvgIcon('bows'),
  horses: goodSvgIcon('horses'),
  muskets: goodSvgIcon('muskets'),
  powder: goodSvgIcon('powder'),
};

const UNIT_ICONS: Record<UnitTypeId, string> = {
  militia: '🪓',
  pikemen: '🔱',
  archers: '🏹',
  swordsmen: '⚔',
  halberdiers: '⚜',
  crossbowmen: '🎯',
  lightCav: '🐎',
  heavyCav: '🏇',
  cannon: '💣',
  mortar: '☄',
  musketeers: '🔫',
  cuirassiers: '🛡',
  dragoons: '🐎',
  falconets: '⇢',
  culverins: '⇉',
  lineInfantry: '🎖',
  riflemen: '🎯',
  hussars: '🪶',
  horseGuns: '⇝',
  fieldGuns: '⇛',
};

const EQUIP_ORDER_UNITS: readonly UnitTypeId[] = [
  'pikemen',
  'archers',
  'swordsmen',
  'halberdiers',
  'crossbowmen',
  'lightCav',
  'heavyCav',
];

function formatCostShort(cost: ResourceMap): string {
  const abbr: Partial<Record<GoodId, string>> = {
    gold: 'g',
    timber: 't',
    planks: 'pl',
    stone: 's',
    weapons: 'wpn',
    leatherArmour: 'lea',
    mail: 'ml',
    bows: 'bw',
    horses: 'hr',
    iron: 'ir',
    muskets: 'msk',
    powder: 'pwd',
  };
  const parts: string[] = [];
  for (const k of Object.keys(cost) as GoodId[]) {
    const v = cost[k];
    if (v && v > 0) parts.push(`${v}${abbr[k] ?? k}`);
  }
  return parts.join(' ');
}

function unitAbbr(u: UnitTypeId): string {
  switch (u) {
    case 'militia': return 'MIL';
    case 'pikemen': return 'PIK';
    case 'archers': return 'ARC';
    case 'swordsmen': return 'SWD';
    case 'halberdiers': return 'HLB';
    case 'crossbowmen': return 'XBW';
    case 'lightCav': return 'LCV';
    case 'heavyCav': return 'HCV';
    case 'cannon': return 'CNN';
    case 'mortar': return 'MRT';
    case 'musketeers': return 'MSK';
    case 'cuirassiers': return 'CUR';
    case 'dragoons': return 'DRG';
    case 'falconets': return 'FLC';
    case 'culverins': return 'CLV';
    case 'lineInfantry': return 'LIN';
    case 'riflemen': return 'RFL';
    case 'hussars': return 'HUS';
    case 'horseGuns': return 'HGN';
    case 'fieldGuns': return 'FGN';
  }
}

export class GameHud {
  private readonly loadingEl: HTMLDivElement;
  private readonly loadingStageEl: HTMLDivElement;
  private readonly loadingBarFillEl: HTMLDivElement;

  private readonly uiRoot: HTMLDivElement;
  private readonly startMenuEl: HTMLDivElement;
  private readonly pauseMenuEl: HTMLDivElement;
  private readonly endModalEl: HTMLDivElement;
  private readonly benchModalEl: HTMLDivElement;
  private readonly benchPreEl: HTMLPreElement;
  private readonly benchStatusEl: HTMLDivElement;
  private readonly benchCopyBtn: HTMLButtonElement;

  private readonly hudEl: HTMLDivElement;
  private readonly resBarEl: HTMLDivElement;
  private readonly objStripEl: HTMLDivElement;
  private readonly speedBarEl: HTMLDivElement;
  private readonly pauseBadgeEl: HTMLSpanElement;
  private readonly drawerEl: HTMLDivElement;
  private readonly drawerBodyEl: HTMLDivElement;
  private readonly alertsEl: HTMLDivElement;
  private readonly inspectorEl: HTMLDivElement;
  private readonly regStripEl: HTMLDivElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly minimapJumpBarEl: HTMLDivElement;
  private readonly hoverTipEl: HTMLDivElement;
  private readonly regCardsLayerEl: HTMLDivElement;
  private readonly regCardPool: HTMLDivElement[] = [];
  private readonly regCardKeys: string[] = [];
  private readonly regCardIds: number[] = [];
  private readonly projVec = new Vector3();
  private readonly statsEl: HTMLPreElement;
  private readonly touchConfirmEl: HTMLDivElement;
  private readonly touchConfirmYesBtn: HTMLButtonElement;
  private readonly touchConfirmNoBtn: HTMLButtonElement;
  private readonly touchConfirmTurnBtn: HTMLButtonElement;
  private readonly touchConfirmClearEl: HTMLDivElement;

  private minimapBase: ImageData | null = null;
  private minimapMapId: MapLayoutId | null = null;
  private minimapWorldSizeM: number = WORLD.sizeM;
  private minimapDragging = false;

  private lang: LangCode;
  private quality: QualityPreset;
  private lighting: LightingPresetId;
  private mapId: MapLayoutId;
  private volume = 0.65;
  private governorEnabled = true;
  private totalLoadS = 0;
  private lastBenchText = '';
  private simSpeed: 0.5 | 1 | 2 = 1;
  private paused = false;

  // Start menu sub-view state
  private menuView: 'home' | 'campaign' | 'skirmish' | 'defence' = 'home';
  private selMap: MapLayoutId;
  private selDiff: Difficulty = 'normal';
  private selPers: AiPersonality = 'raider';
  private selStartAge: EraNumber = 1;
  private selFastAges = false;
  private selPoints = true;
  private selWeather = true;
  private selArmyCap: number = COMBAT.skirmishArmyCap;
  private selMission: CampaignMissionId = 1;
  private lastJumpSig = '';

  // Gameplay HUD interactive tab state
  private activeTab: 'build' | 'recruit' | 'production' | 'buildings' | null = 'build';
  private activeBranch: BuildingBranch = 'town';
  private activeTool: PlacementTool = null;
  private multiSelectMode = false;
  private showResLabels = false;
  private hudCollapsed = false;
  private tempHintText: string | null = null;
  private tempHintUntilMs = 0;
  private hadAnySelection = false;
  private lastHudRefreshMs = 0;
  private lastDrawerRefreshMs = 0;
  private lastInspectorSig = '';
  private buildingJumpCursor = 0;
  private lastEndShown = false;

  // Latest snapshot refs for button handlers
  private latestState: SimWorldState | null = null;
  private latestSelectedRegs: ReadonlySet<number> = new Set();
  private latestSelectedBld: number | null = null;
  private latestGroups: ReadonlyMap<number, number[]> = new Map();
  private offlineBtns: HTMLButtonElement[] = [];

  constructor(
    parent: HTMLElement,
    initialLang: LangCode,
    initialQuality: QualityPreset,
    initialLighting: LightingPresetId,
    initialMap: MapLayoutId,
    initialVolume: number,
    private readonly cb: HudCallbacks,
  ) {
    this.lang = initialLang;
    this.quality = initialQuality;
    this.lighting = initialLighting;
    this.mapId = initialMap;
    this.selMap = initialMap;
    this.volume = initialVolume;

    // 1. Loading Screen
    this.loadingEl = document.createElement('div');
    this.loadingEl.id = 'loading';
    this.loadingEl.className = 'screen-modal';
    this.loadingStageEl = document.createElement('div');
    this.loadingStageEl.className = 'loading-stage';
    const barTrack = document.createElement('div');
    barTrack.className = 'loading-bar-track';
    this.loadingBarFillEl = document.createElement('div');
    this.loadingBarFillEl.className = 'loading-bar-fill';
    barTrack.appendChild(this.loadingBarFillEl);
    this.loadingEl.innerHTML = `<div class="panel"><h1>${this.str.title}</h1><p class="subtitle">${this.str.loading} (${this.str.qualityLabel}: ${qualityLabel(this.str, this.quality)})</p></div>`;
    this.loadingEl.querySelector('.panel')?.append(barTrack, this.loadingStageEl);
    parent.appendChild(this.loadingEl);

    // 2. Menus Root (#ui)
    this.uiRoot = document.createElement('div');
    this.uiRoot.id = 'ui';
    parent.appendChild(this.uiRoot);

    this.startMenuEl = document.createElement('div');
    this.startMenuEl.className = 'screen-modal hidden';
    this.pauseMenuEl = document.createElement('div');
    this.pauseMenuEl.className = 'screen-modal hidden';
    this.endModalEl = document.createElement('div');
    this.endModalEl.className = 'screen-modal hidden';
    this.benchModalEl = document.createElement('div');
    this.benchModalEl.className = 'screen-modal hidden';
    this.benchPreEl = document.createElement('pre');
    this.benchPreEl.className = 'bench-output';
    this.benchStatusEl = document.createElement('div');
    this.benchStatusEl.className = 'bench-status';
    this.benchCopyBtn = document.createElement('button');
    this.benchCopyBtn.className = 'btn';
    this.benchCopyBtn.addEventListener('click', () => {
      if (!this.lastBenchText) return;
      navigator.clipboard?.writeText(this.lastBenchText).catch(() => undefined);
      this.benchCopyBtn.textContent = this.str.copied;
      window.setTimeout(() => {
        this.benchCopyBtn.textContent = this.str.copy;
      }, 1500);
    });
    const benchClose = document.createElement('button');
    benchClose.className = 'btn';
    benchClose.textContent = this.str.close;
    benchClose.addEventListener('click', () => this.hideBenchmarkModal());
    const benchPanel = document.createElement('div');
    benchPanel.className = 'panel panel-wide';
    const benchRow = document.createElement('div');
    benchRow.className = 'btn-row';
    benchRow.append(this.benchCopyBtn, benchClose);
    benchPanel.append(this.benchStatusEl, this.benchPreEl, benchRow);
    this.benchModalEl.appendChild(benchPanel);
    this.uiRoot.append(this.startMenuEl, this.pauseMenuEl, this.endModalEl, this.benchModalEl);

    // 3. Gameplay HUD (#hud) — strictly title-safe!
    this.hudEl = document.createElement('div');
    this.hudEl.id = 'hud';
    this.hudEl.className = 'hidden';

    // Top bar: Row 1 = Resource bar flush at top; Row 2 = Objective/Era on left + Speed/Pause/Menu on right
    const topBar = document.createElement('div');
    topBar.className = 'rts-top-bar';
    this.resBarEl = document.createElement('div');
    this.resBarEl.className = 'rts-res-bar';
    const topSubRow = document.createElement('div');
    topSubRow.className = 'rts-top-sub';
    this.objStripEl = document.createElement('div');
    this.objStripEl.className = 'rts-obj-strip';
    this.pauseBadgeEl = document.createElement('span');
    this.pauseBadgeEl.className = 'pause-badge hidden';
    this.speedBarEl = document.createElement('div');
    this.speedBarEl.className = 'hud-group rts-speed-bar';
    topSubRow.append(this.objStripEl, this.pauseBadgeEl, this.speedBarEl);
    topBar.append(this.resBarEl, topSubRow);

    // Middle row: Open battlefield view + Right Alerts
    const midRow = document.createElement('div');
    midRow.className = 'rts-mid-row';

    this.alertsEl = document.createElement('div');
    this.alertsEl.className = 'rts-alerts';
    midRow.append(this.alertsEl);

    // Bottom row: Regiment Cards + Inspector + Bottom-Left Command Menu + Bottom-Right Minimap
    const botRow = document.createElement('div');
    botRow.className = 'rts-bot-row';

    const botCenter = document.createElement('div');
    botCenter.className = 'rts-bot-center';
    this.regStripEl = document.createElement('div');
    this.regStripEl.className = 'rts-reg-strip';
    this.inspectorEl = document.createElement('div');
    this.inspectorEl.className = 'rts-inspector hidden';
    this.drawerEl = document.createElement('div');
    this.drawerEl.className = 'rts-drawer';
    this.drawerBodyEl = document.createElement('div');
    this.drawerBodyEl.className = 'rts-drawer-body';
    this.drawerEl.appendChild(this.drawerBodyEl);
    botCenter.append(this.regStripEl, this.inspectorEl, this.drawerEl);

    const minimapWrap = document.createElement('div');
    minimapWrap.className = 'rts-minimap-wrap';
    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.width = 160;
    this.minimapCanvas.height = 160;
    this.minimapCanvas.className = 'rts-minimap';
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.minimapJumpBarEl = document.createElement('div');
    this.minimapJumpBarEl.style.display = 'flex';
    this.minimapJumpBarEl.style.gap = '3px';
    this.minimapJumpBarEl.style.marginTop = '4px';
    this.minimapJumpBarEl.style.justifyContent = 'space-between';
    minimapWrap.append(this.minimapCanvas, this.minimapJumpBarEl);

    botRow.append(botCenter, minimapWrap);

    this.hoverTipEl = document.createElement('div');
    this.hoverTipEl.className = 'rts-hover-tip hidden';

    // Touch building confirmation overlay (Yes/No above, transparent building gap in middle, Turn below)
    this.touchConfirmEl = document.createElement('div');
    this.touchConfirmEl.className = 'rts-touch-confirm hidden';
    const yesNoRow = document.createElement('div');
    yesNoRow.className = 'yesNo';
    this.touchConfirmYesBtn = document.createElement('button');
    this.touchConfirmYesBtn.className = 'yes';
    this.touchConfirmYesBtn.setAttribute('data-touch-confirm', 'yes');
    this.touchConfirmYesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onConfirmTouchPlacement?.();
    });
    this.touchConfirmNoBtn = document.createElement('button');
    this.touchConfirmNoBtn.className = 'no';
    this.touchConfirmNoBtn.setAttribute('data-touch-confirm', 'no');
    this.touchConfirmNoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onCancelTouchPlacement?.();
    });
    yesNoRow.append(this.touchConfirmYesBtn, this.touchConfirmNoBtn);
    this.touchConfirmClearEl = document.createElement('div');
    this.touchConfirmClearEl.className = 'clear';
    this.touchConfirmTurnBtn = document.createElement('button');
    this.touchConfirmTurnBtn.className = 'turn';
    this.touchConfirmTurnBtn.setAttribute('data-touch-confirm', 'turn');
    this.touchConfirmTurnBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onRotatePlacement();
    });
    this.touchConfirmEl.append(yesNoRow, this.touchConfirmClearEl, this.touchConfirmTurnBtn);

    try {
      this.hudCollapsed = localStorage.getItem('marchland.hudCollapsed') === '1';
    } catch {
      this.hudCollapsed = false;
    }

    this.regCardsLayerEl = document.createElement('div');
    this.regCardsLayerEl.className = 'reg-cards-layer';

    this.hudEl.append(this.regCardsLayerEl, topBar, midRow, botRow, this.hoverTipEl, this.touchConfirmEl);
    parent.appendChild(this.hudEl);

    // 4. F3 Performance Stats (#stats)
    this.statsEl = document.createElement('pre');
    this.statsEl.id = 'stats';
    this.statsEl.className = 'hidden';
    parent.appendChild(this.statsEl);

    this.attachMinimapEvents();
    this.rebuildTopControls();
    this.rebuildDrawer();
    this.rebuildMenus();
    offlineManager.subscribe((status) => this.syncOfflineButtons(status));
  }

  private get str(): Strings {
    return STRINGS[this.lang];
  }

  private attachMinimapEvents(): void {
    const toWorldXY = (clientX: number, clientY: number): { x: number; z: number } => {
      const rect = this.minimapCanvas.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const v = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      return {
        x: (u - 0.5) * this.minimapWorldSizeM,
        z: (v - 0.5) * this.minimapWorldSizeM,
      };
    };
    this.minimapCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.minimapCanvas.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      const pt = toWorldXY(e.clientX, e.clientY);
      if (e.button === 0) {
        this.minimapDragging = true;
        this.cb.onJumpCamera(pt.x, pt.z);
      } else if (e.button === 2) {
        this.cb.onMinimapOrder(pt.x, pt.z);
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.minimapDragging) return;
      const pt = toWorldXY(e.clientX, e.clientY);
      this.cb.onJumpCamera(pt.x, pt.z);
    });
    window.addEventListener('mouseup', () => {
      this.minimapDragging = false;
    });

    // Touch pan & jump on minimap (tablets / iPad)
    this.minimapCanvas.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        e.preventDefault();
        e.stopPropagation();
        const t = e.touches[0]!;
        const pt = toWorldXY(t.clientX, t.clientY);
        this.minimapDragging = true;
        this.cb.onJumpCamera(pt.x, pt.z);
      },
      { passive: false },
    );
    this.minimapCanvas.addEventListener(
      'touchmove',
      (e) => {
        if (!this.minimapDragging || e.touches.length !== 1) return;
        e.preventDefault();
        e.stopPropagation();
        const t = e.touches[0]!;
        const pt = toWorldXY(t.clientX, t.clientY);
        this.cb.onJumpCamera(pt.x, pt.z);
      },
      { passive: false },
    );
    this.minimapCanvas.addEventListener('touchend', () => {
      this.minimapDragging = false;
    });
    this.minimapCanvas.addEventListener('touchcancel', () => {
      this.minimapDragging = false;
    });
  }

  /** Pre-bakes a crisp sunlit hillshaded parchment-terrain minimap bitmap once per map! */
  bakeMinimapBase(terrain: TerrainField, state: SimWorldState): void {
    this.minimapWorldSizeM = terrain.config.sizeM;
    const worldSizeM = this.minimapWorldSizeM;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    const img = this.minimapCtx.createImageData(w, h);
    const d = img.data;
    const sunX = -0.62;
    const sunY = 0.62;
    const sunZ = -0.48;

    for (let py = 0; py < h; py++) {
      const wz = ((py + 0.5) / h - 0.5) * worldSizeM;
      for (let px = 0; px < w; px++) {
        const wx = ((px + 0.5) / w - 0.5) * worldSizeM;
        const idx = (py * w + px) * 4;
        const depth = terrain.waterDepthAt(wx, wz);
        if (depth > 0.05) {
          const deep = Math.min(1, depth / 1.4);
          d[idx + 0] = Math.round(52 - deep * 24);
          d[idx + 1] = Math.round(92 - deep * 30);
          d[idx + 2] = Math.round(124 - deep * 20);
          d[idx + 3] = 255;
          continue;
        }
        const n = terrain.normalAt(wx, wz, 2.0);
        const shade = Math.max(0.52, Math.min(1.22, n.x * sunX + n.y * sunY + n.z * sunZ + 0.35));
        const elev = terrain.heightAt(wx, wz);
        let r = 98;
        let g = 114;
        let b = 68;
        if (elev > 10 || terrain.slopeAt(wx, wz) > 0.22) {
          r = 122;
          g = 114;
          b = 102;
        } else if (elev > 5.5) {
          r = 114;
          g = 116;
          b = 76;
        }
        d[idx + 0] = Math.max(0, Math.min(255, Math.round(r * shade)));
        d[idx + 1] = Math.max(0, Math.min(255, Math.round(g * shade)));
        d[idx + 2] = Math.max(0, Math.min(255, Math.round(b * shade)));
        d[idx + 3] = 255;
      }
    }

    // Stamp dense mature forests clearly onto minimap base bitmap
    for (const tr of state.trees) {
      if (tr.state !== 'mature') continue;
      const px = Math.floor(((tr.x / worldSizeM) + 0.5) * w);
      const py = Math.floor(((tr.z / worldSizeM) + 0.5) * h);
      for (let oy = 0; oy <= 1; oy++) {
        for (let ox = 0; ox <= 1; ox++) {
          const tx = px + ox;
          const ty = py + oy;
          if (tx < 0 || tx >= w || ty < 0 || ty >= h) continue;
          const idx = (ty * w + tx) * 4;
          d[idx + 0] = Math.round(d[idx + 0]! * 0.52);
          d[idx + 1] = Math.round(d[idx + 1]! * 0.72);
          d[idx + 2] = Math.round(d[idx + 2]! * 0.48);
        }
      }
    }

    this.minimapBase = img;
    this.minimapMapId = state.mapId;
  }

  private renderMinimap(
    state: SimWorldState,
    camX: number,
    camZ: number,
    viewCorners?: readonly (readonly [number, number])[] | null,
  ): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    if (this.minimapBase) {
      ctx.putImageData(this.minimapBase, 0, 0);
    } else {
      ctx.fillStyle = '#2d3524';
      ctx.fillRect(0, 0, w, h);
    }

    const worldSizeM = this.minimapWorldSizeM;
    const toPx = (x: number): number => ((x / worldSizeM) + 0.5) * w;
    const toPy = (z: number): number => ((z / worldSizeM) + 0.5) * h;

    // Roads (paved solid cobble; planned staked roads dashed pale grey until stone arrives)
    ctx.strokeStyle = 'rgba(196, 174, 132, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (const rd of state.roads) {
      if (rd.planned) continue;
      ctx.moveTo(toPx(rd.x0), toPy(rd.z0));
      ctx.lineTo(toPx(rd.x1), toPy(rd.z1));
    }
    ctx.stroke();
    if (state.roads.some((r) => r.planned)) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(180, 186, 194, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const rd of state.roads) {
        if (!rd.planned) continue;
        ctx.moveTo(toPx(rd.x0), toPy(rd.z0));
        ctx.lineTo(toPx(rd.x1), toPy(rd.z1));
      }
      ctx.stroke();
      ctx.restore();
    }

    // Stone (pale silver-grey diamond) & Iron Ore (rust-copper diamond) resource outcrops
    for (const oc of state.outcrops) {
      const ox = toPx(oc.x);
      const oy = toPy(oc.z);
      const r = 4.2;
      ctx.beginPath();
      ctx.moveTo(ox, oy - r);
      ctx.lineTo(ox + r, oy);
      ctx.lineTo(ox, oy + r);
      ctx.lineTo(ox - r, oy);
      ctx.closePath();
      ctx.fillStyle = oc.kind === 'stone' ? '#e4e8ec' : '#e0803a';
      ctx.fill();
      ctx.strokeStyle = '#181613';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Walls
    ctx.fillStyle = '#c8c3b8';
    for (const wl of state.walls) {
      if (wl.destroyed) continue;
      ctx.fillRect(toPx(wl.x) - 1, toPy(wl.z) - 1, 2, 2);
    }

    // Capture points (with strategic kind tag: M=Mine, Q=Quarry, V=Village)
    ctx.font = 'bold 7px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cp of state.capturePoints) {
      const cpx = toPx(cp.x);
      const cpy = toPy(cp.z);
      ctx.strokeStyle = cp.owner === 0 ? '#4d8ef7' : cp.owner === 1 ? '#e04848' : cp.owner === 2 ? '#e0ab2b' : '#e6bd53';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cpx, cpy, 4.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#fff5d6';
      ctx.fillText(cp.kind === 'mine' ? 'Fe' : cp.kind === 'quarry' ? 'St' : 'Au', cpx, cpy + 0.3);
    }

    // Buildings (with distinct gold star markers for Great Buildings & pulsing siege rings around attacked Keeps!)
    const pulsePhase = 0.5 + 0.5 * Math.sin(performance.now() * 0.009);
    const keepSpots: { side: number; x: number; z: number }[] = [];
    for (const b of state.buildings) {
      if (b.hp <= 0) continue;
      const bx = toPx(b.x);
      const by = toPy(b.z);
      const isGreat = b.type === 'cathedral' || b.type === 'townHall' || b.type === 'manufactory';
      if (isGreat) {
        ctx.fillStyle = '#ffd54f';
        ctx.strokeStyle = b.side === 0 ? '#1b4799' : b.side === 1 ? '#8a1c1c' : '#8a640f';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        for (let k = 0; k < 10; k++) {
          const ang = (k * Math.PI) / 5 - Math.PI * 0.5;
          const rad = k % 2 === 0 ? 5.2 : 2.3;
          const sx = bx + Math.cos(ang) * rad;
          const sy = by + Math.sin(ang) * rad;
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        continue;
      }
      ctx.fillStyle = b.type === 'ruin' ? '#8c867c' : b.side === 0 ? '#3f84f5' : b.side === 1 ? '#d94343' : '#d9a52a';
      const sz = b.type === 'keep' ? 5 : 3;
      ctx.fillRect(bx - sz * 0.5, by - sz * 0.5, sz, sz);
      if (b.type === 'keep') {
        keepSpots.push({ side: b.side, x: b.x, z: b.z });
        const underSiege =
          b.hp < b.maxHp * 0.95 ||
          state.regiments.some(
            (r) => r.side !== b.side && countAliveSoldiers(r) > 0 && Math.hypot(r.x - b.x, r.z - b.z) < 90,
          );
        if (underSiege) {
          ctx.strokeStyle = `rgba(255, 118, 42, ${0.45 + 0.5 * pulsePhase})`;
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(bx, by, 6 + pulsePhase * 4.5, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // Pulsing golden minimap star pings for recent Great Building completions & Era advances (any side!)
    for (const al of state.alerts) {
      if (al.kind !== 'greatBuilding' && al.kind !== 'eraAdvanced') continue;
      const ageS = state.timeS - al.timeS;
      if (ageS < 0 || ageS > 15) continue;
      const px = toPx(al.x);
      const py = toPy(al.z);
      const fade = Math.max(0.25, 1 - ageS / 15);
      ctx.strokeStyle = `rgba(255, 213, 79, ${(0.45 + 0.5 * pulsePhase) * fade})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(px, py, 5.5 + pulsePhase * 5.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = `rgba(255, 224, 102, ${0.9 * fade})`;
      ctx.beginPath();
      for (let k = 0; k < 10; k++) {
        const ang = (k * Math.PI) / 5 - Math.PI * 0.5;
        const rad = (k % 2 === 0 ? 5.6 : 2.5) * (0.9 + 0.22 * pulsePhase);
        const sx = px + Math.cos(ang) * rad;
        const sy = py + Math.sin(ang) * rad;
        if (k === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Quick-jump Keep chips for effortless navigation on 860 m Three Lords maps!
    const jumpSig = `${this.lang}:${keepSpots.map((k) => k.side).sort().join(',')}`;
    if (jumpSig !== this.lastJumpSig) {
      this.lastJumpSig = jumpSig;
      this.minimapJumpBarEl.innerHTML = '';
      const s = this.str;
      keepSpots.sort((a, b) => a.side - b.side);
      for (const kp of keepSpots) {
        const btn = document.createElement('button');
        btn.className = 'insp-btn';
        btn.style.flex = '1';
        btn.style.padding = '2px 4px';
        btn.style.fontSize = '10px';
        btn.textContent =
          kp.side === 0 ? `🏰 ${s.jumpKeepBtn}` : kp.side === 1 ? `⚔ ${s.jumpRival1Btn}` : `⚔ ${s.jumpRival2Btn}`;
        btn.title = `${btn.textContent} (${Math.round(kp.x)}, ${Math.round(kp.z)})`;
        btn.addEventListener('click', () => this.cb.onJumpCamera(kp.x, kp.z));
        this.minimapJumpBarEl.appendChild(btn);
      }
      const cpSummary = state.capturePoints
        .map((cp) => `${cp.label}: ${s.captureYieldHints[cp.kind]}`)
        .join(' · ');
      if (cpSummary) this.minimapCanvas.title = cpSummary;
    }

    // Merchants' wagons
    for (const c of state.caravans ?? []) {
      if (c.phase === 'away') continue;
      const [cx, cy] = [toPx(c.driver.x), toPy(c.driver.z)];
      ctx.fillStyle = c.side === 0 ? '#ffe08a' : '#ffb27a';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 3);
      ctx.lineTo(cx + 3, cy);
      ctx.lineTo(cx, cy + 3);
      ctx.lineTo(cx - 3, cy);
      ctx.closePath();
      ctx.fill();
    }

    // Regiments
    for (const r of state.regiments) {
      if (countAliveSoldiers(r) === 0) continue;
      ctx.fillStyle = r.routing ? '#f5f0e0' : r.side === 0 ? '#78b0ff' : r.side === 1 ? '#ff6868' : '#f2c144';
      ctx.beginPath();
      ctx.arc(toPx(r.x), toPy(r.z), this.latestSelectedRegs.has(r.id) ? 3.2 : 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Camera view frustum trapezoid (4 ground corners from rtsCamera.getViewGroundCorners)
    ctx.strokeStyle = '#f5e6c4';
    ctx.lineWidth = 1.3;
    if (viewCorners && viewCorners.length === 4) {
      ctx.fillStyle = 'rgba(245, 230, 196, 0.12)';
      ctx.beginPath();
      ctx.moveTo(toPx(viewCorners[0]![0]), toPy(viewCorners[0]![1]));
      for (let i = 1; i < 4; i++) {
        ctx.lineTo(toPx(viewCorners[i]![0]), toPy(viewCorners[i]![1]));
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      const cx = toPx(camX);
      const cy = toPy(camZ);
      ctx.strokeRect(cx - 11, cy - 8, 22, 16);
    }
  }

  setLoadingStage(label: string, fraction?: number): void {
    this.loadingStageEl.textContent = label;
    if (fraction !== undefined) {
      this.loadingBarFillEl.style.width = `${Math.max(0, Math.min(100, Math.round(fraction * 100)))}%`;
    }
  }

  setLoadingProgress(loadedBytes: number, totalBytes: number): void {
    const frac = Math.max(0, Math.min(1, loadedBytes / Math.max(1, totalBytes)));
    const pct = Math.round(frac * 100);
    const barPct = Math.round(8 + frac * 70);
    const loadedMb = (loadedBytes / (1024 * 1024)).toFixed(1);
    const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
    this.loadingBarFillEl.style.width = `${barPct}%`;
    this.loadingStageEl.textContent = `assets ${pct}% · ${loadedMb} / ${totalMb} MB`;
  }

  private updateLoadingSubtitle(): void {
    const sub = this.loadingEl.querySelector('.subtitle');
    if (sub) {
      sub.textContent = `${this.str.loading} (${this.str.qualityLabel}: ${qualityLabel(this.str, this.quality)})`;
    }
  }

  showLoading(quality?: QualityPreset): void {
    if (quality) this.quality = quality;
    this.updateLoadingSubtitle();
    this.loadingBarFillEl.style.width = '2%';
    this.loadingStageEl.textContent = '';
    this.startMenuEl.classList.add('hidden');
    this.pauseMenuEl.classList.add('hidden');
    this.loadingEl.classList.remove('hidden');
  }

  hideLoading(totalLoadSeconds: number): void {
    this.totalLoadS = totalLoadSeconds;
    this.loadingBarFillEl.style.width = '100%';
    this.loadingEl.classList.add('hidden');
  }

  showStartMenu(): void {
    this.menuView = 'home';
    this.rebuildMenus();
    this.startMenuEl.classList.remove('hidden');
    this.pauseMenuEl.classList.add('hidden');
    this.endModalEl.classList.add('hidden');
    this.hudEl.classList.add('hidden');
  }

  showGameplay(): void {
    this.startMenuEl.classList.add('hidden');
    this.pauseMenuEl.classList.add('hidden');
    this.endModalEl.classList.add('hidden');
    this.hudEl.classList.remove('hidden');
    this.lastEndShown = false;
  }

  showPauseMenu(): void {
    this.rebuildMenus();
    this.pauseMenuEl.classList.remove('hidden');
  }

  hidePauseMenu(): void {
    this.pauseMenuEl.classList.add('hidden');
  }

  isPauseMenuOpen(): boolean {
    return !this.pauseMenuEl.classList.contains('hidden');
  }

  isStartMenuOpen(): boolean {
    return !this.startMenuEl.classList.contains('hidden');
  }

  showBenchmarkRunning(progressText: string): void {
    this.pauseMenuEl.classList.add('hidden');
    this.benchModalEl.classList.remove('hidden');
    this.benchStatusEl.textContent = `${this.str.benchmarkRunning} ${progressText}`;
    this.benchPreEl.textContent = '';
    this.benchCopyBtn.disabled = true;
  }

  showBenchmarkResult(tableText: string): void {
    this.lastBenchText = tableText;
    this.benchModalEl.classList.remove('hidden');
    this.benchStatusEl.textContent = this.str.benchmark;
    this.benchPreEl.textContent = tableText;
    this.benchCopyBtn.disabled = false;
    this.benchCopyBtn.textContent = this.str.copy;
  }

  hideBenchmarkModal(): void {
    this.benchModalEl.classList.add('hidden');
  }

  toggleStatsOverlay(): void {
    this.statsEl.classList.toggle('hidden');
  }

  setStatsVisible(visible: boolean): void {
    this.statsEl.classList.toggle('hidden', !visible);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.pauseBadgeEl.classList.toggle('hidden', !paused);
    this.pauseBadgeEl.textContent = this.str.pausedBadge;
    this.rebuildTopControls();
  }

  setSpeed(speed: 0.5 | 1 | 2): void {
    this.simSpeed = speed;
    this.rebuildTopControls();
  }

  setActiveTool(tool: PlacementTool): void {
    this.activeTool = tool;
    this.rebuildDrawer();
    if (this.latestState) this.refreshInspector(true);
  }

  setMultiSelectMode(on: boolean): void {
    this.multiSelectMode = on;
    this.lastHudRefreshMs = 0;
  }

  private buildBarracksEquipPanel(state: SimWorldState): HTMLDivElement {
    const s = this.str;
    const wrap = document.createElement('div');
    wrap.className = 'insp-equip-panel';

    const title = document.createElement('div');
    title.className = 'rts-sec-title';
    title.textContent = s.orderEquipTitle;
    wrap.appendChild(title);

    const keepLvl = findKeep(state, 0)?.level ?? 1;
    const hasFirearmShop = state.buildings.some(
      (x) => x.side === 0 && x.hp > 0 && (x.type === 'gunsmith' || x.type === 'powderMill'),
    );
    const orderUnits: UnitTypeId[] = [...EQUIP_ORDER_UNITS];
    if (keepLvl >= 4 || hasFirearmShop) orderUnits.push('musketeers', 'cuirassiers', 'dragoons');
    if (keepLvl >= 5) orderUnits.push('lineInfantry', 'riflemen', 'hussars');
    const allOrderGoods: readonly GoodId[] =
      keepLvl >= 4 || hasFirearmShop ? [...EQUIPMENT_GOODS, 'muskets', 'powder'] : EQUIPMENT_GOODS;

    const grid = document.createElement('div');
    grid.className = 'insp-equip-grid';
    for (const uId of orderUnits) {
      const def = UNIT_DEFS[uId];
      const eqParts: string[] = [];
      const eqPlain: string[] = [];
      for (const g of allOrderGoods) {
        const amt = def.cost[g] ?? 0;
        if (amt > 0) {
          eqParts.push(`${GOOD_ICONS[g]}${amt}`);
          eqPlain.push(`${s.goods[g]} ${amt}`);
        }
      }
      const btn = document.createElement('button');
      btn.className = 'insp-equip-btn';
      btn.setAttribute('data-order-equip', uId);
      btn.title = `${s.units[uId]} (${eqPlain.join(', ')})`;
      btn.innerHTML =
        `<span class="eq-icon">${UNIT_ICONS[uId]}</span>` +
        `<span class="eq-name">${s.units[uId]}</span>` +
        `<small class="eq-cost">${eqParts.join(' ')}</small>`;
      btn.addEventListener('click', () => {
        this.cb.onExecute({ type: 'orderUnitEquipment', side: 0, unitType: uId });
        this.refreshInspector(true);
        if (this.activeTab === 'recruit' || this.activeTab === 'production') this.rebuildDrawer(true);
      });
      grid.appendChild(btn);
    }
    wrap.appendChild(grid);

    const sumRow = document.createElement('div');
    sumRow.className = 'insp-orders-summary';
    const lbl = document.createElement('span');
    lbl.className = 'insp-inline-lbl';
    lbl.textContent = `${s.ordersLabel}:`;
    sumRow.appendChild(lbl);

    let totalAll = 0;
    for (const g of allOrderGoods) {
      const wType = GOOD_TO_WORKSHOP[g];
      const shopOrders = wType
        ? state.buildings
            .filter((x) => x.side === 0 && x.hp > 0 && x.type === wType)
            .reduce((sum, x) => sum + (x.pendingOrders ?? 0), 0)
        : 0;
      const queued = state.sides[0].equipmentOrders?.[g] ?? 0;
      const tot = shopOrders + queued;
      totalAll += tot;
      const chip = document.createElement('span');
      chip.className = `eq-order-chip ${tot > 0 ? 'active' : ''}`;
      chip.title = `${s.goods[g]}: ${tot}`;
      chip.innerHTML = `${GOOD_ICONS[g]} ${s.goods[g]}: <strong>${tot}</strong>`;
      sumRow.appendChild(chip);
    }

    if (totalAll > 0) {
      const clr = document.createElement('button');
      clr.className = 'insp-btn danger';
      clr.setAttribute('data-clear-orders', '1');
      clr.textContent = `✕ ${s.clearOrdersBtn}`;
      clr.addEventListener('click', () => {
        this.cb.onExecute({ type: 'setBuildingOrder', side: 0, buildingId: -1, orders: 0 });
        this.refreshInspector(true);
        if (this.activeTab === 'recruit' || this.activeTab === 'production') this.rebuildDrawer(true);
      });
      sumRow.appendChild(clr);
    }
    wrap.appendChild(sumRow);
    return wrap;
  }

  setPlacementHover(reason: PlacementRejectionReason | null, screenX: number, screenY: number): void {
    if (!reason || !this.activeTool) {
      this.hoverTipEl.classList.add('hidden');
      return;
    }
    this.hoverTipEl.classList.remove('hidden');
    this.hoverTipEl.style.left = `${Math.min(window.innerWidth - 210, screenX + 16)}px`;
    this.hoverTipEl.style.top = `${Math.max(48, screenY - 26)}px`;
    const ok = reason === 'ok';
    this.hoverTipEl.className = `rts-hover-tip ${ok ? 'ok' : 'bad'}`;
    this.hoverTipEl.textContent = ok
      ? `${this.str.placementReasons.ok} · ${this.str.rotateHint}`
      : this.str.placementReasons[reason];
  }

  /** Positions the translucent Yes / No / Turn touch confirmation overlay around the staged building footprint. */
  updateTouchPlacementOverlay(view: TouchPendingPlacementView | null): void {
    if (!view || !this.activeTool) {
      this.touchConfirmEl.classList.add('hidden');
      return;
    }
    const s = this.str;
    this.touchConfirmYesBtn.textContent = s.confirmYes;
    this.touchConfirmNoBtn.textContent = s.confirmNo;
    this.touchConfirmTurnBtn.textContent = s.confirmTurn;
    this.touchConfirmYesBtn.disabled = !view.valid;
    this.touchConfirmEl.classList.toggle('blocked', !view.valid);
    this.touchConfirmClearEl.style.height = `${view.clearPx}px`;
    this.touchConfirmEl.classList.remove('hidden');

    const w = this.touchConfirmEl.offsetWidth || 170;
    const h = this.touchConfirmEl.offsetHeight || view.clearPx + 94;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, view.screenX - w * 0.5));
    const top = Math.max(44, Math.min(window.innerHeight - h - 8, view.screenY - h * 0.5));
    this.touchConfirmEl.style.left = `${Math.round(left)}px`;
    this.touchConfirmEl.style.top = `${Math.round(top)}px`;
  }

  /** Shows a brief hint in the bottom hint bar (e.g. when grid-snapped square only borders one street). */
  showRotateHint(msgKey: 'turnOneStreet'): void {
    this.tempHintText = this.str[msgKey];
    this.tempHintUntilMs = performance.now() + 4000;
    const hintEl = this.drawerBodyEl.querySelector('.rts-drawer-hint') as HTMLDivElement | null;
    if (hintEl) {
      hintEl.textContent = this.tempHintText;
      hintEl.classList.add('warn');
    }
  }

  private setHudCollapsed(collapsed: boolean): void {
    this.hudCollapsed = collapsed;
    try {
      localStorage.setItem('marchland.hudCollapsed', collapsed ? '1' : '0');
    } catch {
      // Ignore private-mode storage errors
    }
    this.rebuildDrawer(false);
  }

  /** Rich world hover tooltip (regiments, buildings, capture points, terrain) when no placement tool is active. */
  setWorldHover(text: string | null, screenX: number, screenY: number): void {
    if (this.activeTool) return;
    if (!text) {
      this.hoverTipEl.classList.add('hidden');
      return;
    }
    this.hoverTipEl.classList.remove('hidden');
    this.hoverTipEl.className = 'rts-hover-tip info';
    this.hoverTipEl.textContent = text;
    const tipW = Math.min(280, Math.max(140, text.length * 6.5));
    this.hoverTipEl.style.left = `${Math.max(8, Math.min(window.innerWidth - tipW - 10, screenX + 14))}px`;
    this.hoverTipEl.style.top = `${Math.max(48, Math.min(window.innerHeight - 40, screenY - 28))}px`;
  }

  /**
   * Projects up to 48 live regiments to screen coordinates above their banners with faction-distinct
   * silhouettes (square blue / swallowtail red / pennant gold), alive count, morale bar, trouble badges,
   * click-to-select, right-click-to-attack, and an inline Halt button on moving player regiments.
   */
  private lastEnemyCardClickId = -1;
  private lastEnemyCardClickMs = 0;

  updateRegimentCards(
    state: SimWorldState,
    terrain: TerrainField,
    camera: PerspectiveCamera,
    selectedRegimentIds: ReadonlySet<number>,
    onAttackEnemy: (reg: RegimentEntity, isDoubleTap: boolean) => void,
  ): void {
    const MAX_CARDS = 60;
    const w = window.innerWidth;
    const h = window.innerHeight;
    let used = 0;

    for (let i = 0; i < state.regiments.length && used < MAX_CARDS; i++) {
      const r = state.regiments[i]!;
      if (r.garrisonedInBuildingId !== null) continue;
      const alive = countAliveSoldiers(r);
      if (alive <= 0) continue;

      const def = UNIT_DEFS[r.unitType];
      const gy = terrain.heightAt(r.x, r.z);
      const liftY = def.unitClass === 'cavalry' ? 5.2 : def.unitClass === 'siege' ? 4.4 : 4.2;
      this.projVec.set(r.x, gy + liftY, r.z);
      this.projVec.project(camera);

      // Clip behind camera or outside viewport with a small margin
      if (this.projVec.z < -1 || this.projVec.z > 1) continue;
      const sx = (this.projVec.x * 0.5 + 0.5) * w;
      const sy = (-this.projVec.y * 0.5 + 0.5) * h;
      if (sx < -48 || sx > w + 48 || sy < 44 || sy > h - 20) continue;

      const camDist = camera.position.distanceTo(this.projVec.set(r.x, gy + liftY, r.z));
      if (camDist > 420) continue;

      const idx = used++;
      let el = this.regCardPool[idx];
      if (!el) {
        el = document.createElement('div');
        el.className = 'reg-float-card';
        const cardIdx = idx;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const rid = this.regCardIds[cardIdx];
          if (rid === undefined) return;
          const reg = this.latestState?.regiments.find((x) => x.id === rid);
          if (!reg) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('.halt-btn')) {
            this.cb.onExecute({
              type: 'issueOrder',
              side: 0,
              regimentIds: [rid],
              order: { kind: 'halt', x: reg.x, z: reg.z, facingYawRad: reg.yawRad },
            });
            return;
          }
          if (reg.side === 0) {
            this.cb.onSelectRegiment(rid, e.shiftKey || this.multiSelectMode, false);
          } else if (this.latestSelectedRegs.size > 0) {
            const now = performance.now();
            const isDoubleTap = this.lastEnemyCardClickId === reg.id && now - this.lastEnemyCardClickMs < 480;
            this.lastEnemyCardClickId = reg.id;
            this.lastEnemyCardClickMs = now;
            onAttackEnemy(reg, isDoubleTap);
          }
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const rid = this.regCardIds[cardIdx];
          if (rid === undefined) return;
          const reg = this.latestState?.regiments.find((x) => x.id === rid);
          if (reg && reg.side !== 0 && this.latestSelectedRegs.size > 0) {
            const now = performance.now();
            const isDoubleTap = this.lastEnemyCardClickId === reg.id && now - this.lastEnemyCardClickMs < 480;
            this.lastEnemyCardClickId = reg.id;
            this.lastEnemyCardClickMs = now;
            onAttackEnemy(reg, isDoubleTap);
          }
        });
        this.regCardsLayerEl.appendChild(el);
        this.regCardPool[idx] = el;
        this.regCardKeys[idx] = '';
      }

      this.regCardIds[idx] = r.id;
      const selected = selectedRegimentIds.has(r.id);
      const isMoving =
        r.side === 0 &&
        !r.routing &&
        r.order !== null &&
        r.order.kind !== 'halt' &&
        Math.hypot(r.order.x - r.x, r.order.z - r.z) > 4;
      const moralePct = Math.max(0, Math.min(100, Math.round(r.morale)));
      const sideState = state.sides[r.side];
      const badge = r.routing
        ? '⚑'
        : sideState?.armyStarving
          ? '✕'
          : sideState?.unpaidPenaltyActive
            ? '¤'
            : '';
      const cutCls = r.side === 0 ? 'cut-square' : r.side === 1 ? 'cut-swallowtail' : 'cut-pennant';
      const stateKey = `${r.id}:${r.side}:${r.unitType}:${alive}/${r.soldiers.length}:${Math.round(moralePct / 4)}:${selected ? 1 : 0}:${badge}:${isMoving ? 1 : 0}`;

      if (this.regCardKeys[idx] !== stateKey) {
        this.regCardKeys[idx] = stateKey;
        el.className = `reg-float-card ${cutCls}${selected ? ' selected' : ''}${r.routing ? ' routing' : ''}`;
        const mColor = moralePct > 55 ? '#6ad47b' : moralePct > 28 ? '#e6b84c' : '#e05a4d';
        el.innerHTML =
          `<span class="rfc-top"><span class="rfc-ic">${UNIT_ICONS[r.unitType]}</span>` +
          `<span class="rfc-cnt">${alive}</span>` +
          (badge ? `<span class="rfc-badge">${badge}</span>` : '') +
          (selected && isMoving ? `<button class="halt-btn" title="Halt">■</button>` : '') +
          `</span>` +
          `<span class="rfc-bar"><span class="rfc-fill" style="width:${moralePct}%;background:${mColor}"></span></span>`;
      }

      el.style.display = 'flex';
      el.style.transform = `translate3d(${Math.round(sx)}px,${Math.round(sy)}px,0) translate(-50%,-100%)`;
      el.style.opacity = camDist > 340 ? String(Math.max(0.25, 1 - (camDist - 340) / 90)) : '1';
    }

    for (let i = used; i < this.regCardPool.length; i++) {
      const el = this.regCardPool[i];
      if (el && el.style.display !== 'none') el.style.display = 'none';
    }
  }

  get language(): LangCode {
    return this.lang;
  }

  setLighting(preset: LightingPresetId): void {
    this.lighting = preset;
    this.rebuildMenus();
  }

  setGovernorEnabled(enabled: boolean): void {
    this.governorEnabled = enabled;
    this.rebuildMenus();
  }

  /** Where the market's wagon is, or when the next one leaves. */
  private caravanLine(state: SimWorldState, b: SimWorldState['buildings'][number]): string {
    const s = STRINGS[this.lang];
    const c = state.caravans?.find((v) => v.marketId === b.id);
    if (c) return c.phase === 'out' ? s.caravanOut(`${c.amount} ${GOOD_ICONS[c.good]}`, c.gold) : s.caravanBack(c.gold);
    return b.noCaravans ? s.caravansOff : s.caravansWait;
  }

  /** What an alert says in the player's language: its kind, and whom or what it is about. */
  private alertLabel(al: SimWorldState['alerts'][number]): string {
    const s = STRINGS[this.lang];
    const what = s.alertLabels[al.kind];
    const wave = /^Wave (\d+)\//.exec(al.detail);
    if (wave) return s.waveLabel(Number(wave[1]));
    const mission = this.latestState?.scenario.missionId;
    if (al.kind === 'missionInfo' && mission) return s.missions[mission].objective;
    if (al.kind === 'pointsLead') {
      const [side, left] = al.detail.split(':').map(Number);
      return s.pointsLeadAlert(side === 0 ? s.pointsMine : side === 1 ? s.jumpRival1Btn : s.jumpRival2Btn, left ?? 0);
    }
    if (al.kind === 'caravanHome' || al.kind === 'caravanLost' || al.kind === 'caravanRobbed') return s.caravanAlerts[al.kind](Number(al.detail));
    if (al.kind === 'weather') return al.detail === 'rain' ? s.rainBegins : s.rainEnds;
    if (what === undefined) return al.detail || al.kind;
    const about =
      s.units[al.detail as UnitTypeId] ?? s.buildings[al.detail as BuildingTypeId] ?? s.siegeGear[al.detail as SiegeGearKind]?.name;
    return about ? `${what}: ${about}` : what;
  }

  setQuality(quality: QualityPreset): void {
    this.quality = quality;
    this.updateLoadingSubtitle();
    this.rebuildMenus();
    offlineManager.refresh(quality).catch(() => undefined);
  }

  setLang(lang: LangCode): void {
    this.lang = lang;
    setPwaUpdaterLang(lang);
    this.updateLoadingSubtitle();
    this.rebuildTopControls();
    this.rebuildDrawer();
    this.rebuildMenus();
    if (this.latestState) this.refreshInspector();
  }

  setMap(mapId: MapLayoutId): void {
    this.mapId = mapId;
    this.selMap = mapId;
    this.minimapMapId = null;
  }

  private rebuildTopControls(): void {
    const s = this.str;
    this.speedBarEl.innerHTML = '';

    const speeds: readonly (0.5 | 1 | 2)[] = [0.5, 1, 2];
    for (const sp of speeds) {
      const b = document.createElement('button');
      b.className = `hud-btn hud-btn-sm ${!this.paused && this.simSpeed === sp ? 'active' : ''}`;
      b.textContent = `${sp}×`;
      b.addEventListener('click', () => this.cb.onSetSpeed(sp));
      this.speedBarEl.appendChild(b);
    }

    const pauseBtn = document.createElement('button');
    pauseBtn.className = `hud-btn hud-btn-sm ${this.paused ? 'active' : ''}`;
    pauseBtn.textContent = this.paused ? `▶ ${s.playBtn}` : `❚❚ ${s.pauseBtn}`;
    pauseBtn.addEventListener('click', () => this.cb.onTogglePause());

    const rotL = document.createElement('button');
    rotL.className = 'hud-btn hud-btn-sm';
    rotL.textContent = '⟲';
    rotL.addEventListener('click', () => this.cb.onRotateCamera(-Math.PI / 6));

    const rotR = document.createElement('button');
    rotR.className = 'hud-btn hud-btn-sm';
    rotR.textContent = '⟳';
    rotR.addEventListener('click', () => this.cb.onRotateCamera(Math.PI / 6));

    const aaBtn = document.createElement('button');
    aaBtn.className = `hud-btn hud-btn-sm ${this.showResLabels ? 'active' : ''}`;
    aaBtn.textContent = 'Aa';
    aaBtn.title = this.lang === 'pl' ? 'Pokaż/ukryj nazwy towarów' : 'Toggle resource names';
    aaBtn.addEventListener('click', () => {
      this.showResLabels = !this.showResLabels;
      this.rebuildTopControls();
      this.lastHudRefreshMs = 0;
    });

    const langBtn = document.createElement('button');
    langBtn.className = 'hud-btn hud-btn-sm';
    langBtn.textContent = this.lang.toUpperCase();
    langBtn.addEventListener('click', () => this.cb.onChangeLang(this.lang === 'pl' ? 'en' : 'pl'));

    const menuBtn = document.createElement('button');
    menuBtn.className = 'hud-btn hud-btn-sm';
    menuBtn.textContent = s.menuBtn;
    menuBtn.addEventListener('click', () => this.cb.onOpenPauseMenu());

    this.speedBarEl.append(pauseBtn, rotL, rotR, aaBtn, langBtn, menuBtn);
  }

  private rebuildDrawer(bodyOnly = false): void {
    const s = this.str;
    // Tab header row (kept persistent when bodyOnly === true so tab clicks NEVER get swallowed by background refresh!)
    let tabBar = this.drawerEl.querySelector('.rts-tab-bar') as HTMLDivElement | null;
    if (!tabBar) {
      tabBar = document.createElement('div');
      tabBar.className = 'rts-tab-bar';
      this.drawerEl.insertBefore(tabBar, this.drawerBodyEl);
    }

    if (!bodyOnly || tabBar.children.length === 0) {
      tabBar.innerHTML = '';
      const tabBuildingsLabel = this.lang === 'pl' ? 'Budynki' : 'Buildings';
      const tabs: readonly { id: 'build' | 'recruit' | 'production' | 'buildings'; label: string }[] = [
        { id: 'build', label: s.tabBuild },
        { id: 'recruit', label: s.tabRecruit },
        { id: 'production', label: s.tabProduction },
        { id: 'buildings', label: tabBuildingsLabel },
      ];
      for (const t of tabs) {
        const btn = document.createElement('button');
        btn.className = `rts-tab-btn ${!this.hudCollapsed && this.activeTab === t.id ? 'active' : ''}`;
        btn.setAttribute('data-tab', t.id);
        btn.textContent = t.label;
        btn.addEventListener('click', () => {
          if (this.hudCollapsed) {
            this.activeTab = t.id;
            this.setHudCollapsed(false);
            return;
          }
          this.activeTab = this.activeTab === t.id ? null : t.id;
          this.rebuildDrawer(false);
        });
        tabBar.appendChild(btn);
      }

      if (this.activeTool) {
        if (this.activeTool.kind === 'building' || this.activeTool.kind === 'gate') {
          const rotBtn = document.createElement('button');
          rotBtn.className = 'rts-tab-btn active';
          rotBtn.textContent = s.rotateBtn;
          rotBtn.addEventListener('click', () => this.cb.onRotatePlacement());
          tabBar.appendChild(rotBtn);
        } else if (this.activeTool.kind === 'road' || this.activeTool.kind === 'wall') {
          const hint = document.createElement('span');
          hint.className = 'obj-chip';
          hint.style.fontSize = '11px';
          hint.textContent = s.lineToolHint;
          tabBar.appendChild(hint);
        } else if (this.activeTool.kind === 'regimentPose') {
          const hint = document.createElement('span');
          hint.className = 'obj-chip';
          hint.style.fontSize = '11px';
          hint.textContent = s.poseToolHint;
          tabBar.appendChild(hint);
        }
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'rts-tab-btn bad';
        cancelBtn.textContent = `✕ ${s.cancelTool}`;
        cancelBtn.addEventListener('click', () => this.cb.onSelectTool(null));
        tabBar.appendChild(cancelBtn);
      }

      const foldBtn = document.createElement('button');
      foldBtn.className = 'rts-tab-btn rts-drawer-fold';
      foldBtn.setAttribute('data-fold-hud', '1');
      foldBtn.textContent = this.hudCollapsed ? '▴' : '▾';
      foldBtn.title = this.hudCollapsed ? s.unfoldHudTip : s.foldHudTip;
      foldBtn.addEventListener('click', () => this.setHudCollapsed(!this.hudCollapsed));
      tabBar.appendChild(foldBtn);
    }

    const bodyHidden = this.hudCollapsed || this.activeTab === null;
    this.drawerEl.classList.toggle('collapsed', bodyHidden);
    this.drawerBodyEl.classList.toggle('hidden', bodyHidden);
    this.drawerBodyEl.innerHTML = '';
    if (bodyHidden) return;

    if (this.activeTab === 'build') {
      // Two-column split (Marchland d916ba2 / 7148f6a): narrow left group column, scrollable right choices + 1-line hint!
      const split = document.createElement('div');
      split.className = 'rts-drawer-split';

      const catsCol = document.createElement('div');
      catsCol.className = 'rts-drawer-cats';
      for (const br of BUILD_BRANCHES) {
        const b = document.createElement('button');
        b.className = `rts-pill ${this.activeBranch === br ? 'active' : ''}`;
        b.setAttribute('data-branch', br);
        b.textContent = s.branchNames[br];
        b.addEventListener('click', () => {
          this.activeBranch = br;
          this.rebuildDrawer(false);
        });
        catsCol.appendChild(b);
      }
      split.appendChild(catsCol);

      const pickSide = document.createElement('div');
      pickSide.className = 'rts-drawer-pick';
      const choices = document.createElement('div');
      choices.className = 'rts-drawer-choices';

      // Count built vs under-construction player buildings of each type for upper-right badges (Marchland 3ec35db: "2 +1")
      const builtCounts = new Map<string, number>();
      const constructingCounts = new Map<string, number>();
      if (this.latestState) {
        for (const b of this.latestState.buildings) {
          if (b.side === 0 && b.hp > 0) {
            if (b.buildProgress >= 1) builtCounts.set(b.type, (builtCounts.get(b.type) ?? 0) + 1);
            else constructingCounts.set(b.type, (constructingCounts.get(b.type) ?? 0) + 1);
          }
        }
        let gateCnt = 0;
        for (const g of this.latestState.gates) {
          if (g.side === 0 && !g.destroyed && g.hp > 0) gateCnt++;
        }
        builtCounts.set('gate', gateCnt);
      }
      const formatCountBadge = (key: string): { text: string; total: number } => {
        const done = builtCounts.get(key) ?? 0;
        const wip = constructingCounts.get(key) ?? 0;
        const total = done + wip;
        const text = wip > 0 ? (done > 0 ? `${done}+${wip}` : `+${wip}`) : String(done);
        return { text, total };
      };

      // Quick Road / Wall / Gate strip
      const infraRow = document.createElement('div');
      infraRow.className = 'rts-infra-row';
      const infraItems: readonly { label: string; cost: string; tool: PlacementTool; countKey?: string }[] = [
        { label: s.toolRoad, cost: '1s', tool: { kind: 'road' } },
        { label: s.toolWall, cost: '15s/10m', tool: { kind: 'wall' } },
        { label: s.toolGate, cost: '20t 12s', tool: { kind: 'gate' }, countKey: 'gate' },
      ];
      for (const it of infraItems) {
        const btn = document.createElement('button');
        const isSel = this.activeTool?.kind === it.tool?.kind;
        btn.className = `rts-item-btn rts-item-sm ${isSel ? 'active' : ''}`;
        if (it.tool) btn.setAttribute('data-tool', it.tool.kind);
        let cntHtml = '';
        if (it.countKey !== undefined) {
          const badge = formatCountBadge(it.countKey);
          cntHtml = `<span class="rts-bld-count ${badge.total === 0 ? 'zero' : ''}" data-count-for="${it.countKey}">${badge.text}</span>`;
        }
        btn.innerHTML = `${cntHtml}<span>${it.label}</span><small>${it.cost}</small>`;
        btn.addEventListener('click', () => this.cb.onSelectTool(isSel ? null : it.tool));
        infraRow.appendChild(btn);
      }
      if (this.latestState?.roads.some((r) => r.planned && (r.side ?? 0) === 0)) {
        const cancelRdBtn = document.createElement('button');
        cancelRdBtn.className = 'rts-item-btn rts-item-sm';
        cancelRdBtn.innerHTML = `<span>✕ ${s.cancelPlannedRoadsBtn}</span>`;
        cancelRdBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'cancelPlannedRoads', side: 0 });
          this.rebuildDrawer(false);
        });
        infraRow.appendChild(cancelRdBtn);
      }
      choices.appendChild(infraRow);

      // Buildings in selected branch
      const grid = document.createElement('div');
      grid.className = 'rts-item-grid';
      const stock = this.latestState?.sides[0]?.stock;
      const keepLvl = this.latestState ? (findKeep(this.latestState, 0)?.level ?? 1) : 1;
      const blds = (Object.keys(BUILDING_DEFS) as BuildingTypeId[]).filter(
        (id) => BUILDING_DEFS[id].buildable && BUILDING_DEFS[id].branch === this.activeBranch && id !== 'gate',
      );
      for (const bId of blds) {
        const def = BUILDING_DEFS[bId];
        const badge = formatCountBadge(bId);
        const lockedKeep = (def.keepLevel ?? 1) > keepLvl;
        const alreadyUnique = Boolean(def.unique) && badge.total >= 1;
        const canAffordGold = !stock || stock.gold >= (def.cost.gold ?? 0);
        const isSel = this.activeTool?.kind === 'building' && this.activeTool.buildingType === bId;
        const btn = document.createElement('button');
        btn.className = `rts-item-btn ${isSel ? 'active' : ''} ${canAffordGold && !lockedKeep && !alreadyUnique ? '' : 'dim'}`;
        btn.setAttribute('data-build', bId);
        const reqSuffix = lockedKeep ? ` [K${def.keepLevel}]` : def.unique ? ' ★' : '';
        btn.innerHTML =
          `<span class="rts-bld-count ${badge.total === 0 ? 'zero' : ''}" data-count-for="${bId}">${badge.text}</span>` +
          `<span>${s.buildings[bId]}${reqSuffix}</span><small>${formatCostShort(def.cost)}</small>`;
        btn.title = `${s.buildings[bId]} (${formatCostShort(def.cost)})${lockedKeep ? ` — ${s.upgradeNeedsKeep(def.keepLevel!)}` : ''}`;
        btn.addEventListener('click', () => {
          this.cb.onSelectTool(isSel ? null : { kind: 'building', buildingType: bId });
        });
        grid.appendChild(btn);
      }
      choices.appendChild(grid);
      pickSide.appendChild(choices);

      const hintBar = document.createElement('div');
      hintBar.className = 'rts-drawer-hint';
      const showTemp = this.tempHintText && performance.now() < this.tempHintUntilMs;
      if (showTemp) {
        hintBar.textContent = this.tempHintText;
        hintBar.classList.add('warn');
      } else {
        hintBar.textContent = s.buildHintLine;
      }
      pickSide.appendChild(hintBar);

      split.appendChild(pickSide);
      this.drawerBodyEl.appendChild(split);
    } else if (this.activeTab === 'recruit') {
      const state = this.latestState;
      if (state) {
        this.drawerBodyEl.appendChild(this.buildBarracksEquipPanel(state));
      }

      const grid = document.createElement('div');
      grid.className = 'rts-recruit-list';
      const stock = state?.sides[0].stock;
      const maxBarracks = state
        ? state.buildings.filter((b) => b.side === 0 && b.type === 'barracks' && b.buildProgress >= 1 && b.hp > 0).reduce((m, b) => Math.max(m, b.level), 0)
        : 0;
      const maxFoundry = state
        ? state.buildings.filter((b) => b.side === 0 && b.type === 'gunFoundry' && b.buildProgress >= 1 && b.hp > 0).reduce((m, b) => Math.max(m, b.level), 0)
        : 0;

      for (const uId of ALL_UNIT_TYPES) {
        const def = UNIT_DEFS[uId];
        const unlocked =
          (def.gunFoundryLevel > 0 ? maxFoundry >= def.gunFoundryLevel : true) &&
          (def.barracksLevel > 0 ? maxBarracks >= def.barracksLevel : true);
        let affordable = true;
        if (stock) {
          for (const g of Object.keys(def.cost) as GoodId[]) {
            if ((stock[g] ?? 0) < (def.cost[g] ?? 0)) affordable = false;
          }
        }
        const btn = document.createElement('button');
        btn.className = `rts-unit-btn ${unlocked && affordable ? '' : 'dim'}`;
        btn.title = s.unitCounterHint[uId];
        const reqTag =
          def.gunFoundryLevel > 0
            ? `Foundry L${def.gunFoundryLevel}`
            : def.barracksLevel > 0
              ? `Barracks L${def.barracksLevel}`
              : 'Keep';
        btn.innerHTML =
          `<div class="u-head"><strong>${UNIT_ICONS[uId]} ${s.units[uId]}</strong><span>${formatCostShort(def.cost)}</span></div>` +
          `<div class="u-hint">${s.unitCounterHint[uId]} <em class="u-req">[${reqTag}]</em></div>`;
        btn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'recruit', side: 0, unitType: uId });
        });
        grid.appendChild(btn);
      }
      this.drawerBodyEl.appendChild(grid);
    } else if (this.activeTab === 'production' && this.latestState) {
      // Complete 21-good Production ledger + clickable Bottlenecks (docs/MANUAL.md §4.3)!
      const rates = computeProductionRates(this.latestState, 0);
      const bns = listBottlenecks(this.latestState, 0);
      const yardTotals: Partial<Record<GoodId, number>> = {};
      for (const b of this.latestState.buildings) {
        if (b.side !== 0 || b.hp <= 0) continue;
        for (const g of Object.keys(b.yard) as GoodId[]) {
          yardTotals[g] = (yardTotals[g] ?? 0) + (b.yard[g] ?? 0);
        }
      }

      const bnHeader = document.createElement('div');
      bnHeader.className = 'rts-sec-title';
      bnHeader.textContent = `${s.bottlenecksTitle} (${bns.length})`;
      this.drawerBodyEl.appendChild(bnHeader);

      if (bns.length === 0) {
        const okLine = document.createElement('div');
        okLine.className = 'rts-muted';
        okLine.textContent = s.noBottlenecks;
        this.drawerBodyEl.appendChild(okLine);
      } else {
        const bnList = document.createElement('div');
        bnList.className = 'rts-bn-list';
        for (const bn of bns.slice(0, 8)) {
          const btn = document.createElement('button');
          btn.className = 'rts-bn-btn';
          const miss = bn.missingGood ? ` (${s.goods[bn.missingGood]})` : '';
          btn.textContent = `⚠ ${s.buildings[bn.buildingType]} · ${s.statusLabels[bn.status] ?? bn.status}${miss}`;
          btn.addEventListener('click', () => this.cb.onJumpCamera(bn.x, bn.z));
          bnList.appendChild(btn);
        }
        this.drawerBodyEl.appendChild(bnList);
      }

      // Equipment & weapon production orders directly accessible from the Production panel!
      this.drawerBodyEl.appendChild(this.buildBarracksEquipPanel(this.latestState));

      const yardHeader = this.lang === 'pl' ? 'Podw.' : 'Yards';
      const ordHeader = this.lang === 'pl' ? 'Zam.' : 'Ord.';
      const table = document.createElement('table');
      table.className = 'rts-prod-table';
      table.innerHTML = `<thead><tr><th>${s.prodHeaderGood}</th><th>${s.prodHeaderStock}</th><th>${yardHeader}</th><th>${s.prodHeaderRate}</th><th>${s.prodHeaderNet}</th><th>${ordHeader}</th><th>${s.priorityHeader}</th></tr></thead>`;
      const tb = document.createElement('tbody');
      const prios = this.latestState.sides[0].goodPriorities ?? {};
      for (const r of rates) {
        const tr = document.createElement('tr');
        const netCls = r.netPerMin > 0.1 ? 'pos' : r.netPerMin < -0.1 ? 'neg' : '';
        const yAmt = Math.floor(yardTotals[r.good] ?? 0);
        const curPri = (prios[r.good] ?? 0) as -1 | 0 | 1;
        tr.innerHTML =
          `<td>${s.goods[r.good]}</td>` +
          `<td><strong>${Math.floor(r.stock)}</strong></td>` +
          `<td>${yAmt > 0 ? yAmt : '·'}</td>` +
          `<td>+${r.producedPerMin.toFixed(1)}</td>` +
          `<td class="${netCls}">${r.netPerMin >= 0 ? '+' : ''}${r.netPerMin.toFixed(1)}</td>`;

        // Orders cell: direct +12 / clear buttons for all 7 order-regulated armament goods (incl. muskets & powder)
        const tdOrd = document.createElement('td');
        const wType = GOOD_TO_WORKSHOP[r.good];
        if (wType) {
          const shopOrders = this.latestState.buildings
            .filter((x) => x.side === 0 && x.hp > 0 && x.type === wType)
            .reduce((sum, x) => sum + (x.pendingOrders ?? 0), 0);
          const queued = this.latestState.sides[0].equipmentOrders?.[r.good] ?? 0;
          const totalOrd = shopOrders + queued;
          const addBtn = document.createElement('button');
          addBtn.className = `insp-btn ${totalOrd > 0 ? 'active' : ''}`;
          addBtn.style.padding = '1px 5px';
          addBtn.style.fontSize = '10px';
          addBtn.setAttribute('data-prod-order', r.good);
          addBtn.textContent = totalOrd > 0 ? `${totalOrd} +12` : '+12';
          addBtn.title = `${s.ordersLabel}: ${s.goods[r.good]} (+12)`;
          addBtn.addEventListener('click', () => {
            this.cb.onExecute({ type: 'orderEquipmentGood', side: 0, good: r.good, delta: 12 });
            this.refreshInspector(true);
            this.rebuildDrawer(true);
          });
          tdOrd.appendChild(addBtn);
          if (totalOrd > 0) {
            const clrBtn = document.createElement('button');
            clrBtn.className = 'insp-btn danger';
            clrBtn.style.padding = '1px 4px';
            clrBtn.style.fontSize = '10px';
            clrBtn.style.marginLeft = '2px';
            clrBtn.textContent = '✕';
            clrBtn.title = `${s.ordersLabel}: 0`;
            clrBtn.addEventListener('click', () => {
              this.cb.onExecute({ type: 'orderEquipmentGood', side: 0, good: r.good, delta: 0 });
              this.refreshInspector(true);
              this.rebuildDrawer(true);
            });
            tdOrd.appendChild(clrBtn);
          }
        } else {
          tdOrd.textContent = '·';
        }
        tr.appendChild(tdOrd);

        const tdPri = document.createElement('td');
        const priBtn = document.createElement('button');
        priBtn.className = `insp-btn ${curPri > 0 ? 'active' : ''}`;
        priBtn.style.padding = '1px 5px';
        priBtn.style.fontSize = '10px';
        priBtn.textContent = curPri > 0 ? '▲' : curPri < 0 ? '▼' : '·';
        priBtn.title =
          curPri > 0
            ? this.lang === 'pl'
              ? 'Priorytet: Wysoki'
              : 'Priority: High'
            : curPri < 0
              ? this.lang === 'pl'
                ? 'Priorytet: Niski'
                : 'Priority: Low'
              : this.lang === 'pl'
                ? 'Priorytet: Normalny'
                : 'Priority: Normal';
        priBtn.addEventListener('click', () => {
          const nextPri: -1 | 0 | 1 = curPri === 0 ? 1 : curPri === 1 ? -1 : 0;
          this.cb.onExecute({ type: 'setGoodPriority', side: 0, good: r.good, priority: nextPri });
          this.rebuildDrawer(true);
        });
        tdPri.appendChild(priBtn);
        tr.appendChild(tdPri);
        tb.appendChild(tr);
      }
      table.appendChild(tb);
      this.drawerBodyEl.appendChild(table);
    } else if (this.activeTab === 'buildings' && this.latestState) {
      // 4th Tab: Buildings overview by type (count, levels, constructing, stalled, click to cycle camera & inspect; docs/MANUAL.md §4.4)
      const p0Blds = this.latestState.buildings.filter((b) => b.side === 0 && b.hp > 0);
      const byType = new Map<BuildingTypeId, BuildingEntity[]>();
      for (const b of p0Blds) {
        const arr = byType.get(b.type) ?? [];
        arr.push(b);
        byType.set(b.type, arr);
      }
      const listEl = document.createElement('div');
      listEl.className = 'rts-bn-list';
      for (const [bType, arr] of byType) {
        const l1 = arr.filter((x) => x.level === 1 && x.buildProgress >= 1).length;
        const l2 = arr.filter((x) => x.level === 2 && x.buildProgress >= 1).length;
        const l3 = arr.filter((x) => x.level === 3 && x.buildProgress >= 1).length;
        const constr = arr.filter((x) => x.buildProgress < 1 || x.upgradingToLevel !== null).length;
        const stalled = arr.filter((x) => x.buildProgress >= 1 && (x.status === 'noInput' || x.status === 'noWorker' || x.status === 'yardFull')).length;
        const lvlParts: string[] = [];
        if (l1 > 0) lvlParts.push(`${l1}×L1`);
        if (l2 > 0) lvlParts.push(`${l2}×L2`);
        if (l3 > 0) lvlParts.push(`${l3}×L3`);
        if (constr > 0) lvlParts.push(`⏳${constr}`);
        if (stalled > 0) lvlParts.push(`⚠${stalled}`);
        const row = document.createElement('button');
        row.className = 'rts-bn-btn';
        row.textContent = `${s.buildings[bType]} (${arr.length}) · ${lvlParts.join(' ')}`;
        row.addEventListener('click', () => {
          const target = arr[this.buildingJumpCursor % arr.length]!;
          this.buildingJumpCursor++;
          this.cb.onJumpCamera(target.x, target.z);
        });
        listEl.appendChild(row);
      }
      this.drawerBodyEl.appendChild(listEl);
    }
  }

  /** Refreshes dynamic resource counters, alerts, regiment cards, inspector, minimap & end screen. */
  syncFromSim(
    state: SimWorldState,
    terrain: TerrainField,
    camX: number,
    camZ: number,
    selectedRegimentIds: ReadonlySet<number>,
    selectedBuildingId: number | null,
    controlGroups: ReadonlyMap<number, number[]>,
    viewCorners?: readonly (readonly [number, number])[] | null,
  ): void {
    this.latestState = state;
    this.latestSelectedRegs = selectedRegimentIds;
    this.latestSelectedBld = selectedBuildingId;
    this.latestGroups = controlGroups;

    const hasAnySel = selectedRegimentIds.size > 0 || selectedBuildingId !== null;
    if (hasAnySel && !this.hadAnySelection && this.hudCollapsed) {
      this.setHudCollapsed(false);
    }
    this.hadAnySelection = hasAnySel;

    if (this.minimapMapId !== state.mapId) {
      this.bakeMinimapBase(terrain, state);
    }

    const now = performance.now();
    if (now - this.lastHudRefreshMs < 140) return;
    this.lastHudRefreshMs = now;

    this.renderMinimap(state, camX, camZ, viewCorners);

    const s = this.str;
    const p0 = state.sides[0];
    const pop = countPopulation(state, 0);
    const armyMen = countSideArmyMen(state, 0);
    const armyCap = getArmyCap(state);
    const rations = Math.floor(countFoodRationsInStock(p0.stock));

    const chip = (g: GoodId, extraCls = ''): string => {
      const val = Math.floor(p0.stock[g] ?? 0);
      const lbl = this.showResLabels ? ` ${s.goods[g]}` : '';
      return `<span class="res-chip ${extraCls}" title="${s.goods[g]}: ${val}">${GOOD_ICONS[g]}${lbl} ${val}</span>`;
    };
    const matGroup: readonly GoodId[] = ['gold', 'timber', 'planks', 'stone'];
    const foodGroup: readonly GoodId[] = ['grain', 'flour', 'bread', 'fish', 'meat', 'sausages', 'grapes', 'wine', 'ale'];
    const craftGroup: readonly GoodId[] = ['hides', 'leatherArmour', 'ironOre', 'iron', 'weapons', 'mail', 'bows', 'horses'];

    const curEra = eraOfSide(state, 0);
    const eraCraftExtra: GoodId[] =
      curEra >= 2 || (p0.stock.muskets ?? 0) > 0 || (p0.stock.powder ?? 0) > 0 ? ['muskets', 'powder'] : [];

    this.resBarEl.innerHTML =
      matGroup.map((g) => chip(g, g === 'gold' ? 'gold' : '')).join('') +
      `<span class="res-sep">|</span>` +
      foodGroup.map((g) => chip(g)).join('') +
      `<span class="res-sep">|</span>` +
      [...craftGroup, ...eraCraftExtra].map((g) => chip(g)).join('') +
      `<span class="res-sep">|</span>` +
      `<span class="res-chip ${rations < 10 ? 'warn' : ''}" title="Racje żywności">🍽 ${rations}</span>` +
      `<span class="res-chip">👥 ${pop.total}/${pop.capacity} (${s.freeCarriersLabel} ${pop.carriers + pop.builders})</span>` +
      `<span class="res-chip ${p0.armyStarving || p0.unpaidPenaltyActive ? 'warn' : ''}">⚔ ${armyMen}/${armyCap}</span>` +
      (p0.wounded?.length ? `<span class="res-chip" title="${s.woundedHint}">✚ ${p0.wounded.length}</span>` : '');

    // Objective / Scenario strip
    this.objStripEl.innerHTML = '';
    const eraChip = document.createElement('span');
    eraChip.className = 'obj-chip';
    eraChip.textContent = `${['I', 'II', 'III'][curEra - 1]} · ${s.eraNames[curEra - 1]}`;
    this.objStripEl.appendChild(eraChip);
    const sc = state.scenario;
    if (sc.mode === 'tutorial') {
      const nextStep = sc.tutorialSteps.find((st) => !st.completed);
      const done = sc.tutorialSteps.filter((st) => st.completed).length;
      const span = document.createElement('span');
      span.className = 'obj-chip';
      span.textContent = nextStep
        ? `[${done}/${sc.tutorialSteps.length}] ${s.tutorialSteps[nextStep.id] ?? nextStep.id}`
        : `✓ ${s.victoryTitle}`;
      this.objStripEl.appendChild(span);
    } else if (sc.mode === 'defence') {
      const span = document.createElement('span');
      span.className = 'obj-chip';
      const rem = Math.max(0, CAMPAIGN.defenceWinTimeS - state.timeS);
      const nextRem = Math.max(0, sc.nextWaveTimeS - state.timeS);
      span.textContent = sc.waveIndex < 10
        ? `${s.waveLabel(sc.waveIndex)} · ⚔ ${s.tributeCountdown(nextRem)} · ⏳ ${s.tributeCountdown(rem)}`
        : `${s.waveLabel(sc.waveIndex)} · ⏳ ${s.tributeCountdown(rem)}`;
      this.objStripEl.appendChild(span);
    } else if (sc.mode === 'campaign' && sc.missionId !== null) {
      const mt = s.missions[sc.missionId];
      const span = document.createElement('span');
      span.className = 'obj-chip';
      if (sc.missionId === 1 && !p0.tributePaid) {
        const rem = Math.max(0, CAMPAIGN.m1DeadlineS - state.timeS);
        span.textContent = `${mt.title} · ${s.tributeCountdown(rem)}`;
        this.objStripEl.appendChild(span);
        const payBtn = document.createElement('button');
        payBtn.className = 'hud-btn hud-btn-sm btn-primary';
        payBtn.textContent = s.payTributeBtn;
        payBtn.addEventListener('click', () => this.cb.onExecute({ type: 'payTribute', side: 0 }));
        this.objStripEl.appendChild(payBtn);
      } else {
        span.textContent = `${mt.title}: ${mt.objective}`;
        this.objStripEl.appendChild(span);
      }
    } else {
      const span = document.createElement('span');
      span.className = 'obj-chip';
      span.textContent = `${s.mapNames[state.mapId]} · ${s.tributeCountdown(state.timeS)}`;
      this.objStripEl.appendChild(span);
      const sky = state.weather;
      if (sky && (sky.rain > 0.1 || sky.mud > 0.15)) {
        const chip = document.createElement('span');
        chip.className = 'obj-chip';
        chip.textContent = sky.rain > 0.1 ? `🌧 ${s.rainNow}` : `🟤 ${s.mudNow}`;
        chip.title = s.weatherHint;
        this.objStripEl.appendChild(chip);
      }
      // Who is on the way to win by the capture points, and how long is left
      if (sc.pointsVictory && sc.pointsHeldS) {
        for (const side of [0, 1, 2] as const) {
          const heldS = sc.pointsHeldS[side];
          if (heldS < 1) continue;
          const chip = document.createElement('span');
          chip.className = `obj-chip ${side === 0 ? '' : 'warn'}`;
          const who = side === 0 ? s.pointsMine : side === 1 ? s.jumpRival1Btn : s.jumpRival2Btn;
          chip.textContent = `⚑ ${who} ${s.tributeCountdown(Math.max(0, POINTS_VICTORY.holdS - heldS))}`;
          chip.title = s.pointsVictoryHint(Math.round(POINTS_VICTORY.holdS / 60));
          this.objStripEl.appendChild(chip);
        }
      }
    }

    if (p0.unpaidPenaltyActive) {
      const w = document.createElement('span');
      w.className = 'obj-chip warn';
      w.textContent = s.upkeepUnpaid;
      this.objStripEl.appendChild(w);
    }
    if (p0.armyStarving) {
      const w = document.createElement('span');
      w.className = 'obj-chip warn';
      w.textContent = s.armyStarving;
      this.objStripEl.appendChild(w);
    }
    const lowPowderReg = state.regiments.some(
      (r) =>
        r.side === 0 &&
        countAliveSoldiers(r) > 0 &&
        UNIT_DEFS[r.unitType].firearm &&
        !r.noUpkeep &&
        (r.ammoVolleys ?? 8) <= 2,
    );
    if (lowPowderReg && (p0.stock.powder ?? 0) < 4) {
      const w = document.createElement('span');
      w.className = 'obj-chip warn';
      w.textContent = `🧨 ${s.lowPowderWarning}`;
      this.objStripEl.appendChild(w);
    }
    const plannedCount = state.roads.filter((r) => r.planned && (r.side ?? 0) === 0).length;
    if (plannedCount > 0) {
      const cBtn = document.createElement('button');
      cBtn.className = 'hud-btn hud-btn-sm';
      cBtn.textContent = `✕ ${s.cancelPlannedRoadsBtn} (${plannedCount})`;
      cBtn.addEventListener('click', () => this.cb.onExecute({ type: 'cancelPlannedRoads', side: 0 }));
      this.objStripEl.appendChild(cBtn);
    }

    // Keep Build menu upper-right building count badges updated live in-place without interrupting hover clicks!
    if (this.activeTab === 'build') {
      const liveCounts = new Map<string, number>();
      for (const b of state.buildings) {
        if (b.side === 0 && b.hp > 0) liveCounts.set(b.type, (liveCounts.get(b.type) ?? 0) + 1);
      }
      let gateCnt = 0;
      for (const g of state.gates) {
        if (g.side === 0 && !g.destroyed && g.hp > 0) gateCnt++;
      }
      liveCounts.set('gate', gateCnt);
      this.drawerBodyEl.querySelectorAll<HTMLElement>('.rts-bld-count[data-count-for]').forEach((el) => {
        const key = el.getAttribute('data-count-for') ?? '';
        const cnt = liveCounts.get(key) ?? 0;
        if (el.textContent !== String(cnt)) el.textContent = String(cnt);
        el.classList.toggle('zero', cnt === 0);
      });
    }

    // Refresh Production / Buildings body at a calm 900 ms cadence without touching tab buttons or interrupting hover clicks!
    if (
      (this.activeTab === 'production' || this.activeTab === 'buildings') &&
      now - this.lastDrawerRefreshMs >= 900 &&
      !this.drawerEl.matches(':hover')
    ) {
      this.lastDrawerRefreshMs = now;
      this.rebuildDrawer(true);
    }

    // Clickable alerts feed (last 4 side-0 alerts within 45 s)
    this.alertsEl.innerHTML = '';
    const recentAlerts = state.alerts
      .filter((a) => a.side === 0 && state.timeS - a.timeS < 45)
      .slice(-4)
      .reverse();
    const factionLabel = (sideNum: number): string =>
      sideNum === 0 ? s.jumpKeepBtn : sideNum === 1 ? s.jumpRival1Btn : s.jumpRival2Btn;
    for (const al of recentAlerts) {
      const btn = document.createElement('button');
      btn.className = 'rts-alert-btn';
      let label = `⚑ ${this.alertLabel(al)}`;
      if (al.kind === 'greatBuilding') {
        const [phase, bKey, sideStr] = al.detail.split(':');
        const bName = s.buildings[bKey as BuildingTypeId] ?? bKey;
        const fName = factionLabel(Number(sideStr ?? 0));
        const verb =
          phase === 'completed'
            ? this.lang === 'pl' ? 'ukończona' : 'completed'
            : this.lang === 'pl' ? 'w budowie' : 'started';
        label = `🏛 ${fName}: ${bName} (${verb})`;
      } else if (al.kind === 'eraAdvanced') {
        const [eraTok, sideStr] = al.detail.split(':');
        const eraNum = Number((eraTok ?? '').replace('era_', '')) || 2;
        const eraName = s.eraNames[Math.max(0, Math.min(2, eraNum - 1))]!;
        const sideNum = sideStr !== undefined ? Number(sideStr) : 0;
        label =
          sideNum === 0
            ? `⏳ ${eraName}`
            : `⏳ ${factionLabel(sideNum)} → ${eraName}`;
      } else if (al.kind === 'lowPowder') {
        const uName = s.units[al.detail as UnitTypeId] ?? al.detail;
        label = `🧨 ${s.lowPowderWarning}: ${uName}`;
      } else if (al.kind === 'generalFell') {
        label = `👑 ${al.detail === 'mine' ? s.generalFellMine : s.generalFellEnemy}`;
      }
      btn.textContent = label;
      btn.addEventListener('click', () => this.cb.onJumpCamera(al.x, al.z));
      this.alertsEl.appendChild(btn);
    }

    // Clickable Economy Bottleneck Alert Chips (yardFull 24+, missing iron/powder/inputs, noWorker -> click jumps camera directly to workshop!)
    const bottlenecks = listBottlenecks(state, 0);
    if (bottlenecks.length > 0) {
      const priorityRank = (bn: (typeof bottlenecks)[number]): number => {
        if (bn.status === 'yardFull') return 0;
        if (bn.missingGood === 'iron' || bn.missingGood === 'powder' || bn.missingGood === 'muskets') return 1;
        if (bn.status === 'noInput') return 2;
        return 3;
      };
      const topBottlenecks = [...bottlenecks]
        .sort((a, b) => priorityRank(a) - priorityRank(b))
        .slice(0, 4);
      for (const bn of topBottlenecks) {
        const bBtn = document.createElement('button');
        bBtn.className = `rts-alert-btn rts-bn-chip ${bn.status === 'yardFull' ? 'yard-full' : 'no-input'}`;
        bBtn.title = s.bottleneckJumpHint;
        const icon = bn.status === 'yardFull' ? '📦' : bn.status === 'noWorker' ? '👷' : '⚠';
        const reasonTxt =
          bn.status === 'yardFull'
            ? s.statusLabels.yardFull
            : bn.status === 'noInput' && bn.missingGood
              ? `${s.statusLabels.noInput}: ${s.goods[bn.missingGood]}`
              : s.statusLabels[bn.status];
        bBtn.textContent = `${icon} ${s.buildings[bn.buildingType]} (${reasonTxt})`;
        bBtn.addEventListener('click', () => {
          this.cb.onJumpCamera(bn.x, bn.z);
          this.cb.onSelectBuilding?.(bn.buildingId);
        });
        this.alertsEl.appendChild(bBtn);
      }
    }

    // Persistent Bottom Regiment Cards + Touch Multi-Select & Positioning Controls
    this.regStripEl.innerHTML = '';
    const p0Regs = state.regiments.filter((r) => r.side === 0 && countAliveSoldiers(r) > 0);
    if (selectedRegimentIds.size > 0) {
      const isPoseNow = this.activeTool?.kind === 'regimentPose';
      const quickPoseBtn = document.createElement('button');
      quickPoseBtn.className = `rts-reg-card ${isPoseNow ? 'selected' : ''}`;
      quickPoseBtn.style.minWidth = '74px';
      quickPoseBtn.innerHTML = `<div class="rc-top"><span>${s.setPoseBtn}</span></div>`;
      quickPoseBtn.title = s.setPoseHint;
      quickPoseBtn.addEventListener('click', () => {
        this.cb.onSelectTool(isPoseNow ? null : { kind: 'regimentPose' });
        this.refreshInspector(true);
      });
      this.regStripEl.appendChild(quickPoseBtn);
    }
    if (p0Regs.length >= 2) {
      const multiBtn = document.createElement('button');
      multiBtn.className = `rts-reg-card ${this.multiSelectMode ? 'selected' : ''}`;
      multiBtn.style.minWidth = '64px';
      multiBtn.innerHTML = `<div class="rc-top"><span>${s.multiSelectBtn}</span></div>`;
      multiBtn.addEventListener('click', () => this.cb.onToggleMultiSelect());
      this.regStripEl.appendChild(multiBtn);

      const allSelected = p0Regs.every((r) => selectedRegimentIds.has(r.id));
      const allBtn = document.createElement('button');
      allBtn.className = `rts-reg-card ${allSelected ? 'selected' : ''}`;
      allBtn.style.minWidth = '64px';
      allBtn.innerHTML = `<div class="rc-top"><span>⚔ ${s.selectAllBtn}</span></div>`;
      allBtn.addEventListener('click', () => this.cb.onSelectAllRegiments());
      this.regStripEl.appendChild(allBtn);
    }
    for (const r of p0Regs) {
      const alive = countAliveSoldiers(r);
      const hpPct = Math.round((alive / Math.max(1, r.maxMen)) * 100);
      const morPct = Math.round((r.morale / Math.max(1, r.maxMorale)) * 100);
      let grpTag = '';
      for (const [gn, ids] of this.latestGroups) {
        if (ids.includes(r.id)) {
          grpTag = String(gn);
          break;
        }
      }
      const rDef = UNIT_DEFS[r.unitType];
      const badges: string[] = [];
      if (r.isArmyCaptain) badges.push('👑');
      if (r.garrisonedInBuildingId !== null) badges.push('🏰');
      if (r.shattered || r.routing) badges.push('🏳');
      else if (rDef.unitClass !== 'siege' && !r.captainAlive) badges.push('⚠');
      if ((r.limberTimerS ?? 0) > 0) badges.push('⚙');
      if (rDef.firearm && r.ammoVolleys !== undefined && r.ammoVolleys <= 1.5) badges.push('🧨');
      if (r.fatigue >= 0.72) badges.push('😮‍💨');
      const badgeTag = badges.length > 0 ? ` ${badges.join('')}` : '';
      const card = document.createElement('button');
      card.className = `rts-reg-card ${selectedRegimentIds.has(r.id) ? 'selected' : ''} ${r.routing ? 'routing' : ''}`;
      card.innerHTML =
        `<div class="rc-top"><span>${unitAbbr(r.unitType)}${badgeTag}</span><span>${alive}/${r.maxMen}</span></div>` +
        `<div class="rc-bar"><div class="rc-hp" style="width:${hpPct}%"></div></div>` +
        `<div class="rc-bar"><div class="rc-mor" style="width:${morPct}%"></div></div>` +
        (grpTag ? `<span class="rc-grp">${grpTag}</span>` : '') +
        (r.veteranTier > 0 ? `<span class="rc-vet">${'★'.repeat(r.veteranTier)}</span>` : '');
      card.addEventListener('click', (ev) => this.cb.onSelectRegiment(r.id, ev.shiftKey, false));
      card.addEventListener('dblclick', () => this.cb.onSelectRegiment(r.id, false, true));
      this.regStripEl.appendChild(card);
    }

    this.refreshInspector(false);

    // Victory / Defeat End Screen trigger!
    if (sc.outcome !== 'playing' && !this.lastEndShown) {
      this.lastEndShown = true;
      this.showEndScreen(state);
    }
  }

  setSelection(selectedRegimentIds: ReadonlySet<number>, selectedBuildingId: number | null): void {
    this.latestSelectedRegs = selectedRegimentIds;
    this.latestSelectedBld = selectedBuildingId;
    this.refreshInspector(true);
  }

  private setInspectorOpen(open: boolean): void {
    this.inspectorEl.classList.toggle('hidden', !open);
    this.drawerEl.classList.toggle('hidden', open);
  }

  refreshInspector(force = true): void {
    const state = this.latestState;
    if (!state) {
      this.setInspectorOpen(false);
      this.lastInspectorSig = '';
      return;
    }
    const s = this.str;

    // 1. Selected Regiment(s) Inspector
    if (this.latestSelectedRegs.size > 0) {
      const regs: RegimentEntity[] = [];
      for (const id of this.latestSelectedRegs) {
        const r = state.regiments.find((x) => x.id === id && countAliveSoldiers(x) > 0);
        if (r) regs.push(r);
      }
      if (regs.length === 0) {
        this.setInspectorOpen(false);
        this.lastInspectorSig = '';
        return;
      }
      this.setInspectorOpen(true);

      const primary = regs[0]!;
      const def = UNIT_DEFS[primary.unitType];
      const alive = countAliveSoldiers(primary);
      const primaryRanks = primary.ranks ?? Math.max(1, Math.ceil(Math.max(1, alive) / Math.max(1, primary.width)));
      const ids = regs.map((r) => r.id);
      const isPose = this.activeTool?.kind === 'regimentPose';
      const savedForms = state.sides[0].savedFormations ?? [];
      const savedSig = savedForms.map((f) => `${f.id}:${f.slots.length}`).join('|');
      const regSig = `r:${ids.join(',')}:${primary.unitType}:${primary.formation}:${primaryRanks}:${primary.width}:${primary.stance}:${primary.holdFire}:${Boolean(primary.dismounted)}:${primary.routing}:${Boolean(primary.shattered)}:${Boolean(primary.limbered)}:${String(primary.manualLimbered ?? '')}:${Boolean(primary.isArmyCaptain)}:${isPose}:${savedSig}:${this.lang}`;

      const ammoMax = primary.maxAmmoVolleys ?? 0;
      const ammoCur = primary.ammoVolleys !== undefined ? Math.ceil(primary.ammoVolleys) : 0;
      const ammoHtml =
        def.firearm && ammoMax > 0
          ? ` · <span style="color:${ammoCur <= 2 ? '#f0a64c' : '#d8d2c0'}">🧨 ${s.ammoLabel} ${ammoCur}/${ammoMax}</span>`
          : '';
      const staminaPct = Math.max(0, Math.min(100, Math.round((1 - primary.fatigue) * 100)));
      const staminaTxt =
        primary.fatigue >= 0.78
          ? s.staminaExhausted
          : primary.fatigue >= 0.5
            ? s.staminaTired
            : primary.fatigue >= 0.25
              ? s.staminaWinded
              : s.staminaFresh;
      const staminaCol =
        primary.fatigue >= 0.78
          ? '#ee7766'
          : primary.fatigue >= 0.5
            ? '#f0b254'
            : '#94d88c';
      const gunStateText =
        def.limberS && (primary.limberTimerS ?? 0) > 0
          ? `${primary.limberTarget === 'limbered' ? s.limberingLabel : s.unlimberingLabel} (${Math.ceil(primary.limberTimerS ?? 0)} s)`
          : def.limberS && primary.limbered
            ? s.limberedLabel
            : '';
      const statusText = primary.shattered
        ? s.shatteredLabel
        : primary.routing
          ? s.routingLabel
          : def.unitClass === 'siege'
            ? gunStateText
            : primary.isArmyCaptain
              ? `👑 ${s.armyCaptainBadge}`
              : primary.captainAlive
                ? s.captainAlive
                : s.captainFallen;
      const headHtml =
        `<strong>${regs.length > 1 ? `${regs.length}× ` : ''}${UNIT_ICONS[primary.unitType]} ${s.units[primary.unitType]}</strong>` +
        `<span>${alive}/${primary.maxMen} · ${s.ranksLabel}: ${primaryRanks} (${primary.width}×${primaryRanks}) · ${s.moraleLabel} ${Math.round(primary.morale)}/${Math.round(primary.maxMorale)} · <span style="color:${staminaCol}">${s.staminaLabel} ${staminaPct}% (${staminaTxt})</span>${ammoHtml}</span>` +
        `<span class="insp-cap">${statusText}${primary.veteranTier > 0 ? ` · ${s.veteranLabel} ${'★'.repeat(primary.veteranTier)}` : ''}</span>`;

      if (!force && regSig === this.lastInspectorSig) {
        const existingHead = this.inspectorEl.querySelector('.insp-head');
        if (existingHead) existingHead.innerHTML = headHtml;
        return;
      }
      this.lastInspectorSig = regSig;
      this.inspectorEl.innerHTML = '';

      const header = document.createElement('div');
      header.className = 'insp-head';
      header.innerHTML = headHtml;
      this.inspectorEl.appendChild(header);

      if (isPose) {
        const poseBanner = document.createElement('div');
        poseBanner.className = 'insp-prod-info';
        poseBanner.style.display = 'flex';
        poseBanner.style.alignItems = 'center';
        poseBanner.style.justifyContent = 'space-between';
        poseBanner.style.gap = '6px';
        poseBanner.innerHTML = `<span>⌖ ${s.poseToolHint}</span>`;
        const cancelPose = document.createElement('button');
        cancelPose.className = 'insp-btn danger';
        cancelPose.textContent = `✕ ${s.cancelTool}`;
        cancelPose.addEventListener('click', () => {
          this.cb.onSelectTool(null);
          this.refreshInspector(true);
        });
        poseBanner.appendChild(cancelPose);
        this.inspectorEl.appendChild(poseBanner);
      }

      const actRow = document.createElement('div');
      actRow.className = 'insp-actions';

      // Target Position & Facing Rotation tool (`⌖ Ustaw szyk`)
      const poseBtn = document.createElement('button');
      poseBtn.className = `insp-btn ${isPose ? 'active' : 'btn-primary'}`;
      poseBtn.setAttribute('data-set-pose', '1');
      poseBtn.textContent = s.setPoseBtn;
      poseBtn.title = s.setPoseHint;
      poseBtn.addEventListener('click', () => {
        this.cb.onSelectTool(isPose ? null : { kind: 'regimentPose' });
        this.refreshInspector(true);
      });
      actRow.appendChild(poseBtn);

      // Assign Army General ("Wódz tutaj" / "General here") on any eligible standing player regiment
      if (
        regs.length === 1 &&
        !primary.isArmyCaptain &&
        def.unitClass !== 'siege' &&
        primary.unitType !== 'militia' &&
        !primary.routing &&
        !primary.shattered
      ) {
        const genBtn = document.createElement('button');
        genBtn.className = 'insp-btn';
        genBtn.setAttribute('data-assign-general', String(primary.id));
        genBtn.textContent = s.makeGeneralBtn;
        genBtn.title = s.makeGeneralTip;
        genBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'assignGeneral', side: 0, regimentId: primary.id });
          this.refreshInspector(true);
        });
        actRow.appendChild(genBtn);
      }

      // Save multi-unit formation button when 2+ regiments are selected
      if (regs.length >= 2) {
        const saveFormBtn = document.createElement('button');
        saveFormBtn.className = 'insp-btn';
        saveFormBtn.setAttribute('data-save-formation', '1');
        saveFormBtn.textContent = s.saveFormationBtn;
        saveFormBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'saveArmyFormation', side: 0, regimentIds: ids });
          this.refreshInspector(true);
        });
        actRow.appendChild(saveFormBtn);
      }

      // Movement pace toggle: Marsz (Walk) vs Bieg / Galop (Run) for ALL infantry & cavalry units!
      if (def.runSpeedMs > def.walkSpeedMs + 0.05) {
        const isCavalryMounted = def.unitClass === 'cavalry' && !primary.dismounted;
        const isRunning = Boolean(primary.runMode) || primary.order?.kind === 'run' || primary.order?.kind === 'charge';
        const marchBtn = document.createElement('button');
        marchBtn.className = `insp-btn ${!isRunning ? 'active' : ''}`;
        marchBtn.textContent = isCavalryMounted ? `🐎 ${s.marchBtn}` : `🚶 ${s.marchBtn}`;
        marchBtn.title = `${s.marchBtn} (R)`;
        marchBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setRunMode', side: 0, regimentIds: ids, run: false });
          this.refreshInspector(true);
        });
        actRow.appendChild(marchBtn);

        const runBtn = document.createElement('button');
        runBtn.className = `insp-btn ${isRunning ? 'active' : ''}`;
        runBtn.textContent = isCavalryMounted ? `💨 ${s.gallopBtn}` : `🏃 ${s.runBtn}`;
        runBtn.title = isCavalryMounted ? `${s.gallopBtn} (2× PPM / R)` : `${s.runBtn} (2× PPM / R)`;
        runBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setRunMode', side: 0, regimentIds: ids, run: true });
          this.refreshInspector(true);
        });
        actRow.appendChild(runBtn);
      }

      // Formations (including Hollow Square for Era 2-3 muskets & polearms!)
      const forms: FormationKind[] = ['line', 'column', 'loose'];
      if (def.antiCavBonus > 0) forms.push('schiltron');
      if (
        primary.unitType === 'musketeers' ||
        primary.unitType === 'lineInfantry' ||
        primary.unitType === 'pikemen' ||
        primary.unitType === 'halberdiers'
      ) {
        forms.push('square');
      }
      if (def.unitClass === 'cavalry' && !primary.dismounted) forms.push('wedge');
      for (const f of forms) {
        const btn = document.createElement('button');
        btn.className = `insp-btn ${primary.formation === f ? 'active' : ''}`;
        btn.textContent = s.formations[f];
        btn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setFormation', side: 0, regimentIds: ids, formation: f });
          this.refreshInspector(true);
        });
        actRow.appendChild(btn);
      }

      // Ranks (`Szeregi`: 1, 2, 3, 4, 6)
      const rankLbl = document.createElement('span');
      rankLbl.className = 'insp-inline-lbl';
      rankLbl.textContent = `${s.ranksLabel}:`;
      actRow.appendChild(rankLbl);
      for (const rk of RANK_CHOICES) {
        const rkBtn = document.createElement('button');
        rkBtn.className = `insp-btn ${primaryRanks === rk ? 'active' : ''}`;
        rkBtn.setAttribute('data-rank', String(rk));
        rkBtn.textContent = `${rk}`;
        rkBtn.title = `${s.ranksLabel}: ${rk}`;
        rkBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setRanks', side: 0, regimentIds: ids, ranks: rk });
          this.refreshInspector(true);
        });
        actRow.appendChild(rkBtn);
      }

      // Stances (including Shield Wall, Pike Wall & Era 2-3 Volley Fire!)
      const stances: StanceKind[] = ['hold', 'guard', 'skirmish'];
      if (def.shieldBlock >= 0.2) stances.push('shieldWall');
      if (def.antiCavBonus > 0 && def.unitClass === 'infantry') stances.push('pikeWall');
      if (def.firearm && def.ranged) stances.push('volleyFire');
      for (const st of stances) {
        const btn = document.createElement('button');
        btn.className = `insp-btn ${primary.stance === st ? 'active' : ''}`;
        btn.textContent = s.stances[st];
        btn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setStance', side: 0, regimentIds: ids, stance: st });
          this.refreshInspector(true);
        });
        actRow.appendChild(btn);
      }

      // Dragoon Dismount / Remount toggle
      if (primary.unitType === 'dragoons') {
        const dmBtn = document.createElement('button');
        dmBtn.className = `insp-btn ${primary.dismounted ? 'active' : ''}`;
        dmBtn.textContent = primary.dismounted ? `🐎 ${s.remountBtn}` : `🥾 ${s.dismountBtn}`;
        dmBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setDismounted', side: 0, regimentIds: ids, dismounted: !primary.dismounted });
          this.refreshInspector(true);
        });
        actRow.appendChild(dmBtn);
      }

      // Artillery manual Limber / Unlimber toggle
      if (def.limberS) {
        const isLimbered = Boolean(primary.limbered || primary.limberTarget === 'limbered' || primary.manualLimbered === true);
        const lmBtn = document.createElement('button');
        lmBtn.className = `insp-btn ${isLimbered ? 'active' : ''}`;
        lmBtn.textContent = isLimbered ? `⚙ ${s.unlimberBtn}` : `⚙ ${s.limberBtn}`;
        lmBtn.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setGunLimber', side: 0, regimentIds: ids, limbered: !isLimbered });
          this.refreshInspector(true);
        });
        actRow.appendChild(lmBtn);
      }

      // Ladders and siege towers for foot that storms walls
      const stormers = regs.filter(canCarrySiegeGear);
      if (stormers.length > 0) {
        const gear = primary.siegeGear;
        if (gear) {
          const left = Math.ceil(primary.siegeGearLeftS ?? 0);
          const db = document.createElement('button');
          db.className = 'insp-btn active';
          db.textContent = `${s.siegeGear[gear].icon} ${s.siegeGear[gear].name}${left > 0 ? ` ${left} s` : ' ✓'}`;
          db.title = `${s.siegeGearHint}\n${s.siegeGearDropHint}`;
          db.addEventListener('click', () => {
            this.cb.onExecute({ type: 'dropSiegeGear', side: 0, regimentIds: ids });
            this.refreshInspector(true);
          });
          actRow.appendChild(db);
        } else {
          const keepLevel = state.buildings.find((b) => b.side === 0 && b.type === 'keep' && b.hp > 0)?.level ?? 0;
          for (const kind of ['ladders', 'tower'] as const) {
            const spec = SIEGE_GEAR[kind];
            const gb = document.createElement('button');
            gb.className = 'insp-btn';
            gb.textContent = `${s.siegeGear[kind].icon} ${s.siegeGear[kind].name}`;
            gb.disabled = keepLevel < spec.keepLevel || !hasResources(state.sides[0].stock, spec.cost);
            const costStr = Object.entries(spec.cost)
              .map(([g, a]) => `${a} ${s.goods[g as GoodId]}`)
              .join(', ');
            gb.title = `${costStr} · ${spec.buildS} s${keepLevel < spec.keepLevel ? ` · ${s.buildings.keep} ${spec.keepLevel}` : ''}\n${s.siegeGearHint}`;
            gb.addEventListener('click', () => {
              this.cb.onExecute({ type: 'buildSiegeGear', side: 0, regimentIds: stormers.map((r) => r.id), gear: kind });
              this.refreshInspector(true);
            });
            actRow.appendChild(gb);
          }
        }
      }

      if (def.ranged) {
        const hf = document.createElement('button');
        hf.className = `insp-btn ${primary.holdFire ? 'active' : ''}`;
        hf.textContent = s.holdFireLabel;
        hf.addEventListener('click', () => {
          this.cb.onExecute({ type: 'setHoldFire', side: 0, regimentIds: ids, holdFire: !primary.holdFire });
          this.refreshInspector(true);
        });
        actRow.appendChild(hf);
      }

      const fb = document.createElement('button');
      fb.className = 'insp-btn';
      fb.textContent = s.fallbackBtn;
      fb.addEventListener('click', () =>
        this.cb.onExecute({ type: 'issueOrder', side: 0, regimentIds: ids, order: { kind: 'fallbackKeep', x: 0, z: 0 } }),
      );
      actRow.appendChild(fb);

      // Reinforce thinned regiment at nearby Barracks (preserves veteran rank!)
      if (regs.length === 1 && this.latestState) {
        const rfInfo = inspectRegimentReinforce(this.latestState, 0, primary.id);
        if (rfInfo.missingMen > 0) {
          const rfBtn = document.createElement('button');
          rfBtn.className = 'insp-btn';
          rfBtn.disabled = !rfInfo.canReinforce;
          rfBtn.textContent = `➕ ${s.reinforceBtn} (+${rfInfo.missingMen})`;
          const costStr = Object.entries(rfInfo.cost)
            .map(([g, a]) => `${a} ${s.goods[g as GoodId]}`)
            .join(', ');
          rfBtn.title = rfInfo.canReinforce
            ? `${s.reinforceBtn} (+${rfInfo.missingMen}): ${costStr}`
            : `${s.reinforceBtn}: ${rfInfo.reason}${costStr ? ` (${costStr})` : ''}`;
          rfBtn.addEventListener('click', () => {
            this.cb.onExecute({ type: 'reinforceRegiment', side: 0, regimentId: primary.id });
            this.refreshInspector(true);
          });
          actRow.appendChild(rfBtn);
        }
      }

      // Refit buttons when single regiment has valid refit targets
      if (regs.length === 1 && def.refitTargets.length > 0) {
        for (const tgt of def.refitTargets.slice(0, 2)) {
          const rf = document.createElement('button');
          rf.className = 'insp-btn';
          rf.textContent = `${s.refitBtn}: ${s.units[tgt]}`;
          rf.addEventListener('click', () =>
            this.cb.onExecute({ type: 'refitRegiment', side: 0, regimentId: primary.id, targetType: tgt }),
          );
          actRow.appendChild(rf);
        }
      }

      // Merge when 2 same-type regiments selected
      if (regs.length === 2 && regs[0]!.unitType === regs[1]!.unitType) {
        const mg = document.createElement('button');
        mg.className = 'insp-btn';
        mg.textContent = s.mergeBtn;
        mg.addEventListener('click', () =>
          this.cb.onExecute({ type: 'mergeRegiments', side: 0, primaryId: regs[0]!.id, secondaryId: regs[1]!.id }),
        );
        actRow.appendChild(mg);
      }

      const dis = document.createElement('button');
      dis.className = 'insp-btn danger';
      dis.textContent = s.disbandBtn;
      dis.addEventListener('click', () => {
        for (const id of ids) this.cb.onExecute({ type: 'disbandRegiment', side: 0, regimentId: id });
      });
      actRow.appendChild(dis);

      this.inspectorEl.appendChild(actRow);

      if (isPose) {
        const hint = document.createElement('div');
        hint.className = 'insp-upgrade-note';
        hint.textContent = `⌖ ${s.setPoseHint}`;
        this.inspectorEl.appendChild(hint);
      }

      // Saved Multi-Unit Formations list (selects units + enters target position preview!)
      if (savedForms.length > 0) {
        const sfRow = document.createElement('div');
        sfRow.className = 'insp-actions';
        const sfLbl = document.createElement('span');
        sfLbl.className = 'insp-inline-lbl';
        sfLbl.textContent = `${s.savedFormationsLabel}:`;
        sfRow.appendChild(sfLbl);

        for (const f of savedForms) {
          const aliveIds = f.slots
            .map((sl) => sl.regimentId)
            .filter((id) => state.regiments.some((r) => r.id === id && r.side === 0 && countAliveSoldiers(r) > 0));
          if (aliveIds.length === 0) continue;
          const isMatched =
            aliveIds.length === ids.length && aliveIds.every((id) => this.latestSelectedRegs.has(id));
          const fBtn = document.createElement('button');
          fBtn.className = `insp-btn ${isMatched ? 'active' : ''}`;
          fBtn.setAttribute('data-saved-formation', String(f.id));
          fBtn.textContent = `⚑ ${f.name} (${aliveIds.length})`;
          fBtn.addEventListener('click', () => {
            aliveIds.forEach((id, idx) => this.cb.onSelectRegiment(id, idx > 0, false));
            this.cb.onSelectTool({ kind: 'regimentPose' });
          });
          const delBtn = document.createElement('button');
          delBtn.className = 'insp-btn danger';
          delBtn.textContent = '✕';
          delBtn.addEventListener('click', () => {
            this.cb.onExecute({ type: 'deleteArmyFormation', side: 0, formationId: f.id });
            this.refreshInspector(true);
          });
          sfRow.append(fBtn, delBtn);
        }
        this.inspectorEl.appendChild(sfRow);
      }
      return;
    }

    // 2. Selected Building Inspector (diffed by signature so Upgrade/Pause/Demolish buttons NEVER drop clicks!)
    if (this.latestSelectedBld !== null) {
      const b: BuildingEntity | undefined = state.buildings.find((x) => x.id === this.latestSelectedBld && x.hp > 0);
      if (!b) {
        this.setInspectorOpen(false);
        this.lastInspectorSig = '';
        return;
      }
      this.setInspectorOpen(true);

      const def = BUILDING_DEFS[b.type];
      const uCheck = inspectBuildingUpgrade(state, 0, b);
      const formatGoodList = (map: ResourceMap, includeSawmillHint = false): string => {
        const hasSawmill = state.buildings.some(
          (x) => x.side === 0 && x.type === 'sawmill' && x.hp > 0 && x.buildProgress >= 1,
        );
        const parts: string[] = [];
        for (const g of Object.keys(map) as GoodId[]) {
          const amt = map[g] ?? 0;
          if (amt <= 0) continue;
          const hint = includeSawmillHint && g === 'planks' && !hasSawmill ? ` (${s.sawmillHint})` : '';
          parts.push(`${amt} ${s.goods[g]}${hint}`);
        }
        return parts.join(', ');
      };

      const matProgressStr = (): string => {
        const parts: string[] = [];
        for (const g of Object.keys(b.buildCostNeeded) as GoodId[]) {
          const need = b.buildCostNeeded[g] ?? 0;
          if (need <= 0) continue;
          const deliv = Math.min(need, Math.floor(b.buildCostDelivered[g] ?? 0));
          parts.push(`${s.goods[g]} ${deliv}/${need}`);
        }
        return parts.length > 0 ? ` (${parts.join(', ')})` : '';
      };

      const isEquipShop = isEquipmentWorkshop(b.type);
      const equipOrdersStr = isEquipShop ? ` · ${s.ordersLabel}: ${b.pendingOrders ?? 0}` : '';
      const tCheck = b.type === 'keep' ? inspectTransportUpgrade(state, 0) : null;
      const transportStr =
        b.type === 'keep'
          ? ` · 🛞 ${s.transportLabel}: ${s.transportLevels[(state.sides[0].transportLevel ?? 1) - 1]}`
          : '';
      const lvlIdx = Math.max(0, Math.min(4, b.level - 1));
      const watchCap = ECONOMY.watchtowerGarrisonByLevel[lvlIdx]!;
      const garrisonStr =
        b.type === 'watchtower' && b.buildProgress >= 1
          ? b.garrisonCount > 0 && b.garrisonType
            ? ` · 🏰 ${this.lang === 'pl' ? 'Obsada' : 'Garrison'}: ${b.garrisonCount}/${watchCap} (${s.units[b.garrisonType]})`
            : ` · 🏰 ${this.lang === 'pl' ? `Obsada: 0/${watchCap} (pusta — PPM strzelcami: łucznicy/kusznicy/muszkieterzy/strzelcy)` : `Garrison: 0/${watchCap} (empty — RMB with foot ranged units)`}`
          : '';

      const extra =
        b.type === 'house'
          ? ` · ${s.residentsLabel}: ${b.residents}/${ECONOMY.houseCapacityByLevel[lvlIdx]} · 🍞${b.houseFoodRations.toFixed(1)} 🍷${b.houseWineCasks.toFixed(1)}`
          : b.buildProgress < 1
            ? ` · ${Math.round(b.buildProgress * 100)}%${matProgressStr()}`
            : b.upgradingToLevel !== null
              ? ` · → ${s.levelLabel}${b.upgradingToLevel}${matProgressStr()}`
              : (b.type === 'farm' || b.type === 'vineyard') && b.strips.length > 0
                ? ` · ${this.lang === 'pl' ? 'Pola' : 'Strips'}: ${b.strips.length}/12`
                : `${equipOrdersStr}${transportStr}${garrisonStr}`;

      const headHtml =
        `<strong>${s.buildings[b.type]} ${s.levelLabel}${b.level}/${def.maxLevel}</strong>` +
        `<span>${s.hpLabel} ${Math.round(b.hp)}/${b.maxHp} · ${s.statusLabels[b.status] ?? b.status}${extra}</span>`;

      const formatIconGoods = (map: ResourceMap): string => {
        const parts: string[] = [];
        for (const g of Object.keys(map) as GoodId[]) {
          const amt = map[g] ?? 0;
          if (amt <= 0) continue;
          parts.push(`${amt} ${GOOD_ICONS[g]} ${s.goods[g]}`);
        }
        return parts.join(', ');
      };
      const isPl = this.lang === 'pl';
      const lblProd = isPl ? 'Produkcja' : 'Produces';
      const lblCost = isPl ? 'Koszt' : 'Cost';
      const lblFree = isPl ? 'bez surowców' : 'no input materials';
      const marketRates = getMarketTradeMultipliers(state, b.side);
      let prodInfoText = '';
      if (def.recipe) {
        const outStr = formatIconGoods(def.recipe.outputs);
        const inStr = formatIconGoods(def.recipe.inputs);
        const lvlSpeed = ECONOMY.levelSpeedMul[lvlIdx] ?? 1;
        const bonusPct = Math.round((ECONOMY.levelOutputBonus[lvlIdx] ?? 0) * 100);
        const effCycleS = def.recipe.cycleS / lvlSpeed;
        const cycStr = effCycleS < 10 ? effCycleS.toFixed(1) : Math.round(effCycleS).toString();
        const bonusNote = bonusPct > 0 ? (isPl ? ` · +${bonusPct}% premii plonu` : ` · +${bonusPct}% bonus yield`) : '';
        const orderNote = isEquipShop ? (isPl ? ' · na zamówienie' : ' · on order') : '';
        prodInfoText = `${lblProd}: ${outStr} · ${lblCost}: ${inStr || lblFree} (${cycStr} s · ×${lvlSpeed.toFixed(1)}${bonusNote}${orderNote})`;
      } else {
        switch (b.type) {
          case 'woodcutter': {
            const timberY = ECONOMY.woodcutterTimberByLevel[lvlIdx]!;
            const fellR = ECONOMY.woodcutterFellRadiusByLevel[lvlIdx]!;
            const spd = ECONOMY.levelSpeedMul[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: ${timberY} ${GOOD_ICONS.timber} ${s.goods.timber} / drzewo (×${spd.toFixed(1)}, zasięg ${fellR} m) · ${lblCost}: ${lblFree}`
              : `${lblProd}: ${timberY} ${GOOD_ICONS.timber} ${s.goods.timber} / tree (×${spd.toFixed(1)}, ${fellR} m reach) · ${lblCost}: ${lblFree}`;
            break;
          }
          case 'forester': {
            const fRad = ECONOMY.foresterRadiusByLevel[lvlIdx]!;
            const fMul = ECONOMY.foresterRegrowMulByLevel[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: odnawia las ×${fMul.toFixed(1)} w promieniu ${fRad} m · ${lblCost}: ${lblFree}`
              : `${lblProd}: regrows forest ×${fMul.toFixed(1)} within ${fRad} m · ${lblCost}: ${lblFree}`;
            break;
          }
          case 'farm': {
            const gr = ECONOMY.farmGrainByLevel[lvlIdx]!;
            const growMul = ECONOMY.cropGrowSpeedByLevel[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: ${gr} ${GOOD_ICONS.grain} ${s.goods.grain} / pas (${b.strips.length}/12 · wzrost ×${growMul.toFixed(2)}) · ${lblCost}: ${lblFree}`
              : `${lblProd}: ${gr} ${GOOD_ICONS.grain} ${s.goods.grain} / strip (${b.strips.length}/12 · growth ×${growMul.toFixed(2)}) · ${lblCost}: ${lblFree}`;
            break;
          }
          case 'vineyard': {
            const gp = ECONOMY.vineyardGrapesByLevel[lvlIdx]!;
            const growMul = ECONOMY.cropGrowSpeedByLevel[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: ${gp} ${GOOD_ICONS.grapes} ${s.goods.grapes} / pas (${b.strips.length}/12 · wzrost ×${growMul.toFixed(2)}) · ${lblCost}: ${lblFree}`
              : `${lblProd}: ${gp} ${GOOD_ICONS.grapes} ${s.goods.grapes} / strip (${b.strips.length}/12 · growth ×${growMul.toFixed(2)}) · ${lblCost}: ${lblFree}`;
            break;
          }
          case 'fisher': {
            const fy = ECONOMY.fisherFishByLevel[lvlIdx]!;
            const spd = ECONOMY.levelSpeedMul[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: ${fy} ${GOOD_ICONS.fish} ${s.goods.fish} / połów (×${spd.toFixed(1)}) · ${lblCost}: ${lblFree}`
              : `${lblProd}: ${fy} ${GOOD_ICONS.fish} ${s.goods.fish} / catch (×${spd.toFixed(1)}) · ${lblCost}: ${lblFree}`;
            break;
          }
          case 'house': {
            const cap = ECONOMY.houseCapacityByLevel[lvlIdx]!;
            const taxPct = Math.round((ECONOMY.houseTaxMulByLevel[lvlIdx]! - 1) * 100);
            const taxNote = taxPct > 0 ? (isPl ? `, +${taxPct}% podatku` : `, +${taxPct}% tax`) : '';
            prodInfoText = isPl
              ? `${lblProd}: +${cap} osadników${taxNote} · ${lblCost}: żywność (${GOOD_ICONS.wine} Wino: ×1,8 podatku)`
              : `${lblProd}: +${cap} residents${taxNote} · ${lblCost}: food (${GOOD_ICONS.wine} Wine: ×1.8 tax)`;
            break;
          }
          case 'keep': {
            const kl = ECONOMY.keepLevels[lvlIdx]!;
            const kTax = ECONOMY.keepTaxPerMinByLevel[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: +${kTax} zł/min, zasięg ${kl.reachM} m, strzały ${kl.arrowDamage} obr./${kl.arrowIntervalS}s (${kl.arrowRangeM} m)`
              : `${lblProd}: +${kTax} g/min, ${kl.reachM} m reach, arrows ${kl.arrowDamage} dmg/${kl.arrowIntervalS}s (${kl.arrowRangeM} m)`;
            break;
          }
          case 'storehouse': {
            const capB = ECONOMY.storehouseCarrierBonusByLevel[lvlIdx]!;
            const spdPct = Math.round((ECONOMY.storehouseSpeedMulByLevel[lvlIdx]! - 1) * 100);
            prodInfoText = isPl
              ? `${lblProd}: magazyn osady · tragarze +${capB} ładunku, +${spdPct}% tempa logistyki`
              : `${lblProd}: town depot · carriers +${capB} cargo, +${spdPct}% logistics speed`;
            break;
          }
          case 'market': {
            const sellPct = Math.round(ECONOMY.marketSellMulByLevel[lvlIdx]! * 100);
            const buyPct = Math.round(ECONOMY.marketBuyMulByLevel[lvlIdx]! * 100);
            const toll = ECONOMY.marketTollPerMinByLevel[lvlIdx]!;
            const tollNote = toll > 0 ? (isPl ? ` · cło +${toll} zł/min` : ` · tolls +${toll} g/min`) : '';
            prodInfoText = isPl
              ? `${lblProd}: handel po 10 szt. (sprzedaż ${sellPct}% / kupno ${buyPct}%${tollNote})`
              : `${lblProd}: 10-unit trades (sell ${sellPct}% / buy ${buyPct}%${tollNote})`;
            if (b.side === 0) prodInfoText += `<br>🐴 ${this.caravanLine(state, b)}`;
            break;
          }
          case 'chapel': {
            const mor = ECONOMY.chapelMoraleByLevel[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: +${mor} morale dla całej armii · ${lblCost}: ${lblFree}`
              : `${lblProd}: +${mor} morale for all armies · ${lblCost}: ${lblFree}`;
            prodInfoText += `<br>✚ ${s.woundedLine(infirmaryOf(state, 0)?.id === b.id ? (state.sides[0].wounded?.length ?? 0) : 0, woundedBeds(b))}`;
            break;
          }
          case 'well': {
            const wr = ECONOMY.wellRadiusByLevel[lvlIdx]!;
            const speedGainPct = Math.round((1 / ECONOMY.wellGrowthMulByLevel[lvlIdx]! - 1) * 100);
            prodInfoText = isPl
              ? `${lblProd}: +${speedGainPct}% szybszy przyrost domów w promieniu ${wr} m · ${lblCost}: ${lblFree}`
              : `${lblProd}: +${speedGainPct}% faster house growth within ${wr} m · ${lblCost}: ${lblFree}`;
            break;
          }
          case 'cathedral':
            prodInfoText = isPl
              ? `${lblProd}: Wielka Budowla (+8 morale armii, +15% wzrostu osady) · ${lblCost}: ${lblFree}`
              : `${lblProd}: Great Building (+8 army morale, +15% town growth) · ${lblCost}: ${lblFree}`;
            break;
          case 'townHall':
            prodInfoText = isPl
              ? `${lblProd}: Wielka Budowla (+25% podatków w ${GOOD_ICONS.gold} złocie) · ${lblCost}: ${lblFree}`
              : `${lblProd}: Great Building (+25% ${GOOD_ICONS.gold} gold taxes) · ${lblCost}: ${lblFree}`;
            break;
          case 'manufactory':
            prodInfoText = isPl
              ? `${lblProd}: Wielka Budowla (+20% tempa produkcji wszystkich warsztatów) · ${lblCost}: ${lblFree}`
              : `${lblProd}: Great Building (+20% production speed for all workshops) · ${lblCost}: ${lblFree}`;
            break;
          case 'barracks': {
            const rSpd = ECONOMY.recruitSpeedByLevel[lvlIdx]!;
            const qMax = COMBAT.barracksQueueMax + Math.max(0, b.level - 1);
            prodInfoText = isPl
              ? `${lblProd}: szkoli do Poz.${b.level} (tempo ×${rSpd.toFixed(2)}, kolejka ${qMax}) · ${lblCost}: ${GOOD_ICONS.gold} złoto + uzbrojenie`
              : `${lblProd}: trains up to L${b.level} (×${rSpd.toFixed(2)} speed, queue ${qMax}) · ${lblCost}: ${GOOD_ICONS.gold} gold + gear`;
            break;
          }
          case 'gunFoundry': {
            const rSpd = ECONOMY.recruitSpeedByLevel[lvlIdx]!;
            const qMax = COMBAT.barracksQueueMax + Math.max(0, b.level - 1);
            const gunsUnlocked =
              b.level >= 5
                ? isPl ? 'Armaty, Moździerze, Falkonety, Kolubryny, Konne i Polowe' : 'Cannons, Mortars, Falconets, Culverins, Horse & Field Guns'
                : b.level >= 4
                  ? isPl ? 'Armaty, Moździerze, Falkonety, Kolubryny' : 'Cannons, Mortars, Falconets, Culverins'
                  : b.level >= 2
                    ? isPl ? 'Armaty, Moździerze' : 'Cannons, Mortars'
                    : isPl ? 'Armaty' : 'Cannons';
            prodInfoText = isPl
              ? `${lblProd}: ${gunsUnlocked} (tempo ×${rSpd.toFixed(2)}, kolejka ${qMax})`
              : `${lblProd}: ${gunsUnlocked} (×${rSpd.toFixed(2)} speed, queue ${qMax})`;
            break;
          }
          case 'watchtower': {
            const wRange = ECONOMY.watchtowerRangeBonusByLevel[lvlIdx]!;
            const wRate = ECONOMY.watchtowerFireRateByLevel[lvlIdx]!;
            prodInfoText = isPl
              ? `${lblProd}: obrona (+${wRange} m zasięgu, ×${wRate.toFixed(2)} szybkostrzelności, ${watchCap} miejsc dla strzelców)`
              : `${lblProd}: defence (+${wRange} m range, ×${wRate.toFixed(2)} fire rate, ${watchCap} ranged slots)`;
            break;
          }
          case 'gate':
            prodInfoText = isPl
              ? `${lblProd}: brama w murze (przepuszcza swoich, blokuje wroga) · ${lblCost}: ${lblFree}`
              : `${lblProd}: fortified gate (opens for allies, blocks enemies) · ${lblCost}: ${lblFree}`;
            break;
          case 'ruin':
            prodInfoText = isPl
              ? `${lblProd}: ruina — po odbudowie działa jak Dom (+8 osadników) · ${lblCost} odbudowy: 20 ${GOOD_ICONS.gold}, 5 ${GOOD_ICONS.timber}`
              : `${lblProd}: ruin — rebuilds into a House (+8 residents) · Rebuild ${lblCost}: 20 ${GOOD_ICONS.gold}, 5 ${GOOD_ICONS.timber}`;
            break;
          default:
            prodInfoText = isPl
              ? `${lblProd}: obiekt polowy (nie produkuje towarów) · ${lblCost}: brak`
              : `${lblProd}: field structure (no goods produced) · ${lblCost}: none`;
            break;
        }
      }

      const describeNextUpgrade = (tLvl: number): string => {
        const ti = Math.max(0, Math.min(4, tLvl - 1));
        if (def.recipe) {
          const sp = ECONOMY.levelSpeedMul[ti]!;
          const bp = Math.round((ECONOMY.levelOutputBonus[ti] ?? 0) * 100);
          return isPl
            ? `tempo ×${sp.toFixed(1)}, +${bp}% premii plonu, większy skład i PŻ`
            : `×${sp.toFixed(1)} speed, +${bp}% bonus yield, larger buffer & HP`;
        }
        switch (b.type) {
          case 'market': {
            const sp = Math.round(ECONOMY.marketSellMulByLevel[ti]! * 100);
            const bp = Math.round(ECONOMY.marketBuyMulByLevel[ti]! * 100);
            const tl = ECONOMY.marketTollPerMinByLevel[ti]!;
            return isPl
              ? `sprzedaż ${sp}% / kupno ${bp}%, cło +${tl} zł/min`
              : `sell ${sp}% / buy ${bp}%, tolls +${tl} g/min`;
          }
          case 'house': {
            const cap = ECONOMY.houseCapacityByLevel[ti]!;
            const tp = Math.round((ECONOMY.houseTaxMulByLevel[ti]! - 1) * 100);
            return isPl ? `${cap} osadników, +${tp}% podatku` : `${cap} residents, +${tp}% tax`;
          }
          case 'keep': {
            const kl = ECONOMY.keepLevels[ti]!;
            const kt = ECONOMY.keepTaxPerMinByLevel[ti]!;
            return isPl
              ? `+${kt} zł/min, zasięg ${kl.reachM} m, strzały ${kl.arrowDamage} obr./${kl.arrowIntervalS}s`
              : `+${kt} g/min, ${kl.reachM} m reach, arrows ${kl.arrowDamage} dmg/${kl.arrowIntervalS}s`;
          }
          case 'storehouse': {
            const cb = ECONOMY.storehouseCarrierBonusByLevel[ti]!;
            const sp = Math.round((ECONOMY.storehouseSpeedMulByLevel[ti]! - 1) * 100);
            return isPl ? `tragarze +${cb} ładunku, +${sp}% tempa logistyki` : `carriers +${cb} cargo, +${sp}% logistics speed`;
          }
          case 'chapel':
            return isPl
              ? `+${ECONOMY.chapelMoraleByLevel[ti]} morale armii`
              : `+${ECONOMY.chapelMoraleByLevel[ti]} army morale`;
          case 'well': {
            const wr = ECONOMY.wellRadiusByLevel[ti]!;
            const sg = Math.round((1 / ECONOMY.wellGrowthMulByLevel[ti]! - 1) * 100);
            return isPl ? `zasięg ${wr} m, +${sg}% przyrostu domów` : `${wr} m radius, +${sg}% house growth`;
          }
          case 'forester':
            return isPl
              ? `odnawianie lasu ×${ECONOMY.foresterRegrowMulByLevel[ti]!.toFixed(1)}, zasięg ${ECONOMY.foresterRadiusByLevel[ti]} m`
              : `forest regrowth ×${ECONOMY.foresterRegrowMulByLevel[ti]!.toFixed(1)}, ${ECONOMY.foresterRadiusByLevel[ti]} m radius`;
          case 'woodcutter':
            return isPl
              ? `${ECONOMY.woodcutterTimberByLevel[ti]} drewna/drzewo, tempo ×${ECONOMY.levelSpeedMul[ti]!.toFixed(1)}, zasięg ${ECONOMY.woodcutterFellRadiusByLevel[ti]} m`
              : `${ECONOMY.woodcutterTimberByLevel[ti]} timber/tree, ×${ECONOMY.levelSpeedMul[ti]!.toFixed(1)} speed, ${ECONOMY.woodcutterFellRadiusByLevel[ti]} m reach`;
          case 'fisher':
            return isPl
              ? `${ECONOMY.fisherFishByLevel[ti]} ryb/połów, tempo ×${ECONOMY.levelSpeedMul[ti]!.toFixed(1)}`
              : `${ECONOMY.fisherFishByLevel[ti]} fish/catch, ×${ECONOMY.levelSpeedMul[ti]!.toFixed(1)} speed`;
          case 'farm':
            return isPl
              ? `${ECONOMY.farmStripsByLevel[ti]} pól, ${ECONOMY.farmGrainByLevel[ti]} zboża/pas, wzrost ×${ECONOMY.cropGrowSpeedByLevel[ti]!.toFixed(2)}`
              : `${ECONOMY.farmStripsByLevel[ti]} strips, ${ECONOMY.farmGrainByLevel[ti]} grain/strip, growth ×${ECONOMY.cropGrowSpeedByLevel[ti]!.toFixed(2)}`;
          case 'vineyard':
            return isPl
              ? `${ECONOMY.farmStripsByLevel[ti]} pól, ${ECONOMY.vineyardGrapesByLevel[ti]} winogron/pas, wzrost ×${ECONOMY.cropGrowSpeedByLevel[ti]!.toFixed(2)}`
              : `${ECONOMY.farmStripsByLevel[ti]} strips, ${ECONOMY.vineyardGrapesByLevel[ti]} grapes/strip, growth ×${ECONOMY.cropGrowSpeedByLevel[ti]!.toFixed(2)}`;
          case 'barracks':
          case 'gunFoundry':
            return isPl
              ? `nowe oddziały Poz.${tLvl}, szkolenie ×${ECONOMY.recruitSpeedByLevel[ti]!.toFixed(2)}, kolejka ${COMBAT.barracksQueueMax + tLvl - 1}`
              : `L${tLvl} units, ×${ECONOMY.recruitSpeedByLevel[ti]!.toFixed(2)} training, queue ${COMBAT.barracksQueueMax + tLvl - 1}`;
          case 'watchtower':
            return isPl
              ? `${ECONOMY.watchtowerGarrisonByLevel[ti]} strzelców, +${ECONOMY.watchtowerRangeBonusByLevel[ti]} m zasięgu, ×${ECONOMY.watchtowerFireRateByLevel[ti]!.toFixed(2)} ognia`
              : `${ECONOMY.watchtowerGarrisonByLevel[ti]} slots, +${ECONOMY.watchtowerRangeBonusByLevel[ti]} m range, ×${ECONOMY.watchtowerFireRateByLevel[ti]!.toFixed(2)} fire rate`;
          default:
            return isPl ? `więcej PŻ` : `higher HP`;
        }
      };

      let upgradeNoteText = '';
      let upgradeNoteWarn = false;
      const nextBonusSummary = uCheck.targetLevel !== null ? describeNextUpgrade(uCheck.targetLevel) : '';
      if (b.side === 0 && b.type !== 'ruin' && def.maxLevel > 1) {
        if (uCheck.reason === 'maxLevel') {
          upgradeNoteText = `✓ ${s.upgradeMaxLevel(b.level)}`;
        } else if (uCheck.reason === 'alreadyUpgrading' && b.upgradingToLevel !== null) {
          const targetDur =
            b.type === 'keep'
              ? ECONOMY.keepLevels[b.upgradingToLevel - 1]!.upgradeS
              : ECONOMY.upgradeBuilderS;
          const pct = Math.min(99, Math.round((b.upgradeTimerS / Math.max(1, targetDur)) * 100));
          upgradeNoteText = `⏳ ${s.upgradeInProgress(b.upgradingToLevel, pct)}${matProgressStr()}`;
        } else if (!uCheck.canUpgrade && uCheck.targetLevel !== null) {
          upgradeNoteWarn = true;
          if (uCheck.reason === 'constructing') {
            upgradeNoteText = `⚠ ${s.upgradeWaitBuild(Math.round(b.buildProgress * 100))}`;
          } else if (uCheck.reason === 'needsKeepUpgrade') {
            upgradeNoteText = `⚠ ${s.upgradeNeedsKeep(uCheck.requiredKeepLevel ?? uCheck.targetLevel)}`;
          } else if (uCheck.reason === 'insufficientResources') {
            upgradeNoteText = `⚠ ${s.upgradeMissing(formatGoodList(uCheck.missing, true))} · ↑ ${s.levelLabel}${uCheck.targetLevel}: ${nextBonusSummary}`;
          }
        } else if (uCheck.targetLevel !== null && nextBonusSummary) {
          upgradeNoteText = `↑ ${s.levelLabel}${uCheck.targetLevel}: ${nextBonusSummary}`;
        }
      }

      const missingSig = Object.keys(uCheck.missing)
        .map((g) => `${g}:${uCheck.missing[g as GoodId]}`)
        .join(',');
      const allOrderGoodsSig: readonly GoodId[] = [...EQUIPMENT_GOODS, 'muskets', 'powder'];
      const equipSig =
        b.type === 'barracks'
          ? allOrderGoodsSig.map((g) => {
              const wt = GOOD_TO_WORKSHOP[g];
              const sh = wt
                ? state.buildings
                    .filter((x) => x.side === 0 && x.hp > 0 && x.type === wt)
                    .reduce((sum, x) => sum + (x.pendingOrders ?? 0), 0)
                : 0;
              return `${g}:${sh + (state.sides[0].equipmentOrders?.[g] ?? 0)}`;
            }).join(',')
          : b.type === 'keep'
            ? `t:${state.sides[0].transportLevel ?? 1}:${state.sides[0].upgradingTransportTo ?? 0}:${Math.floor(state.sides[0].transportUpgradeTimerS ?? 0)}:${tCheck?.canUpgrade}:${tCheck?.reason}`
            : b.type === 'watchtower'
              ? `g:${b.garrisonCount}:${b.garrisonType ?? ''}:${b.garrisonRegimentIds.join(',')}`
              : b.type === 'market'
                ? `mk:${marketRates.level}:${b.noCaravans === true}`
                : String(b.pendingOrders ?? 0);
      const rallyKey = b.rallyPoint ? `${Math.round(b.rallyPoint.x)},${Math.round(b.rallyPoint.z)}` : '';
      const isRallyTool = this.activeTool?.kind === 'rallyPoint' && this.activeTool.buildingId === b.id;
      const damagedBlds = b.type === 'keep' ? state.buildings.filter((x) => x.side === 0 && canRepair(x)) : [];
      const damagedCount = b.type === 'keep' ? damagedBlds.length + damagedWalls(state, 0).length : 0;
      const allRepairing = damagedCount > 0 && damagedBlds.every((x) => x.repairing) && (state.sides[0].repairWalls === true || damagedWalls(state, 0).length === 0);
      const repairSig = `${canRepair(b)}:${b.repairing ?? false}:${damagedCount}:${allRepairing}:${canRepair(b) ? Math.ceil((b.hp / b.maxHp) * 12) : 0}`;
      const bldSig = `b:${b.id}:${repairSig}:${b.type}:${b.level}:${b.upgradingToLevel}:${b.paused}:${b.buildProgress < 1}:${uCheck.canUpgrade}:${uCheck.reason}:${missingSig}:${equipSig}:${rallyKey}:${isRallyTool}:${this.lang}`;

      if (!force && bldSig === this.lastInspectorSig) {
        const existingHead = this.inspectorEl.querySelector('.insp-head');
        if (existingHead) existingHead.innerHTML = headHtml;
        const existingProd = this.inspectorEl.querySelector('.insp-prod-info');
        if (existingProd) existingProd.innerHTML = prodInfoText;
        const existingNote = this.inspectorEl.querySelector('.insp-upgrade-note');
        if (existingNote && upgradeNoteText) {
          existingNote.textContent = upgradeNoteText;
          existingNote.className = `insp-upgrade-note ${upgradeNoteWarn ? 'warn' : ''}`;
        }
        return;
      }
      this.lastInspectorSig = bldSig;
      this.inspectorEl.innerHTML = '';

      const head = document.createElement('div');
      head.className = 'insp-head';
      head.innerHTML = headHtml;
      this.inspectorEl.appendChild(head);

      const prodInfo = document.createElement('div');
      prodInfo.className = 'insp-prod-info';
      prodInfo.innerHTML = prodInfoText;
      this.inspectorEl.appendChild(prodInfo);

      if (b.side === 0) {
        const actRow = document.createElement('div');
        actRow.className = 'insp-actions';

        if (b.type === 'ruin') {
          const base = BUILDING_DEFS.house.cost;
          const rCost: ResourceMap = {};
          const rMissing: ResourceMap = {};
          const stock = state.sides[0].stock;
          for (const g of Object.keys(base) as GoodId[]) {
            const req = Math.ceil((base[g] ?? 0) * 0.5);
            if (req > 0) {
              rCost[g] = req;
              const have = Math.floor(stock[g] ?? 0);
              if (req > have) rMissing[g] = req - have;
            }
          }
          const canRebuild = Object.keys(rMissing).length === 0;
          const rb = document.createElement('button');
          rb.className = `insp-btn ${canRebuild ? 'btn-primary' : 'disabled'}`;
          rb.disabled = !canRebuild;
          rb.textContent = `${s.rebuildRuinBtn} · ${formatGoodList(rCost)}`;
          rb.addEventListener('click', () => this.cb.onExecute({ type: 'rebuildRuin', side: 0, buildingId: b.id }));
          actRow.appendChild(rb);
          if (!canRebuild) {
            upgradeNoteText = `⚠ ${s.upgradeMissing(formatGoodList(rMissing))}`;
            upgradeNoteWarn = true;
          }
        } else {
          // Mending what was damaged: this building, or from the Keep everything with the walls
          if (canRepair(b) || b.repairing) {
            const rb = document.createElement('button');
            rb.className = `insp-btn ${b.repairing ? 'active' : 'btn-primary'}`;
            rb.textContent = b.repairing ? `🔨 ${s.repairStopBtn}` : `🔨 ${s.repairBtn} (${formatGoodList(repairCost(b))})`;
            rb.title = s.repairHint;
            rb.addEventListener('click', () => {
              this.cb.onExecute({ type: 'repair', side: 0, buildingId: b.id, on: !b.repairing });
              this.refreshInspector(true);
            });
            actRow.appendChild(rb);
          }
          if (b.type === 'keep' && damagedCount > 0) {
            const ab = document.createElement('button');
            ab.className = `insp-btn ${allRepairing ? 'active' : 'btn-primary'}`;
            ab.textContent = `🔨 ${allRepairing ? s.repairStopBtn : s.repairAllBtn} (${damagedCount})`;
            ab.title = s.repairHint;
            ab.addEventListener('click', () => {
              this.cb.onExecute({ type: 'repair', side: 0, buildingId: null, on: !allRepairing });
              this.refreshInspector(true);
            });
            actRow.appendChild(ab);
          }

          if (def.maxLevel > 1 && uCheck.targetLevel !== null && uCheck.reason !== 'alreadyUpgrading') {
            const costStr = formatGoodList(uCheck.cost);
            const up = document.createElement('button');
            up.className = `insp-btn ${uCheck.canUpgrade ? 'btn-primary' : 'disabled'}`;
            up.disabled = !uCheck.canUpgrade;
            up.textContent = `${s.upgradeBtn} → ${s.levelLabel}${uCheck.targetLevel} (${costStr})`;
            if (nextBonusSummary) up.title = `${s.levelLabel}${uCheck.targetLevel}: ${nextBonusSummary}`;
            up.addEventListener('click', () => {
              this.cb.onExecute({ type: 'upgradeBuilding', side: 0, buildingId: b.id });
              this.refreshInspector(true);
            });
            actRow.appendChild(up);
          }

          if (
            b.buildProgress >= 1 &&
            (b.type === 'barracks' || b.type === 'gunFoundry' || b.type === 'keep' || b.type === 'stable')
          ) {
            const rpBtn = document.createElement('button');
            rpBtn.className = `insp-btn ${isRallyTool ? 'active' : ''}`;
            rpBtn.setAttribute('data-rally-point', String(b.id));
            rpBtn.title = s.rallyPointHint;
            rpBtn.textContent = `⚑ ${s.rallyPointBtn}${b.rallyPoint ? ' ✓' : ''}`;
            rpBtn.addEventListener('click', () => {
              this.cb.onSelectTool(isRallyTool ? null : { kind: 'rallyPoint', buildingId: b.id });
              this.refreshInspector(true);
            });
            actRow.appendChild(rpBtn);

            if (b.rallyPoint) {
              const clrRpBtn = document.createElement('button');
              clrRpBtn.className = 'insp-btn';
              clrRpBtn.textContent = `✕ ${s.rallyPointClearBtn}`;
              clrRpBtn.addEventListener('click', () => {
                this.cb.onExecute({ type: 'clearRallyPoint', side: 0, buildingId: b.id });
                this.refreshInspector(true);
              });
              actRow.appendChild(clrRpBtn);
            }
          }

          if (b.type === 'watchtower' && b.garrisonCount > 0 && b.garrisonType !== null) {
            const unBtn = document.createElement('button');
            unBtn.className = 'insp-btn btn-primary';
            unBtn.setAttribute('data-ungarrison', String(b.id));
            unBtn.textContent = this.lang === 'pl' ? '⬇ Wyjdź z baszty' : '⬇ Ungarrison';
            unBtn.addEventListener('click', () => {
              this.cb.onExecute({
                type: 'ungarrisonWatchtower',
                side: 0,
                buildingId: b.id,
              });
              this.refreshInspector(true);
            });
            actRow.appendChild(unBtn);
          }

          if (b.type === 'keep' && tCheck && tCheck.reason !== 'maxLevel') {
            const tBtn = document.createElement('button');
            if (tCheck.reason === 'alreadyUpgrading' && tCheck.targetLevel !== null) {
              const tDef = TRANSPORT_LEVELS[tCheck.targetLevel - 1]!;
              const pct = Math.min(99, Math.round(((state.sides[0].transportUpgradeTimerS ?? 0) / Math.max(1, tDef.seconds)) * 100));
              tBtn.className = 'insp-btn disabled';
              tBtn.disabled = true;
              tBtn.textContent = `⏳ ${s.transportUpgrading(s.transportLevels[tCheck.targetLevel - 1]!, pct)}`;
            } else if (tCheck.targetLevel !== null) {
              const targetName = s.transportLevels[tCheck.targetLevel - 1]!;
              const tCostStr = formatGoodList(tCheck.cost);
              tBtn.className = `insp-btn ${tCheck.canUpgrade ? 'btn-primary' : 'disabled'}`;
              tBtn.disabled = !tCheck.canUpgrade;
              tBtn.setAttribute('data-upgrade-transport', String(tCheck.targetLevel));
              tBtn.textContent = `🛞 ${s.transportUpgradeBtn} → ${targetName} (${tCostStr})`;
              tBtn.addEventListener('click', () => {
                this.cb.onExecute({ type: 'upgradeTransport', side: 0 });
                this.refreshInspector(true);
              });
            }
            actRow.appendChild(tBtn);
          }

          if (b.buildProgress < 1 && b.type !== 'keep') {
            const rotB = document.createElement('button');
            rotB.className = 'insp-btn';
            rotB.textContent = '↻ R';
            rotB.addEventListener('click', () => {
              this.cb.onExecute({ type: 'rotateBuilding', side: 0, buildingId: b.id, yawRad: b.yawRad + Math.PI * 0.5 });
            });
            actRow.appendChild(rotB);
          }

          if (isEquipShop && b.buildProgress >= 1) {
            for (const delta of [12, 1, -12, 0] as const) {
              const oBtn = document.createElement('button');
              oBtn.className = 'insp-btn';
              oBtn.textContent =
                delta === 0
                  ? `${s.ordersLabel}: 0`
                  : delta > 0
                    ? `${s.ordersLabel} +${delta}`
                    : `${s.ordersLabel} ${delta}`;
              oBtn.addEventListener('click', () => {
                const nextOrders = delta === 0 ? 0 : Math.max(0, (b.pendingOrders ?? 0) + delta);
                this.cb.onExecute({ type: 'setBuildingOrder', side: 0, buildingId: b.id, orders: nextOrders });
                this.refreshInspector(true);
              });
              actRow.appendChild(oBtn);
            }
          }

          if (b.type !== 'keep' && b.buildProgress >= 1) {
            const ps = document.createElement('button');
            ps.className = 'insp-btn';
            ps.textContent = b.paused ? s.resumeShopBtn : s.pauseShopBtn;
            ps.addEventListener('click', () => {
              this.cb.onExecute({ type: 'togglePauseBuilding', side: 0, buildingId: b.id });
              this.refreshInspector(true);
            });
            actRow.appendChild(ps);
          }
          if (b.type !== 'keep') {
            const dm = document.createElement('button');
            dm.className = 'insp-btn danger';
            dm.textContent = s.demolishBtn;
            dm.addEventListener('click', () => {
              this.cb.onExecute({ type: 'demolishBuilding', side: 0, buildingId: b.id });
              this.refreshInspector(true);
            });
            actRow.appendChild(dm);
          }
        }
        this.inspectorEl.appendChild(actRow);

        if (upgradeNoteText) {
          const note = document.createElement('div');
          note.className = `insp-upgrade-note ${upgradeNoteWarn ? 'warn' : ''}`;
          note.textContent = upgradeNoteText;
          this.inspectorEl.appendChild(note);
        }

        // Barracks (`Koszary`): equipment ordering panel with clickable unit icons!
        if (b.type === 'barracks' && b.buildProgress >= 1) {
          this.inspectorEl.appendChild(this.buildBarracksEquipPanel(state));
        }

        // Market (`Targ`): full 20-good trade grid (from raw materials to weapons & armour) with level-scaled spread!
        if (b.type === 'market' && b.buildProgress >= 1) {
          const cBtn = document.createElement('button');
          cBtn.className = `insp-btn ${b.noCaravans ? '' : 'active'}`;
          cBtn.textContent = `🐴 ${s.caravansLabel}: ${b.noCaravans ? s.off : s.on}`;
          cBtn.title = s.caravansHint;
          cBtn.addEventListener('click', () => this.cb.onExecute({ type: 'setCaravans', side: 0, buildingId: b.id, on: b.noCaravans === true }));
          this.inspectorEl.appendChild(cBtn);
          const mRow = document.createElement('div');
          mRow.className = 'insp-market-grid';
          for (const g of MARKET_GOODS) {
            const sellP = Math.round(ECONOMY.marketLotSize * GOOD_VALUE_GOLD[g] * marketRates.sellMul);
            const buyP = Math.round(ECONOMY.marketLotSize * GOOD_VALUE_GOLD[g] * marketRates.buyMul);
            const cell = document.createElement('div');
            cell.className = 'insp-market-cell';
            const lbl = document.createElement('span');
            lbl.className = 'mk-good';
            lbl.title = `${s.goods[g]} (${Math.floor(state.sides[0].stock[g] ?? 0)})`;
            lbl.innerHTML = `${GOOD_ICONS[g]} ${s.goods[g]}`;
            const bBtn = document.createElement('button');
            bBtn.className = 'insp-btn mk-btn';
            bBtn.setAttribute('data-market-buy', g);
            bBtn.title = `${s.marketBuy} ${s.goods[g]} (-${buyP}g)`;
            bBtn.textContent = `+10 (-${buyP}g)`;
            bBtn.addEventListener('click', () =>
              this.cb.onExecute({ type: 'marketTrade', side: 0, action: 'buy', good: g }),
            );
            const sBtn = document.createElement('button');
            sBtn.className = 'insp-btn mk-btn';
            sBtn.setAttribute('data-market-sell', g);
            sBtn.title = `${s.marketSell} ${s.goods[g]} (+${sellP}g)`;
            sBtn.textContent = `-10 (+${sellP}g)`;
            sBtn.addEventListener('click', () =>
              this.cb.onExecute({ type: 'marketTrade', side: 0, action: 'sell', good: g }),
            );
            cell.append(lbl, bBtn, sBtn);
            mRow.appendChild(cell);
          }
          this.inspectorEl.appendChild(mRow);
        }
      }
      return;
    }

    this.setInspectorOpen(false);
    this.lastInspectorSig = '';
  }

  private showEndScreen(state: SimWorldState): void {
    const s = this.str;
    const sc = state.scenario;
    const isWin = sc.outcome === 'victory';
    this.endModalEl.innerHTML = '';
    const panel = document.createElement('div');
    panel.className = 'panel panel-wide';

    const starsStr = isWin ? '★'.repeat(sc.starsEarned || 1) + '☆'.repeat(3 - (sc.starsEarned || 1)) : '';
    panel.innerHTML =
      `<h1>${isWin ? s.victoryTitle : s.defeatTitle} ${starsStr}</h1>` +
      (s.outcomeReasons[state.scenario.outcomeReason] ? `<p>${s.outcomeReasons[state.scenario.outcomeReason]}</p>` : '') +
      `<p class="subtitle">${s.timeLabel}: ${s.tributeCountdown(state.timeS)} · ${s.killsLabel}: ${state.sides[0].totalKills} · ${s.lossesLabel}: ${state.sides[0].totalLosses}</p>`;

    // Timeline Chart Canvas (Population, Army & Gold over match time!)
    const chart = document.createElement('canvas');
    chart.width = 620;
    chart.height = 170;
    chart.className = 'end-chart';
    const ctx = chart.getContext('2d')!;
    ctx.fillStyle = '#191511';
    ctx.fillRect(0, 0, chart.width, chart.height);

    const tl = state.timeline;
    if (tl.length >= 2) {
      const drawSeries = (vals: number[], color: string, maxVal: number): void => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < vals.length; i++) {
          const x = 18 + (i / (vals.length - 1)) * (chart.width - 36);
          const y = chart.height - 20 - (vals[i]! / Math.max(1, maxVal)) * (chart.height - 38);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      };
      const hasP2 = tl.some((p) => p.p2Army !== undefined);
      const maxArmy = Math.max(20, ...tl.map((p) => Math.max(p.p0Army, p.p1Army, p.p2Army ?? 0)));
      const maxPop = Math.max(20, ...tl.map((p) => Math.max(p.p0Pop, p.p1Pop, p.p2Pop ?? 0)));
      drawSeries(tl.map((p) => p.p0Pop), '#69a2ff', maxPop);
      drawSeries(tl.map((p) => p.p0Army), '#52d97b', maxArmy);
      drawSeries(tl.map((p) => p.p1Army), '#e05858', maxArmy);
      if (hasP2) {
        drawSeries(tl.map((p) => p.p2Army ?? 0), '#e6b23a', maxArmy);
      }
      ctx.fillStyle = '#d8ccb2';
      ctx.font = '11px system-ui';
      ctx.fillText(
        hasP2
          ? 'Blue: Pop  ·  Green: Own Army  ·  Red: Crimson AI  ·  Ochre: Gold AI'
          : 'Blue: Pop  ·  Green: Own Army  ·  Red: Enemy Army',
        18,
        14,
      );
    }
    panel.appendChild(chart);

    const row = document.createElement('div');
    row.className = 'btn-row';
    if (isWin && sc.mode === 'campaign' && sc.missionId !== null && sc.missionId < 7) {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'btn btn-primary';
      nextBtn.textContent = s.nextMissionBtn;
      nextBtn.addEventListener('click', () => {
        this.endModalEl.classList.add('hidden');
        this.cb.onNextMission();
      });
      row.appendChild(nextBtn);
    }
    const restartBtn = document.createElement('button');
    restartBtn.className = 'btn';
    restartBtn.textContent = s.restart;
    restartBtn.addEventListener('click', () => {
      this.endModalEl.classList.add('hidden');
      this.cb.onRestart();
    });
    const menuBtn = document.createElement('button');
    menuBtn.className = 'btn';
    menuBtn.textContent = s.returnMenuBtn;
    menuBtn.addEventListener('click', () => {
      this.endModalEl.classList.add('hidden');
      this.showStartMenu();
    });
    row.append(restartBtn, menuBtn);
    panel.appendChild(row);
    this.endModalEl.appendChild(panel);
    this.endModalEl.classList.remove('hidden');
  }

  /** Ultra is offered where there is a mouse: a phone or a tablet would only choke on it. */
  private makeQualityPicker(): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'btn-row';
    row.style.gap = '6px';
    row.style.flexWrap = 'wrap';
    const pc = this.quality === 'ultra' || onPc();
    for (const preset of ['veryLow', 'minimal', 'low', 'high', ...(pc ? (['ultra'] as const) : [])] as const) {
      const b = document.createElement('button');
      b.className = `btn ${this.quality === preset ? 'btn-primary' : ''}`;
      b.style.flex = '1 1 44%';
      b.textContent = qualityLabel(this.str, preset);
      if (preset === 'ultra') b.title = this.str.qualityUltraHint;
      b.addEventListener('click', () => {
        if (this.quality !== preset) this.cb.onChangeQuality(preset);
      });
      row.appendChild(b);
    }
    return row;
  }

  /** The program for Windows (desktop/) is full screen and has no cross to close it with. */
  private makeQuitButton(): HTMLButtonElement[] {
    if (window.location.protocol !== 'app:') return [];
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.textContent = `✕ ${this.str.quitGameBtn}`;
    btn.title = this.str.quitGameHint;
    btn.addEventListener('click', () => window.close());
    return [btn];
  }

  private makeOfflineButton(): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.style.display = 'none';
    btn.addEventListener('click', () => {
      const st = offlineManager.getStatus();
      if (st.state === 'downloading') return;
      void offlineManager.startDownload(this.quality);
    });
    this.offlineBtns.push(btn);
    return btn;
  }

  private syncOfflineButtons(status: OfflineStatus): void {
    const s = this.str;
    const totalMb = Math.max(1, Math.round(status.totalBytes / (1024 * 1024)));
    const doneMb = Math.round(status.cachedBytes / (1024 * 1024));
    const pct = status.totalBytes > 0 ? Math.min(100, Math.round((status.cachedBytes / status.totalBytes) * 100)) : 0;

    for (const btn of this.offlineBtns) {
      if (status.state === 'unsupported' || status.state === 'checking') {
        btn.style.display = 'none';
        continue;
      }
      btn.style.display = '';
      btn.disabled = status.state === 'downloading';
      btn.style.borderColor = '';
      btn.style.color = '';
      if (status.state === 'ready') {
        btn.textContent = `✓ ${s.offlineReady(totalMb)}`;
        btn.style.borderColor = 'rgba(72, 196, 114, 0.55)';
        btn.style.color = '#9be8b4';
      } else if (status.state === 'downloading') {
        btn.textContent = `📥 ${s.offlineProgress(pct, doneMb, totalMb)}`;
      } else if (status.state === 'quota') {
        btn.textContent = `⚠ ${s.offlineQuota(doneMb, totalMb)}`;
        btn.style.borderColor = 'rgba(232, 168, 72, 0.55)';
        btn.style.color = '#f0cc86';
      } else if (status.state === 'error') {
        btn.textContent = `↻ ${s.offlineRetry}`;
        btn.style.borderColor = 'rgba(232, 118, 108, 0.55)';
      } else {
        btn.textContent = `📥 ${s.offlineDownload(totalMb)}`;
      }
    }
  }

  private rebuildMenus(): void {
    const s = this.str;
    this.offlineBtns = [];

    // --- 1. Start Menu ---
    const prevCampaignScroll =
      (this.startMenuEl.querySelector('.campaign-list') as HTMLElement | null)?.scrollTop ?? 0;
    this.startMenuEl.innerHTML = '';
    const startPanel = document.createElement('div');
    startPanel.className = `panel ${this.menuView !== 'home' ? 'panel-wide' : ''}`;

    if (this.menuView === 'home') {
      startPanel.innerHTML = `<h1>${s.title}</h1><p class="subtitle">${s.subtitle}</p>`;

      const playQuick = document.createElement('button');
      playQuick.className = 'btn btn-primary';
      playQuick.textContent = `⚔ ${s.play} (${s.mapNames[this.mapId]})`;
      playQuick.addEventListener('click', () =>
        this.cb.onLaunchGame({ mode: 'skirmish', mapId: this.mapId, difficulty: 'normal', aiPersonality: 'raider', showcaseMode: true }),
      );

      const campBtn = document.createElement('button');
      campBtn.className = 'btn';
      campBtn.textContent = `🏰 ${s.startCampaignBtn}`;
      campBtn.addEventListener('click', () => {
        this.menuView = 'campaign';
        this.rebuildMenus();
      });

      const skirBtn = document.createElement('button');
      skirBtn.className = 'btn';
      skirBtn.textContent = `🛡 ${s.startSkirmishBtn} / ${s.startDefenceBtn}`;
      skirBtn.addEventListener('click', () => {
        this.menuView = 'skirmish';
        this.rebuildMenus();
      });

      const tutBtn = document.createElement('button');
      tutBtn.className = 'btn';
      tutBtn.textContent = `📜 ${s.startTutorialBtn}`;
      tutBtn.addEventListener('click', () =>
        this.cb.onLaunchGame({ mode: 'tutorial', mapId: 'openField', difficulty: 'easy', aiPersonality: 'builder', showcaseMode: false }),
      );

      const langBtn = document.createElement('button');
      langBtn.className = 'btn';
      langBtn.textContent = `${s.langLabel}: ${this.lang === 'pl' ? 'Polski' : 'English'}`;
      langBtn.addEventListener('click', () => this.cb.onChangeLang(this.lang === 'pl' ? 'en' : 'pl'));

      const qualHead = document.createElement('div');
      qualHead.className = 'rts-sec-title';
      qualHead.style.marginTop = '4px';
      qualHead.textContent = `${s.qualityLabel}:`;

      startPanel.append(
        playQuick,
        campBtn,
        skirBtn,
        tutBtn,
        langBtn,
        qualHead,
        this.makeQualityPicker(),
        this.makeOfflineButton(),
        ...this.makeQuitButton(),
      );
    } else if (this.menuView === 'campaign') {
      const prog = loadCampaignProgress();
      startPanel.innerHTML = `<h2>${s.startCampaignBtn}</h2>`;
      const mList = document.createElement('div');
      mList.className = 'campaign-list';
      for (const mId of [1, 2, 3, 4, 5, 6, 7] as CampaignMissionId[]) {
        const mt = s.missions[mId];
        const stars = prog.stars[mId] ?? 0;
        const card = document.createElement('button');
        card.className = `campaign-card ${this.selMission === mId ? 'active' : ''}`;
        card.innerHTML =
          `<div class="cc-top"><strong>${mt.title}</strong><span>${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}</span></div>` +
          `<div class="cc-obj">${mt.objective}</div>`;
        card.addEventListener('click', () => {
          this.selMission = mId;
          this.rebuildMenus();
        });
        mList.appendChild(card);
      }
      if (prevCampaignScroll > 0) {
        requestAnimationFrame(() => {
          mList.scrollTop = prevCampaignScroll;
        });
      }
      const missionMaps: Record<CampaignMissionId, MapLayoutId> = {
        1: 'crossing',
        2: 'forest',
        3: 'valley',
        4: 'valley',
        5: 'fortress',
        6: 'fortress',
        7: 'openField',
      };
      const briefRow = document.createElement('div');
      briefRow.className = 'campaign-brief-row';
      const brief = document.createElement('p');
      brief.className = 'campaign-brief';
      brief.textContent = s.missions[this.selMission].briefing;
      const campPreview = document.createElement('div');
      campPreview.className = 'map-preview-wrap';
      campPreview.innerHTML = renderMapPreviewSvg(missionMaps[this.selMission], this.lang);
      briefRow.append(brief, campPreview);

      const row = document.createElement('div');
      row.className = 'btn-row';
      const back = document.createElement('button');
      back.className = 'btn';
      back.textContent = s.backBtn;
      back.addEventListener('click', () => {
        this.menuView = 'home';
        this.rebuildMenus();
      });
      const campDiffBtn = document.createElement('button');
      campDiffBtn.className = 'btn';
      campDiffBtn.textContent = `${s.difficultyLabel}: ${s.difficultyNames[this.selDiff]}`;
      campDiffBtn.addEventListener('click', () => {
        const order: Difficulty[] = ['easy', 'normal', 'hard'];
        this.selDiff = order[(order.indexOf(this.selDiff) + 1) % order.length]!;
        this.rebuildMenus();
      });
      const go = document.createElement('button');
      go.className = 'btn btn-primary';
      go.textContent = s.launchMatchBtn;
      go.addEventListener('click', () =>
        this.cb.onLaunchGame({
          mode: 'campaign',
          mapId: missionMaps[this.selMission],
          difficulty: this.selDiff,
          aiPersonality: 'builder',
          missionId: this.selMission,
          showcaseMode: false,
        }),
      );
      row.append(back, campDiffBtn, go);
      startPanel.append(mList, briefRow, row);
    } else {
      startPanel.innerHTML = `<h2>${s.startSkirmishBtn} & ${s.startDefenceBtn}</h2>`;
      const previewWrap = document.createElement('div');
      previewWrap.className = 'map-preview-wrap';
      previewWrap.innerHTML = renderMapPreviewSvg(this.selMap, this.lang);

      const mapRow = document.createElement('div');
      mapRow.className = 'btn-row wrap';
      for (const m of ALL_MAP_IDS) {
        const b = document.createElement('button');
        b.className = `btn ${this.selMap === m ? 'btn-primary' : ''}`;
        b.textContent = s.mapNames[m];
        b.addEventListener('click', () => {
          this.selMap = m;
          this.rebuildMenus();
        });
        mapRow.appendChild(b);
      }
      const optRow = document.createElement('div');
      optRow.className = 'btn-row wrap';
      const diffBtn = document.createElement('button');
      diffBtn.className = 'btn';
      diffBtn.textContent = `${s.difficultyLabel}: ${s.difficultyNames[this.selDiff]}`;
      diffBtn.addEventListener('click', () => {
        const order: Difficulty[] = ['easy', 'normal', 'hard'];
        this.selDiff = order[(order.indexOf(this.selDiff) + 1) % order.length]!;
        this.rebuildMenus();
      });
      const persBtn = document.createElement('button');
      persBtn.className = 'btn';
      persBtn.textContent = s.personalityNames[this.selPers];
      persBtn.addEventListener('click', () => {
        const order: AiPersonality[] = ['builder', 'raider', 'knight'];
        this.selPers = order[(order.indexOf(this.selPers) + 1) % order.length]!;
        this.rebuildMenus();
      });
      const ageBtn = document.createElement('button');
      ageBtn.className = 'btn';
      ageBtn.textContent = `${s.startAgeLabel}: ${['I', 'II', 'III'][this.selStartAge - 1]} · ${s.eraNames[this.selStartAge - 1]}`;
      ageBtn.addEventListener('click', () => {
        const order: EraNumber[] = [1, 2, 3];
        this.selStartAge = order[(order.indexOf(this.selStartAge) + 1) % order.length]!;
        this.rebuildMenus();
      });
      const fastAgeBtn = document.createElement('button');
      fastAgeBtn.className = `btn ${this.selFastAges ? 'btn-primary' : ''}`;
      fastAgeBtn.textContent = `⚡ ${s.fastAgesLabel}: ${this.selFastAges ? s.on : s.off}`;
      fastAgeBtn.addEventListener('click', () => {
        this.selFastAges = !this.selFastAges;
        this.rebuildMenus();
      });
      const pointsBtn = document.createElement('button');
      pointsBtn.className = `btn ${this.selPoints ? 'btn-primary' : ''}`;
      pointsBtn.textContent = `⚑ ${s.pointsVictoryLabel}: ${this.selPoints ? s.on : s.off}`;
      pointsBtn.title = s.pointsVictoryHint(Math.round(POINTS_VICTORY.holdS / 60));
      pointsBtn.addEventListener('click', () => {
        this.selPoints = !this.selPoints;
        this.rebuildMenus();
      });
      const weatherBtn = document.createElement('button');
      weatherBtn.className = `btn ${this.selWeather ? 'btn-primary' : ''}`;
      weatherBtn.textContent = `🌧 ${s.weatherLabel}: ${this.selWeather ? s.on : s.off}`;
      weatherBtn.title = s.weatherHint;
      weatherBtn.addEventListener('click', () => {
        this.selWeather = !this.selWeather;
        this.rebuildMenus();
      });
      const armyBtn = document.createElement('button');
      armyBtn.className = `btn ${this.selArmyCap === COMBAT.skirmishArmyCap ? '' : 'btn-primary'}`;
      armyBtn.textContent = `⚔ ${s.armySizeLabel}: ${this.selArmyCap}`;
      armyBtn.title = s.armySizeHint;
      armyBtn.addEventListener('click', () => {
        // The largest battles are for a PC: a phone or a tablet stops at the size of the campaign's
        const sizes = COMBAT.skirmishArmyCaps.filter((n) => n <= COMBAT.campaignArmyCap || onPc());
        this.selArmyCap = sizes[(sizes.indexOf(this.selArmyCap as (typeof sizes)[number]) + 1) % sizes.length]!;
        this.rebuildMenus();
      });
      optRow.append(diffBtn, persBtn, ageBtn, fastAgeBtn, pointsBtn, weatherBtn, armyBtn);

      const goRow = document.createElement('div');
      goRow.className = 'btn-row';
      const back = document.createElement('button');
      back.className = 'btn';
      back.textContent = s.backBtn;
      back.addEventListener('click', () => {
        this.menuView = 'home';
        this.rebuildMenus();
      });
      const goSkir = document.createElement('button');
      goSkir.className = 'btn btn-primary';
      goSkir.textContent = s.startSkirmishBtn;
      goSkir.addEventListener('click', () =>
        this.cb.onLaunchGame({
          mode: 'skirmish',
          mapId: this.selMap,
          difficulty: this.selDiff,
          aiPersonality: this.selPers,
          startAge: this.selStartAge,
          fastAges: this.selFastAges,
          pointsVictory: this.selPoints,
          weather: this.selWeather,
          armyCap: this.selArmyCap,
          showcaseMode: false,
        }),
      );
      const goDef = document.createElement('button');
      goDef.className = 'btn';
      goDef.textContent = s.startDefenceBtn;
      goDef.addEventListener('click', () =>
        this.cb.onLaunchGame({
          mode: 'defence',
          mapId: this.selMap,
          difficulty: this.selDiff,
          aiPersonality: this.selPers,
          startAge: this.selStartAge,
          fastAges: this.selFastAges,
          pointsVictory: this.selPoints,
          weather: this.selWeather,
          armyCap: this.selArmyCap,
          showcaseMode: false,
        }),
      );
      goRow.append(back, goDef, goSkir);
      startPanel.append(previewWrap, mapRow, optRow, goRow);
    }
    this.startMenuEl.appendChild(startPanel);

    // --- 2. Pause & Save/Load Menu ---
    this.pauseMenuEl.innerHTML = '';
    const pPanel = document.createElement('div');
    pPanel.className = 'panel panel-wide';
    pPanel.innerHTML = `<h2>${s.title}</h2>`;

    const pGrid = document.createElement('div');
    pGrid.className = 'pause-grid';

    // Left column: Resume, Restart, Settings, Benchmark
    const leftCol = document.createElement('div');
    leftCol.className = 'pause-col';

    const resumeBtn = document.createElement('button');
    resumeBtn.className = 'btn btn-primary';
    resumeBtn.textContent = s.resume;
    resumeBtn.addEventListener('click', () => this.cb.onResume());

    const restartBtn = document.createElement('button');
    restartBtn.className = 'btn';
    restartBtn.textContent = s.restart;
    restartBtn.addEventListener('click', () => this.cb.onRestart());

    const volWrap = document.createElement('label');
    volWrap.className = 'vol-row';
    volWrap.innerHTML = `<span>${s.volumeLabel}: ${Math.round(this.volume * 100)}%</span>`;
    const volSlider = document.createElement('input');
    volSlider.type = 'range';
    volSlider.min = '0';
    volSlider.max = '100';
    volSlider.value = String(Math.round(this.volume * 100));
    volSlider.addEventListener('input', () => {
      this.volume = Number(volSlider.value) / 100;
      volWrap.querySelector('span')!.textContent = `${s.volumeLabel}: ${Math.round(this.volume * 100)}%`;
      this.cb.onChangeVolume(this.volume);
    });
    volWrap.appendChild(volSlider);

    const lightBtn = document.createElement('button');
    lightBtn.className = 'btn';
    lightBtn.textContent = `${s.lightingLabel}: ${s.lightingNames[this.lighting]}`;
    lightBtn.addEventListener('click', () => {
      const next = LIGHTING_ORDER[(LIGHTING_ORDER.indexOf(this.lighting) + 1) % LIGHTING_ORDER.length]!;
      this.cb.onChangeLighting(next);
    });

    const pQualHead = document.createElement('div');
    pQualHead.className = 'rts-sec-title';
    pQualHead.textContent = `${s.qualityLabel}:`;
    const govBtn = document.createElement('button');
    govBtn.className = 'btn';
    govBtn.textContent = `${s.governorLabel}: ${this.governorEnabled ? s.on : s.off}`;
    govBtn.addEventListener('click', () => this.cb.onToggleGovernor(!this.governorEnabled));

    const benchBtn = document.createElement('button');
    benchBtn.className = 'btn';
    benchBtn.textContent = s.benchmark;
    benchBtn.addEventListener('click', () => this.cb.onRunBenchmark());

    const mainBtn = document.createElement('button');
    mainBtn.className = 'btn';
    mainBtn.textContent = s.returnMenuBtn;
    mainBtn.addEventListener('click', () => this.showStartMenu());

    leftCol.append(
      resumeBtn,
      restartBtn,
      volWrap,
      lightBtn,
      pQualHead,
      this.makeQualityPicker(),
      this.makeOfflineButton(),
      govBtn,
      benchBtn,
      mainBtn,
      ...this.makeQuitButton(),
    );

    // Right column: Save / Load 3 Slots + JSON Export/Import
    const rightCol = document.createElement('div');
    rightCol.className = 'pause-col';
    const slHead = document.createElement('div');
    slHead.className = 'rts-sec-title';
    slHead.textContent = s.saveLoadTitle;
    rightCol.appendChild(slHead);

    const slots = listSaveSlots();
    for (const slotNum of [1, 2, 3] as const) {
      const meta = slots[slotNum - 1];
      const slotRow = document.createElement('div');
      slotRow.className = 'save-slot-row';
      const info = document.createElement('span');
      info.className = 'slot-info';
      info.textContent = meta
        ? `#${slotNum}: ${meta.label} (${s.tributeCountdown(meta.timeS)})`
        : `#${slotNum}: ${s.emptySlot}`;
      const saveB = document.createElement('button');
      saveB.className = 'insp-btn';
      saveB.textContent = s.saveSlotBtn;
      saveB.addEventListener('click', () => {
        this.cb.onSaveSlot(slotNum);
        this.rebuildMenus();
      });
      const loadB = document.createElement('button');
      loadB.className = 'insp-btn';
      loadB.textContent = s.loadSlotBtn;
      loadB.disabled = !meta;
      loadB.addEventListener('click', () => this.cb.onLoadSlot(slotNum));
      slotRow.append(info, saveB, loadB);
      rightCol.appendChild(slotRow);
    }

    const jsonRow = document.createElement('div');
    jsonRow.className = 'btn-row';
    const expBtn = document.createElement('button');
    expBtn.className = 'insp-btn';
    expBtn.textContent = s.exportJsonBtn;
    expBtn.addEventListener('click', () => this.cb.onExportSave());
    const impBtn = document.createElement('button');
    impBtn.className = 'insp-btn';
    impBtn.textContent = s.importJsonBtn;
    impBtn.addEventListener('click', () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.addEventListener('change', async () => {
        const f = input.files?.[0];
        if (!f) return;
        const txt = await f.text();
        this.cb.onImportSave(txt);
      });
      input.click();
    });
    jsonRow.append(expBtn, impBtn);
    rightCol.appendChild(jsonRow);

    const loadedEl = document.createElement('div');
    loadedEl.className = 'loaded-line';
    loadedEl.textContent = s.loadedIn(this.totalLoadS);
    rightCol.appendChild(loadedEl);

    pGrid.append(leftCol, rightCol);
    pPanel.appendChild(pGrid);
    this.pauseMenuEl.appendChild(pPanel);
    this.syncOfflineButtons(offlineManager.getStatus());
  }

  updatePerfOverlay(snap: PerfSnapshot): void {
    if (this.statsEl.classList.contains('hidden')) return;
    this.statsEl.textContent = [
      `${snap.backend} · ${snap.quality.toUpperCase()} · ${snap.toneMapping} · ${snap.lightingPreset}`,
      `FPS: ${snap.fps.toFixed(1)} (${snap.frameMs.toFixed(2)} ms) · Scale: ${Math.round(snap.renderScale * 100)}%`,
      `Gov: ${snap.governorLabel} (${snap.governorEnabled ? 'ON' : 'OFF'})`,
      `CPU: ${snap.cpuSummary}`,
      `GPU: ${snap.gpuSummary}`,
      `Draws: ${snap.drawCalls} · Tris: ${snap.triangles.toLocaleString()} · EV100: ${snap.ev100.toFixed(2)}`,
      `Sim: ${snap.simTimeS.toFixed(1)} s ${snap.paused ? '[PAUSED]' : ''}`,
    ].join('\n');
  }
}
