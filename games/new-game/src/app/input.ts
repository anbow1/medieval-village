// Stage 6 RTS World Input Controller (Desktop Mouse + Touch, BRIEF.md F23 & docs/GAMEPLAY.md §1):
// - Analytical raymarch terrain picking (zero Three.js mesh raycast cost, < 0.05 ms!)
// - Left-click & left-drag marquee selection box + double-click same-type select
// - Right-click context orders (march / run on double-click / attack enemy / siege / garrison watchtower)
// - Shift order queuing + Ctrl+right-drag live formation line & width (4..12) facing left of drag!
// - Free building placement ghost (green/red + rejection tooltip), R rotate, Road/Wall/Gate placement!
// - Control groups (Ctrl+1..9 / 1..9 + double-tap center) and Camera bookmarks (Ctrl+F5..F8 / F5..F8)!

import { Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three/webgpu';
import {
  BUILDING_DEFS,
  buildingFootprintL5CenterAndRadius,
  isWatchtowerGarrisonUnit,
  pointNearBuildingFootprintL5,
  UNIT_DEFS,
  type BuildingTypeId,
  type LangCode,
} from '../config.ts';
import type { FormationGhostPreview, FormationGhostUnitPreview, PlacementGhostPreview } from '../render/combatFx.ts';
import { countAliveSoldiers } from '../sim/combat.ts';
import { findKeep } from '../sim/economy.ts';
import type { SimEngine } from '../sim/engine.ts';
import { isOutlyingTrackBuilding, streetBeside, streetOrigin } from '../sim/streetNet.ts';
import type {
  FormationKind,
  PlacementRejectionReason,
  RegimentEntity,
  SavedArmyFormation,
  SideId,
  SimCommand,
} from '../sim/types.ts';
import type { RtsCameraGoal } from '../sim/cameraMath.ts';
import type { RtsCameraController } from './rtsCamera.ts';
import { STRINGS } from '../ui/strings.ts';

export type PlacementTool =
  | null
  | { readonly kind: 'building'; readonly buildingType: BuildingTypeId }
  | { readonly kind: 'road' }
  | { readonly kind: 'wall' }
  | { readonly kind: 'gate' }
  | { readonly kind: 'regimentPose' }
  | { readonly kind: 'rallyPoint'; readonly buildingId: number };

export interface TouchPendingPlacementView {
  readonly screenX: number;
  readonly screenY: number;
  readonly clearPx: number;
  readonly valid: boolean;
  readonly reason: PlacementRejectionReason;
}

export interface RtsInputCallbacks {
  readonly getSim: () => SimEngine;
  /** The language of the hover label. */
  readonly getLang: () => LangCode;
  readonly isPlaying: () => boolean;
  readonly onExecute: (cmd: SimCommand) => boolean;
  readonly onPlayUiSound: (kind: 'uiClick' | 'uiError' | 'horn') => void;
  readonly onSelectionChanged: () => void;
  readonly onPlacementHover: (reason: PlacementRejectionReason | null, screenX: number, screenY: number) => void;
  readonly onWorldHover?: (text: string | null, screenX: number, screenY: number) => void;
  readonly onRotateHint?: (msgKey: 'turnOneStreet') => void;
}

export class RtsInputController {
  readonly selectedRegimentIds = new Set<number>();
  selectedBuildingId: number | null = null;
  placementTool: PlacementTool = null;
  placementYawRad = 0;
  activeSavedFormationId: number | null = null;

  readonly controlGroups = new Map<number, number[]>();
  readonly cameraBookmarks = new Map<number, RtsCameraGoal>();

  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly rayPt = new Vector3();

  private readonly marqueeEl: HTMLDivElement;
  private leftDown = false;
  private leftStartX = 0;
  private leftStartY = 0;
  private lastLeftClickMs = 0;
  private lastLeftClickRegId = -1;

  private rightDown = false;
  private rightStartX = 0;
  private rightStartY = 0;
  private rightStartWorld: { x: number; z: number } | null = null;
  private rightFormationDrag = false;
  private lastRightClickMs = 0;

  private lineDragStart: { x: number; z: number } | null = null;
  private lineJustStarted = false;
  private poseAnchor: { x: number; z: number } | null = null;
  private poseYawRad = 0;
  private poseJustAnchored = false;
  private gridSnap = false;
  private hoverWorld: { x: number; z: number } | null = null;
  private lastHoverReason: PlacementRejectionReason | null = null;
  private lastTouchMs = 0;
  private lastHoverEvalMs = 0;

  private lastGroupTapKey = -1;
  private lastGroupTapMs = 0;

  private formationGhost: FormationGhostPreview | null = null;
  private placementGhost: PlacementGhostPreview | null = null;
  private touchPendingPlacement:
    | { readonly kind: 'building'; readonly buildingType: BuildingTypeId; readonly x: number; readonly z: number }
    | { readonly kind: 'gate'; readonly x: number; readonly z: number }
    | null = null;

  private touchLongPressTimer: number | null = null;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchPoseActive = false;
  private lastTouchTapRegId = -1;
  private lastTouchTapMs = 0;
  private lastTouchOrderMs = 0;
  private lastTouchOrderEnemyId = -1;
  private lastTouchOrderX = 0;
  private lastTouchOrderZ = 0;
  private multiSelectMode = false;

  private readonly cleanupFns: (() => void)[] = [];

  isTouchPoseActive(): boolean {
    return this.touchPoseActive;
  }

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: PerspectiveCamera,
    private readonly camCtrl: RtsCameraController,
    private readonly cb: RtsInputCallbacks,
  ) {
    this.marqueeEl = document.createElement('div');
    this.marqueeEl.className = 'rts-marquee hidden';
    canvas.parentElement?.appendChild(this.marqueeEl);
    this.attachEvents();
  }

  getFormationGhost(): FormationGhostPreview | null {
    return this.formationGhost;
  }

  getPlacementGhost(): PlacementGhostPreview | null {
    return this.placementGhost;
  }

  isGridSnap(): boolean {
    return this.gridSnap;
  }

  isMultiSelectMode(): boolean {
    return this.multiSelectMode;
  }

  toggleMultiSelectMode(): boolean {
    this.multiSelectMode = !this.multiSelectMode;
    this.cb.onSelectionChanged();
    return this.multiSelectMode;
  }

  toggleRegimentSelection(id: number): void {
    this.selectedBuildingId = null;
    if (this.selectedRegimentIds.has(id)) {
      this.selectedRegimentIds.delete(id);
    } else {
      this.selectedRegimentIds.add(id);
    }
    this.activeSavedFormationId = null;
    if (this.selectedRegimentIds.size === 0 && this.placementTool?.kind === 'regimentPose') {
      this.setPlacementTool(null);
      return;
    }
    this.cb.onSelectionChanged();
  }

  selectAllPlayerRegiments(): void {
    const sim = this.cb.getSim();
    const aliveIds = sim.state.regiments
      .filter((r) => r.side === 0 && countAliveSoldiers(r) > 0)
      .map((r) => r.id);
    if (aliveIds.length === 0) return;
    const allSelected = aliveIds.every((id) => this.selectedRegimentIds.has(id));
    if (allSelected) {
      this.selectRegiments([], false);
    } else {
      this.selectRegiments(aliveIds, false);
    }
  }

  toggleGridSnap(): boolean {
    this.gridSnap = !this.gridSnap;
    if (this.gridSnap) {
      this.placementYawRad = Math.round(this.placementYawRad / (Math.PI * 0.5)) * (Math.PI * 0.5);
    }
    this.cb.onSelectionChanged();
    return this.gridSnap;
  }

  private snapBuildingPoint(pt: { x: number; z: number }): { x: number; z: number } {
    if (!this.gridSnap) return pt;
    return {
      x: Math.round(pt.x / 8) * 8,
      z: Math.round(pt.z / 8) * 8,
    };
  }

  setPlacementTool(tool: PlacementTool): void {
    this.placementTool = tool;
    this.lineDragStart = null;
    this.lineJustStarted = false;
    this.poseAnchor = null;
    this.poseJustAnchored = false;
    this.touchPoseActive = false;
    this.touchPendingPlacement = null;
    this.placementGhost = null;
    this.formationGhost = null;
    if (!tool) {
      this.cb.onPlacementHover(null, 0, 0);
    }
    this.cb.onSelectionChanged();
  }

  /** Cancels pending touch confirmation or line/pose anchor first if active, or exits active placement tool. */
  cancelPlacementStepOrTool(): boolean {
    if (this.touchPendingPlacement) {
      this.cancelTouchPlacement();
      return true;
    }
    if (this.poseAnchor) {
      this.poseAnchor = null;
      this.poseJustAnchored = false;
      this.touchPoseActive = false;
      this.formationGhost = null;
      return true;
    }
    if (this.lineDragStart) {
      this.lineDragStart = null;
      this.lineJustStarted = false;
      this.placementGhost = null;
      return true;
    }
    if (this.placementTool) {
      this.setPlacementTool(null);
      return true;
    }
    return false;
  }

  /** Computes distinct chessboard street-facing yaws for a snapped grid building square, if applicable. */
  private streetFacingsForPoint(buildingType: BuildingTypeId, x: number, z: number): number[] | null {
    if (!this.gridSnap || isOutlyingTrackBuilding(buildingType)) return null;
    const sim = this.cb.getSim();
    const keep = findKeep(sim.state, 0);
    if (!keep) return null;
    const { ox, oz } = streetOrigin(keep);
    const gx = Math.round((x - ox) / 8);
    const gz = Math.round((z - oz) / 8);
    const sx = streetBeside(gx);
    const sz = streetBeside(gz);
    const yaws: number[] = [];
    if (sx !== null && sx !== gx) {
      yaws.push(sx > gx ? Math.PI * 0.5 : Math.PI * 1.5);
    }
    if (sz !== null && sz !== gz) {
      yaws.push(sz > gz ? 0 : Math.PI);
    }
    return yaws.length > 0 ? yaws : null;
  }

  private refreshTouchPendingGhost(): void {
    const p = this.touchPendingPlacement;
    if (!p) return;
    const sim = this.cb.getSim();
    if (p.kind === 'building') {
      const reason = sim.validatePlacement(0, p.buildingType, p.x, p.z, this.placementYawRad, true);
      this.lastHoverReason = reason;
      this.placementGhost = {
        active: true,
        mode: 'building',
        buildingType: p.buildingType,
        x: p.x,
        z: p.z,
        yawRad: this.placementYawRad,
        valid: reason === 'ok',
      };
    } else {
      const reason = sim.validatePlacement(0, 'gate', p.x, p.z, this.placementYawRad, true);
      this.lastHoverReason = reason;
      this.placementGhost = {
        active: true,
        mode: 'gate',
        buildingType: 'gate',
        x: p.x,
        z: p.z,
        yawRad: this.placementYawRad,
        valid: reason === 'ok',
      };
    }
  }

  rotatePlacement(stepRad?: number): void {
    const refPos = this.touchPendingPlacement ?? this.placementGhost;
    if (
      stepRad === undefined &&
      this.placementTool?.kind === 'building' &&
      refPos
    ) {
      const facings = this.streetFacingsForPoint(this.placementTool.buildingType, refPos.x, refPos.z);
      if (facings) {
        if (facings.length === 1) {
          this.placementYawRad = facings[0]!;
          this.cb.onRotateHint?.('turnOneStreet');
          this.cb.onPlayUiSound('uiError');
          if (this.touchPendingPlacement) this.refreshTouchPendingGhost();
          else if (this.placementGhost) this.placementGhost = { ...this.placementGhost, yawRad: this.placementYawRad };
          return;
        }
        // Corner square borders 2 streets: skip non-street facings and alternate cleanly between the 2 street doors!
        const norm = ((this.placementYawRad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const curIdx = facings.findIndex((f) => Math.abs(f - norm) < 0.25);
        this.placementYawRad = facings[(curIdx + 1) % facings.length]!;
        if (this.touchPendingPlacement) this.refreshTouchPendingGhost();
        else if (this.placementGhost) this.placementGhost = { ...this.placementGhost, yawRad: this.placementYawRad };
        return;
      }
    }
    const step = stepRad ?? (this.gridSnap ? Math.PI * 0.5 : Math.PI * 0.25);
    this.placementYawRad = ((this.placementYawRad + step) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    if (this.touchPendingPlacement) {
      this.refreshTouchPendingGhost();
    } else if (this.placementGhost) {
      this.placementGhost = { ...this.placementGhost, yawRad: this.placementYawRad };
    }
  }

  /** Projects the staged touch building placement for the translucent Yes / No / Turn overlay. */
  getTouchPendingPlacement(): TouchPendingPlacementView | null {
    const p = this.touchPendingPlacement;
    if (!p) return null;
    this.refreshTouchPendingGhost();
    const sim = this.cb.getSim();
    const y = sim.terrain.heightAt(p.x, p.z);
    const center = this.worldToScreen(p.x, y, p.z);
    if (!center.visible) return null;
    const bType = p.kind === 'building' ? p.buildingType : 'gate';
    const l5 = buildingFootprintL5CenterAndRadius(bType, p.x, p.z, this.placementYawRad);
    const rad = l5.radiusM;
    const rimX = this.worldToScreen(l5.cx + rad + 1.0, y, l5.cz);
    const rimZ = this.worldToScreen(l5.cx, y, l5.cz + rad + 1.0);
    const pxRad = Math.max(
      rimX.visible ? Math.hypot(rimX.x - center.x, rimX.y - center.y) : 28,
      rimZ.visible ? Math.hypot(rimZ.x - center.x, rimZ.y - center.y) : 28,
    );
    const clearPx = Math.max(48, Math.min(168, Math.round(pxRad * 2 + 16)));
    return {
      screenX: center.x,
      screenY: center.y,
      clearPx,
      valid: this.placementGhost?.valid ?? false,
      reason: this.lastHoverReason ?? 'blocked',
    };
  }

  /** Commits the staged touch building/gate placement ("Yes" / "Tak" button). */
  confirmTouchPlacement(): boolean {
    const p = this.touchPendingPlacement;
    if (!p) return false;
    const ok =
      p.kind === 'building'
        ? this.cb.onExecute({
            type: 'placeBuilding',
            side: 0,
            buildingType: p.buildingType,
            x: p.x,
            z: p.z,
            yawRad: this.placementYawRad,
          })
        : this.cb.onExecute({
            type: 'placeGate',
            side: 0,
            x: p.x,
            z: p.z,
            yawRad: this.placementYawRad,
          });
    this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
    if (ok) {
      this.touchPendingPlacement = null;
      this.setPlacementTool(null);
    }
    return ok;
  }

  /** Dismisses the staged touch placement ghost ("No" / "Nie" button). */
  cancelTouchPlacement(): void {
    this.touchPendingPlacement = null;
    this.placementGhost = null;
    this.cb.onPlacementHover(null, 0, 0);
    this.cb.onPlayUiSound('uiClick');
  }

  selectRegiments(ids: readonly number[], additive = false, savedFormationId: number | null = null): void {
    if (!additive) {
      this.selectedRegimentIds.clear();
      this.selectedBuildingId = null;
    }
    for (const id of ids) this.selectedRegimentIds.add(id);
    this.activeSavedFormationId = savedFormationId;
    if (this.selectedRegimentIds.size === 0 && this.placementTool?.kind === 'regimentPose') {
      this.setPlacementTool(null);
      return;
    }
    this.cb.onSelectionChanged();
  }

  selectBuilding(buildingId: number | null): void {
    this.selectedRegimentIds.clear();
    this.activeSavedFormationId = null;
    this.selectedBuildingId = buildingId;
    if (this.placementTool?.kind === 'regimentPose') {
      this.setPlacementTool(null);
      return;
    }
    this.cb.onSelectionChanged();
  }

  selectAllPlayerArmy(): void {
    const sim = this.cb.getSim();
    this.selectedRegimentIds.clear();
    this.selectedBuildingId = null;
    for (const r of sim.state.regiments) {
      if (r.side === 0 && countAliveSoldiers(r) > 0) {
        this.selectedRegimentIds.add(r.id);
      }
    }
    this.cb.onSelectionChanged();
  }

  handleGroupKey(groupNum: number, ctrlHeld: boolean): void {
    const sim = this.cb.getSim();
    if (ctrlHeld) {
      if (this.selectedRegimentIds.size > 0) {
        this.controlGroups.set(groupNum, [...this.selectedRegimentIds]);
        this.cb.onPlayUiSound('uiClick');
        this.cb.onSelectionChanged();
      }
      return;
    }
    const ids = (this.controlGroups.get(groupNum) ?? []).filter((id) =>
      sim.state.regiments.some((r) => r.id === id && r.side === 0 && countAliveSoldiers(r) > 0),
    );
    if (ids.length === 0) return;
    this.selectRegiments(ids, false);

    const now = performance.now();
    if (this.lastGroupTapKey === groupNum && now - this.lastGroupTapMs < 400) {
      // Double-tap group key centers camera on group!
      let sx = 0;
      let sz = 0;
      let cnt = 0;
      for (const id of ids) {
        const r = sim.state.regiments.find((x) => x.id === id);
        if (r) {
          sx += r.x;
          sz += r.z;
          cnt++;
        }
      }
      if (cnt > 0) this.camCtrl.jumpTo(sx / cnt, sz / cnt);
    }
    this.lastGroupTapKey = groupNum;
    this.lastGroupTapMs = now;
  }

  handleBookmarkKey(slot: number, ctrlHeld: boolean): void {
    if (ctrlHeld) {
      this.cameraBookmarks.set(slot, this.camCtrl.getBookmark());
      this.cb.onPlayUiSound('uiClick');
    } else {
      const bm = this.cameraBookmarks.get(slot);
      if (bm) this.camCtrl.applyBookmark(bm);
    }
  }

  /** Prunes dead regiment IDs and destroyed building selection cleanly every frame. */
  pruneDeadSelections(): void {
    const sim = this.cb.getSim();
    let changed = false;
    for (const id of [...this.selectedRegimentIds]) {
      const r = sim.state.regiments.find((x) => x.id === id);
      if (!r || countAliveSoldiers(r) === 0) {
        this.selectedRegimentIds.delete(id);
        changed = true;
      }
    }
    if (this.selectedBuildingId !== null) {
      const b = sim.state.buildings.find((x) => x.id === this.selectedBuildingId && x.hp > 0);
      if (!b) {
        this.selectedBuildingId = null;
        changed = true;
      }
    }
    if (changed) this.cb.onSelectionChanged();
  }

  /** Fast analytic terrain raymarch picking screen (clientX, clientY) -> world (x, z). */
  screenToGround(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    if (direction.y >= -0.01) return null;

    const terrain = this.cb.getSim().terrain;
    let prevT = 0;
    const maxT = 1600;
    const stepT = 6.0;
    for (let t = stepT; t <= maxT; t += t < 200 ? stepT : 24.0) {
      const x = origin.x + direction.x * t;
      const y = origin.y + direction.y * t;
      const z = origin.z + direction.z * t;
      if (y <= terrain.heightAt(x, z)) {
        // Binary refine intersection to < 0.01 m precision (12 steps, Marchland picking.ts)
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 12; k++) {
          const mid = (lo + hi) * 0.5;
          const mx = origin.x + direction.x * mid;
          const my = origin.y + direction.y * mid;
          const mz = origin.z + direction.z * mid;
          if (my <= terrain.heightAt(mx, mz)) hi = mid;
          else lo = mid;
        }
        const fx = origin.x + direction.x * hi;
        const fz = origin.z + direction.z * hi;
        if (Math.abs(fx) > terrain.halfSizeM || Math.abs(fz) > terrain.halfSizeM) return null;
        return { x: fx, z: fz };
      }
      prevT = t;
    }
    return null;
  }

  private worldToScreen(wx: number, wy: number, wz: number): { x: number; y: number; visible: boolean } {
    const rect = this.canvas.getBoundingClientRect();
    this.rayPt.set(wx, wy, wz).project(this.camera);
    return {
      x: rect.left + (this.rayPt.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-this.rayPt.y * 0.5 + 0.5) * rect.height,
      visible: this.rayPt.z >= -1 && this.rayPt.z <= 1,
    };
  }

  /** Zoom-adaptive individual-soldier picking (Marchland game.ts:regimentAt): tests live soldiers after bounding-circle reject. */
  private pickNearestRegiment(wx: number, wz: number, sideFilter?: 0 | 'enemy', radiusM = 7.5): RegimentEntity | null {
    const sim = this.cb.getSim();
    const camDist = Math.hypot(this.camera.position.x - wx, this.camera.position.y, this.camera.position.z - wz);
    const soldierCatchR = Math.max(1.8, Math.min(radiusM, camDist * 0.025));
    let best: RegimentEntity | null = null;
    let bestD = soldierCatchR;
    for (const r of sim.state.regiments) {
      if (sideFilter === 0 && r.side !== 0) continue;
      if (sideFilter === 'enemy' && r.side === 0) continue;
      if (r.garrisonedInBuildingId !== null || countAliveSoldiers(r) === 0) continue;
      // Fast coarse reject before checking individual soldiers
      const centerD = Math.hypot(r.x - wx, r.z - wz);
      if (centerD > 16 + soldierCatchR) continue;
      let minSolD = centerD;
      for (const s of r.soldiers) {
        if (!s.alive) continue;
        const sd = Math.hypot(s.x - wx, s.z - wz);
        if (sd < minSolD) minSolD = sd;
      }
      if (minSolD < bestD) {
        bestD = minSolD;
        best = r;
      }
    }
    return best;
  }

  private pickNearestBuilding(wx: number, wz: number, sideFilter?: 0 | 'enemy'): number | null {
    const sim = this.cb.getSim();
    let bestId: number | null = null;
    let bestD = Infinity;
    for (const b of sim.state.buildings) {
      if (b.hp <= 0) continue;
      if (sideFilter === 0 && b.side !== 0) continue;
      if (sideFilter === 'enemy' && b.side === 0) continue;
      const inBox = pointNearBuildingFootprintL5(b.type, b.x, b.z, b.yawRad, wx, wz, 1.6);
      const d = Math.hypot(b.x - wx, b.z - wz);
      if ((inBox || d <= BUILDING_DEFS[b.type].radiusM + 1.8) && d < bestD) {
        bestD = d;
        bestId = b.id;
      }
    }
    return bestId;
  }

  /** Issues a right-click context order at world `(wx, wz)` (also callable from Minimap right-click!). */
  issueContextOrderAt(wx: number, wz: number, queue: boolean, forceRun = false): void {
    if (this.selectedRegimentIds.size === 0) return;
    const sim = this.cb.getSim();
    const ids = [...this.selectedRegimentIds];

    // 1. Enemy regiment under cursor:
    //    - Non-ranged units: single tap/click = walk attack; double tap/click (or runMode) = run / charge!
    //    - Ranged units: always `attack` (shoot if in range, or walk/run into firing range & shoot — never suicidal melee charge!)
    const enemyReg = this.pickNearestRegiment(wx, wz, 'enemy', 8.5);
    if (enemyReg) {
      for (const id of ids) {
        const reg = sim.state.regiments.find((r) => r.id === id);
        if (!reg) continue;
        const def = UNIT_DEFS[reg.unitType];
        const isRanged = Boolean(def.ranged);
        const wantRun = forceRun || Boolean(reg.runMode);
        const kind: 'attack' | 'charge' = !isRanged && wantRun ? 'charge' : 'attack';
        this.cb.onExecute({
          type: 'issueOrder',
          side: 0,
          regimentIds: [id],
          order: { kind, x: enemyReg.x, z: enemyReg.z, targetRegimentId: enemyReg.id, run: wantRun },
          queue,
        });
      }
      this.cb.onPlayUiSound('horn');
      return;
    }

    // 2. Enemy building or wall under cursor -> siege attack!
    const enemyBldId = this.pickNearestBuilding(wx, wz, 'enemy');
    if (enemyBldId !== null) {
      const b = sim.state.buildings.find((x) => x.id === enemyBldId)!;
      for (const id of ids) {
        const reg = sim.state.regiments.find((r) => r.id === id);
        if (!reg) continue;
        const wantRun = forceRun || Boolean(reg.runMode);
        this.cb.onExecute({
          type: 'issueOrder',
          side: 0,
          regimentIds: [id],
          order: { kind: 'attack', x: b.x, z: b.z, targetBuildingId: b.id, run: wantRun },
          queue,
        });
      }
      this.cb.onPlayUiSound('horn');
      return;
    }

    const enemyWall =
      sim.state.walls.find((w) => w.side !== 0 && !w.destroyed && Math.hypot(w.x - wx, w.z - wz) < 5) ??
      sim.state.gates.find((g) => g.side !== 0 && !g.destroyed && Math.hypot(g.x - wx, g.z - wz) < 5);
    if (enemyWall) {
      for (const id of ids) {
        const reg = sim.state.regiments.find((r) => r.id === id);
        if (!reg) continue;
        const wantRun = forceRun || Boolean(reg.runMode);
        this.cb.onExecute({
          type: 'issueOrder',
          side: 0,
          regimentIds: [id],
          order: { kind: 'attack', x: enemyWall.x, z: enemyWall.z, targetWallId: enemyWall.id, run: wantRun },
          queue,
        });
      }
      this.cb.onPlayUiSound('horn');
      return;
    }

    // 3. Own Watchtower under cursor -> garrison foot ranged units (archers, crossbowmen, musketeers, line infantry, riflemen)!
    const ownBldId = this.pickNearestBuilding(wx, wz, 0);
    if (ownBldId !== null) {
      const ob = sim.state.buildings.find((x) => x.id === ownBldId);
      if (ob && ob.type === 'watchtower' && ob.buildProgress >= 1) {
        const rangedIds = ids.filter((id) => {
          const r = sim.state.regiments.find((x) => x.id === id);
          return r && isWatchtowerGarrisonUnit(r.unitType);
        });
        if (rangedIds.length > 0) {
          this.cb.onExecute({
            type: 'issueOrder',
            side: 0,
            regimentIds: rangedIds,
            order: { kind: 'garrison', x: ob.x, z: ob.z, targetBuildingId: ob.id },
            queue,
          });
          this.cb.onPlayUiSound('uiClick');
          return;
        }
      }
    }

    // 4. Open ground -> multi-regiment saved formation or line march (respects regiment runMode & double right-click!)
    let cx = 0;
    let cz = 0;
    let cnt = 0;
    for (const id of ids) {
      const r = sim.state.regiments.find((x) => x.id === id);
      if (r) {
        cx += r.x;
        cz += r.z;
        cnt++;
      }
    }
    const facing = cnt > 0 ? Math.atan2(wx - cx / cnt, wz - cz / cnt) : 0;
    const targets = this.computePoseTargets(wx, wz, facing);
    for (const t of targets) {
      const def = UNIT_DEFS[t.regiment.unitType];
      const canRun = def.runSpeedMs > def.walkSpeedMs + 0.05;
      const kind = canRun && (forceRun || Boolean(t.regiment.runMode)) ? 'run' : 'march';
      this.cb.onExecute({
        type: 'issueOrder',
        side: 0,
        regimentIds: [t.regiment.id],
        order: { kind, x: t.x, z: t.z, facingYawRad: t.yawRad, width: t.width, ranks: t.ranks },
        queue,
      });
    }
    this.cb.onPlayUiSound('uiClick');
  }

  private findMatchingSavedFormation(ids: readonly number[]): SavedArmyFormation | null {
    const sim = this.cb.getSim();
    const savedList = sim.state.sides[0].savedFormations ?? [];
    if (savedList.length === 0) return null;

    if (this.activeSavedFormationId !== null) {
      const active = savedList.find((f) => f.id === this.activeSavedFormationId);
      if (active && ids.every((id) => active.slots.some((s) => s.regimentId === id))) {
        return active;
      }
    }
    if (ids.length >= 2) {
      for (const f of savedList) {
        const aliveSlots = f.slots.filter((s) =>
          sim.state.regiments.some((r) => r.id === s.regimentId && r.side === 0 && countAliveSoldiers(r) > 0),
        );
        if (
          aliveSlots.length === ids.length &&
          ids.every((id) => aliveSlots.some((s) => s.regimentId === id))
        ) {
          return f;
        }
      }
    }
    return null;
  }

  private computePoseTargets(
    wx: number,
    wz: number,
    yawRad: number,
  ): {
    regiment: RegimentEntity;
    x: number;
    z: number;
    yawRad: number;
    width: number;
    ranks: number;
    formation: FormationKind;
  }[] {
    const sim = this.cb.getSim();
    const ids = [...this.selectedRegimentIds];
    const regs = ids
      .map((id) => sim.state.regiments.find((r) => r.id === id && r.side === 0 && countAliveSoldiers(r) > 0))
      .filter((r): r is RegimentEntity => r !== undefined);
    if (regs.length === 0) return [];

    const saved = this.findMatchingSavedFormation(regs.map((r) => r.id));
    const fx = Math.sin(yawRad);
    const fz = Math.cos(yawRad);
    const rx = Math.cos(yawRad);
    const rz = -Math.sin(yawRad);

    if (saved) {
      return regs.map((r) => {
        const slot = saved.slots.find((s) => s.regimentId === r.id);
        const alive = Math.max(1, countAliveSoldiers(r));
        const ranks = Math.min(alive, Math.max(1, slot?.ranks ?? r.ranks ?? Math.ceil(alive / Math.max(1, r.width))));
        const width = Math.max(1, Math.ceil(alive / ranks));
        const rightM = slot?.rightM ?? 0;
        const forwardM = slot?.forwardM ?? 0;
        const relYaw = slot?.relYawRad ?? 0;
        return {
          regiment: r,
          x: wx + rx * rightM + fx * forwardM,
          z: wz + rz * rightM + fz * forwardM,
          yawRad: yawRad + relYaw,
          width,
          ranks,
          formation: slot?.formation ?? r.formation,
        };
      });
    }

    if (regs.length === 1) {
      const r = regs[0]!;
      const alive = Math.max(1, countAliveSoldiers(r));
      const ranks = Math.min(alive, Math.max(1, r.ranks ?? Math.ceil(alive / Math.max(1, r.width))));
      const width = Math.max(1, Math.ceil(alive / ranks));
      return [{ regiment: r, x: wx, z: wz, yawRad, width, ranks, formation: r.formation }];
    }

    const spacing = 12;
    return regs.map((r, i) => {
      const alive = Math.max(1, countAliveSoldiers(r));
      const ranks = Math.min(alive, Math.max(1, r.ranks ?? Math.ceil(alive / Math.max(1, r.width))));
      const width = Math.max(1, Math.ceil(alive / ranks));
      const off = (i - (regs.length - 1) * 0.5) * spacing;
      return {
        regiment: r,
        x: wx + rx * off,
        z: wz + rz * off,
        yawRad,
        width,
        ranks,
        formation: r.formation,
      };
    });
  }

  private updatePlacementPreview(clientX: number, clientY: number): void {
    const isTouchLongPose = this.touchPoseActive && this.poseAnchor !== null;
    if (!this.placementTool && !isTouchLongPose) {
      this.placementGhost = null;
      return;
    }
    const pt = this.screenToGround(clientX, clientY);
    this.hoverWorld = pt;
    if (!pt) {
      this.placementGhost = null;
      if (this.placementTool?.kind === 'regimentPose' && !this.poseAnchor) {
        this.formationGhost = null;
      }
      this.cb.onPlacementHover(null, clientX, clientY);
      return;
    }

    const sim = this.cb.getSim();
    if (isTouchLongPose || this.placementTool?.kind === 'regimentPose') {
      this.placementGhost = null;
      this.cb.onPlacementHover(null, clientX, clientY);
      const anchor = this.poseAnchor ?? pt;
      if (this.poseAnchor) {
        const dx = pt.x - this.poseAnchor.x;
        const dz = pt.z - this.poseAnchor.z;
        if (Math.hypot(dx, dz) > 0.6) {
          this.poseYawRad = Math.atan2(dx, dz);
        }
      } else {
        let cx = 0;
        let cz = 0;
        let cnt = 0;
        for (const id of this.selectedRegimentIds) {
          const r = sim.state.regiments.find((x) => x.id === id);
          if (r) {
            cx += r.x;
            cz += r.z;
            cnt++;
          }
        }
        if (cnt > 0 && Math.hypot(pt.x - cx / cnt, pt.z - cz / cnt) > 0.6) {
          this.poseYawRad = Math.atan2(pt.x - cx / cnt, pt.z - cz / cnt);
        }
      }
      const targets = this.computePoseTargets(anchor.x, anchor.z, this.poseYawRad);
      const first = targets[0];
      const units: FormationGhostUnitPreview[] = targets.map((t) => ({
        x: t.x,
        z: t.z,
        yawRad: t.yawRad,
        width: t.width,
        ranks: t.ranks,
        count: countAliveSoldiers(t.regiment),
        unitClass: UNIT_DEFS[t.regiment.unitType].unitClass,
        formation: t.formation,
      }));
      this.formationGhost = first
        ? {
            active: true,
            x: anchor.x,
            z: anchor.z,
            yawRad: this.poseYawRad,
            width: first.width,
            ranks: first.ranks,
            count: countAliveSoldiers(first.regiment),
            unitClass: UNIT_DEFS[first.regiment.unitType].unitClass,
            formation: first.formation,
            units,
          }
        : null;
      return;
    }
    if (!this.placementTool) return;

    if (this.placementTool.kind === 'building') {
      const snapped = this.snapBuildingPoint(pt);
      const reason = sim.validatePlacement(0, this.placementTool.buildingType, snapped.x, snapped.z, this.placementYawRad, true);
      this.lastHoverReason = reason;
      this.placementGhost = {
        active: true,
        mode: 'building',
        buildingType: this.placementTool.buildingType,
        x: snapped.x,
        z: snapped.z,
        yawRad: this.placementYawRad,
        valid: reason === 'ok',
      };
      this.cb.onPlacementHover(reason, clientX, clientY);
    } else if (this.placementTool.kind === 'gate') {
      let gateYaw = this.placementYawRad;
      let nearestWallDist = 5.5;
      for (const w of sim.state.walls) {
        if (!w.destroyed && w.side === 0) {
          const d = Math.hypot(w.x - pt.x, w.z - pt.z);
          if (d < nearestWallDist) {
            nearestWallDist = d;
            gateYaw = w.yawRad;
          }
        }
      }
      const valid =
        sim.terrain.waterDepthAt(pt.x, pt.z) <= 0.1 &&
        !sim.terrain.isImpassable(pt.x, pt.z) &&
        sim.state.sides[0].stock.timber >= 20 &&
        sim.state.sides[0].stock.stone >= 12;
      const reason: PlacementRejectionReason = valid ? 'ok' : sim.terrain.waterDepthAt(pt.x, pt.z) > 0.1 ? 'water' : 'insufficientResources';
      this.lastHoverReason = reason;
      this.placementGhost = {
        active: true,
        mode: 'gate',
        x: pt.x,
        z: pt.z,
        yawRad: gateYaw,
        valid,
      };
      this.cb.onPlacementHover(reason, clientX, clientY);
    } else if (this.placementTool.kind === 'rallyPoint') {
      this.placementGhost = null;
      this.lastHoverReason = 'ok';
      this.cb.onPlacementHover('ok', clientX, clientY);
    } else if (this.placementTool.kind === 'road' || this.placementTool.kind === 'wall') {
      // Road or Wall preview (supports both click-start -> click-end AND drag!)
      const start = this.lineDragStart ?? pt;
      const dist = Math.hypot(pt.x - start.x, pt.z - start.z);
      const isWall = this.placementTool.kind === 'wall';
      const stoneCost = isWall ? (dist >= 1.5 ? Math.max(1, Math.ceil((dist / 10) * 15)) : 1) : 1;
      const hasStone = sim.state.sides[0].stock.stone >= stoneCost;
      let terrainOk = sim.terrain.waterDepthAt(pt.x, pt.z) <= 0.1 && !sim.terrain.isImpassable(pt.x, pt.z);
      if (terrainOk && dist >= 1.8) {
        const steps = Math.max(2, Math.ceil(dist / 2.0));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const sx = start.x + (pt.x - start.x) * t;
          const sz = start.z + (pt.z - start.z) * t;
          if (sim.terrain.waterDepthAt(sx, sz) > 0.1 || sim.terrain.isImpassable(sx, sz)) {
            terrainOk = false;
            break;
          }
        }
      }
      const valid = terrainOk && hasStone;
      const reason: PlacementRejectionReason = !terrainOk ? 'blocked' : !hasStone ? 'insufficientResources' : 'ok';
      this.lastHoverReason = reason;
      this.placementGhost = {
        active: true,
        mode: this.placementTool.kind,
        x: start.x,
        z: start.z,
        x1: pt.x,
        z1: pt.z,
        yawRad: dist > 0.5 ? Math.atan2(-(pt.z - start.z), pt.x - start.x) : 0,
        valid,
      };
      this.cb.onPlacementHover(reason, clientX, clientY);
    }
  }

  private attachEvents(): void {
    const el = this.canvas;

    const buildPoseGhost = (anchorX: number, anchorZ: number, yawRad: number): FormationGhostPreview | null => {
      const targets = this.computePoseTargets(anchorX, anchorZ, yawRad);
      const first = targets[0];
      if (!first) return null;
      const units: FormationGhostUnitPreview[] = targets.map((t) => ({
        x: t.x,
        z: t.z,
        yawRad: t.yawRad,
        width: t.width,
        ranks: t.ranks,
        count: countAliveSoldiers(t.regiment),
        unitClass: UNIT_DEFS[t.regiment.unitType].unitClass,
        formation: t.formation,
      }));
      return {
        active: true,
        x: anchorX,
        z: anchorZ,
        yawRad,
        width: first.width,
        ranks: first.ranks,
        count: countAliveSoldiers(first.regiment),
        unitClass: UNIT_DEFS[first.regiment.unitType].unitClass,
        formation: first.formation,
        units,
      };
    };

    const onMouseDown = (e: MouseEvent): void => {
      if (!this.cb.isPlaying()) return;
      if (e.button === 0) {
        const pt = this.screenToGround(e.clientX, e.clientY);
        // Holding Ctrl + Left-click press-hold-drag activates Set Position immediately when troops are selected!
        if (!this.placementTool && e.ctrlKey && this.selectedRegimentIds.size > 0 && pt) {
          this.setPlacementTool({ kind: 'regimentPose' });
          this.poseAnchor = pt;
          this.poseJustAnchored = true;
          this.updatePlacementPreview(e.clientX, e.clientY);
          return;
        }
        if (this.placementTool) {
          if (pt) {
            if (this.placementTool.kind === 'regimentPose') {
              if (!this.poseAnchor) {
                this.poseAnchor = pt;
                this.poseJustAnchored = true;
                this.updatePlacementPreview(e.clientX, e.clientY);
              } else {
                this.poseJustAnchored = false;
              }
            } else if (this.placementTool.kind === 'building') {
              const snapped = this.snapBuildingPoint(pt);
              const ok = this.cb.onExecute({
                type: 'placeBuilding',
                side: 0,
                buildingType: this.placementTool.buildingType,
                x: snapped.x,
                z: snapped.z,
                yawRad: this.placementYawRad,
              });
              this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
              if (ok && !e.shiftKey) this.setPlacementTool(null);
            } else if (this.placementTool.kind === 'gate') {
              const ok = this.cb.onExecute({
                type: 'placeGate',
                side: 0,
                x: pt.x,
                z: pt.z,
                yawRad: this.placementYawRad,
              });
              this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
              if (ok && !e.shiftKey) this.setPlacementTool(null);
            } else if (this.placementTool.kind === 'rallyPoint') {
              const ok = this.cb.onExecute({
                type: 'setRallyPoint',
                side: 0,
                buildingId: this.placementTool.buildingId,
                x: pt.x,
                z: pt.z,
              });
              this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
              this.setPlacementTool(null);
            } else {
              // Road / Wall: if no start point yet, anchor start point; if start point already set, second click will complete on mouseup!
              if (!this.lineDragStart) {
                this.lineDragStart = pt;
                this.lineJustStarted = true;
              } else {
                this.lineJustStarted = false;
              }
            }
          }
          return;
        }

        // Start marquee / click selection
        this.leftDown = true;
        this.leftStartX = e.clientX;
        this.leftStartY = e.clientY;
      } else if (e.button === 2) {
        if (this.placementTool) {
          // First right-click cancels active start point; second right-click exits tool (docs/MANUAL.md §4.1)
          this.cancelPlacementStepOrTool();
          this.cb.onPlayUiSound('uiClick');
          return;
        }
        this.rightDown = true;
        this.rightStartX = e.clientX;
        this.rightStartY = e.clientY;
        this.rightStartWorld = this.screenToGround(e.clientX, e.clientY);
        // FPS/marchland controls: with troops selected, pressing & holding RMB at the target spot + dragging mouse rotates facing live!
        this.rightFormationDrag = this.selectedRegimentIds.size > 0 && this.rightStartWorld !== null;
      }
    };

    const onMouseMove = (e: MouseEvent): void => {
      if (!this.cb.isPlaying()) return;
      if (performance.now() - this.lastTouchMs < 600) return;
      if (this.placementTool) {
        this.updatePlacementPreview(e.clientX, e.clientY);
        return;
      }

      if (this.leftDown) {
        this.cb.onWorldHover?.(null, e.clientX, e.clientY);
        const dx = e.clientX - this.leftStartX;
        const dy = e.clientY - this.leftStartY;
        if (Math.hypot(dx, dy) > 6) {
          this.marqueeEl.classList.remove('hidden');
          const x = Math.min(this.leftStartX, e.clientX);
          const y = Math.min(this.leftStartY, e.clientY);
          this.marqueeEl.style.left = `${x}px`;
          this.marqueeEl.style.top = `${y}px`;
          this.marqueeEl.style.width = `${Math.abs(dx)}px`;
          this.marqueeEl.style.height = `${Math.abs(dy)}px`;
        }
      } else if (!this.rightDown && this.cb.onWorldHover) {
        const now = performance.now();
        if (now - this.lastHoverEvalMs >= 100) {
          this.lastHoverEvalMs = now;
          const pt = this.screenToGround(e.clientX, e.clientY);
          if (!pt) {
            this.cb.onWorldHover(null, e.clientX, e.clientY);
          } else {
            const sim = this.cb.getSim();
            let desc: string | null = null;
            const s = STRINGS[this.cb.getLang()];
            const ownerOf = (side: SideId): string => [s.pointsMine, s.jumpRival1Btn, s.jumpRival2Btn][side]!;
            const reg = this.pickNearestRegiment(pt.x, pt.z, undefined, 7.5);
            if (reg) {
              const alive = countAliveSoldiers(reg);
              desc = `${s.units[reg.unitType]} · ${alive}/${reg.soldiers.length} (${ownerOf(reg.side)})${reg.routing ? ` · ${s.hoverRouting}` : ''}`;
            } else {
              const bId = this.pickNearestBuilding(pt.x, pt.z);
              if (bId !== null) {
                const b = sim.state.buildings.find((x) => x.id === bId);
                if (b) {
                  desc = `${s.buildings[b.type]} ${s.levelLabel}${b.level} · ${Math.round(b.hp)}/${b.maxHp} (${ownerOf(b.side)})`;
                }
              } else {
                const cp = sim.state.capturePoints.find((c) => Math.hypot(c.x - pt.x, c.z - pt.z) < 11);
                if (cp) {
                  const pct = Math.min(100, Math.round((cp.captureProgressS / 15) * 100));
                  desc = `${cp.label} · ${pct}%`;
                } else if (sim.terrain.waterDepthAt(pt.x, pt.z) > 0.05) {
                  desc = s.hoverWater;
                } else if (sim.nav.isForestCellAt(pt.x, pt.z)) {
                  desc = s.hoverForest;
                }
              }
            }
            this.cb.onWorldHover(desc, e.clientX, e.clientY);
          }
        }
      }

      if (this.rightDown && this.rightFormationDrag && this.rightStartWorld) {
        const dragPx = Math.hypot(e.clientX - this.rightStartX, e.clientY - this.rightStartY);
        if (dragPx > 10) {
          const cur = this.screenToGround(e.clientX, e.clientY);
          if (cur) {
            const dx = cur.x - this.rightStartWorld.x;
            const dz = cur.z - this.rightStartWorld.z;
            // Marchland dragFacing: drag vector defines the formation front line; units face left of drag through full 360° without 180° flips!
            let yawRad = this.poseYawRad;
            if (Math.hypot(dx, dz) > 0.5) {
              yawRad = Math.atan2(dx, dz) + Math.PI * 0.5;
              if (yawRad > Math.PI) yawRad -= Math.PI * 2;
            }
            this.poseYawRad = yawRad;
            const midX = (this.rightStartWorld.x + cur.x) * 0.5;
            const midZ = (this.rightStartWorld.z + cur.z) * 0.5;
            this.formationGhost = buildPoseGhost(midX, midZ, yawRad);
          }
        }
      }
    };

    const onMouseUp = (e: MouseEvent): void => {
      if (!this.cb.isPlaying()) return;
      if (e.button === 0) {
        // Regiment Target Position & Mouse Rotation tool (`regimentPose`):
        // Press & hold + drag to rotate & release to confirm, OR click -> move mouse -> click to confirm!
        if (this.placementTool && this.placementTool.kind === 'regimentPose' && this.poseAnchor) {
          const endPt = this.screenToGround(e.clientX, e.clientY) ?? this.hoverWorld;
          const dist = endPt ? Math.hypot(endPt.x - this.poseAnchor.x, endPt.z - this.poseAnchor.z) : 0;
          if (this.poseJustAnchored && dist < 2.2) {
            this.poseJustAnchored = false;
            this.cb.onPlayUiSound('uiClick');
            return;
          }
          if (endPt && dist >= 0.6) {
            this.poseYawRad = Math.atan2(endPt.x - this.poseAnchor.x, endPt.z - this.poseAnchor.z);
          }
          const targets = this.computePoseTargets(this.poseAnchor.x, this.poseAnchor.z, this.poseYawRad);
          for (const t of targets) {
            const uDef = UNIT_DEFS[t.regiment.unitType];
            const canRun = uDef.runSpeedMs > uDef.walkSpeedMs + 0.05;
            this.cb.onExecute({
              type: 'issueOrder',
              side: 0,
              regimentIds: [t.regiment.id],
              order: {
                kind: canRun && Boolean(t.regiment.runMode) ? 'run' : 'march',
                x: t.x,
                z: t.z,
                facingYawRad: t.yawRad,
                width: t.width,
                ranks: t.ranks,
              },
              queue: e.shiftKey,
            });
          }
          this.cb.onPlayUiSound('uiClick');
          this.poseAnchor = null;
          this.poseJustAnchored = false;
          this.formationGhost = null;
          if (!e.shiftKey) this.setPlacementTool(null);
          return;
        }

        // Road or Wall: supports BOTH click-start -> click-end AND press-drag-release!
        if (this.placementTool && (this.placementTool.kind === 'road' || this.placementTool.kind === 'wall') && this.lineDragStart) {
          const endPt = this.screenToGround(e.clientX, e.clientY) ?? this.hoverWorld;
          const minLen = this.placementTool.kind === 'wall' ? 1.8 : 1.5;
          const dist = endPt ? Math.hypot(endPt.x - this.lineDragStart.x, endPt.z - this.lineDragStart.z) : 0;

          if (this.lineJustStarted && dist < minLen) {
            // First click anchored the start point (`klik — początek`); wait for second click at end point!
            this.lineJustStarted = false;
            this.cb.onPlayUiSound('uiClick');
            return;
          }

          if (endPt && dist >= minLen) {
            const ok = this.cb.onExecute(
              this.placementTool.kind === 'road'
                ? { type: 'placeRoad', side: 0, x0: this.lineDragStart.x, z0: this.lineDragStart.z, x1: endPt.x, z1: endPt.z }
                : { type: 'placeWall', side: 0, x0: this.lineDragStart.x, z0: this.lineDragStart.z, x1: endPt.x, z1: endPt.z },
            );
            this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
            if (ok && e.shiftKey) {
              // Shift chains next segment from the end point (docs/MANUAL.md §4.1)!
              this.lineDragStart = endPt;
              this.lineJustStarted = false;
              return;
            }
            this.lineDragStart = null;
            this.lineJustStarted = false;
            if (ok && !e.shiftKey) this.setPlacementTool(null);
          } else {
            this.cb.onPlayUiSound('uiError');
          }
          return;
        }

        if (!this.leftDown) return;
        this.leftDown = false;
        this.marqueeEl.classList.add('hidden');

        const dragDist = Math.hypot(e.clientX - this.leftStartX, e.clientY - this.leftStartY);
        const sim = this.cb.getSim();

        if (dragDist > 8) {
          // Box-select all player regiments inside marquee rectangle!
          const minX = Math.min(this.leftStartX, e.clientX);
          const maxX = Math.max(this.leftStartX, e.clientX);
          const minY = Math.min(this.leftStartY, e.clientY);
          const maxY = Math.max(this.leftStartY, e.clientY);
          const found: number[] = [];
          for (const r of sim.state.regiments) {
            if (r.side !== 0 || r.garrisonedInBuildingId !== null || countAliveSoldiers(r) === 0) continue;
            const sy = sim.terrain.heightAt(r.x, r.z) + 1.0;
            const scr = this.worldToScreen(r.x, sy, r.z);
            if (scr.visible && scr.x >= minX && scr.x <= maxX && scr.y >= minY && scr.y <= maxY) {
              found.push(r.id);
            }
          }
          if (e.ctrlKey || e.metaKey) {
            for (const id of found) this.selectedRegimentIds.delete(id);
            this.cb.onSelectionChanged();
          } else {
            this.selectRegiments(found, e.shiftKey);
          }
          if (found.length > 0) this.cb.onPlayUiSound('uiClick');
        } else {
          // Single-click pick (friendly regiment first, then building!)
          const pt = this.screenToGround(e.clientX, e.clientY);
          if (!pt) return;
          const reg = this.pickNearestRegiment(pt.x, pt.z, 0, 7.5);
          if (reg) {
            if (e.ctrlKey || e.metaKey) {
              if (this.selectedRegimentIds.has(reg.id)) {
                this.selectedRegimentIds.delete(reg.id);
                this.cb.onSelectionChanged();
              } else {
                this.selectRegiments([reg.id], true);
              }
              this.cb.onPlayUiSound('uiClick');
              return;
            }
            const now = performance.now();
            if (this.lastLeftClickRegId === reg.id && now - this.lastLeftClickMs < 380) {
              // Double-click selects all friendly regiments of same unitType!
              const sameType = sim.state.regiments
                .filter((r) => r.side === 0 && r.unitType === reg.unitType && countAliveSoldiers(r) > 0)
                .map((r) => r.id);
              this.selectRegiments(sameType, e.shiftKey);
            } else {
              this.selectRegiments([reg.id], e.shiftKey);
            }
            this.lastLeftClickRegId = reg.id;
            this.lastLeftClickMs = now;
            this.cb.onPlayUiSound('uiClick');
            return;
          }
          const bId = this.pickNearestBuilding(pt.x, pt.z);
          this.selectBuilding(bId);
          if (bId !== null) this.cb.onPlayUiSound('uiClick');
        }
      } else if (e.button === 2 && this.rightDown) {
        this.rightDown = false;
        const dragDist = Math.hypot(e.clientX - this.rightStartX, e.clientY - this.rightStartY);

        if (this.rightFormationDrag && dragDist > 10 && this.rightStartWorld && this.formationGhost) {
          const targets = this.computePoseTargets(this.formationGhost.x, this.formationGhost.z, this.poseYawRad);
          for (const t of targets) {
            const uDef = UNIT_DEFS[t.regiment.unitType];
            const canRun = uDef.runSpeedMs > uDef.walkSpeedMs + 0.05;
            this.cb.onExecute({
              type: 'issueOrder',
              side: 0,
              regimentIds: [t.regiment.id],
              order: {
                kind: canRun && Boolean(t.regiment.runMode) ? 'run' : 'march',
                x: t.x,
                z: t.z,
                facingYawRad: t.yawRad,
                width: t.width,
                ranks: t.ranks,
              },
              queue: e.shiftKey,
            });
          }
          this.formationGhost = null;
          this.rightFormationDrag = false;
          this.cb.onPlayUiSound('uiClick');
          return;
        }
        this.formationGhost = null;
        this.rightFormationDrag = false;

        // Short right-click (< 10 px drag -> not a camera orbit!) issues tactical context order or closes building menu
        if (dragDist <= 10 && this.selectedRegimentIds.size > 0) {
          const pt = this.screenToGround(e.clientX, e.clientY);
          if (pt) {
            const now = performance.now();
            const doubleRight = now - this.lastRightClickMs < 360;
            this.lastRightClickMs = now;
            this.issueContextOrderAt(pt.x, pt.z, e.shiftKey, doubleRight);
          }
        } else if (dragDist <= 10 && this.selectedBuildingId !== null) {
          const sim = this.cb.getSim();
          const selB = sim.state.buildings.find((b) => b.id === this.selectedBuildingId && b.side === 0 && b.hp > 0);
          const canRally =
            selB &&
            selB.buildProgress >= 1 &&
            (selB.type === 'barracks' || selB.type === 'gunFoundry' || selB.type === 'keep' || selB.type === 'stable');
          const pt = canRally ? this.screenToGround(e.clientX, e.clientY) : null;
          if (canRally && pt) {
            const ok = this.cb.onExecute({
              type: 'setRallyPoint',
              side: 0,
              buildingId: selB.id,
              x: pt.x,
              z: pt.z,
            });
            this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
          } else {
            this.selectBuilding(null);
          }
        }
      }
    };

    // Touch controls:
    //  - regimentPose tool: 1-finger touch down anchors target, drag aims facing live, lift issues positioned orders
    //  - road / wall tool: 2-tap placement (tap start -> tap end, chains start point; 1-finger pan works between taps!)
    //  - building / gate tool: tap places with current rotation (↻ Obróć button rotates)
    //  - normal play: tap selects regiment/building (respects + Multi & double-tap same type), tap enemy attacks,
    //    tap empty ground or long-press (380 ms) issues context move/attack/garrison order!
    const onTouchStart = (e: TouchEvent): void => {
      if (!this.cb.isPlaying() || e.touches.length !== 1) {
        if (this.touchLongPressTimer !== null) {
          window.clearTimeout(this.touchLongPressTimer);
          this.touchLongPressTimer = null;
        }
        if (this.touchPoseActive) {
          this.touchPoseActive = false;
          this.poseAnchor = null;
          this.formationGhost = null;
        }
        return;
      }
      const t = e.touches[0]!;
      this.touchStartX = t.clientX;
      this.touchStartY = t.clientY;
      this.lastTouchMs = performance.now();
      this.cb.onWorldHover?.(null, 0, 0);

      // Active `⌖ Ustaw szyk` (regimentPose): touch down immediately anchors spot & starts live facing rotation!
      if (this.placementTool?.kind === 'regimentPose' && this.selectedRegimentIds.size > 0) {
        const pt = this.screenToGround(t.clientX, t.clientY);
        if (pt) {
          this.poseAnchor = pt;
          this.touchPoseActive = true;
          this.updatePlacementPreview(t.clientX, t.clientY);
        }
        return;
      }

      // Direct tablet Long-Press (280 ms) + Drag on open battlefield -> enters live unit positioning & facing rotation!
      if (this.selectedRegimentIds.size > 0 && !this.placementTool) {
        const sx = t.clientX;
        const sy = t.clientY;
        this.touchLongPressTimer = window.setTimeout(() => {
          this.touchLongPressTimer = null;
          const pt = this.screenToGround(sx, sy);
          if (!pt || this.selectedRegimentIds.size === 0) return;
          navigator.vibrate?.(18);
          this.poseAnchor = pt;
          this.touchPoseActive = true;
          this.updatePlacementPreview(sx, sy);
        }, 280);
      }
    };

    const onTouchMove = (e: TouchEvent): void => {
      if (this.touchPoseActive && this.poseAnchor && e.touches.length === 1) {
        const t = e.touches[0]!;
        this.updatePlacementPreview(t.clientX, t.clientY);
        return;
      }
      if (this.touchLongPressTimer !== null && e.touches.length === 1) {
        const t = e.touches[0]!;
        if (Math.hypot(t.clientX - this.touchStartX, t.clientY - this.touchStartY) > 14) {
          window.clearTimeout(this.touchLongPressTimer);
          this.touchLongPressTimer = null;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent): void => {
      if (this.touchLongPressTimer !== null) {
        window.clearTimeout(this.touchLongPressTimer);
        this.touchLongPressTimer = null;
      }
      if (!this.cb.isPlaying() || e.changedTouches.length !== 1 || e.touches.length > 0) return;
      const t = e.changedTouches[0]!;

      // Finish touch positioning (from either `⌖ Ustaw szyk` button OR direct long-press + drag) on finger lift!
      if (this.touchPoseActive && this.poseAnchor) {
        this.updatePlacementPreview(t.clientX, t.clientY);
        const targets = this.computePoseTargets(this.poseAnchor.x, this.poseAnchor.z, this.poseYawRad);
        for (const tr of targets) {
          const uDef = UNIT_DEFS[tr.regiment.unitType];
          const canRun = uDef.runSpeedMs > uDef.walkSpeedMs + 0.05;
          this.cb.onExecute({
            type: 'issueOrder',
            side: 0,
            regimentIds: [tr.regiment.id],
            order: {
              kind: canRun && Boolean(tr.regiment.runMode) ? 'run' : 'march',
              x: tr.x,
              z: tr.z,
              facingYawRad: tr.yawRad,
              width: tr.width,
              ranks: tr.ranks,
            },
            queue: false,
          });
        }
        this.touchPoseActive = false;
        this.poseAnchor = null;
        this.formationGhost = null;
        this.cb.onPlayUiSound('uiClick');
        if (this.placementTool?.kind === 'regimentPose') this.setPlacementTool(null);
        return;
      }

      if (Math.hypot(t.clientX - this.touchStartX, t.clientY - this.touchStartY) > 14) return;

      const pt = this.screenToGround(t.clientX, t.clientY);
      if (!pt) return;
      if (this.placementTool) {
        if (this.placementTool.kind === 'rallyPoint') {
          const ok = this.cb.onExecute({
            type: 'setRallyPoint',
            side: 0,
            buildingId: this.placementTool.buildingId,
            x: pt.x,
            z: pt.z,
          });
          this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
          this.setPlacementTool(null);
        } else if (this.placementTool.kind === 'building') {
          const snapped = this.snapBuildingPoint(pt);
          // On grid snap, default the door toward a bordering street automatically
          const facings = this.streetFacingsForPoint(this.placementTool.buildingType, snapped.x, snapped.z);
          if (facings && facings.length > 0) {
            const norm = ((this.placementYawRad % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
            if (!facings.some((f) => Math.abs(f - norm) < 0.25)) {
              this.placementYawRad = facings[0]!;
            }
          }
          this.touchPendingPlacement = {
            kind: 'building',
            buildingType: this.placementTool.buildingType,
            x: snapped.x,
            z: snapped.z,
          };
          this.refreshTouchPendingGhost();
          this.cb.onPlayUiSound('uiClick');
        } else if (this.placementTool.kind === 'gate') {
          this.touchPendingPlacement = { kind: 'gate', x: pt.x, z: pt.z };
          this.refreshTouchPendingGhost();
          this.cb.onPlayUiSound('uiClick');
        } else if (this.placementTool.kind === 'road' || this.placementTool.kind === 'wall') {
          if (!this.lineDragStart) {
            // 1st tap: anchor start point & show visual marker on the ground
            this.lineDragStart = pt;
            this.updatePlacementPreview(t.clientX, t.clientY);
            this.cb.onPlayUiSound('uiClick');
          } else {
            // 2nd tap: build road or wall segment from start -> end, then chain start point for continuous runs!
            const ok = this.cb.onExecute({
              type: this.placementTool.kind === 'road' ? 'placeRoad' : 'placeWall',
              side: 0,
              x0: this.lineDragStart.x,
              z0: this.lineDragStart.z,
              x1: pt.x,
              z1: pt.z,
            });
            this.cb.onPlayUiSound(ok ? 'uiClick' : 'uiError');
            if (ok) {
              this.lineDragStart = pt;
              this.updatePlacementPreview(t.clientX, t.clientY);
            } else {
              this.lineDragStart = null;
              this.placementGhost = null;
            }
          }
        }
        return;
      }

      const sim = this.cb.getSim();
      const reg = this.pickNearestRegiment(pt.x, pt.z, 0, 9.5);
      if (reg) {
        if (this.multiSelectMode) {
          this.toggleRegimentSelection(reg.id);
        } else {
          const now = performance.now();
          if (this.lastTouchTapRegId === reg.id && now - this.lastTouchTapMs < 420) {
            const sameType = sim.state.regiments
              .filter((r) => r.side === 0 && r.unitType === reg.unitType && countAliveSoldiers(r) > 0)
              .map((r) => r.id);
            this.selectRegiments(sameType, false);
          } else {
            this.selectRegiments([reg.id], false);
          }
          this.lastTouchTapRegId = reg.id;
          this.lastTouchTapMs = now;
        }
        this.cb.onPlayUiSound('uiClick');
        return;
      }

      // If troops are selected and user taps an enemy regiment directly:
      // 1st tap = attack (walk / shoot at range); 2nd tap within 480 ms = run/charge (melee) or run-to-range & shoot (ranged)!
      if (this.selectedRegimentIds.size > 0) {
        const enemyReg = this.pickNearestRegiment(pt.x, pt.z, 'enemy', 10.5);
        if (enemyReg) {
          const now = performance.now();
          const isDoubleTap = this.lastTouchOrderEnemyId === enemyReg.id && now - this.lastTouchOrderMs < 480;
          this.lastTouchOrderMs = now;
          this.lastTouchOrderEnemyId = enemyReg.id;
          this.lastTouchOrderX = enemyReg.x;
          this.lastTouchOrderZ = enemyReg.z;
          this.issueContextOrderAt(enemyReg.x, enemyReg.z, false, isDoubleTap);
          return;
        }
      }

      const bId = this.pickNearestBuilding(pt.x, pt.z);
      if (bId !== null) {
        const b = sim.state.buildings.find((x) => x.id === bId);
        // If troops are selected and user taps an ENEMY building, attack it (double tap = run)!
        if (b && b.side !== 0 && this.selectedRegimentIds.size > 0) {
          const now = performance.now();
          const isDoubleTap =
            this.lastTouchOrderEnemyId === -1000 - b.id && now - this.lastTouchOrderMs < 480;
          this.lastTouchOrderMs = now;
          this.lastTouchOrderEnemyId = -1000 - b.id;
          this.issueContextOrderAt(b.x, b.z, false, isDoubleTap);
        } else {
          this.selectBuilding(bId);
          this.cb.onPlayUiSound('uiClick');
        }
      } else if (this.selectedRegimentIds.size > 0) {
        // 1st tap on ground = march; 2nd tap near same spot within 480 ms = run / gallop!
        const now = performance.now();
        const isDoubleTap =
          this.lastTouchOrderEnemyId === -1 &&
          now - this.lastTouchOrderMs < 480 &&
          Math.hypot(pt.x - this.lastTouchOrderX, pt.z - this.lastTouchOrderZ) < 20;
        this.lastTouchOrderMs = now;
        this.lastTouchOrderEnemyId = -1;
        this.lastTouchOrderX = pt.x;
        this.lastTouchOrderZ = pt.z;
        this.issueContextOrderAt(pt.x, pt.z, false, isDoubleTap);
      } else if (this.selectedBuildingId !== null) {
        this.selectBuilding(null);
      }
    };

    el.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });

    this.cleanupFns.push(() => {
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
    });
  }

  getLastHoverReason(): PlacementRejectionReason | null {
    return this.lastHoverReason;
  }

  dispose(): void {
    for (const fn of this.cleanupFns) fn();
    this.marqueeEl.remove();
  }
}
