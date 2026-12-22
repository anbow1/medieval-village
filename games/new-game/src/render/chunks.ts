import { type BufferGeometry, Color, InstancedMesh, type Material, Matrix4 } from 'three/webgpu';
import { markStaticInstances } from './instancing.ts';

/** Edge of one spatial cull chunk in metres (150 m keeps draw calls low while enabling view & CSM shadow frustum culling). */
export const CHUNK_M = 150;

export interface ScatterChunkInput {
  matrices: Matrix4[];
  colours?: Color[];
}

/** Buckets static instanced meshes into 150 m × 150 m chunks with accurate bounding spheres so off-screen chunks are culled. */
export function chunkedInstances(
  geometry: BufferGeometry,
  material: Material,
  scatter: ScatterChunkInput,
  name: string,
  shadows = true,
  receiveShadow = true,
  chunkM = CHUNK_M,
): InstancedMesh[] {
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < scatter.matrices.length; i++) {
    const m = scatter.matrices[i]!;
    const key = `${Math.floor(m.elements[12]! / chunkM)}:${Math.floor(m.elements[14]! / chunkM)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(i);
  }
  const meshes: InstancedMesh[] = [];
  for (const [key, list] of buckets) {
    const mesh = new InstancedMesh(geometry, material, list.length);
    mesh.name = `${name} ${key}`;
    for (let i = 0; i < list.length; i++) {
      const idx = list[i]!;
      mesh.setMatrixAt(i, scatter.matrices[idx]!);
      if (scatter.colours && scatter.colours[idx]) {
        mesh.setColorAt(i, scatter.colours[idx]!);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadows;
    mesh.receiveShadow = receiveShadow;
    mesh.computeBoundingSphere();
    meshes.push(markStaticInstances(mesh));
  }
  return meshes;
}
