// Desktop + Touch RTS camera controller with free-camera debug override for exact view placement.

import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import { CAMERA, WORLD } from '../config.ts';
import {
  clamp,
  clampRtsGoal,
  type FreeCameraPose,
  freeCameraPose,
  groundPanDelta,
  type RtsCameraGoal,
  rtsCameraPose,
  smoothRtsState,
  wrapAngleRad,
} from '../sim/cameraMath.ts';
import type { InputBindings } from './bindings.ts';
import type { BenchSpotCamera } from './bench.ts';

/** The orbit eye never goes nearer the ground, or a roof under it, than this. */
const CAMERA_CLEARANCE_M = 2.5;
const EDGE_SCROLL_STORAGE_KEY = 'marchland.edgeScroll';
const EDGE_MARGIN_PX = 18;

export interface DebugPlaceArgs {
  x?: number;
  y?: number;
  z?: number;
  yaw?: number;
  pitch?: number;
  turn?: number;
  distance?: number;
}

interface TouchPoint {
  id: number;
  x: number;
  y: number;
}

/** Distance-coupled RTS pitch: levels smoothly toward the horizon up close (< 36 m), steepens to strategic view far out. */
function autoPitchForDistance(distM: number): number {
  const t = clamp((distM - CAMERA.minDistanceM) / Math.max(1, CAMERA.maxDistanceM - CAMERA.minDistanceM), 0, 1);
  const closeBlend = clamp((distM - CAMERA.minDistanceM) / 28, 0, 1);
  const smoothClose = closeBlend * closeBlend * (3 - 2 * closeBlend);
  const lowPitch = CAMERA.minPitchRad + 0.08;
  const strategicPitch = CAMERA.minPitchRad + 0.34 + Math.sqrt(t) * (CAMERA.maxPitchRad - CAMERA.minPitchRad - 0.38);
  return clamp(lowPitch + (strategicPitch - lowPitch) * (0.28 + 0.72 * smoothClose), CAMERA.minPitchRad, CAMERA.maxPitchRad);
}

export class RtsCameraController {
  goal: RtsCameraGoal = {
    targetX: 0,
    targetZ: 0,
    distanceM: CAMERA.defaultDistanceM,
    yawRad: 0.45,
    pitchRad: CAMERA.defaultPitchRad,
  };
  current: RtsCameraGoal = { ...this.goal };
  /** When non-null, camera holds an explicit world eye pose (used by debug shots & eye-height spots). */
  private freePose: FreeCameraPose | null = null;
  /** Player right-drag vertical tilt offset layered on top of distance-coupled pitch. */
  private tiltOffsetRad = 0;

  private dragMode: 'none' | 'pan' | 'rotate' = 'none';
  private lastPointerX = 0;
  private lastPointerY = 0;
  private cursorClientX = -1;
  private cursorClientY = -1;
  private pointerInside = false;
  private touching = false;
  edgeScrollEnabled = false;

  private readonly touches = new Map<number, TouchPoint>();
  private prevPinchDist = 0;
  private prevPinchAngle = 0;
  private prevPinchMidX = 0;
  private prevPinchMidY = 0;
  private readonly tmpRayOrigin = new Vector3();
  private readonly tmpRayTarget = new Vector3();
  private readonly tmpRayDir = new Vector3();

  /** When false, right-drag is reserved for tactical regiment facing/placement (FPS/marchland controls). */
  canRightDragRotate: () => boolean = () => true;
  /** When false, 1-finger touch drag is reserved for regiment pose facing rotation (2-finger zoom/rotate still works). */
  canSingleTouchPan: () => boolean = () => true;

  /**
   * Height of whatever stands at (x, z) that the orbit eye must clear (roof ridges, the keep), or -Infinity.
   * Set by the game; up close the eye rides over buildings instead of ending up inside a wall or roof.
   */
  obstacleTopAt: (x: number, z: number) => number = () => -Infinity;

  private readonly cleanupFns: (() => void)[] = [];

  constructor(
    readonly camera: PerspectiveCamera,
    private readonly element: HTMLElement,
    private readonly bindings: InputBindings,
    private readonly groundHeightAt: (x: number, z: number) => number = () => 0,
    private readonly halfMapM: number = WORLD.halfSizeM,
  ) {
    try {
      const saved = localStorage.getItem(EDGE_SCROLL_STORAGE_KEY);
      if (saved === '1') this.edgeScrollEnabled = true;
    } catch {
      // Ignore storage restrictions
    }
    this.attachEvents();
    this.syncCamera();
  }

