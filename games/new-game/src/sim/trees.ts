// Pure-TS Live Forest Felling, Regrowth & 12 m Clearing Cell Manager (zero three.js).
// Rules (docs/GAMEPLAY.md & BRIEF.md F07):
//   - Woodcutter fells nearest mature tree <= 48 m (8 s chop -> 8 timber) and plants a sapling (600 s regrowth).
//   - Forester accelerates nearby sapling growth (2x within 42 m) and replants bare stumps.
//   - Clearing > 50% of original trees inside a 12 m cell removes forest slow/cover & unlocks building!

import { ECONOMY, WORLD } from '../config.ts';
import type { BuildingEntity, TreeEntity } from './types.ts';

const CELL_M = ECONOMY.forestCellSizeM; // 12 m

export class ForestGrid {
  private readonly gridN: number;
  private readonly halfSizeM: number;
  private readonly initialCount: Uint16Array;
  private readonly matureCount: Uint16Array;
  /** 12 m spatial cell index of trees for O(1)-area woodcutter lookups (eliminates full-map linear scans). */
  private readonly cellBuckets: TreeEntity[][];

  constructor(trees: readonly TreeEntity[], worldSizeM: number = WORLD.sizeM) {
    this.gridN = Math.ceil(worldSizeM / CELL_M);
    this.halfSizeM = worldSizeM * 0.5;
    const totalCells = this.gridN * this.gridN;
    this.initialCount = new Uint16Array(totalCells);
    this.matureCount = new Uint16Array(totalCells);
    this.cellBuckets = Array.from({ length: totalCells }, () => []);
    this.rebuild(trees);
  }

  private cellCoord(v: number): number {
    return Math.max(0, Math.min(this.gridN - 1, Math.floor((v + this.halfSizeM) / CELL_M)));
  }

  private cellIndex(x: number, z: number): number {
    return this.cellCoord(z) * this.gridN + this.cellCoord(x);
  }

  rebuild(trees: readonly TreeEntity[]): void {
    this.initialCount.fill(0);
    this.matureCount.fill(0);
    for (let i = 0; i < this.cellBuckets.length; i++) this.cellBuckets[i]!.length = 0;
    for (const t of trees) {
      const idx = this.cellIndex(t.x, t.z);
      this.initialCount[idx]!++;
      if (t.state === 'mature') this.matureCount[idx]!++;
      this.cellBuckets[idx]!.push(t);
    }
  }

  refreshMatureCounts(trees: readonly TreeEntity[]): void {
    this.matureCount.fill(0);
    for (const t of trees) {
      if (t.state === 'mature') {
        const idx = this.cellIndex(t.x, t.z);
        this.matureCount[idx]!++;
      }
    }
  }

  /**
   * True if `(x, z)` still has active forest cover (> 0 mature trees and >= 50% of original trees standing).
   * Once > 50% of trees in the 12 m cell are felled, forest slow/cover disappears and building is allowed!
   */
  isForestAt(x: number, z: number): boolean {
    const idx = this.cellIndex(x, z);
    const init = this.initialCount[idx]!;
    if (init === 0) return false;
    const cur = this.matureCount[idx]!;
    return cur > 0 && cur * 2 >= init;
  }

