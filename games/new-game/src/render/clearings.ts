// Dynamic scatter clearing (Marchland clearings.ts): hides undergrowth bushes & ferns under newly placed
// buildings, roads, walls, and ploughed farm strips (and restores them cleanly if the building is demolished).

import { type InstancedMesh, Matrix4 } from 'three/webgpu';
import { BUILDING_DEFS } from '../config.ts';
import { computeBuildingStripTransform } from '../sim/economy.ts';
import type { SimWorldState } from '../sim/types.ts';

interface TrackedScatter {
  readonly mesh: InstancedMesh;
  readonly reachM: number;
  readonly original: Float32Array;
  readonly hidden: Uint8Array;
}

const ZERO_MAT = new Matrix4().makeScale(0, 0, 0);

export class DynamicClearings {
  private readonly scatters: TrackedScatter[] = [];
  private lastSignature = '';

  add(mesh: InstancedMesh, reachM: number): void {
    const original = (mesh.instanceMatrix.array as Float32Array).slice(0, mesh.count * 16);
    this.scatters.push({ mesh, reachM, original, hidden: new Uint8Array(mesh.count) });
  }

  sync(state: SimWorldState): void {
    if (this.scatters.length === 0) return;
    let stripSig = 0;
    for (const b of state.buildings) {
      stripSig += b.strips.length;
    }
    const sig = `${state.visualRevision}|${state.buildings.length}|${state.roads.length}|${state.walls.length}|${stripSig}`;
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    for (const sc of this.scatters) {
      let dirty = false;
      const arr = sc.mesh.instanceMatrix.array as Float32Array;
      for (let i = 0; i < sc.hidden.length; i++) {
        const x = sc.original[i * 16 + 12]!;
        const z = sc.original[i * 16 + 14]!;
        let clear = false;

        // 1. Buildings + farm/vineyard strips
        for (const b of state.buildings) {
          if (b.hp <= 0) continue;
          const rad = BUILDING_DEFS[b.type].radiusM + sc.reachM + 1.4;
          if (Math.hypot(x - b.x, z - b.z) < rad) {
            clear = true;
            break;
          }
          if (b.strips.length > 0 && Math.hypot(x - b.x, z - b.z) < 42) {
            const sin = Math.sin(b.yawRad);
            const cos = Math.cos(b.yawRad);
            for (let si = 0; si < b.strips.length; si++) {
              const tr = computeBuildingStripTransform(b, si);
              const dx = x - tr.cx;
              const dz = z - tr.cz;
              const along = Math.abs(dx * sin + dz * cos);
              const across = Math.abs(dx * cos - dz * sin);
              if (along < 4.5 + sc.reachM && across < 8.5 + sc.reachM) {
                clear = true;
                break;
              }
            }
            if (clear) break;
          }
        }

        // 2. Paved roads & dirt tracks
        if (!clear) {
          for (const rd of state.roads) {
            if (rd.planned) continue;
            const vx = rd.x1 - rd.x0;
            const vz = rd.z1 - rd.z0;
            const lenSq = vx * vx + vz * vz;
            const t = lenSq > 1e-4 ? Math.max(0, Math.min(1, ((x - rd.x0) * vx + (z - rd.z0) * vz) / lenSq)) : 0;
            const px = rd.x0 + vx * t;
            const pz = rd.z0 + vz * t;
            const roadHalf = rd.track ? 1.65 : 2.6;
            if (Math.hypot(x - px, z - pz) < roadHalf + sc.reachM) {
              clear = true;
              break;
            }
          }
        }

        // 3. Walls
        if (!clear) {
          for (const w of state.walls) {
            if (w.destroyed) continue;
            if (Math.hypot(x - w.x, z - w.z) < 2.5 + sc.reachM) {
              clear = true;
              break;
            }
          }
        }

        const wasHidden = sc.hidden[i] === 1;
        if (wasHidden === clear) continue;
        sc.hidden[i] = clear ? 1 : 0;
        if (clear) {
          arr.set(ZERO_MAT.elements, i * 16);
        } else {
          arr.set(sc.original.subarray(i * 16, i * 16 + 16), i * 16);
        }
        dirty = true;
      }
      if (dirty) sc.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
