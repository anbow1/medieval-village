import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = new URL('../public/assets/marchland/soldiers/', import.meta.url);

interface Figure {
  bones?: string[];
  positions: number[];
  normals: number[];
  colours: number[];
  surface: number[];
  skin?: number[];
  weights?: number[];
  limbs?: number[];
  triangles: number[];
  mended?: boolean;
}

// The figures tools/assets/mend_figures.py has mended: thinning had torn them
describe('mended figures', () => {
  for (const name of ['swordsman', 'landsknecht', 'hussar_rider']) {
    it(`${name} is whole`, () => {
      const m = JSON.parse(readFileSync(new URL(`${name}.json`, DIR), 'utf8')) as Figure;
      const n = m.positions.length / 3;
      expect(m.mended).toBe(true);
      expect(m.normals.length).toBe(n * 3);
      expect(m.colours.length).toBe(n * 3);
      expect([...m.positions, ...m.normals, ...m.colours, ...m.surface].every(Number.isFinite)).toBe(true);
      expect(m.triangles.length % 3).toBe(0);
      expect(m.triangles.every((v) => Number.isInteger(v) && v >= 0 && v < n)).toBe(true);
      if (m.skin && m.weights && m.bones) {
        const bones = m.bones.length;
        expect(m.surface.length).toBe(n * 3);
        expect(m.skin.length).toBe(n * 4);
        expect(m.skin.every((b) => b >= 0 && b < bones)).toBe(true);
        for (let v = 0; v < n; v++) {
          const sum = m.weights.slice(v * 4, v * 4 + 4).reduce((a, b) => a + b, 0);
          if (Math.abs(sum - 1) > 0.01) throw new Error(`vertex ${v} hangs on ${sum} of its bones`);
        }
      } else {
        expect(m.surface.length).toBe(n * 2);
        expect(m.limbs?.length).toBe(n);
      }
    });
  }
});
