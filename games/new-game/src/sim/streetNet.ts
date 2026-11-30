// Chessboard intersection-to-intersection street network & free outlying dirt tracks (ported from anbow1/marchland).
//
// Streets run along chessboard block boundaries (±1.5, ±3.5, ±5.5, ... grid squares around each side's Keep)
// from crossing to crossing, never as L-shaped dead-end stubs:
//   - Dijkstra over street crossings prefers already-paved streets (0.08x weight) over laying new cobbles (1.08x),
//     so towns organically grow into connected rectilinear avenues around the Keep plaza.
//   - Outlying gatherers and farms (off the urban grid) receive free trodden dirt tracks (`track: true`, 1.2x speed)
//     in a straight line to the nearest paved road within 65 m — never chaining track-to-track.
//   - Whenever a building is placed across a dirt track, `pruneDisconnectedTracks` removes the severed track so
//     the outlying building can tread a fresh clean path.

import { BUILDING_DEFS, ECONOMY, type BuildingTypeId } from '../config.ts';
import { buildingSolidRadiusM, CELL_ROAD, type NavGrid } from './pathing.ts';
import type { TerrainField } from './terrain.ts';
import type { BuildingEntity, RoadSegmentRecord, SideId, SimWorldState } from './types.ts';

export const STREET_GRID_M = 16;
const KEEP_BLOCK_HALF = 1;
const BLOCK_SQUARES = 2;
const FIRST_LINE = KEEP_BLOCK_HALF + 0.5; // ±1.5 squares around Keep plaza
const BLOCKS_OUT = 6;
const LAID_WEIGHT = 0.08;
export const TRACK_REACH_M = 65;

const LINES: number[] = [];
for (let n = BLOCKS_OUT; n >= 0; n--) LINES.push(-(FIRST_LINE + n * BLOCK_SQUARES));
for (let n = 0; n <= BLOCKS_OUT; n++) LINES.push(FIRST_LINE + n * BLOCK_SQUARES);
const RING_LINES = [...LINES.slice(0, BLOCKS_OUT + 1), 0, ...LINES.slice(BLOCKS_OUT + 1)];

const isLine = (v: number): boolean => LINES.includes(v);
const stopsAlong = (fixed: number): number[] => (Math.abs(fixed) === FIRST_LINE ? RING_LINES : LINES);
const isRingMiddle = (a: number, b: number): boolean =>
  (a === 0 && Math.abs(b) === FIRST_LINE) || (b === 0 && Math.abs(a) === FIRST_LINE);

