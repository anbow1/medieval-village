// Ladders and siege towers (config.ts SIEGE_GEAR, sim/siege.ts): carried, being raised, and standing at a wall.
//
// Two shapes built from beams, each one instanced draw call. A ladder is modelled lying along +Z from its foot at the
// origin; a tower stands on its wheels with its drawbridge on the +Z side, open at the back where men climb in.

import {
  BoxGeometry,
  BufferAttribute,
  CylinderGeometry,
  SphereGeometry,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Scene,
} from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SIEGE_GEAR } from '../config.ts';
import type { RegimentEntity, SimWorldState } from '../sim/types.ts';
import { markStaticInstances } from './instancing.ts';

/** Top of the wall's walk above the ground (public/assets/marchland/buildings/wall.glb). */
export const WALL_WALK_M = 4.25;

const LADDER_M = 5.3;
/** Ladders side by side: a regiment brings this many, this far apart. */
const LADDERS_ACROSS = [-1.35, 0, 1.35] as const;
/** The foot of a raised ladder from the middle of the wall, and how steep it leans. */
const FOOT_M = 2.75;
const LEAN_RAD = 1.14;
const TOWER_BACK_M = 2.35;

const LADDER_CAP = 120;
const TOWER_CAP = 16;

/** Beams of one colour each, darkened towards the ground and varied from plank to plank. */
export class Joiner {
  private readonly parts: BufferGeometry[] = [];

  beam(w: number, h: number, d: number, x: number, y: number, z: number, wood: readonly [number, number, number], tilt = 0): void {
    this.add(new BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, z), wood);
  }

  wheel(x: number, z: number, r: number): void {
    this.add(new CylinderGeometry(r, r, 0.16, 14).rotateZ(Math.PI / 2).translate(x, r, z), [0.12, 0.082, 0.05]);
    this.add(new CylinderGeometry(0.11, 0.11, 0.26, 8).rotateZ(Math.PI / 2).translate(x, r, z), [0.11, 0.1, 0.095]);
  }

  /** An egg of the given half-sizes. */
  lump(rx: number, ry: number, rz: number, x: number, y: number, z: number, colour: readonly [number, number, number]): void {
    this.add(new SphereGeometry(1, 10, 7).scale(rx, ry, rz).translate(x, y, z), colour);
  }

  private add(geo: BufferGeometry, wood: readonly [number, number, number]): void {
    const n = geo.getAttribute('position').count;
    const shade = 0.82 + ((this.parts.length * 0.618) % 1) * 0.36;
    const colour = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) colour[i * 3 + c] = wood[c]! * shade;
    geo.setAttribute('color', new BufferAttribute(colour, 3));
    this.parts.push(geo);
  }

  build(): BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    if (!merged) throw new Error('siege gear geometry');
    return merged;
  }
}

const ASH = [0.205, 0.145, 0.088] as const;
const OAK = [0.135, 0.092, 0.055] as const;
const HIDE = [0.115, 0.078, 0.052] as const;

function ladderGeometry(): BufferGeometry {
  const j = new Joiner();
  for (const x of [-0.27, 0.27]) j.beam(0.075, 0.075, LADDER_M, x, 0, LADDER_M / 2, ASH);
  for (let z = 0.35; z < LADDER_M; z += 0.36) j.beam(0.54, 0.045, 0.05, 0, 0, z, ASH);
  return j.build();
}

