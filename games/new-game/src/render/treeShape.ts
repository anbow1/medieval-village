// Every tree a little different, for free.
//
// The forest has one model per species. Rather than drawing three models of each (three times the draw calls), a tree's
// own matrix makes it broad, ordinary or tall and slim and leans it, and the vertex shader pushes its crown about with
// waves fixed to the ground it stands on, so no two crowns share an outline. Trunk and leaves take the same push and
// stay together. Everything follows from where the tree stands: nothing is stored and nothing touches the simulation.

import { Matrix4 } from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { positionGeometry, sin, smoothstep, vec3, float } from 'three/tsl';

export type TreeKind = 'oak' | 'pine' | 'birch';

interface Habit {
  /** Width and height of the three shapes a species grows in. */
  readonly shapes: readonly (readonly [width: number, height: number])[];
  /** How far a trunk may lean (rad). */
  readonly leanRad: number;
}

const HABITS: Readonly<Record<TreeKind, Habit>> = {
  oak: { shapes: [[1.16, 0.88], [1, 1], [0.86, 1.12]], leanRad: 0.075 },
  pine: { shapes: [[1.14, 0.9], [0.98, 1.02], [0.8, 1.18]], leanRad: 0.035 },
  birch: { shapes: [[1.12, 0.92], [0.98, 1.02], [0.84, 1.14]], leanRad: 0.09 },
};

/** How far the crown is pushed from the model's own shape (m), and between which heights of the model it sets in. */
const PUSH_M = 0.5;
const PUSH_FROM_M = 1.4;
const PUSH_FULL_M = 6.5;

const hash = (x: number, z: number, salt: number): number => {
  const h = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return h - Math.floor(h);
};

export interface TreeShape {
  readonly width: number;
  readonly height: number;
  readonly leanX: number;
  readonly leanZ: number;
}

/** The shape of the tree standing at (x, z). */
export function treeShapeAt(kind: TreeKind, x: number, z: number): TreeShape {
  const habit = HABITS[kind];
  const [w, h] = habit.shapes[Math.min(2, Math.floor(hash(x, z, 1) * 3))]!;
  const towards = hash(x, z, 2) * Math.PI * 2;
  // Most stand nearly straight, a few lean
  const lean = habit.leanRad * hash(x, z, 3) ** 1.6;
  return {
    width: w * (0.95 + hash(x, z, 4) * 0.1),
    height: h * (0.95 + hash(x, z, 5) * 0.1),
    leanX: Math.cos(towards) * lean,
    leanZ: Math.sin(towards) * lean,
  };
}

/** The matrix of a tree at (x, y, z), turned by `yawRad` and grown to `scale`. */
export function treeMatrix(shape: TreeShape, x: number, y: number, z: number, yawRad: number, scale: number): Matrix4 {
  const [w, h] = [shape.width * scale, shape.height * scale];
  const [c, s] = [Math.cos(yawRad), Math.sin(yawRad)];
  // Leaning shears the trunk rather than turning the whole tree: the foot stays flat on the ground
  return new Matrix4().set(
    c * w, shape.leanX * h, s * w, x,
    0, h, 0, y,
    -s * w, shape.leanZ * h, c * w, z,
    0, 0, 0, 1,
  );
}

/** The push on a vertex already placed in the world (`placed`), for the trunk's and the leaves' materials alike. */
export function treePushNode(placed: Node<'vec3'>): Node<'vec3'> {
  const grown = smoothstep(float(PUSH_FROM_M), float(PUSH_FULL_M), positionGeometry.y).mul(PUSH_M);
  const a = sin(placed.x.mul(0.61).add(placed.y.mul(0.42)).add(placed.z.mul(0.23)));
  const b = sin(placed.z.mul(0.57).sub(placed.y.mul(0.37)).add(placed.x.mul(0.19)).add(1.7));
  const c = sin(placed.x.mul(0.47).sub(placed.z.mul(0.53)).add(0.6));
  return vec3(a, c.mul(0.7), b).mul(grown);
}
