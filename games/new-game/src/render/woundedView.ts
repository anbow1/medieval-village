// The wounded on straw pallets before the chapel, or before the Keep where there is none (sim/wounded.ts).
// One instanced draw call for them all; there are none to draw most of the time.

import { MeshStandardNodeMaterial, type Box3, type BufferGeometry, type Scene } from 'three/webgpu';
import type { BuildingEntity, SimWorldState } from '../sim/types.ts';
import { infirmaryOf } from '../sim/wounded.ts';
import { Joiner, Pieces } from './siegeGear.ts';

const CAP = 72;
/** Shown for one side; more lie indoors. */
const SHOWN = 20;
const ROW = 6;

const STRAW = [0.42, 0.3, 0.12] as const;
const WOOL = [0.2, 0.165, 0.13] as const;
const LINEN = [0.62, 0.58, 0.5] as const;
const SKIN = [0.46, 0.27, 0.18] as const;

/** A man under a blanket, his head bandaged, feet towards +Z. */
function palletGeometry(): BufferGeometry {
  const j = new Joiner();
  j.beam(0.78, 0.13, 1.95, 0, 0.07, 0, STRAW);
  j.beam(0.62, 0.1, 0.32, 0, 0.17, -0.78, LINEN);
  j.lump(0.27, 0.17, 0.44, 0, 0.2, -0.2, WOOL);
  j.lump(0.22, 0.13, 0.55, 0, 0.17, 0.42, WOOL);
  j.lump(0.2, 0.15, 0.1, 0, 0.2, 0.86, WOOL);
  j.lump(0.105, 0.115, 0.13, 0, 0.31, -0.74, SKIN);
  j.lump(0.112, 0.1, 0.09, 0, 0.335, -0.82, LINEN);
  j.beam(0.5, 0.035, 0.2, 0, 0.345, -0.42, LINEN);
  return j.build();
}

export interface WoundedView {
  readonly sync: (state: SimWorldState) => void;
  readonly dispose: () => void;
}

export function createWoundedView(scene: Scene, boxOf: (b: BuildingEntity) => Box3, heightAt: (x: number, z: number) => number): WoundedView {
  const mat = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  mat.name = 'MarchlandWoundedMat';
  const pallets = new Pieces(scene, 'WoundedPallets', palletGeometry(), mat, CAP);
  return {
    sync(state) {
      pallets.begin();
      for (const s of state.sides) {
        const n = Math.min(SHOWN, s.wounded?.length ?? 0);
        const b = n > 0 ? infirmaryOf(state, s.side) : null;
        if (!b) continue;
        // Rows on both sides of the way to the door
        const front = boxOf(b).max.z + 1.9;
        const [sin, cos] = [Math.sin(b.yawRad), Math.cos(b.yawRad)];
        for (let i = 0; i < n; i++) {
          const col = i % ROW;
          const lx = (col % 2 === 0 ? 1 : -1) * (1.5 + Math.floor(col / 2) * 1.05);
          const lz = front + Math.floor(i / ROW) * 2.5 + ((i * 0.618) % 1) * 0.25;
          const [x, z] = [b.x + lx * cos + lz * sin, b.z - lx * sin + lz * cos];
          pallets.put(x, heightAt(x, z), z, b.yawRad + (((i * 0.381) % 1) - 0.5) * 0.22, 0);
        }
      }
      pallets.commit();
    },
    dispose() {
      scene.remove(pallets.mesh);
      pallets.mesh.geometry.dispose();
      pallets.mesh.dispose();
      mat.dispose();
    },
  };
}
