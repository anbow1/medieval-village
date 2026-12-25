import './ui/style.css';
import {
  EXPOSURE,
  LIGHTING_PRESETS,
  type EraNumber,
  type LangCode,
  type LightingPresetId,
  type QualityPreset,
  type ToneMappingChoice,
} from './config.ts';
import { parseMapId } from './sim/maps.ts';
import type { AiPersonality, CampaignMissionId, Difficulty, GameMode } from './sim/types.ts';
import {
  isWeakGpu,
  lastErrors,
  reportGraphics,
  showLastErrors,
  watchGraphics,
} from './ui/gfxReport.ts';
import { registerPwaUpdater } from './ui/pwaUpdate.ts';
import { Game } from './app/game.ts';

// Install graphics & WebGL2 shader-link diagnostics before renderer creation.
watchGraphics();

// Safari zooms the whole page when two fingers land outside the map (on a panel, between the buttons); the
// page then stays zoomed over the game. It ignores user-scalable=no, but not this.
for (const event of ['gesturestart', 'gesturechange'] as const) {
  document.addEventListener(event, (e) => e.preventDefault());
}

function normalizeQuality(raw: string | null): QualityPreset | null {
  if (!raw) return null;
  const low = raw.trim().toLowerCase();
  if (low === 'verylow' || low === 'very-low' || low === 'very_low') return 'veryLow';
  if (low === 'minimal' || low === 'low' || low === 'high' || low === 'ultra') return low;
  return null;
}

function parseQuality(raw: string | null): QualityPreset {
  const fromArg = normalizeQuality(raw);
  if (fromArg) return fromArg;
  try {
    const saved = normalizeQuality(localStorage.getItem('marchland.quality'));
    if (saved) return saved;
  } catch {
    // Ignore storage restrictions
  }
  if (isWeakGpu()) return 'minimal';
  // Default phones / coarse touch pointers to Medium (`low`) preset; desktops to High.
  return window.matchMedia?.('(pointer: coarse)').matches ? 'low' : 'high';
}

function parseLighting(raw: string | null): LightingPresetId {
  if (raw && raw in LIGHTING_PRESETS) return raw as LightingPresetId;
  return 'lateAutumn';
}

function parseToneMapping(raw: string | null): ToneMappingChoice {
  if (raw === 'agx' || raw === 'aces' || raw === 'neutral') return raw;
  return EXPOSURE.defaultToneMapping;
}

function parseLang(raw: string | null): LangCode {
  if (raw === 'pl') return 'pl';
  if (raw === 'en') return 'en';
  return navigator.language.toLowerCase().startsWith('pl') ? 'pl' : 'en';
}

function parseMode(raw: string | null): GameMode {
  if (raw === 'defence' || raw === 'tutorial' || raw === 'campaign' || raw === 'skirmish') return raw;
  return 'skirmish';
}

function parseDifficulty(raw: string | null): Difficulty {
  if (raw === 'easy' || raw === 'hard') return raw;
  return 'normal';
}

function parsePersonality(raw: string | null): AiPersonality {
  if (raw === 'builder' || raw === 'knight') return raw;
  return 'raider';
}

function parseMission(raw: string | null): CampaignMissionId | undefined {
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5 || n === 6 || n === 7) return n;
  return undefined;
}

function parseStartAge(raw: string | null): EraNumber {
  const n = Number(raw);
  if (n === 2 || n === 3) return n;
  return 1;
}

const params = new URLSearchParams(window.location.search);
const container = document.getElementById('app');
if (!container) throw new Error('#app mount element missing');

const bootLang = parseLang(params.get('lang'));
const bootQuality = parseQuality(params.get('q') ?? params.get('quality'));

// Register PWA Service Worker with one-tap "Update available" refresh banner
registerPwaUpdater(bootLang);

// If previous run recorded errors (e.g. mobile GPU crash), surface a copyable report button on startup (unless autostart/bench).
const prevErrors = !params.has('autostart') && !params.has('bench') ? lastErrors() : null;
if (prevErrors) {
  const errBtn = document.createElement('button');
  errBtn.className = 'btn gfx-last-err-btn';
  errBtn.textContent = bootLang === 'pl' ? 'Raport błędów (poprzednia sesja)' : 'Previous run error report';
  errBtn.addEventListener('click', () => {
    showLastErrors(document.body, prevErrors, bootLang);
    errBtn.remove();
  });
  document.body.appendChild(errBtn);
}