  setEdgeScroll(enabled: boolean): void {
    this.edgeScrollEnabled = enabled;
    try {
      localStorage.setItem(EDGE_SCROLL_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore storage restrictions
    }
  }

  private clampGoal(g: RtsCameraGoal): RtsCameraGoal {
    return clampRtsGoal(g, this.halfMapM);
  }

  /** Intersects a screen client coordinate against the heightfield (12 bisection steps, Marchland picking.ts). */
  screenToGround(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.ndcToGround(ndcX, ndcY);
  }

  private ndcToGround(ndcX: number, ndcY: number): { x: number; z: number } | null {
    this.tmpRayOrigin.copy(this.camera.position);
    this.tmpRayTarget.set(ndcX, ndcY, 0.5).unproject(this.camera);
    this.tmpRayDir.subVectors(this.tmpRayTarget, this.tmpRayOrigin).normalize();
    const ox = this.tmpRayOrigin.x;
    const oy = this.tmpRayOrigin.y;
    const oz = this.tmpRayOrigin.z;
    const dx = this.tmpRayDir.x;
    const dy = this.tmpRayDir.y;
    const dz = this.tmpRayDir.z;

    let prevT = 0;
    let prevDiff = oy - this.groundHeightAt(ox, oz);
    for (let t = 4; t <= 1600; t += t < 160 ? 6 : 24) {
      const wx = ox + dx * t;
      const wy = oy + dy * t;
      const wz = oz + dz * t;
      const diff = wy - this.groundHeightAt(wx, wz);
      if (diff <= 0 && prevDiff >= 0) {
        let lo = prevT;
        let hi = t;
        for (let b = 0; b < 12; b++) {
          const mid = (lo + hi) * 0.5;
          const mx = ox + dx * mid;
          const my = oy + dy * mid;
          const mz = oz + dz * mid;
          if (my - this.groundHeightAt(mx, mz) > 0) lo = mid;
          else hi = mid;
        }
        const hitT = (lo + hi) * 0.5;
        return { x: ox + dx * hitT, z: oz + dz * hitT };
      }
      prevT = t;
      prevDiff = diff;
    }
    // Fallback to horizontal ground plane at target height
    if (Math.abs(dy) > 1e-3) {
      const planeY = this.groundHeightAt(this.current.targetX, this.current.targetZ);
      const t = (planeY - oy) / dy;
      if (t > 0 && t < 1800) return { x: ox + dx * t, z: oz + dz * t };
    }
    return null;
  }

  /** Returns the 4 world-ground corners of the live camera frustum for minimap trapezoid rendering. */
  getViewGroundCorners(): readonly (readonly [number, number])[] | null {
    const ndcCorners: readonly (readonly [number, number])[] = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ];
    const pts: [number, number][] = [];
    for (const [nx, ny] of ndcCorners) {
      const hit = this.ndcToGround(nx, ny);
      if (hit) {
        pts.push([clamp(hit.x, -this.halfMapM, this.halfMapM), clamp(hit.z, -this.halfMapM, this.halfMapM)]);
      } else {
        // Sky corner: project 260 m along horizontal ray direction
        this.tmpRayTarget.set(nx, ny, 0.5).unproject(this.camera);
        this.tmpRayDir.subVectors(this.tmpRayTarget, this.camera.position);
        const hLen = Math.hypot(this.tmpRayDir.x, this.tmpRayDir.z) || 1;
        pts.push([
          clamp(this.camera.position.x + (this.tmpRayDir.x / hLen) * 260, -this.halfMapM, this.halfMapM),
          clamp(this.camera.position.z + (this.tmpRayDir.z / hLen) * 260, -this.halfMapM, this.halfMapM),
        ]);
      }
    }
    return pts.length === 4 ? pts : null;
  }