export interface StreetLeg {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

type GridNode = readonly [number, number];
const KEEP_KEY = 'keep';
const nodeKey = (a: number, b: number): string => `${a},${b}`;

const OUTLYING_TYPES: ReadonlySet<BuildingTypeId> = new Set([
  'farm',
  'vineyard',
  'woodcutter',
  'forester',
  'hunter',
  'quarry',
  'ironMine',
  'fisher',
  'watchtower',
]);

export function isOutlyingTrackBuilding(type: BuildingTypeId): boolean {
  return OUTLYING_TYPES.has(type);
}

/** Keep-aligned street grid origin snapped to the 2 m NavGrid. */
export function streetOrigin(keep: BuildingEntity): { ox: number; oz: number } {
  return {
    ox: Math.round(keep.x / 2) * 2,
    oz: Math.round(keep.z / 2) * 2,
  };
}

/** Nearest chessboard street line beside square coordinate `i` (in grid squares from Keep). */
export function streetBeside(i: number): number | null {
  if (i === 0) return null;
  const a = Math.abs(i);
  const s = Math.sign(i);
  if (a <= KEEP_BLOCK_HALF) return s * FIRST_LINE;
  const lo = FIRST_LINE + Math.floor((a - FIRST_LINE) / BLOCK_SQUARES) * BLOCK_SQUARES;
  const hi = lo + BLOCK_SQUARES;
  return s * (a - lo < hi - a ? lo : hi);
}

function bracketStops(stops: readonly number[], v: number): [number, number] | null {
  if (stops.includes(v)) return [v, v];
  for (let k = 0; k + 1 < stops.length; k++) {
    const lo = stops[k]!;
    const hi = stops[k + 1]!;
    if (lo < v && v < hi) return [lo, hi];
  }
  return null;
}

function crossingNeighbours(a: number, b: number): GridNode[] {
  const out: GridNode[] = [];
  if (isLine(b)) {
    const stops = stopsAlong(b);
    const k = stops.indexOf(a);
    if (k > 0) out.push([stops[k - 1]!, b]);
    if (k >= 0 && k < stops.length - 1) out.push([stops[k + 1]!, b]);
  }
  if (isLine(a)) {
    const stops = stopsAlong(a);
    const k = stops.indexOf(b);
    if (k > 0) out.push([a, stops[k - 1]!]);
    if (k >= 0 && k < stops.length - 1) out.push([a, stops[k + 1]!]);
  }
  return out;
}

function legBetween(ox: number, oz: number, a0: number, b0: number, a1: number, b1: number): StreetLeg {
  return {
    x0: ox + a0 * STREET_GRID_M,
    z0: oz + b0 * STREET_GRID_M,
    x1: ox + a1 * STREET_GRID_M,
    z1: oz + b1 * STREET_GRID_M,
  };
}

function yardLeg(ox: number, oz: number, a: number, b: number): StreetLeg {
  const wallR = BUILDING_DEFS.keep.radiusM + 1.0;
  const x0 = ox + a * STREET_GRID_M;
  const z0 = oz + b * STREET_GRID_M;
  return {
    x0,
    z0,
    x1: a !== 0 ? ox + Math.sign(a) * wallR : x0,
    z1: b !== 0 ? oz + Math.sign(b) * wallR : z0,
  };
}

function isNearEnemyKeep(state: SimWorldState, side: SideId, x: number, z: number): boolean {
  for (const b of state.buildings) {
    if (b.hp <= 0 || b.type !== 'keep' || b.side === side) continue;
    if (Math.hypot(b.x - x, b.z - z) < ECONOMY.enemyKeepMinDistM) return true;
  }
  return false;
}

/** Counts how many 2 m samples along a leg are not yet paved (`CELL_ROAD`). */
export function countUnpavedSamples(nav: NavGrid, leg: StreetLeg): number {
  const len = Math.hypot(leg.x1 - leg.x0, leg.z1 - leg.z0);
  const steps = Math.max(1, Math.ceil(len / nav.cellM));
  let unpaved = 0;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const x = leg.x0 + (leg.x1 - leg.x0) * t;
    const z = leg.z0 + (leg.z1 - leg.z0) * t;
    if (!nav.isPavedRoadAt(x, z)) unpaved++;
  }
  return unpaved;
}

function legWeight(
  state: SimWorldState,
  side: SideId,
  leg: StreetLeg,
  terrain: TerrainField,
  nav: NavGrid,
  endSlackM = 0,
): number {
  if (isNearEnemyKeep(state, side, leg.x0, leg.z0) || isNearEnemyKeep(state, side, leg.x1, leg.z1)) {
    return Number.POSITIVE_INFINITY;
  }
  const len = Math.hypot(leg.x1 - leg.x0, leg.z1 - leg.z0);
  const halfBound = terrain.halfSizeM - 10;
  if (
    Math.abs(leg.x0) > halfBound ||
    Math.abs(leg.z0) > halfBound ||
    Math.abs(leg.x1) > halfBound ||
    Math.abs(leg.z1) > halfBound
  ) {
    return Number.POSITIVE_INFINITY;
  }

  const alongX = Math.abs(leg.x1 - leg.x0) >= Math.abs(leg.z1 - leg.z0);
  const checkEnd = Math.max(0, len - endSlackM);
  for (let s = 0; s <= checkEnd; s += 2.0) {
    const t = len > 0 ? s / len : 0;
    const x = leg.x0 + (leg.x1 - leg.x0) * t;
    const z = leg.z0 + (leg.z1 - leg.z0) * t;
    for (const o of [-1.2, 1.2]) {
      const px = alongX ? x : x + o;
      const pz = alongX ? z + o : z;
      if (terrain.waterDepthAt(px, pz) > 0.25 || terrain.isImpassable(px, pz)) {
        return Number.POSITIVE_INFINITY;
      }
      // Reject legs colliding with solid building cores (except Keep inside endSlackM)
      for (const b of state.buildings) {
        if (b.hp <= 0) continue;
        const r = buildingSolidRadiusM(b.type);
        if (r <= 0) continue;
        if (Math.hypot(px - b.x, pz - b.z) < r - 0.3) return Number.POSITIVE_INFINITY;
      }
    }
  }

  const unpaved = countUnpavedSamples(nav, leg);
  return unpaved + (len / nav.cellM) * LAID_WEIGHT;
}