// 150 s visible-time loading watchdog: starts only when actual 3D boot begins (never fires while browsing Start Menu!).
let activeBootQuality: QualityPreset = bootQuality;
let loadWatch: number | null = null;
const clearLoadWatch = (): void => {
  if (loadWatch !== null) {
    window.clearInterval(loadWatch);
    loadWatch = null;
  }
};
const startLoadWatch = (q: QualityPreset): void => {
  activeBootQuality = q;
  clearLoadWatch();
  let loadWatchElapsedMs = 0;
  loadWatch = window.setInterval(() => {
    if (window.__ready) {
      clearLoadWatch();
      return;
    }
    if (document.hidden) return;
    loadWatchElapsedMs += 2000;
    if (loadWatchElapsedMs >= 150_000) {
      clearLoadWatch();
      const stageTxt = document.querySelector('#loading .loading-stage')?.textContent?.trim();
      reportGraphics(document.body, stageTxt ? `loading timeout (${stageTxt})` : 'loading timeout', bootLang, true);
    }
  }, 2000);
};

Game.boot({
  container,
  autostart: params.has('autostart'),
  debug: params.has('debug'),
  autoBench: params.has('bench'),
  fastBench: params.has('fast'),
  quality: bootQuality,
  lighting: parseLighting(params.get('light') ?? params.get('time')),
  toneMapping: parseToneMapping(params.get('tm')),
  lang: bootLang,
  mapId: parseMapId(params.get('map')),
  initialSpot: params.get('spot'),
  mode: parseMode(params.get('mode')),
  missionId: parseMission(params.get('mission')),
  difficulty: parseDifficulty(params.get('diff')),
  aiPersonality: parsePersonality(params.get('ai')),
  startAge: parseStartAge(params.get('age')),
  fastAges: params.get('fastAges') === '1' || params.has('fastages'),
  pointsVictory: params.get('points') === '1',
  weather: params.get('weather') === '1',
  armyCap: Number(params.get('army')) || undefined,
  showcaseMode: !params.has('mode') || params.get('showcase') === '1',
  onStartBoot: startLoadWatch,
})
  .then(() => {
    clearLoadWatch();
  })
  .catch((err: unknown) => {
    clearLoadWatch();
    console.error('[boot] fatal error:', err);
    const msg = err instanceof Error ? err.message : String(err);
    const stageEl = document.querySelector('#loading .loading-stage');
    if (stageEl) {
      stageEl.textContent = `Boot failed (${activeBootQuality}): ${msg}`;
      (stageEl as HTMLElement).style.color = '#e67c73';
    }
    reportGraphics(document.body, 'boot failed', bootLang, true);
    if (activeBootQuality !== 'veryLow') {
      const nextFallback: QualityPreset = activeBootQuality === 'ultra' ? 'high' : activeBootQuality === 'minimal' ? 'veryLow' : 'minimal';
      // Prevent trapping low-RAM tablets in a boot crash loop after picking a heavier preset!
      try {
        localStorage.setItem('marchland.quality', nextFallback);
      } catch {
        // Ignore storage restrictions
      }
      const panel = document.querySelector('#loading .panel');
      if (panel && !panel.querySelector('.boot-recover-btn')) {
        const btn = document.createElement('button');
        btn.className = 'btn btn-primary boot-recover-btn';
        btn.style.marginTop = '12px';
        btn.textContent =
          nextFallback === 'high'
            ? bootLang === 'pl'
              ? 'Uruchom w trybie: Wysoka'
              : 'Retry in High Graphics'
            : nextFallback === 'veryLow'
            ? bootLang === 'pl'
              ? 'Uruchom w trybie: Ultra niska'
              : 'Retry in Ultra Low Graphics'
            : bootLang === 'pl'
              ? 'Uruchom w trybie: Niska'
              : 'Retry in Low Graphics';
        btn.addEventListener('click', () => {
          const url = new URL(window.location.href);
          url.searchParams.set('q', nextFallback);
          window.location.href = url.toString();
        });
        panel.appendChild(btn);
      }
    }
  });