  /** Zooms by `factor` while keeping the ground point under `(clientX, clientY)` anchored on screen! */
  zoomAt(factor: number, clientX: number, clientY: number): void {
    this.freePose = null;
    const before = this.screenToGround(clientX, clientY);
    const nextDist = clamp(this.goal.distanceM * factor, CAMERA.minDistanceM, CAMERA.maxDistanceM);
    const nextPitch = clamp(autoPitchForDistance(nextDist) + this.tiltOffsetRad, CAMERA.minPitchRad, CAMERA.maxPitchRad);
    let nextTx = this.goal.targetX;
    let nextTz = this.goal.targetZ;
    if (before) {
      // Shift target proportionally toward cursor ground point so zoomed spot stays under pointer
      const shiftFrac = 1 - nextDist / Math.max(1, this.goal.distanceM);
      nextTx += (before.x - this.goal.targetX) * shiftFrac * 0.85;
      nextTz += (before.z - this.goal.targetZ) * shiftFrac * 0.85;
    }
    this.goal = this.clampGoal({
      ...this.goal,
      targetX: nextTx,
      targetZ: nextTz,
      distanceM: nextDist,
      pitchRad: nextPitch,
    });
  }

  /** Ground-locked 1:1 map drag between two screen points. */
  private dragMap(fromX: number, fromY: number, toX: number, toY: number): void {
    const a = this.screenToGround(fromX, fromY);
    const b = this.screenToGround(toX, toY);
    if (a && b) {
      const dx = clamp(a.x - b.x, -45, 45);
      const dz = clamp(a.z - b.z, -45, 45);
      this.goal = this.clampGoal({
        ...this.goal,
        targetX: this.goal.targetX + dx,
        targetZ: this.goal.targetZ + dz,
      });
      this.current = { ...this.current, targetX: this.goal.targetX, targetZ: this.goal.targetZ };
    } else {
      const scale = (this.goal.distanceM / Math.max(1, this.element.clientHeight)) * 1.15;
      const delta = groundPanDelta(this.goal.yawRad, -(toX - fromX), toY - fromY, scale);
      this.goal = this.clampGoal({
        ...this.goal,
        targetX: this.goal.targetX + delta.dx,
        targetZ: this.goal.targetZ + delta.dz,
      });
    }
  }

  private attachEvents(): void {
    const el = this.element;
    const onContextMenu = (e: MouseEvent): void => {
      e.preventDefault();
    };
    const onMouseDown = (e: MouseEvent): void => {
      this.touching = false;
      if (e.button === 1) {
        this.dragMode = 'pan';
        this.freePose = null;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        e.preventDefault();
      } else if (e.button === 2 && !e.ctrlKey && this.canRightDragRotate()) {
        this.dragMode = 'rotate';
        this.freePose = null;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
        e.preventDefault();
      }
    };
    const onMouseMove = (e: MouseEvent): void => {
      if (!this.touching) {
        this.cursorClientX = e.clientX;
        this.cursorClientY = e.clientY;
        this.pointerInside = true;
      }
      if (this.dragMode === 'none') return;
      const prevX = this.lastPointerX;
      const prevY = this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (this.dragMode === 'pan') {
        this.dragMap(prevX, prevY, e.clientX, e.clientY);
      } else if (this.dragMode === 'rotate') {
        const dx = e.clientX - prevX;
        const dy = e.clientY - prevY;
        this.tiltOffsetRad = clamp(this.tiltOffsetRad + dy * 0.0045, -0.35, 0.35);
        this.goal = this.clampGoal({
          ...this.goal,
          yawRad: this.goal.yawRad - dx * 0.006,
          pitchRad: clamp(autoPitchForDistance(this.goal.distanceM) + this.tiltOffsetRad, CAMERA.minPitchRad, CAMERA.maxPitchRad),
        });
      }
    };
    const onMouseLeave = (): void => {
      this.pointerInside = false;
    };
    const onMouseUp = (): void => {
      this.dragMode = 'none';
    };
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const dir = Math.sign(e.deltaY);
      const factor = 1 + dir * CAMERA.wheelZoomFactor;
      this.zoomAt(factor, e.clientX, e.clientY);
    };

