// What lies past the map's edge: a wooded lowland and a ring of rolling hills that fade into the haze, so a low camera
// never sees where the world ends. The hills carry fields and woods of their own colour, and the woods have trees: the
// same billboards the map's far trees use, thousands of them in a few draw calls.

import {
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalNodeMaterial,
  PlaneGeometry,
  Quaternion,
  Sphere,
  Vector3,
  type Material,
  type Scene,
} from 'three/webgpu';
import { attribute, float, mix, positionWorld } from 'three/tsl';
import type { QualityPreset } from '../config.ts';
import { fbm2, noise2 } from '../core/noise.ts';
import { markStaticInstances } from './instancing.ts';
import { valueNoise2D } from './sky.ts';

const LOWLAND_Y_M = -18;
const HILL_RISE_M = 320;
const HILL_FAR_M = 640;
const HILL_MAX_M = 122;
const FIELD: readonly [number, number, number] = [0.105, 0.125, 0.05];
const STUBBLE: readonly [number, number, number] = [0.2, 0.17, 0.085];
const WOOD: readonly [number, number, number] = [0.034, 0.05, 0.022];

export interface HorizonTree {
  readonly geometry: BufferGeometry;
  readonly material: Material;
}

export interface HorizonHandles {
  readonly meshes: readonly Mesh[];
  /** Plants the hills' woods with the far-tree billboards, once those are loaded. */
  plant(trees: readonly HorizonTree[]): void;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** The hills' shape and cover, from the map's half size outwards. */
class HillField {
  readonly fromM: number;

  constructor(halfSizeM: number) {
    this.fromM = Math.max(450, halfSizeM * 1.42 + 24);
  }

  heightAt(x: number, z: number): number {
    const r = Math.hypot(x, z);
    const out = r - this.fromM;
    const inv = 1 / Math.max(1, r);
    // The crest line runs up and down with the bearing; the slopes have spurs and hollows of their own.
    const crest = HILL_MAX_M * (0.38 + 0.62 * (0.5 + 0.5 * fbm2(x * inv * 2.1 + 3.1, z * inv * 2.1 - 1.7, 3, 71)));
    const rise = smooth(-20, HILL_RISE_M, out) * (1 - 0.75 * smooth(HILL_RISE_M, HILL_FAR_M, out));
    const relief = fbm2(x * 0.0052, z * 0.0052, 3, 83) * 26 + noise2(x * 0.021, z * 0.021, 91) * 4;
    return -6 + crest * rise + relief * smooth(-10, 130, out);
  }

