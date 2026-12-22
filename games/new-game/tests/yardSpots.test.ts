import { BoxGeometry, BufferGeometry, PlaneGeometry } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { yardSpots } from '../src/render/yardSpots.ts';

const nothing = new BufferGeometry().setFromPoints([]);

describe('the places for goods before a building', () => {
  it('fills the usual row first where nothing is in the way, clear of the door', () => {
    const spots = yardSpots(nothing, 6);
    expect(spots).toHaveLength(6);
    expect(spots.every((s) => s.z === 4.4)).toBe(true);
    expect(spots.every((s) => Math.abs(s.x) >= 0.75)).toBe(true);
    expect(spots[0]).toEqual({ x: 1.1, z: 4.4 });
  });

  it('goes round what stands in the yard, but not round paving or eaves', () => {
    const cart = new BoxGeometry(2, 1, 1).translate(1.9, 0.5, 4.4);
    for (const s of yardSpots(cart, 6)) expect(Math.abs(s.x - 1.9) >= 1.3 || Math.abs(s.z - 4.4) >= 0.6).toBe(true);
    const paving = new PlaneGeometry(10, 10).rotateX(-Math.PI / 2).translate(0, 0.05, 3);
    const eaves = new BoxGeometry(10, 0.3, 4).translate(0, 3, 4);
    expect(yardSpots(paving, 6)).toEqual(yardSpots(nothing, 6));
    expect(yardSpots(eaves, 6)).toEqual(yardSpots(nothing, 6));
  });

  it('gives fewer places when the yard is full', () => {
    expect(yardSpots(new BoxGeometry(12, 1, 12).translate(0, 0.5, 3), 6)).toHaveLength(0);
  });
});
