import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three/webgpu';
import { isHighOrUltra, QUALITY_PRESETS } from '../src/config.ts';
import { ViewCull } from '../src/render/viewCull.ts';
import {
  BUILDING_LOD_THRESHOLDS,
  PROP_LOD_THRESHOLDS,
  reachFarther,
  selectLodLevel,
  TREE_LOD_THRESHOLDS,
  UNIT_LOD_THRESHOLDS,
} from '../src/sim/lodMath.ts';

describe('selectLodLevel', () => {
  it('selects LOD0, LOD1, LOD2, and >100 m impostor cleanly for buildings and trees', () => {
    expect(selectLodLevel(10, 0, BUILDING_LOD_THRESHOLDS)).toBe(0);
    expect(selectLodLevel(40, 0, BUILDING_LOD_THRESHOLDS)).toBe(1);
    expect(selectLodLevel(80, 1, BUILDING_LOD_THRESHOLDS)).toBe(2);
    expect(selectLodLevel(112, 2, BUILDING_LOD_THRESHOLDS)).toBe(3);

    expect(selectLodLevel(10, 0, TREE_LOD_THRESHOLDS)).toBe(0);
    expect(selectLodLevel(110, 0, TREE_LOD_THRESHOLDS)).toBe(3);
  });

  it('applies hysteresis when stepping back closer so LODs do not pop', () => {
    // At 32 m building steps down 0 -> 1. Moving back to 30.5 m (inside 3 m hysteresis) stays at LOD1.
    expect(selectLodLevel(32.1, 0, BUILDING_LOD_THRESHOLDS)).toBe(1);
    expect(selectLodLevel(30.5, 1, BUILDING_LOD_THRESHOLDS)).toBe(1);
    // Crossing below 32 - 3 = 29 m returns cleanly to LOD0.
    expect(selectLodLevel(28.5, 1, BUILDING_LOD_THRESHOLDS)).toBe(0);

    // Same for impostor boundary at 105 m (hysteresis 3 m -> return to LOD2 below 102 m).
    expect(selectLodLevel(106, 2, BUILDING_LOD_THRESHOLDS)).toBe(3);
    expect(selectLodLevel(103.5, 3, BUILDING_LOD_THRESHOLDS)).toBe(3);
    expect(selectLodLevel(101.0, 3, BUILDING_LOD_THRESHOLDS)).toBe(2);
  });

  it('caps units and props without impostor at LOD2', () => {
    expect(selectLodLevel(200, 0, UNIT_LOD_THRESHOLDS)).toBe(2);
    expect(selectLodLevel(120, 0, PROP_LOD_THRESHOLDS)).toBe(2);
  });
});

describe('Ultra', () => {
  it('has everything High has, and keeps the full models farther off', () => {
    const { ultra, high } = QUALITY_PRESETS;
    expect(isHighOrUltra('ultra') && isHighOrUltra('high')).toBe(true);
    expect(isHighOrUltra('low')).toBe(false);
    expect(ultra.shadowCascades).toBe(high.shadowCascades);
    // A finer grain of shadow although it reaches farther
    expect(ultra.shadowMaxFarM / ultra.shadowMapSizePx).toBeLessThan(high.shadowMaxFarM / high.shadowMapSizePx);
    const trees = reachFarther(TREE_LOD_THRESHOLDS, ultra.detailReach);
    expect(selectLodLevel(110, 0, TREE_LOD_THRESHOLDS)).toBe(3);
    expect(selectLodLevel(110, 0, trees)).toBe(1);
    expect(reachFarther(PROP_LOD_THRESHOLDS, 2).impostorM).toBeUndefined();

    const reach = (times: number): number => {
      const cull = new ViewCull();
      cull.set(new PerspectiveCamera(44, 16 / 9, 0.1, 1000), 1080, 0, false, times);
      return Math.sqrt(cull.smallFromSq(0.15, 1.4));
    };
    expect(reach(high.detailReach) * ultra.detailReach).toBeCloseTo(reach(ultra.detailReach), 6);
  });
});
