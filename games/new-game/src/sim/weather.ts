// Rain and mud (pure TS, deterministic, no three.js).
//
// Showers come and go by the match's own seed. Rain wets powder and bowstrings and helps against fires; the ground
// turns to mud while it falls and dries slowly after. Paved streets and trodden tracks stay firm. The dice are the
// seed's and the clock's, never the battle's own, so a match without weather plays out exactly as before.

import { WEATHER } from '../config.ts';
import { pushAlert } from './alerts.ts';
import type { NavGrid } from './pathing.ts';
import type { ProjectileKind, SimWorldState, WeatherState } from './types.ts';

/** 0..1, the same for the same two numbers. */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b1, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const between = ([lo, hi]: readonly [number, number], t: number): number => lo + (hi - lo) * t;

export function createWeather(seed: number): WeatherState {
  return { raining: false, spell: 0, nextChangeS: between(WEATHER.firstRainS, hash01(seed, 0)), rain: 0, mud: 0 };
}

export function stepWeather(state: SimWorldState, dtS: number): void {
  const w = state.weather;
  if (!w) return;
  if (state.timeS >= w.nextChangeS) {
    w.raining = !w.raining;
    w.spell++;
    w.nextChangeS = state.timeS + between(w.raining ? WEATHER.rainS : WEATHER.dryS, hash01(state.seed, w.spell));
    const keep = state.buildings.find((b) => b.side === 0 && b.type === 'keep');
    pushAlert(state, 0, 'weather', keep?.x ?? 0, keep?.z ?? 0, w.raining ? 'rain' : 'dry');
  }
  const toward = (now: number, goal: number, perS: number): number =>
    now < goal ? Math.min(goal, now + perS * dtS) : Math.max(goal, now - perS * dtS);
  w.rain = toward(w.rain, w.raining ? 1 : 0, 1 / WEATHER.gatherS);
  w.mud = w.rain > 0.3 ? toward(w.mud, 1, w.rain / WEATHER.soakS) : toward(w.mud, 0, 1 / WEATHER.dryUpS);
}

export const rainOf = (state: SimWorldState): number => state.weather?.rain ?? 0;

/** How deep the mud is here: none on streets and tracks. */
export function mudAt(state: SimWorldState, nav: NavGrid, x: number, z: number): number {
  const mud = state.weather?.mud ?? 0;
  return mud > 0 && !nav.isAnyRoadAt(x, z) ? mud : 0;
}

/** Pace left in the mud to foot, horse, guns or carts. */
export const mudPace = (mud: number, who: keyof typeof WEATHER.mudSlows): number => 1 - WEATHER.mudSlows[who] * mud;

/** The powder is damp and this shot does not go off. */
export function misfires(state: SimWorldState, kind: ProjectileKind, soldierId: number): boolean {
  const rain = rainOf(state);
  return rain > 0 && kind === 'musketball' && hash01(state.tick, soldierId) < WEATHER.misfire * rain;
}

/** What the rain does to the time a shot takes. */
export function wetReloadMul(state: SimWorldState, kind: ProjectileKind): number {
  return 1 + rainOf(state) * (WEATHER.reloadSlows[kind] ?? 0);
}

/** What the rain leaves of the aim of bows and crossbows (a wet string is slack). */
export function wetAimMul(state: SimWorldState, kind: ProjectileKind): number {
  return kind === 'arrow' || kind === 'bolt' ? 1 - WEATHER.bowAimLoss * rainOf(state) : 1;
}
