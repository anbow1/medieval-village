import type { Material } from 'three/webgpu';

// Flat things laid on the ground (the soft shade under houses, trees and men) must win the depth test against the
// ground they lie on. Which way that is depends on the depth buffer: High on WebGPU keeps it reversed (near = 1),
// and three r186 hands `polygonOffset` to the GPU as it stands, so the sign has to be turned by hand. One sign for
// all pushed the shade under the ground on every preset but High on WebGPU.

let reversedDepth = false;

/** Call once the renderer exists and before any ground decal is made. */
export function noteReversedDepth(reversed: boolean): void {
  reversedDepth = reversed;
}

/** Moves a decal's depth towards the camera by `steps`, whichever way the depth buffer runs. */
export function liftDecal<T extends Material>(material: T, steps = 2): T {
  material.polygonOffset = true;
  material.polygonOffsetFactor = reversedDepth ? steps : -steps;
  material.polygonOffsetUnits = reversedDepth ? steps : -steps;
  return material;
}