function dijkstraToKeep(
  state: SimWorldState,
  side: SideId,
  ox: number,
  oz: number,
  starts: readonly GridNode[],
  terrain: TerrainField,
  nav: NavGrid,
): StreetLeg[] | null {
  const dist = new Map<string, number>();
  const from = new Map<string, { prev: string; leg: StreetLeg }>();
  const open: Array<{ key: string; node: GridNode | null; d: number }> = [];
  for (const s of starts) {
    const k = nodeKey(s[0], s[1]);
    dist.set(k, 0);
    open.push({ key: k, node: s, d: 0 });
  }
  const done = new Set<string>();

  while (open.length > 0) {
    let best = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i]!.d < open[best]!.d) best = i;
    }
    const cur = open.splice(best, 1)[0]!;
    if (done.has(cur.key)) continue;
    done.add(cur.key);
    if (cur.key === KEEP_KEY) break;
    if (!cur.node) continue;
    const [a, b] = cur.node;

    const relax = (key: string, node: GridNode | null, leg: StreetLeg, slackM = 0): void => {
      if (done.has(key)) return;
      const w = legWeight(state, side, leg, terrain, nav, slackM);
      if (!Number.isFinite(w)) return;
      const nd = cur.d + w;
      if (nd >= (dist.get(key) ?? Number.POSITIVE_INFINITY)) return;
      dist.set(key, nd);
      from.set(key, { prev: cur.key, leg });
      open.push({ key, node, d: nd });
    };

    for (const [na, nb] of crossingNeighbours(a, b)) {
      relax(nodeKey(na, nb), [na, nb], legBetween(ox, oz, a, b, na, nb));
    }
    if (isRingMiddle(a, b)) {
      relax(KEEP_KEY, null, yardLeg(ox, oz, a, b), 2.5);
    }
  }

  if (!done.has(KEEP_KEY)) return null;
  const legs: StreetLeg[] = [];
  let key = KEEP_KEY;
  while (from.has(key)) {
    const step = from.get(key)!;
    legs.push(step.leg);
    key = step.prev;
  }
  legs.reverse();
  return legs;
}

/**
 * Plans an intersection-to-intersection paved street route from `building`'s street frontage
 * back to `side`'s Keep via Dijkstra over the chessboard crossing graph.
 * Returns only the legs that still need stone paving (already-paved avenues cost ~0.08x and are reused).
 */
