// Storming walls: ladders and siege towers (pure TS, deterministic, no three.js).
//
// A foot regiment knocks its gear together (10 s for ladders, 40 s for a tower), carries it to an enemy wall and raises
// it there. From then on the wall has a way over it at that spot, for that side's foot only: the path-finder, the
// crossing queue and the marching column treat it as a narrow, slow passage (see NavGrid `climb`). Defenders at the
// wall-foot throw ladders down and tear at a tower unless attackers already hold the ground behind the wall.

import { SIEGE_GEAR, UNIT_DEFS, type SiegeGearKind } from '../config.ts';
import type { EscaladeEntity, GateEntity, RegimentEntity, SideId, SimWorldState, WallSegmentEntity } from './types.ts';

/** Whoever asks the path-finder for a way: a side's townsfolk, horse and guns (0–2), or its foot, who can climb (3–5). */
export type NavWalker = SideId | 3 | 4 | 5;

const aliveMen = (reg: RegimentEntity): number => {
  let n = 0;
  for (const s of reg.soldiers) if (s.alive) n++;
  return n;
};

export function isFoot(reg: RegimentEntity): boolean {
  const cls = UNIT_DEFS[reg.unitType].unitClass;
  return cls === 'infantry' || cls === 'ranged' || (reg.unitType === 'dragoons' && reg.dismounted === true);
}

export function walkerOf(reg: RegimentEntity): NavWalker {
  return (isFoot(reg) ? reg.side + 3 : reg.side) as NavWalker;
}

/** Foot that fights hand to hand and may leave home: those who storm walls. */
export function canCarrySiegeGear(reg: RegimentEntity): boolean {
  const def = UNIT_DEFS[reg.unitType];
  return def.unitClass === 'infantry' && def.homeDefenceRadiusM === undefined && reg.garrisonedInBuildingId === null;
}

export function hasReadySiegeGear(reg: RegimentEntity): boolean {
  return Boolean(reg.siegeGear) && (reg.siegeGearLeftS ?? 0) <= 0;
}

export const isGate = (w: WallSegmentEntity | GateEntity): w is GateEntity => 'openFraction' in w;

/** The gear goes up faster while the regiment stands still; a fight stops the work. */
export function stepSiegeGearBuilding(reg: RegimentEntity, dtS: number): void {
  if (!reg.siegeGear || !reg.siegeGearLeftS || reg.routing || reg.outOfCombatS < 2) return;
  reg.siegeGearLeftS = Math.max(0, reg.siegeGearLeftS - dtS * (reg.currentSpeedMs > 0.1 ? 0.5 : 1));
}

/** Sets the regiment's gear against the wall; it climbs as soon as it is raised. */
export function plantEscalade(state: SimWorldState, reg: RegimentEntity, wall: WallSegmentEntity): EscaladeEntity {
  const kind = reg.siegeGear as SiegeGearKind;
  const spec = SIEGE_GEAR[kind];
  // A wall runs along its own X axis, so its way through is its Z axis, taken from the attackers' side inwards
  const [nx, nz] = [Math.sin(wall.yawRad), Math.cos(wall.yawRad)];
  const inwards = (wall.x - reg.x) * nx + (wall.z - reg.z) * nz >= 0 ? 1 : -1;
  const e: EscaladeEntity = {
    id: state.nextEntityId++,
    side: reg.side,
    kind,
    wallId: wall.id,
    x: wall.x,
    z: wall.z,
    yawRad: Math.atan2(nx * inwards, nz * inwards),
    hp: spec.hp,
    maxHp: spec.hp,
    raiseS: 0,
    raised: false,
  };
  (state.escalades ??= []).push(e);
  reg.siegeGear = null;
  reg.siegeGearLeftS = 0;
  reg.path = [];
  reg.escaladeId = e.id;
  state.visualRevision++;
  return e;
}

/** The point behind the wall a regiment makes for once it is over. */
export function beyondEscalade(e: EscaladeEntity): { x: number; z: number } {
  return { x: e.x + Math.sin(e.yawRad) * SIEGE_GEAR.beyondM, z: e.z + Math.cos(e.yawRad) * SIEGE_GEAR.beyondM };
}

