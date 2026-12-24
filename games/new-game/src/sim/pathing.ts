// Pure-TS 2 m Grid A* Pathfinder & Crossing Queue (zero three.js, unit-tested).
// Covers the full 560 x 560 m battlefield (`280 x 280` cells):
//   - Encodes water, mountain cores/ridges, walls, gates (passable for owner!), buildings, roads (1.4x speed),
//     and live forest cells (0.7x speed; cleared when > 50% trees in 12 m cell are felled!).
//   - Binary-heap A* with octile heuristic and center-weighted road preference.
//   - Deterministic crossing queue ensures multiple regiments march smoothly through river fords & 6 m gates
//     without clipping water or walls!

import { BUILDING_DEFS, ECONOMY, SIEGE_GEAR, WORLD, type BuildingTypeId } from '../config.ts';
import type { NavWalker } from './siege.ts';
import type { TerrainField } from './terrain.ts';
import type { BuildingEntity, EscaladeEntity, GateEntity, RoadSegmentRecord, WallSegmentEntity } from './types.ts';

export const PATH_CELL_M = 2.0;
export const PATH_GRID_N = Math.round(WORLD.sizeM / PATH_CELL_M); // 280 x 280

export const CELL_BLOCKED = 1 << 0;
export const CELL_WATER = 1 << 1;
export const CELL_ROAD = 1 << 2;
export const CELL_FOREST = 1 << 3;
export const CELL_GATE_S0 = 1 << 4;
export const CELL_GATE_S1 = 1 << 5;
export const CELL_WALL = 1 << 6;
export const CELL_GATE_S2 = 1 << 7;
export const CELL_TRACK = 1 << 8;

/**
 * Canonical solid masonry/plinth collision radius for a building, shared by BOTH the 2 m A* NavGrid
 * and citizen collision resolution so A* never plots waypoints inside a building's solid push-out zone.
 */
export function buildingSolidRadiusM(type: BuildingTypeId): number {
  if (type === 'keep') return 9.0;
  if (type === 'well') return 1.85;
  if (type === 'gate' || type === 'ruin') return 0;
  return Math.max(2.75, BUILDING_DEFS[type].radiusM * 0.78);
}

export interface PathPoint {
  readonly x: number;
  readonly z: number;
}

export class NavGrid {
  readonly n: number;
  readonly cellM = PATH_CELL_M;
  readonly halfM: number;
  /** Static base flags (water + impassable steep/mountain terrain). */
  private readonly baseFlags: Uint16Array;
  /** Live flags combining static terrain + dynamic roads, dirt tracks, forests, buildings, walls, and gates. */
  readonly flags: Uint16Array;
  /** Ways over walls by raised siege gear: bits 0–2 ladders of sides 0–2, bits 3–5 their siege towers. */
  readonly climb: Uint8Array;
  /** 2-cell Chebyshev clearance to nearest water/wall/blocked cell (0=blocked, 1=adjacent, 2=2 cells, 3=open). */
  readonly clearance: Uint8Array;
  /** Incremented whenever dynamic nav flags rebuild (used by crossing queue & route caches). */
  version = 0;
  /** True if the map contains any deep water cells (allows O(1) skip of ford detection on dry maps). */
  hasWater = false;
  /** Per-tick global A* expansion budget preventing micro-stutters when many units replan simultaneously. */
  private tickBudget = 16_000;
  private tickBudgetCap = 16_000;
  expansionsThisTick = 0;
  deferredThisTick = 0;

  // Reusable scratch buffers for zero-allocation A* searches
  private readonly gScore: Float32Array;
  private readonly cameFrom: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly heapIdx: Int32Array;
  private readonly heapF: Float32Array;
  private searchGen = 1;

  constructor(terrain: TerrainField) {
    this.n = Math.round(terrain.config.sizeM / PATH_CELL_M);
    this.halfM = terrain.halfSizeM;
    const total = this.n * this.n;
    this.baseFlags = new Uint16Array(total);
    this.flags = new Uint16Array(total);
    this.clearance = new Uint8Array(total);
    this.climb = new Uint8Array(total);
    this.gScore = new Float32Array(total);
    this.cameFrom = new Int32Array(total);
    this.stamp = new Uint32Array(total);
    this.closed = new Uint32Array(total);
    this.heapIdx = new Int32Array(total);
    this.heapF = new Float32Array(total);

    this.bakeBaseTerrain(terrain);
    this.flags.set(this.baseFlags);
    this.recomputeClearance();
  }

