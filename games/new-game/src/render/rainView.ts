// Falling rain: streaks in a box that travels with the camera, drawn in one call and moved wholly by the shader.
//
// Each drop has its own place in the world and falls through it; the box only wraps it round, so the rain stays put
// while the camera pans. How many drops show grows with the rain, and none are drawn when the sky is dry.

import { BufferAttribute, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial, DoubleSide, type Scene } from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  cameraWorldMatrix,
  cross,
  float,
  fract,
  length,
  max,
  normalize,
  smoothstep,
  uv,
  varying,
  vec3,
  vec4,
} from 'three/tsl';
import type { PhysicalSkyUniforms } from './sky.ts';

/** The box about the point the camera looks through, metres. */
const BOX = [76, 52, 76] as const;
const AHEAD_M = 34;
const FALL_MS = 21;
const WIND = [2.6, 1.1] as const;

export interface RainView {
  readonly set: (rain: number) => void;
  readonly dispose: () => void;
}

export function createRainView(scene: Scene, u: PhysicalSkyUniforms, drops: number): RainView {
  const geo = new InstancedBufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const seeds = new Float32Array(drops * 4);
  // Evenly strewn without clumps (the golden ratio's kin in four dimensions)
  for (let i = 0; i < drops; i++) {
    for (let k = 0; k < 4; k++) seeds[i * 4 + k] = (0.5 + (i + 1) * [0.8566748838545, 0.733891856627, 0.6287067210378, 0.5385972572236][k]!) % 1;
  }
  geo.setAttribute('aDrop', new InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = 1;

  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false });
  mat.name = 'MarchlandRain';
  const drop = attribute('aDrop', 'vec4');
  const box = vec3(...BOX);
  const centre = cameraPosition.add(cameraWorldMatrix.mul(vec4(0, 0, -AHEAD_M, 0)).xyz);
  const pace = drop.w.mul(0.3).add(0.85);
  const drift = vec3(WIND[0], -FALL_MS, WIND[1]).mul(u.uWaterTimeS).mul(pace);
  const inBox = fract(drop.xyz.add(drift.sub(centre).div(box))).sub(0.5);
  const at = centre.add(inBox.mul(box));
  const fall = normalize(vec3(WIND[0], -FALL_MS, WIND[1]));
  const toEye = at.sub(cameraPosition);
  const eyeM = max(length(toEye), float(0.5));
  const side = normalize(cross(fall, toEye));
  // Never thinner than about a pixel, or the far drops would flicker
  const wide = max(float(0.014), eyeM.mul(0.00085));
  const long = drop.w.mul(0.7).add(0.9);
  mat.positionNode = at.add(side.mul(uv().x.sub(0.5)).mul(wide)).add(fall.mul(uv().y.sub(0.5)).mul(long));
  // Fades out near the eye and at the walls of the box
  const edge = max(max(inBox.x.abs(), inBox.y.abs()), inBox.z.abs());
  const seen = varying(
    smoothstep(float(3), float(9), eyeM).mul(float(1).sub(smoothstep(float(0.4), float(0.5), edge))).mul(u.uRain),
    'vRainSeen',
  );
  const ends = uv().y.mul(float(1).sub(uv().y)).mul(4);
  mat.colorNode = u.uHorizonColor.mul(1.25).add(vec3(0.05));
  mat.opacityNode = seen.mul(ends).mul(0.34);

  const mesh = new Mesh(geo, mat);
  mesh.name = 'Rain';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 9;
  scene.add(mesh);

  return {
    set(rain) {
      // The one drop kept while dry has no opacity; it is there so that the shader is built at load
      geo.instanceCount = Math.max(1, Math.round(drops * Math.min(1, rain * 1.1)));
    },
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}
