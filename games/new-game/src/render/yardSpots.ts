import type { BufferGeometry } from 'three/webgpu';

// Where goods waiting to be carried off can lie at a building's front without standing in what its model has there
// (barrels, racks, a cart, the later ages' engines and lamps). Pure arithmetic over the model's triangles, so it is
// tested without a renderer.

/** A spot on the plot in the building's own metres (x to the right of the door's way out, z out of the door). */
export interface YardSpot {
  x: number;
  z: number;
}

/** The size of a cell of the plan the model is marked on, m. */
const CELL_M = 0.2;
/** How far from the middle the plan reaches, m (a plot is under 12 m across). */
const REACH_M = 7;
const CELLS = Math.round((2 * REACH_M) / CELL_M);
/** Only what stands between these heights is in the way: not the paving, not the eaves, m. */
const LOW_M = 0.12;
const HIGH_M = 1.5;
/** Half the width a pile of goods needs, m. */
const NEED_M = 0.36;
/** The way from the door out, left free: half its width, m. */
const DOOR_LANE_M = 0.75;
/** The rows tried, the usual one first, m before the building's middle. */
const ROWS_Z = [4.4, 5.1, 3.7, 5.8];
/** Along a row: by the door first, then outwards on both sides, m. */
const ROW_X = [1.1, -1.1, 1.9, -1.9, 2.7, -2.7, 3.5, -3.5, 4.3, -4.3];

/** Up to `most` spots free of the model's own things, the usual row first. */
export function yardSpots(geometry: BufferGeometry | null, most: number): YardSpot[] {
  const taken = new Uint8Array(CELLS * CELLS);
  const position = geometry?.getAttribute('position');
  const index = geometry?.getIndex();
  const count = !position ? 0 : index ? index.count : position.count;
  for (let t = 0; t + 2 < count; t += 3) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = index ? index.getX(t + k) : t + k;
      x0 = Math.min(x0, position!.getX(v));
      x1 = Math.max(x1, position!.getX(v));
      y0 = Math.min(y0, position!.getY(v));
      y1 = Math.max(y1, position!.getY(v));
      z0 = Math.min(z0, position!.getZ(v));
      z1 = Math.max(z1, position!.getZ(v));
    }
    if (y1 < LOW_M || y0 > HIGH_M) continue;
    const c1 = Math.min(CELLS - 1, cell(x1));
    const r1 = Math.min(CELLS - 1, cell(z1));
    for (let r = Math.max(0, cell(z0)); r <= r1; r++) {
      for (let c = Math.max(0, cell(x0)); c <= c1; c++) taken[r * CELLS + c] = 1;
    }
  }
  const spots: YardSpot[] = [];
  for (const z of ROWS_Z) {
    for (const x of ROW_X) {
      if (spots.length >= most) return spots;
      if (Math.abs(x) >= DOOR_LANE_M && free(taken, x, z)) spots.push({ x, z });
    }
  }
  return spots;
}

function cell(m: number): number {
  return Math.floor((m + REACH_M) / CELL_M);
}

function free(taken: Uint8Array, x: number, z: number): boolean {
  for (let r = cell(z - NEED_M); r <= cell(z + NEED_M); r++) {
    for (let c = cell(x - NEED_M); c <= cell(x + NEED_M); c++) if (taken[r * CELLS + c]) return false;
  }
  return true;
}
