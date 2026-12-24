// Houses on fire (sim/fire.ts): tongues of flame on the roof and at the walls, and their glow on the ground.
//
// Two crossed cards per tongue, all of them one instanced draw call; the flame is a scrolling noise cut to a point by
// the shader. The glow is a soft decal, not a light, so nothing in the town has to be lit anew.

import {
  AdditiveBlending,
  Box3,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  Vector3,
  type Scene,
} from 'three/webgpu';
import { abs, attribute, dot, float, length, mix, normalFlat, positionViewDirection, pow, smoothstep, texture, uniform, uv, vec2, vec3 } from 'three/tsl';
import type { BuildingEntity, SimWorldState } from '../sim/types.ts';
import { liftDecal } from './decals.ts';
import { markStaticInstances } from './instancing.ts';

const FLAME_CAP = 160;
const GLOW_CAP = 24;
/** Tongues on one house at full blaze. */
const TONGUES = 14;

/** Tiling value noise in the red channel, three octaves. */
function noiseTexture(size = 64): DataTexture {
  const hash = (x: number, y: number, s: number): number => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const octave = (u: number, v: number, p: number, s: number): number => {
    const [fx, fy] = [u * p, v * p];
    const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
    const [tx, ty] = [fx - ix, fy - iy].map((t) => t * t * (3 - 2 * t)) as [number, number];
    const at = (x: number, y: number): number => hash(x % p, y % p, s);
    return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size];
      const n = octave(u, v, 4, 1) * 0.52 + octave(u, v, 8, 2) * 0.3 + octave(u, v, 16, 3) * 0.18;
      data.fill(Math.round(n * 255), (y * size + x) * 4, (y * size + x) * 4 + 4);
    }
  }
  const tex = new DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Two upright cards crossed at a right angle, 1 m wide and high, standing on the origin. */
function crossedCards(): BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  for (const [cx, cz] of [[0.5, 0], [0, 0.5]] as const) {
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]] as const) {
      pos.push(cx * s, t, cz * s);
      uvs.push(s * 0.5 + 0.5, t);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  return geo;
}

export interface FireView {
  readonly sync: (state: SimWorldState) => void;
  readonly dispose: () => void;
}

const POS = new Vector3();
const TURN = new Quaternion();
const SIZE = new Vector3();
const MAT = new Matrix4();
const UP = new Vector3(0, 1, 0);