    // Touch controls: 1-finger ground-locked pan, 2-finger pinch zoom-to-midpoint + twist rotate + drag pan.
    const onTouchStart = (e: TouchEvent): void => {
      this.touching = true;
      this.pointerInside = false;
      e.preventDefault();
      this.freePose = null;
      for (const t of Array.from(e.changedTouches)) {
        this.touches.set(t.identifier, { id: t.identifier, x: t.clientX, y: t.clientY });
      }
      if (this.touches.size === 2) this.initPinch();
    };
    const onTouchMove = (e: TouchEvent): void => {
      e.preventDefault();
      const prevSingle = this.touches.size === 1 ? [...this.touches.values()][0] : undefined;
      for (const t of Array.from(e.changedTouches)) {
        this.touches.set(t.identifier, { id: t.identifier, x: t.clientX, y: t.clientY });
      }
      if (this.touches.size === 1 && prevSingle && this.canSingleTouchPan()) {
        const cur = this.touches.get(prevSingle.id);
        if (cur) {
          this.dragMap(prevSingle.x, prevSingle.y, cur.x, cur.y);
        }
      } else if (this.touches.size === 2) {
        const pair = [...this.touches.values()];
        const a = pair[0];
        const b = pair[1];
        if (a && b) {
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          const angle = Math.atan2(b.y - a.y, b.x - a.x);
          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5;
          if (this.prevPinchDist > 10 && dist > 10) {
            const zoomRatio = this.prevPinchDist / dist;
            const dAngle = wrapAngleRad(angle - this.prevPinchAngle);
            this.dragMap(this.prevPinchMidX, this.prevPinchMidY, midX, midY);
            this.zoomAt(zoomRatio, midX, midY);
            this.goal = this.clampGoal({ ...this.goal, yawRad: this.goal.yawRad + dAngle });
          }
          this.prevPinchDist = dist;
          this.prevPinchAngle = angle;
          this.prevPinchMidX = midX;
          this.prevPinchMidY = midY;
        }
      }
    };
    const onTouchEnd = (e: TouchEvent): void => {
      for (const t of Array.from(e.changedTouches)) this.touches.delete(t.identifier);
      if (this.touches.size === 2) this.initPinch();
      else this.prevPinchDist = 0;
    };

    el.addEventListener('contextmenu', onContextMenu);
    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseleave', onMouseLeave);
    window.addEventListener('mouseup', onMouseUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);

