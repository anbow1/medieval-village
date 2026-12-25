import { Frustum, Matrix4, type PerspectiveCamera } from 'three/webgpu';

// What the camera sees, asked man by man. The armies, the townsfolk and the animals are instanced meshes the
// view fills each frame; one mesh holds men all over the map, so the renderer can only draw it whole. The
// views therefore leave out whoever stands outside the picture. Ported from Marchland, where 1.6 of 2.1
// million triangles in the town were men off screen.

/** Until `set` is called it sees everything, and all of it near (the galleries in src/tools). */
export class ViewCull {
  private readonly frustum = new Frustum();
  private readonly m = new Matrix4();
  private x = 0;
  private y = 0;
  private z = 0;
  private marginM = 0;
  /** Pixels a metre covers one metre from the camera: divided by the distance, how big a thing is on the screen. */
  private pxPerM = Number.POSITIVE_INFINITY;
  private looking = false;
  private nearOnly = false;

  /**
   * Call once a frame, when the camera stands where it will draw from. Whoever stands up to `shadowReachM`
   * outside the picture is still drawn: his shadow may fall into it. `nearOnly`: the weak presets also leave
   * out whoever stands farther than the view draws his kind (`within`). `detailReach`: how many times farther
   * than usual things keep their full models (Ultra).
   */
  set(camera: PerspectiveCamera, viewportHeightPx: number, shadowReachM: number, nearOnly = false, detailReach = 1): void {
    this.looking = true;
    this.nearOnly = nearOnly;
    camera.updateMatrixWorld();
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m, camera.coordinateSystem, camera.reversedDepth);
    this.x = camera.position.x;
    this.y = camera.position.y;
    this.z = camera.position.z;
    this.marginM = shadowReachM;
    this.pxPerM = (detailReach * viewportHeightPx) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }

  /** Whether a ball of this radius round a point (or the shadow it casts) may show in the picture. */
  sees(x: number, y: number, z: number, radiusM: number): boolean {
    if (!this.looking) return true;
    const r = -(radiusM + this.marginM);
    for (const p of this.frustum.planes) {
      if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < r) return false;
    }
    return true;
  }

  /** `sees`, and on the weak presets no farther than `reachM` from the camera. */
  within(x: number, y: number, z: number, radiusM: number, reachM: number): boolean {
    if (this.nearOnly && this.distanceSq(x, y, z) > reachM * reachM) return false;
    return this.sees(x, y, z, radiusM);
  }

  /** How far from the camera a detail of this size (m) is as small as `px` pixels, squared. */
  smallFromSq(detailM: number, px: number): number {
    return ((this.pxPerM * detailM) / px) ** 2;
  }

  distanceSq(x: number, y: number, z: number): number {
    return (x - this.x) ** 2 + (y - this.y) ** 2 + (z - this.z) ** 2;
  }
}