  /** 0 in the open, 1 in the woods. */
  woodAt(x: number, z: number): number {
    return smooth(-0.1, 0.16, fbm2(x * 0.0062 + 8.2, z * 0.0062 + 1.9, 3, 101) + 0.06);
  }
}

export function buildHorizon(
  scene: Scene,
  halfSizeM: number,
  quality: QualityPreset,
  disposableMats: Material[],
  disposableGeos: BufferGeometry[],
): HorizonHandles {
  const cheap = quality === 'minimal' || quality === 'veryLow';
  const field = new HillField(halfSizeM);

  // No specular: at this grazing angle the bright horizon mirrored in it turned the far land white.
  const material = new MeshPhysicalNodeMaterial({ roughness: 1, metalness: 0, specularIntensity: 0 });
  material.name = 'MarchlandHorizonHillsMat';
  const cover = attribute<'vec3'>('aCover', 'vec3');
  if (cheap) {
    material.colorNode = cover;
  } else {
    const xz = positionWorld.xz;
    const grain = valueNoise2D(xz.div(13)).mul(0.6).add(valueNoise2D(xz.div(47)).mul(0.4));
    material.colorNode = cover.mul(mix(float(0.62), float(1.38), grain));
  }
  disposableMats.push(material);

  const lowlandMat = new MeshPhysicalNodeMaterial({ color: 0x3b4a2c, roughness: 1, metalness: 0, specularIntensity: 0 });
  lowlandMat.name = 'MarchlandHorizonLowlandMat';
  disposableMats.push(lowlandMat);
  const lowlandGeo = new PlaneGeometry(2240, 2240);
  lowlandGeo.rotateX(-Math.PI / 2);
  disposableGeos.push(lowlandGeo);
  const lowland = new Mesh(lowlandGeo, lowlandMat);
  lowland.name = 'MarchlandHorizonLowland';
  lowland.position.y = LOWLAND_Y_M;
  scene.add(lowland);

  const around = cheap ? 96 : 216;
  const outward = cheap ? [0, 90, 200, 320, 460, 640] : [0, 36, 76, 118, 162, 206, 250, 292, 330, 380, 460, 640];
  const rings = outward.length;
  const positions = new Float32Array((around + 1) * rings * 3);
  const colours = new Float32Array((around + 1) * rings * 3);
  const indices: number[] = [];
  for (let i = 0; i <= around; i++) {
    const a = ((i % around) / around) * Math.PI * 2;
    for (let k = 0; k < rings; k++) {
      const r = field.fromM + outward[k]!;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      const o = (i * rings + k) * 3;
      positions[o] = x;
      positions[o + 1] = k === 0 ? LOWLAND_Y_M - 1 : field.heightAt(x, z);
      positions[o + 2] = z;
      const wood = field.woodAt(x, z);
      const dry = smooth(0.05, 0.3, noise2(x * 0.0091 - 3, z * 0.0091 + 6, 113)) * 0.7;
      for (let c = 0; c < 3; c++) {
        const open = FIELD[c]! + (STUBBLE[c]! - FIELD[c]!) * dry;
        colours[o + c] = open + (WOOD[c]! - open) * wood;
      }
      if (i < around && k < rings - 1) {
        const p = i * rings + k;
        indices.push(p, p + rings, p + 1, p + 1, p + rings, p + rings + 1);
      }
    }
  }
  const hillsGeo = new BufferGeometry();
  hillsGeo.setAttribute('position', new BufferAttribute(positions, 3));
  hillsGeo.setAttribute('aCover', new BufferAttribute(colours, 3));
  hillsGeo.setIndex(indices);
  hillsGeo.computeVertexNormals();
  disposableGeos.push(hillsGeo);
  const hills = new Mesh(hillsGeo, material);
  hills.name = 'MarchlandHorizonHills';
  scene.add(hills);

  for (const m of [lowland, hills]) {
    m.receiveShadow = false;
    m.castShadow = false;
  }

  const plant = (trees: readonly HorizonTree[]): void => {
    const wanted = quality === 'ultra' ? 11000 : quality === 'high' ? 7200 : quality === 'low' ? 3000 : 0;
    if (wanted === 0 || trees.length === 0) return;
    const sectors = 8;
    const buckets = new Map<number, Matrix4[]>();
    let seed = 9173;
    const rand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const pos = new Vector3();
    const size = new Vector3();
    const turn = new Quaternion();
    const up = new Vector3(0, 1, 0);
    for (let tries = 0, n = 0; tries < wanted * 4 && n < wanted; tries++) {
      const a = rand() * Math.PI * 2;
      const out = 24 + Math.sqrt(rand()) * (HILL_RISE_M + 20);
      const r = field.fromM + out;
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      const wood = field.woodAt(x, z);
      // Some lone trees and hedgerow clumps stand in the fields.
      if (wood < 0.45 && rand() > 0.05) continue;
      const s = 1.15 + rand() * 0.75;
      pos.set(x, field.heightAt(x, z) - 1.2, z);
      turn.setFromAxisAngle(up, Math.atan2(-x, -z) + (rand() - 0.5) * 0.5);
      size.set(s * (0.85 + rand() * 0.3), s, s);
      const kind = Math.min(trees.length - 1, noise2(x * 0.004, z * 0.004, 127) + (rand() - 0.5) * 0.5 > 0 ? 0 : 1);
      const key = Math.floor((a / (Math.PI * 2)) * sectors) * trees.length + kind;
      let list = buckets.get(key);
      if (!list) buckets.set(key, (list = []));
      list.push(new Matrix4().compose(pos, turn, size));
      n++;
    }
    for (const [key, matrices] of buckets) {
      const tree = trees[key % trees.length]!;
      const mesh = new InstancedMesh(tree.geometry, tree.material, matrices.length);
      mesh.name = `HorizonTrees_${key}`;
      const at = new Vector3();
      const mid = new Vector3();
      matrices.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mid.add(at.setFromMatrixPosition(m));
      });
      mid.divideScalar(matrices.length);
      let reach = 0;
      for (const m of matrices) reach = Math.max(reach, at.setFromMatrixPosition(m).distanceTo(mid));
      mesh.boundingSphere = new Sphere(mid, reach + 24);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      markStaticInstances(mesh);
      scene.add(mesh);
    }
  };

  return { meshes: [lowland, hills], plant };
}