  /**
   * Nearest mature tree within `maxDistM` of `(x, z)`, querying only intersecting 12 m spatial cells.
   * When `nowS` is provided and `ignoreReserved` is true, reservations whose `reservedUntilS` has lapsed are reusable!
   */
  nearestMatureTree(
    _trees: readonly TreeEntity[],
    x: number,
    z: number,
    maxDistM: number,
    ignoreReserved = false,
    nowS?: number,
  ): TreeEntity | null {
    let best: TreeEntity | null = null;
    let bestSq = maxDistM * maxDistM;
    const gx0 = this.cellCoord(x - maxDistM);
    const gx1 = this.cellCoord(x + maxDistM);
    const gz0 = this.cellCoord(z - maxDistM);
    const gz1 = this.cellCoord(z + maxDistM);
    const n = this.gridN;

    for (let gz = gz0; gz <= gz1; gz++) {
      const row = gz * n;
      for (let gx = gx0; gx <= gx1; gx++) {
        const idx = row + gx;
        if (this.matureCount[idx] === 0) continue;
        const bucket = this.cellBuckets[idx]!;
        for (let k = 0; k < bucket.length; k++) {
          const t = bucket[k]!;
          if (t.state !== 'mature') continue;
          if (ignoreReserved && t.reservedByCitizenId !== null) {
            if (nowS !== undefined && t.reservedUntilS !== undefined && nowS >= t.reservedUntilS) {
              t.reservedByCitizenId = null;
              t.reservedUntilS = undefined;
            } else {
              continue;
            }
          }
          const dx = t.x - x;
          const dz = t.z - z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestSq) {
            bestSq = dSq;
            best = t;
          }
        }
      }
    }
    return best;
  }

  /** Releases any tree reservations held by a citizen (on role switch, conscription, flee, or hut demolition). */
  releaseCitizenReservation(trees: readonly TreeEntity[], citizenId: number): void {
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i]!;
      if (t.reservedByCitizenId === citizenId) {
        t.reservedByCitizenId = null;
        t.reservedUntilS = undefined;
      }
    }
  }

  /**
   * Sweeps all tree reservations and expires any whose owner is no longer an active woodcutter
   * or whose `reservedUntilS` timestamp has elapsed. Returns the number of cleared reservations.
   */
  pruneExpiredReservations(
    trees: readonly TreeEntity[],
    activeWoodcutterIds: ReadonlySet<number>,
    nowS: number,
  ): number {
    let cleared = 0;
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i]!;
      if (t.reservedByCitizenId === null) continue;
      const ownerGone = !activeWoodcutterIds.has(t.reservedByCitizenId);
      const expired = t.reservedUntilS === undefined || nowS >= t.reservedUntilS;
      if (ownerGone || expired) {
        t.reservedByCitizenId = null;
        t.reservedUntilS = undefined;
        cleared++;
      }
    }
    return cleared;
  }

  /** Fells a mature tree into a newly planted sapling (1 sapling planted per felled tree) and updates clearing cell. */
  fellTree(tree: TreeEntity): boolean {
    if (tree.state !== 'mature') return false;
    tree.state = 'sapling';
    tree.regrowTimerS = ECONOMY.saplingRegrowS;
    tree.reservedByCitizenId = null;
    tree.reservedUntilS = undefined;
    const idx = this.cellIndex(tree.x, tree.z);
    if (this.matureCount[idx]! > 0) this.matureCount[idx]!--;
    return true;
  }

  /** Advances sapling regrowth (scaled radius & regrowth speed by Forester's Hut level). Returns true if any tree matured. */
  stepRegrowth(trees: readonly TreeEntity[], buildings: readonly BuildingEntity[], dtS: number): boolean {
    const foresters: { x: number; z: number; radSq: number; regrowMul: number }[] = [];
    for (const b of buildings) {
      if (b.type === 'forester' && b.buildProgress >= 1 && !b.paused && b.hp > 0) {
        const idx = Math.max(0, Math.min(4, b.level - 1));
        const r = ECONOMY.foresterRadiusByLevel[idx]!;
        foresters.push({
          x: b.x,
          z: b.z,
          radSq: r * r,
          regrowMul: ECONOMY.foresterRegrowMulByLevel[idx]!,
        });
      }
    }

    let changed = false;
    for (const t of trees) {
      if (t.state === 'stump') {
        // Forester automatically plants saplings at bare stumps within its level-scaled radius
        for (const f of foresters) {
          const dx = t.x - f.x;
          const dz = t.z - f.z;
          if (dx * dx + dz * dz <= f.radSq) {
            t.state = 'sapling';
            t.regrowTimerS = ECONOMY.saplingRegrowS;
            changed = true;
            break;
          }
        }
        continue;
      }
      if (t.state !== 'sapling') continue;

      let speed = 1.0;
      for (const f of foresters) {
        const dx = t.x - f.x;
        const dz = t.z - f.z;
        if (dx * dx + dz * dz <= f.radSq && f.regrowMul > speed) {
          speed = f.regrowMul;
        }
      }
      t.regrowTimerS -= dtS * speed;
      if (t.regrowTimerS <= 0) {
        t.state = 'mature';
        t.regrowTimerS = 0;
        const idx = this.cellIndex(t.x, t.z);
        this.matureCount[idx]!++;
        changed = true;
      }
    }
    return changed;
  }
}