function towerGeometry(): BufferGeometry {
  const j = new Joiner();
  const [w, d, h] = [1.35, 1.3, 6.1];
  for (const x of [-w, w]) {
    for (const z of [-d, d]) {
      j.beam(0.2, h, 0.2, x, h / 2 + 0.35, z, OAK);
      j.wheel(x * 1.18, z * 0.72, 0.46);
    }
  }
  for (const y of [0.75, 2.6, WALL_WALK_M + 0.05]) {
    // Floors, open at the back where the ladder comes through
    for (let i = 0; i < 6; i++) j.beam(2 * w, 0.07, 0.3, 0, y, d - 0.2 - i * 0.33, ASH);
    for (const x of [-w, w]) j.beam(0.16, 0.18, 2 * d, x, y - 0.1, 0, OAK);
  }
  // Boarded front and sides, with wet hides hung over them against fire
  for (let row = 0; row < 11; row++) {
    const y = 0.95 + row * 0.31;
    j.beam(2 * w + 0.12, 0.28, 0.06, 0, y, d + 0.1, ASH);
    for (const x of [-w - 0.1, w + 0.1]) j.beam(0.06, 0.28, 2 * d, x, y, 0, ASH);
  }
  for (const x of [-0.7, 0.15, 0.85]) j.beam(0.62, 1.35, 0.05, x, 2.9, d + 0.16, HIDE);
  for (const x of [-w - 0.15, w + 0.15]) for (const z of [-0.6, 0.45]) j.beam(0.05, 1.5, 0.8, x, 2.8, z, HIDE);
  // The parapet of the upper floor: sides only, the bridge falls to the front
  for (const x of [-w - 0.08, w + 0.08]) for (let row = 0; row < 4; row++) j.beam(0.06, 0.26, 2 * d, x, WALL_WALK_M + 0.3 + row * 0.29, 0, ASH);
  for (const x of [-w, w]) j.beam(0.13, 0.13, 2 * d, x, h + 0.3, 0, OAK);
  for (const z of [-d, d]) j.beam(2 * w, 0.13, 0.13, 0, h + 0.3, z, OAK);
  // The ladder inside
  for (const x of [-0.3, 0.3]) j.beam(0.07, WALL_WALK_M, 0.07, x, WALL_WALK_M / 2 + 0.3, -d + 0.35, ASH, 0.12);
  for (let y = 0.6; y < WALL_WALK_M; y += 0.36) j.beam(0.6, 0.045, 0.05, 0, y, -d + 0.1 + y * 0.12, ASH);
  return j.build();
}

/** The drawbridge, hinged at its near edge. */
function bridgeGeometry(): BufferGeometry {
  const j = new Joiner();
  for (let i = 0; i < 7; i++) j.beam(0.33, 0.07, 1.75, -1.02 + i * 0.34, 0, 0.87, ASH);
  for (const z of [0.3, 1.45]) j.beam(2.4, 0.09, 0.12, 0, 0.06, z, OAK);
  return j.build();
}

const POS = new Vector3();
const TURN = new Quaternion();
const SIZE = new Vector3();
const EUL = new Euler();
const MAT = new Matrix4();

export class Pieces {
  readonly mesh: InstancedMesh;
  private n = 0;
  private last = -1;

  constructor(scene: Scene, name: string, geo: BufferGeometry, mat: MeshStandardNodeMaterial, cap: number) {
    this.mesh = new InstancedMesh(geo, mat, cap);
    this.mesh.name = name;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    markStaticInstances(this.mesh);
    // One of no size is drawn from the start, so that its shader is ready before the first siege
    this.mesh.setMatrixAt(0, new Matrix4().makeScale(0, 0, 0));
    this.mesh.count = 1;
    scene.add(this.mesh);
  }

  begin(): void {
    this.n = 0;
  }

  put(x: number, y: number, z: number, yaw: number, pitch: number, sx = 1, sy = 1, sz = 1): void {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    MAT.compose(POS.set(x, y, z), TURN.setFromEuler(EUL.set(pitch, yaw, 0, 'YXZ')), SIZE.set(sx, sy, sz));
    this.mesh.setMatrixAt(this.n++, MAT);
  }