  /** Resets the per-tick global A* expansion budget (called once at the start of SimEngine.step). */
  resetTickBudget(budget = 16_000): void {
    this.tickBudget = budget;
    this.tickBudgetCap = budget;
    this.expansionsThisTick = 0;
    this.deferredThisTick = 0;
  }

  remainingBudget(): number {
    return this.tickBudget;
  }

  maxTickBudget(): number {
    return this.tickBudgetCap;
  }

  /** Fast 2-ring clearance distance pass (0 = blocked, 1 = 1 cell from hazard, 2 = 2 cells, 3 = open). */
  private recomputeClearance(): void {
    const n = this.n;
    const flags = this.flags;
    const clr = this.clearance;
    clr.fill(3);
    // Mark blocked cells = 0 and their 8-neighbors = 1
    for (let gz = 0; gz < n; gz++) {
      const row = gz * n;
      for (let gx = 0; gx < n; gx++) {
        const idx = row + gx;
        if ((flags[idx]! & CELL_BLOCKED) === 0) continue;
        clr[idx] = 0;
        const z0 = gz > 0 ? gz - 1 : 0;
        const z1 = gz + 1 < n ? gz + 1 : n - 1;
        const x0 = gx > 0 ? gx - 1 : 0;
        const x1 = gx + 1 < n ? gx + 1 : n - 1;
        for (let nz = z0; nz <= z1; nz++) {
          const nrow = nz * n;
          for (let nx = x0; nx <= x1; nx++) {
            const nIdx = nrow + nx;
            if (clr[nIdx]! > 1) clr[nIdx] = 1;
          }
        }
      }
    }
    // Second ring: 8-neighbors of clearance === 1 become 2
    for (let gz = 0; gz < n; gz++) {
      const row = gz * n;
      for (let gx = 0; gx < n; gx++) {
        if (clr[row + gx] !== 1) continue;
        const z0 = gz > 0 ? gz - 1 : 0;
        const z1 = gz + 1 < n ? gz + 1 : n - 1;
        const x0 = gx > 0 ? gx - 1 : 0;
        const x1 = gx + 1 < n ? gx + 1 : n - 1;
        for (let nz = z0; nz <= z1; nz++) {
          const nrow = nz * n;
          for (let nx = x0; nx <= x1; nx++) {
            const nIdx = nrow + nx;
            if (clr[nIdx]! > 2) clr[nIdx] = 2;
          }
        }
      }
    }
  }

  private bakeBaseTerrain(terrain: TerrainField): void {
    const n = this.n;
    for (let gz = 0; gz < n; gz++) {
      const z = this.cellToWorld(gz);
      for (let gx = 0; gx < n; gx++) {
        const x = this.cellToWorld(gx);
        let f = 0;
        const depth = terrain.waterDepthAt(x, z);
        // Deep water (> 0.25 m) is impassable; shallow gravel fords (<= 0.25 m) are walkable!
        if (depth > 0.25) {
          f |= CELL_WATER | CELL_BLOCKED;
          this.hasWater = true;
        } else if (terrain.isImpassable(x, z)) {
          f |= CELL_BLOCKED;
        }
        this.baseFlags[gz * n + gx] = f;
      }
    }
  }

  worldToCell(coordM: number): number {
    return Math.max(0, Math.min(this.n - 1, Math.floor((coordM + this.halfM) / this.cellM)));
  }

  cellToWorld(cell: number): number {
    return -this.halfM + (cell + 0.5) * this.cellM;
  }