    this.cleanupFns.push(
      () => el.removeEventListener('contextmenu', onContextMenu),
      () => el.removeEventListener('mousedown', onMouseDown),
      () => window.removeEventListener('mousemove', onMouseMove),
      () => document.removeEventListener('mouseleave', onMouseLeave),
      () => window.removeEventListener('mouseup', onMouseUp),
      () => el.removeEventListener('wheel', onWheel),
      () => el.removeEventListener('touchstart', onTouchStart),
      () => el.removeEventListener('touchmove', onTouchMove),
      () => el.removeEventListener('touchend', onTouchEnd),
      () => el.removeEventListener('touchcancel', onTouchEnd),
    );
  }

  private initPinch(): void {
    const pair = [...this.touches.values()];
    const a = pair[0];
    const b = pair[1];
    if (!a || !b) return;
    this.prevPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
    this.prevPinchAngle = Math.atan2(b.y - a.y, b.x - a.x);
    this.prevPinchMidX = (a.x + b.x) * 0.5;
    this.prevPinchMidY = (a.y + b.y) * 0.5;
  }

  rotateBy(deltaYawRad: number): void {
    this.freePose = null;
    this.goal = this.clampGoal({ ...this.goal, yawRad: this.goal.yawRad + deltaYawRad });
  }

  /** Smoothly pans RTS camera to focus on world (x, z) (used by minimap, alerts, bottlenecks, Home). */
  jumpTo(x: number, z: number, immediate = false): void {
    this.freePose = null;
    this.goal = this.clampGoal({ ...this.goal, targetX: x, targetZ: z });
    if (immediate) {
      this.current = { ...this.goal };
      this.syncCamera();
    }
  }

  getBookmark(): RtsCameraGoal {
    return { ...this.goal };
  }

  applyBookmark(bm: RtsCameraGoal): void {
    this.freePose = null;
    this.goal = this.clampGoal({ ...bm });
  }

  applySpotCamera(cam: BenchSpotCamera): void {
    if (cam.mode === 'rts') {
      this.freePose = null;
      this.tiltOffsetRad = 0;
      this.goal = this.clampGoal(cam.goal);
      this.current = { ...this.goal };
    } else {
      this.freePose = { ...cam.pose };
    }
    this.syncCamera();
  }

  /** Debug contract placement (`tools/measure/README.md`: place({x, y, z, yaw, pitch})). */
  place(v: DebugPlaceArgs): void {
    if (v.distance !== undefined || (v.y === undefined && (v.x !== undefined || v.z !== undefined))) {
      this.freePose = null;
      this.goal = this.clampGoal({
        targetX: v.x ?? this.goal.targetX,
        targetZ: v.z ?? this.goal.targetZ,
        distanceM: v.distance ?? this.goal.distanceM,
        yawRad: (v.yaw ?? this.goal.yawRad) + (v.turn ?? 0),
        pitchRad: v.pitch !== undefined ? clamp(v.pitch, CAMERA.minPitchRad, CAMERA.maxPitchRad) : this.goal.pitchRad,
      });
      this.current = { ...this.goal };
    } else {
      const base: FreeCameraPose = this.freePose ?? {
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
        yawRad: this.current.yawRad,
        pitchRad: -this.current.pitchRad,
      };
      this.freePose = {
        x: v.x ?? base.x,
        y: v.y ?? base.y,
        z: v.z ?? base.z,
        yawRad: wrapAngleRad((v.yaw ?? base.yawRad) + (v.turn ?? 0)),
        pitchRad: clamp(v.pitch ?? base.pitchRad, -1.52, 1.52),
      };
    }
    this.syncCamera();
  }

  update(dtS: number): void {
    let right = (this.bindings.isHeld('panRight') ? 1 : 0) - (this.bindings.isHeld('panLeft') ? 1 : 0);
    let forward = (this.bindings.isHeld('panUp') ? 1 : 0) - (this.bindings.isHeld('panDown') ? 1 : 0);
    const rot = (this.bindings.isHeld('rotateRight') ? 1 : 0) - (this.bindings.isHeld('rotateLeft') ? 1 : 0);

    // Optional desktop edge-scrolling (disabled on touch, unfocused tab, or dragging)
    if (
      this.edgeScrollEnabled &&
      !this.touching &&
      this.pointerInside &&
      this.dragMode === 'none' &&
      document.hasFocus() &&
      right === 0 &&
      forward === 0
    ) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (this.cursorClientX >= 0 && this.cursorClientX < EDGE_MARGIN_PX) right = -1;
      else if (this.cursorClientX > w - EDGE_MARGIN_PX) right = 1;
      if (this.cursorClientY >= 0 && this.cursorClientY < EDGE_MARGIN_PX) forward = 1;
      else if (this.cursorClientY > h - EDGE_MARGIN_PX) forward = -1;
    }

    if (right !== 0 || forward !== 0 || rot !== 0) {
      this.freePose = null;
      const distFactor = Math.max(0.25, this.goal.distanceM / 50);
      const speed = CAMERA.panSpeedAt50mMs * distFactor * dtS;
      const delta = groundPanDelta(this.goal.yawRad, right, forward, speed);
      this.goal = this.clampGoal({
        ...this.goal,
        targetX: this.goal.targetX + delta.dx,
        targetZ: this.goal.targetZ + delta.dz,
        yawRad: this.goal.yawRad + rot * CAMERA.rotateSpeedRadS * dtS,
      });
    }
    if (!this.freePose) {
      this.current = smoothRtsState(this.current, this.goal, dtS);
    }
    this.syncCamera();
  }

  syncCamera(): void {
    const pose = this.freePose
      ? freeCameraPose(this.freePose)
      : rtsCameraPose(this.current, this.groundHeightAt(this.current.targetX, this.current.targetZ));
    let eyeY = pose.eyeY;
    if (!this.freePose) {
      // Up close and level the eye could dip into a slope or a house behind it: keep it above both.
      const midX = (pose.eyeX + pose.lookX) / 2;
      const midZ = (pose.eyeZ + pose.lookZ) / 2;
      const floor = Math.max(
        this.groundHeightAt(pose.eyeX, pose.eyeZ),
        this.groundHeightAt(midX, midZ),
        this.obstacleTopAt(pose.eyeX, pose.eyeZ),
      );
      eyeY = Math.max(eyeY, floor + CAMERA_CLEARANCE_M);
    }
    this.camera.position.set(pose.eyeX, eyeY, pose.eyeZ);
    this.camera.lookAt(pose.lookX, pose.lookY, pose.lookZ);
    this.camera.updateMatrixWorld();
  }

  dispose(): void {
    for (const fn of this.cleanupFns) fn();
    this.cleanupFns.length = 0;
  }
}