/** True while a regiment stands at the wall waiting for the gear it brought to be raised. */
export function waitsForEscalade(state: SimWorldState, reg: RegimentEntity): boolean {
  if (reg.escaladeId == null) return false;
  const e = state.escalades?.find((x) => x.id === reg.escaladeId);
  if (!e || e.raised) {
    reg.escaladeId = null;
    return false;
  }
  return true;
}

export interface EscaladeOutcome {
  navDirty: boolean;
  /** Gear raised this step, and gear thrown down (with men possibly on it). */
  raised: EscaladeEntity[];
  fallen: EscaladeEntity[];
}

/** Raises, defends and clears away the gear at the walls. */
export function stepEscalades(state: SimWorldState, dtS: number): EscaladeOutcome | null {
  const list = state.escalades;
  if (!list || list.length === 0) return null;
  const out: EscaladeOutcome = { navDirty: false, raised: [], fallen: [] };
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]!;
    const wall = state.walls.find((w) => w.id === e.wallId);
    if (!wall || wall.destroyed || wall.hp <= 0) {
      // The wall is down: the breach is a better way in
      list.splice(i, 1);
      out.navDirty = true;
      state.visualRevision++;
      continue;
    }
    if (!e.raised) {
      e.raiseS += dtS;
      if (e.raiseS >= SIEGE_GEAR[e.kind].raiseS) {
        e.raised = true;
        out.navDirty = true;
        out.raised.push(e);
      }
    }
    const [ix, iz] = [Math.sin(e.yawRad), Math.cos(e.yawRad)];
    let defenders = 0;
    let held = 0;
    for (const reg of state.regiments) {
      if (reg.routing || reg.garrisonedInBuildingId !== null || !isFoot(reg)) continue;
      if (Math.abs(reg.x - e.x) > 24 || Math.abs(reg.z - e.z) > 24) continue;
      if (reg.side === e.side) {
        for (const s of reg.soldiers) {
          if (!s.alive) continue;
          const [dx, dz] = [s.x - e.x, s.z - e.z];
          if (dx * ix + dz * iz > 1.5 && Math.hypot(dx, dz) < SIEGE_GEAR.defendM) held++;
        }
      } else if (Math.hypot(reg.x - e.x, reg.z - e.z) <= SIEGE_GEAR.defendM && aliveMen(reg) > 0) {
        defenders++;
      }
    }
    if (defenders > 0 && held < 2) e.hp -= SIEGE_GEAR[e.kind].pushedOffPerS * Math.min(2, defenders) * dtS;
    if (e.hp <= 0) {
      list.splice(i, 1);
      out.navDirty = true;
      out.fallen.push(e);
      state.visualRevision++;
    }
  }
  return out;
}

/** Cannon balls and bombs that land by the gear break it. */
export function damageEscaladesAt(state: SimWorldState, bySide: SideId, x: number, z: number, radiusM: number, damage: number): void {
  if (!state.escalades || damage <= 0) return;
  for (const e of state.escalades) {
    if (e.side !== bySide && Math.hypot(e.x - x, e.z - z) <= radiusM + 2.5) e.hp -= damage;
  }
}

/** How high above the ground a man of `side` stands at (x, z) because of the gear there (for drawing him on it). */
export function escaladeLiftM(escalades: readonly EscaladeEntity[], side: SideId, x: number, z: number, wallTopM: number): number {
  let lift = 0;
  for (const e of escalades) {
    if (!e.raised || e.side !== side) continue;
    const [dx, dz] = [x - e.x, z - e.z];
    if (Math.abs(dx) > 5 || Math.abs(dz) > 5) continue;
    const along = dx * Math.sin(e.yawRad) + dz * Math.cos(e.yawRad);
    const across = dx * Math.cos(e.yawRad) - dz * Math.sin(e.yawRad);
    if (Math.abs(across) > SIEGE_GEAR.halfWidthM + 0.8) continue;
    // Up a steep ladder outside, across the wall-walk, down inside
    const start = e.kind === 'tower' && along < 0 ? 3.6 : 2.7;
    const t = Math.min(1, Math.max(0, (start - Math.abs(along)) / (start - 0.8)));
    lift = Math.max(lift, wallTopM * t);
  }
  return lift;
}