export function planIntersectionStreet(
  state: SimWorldState,
  side: SideId,
  building: BuildingEntity,
  terrain: TerrainField,
  nav: NavGrid,
): StreetLeg[] | null {
  const keep = state.buildings.find((b) => b.side === side && b.type === 'keep' && b.hp > 0);
  if (!keep) return null;
  const { ox, oz } = streetOrigin(keep);

  const gi = Math.round((building.x - ox) / STREET_GRID_M);
  const gj = Math.round((building.z - oz) / STREET_GRID_M);
  if (Math.abs(gi) > BLOCKS_OUT * BLOCK_SQUARES + 1 || Math.abs(gj) > BLOCKS_OUT * BLOCK_SQUARES + 1) {
    return null;
  }
  if (gi === 0 && gj === 0) return null;

  const alongX = Math.abs(Math.sin(building.yawRad)) > 0.5;
  let line = alongX ? streetBeside(gi) : streetBeside(gj);
  let useAlongX = alongX;
  if (line === null) {
    useAlongX = !alongX;
    line = useAlongX ? streetBeside(gi) : streetBeside(gj);
  }
  if (line === null) return null;

  const across = useAlongX ? gj : gi;
  const span = bracketStops(stopsAlong(line), across);
  if (!span) return null;

  const [lo, hi] = span;
  const toNode = (v: number): GridNode => (useAlongX ? [line!, v] : [v, line!]);
  const legs: StreetLeg[] = [];

  // Short doorstep apron from just outside the building door onto its street line
  const rad = BUILDING_DEFS[building.type].radiusM;
  const doorX = building.x + Math.sin(building.yawRad) * (rad + 0.8);
  const doorZ = building.z + Math.cos(building.yawRad) * (rad + 0.8);
  const streetX = useAlongX ? ox + line * STREET_GRID_M : doorX;
  const streetZ = useAlongX ? doorZ : oz + line * STREET_GRID_M;
  if (Math.hypot(streetX - doorX, streetZ - doorZ) >= 1.6 && Math.hypot(streetX - doorX, streetZ - doorZ) <= 14) {
    legs.push({ x0: doorX, z0: doorZ, x1: streetX, z1: streetZ });
  }

  // Whole intersection-to-intersection frontage stretch
  if (lo !== hi) {
    const nLo = toNode(lo);
    const nHi = toNode(hi);
    const frontLeg = legBetween(ox, oz, nLo[0], nLo[1], nHi[0], nHi[1]);
    if (!Number.isFinite(legWeight(state, side, frontLeg, terrain, nav))) return null;
    legs.push(frontLeg);
  }

  const starts: GridNode[] = lo === hi ? [toNode(lo)] : [toNode(lo), toNode(hi)];
  const way = dijkstraToKeep(state, side, ox, oz, starts, terrain, nav);
  if (!way) return null;
  legs.push(...way);

  // Filter out legs already completely covered by paved stone roads
  return legs.filter((leg) => Math.hypot(leg.x1 - leg.x0, leg.z1 - leg.z0) >= 1.5 && countUnpavedSamples(nav, leg) > 0);
}

/** True if a straight dirt track from (x0, z0) to (x1, z1) crosses water, steep rock, or a building. */
function isTrackLineBlocked(
  state: SimWorldState,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  terrain: TerrainField,
  ignoreBuildingId: number,
): boolean {
  const len = Math.hypot(x1 - x0, z1 - z0);
  if (len < 1.5) return true;
  for (let s = 1.8; s <= len - 1.2; s += 1.5) {
    const t = s / len;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    if (terrain.waterDepthAt(x, z) > 0.25 || terrain.isImpassable(x, z)) return true;
    for (const b of state.buildings) {
      if (b.hp <= 0 || b.id === ignoreBuildingId) continue;
      const r = buildingSolidRadiusM(b.type);
      if (r <= 0) continue;
      if (Math.hypot(x - b.x, z - b.z) < r + 0.4) return true;
    }
  }
  return false;
}

/**
 * Treads a free dirt field track (`track: true`, 1.2x walk speed) from an outlying building's doorway
 * to the nearest paved road cell (`CELL_ROAD`) within `TRACK_REACH_M` (65 m).
 * Tracks join paved roads only (never chain onto other tracks), keeping countryside trails crisp.
 */