  /** Rebuilds dynamic occupancy flags from roads, forest grid, buildings, walls & gates. */
  rebuildDynamic(
    roads: readonly RoadSegmentRecord[],
    buildings: readonly BuildingEntity[],
    walls: readonly WallSegmentEntity[],
    gates: readonly GateEntity[],
    isForestAt: (x: number, z: number) => boolean,
    escalades: readonly EscaladeEntity[] = [],
  ): void {
    this.flags.set(this.baseFlags);
    this.climb.fill(0);
    const n = this.n;

    // 1. Forest cover (slows walking to 0.7x)
    for (let gz = 0; gz < n; gz++) {
      const z = this.cellToWorld(gz);
      for (let gx = 0; gx < n; gx++) {
        const idx = gz * n + gx;
        if ((this.flags[idx]! & CELL_BLOCKED) !== 0) continue;
        if (isForestAt(this.cellToWorld(gx), z)) {
          this.flags[idx]! |= CELL_FOREST;
        }
      }
    }

    // 2a. Free dirt tracks (1.2x walk speed, cleared of forest cover; never overwrites paved road)
    for (const rd of roads) {
      if (rd.planned || !rd.track) continue;
      this.stampTrack(rd.x0, rd.z0, rd.x1, rd.z1, rd.widthM);
    }

    // 2b. Paved stone roads (1.4x walk speed, clears forest flag & overrides tracks; skip staked planned roads until paved)
    for (const rd of roads) {
      if (rd.planned || rd.track) continue;
      this.stampRoad(rd.x0, rd.z0, rd.x1, rd.z1, rd.widthM);
    }

    // 3. Buildings block their exact solid masonry/plinth footprint (matching citizen collision!)
    for (const b of buildings) {
      if (b.hp <= 0) continue;
      const solidR = buildingSolidRadiusM(b.type);
      if (solidR <= 0) continue;
      this.stampCircleFlag(b.x, b.z, solidR + 0.15, CELL_BLOCKED);
    }

    // 4. Walls block everyone
    for (const w of walls) {
      if (w.destroyed || w.hp <= 0) continue;
      this.stampCircleFlag(w.x, w.z, 1.35, CELL_BLOCKED | CELL_WALL);
    }

    // 5. Gates carve a clear passage for their owning side (and block enemies!)
    for (const g of gates) {
      if (g.destroyed || g.hp <= 0) continue;
      const gFlag = g.side === 0 ? CELL_GATE_S0 : g.side === 1 ? CELL_GATE_S1 : CELL_GATE_S2;
      const radCells = Math.ceil(3.6 / this.cellM);
      const cgx = this.worldToCell(g.x);
      const cgz = this.worldToCell(g.z);
      for (let dz = -radCells; dz <= radCells; dz++) {
        const gz = cgz + dz;
        if (gz < 0 || gz >= n) continue;
        for (let dx = -radCells; dx <= radCells; dx++) {
          const gx = cgx + dx;
          if (gx < 0 || gx >= n) continue;
          const dist = Math.hypot(this.cellToWorld(gx) - g.x, this.cellToWorld(gz) - g.z);
          if (dist <= 3.6) {
            const idx = gz * n + gx;
            // Clear wall blocking inside gate opening and tag owner passability
            this.flags[idx] = (this.flags[idx]! & ~(CELL_BLOCKED | CELL_WALL)) | gFlag | CELL_ROAD;
          }
        }
      }
    }

    // 6. Ladders and siege towers: a narrow way over the wall for the foot of the side that raised them
    for (const e of escalades) {
      if (e.raised) this.stampEscalade(e, buildings);
    }

    this.recomputeClearance();
    this.version++;
  }

  private stampEscalade(e: EscaladeEntity, buildings: readonly BuildingEntity[]): void {
    const [ix, iz] = [Math.sin(e.yawRad), Math.cos(e.yawRad)];
    const bit = 1 << (e.side + (e.kind === 'tower' ? 3 : 0));
    const rad = Math.ceil((SIEGE_GEAR.reachM + SIEGE_GEAR.halfWidthM) / this.cellM);
    const [cgx, cgz] = [this.worldToCell(e.x), this.worldToCell(e.z)];
    for (let gz = Math.max(0, cgz - rad); gz <= Math.min(this.n - 1, cgz + rad); gz++) {
      for (let gx = Math.max(0, cgx - rad); gx <= Math.min(this.n - 1, cgx + rad); gx++) {
        const idx = gz * this.n + gx;
        if ((this.flags[idx]! & CELL_WALL) === 0 || (this.baseFlags[idx]! & CELL_BLOCKED) !== 0) continue;
        const [dx, dz] = [this.cellToWorld(gx) - e.x, this.cellToWorld(gz) - e.z];
        if (Math.abs(dx * ix + dz * iz) > SIEGE_GEAR.reachM || Math.abs(dx * iz - dz * ix) > SIEGE_GEAR.halfWidthM) continue;
        const built = buildings.some(
          (b) => b.hp > 0 && Math.hypot(this.cellToWorld(gx) - b.x, this.cellToWorld(gz) - b.z) <= buildingSolidRadiusM(b.type) + 0.15,
        );
        if (!built) this.climb[idx]! |= bit;
      }
    }
  }