/** `boxOf` is the box about a building's walls and roof in its own frame, `floorOf` the height it stands at. */
export function createFireView(scene: Scene, boxOf: (b: BuildingEntity) => Box3, floorOf: (b: BuildingEntity) => number): FireView {
  const noise = noiseTexture();
  const uTime = uniform(0);

  const flameMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false });
  flameMat.name = 'MarchlandFlames';
  const heat = attribute('aHeat', 'vec2');
  const across = uv().x.sub(0.5).mul(2);
  const up = uv().y;
  const at = vec2(uv().x.mul(0.42).add(heat.y), up.mul(0.5).add(heat.y.mul(3.7)));
  const sway = texture(noise, at.mul(0.6).sub(vec2(0, uTime.mul(0.35)))).r.sub(0.5).mul(up).mul(0.9);
  const lick = texture(noise, at.sub(vec2(sway.mul(-0.2), uTime.mul(0.95)))).r;
  // A body rounded at the foot that narrows to a point, eaten away by the noise from the tip down
  const girth = float(1.02).sub(up.mul(0.72)).mul(smoothstep(float(-0.22), float(0.24), up));
  const body = float(1).sub(pow(abs(across.add(sway)).div(girth), float(1.7)));
  const flame = body.mul(0.9).sub(up.mul(1.05)).add(lick.mul(2.1)).sub(0.8);
  const shape = smoothstep(float(0), float(0.3), flame).mul(smoothstep(float(0), float(0.24), up)).mul(smoothstep(float(0), float(0.12), body));
  const core = smoothstep(float(0.15), float(0.95), flame);
  flameMat.colorNode = mix(vec3(0.9, 0.13, 0.012), vec3(1.0, 0.56, 0.1), core).mul(core.mul(1.25).add(0.8));
  // A card seen from its edge would be a bright line
  const turned = smoothstep(float(0.12), float(0.5), abs(dot(normalFlat, positionViewDirection)));
  flameMat.opacityNode = shape.mul(core.mul(0.35).add(0.6)).mul(smoothstep(float(0), float(0.12), heat.x)).mul(turned);

  const flameGeo = crossedCards();
  const heats = new InstancedBufferAttribute(new Float32Array(FLAME_CAP * 2), 2);
  heats.setUsage(DynamicDrawUsage);
  flameGeo.setAttribute('aHeat', heats);
  const flames = new InstancedMesh(flameGeo, flameMat, FLAME_CAP);
  flames.name = 'BurningHouses';
  flames.renderOrder = 7;

  const glowMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending, fog: true });
  glowMat.name = 'MarchlandFireGlow';
  liftDecal(glowMat);
  const fall = float(1).sub(smoothstep(float(0.25), float(1), length(uv().mul(2).sub(1))));
  glowMat.colorNode = vec3(1.0, 0.36, 0.09);
  glowMat.opacityNode = fall.mul(fall).mul(0.3).mul(texture(noise, vec2(uTime.mul(0.7), 0.5)).r.add(0.45));
  const glowGeo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const glows = new InstancedMesh(glowGeo, glowMat, GLOW_CAP);
  glows.name = 'FireGlow';
  glows.renderOrder = 3;

  for (const m of [flames, glows]) {
    m.castShadow = false;
    m.receiveShadow = false;
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(DynamicDrawUsage);
    markStaticInstances(m);
    // One of no size from the start, so that the shader is ready before the first fire
    m.setMatrixAt(0, new Matrix4().makeScale(0, 0, 0));
    m.count = 1;
    scene.add(m);
  }

  let shown = -1;
  return {
    sync(state) {
      uTime.value = state.timeS % 1000;
      let n = 0;
      let g = 0;
      for (const b of state.buildings) {
        const fire = b.fire ?? 0;
        if (fire <= 0 || b.hp <= 0) continue;
        const box = boxOf(b);
        const floor = floorOf(b);
        const [c, s] = [Math.cos(b.yawRad), Math.sin(b.yawRad)];
        const [w, d, h] = [box.max.x - box.min.x, box.max.z - box.min.z, box.max.y];
        const count = Math.max(2, Math.round(TONGUES * Math.min(1, fire * 1.25)));
        for (let i = 0; i < count && n < FLAME_CAP; i++) {
          // The same places each time, from the building's own number; the first ones on the roof, some at the walls
          const r1 = (b.id * 0.7549 + i * 0.569) % 1;
          const r2 = (b.id * 0.2938 + i * 0.7548) % 1;
          const onWall = i % 4 === 3;
          const lx = box.min.x + w * (onWall ? (r1 < 0.5 ? 0.02 : 0.98) : 0.14 + 0.72 * r1);
          const lz = box.min.z + d * (0.14 + 0.72 * r2);
          // A roof is highest along its ridge
          const ridge = 1 - Math.abs((w > d ? (lz - box.min.z) / d : (lx - box.min.x) / w) - 0.5) * 2;
          const y = onWall ? h * 0.12 : h * (0.44 + 0.36 * ridge);
          const size = (0.75 + 0.6 * ((r1 * 7.3) % 1)) * (0.55 + 0.85 * fire) * Math.min(1.5, Math.max(0.8, h / 5.5));
          POS.set(b.x + lx * c + lz * s, floor + y, b.z - lx * s + lz * c);
          TURN.setFromAxisAngle(UP, r2 * 3);
          SIZE.set(size * 2.1, size * (1.9 + 1.3 * ((r2 * 5.1) % 1)), size * 2.1);
          flames.setMatrixAt(n, MAT.compose(POS, TURN, SIZE));
          heats.setXY(n, fire, (b.id * 0.37 + i * 0.618) % 1);
          n++;
        }
        if (g < GLOW_CAP) {
          const reach = (Math.max(w, d) + 7) * (0.7 + 0.5 * fire);
          glows.setMatrixAt(g++, MAT.compose(POS.set(b.x, floor + 0.12, b.z), TURN.identity(), SIZE.set(reach, 1, reach)));
        }
      }
      if (n === 0 && shown === 0) return;
      shown = n;
      for (const [m, k] of [[flames, n], [glows, g]] as const) {
        m.visible = k > 0;
        m.count = Math.max(1, k);
        m.instanceMatrix.needsUpdate = true;
      }
      heats.needsUpdate = true;
    },
    dispose() {
      for (const m of [flames, glows]) {
        scene.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
      flameMat.dispose();
      glowMat.dispose();
      noise.dispose();
    },
  };
}