export function buildDirtTrackForBuilding(
  state: SimWorldState,
  side: SideId,
  building: BuildingEntity,
  terrain: TerrainField,
  nav: NavGrid,
  onNavDirty: () => void,
): StreetLeg | null {
  const rad = BUILDING_DEFS[building.type].radiusM;
  const dx = building.x + Math.sin(building.yawRad) * (rad + 1.4);
  const dz = building.z + Math.cos(building.yawRad) * (rad + 1.4);

  // Already touching a road or dirt track at the doorway
  if (nav.isAnyRoadAt(dx, dz)) return null;
  if (isNearEnemyKeep(state, side, dx, dz)) return null;

  // Scan paved CELL_ROAD cells within TRACK_REACH_M
  const rCells = Math.ceil(TRACK_REACH_M / nav.cellM);
  const cgx = nav.worldToCell(dx);
  const cgz = nav.worldToCell(dz);
  const n = nav.n;
  const candidates: Array<{ x: number; z: number; d: number }> = [];

  for (let oz = -rCells; oz <= rCells; oz += 2) {
    const gz = cgz + oz;
    if (gz < 0 || gz >= n) continue;
    const row = gz * n;
    for (let ox = -rCells; ox <= rCells; ox += 2) {
      const gx = cgx + ox;
      if (gx < 0 || gx >= n) continue;
      if ((nav.flags[row + gx]! & CELL_ROAD) === 0) continue;
      const wx = nav.cellToWorld(gx);
      const wz = nav.cellToWorld(gz);
      const d = Math.hypot(wx - dx, wz - dz);
      if (d < 3.0 || d > TRACK_REACH_M) continue;
      if (isNearEnemyKeep(state, side, wx, wz)) continue;
      candidates.push({ x: wx, z: wz, d });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.d - b.d);

  // Only inspect the closest 24 paved road targets: a track that must detour far is not a track
  const limit = Math.min(24, candidates.length);
  for (let k = 0; k < limit; k++) {
    const cand = candidates[k]!;
    if (!isTrackLineBlocked(state, dx, dz, cand.x, cand.z, terrain, building.id)) {
      const leg: StreetLeg = { x0: dx, z0: dz, x1: cand.x, z1: cand.z };
      const rec: RoadSegmentRecord = {
        x0: leg.x0,
        z0: leg.z0,
        x1: leg.x1,
        z1: leg.z1,
        widthM: 2.6,
        track: true,
        side,
      };
      state.roads.push(rec);
      nav.stampTrack(leg.x0, leg.z0, leg.x1, leg.z1, 2.6);
      onNavDirty();
      state.visualRevision++;
      return leg;
    }
  }
  return null;
}

/** Distance from point (px, pz) to line segment (x0, z0)-(x1, z1). */
function pointToSegmentDist(px: number, pz: number, x0: number, z0: number, x1: number, z1: number): number {
  const vx = x1 - x0;
  const vz = z1 - z0;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((px - x0) * vx + (pz - z0) * vz) / lenSq)) : 0;
  return Math.hypot(px - (x0 + vx * t), pz - (z0 + vz * t));
}

/**
 * Removes any free dirt track (`rd.track === true`) that has been cut across by a newly placed building
 * or whose endpoints are no longer connected to a paved road.
 */
export function pruneDisconnectedTracks(
  state: SimWorldState,
  nav: NavGrid,
  onNavDirty: () => void,
): number {
  let hasTracks = false;
  for (const rd of state.roads) {
    if (rd.track) {
      hasTracks = true;
      break;
    }
  }
  if (!hasTracks) return 0;

  const pavedRoads = state.roads.filter((r) => !r.track && !r.planned);
  const kept: RoadSegmentRecord[] = [];
  let removed = 0;

  for (const rd of state.roads) {
    if (!rd.track) {
      kept.push(rd);
      continue;
    }
    // 1. Check if any live building now stands across the interior of this dirt track
    const len = Math.hypot(rd.x1 - rd.x0, rd.z1 - rd.z0);
    let severed = false;
    for (let s = 2.0; s <= len - 2.0; s += 2.0) {
      const t = len > 0 ? s / len : 0;
      const x = rd.x0 + (rd.x1 - rd.x0) * t;
      const z = rd.z0 + (rd.z1 - rd.z0) * t;
      for (const b of state.buildings) {
        if (b.hp <= 0) continue;
        const r = buildingSolidRadiusM(b.type);
        if (r <= 0) continue;
        if (Math.hypot(x - b.x, z - b.z) < r - 0.1) {
          severed = true;
          break;
        }
      }
      if (severed) break;
    }

    // 2. Check that at least one endpoint joins a paved road (within 5.5 m or stamped CELL_ROAD)
    if (!severed) {
      const endConnected = (ex: number, ez: number): boolean => {
        if (nav.isPavedRoadAt(ex, ez)) return true;
        for (const pr of pavedRoads) {
          if (pointToSegmentDist(ex, ez, pr.x0, pr.z0, pr.x1, pr.z1) <= 5.5) return true;
        }
        return false;
      };
      if (!endConnected(rd.x0, rd.z0) && !endConnected(rd.x1, rd.z1)) {
        severed = true;
      }
    }

    if (severed) {
      removed++;
    } else {
      kept.push(rd);
    }
  }

  if (removed > 0) {
    state.roads = kept;
    onNavDirty();
    state.visualRevision++;
  }
  return removed;
}
