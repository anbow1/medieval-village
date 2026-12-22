import { BufferAttribute, type BufferGeometry } from 'three/webgpu';

// A far figure from a near one. A rider on the warhorse is eight to ten thousand triangles, and from the
// opening camera height (110 m) he is some thirty pixels tall: most of them are smaller than a pixel. The
// far figure keeps the near one's vertices (the same buffers on the GPU, with their bones, colours and
// surface) and only takes fewer of them: the vertices of each small cube of the body are drawn as one.

/** Which way a normal mostly points, 0–5: the two sides of a pole or a shield in one cube stay two sides, or it would vanish. */
function facing(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  if (ax >= ay && ax >= az) return x < 0 ? 0 : 1;
  if (ay >= az) return y < 0 ? 2 : 3;
  return z < 0 ? 4 : 5;
}

/**
 * The triangles of `g` with its vertices gathered in cubes of `cellM`: every vertex of a cube (that faces the
 * same way) becomes the one nearest their middle, and triangles that fall flat are left out.
 */
export function clusteredIndex(g: BufferGeometry, cellM: number): BufferAttribute {
  const position = g.getAttribute('position');
  const normal = g.getAttribute('normal');
  const n = position.count;
  const cubeOf = new Int32Array(n);
  const cubes = new Map<string, number>();
  const middle: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const side = normal ? facing(normal.getX(i), normal.getY(i), normal.getZ(i)) : 0;
    const key = `${Math.floor(x / cellM)},${Math.floor(y / cellM)},${Math.floor(z / cellM)},${side}`;
    let cube = cubes.get(key);
    if (cube === undefined) {
      cube = cubes.size;
      cubes.set(key, cube);
      middle.push(0, 0, 0, 0);
    }
    cubeOf[i] = cube;
    middle[cube * 4] = (middle[cube * 4] as number) + x;
    middle[cube * 4 + 1] = (middle[cube * 4 + 1] as number) + y;
    middle[cube * 4 + 2] = (middle[cube * 4 + 2] as number) + z;
    middle[cube * 4 + 3] = (middle[cube * 4 + 3] as number) + 1;
  }
  const chosen = new Int32Array(cubes.size).fill(-1);
  const best = new Float64Array(cubes.size).fill(Number.POSITIVE_INFINITY);
  for (let i = 0; i < n; i++) {
    const c = cubeOf[i] as number;
    const count = middle[c * 4 + 3] as number;
    const d =
      (position.getX(i) - (middle[c * 4] as number) / count) ** 2 +
      (position.getY(i) - (middle[c * 4 + 1] as number) / count) ** 2 +
      (position.getZ(i) - (middle[c * 4 + 2] as number) / count) ** 2;
    if (d < (best[c] as number)) {
      best[c] = d;
      chosen[c] = i;
    }
  }
  const from = g.index;
  const corners = from ? from.count : n;
  const out: number[] = [];
  const seen = new Set<string>();
  for (let t = 0; t + 2 < corners; t += 3) {
    const a = cubeOf[from ? from.getX(t) : t] as number;
    const b = cubeOf[from ? from.getX(t + 1) : t + 1] as number;
    const c = cubeOf[from ? from.getX(t + 2) : t + 2] as number;
    if (a === b || b === c || a === c) continue;
    // The same triangle again (two layers of cloth in one cube): once is enough. Turned to start at its least corner.
    const key = a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(chosen[a] as number, chosen[b] as number, chosen[c] as number);
  }
  return new BufferAttribute(n > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1);
}