  /** What a man of `walker` climbs at (x, z): nothing, a ladder or a siege tower. */
  climbingAt(x: number, z: number, walker: NavWalker): 'ladders' | 'tower' | null {
    if (walker < 3) return null;
    const c = this.climb[this.worldToCell(z) * this.n + this.worldToCell(x)]! >> (walker - 3);
    return (c & 8) !== 0 ? 'tower' : (c & 1) !== 0 ? 'ladders' : null;
  }

  stampRoad(x0: number, z0: number, x1: number, z1: number, widthM = 4.0): void {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(len / 1.0));
    const halfW = Math.max(1.5, widthM * 0.5);
    const radCells = Math.ceil(halfW / this.cellM);
    const n = this.n;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      const cgx = this.worldToCell(px);
      const cgz = this.worldToCell(pz);
      for (let dz = -radCells; dz <= radCells; dz++) {
        const gz = cgz + dz;
        if (gz < 0 || gz >= n) continue;
        for (let dx = -radCells; dx <= radCells; dx++) {
          const gx = cgx + dx;
          if (gx < 0 || gx >= n) continue;
          const idx = gz * n + gx;
          if ((this.flags[idx]! & CELL_WATER) !== 0) continue;
          const d = Math.hypot(this.cellToWorld(gx) - px, this.cellToWorld(gz) - pz);
          if (d <= halfW) {
            this.flags[idx] = (this.flags[idx]! & ~CELL_FOREST) | CELL_ROAD;
          }
        }
      }
    }
  }

  stampTrack(x0: number, z0: number, x1: number, z1: number, widthM = 2.6): void {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(len / 1.0));
    const halfW = Math.max(1.1, widthM * 0.5);
    const radCells = Math.ceil(halfW / this.cellM);
    const n = this.n;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = x0 + (x1 - x0) * t;
      const pz = z0 + (z1 - z0) * t;
      const cgx = this.worldToCell(px);
      const cgz = this.worldToCell(pz);
      for (let dz = -radCells; dz <= radCells; dz++) {
        const gz = cgz + dz;
        if (gz < 0 || gz >= n) continue;
        for (let dx = -radCells; dx <= radCells; dx++) {
          const gx = cgx + dx;
          if (gx < 0 || gx >= n) continue;
          const idx = gz * n + gx;
          if ((this.flags[idx]! & (CELL_WATER | CELL_ROAD)) !== 0) continue;
          const d = Math.hypot(this.cellToWorld(gx) - px, this.cellToWorld(gz) - pz);
          if (d <= halfW) {
            this.flags[idx] = (this.flags[idx]! & ~CELL_FOREST) | CELL_TRACK;
          }
        }
      }
    }
  }

  private stampCircleFlag(cx: number, cz: number, rM: number, flag: number): void {
    const radCells = Math.ceil(rM / this.cellM);
    const cgx = this.worldToCell(cx);
    const cgz = this.worldToCell(cz);
    const n = this.n;
    for (let dz = -radCells; dz <= radCells; dz++) {
      const gz = cgz + dz;
      if (gz < 0 || gz >= n) continue;
      for (let dx = -radCells; dx <= radCells; dx++) {
        const gx = cgx + dx;
        if (gx < 0 || gx >= n) continue;
        const d = Math.hypot(this.cellToWorld(gx) - cx, this.cellToWorld(gz) - cz);
        if (d <= rM) {
          this.flags[gz * n + gx]! |= flag;
        }
      }
    }
  }

  isWalkableCell(gx: number, gz: number, walker: NavWalker): boolean {
    if (gx < 0 || gz < 0 || gx >= this.n || gz >= this.n) return false;
    const f = this.flags[gz * this.n + gx]!;
    if ((f & CELL_BLOCKED) !== 0) return walker >= 3 && ((this.climb[gz * this.n + gx]! >> (walker - 3)) & 9) !== 0;
    const side = walker % 3;
    // Any other side's gate acts as a wall
    const enemyGateMask =
      side === 0
        ? CELL_GATE_S1 | CELL_GATE_S2
        : side === 1
          ? CELL_GATE_S0 | CELL_GATE_S2
          : CELL_GATE_S0 | CELL_GATE_S1;
    if ((f & enemyGateMask) !== 0) return false;
    return true;
  }

  isWalkableAt(x: number, z: number, side: NavWalker): boolean {
    return this.isWalkableCell(this.worldToCell(x), this.worldToCell(z), side);
  }

  /** Returns surface speed multiplier at `(x, z)`: 1.4x paved road, 1.2x dirt track, 0.7x forest, 1.0x open turf. */
  speedMultiplierAt(x: number, z: number): number {
    const f = this.flags[this.worldToCell(z) * this.n + this.worldToCell(x)]!;
    if ((f & CELL_ROAD) !== 0) return ECONOMY.roadSpeedMultiplier;
    if ((f & CELL_TRACK) !== 0) return ECONOMY.trackSpeedMultiplier;
    if ((f & CELL_FOREST) !== 0) return ECONOMY.forestSpeedMultiplier;
    return 1.0;
  }

  isPavedRoadAt(x: number, z: number): boolean {
    const f = this.flags[this.worldToCell(z) * this.n + this.worldToCell(x)]!;
    return (f & CELL_ROAD) !== 0;
  }

  isAnyRoadAt(x: number, z: number): boolean {
    const f = this.flags[this.worldToCell(z) * this.n + this.worldToCell(x)]!;
    return (f & (CELL_ROAD | CELL_TRACK)) !== 0;
  }

  isForestCellAt(x: number, z: number): boolean {
    const f = this.flags[this.worldToCell(z) * this.n + this.worldToCell(x)]!;
    return (f & CELL_FOREST) !== 0;
  }

  isWaterCellAt(x: number, z: number): boolean {
    const f = this.flags[this.worldToCell(z) * this.n + this.worldToCell(x)]!;
    return (f & CELL_WATER) !== 0;
  }

  /**
   * Finds nearest walkable cell within `maxRadiusCells` around `(gx, gz)`, minimizing Euclidean distance
   * (with optional bias toward `(preferGx, preferGz)` so blocked building targets snap to the side facing the unit!).
   */
  private findNearestWalkable(
    gx: number,
    gz: number,
    side: NavWalker,
    maxRadiusCells = 12,
    preferGx?: number,
    preferGz?: number,
  ): [number, number] | null {
    if (this.isWalkableCell(gx, gz, side)) return [gx, gz];
    let best: [number, number] | null = null;
    let bestScore = Infinity;
    let firstHitR = -1;
    for (let r = 1; r <= maxRadiusCells; r++) {
      if (firstHitR >= 0 && r > firstHitR + 1) break;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const nx = gx + dx;
          const nz = gz + dz;
          if (!this.isWalkableCell(nx, nz, side)) continue;
          if (firstHitR < 0) firstHitR = r;
          let score = dx * dx + dz * dz;
          if (preferGx !== undefined && preferGz !== undefined) {
            const pDx = nx - preferGx;
            const pDz = nz - preferGz;
            score += Math.hypot(pDx, pDz) * 0.28;
          }
          if (score < bestScore) {
            bestScore = score;
            best = [nx, nz];
          }
        }
      }
    }
    return best;
  }

  /** Returns the nearest walkable world coordinate to `(x, z)` (used to unstick units if a building is placed on top of them). */
  nearestWalkableWorld(
    x: number,
    z: number,
    side: NavWalker,
    preferX?: number,
    preferZ?: number,
    maxRadiusCells = 12,
  ): PathPoint | null {
    const cell = this.findNearestWalkable(
      this.worldToCell(x),
      this.worldToCell(z),
      side,
      maxRadiusCells,
      preferX !== undefined ? this.worldToCell(preferX) : undefined,
      preferZ !== undefined ? this.worldToCell(preferZ) : undefined,
    );
    if (!cell) return null;
    return { x: this.cellToWorld(cell[0]), z: this.cellToWorld(cell[1]) };
  }

  /**
   * Budget-capped A* search for live simulation ticks: if the global per-tick expansion budget
   * is exhausted (`remainingBudget() < minBudgetRequired`), returns `null` so the caller defers
   * replanning to the next tick instead of causing a frame stutter on mobile/iPad.
   */
  findPathBudgeted(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    side: NavWalker,
    maxExpansions = 16_000,
    minBudgetRequired = 400,
  ): PathPoint[] | null {
    if (this.tickBudget < minBudgetRequired) {
      this.deferredThisTick++;
      return null;
    }
    return this.findPath(startX, startZ, goalX, goalZ, side, Math.min(maxExpansions, this.tickBudget));
  }

  /**
   * Deterministic 8-directional A* pathfinder with road-speed weighting and gentle clearance bias
   * (centers paths through fords and gates so regiments never clip water or walls).
   */
  findPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    side: NavWalker,
    maxExpansions = 18_000,
  ): PathPoint[] {
    const startGx = this.worldToCell(startX);
    const startGz = this.worldToCell(startZ);
    const goalGx = this.worldToCell(goalX);
    const goalGz = this.worldToCell(goalZ);
    const sRaw = this.findNearestWalkable(startGx, startGz, side, 10, goalGx, goalGz);
    const gRaw = this.findNearestWalkable(goalGx, goalGz, side, 12, sRaw ? sRaw[0] : startGx, sRaw ? sRaw[1] : startGz);
    if (!sRaw || !gRaw) return [{ x: goalX, z: goalZ }];

    const [sx, sz] = sRaw;
    const [tx, tz] = gRaw;
    if (sx === tx && sz === tz) {
      return [{ x: this.cellToWorld(tx), z: this.cellToWorld(tz) }];
    }

    const n = this.n;
    this.searchGen++;
    if (this.searchGen >= 0xffff_fff0) {
      this.stamp.fill(0);
      this.closed.fill(0);
      this.searchGen = 1;
    }
    const gen = this.searchGen;

    const startIdx = sz * n + sx;
    const goalIdx = tz * n + tx;

    const gScore = this.gScore;
    const cameFrom = this.cameFrom;
    const stamp = this.stamp;
    const closed = this.closed;
    const heapIdx = this.heapIdx;
    const heapF = this.heapF;

    let heapSize = 0;
    const push = (idx: number, fVal: number): void => {
      let i = heapSize++;
      heapIdx[i] = idx;
      heapF[i] = fVal;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p]! <= fVal) break;
        heapIdx[i] = heapIdx[p]!;
        heapF[i] = heapF[p]!;
        heapIdx[p] = idx;
        heapF[p] = fVal;
        i = p;
      }
    };
    const pop = (): number => {
      const top = heapIdx[0]!;
      heapSize--;
      if (heapSize > 0) {
        const lastIdx = heapIdx[heapSize]!;
        const lastF = heapF[heapSize]!;
        let i = 0;
        while (true) {
          const l = (i << 1) + 1;
          const r = l + 1;
          let smallest = i;
          let smallF = lastF;
          if (l < heapSize && heapF[l]! < smallF) {
            smallest = l;
            smallF = heapF[l]!;
          }
          if (r < heapSize && heapF[r]! < smallF) {
            smallest = r;
          }
          if (smallest === i) break;
          heapIdx[i] = heapIdx[smallest]!;
          heapF[i] = heapF[smallest]!;
          i = smallest;
        }
        heapIdx[i] = lastIdx;
        heapF[i] = lastF;
      }
      return top;
    };

    const roadMinCost = 1.0 / ECONOMY.roadSpeedMultiplier;
    const heuristic = (gx: number, gz: number): number => {
      const dx = Math.abs(gx - tx);
      const dz = Math.abs(gz - tz);
      const mn = dx < dz ? dx : dz;
      const mx = dx > dz ? dx : dz;
      return (mx + 0.41421356 * mn) * roadMinCost;
    };

    stamp[startIdx] = gen;
    gScore[startIdx] = 0;
    cameFrom[startIdx] = -1;
    push(startIdx, heuristic(sx, sz));

    const dirs: readonly (readonly [number, number, number])[] = [
      [1, 0, 1.0],
      [-1, 0, 1.0],
      [0, 1, 1.0],
      [0, -1, 1.0],
      [1, 1, 1.41421356],
      [-1, 1, 1.41421356],
      [1, -1, 1.41421356],
      [-1, -1, 1.41421356],
    ];

    let bestIdx = startIdx;
    let bestH = heuristic(sx, sz);
    let expanded = 0;
    const effectiveLimit = this.tickBudget > 0 ? Math.min(maxExpansions, this.tickBudget) : maxExpansions;

    while (heapSize > 0 && expanded < effectiveLimit) {
      const cur = pop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      expanded++;

      if (cur === goalIdx) {
        bestIdx = goalIdx;
        break;
      }

      const cx = cur % n;
      const cz = (cur - cx) / n;
      const hCur = heuristic(cx, cz);
      if (hCur < bestH) {
        bestH = hCur;
        bestIdx = cur;
      }

      const curG = gScore[cur]!;
      for (let d = 0; d < 8; d++) {
        const [ox, oz, stepLen] = dirs[d]!;
        const nx = cx + ox;
        const nz = cz + oz;
        if (!this.isWalkableCell(nx, nz, side)) continue;
        // Prevent diagonal corner cutting through walls/water/buildings
        if (ox !== 0 && oz !== 0) {
          if (!this.isWalkableCell(cx + ox, cz, side) || !this.isWalkableCell(cx, cz + oz, side)) continue;
        }
        const nIdx = nz * n + nx;
        if (closed[nIdx] === gen) continue;

        const nf = this.flags[nIdx]!;
        let cellCost = 1.0;
        if ((nf & CELL_ROAD) !== 0) cellCost = 1.0 / ECONOMY.roadSpeedMultiplier;
        else if ((nf & CELL_TRACK) !== 0) cellCost = 1.0 / ECONOMY.trackSpeedMultiplier;
        else if ((nf & CELL_FOREST) !== 0) cellCost = 1.0 / ECONOMY.forestSpeedMultiplier;

        // 2-cell SHORE / wall clearance weighting (O(1) precomputed lookup keeps wide columns centered through 6 m fords & gates!)
        const clr = this.clearance[nIdx]!;
        if (clr <= 1) cellCost += 0.35;
        else if (clr === 2) cellCost += 0.12;

        // Over the wall by ladder or tower is slow: only worth it where there is no gate or breach near
        if ((nf & CELL_BLOCKED) !== 0) cellCost += 5;

        const tentativeG = curG + stepLen * cellCost;
        if (stamp[nIdx] !== gen || tentativeG < gScore[nIdx]!) {
          stamp[nIdx] = gen;
          gScore[nIdx] = tentativeG;
          cameFrom[nIdx] = cur;
          push(nIdx, tentativeG + heuristic(nx, nz));
        }
      }
    }

    this.expansionsThisTick += expanded;
    this.tickBudget = Math.max(0, this.tickBudget - expanded);

    // Reconstruct path & thin collinear redundant points while preserving every turn & crossing
    const rawCells: [number, number][] = [];
    let c = bestIdx;
    while (c !== -1 && c !== startIdx) {
      const gx = c % n;
      const gz = (c - gx) / n;
      rawCells.push([gx, gz]);
      c = cameFrom[c]!;
    }
    rawCells.reverse();

    if (rawCells.length === 0) {
      if (startIdx === goalIdx) {
        return [{ x: this.cellToWorld(tx), z: this.cellToWorld(tz) }];
      }
      // Blocked by a closed wall / river with no closer reachable cell on this side
      return [];
    }

    // Line-of-sight string pulling (preserves water/wall safety with 0.5 m step checks)
    const out: PathPoint[] = [];
    let anchorX = this.cellToWorld(sx);
    let anchorZ = this.cellToWorld(sz);
    let i = 0;
    while (i < rawCells.length) {
      let furthest = i;
      const maxLook = Math.min(rawCells.length - 1, i + 10);
      for (let j = maxLook; j > i; j--) {
        const wx = this.cellToWorld(rawCells[j]![0]);
        const wz = this.cellToWorld(rawCells[j]![1]);
        if (this.hasSafeClearLine(anchorX, anchorZ, wx, wz, side)) {
          furthest = j;
          break;
        }
      }
      const px = this.cellToWorld(rawCells[furthest]![0]);
      const pz = this.cellToWorld(rawCells[furthest]![1]);
      out.push({ x: px, z: pz });
      anchorX = px;
      anchorZ = pz;
      i = furthest + 1;
    }

    return out;
  }

  /** Checks line segment stays strictly inside walkable cells (never clips water or walls). */
  hasSafeClearLine(x0: number, z0: number, x1: number, z1: number, side: NavWalker): boolean {
    const dist = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(2, Math.ceil(dist / 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      if (
        !this.isWalkableAt(x, z, side) ||
        !this.isWalkableAt(x + 0.35, z, side) ||
        !this.isWalkableAt(x - 0.35, z, side) ||
        !this.isWalkableAt(x, z + 0.35, side) ||
        !this.isWalkableAt(x, z - 0.35, side)
      ) {
        return false;
      }
    }
    return true;
  }
}