  commit(): void {
    if (this.n === 0 && this.last === 0) return;
    this.last = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.count = Math.max(1, this.n);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface SiegeGearView {
  readonly sync: (state: SimWorldState) => void;
  readonly dispose: () => void;
}

const smooth = (t: number): number => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

export function createSiegeGear(scene: Scene, heightAt: (x: number, z: number) => number): SiegeGearView {
  const mat = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  mat.name = 'MarchlandSiegeGearMat';
  const ladders = new Pieces(scene, 'SiegeLadders', ladderGeometry(), mat, LADDER_CAP);
  const towers = new Pieces(scene, 'SiegeTowers', towerGeometry(), mat, TOWER_CAP);
  const bridges = new Pieces(scene, 'SiegeTowerBridges', bridgeGeometry(), mat, TOWER_CAP);
  const all = [ladders, towers, bridges];

  const putTower = (x: number, z: number, yaw: number, bridgeDown: number, built = 1): void => {
    const y = heightAt(x, z);
    towers.put(x, y, z, yaw, 0, 1, Math.max(0.12, built), 1);
    if (built < 1) return;
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    bridges.put(x + s * 1.35, y + WALL_WALK_M + 0.12, z + c * 1.35, yaw, -1.5 * (1 - bridgeDown));
  };

  /** Ladders on the shoulders of the men, or in the making beside them. */
  const putCarried = (reg: RegimentEntity): void => {
    const [s, c] = [Math.sin(reg.yawRad), Math.cos(reg.yawRad)];
    const left = reg.siegeGearLeftS ?? 0;
    const kind = reg.siegeGear!;
    const done = 1 - left / SIEGE_GEAR[kind].buildS;
    if (kind === 'tower') {
      putTower(reg.x + s * 3.1, reg.z + c * 3.1, reg.yawRad, 0, left > 0 ? done : 1);
      return;
    }
    LADDERS_ACROSS.forEach((off, i) => {
      if (done * LADDERS_ACROSS.length < i) return;
      const [x, z] = [reg.x + c * off - s * (LADDER_M / 2), reg.z - s * off - c * (LADDER_M / 2)];
      const [ex, ez] = [x + s * LADDER_M, z + c * LADDER_M];
      const [y0, y1] = [heightAt(x, z), heightAt(ex, ez)];
      const up = left > 0 ? 0.08 : 1.42;
      ladders.put(x, y0 + up, z, reg.yawRad, -Math.atan2(y1 - y0, LADDER_M));
    });
  };

  return {
    sync(state) {
      for (const p of all) p.begin();
      for (const reg of state.regiments) {
        if (!reg.siegeGear || reg.garrisonedInBuildingId !== null) continue;
        if (reg.soldiers.some((s) => s.alive)) putCarried(reg);
      }
      for (const e of state.escalades ?? []) {
        const [s, c] = [Math.sin(e.yawRad), Math.cos(e.yawRad)];
        const up = smooth(e.raised ? 1 : e.raiseS / SIEGE_GEAR[e.kind].raiseS);
        // Gear that is being thrown down shakes
        const shake = e.hp < e.maxHp && e.hp > 0 ? Math.sin(state.timeS * 23 + e.id) * 0.03 * (1 - e.hp / e.maxHp) : 0;
        if (e.kind === 'tower') putTower(e.x - s * TOWER_BACK_M, e.z - c * TOWER_BACK_M, e.yawRad, smooth((up - 0.4) / 0.6));
        for (const off of LADDERS_ACROSS) {
          const [ox, oz] = [c * off, -s * off];
          if (e.kind === 'ladders') {
            const [x, z] = [e.x + ox - s * FOOT_M, e.z + oz - c * FOOT_M];
            ladders.put(x, heightAt(x, z), z, e.yawRad, -(LEAN_RAD * up) + shake);
          }
          // Down the other side, once the first men are up
          if (e.raised) {
            const [x, z] = [e.x + ox + s * FOOT_M, e.z + oz + c * FOOT_M];
            ladders.put(x, heightAt(x, z), z, e.yawRad + Math.PI, -LEAN_RAD);
          }
        }
      }
      for (const p of all) p.commit();
    },
    dispose() {
      for (const p of all) {
        scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.dispose();
      }
      mat.dispose();
    },
  };
}
