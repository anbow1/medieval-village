// WebGPU + WebGL2 single-path stage: HDR pass + MRT velocity -> TRAA -> sun shafts -> bloom ->
// exposure + ACES/AgX tone map + sRGB (once) -> CAS-style sharpen (playbook §1, GUIDE.md §4).

import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  HalfFloatType,
  NeutralToneMapping,
  NoToneMapping,
  PerspectiveCamera,
  RenderPipeline,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGPURenderer,
  type Node,
} from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  clamp,
  convertToTexture,
  dot,
  float,
  int,
  ivec2,
  max,
  min,
  mix,
  mrt,
  output,
  pass,
  pow,
  renderOutput,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
  velocity,
} from 'three/tsl';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { isHighOrUltra, CAMERA, QUALITY_PRESETS, type GovernorStep, type QualityPreset, type ToneMappingChoice } from '../config.ts';
import { FORCE_GL_KEY, isWeakGpu, shouldPreferWebGL, triggerWebGLFallback } from '../ui/gfxReport.ts';
import { installWebGpuCompat } from './webgpuCompat.ts';
import { shareStaticInstanceShaders } from './instancing.ts';
import { noteReversedDepth } from './decals.ts';
import { FrameWatch, PassTimer } from './perf.ts';
import { warmAllPipelines, warmPipelinesInBatches } from './warmup.ts';
import { webglContextLost } from '../ui/gfxReport.ts';

/** Colour strength and mid-tone contrast before the tone map: 1 leaves the picture as it was lit. */
const GRADE_SATURATION = 0.98;
const GRADE_CONTRAST = 1.02;
/** The meter's middle grey is what a grey card needs; a village of soil, timber and grass is darker than the card. */
const PICTURE_GAIN = 1.3;

/** Ambient occlusion (from Marchland): how far a corner darkens (m), and the brightness and distance past which it does not. */
const AO_RADIUS_M = 1.6;
const AO_LIT = [0.35, 1.1] as const;
const AO_FADE_M = [140, 320] as const;

export interface StageOptions {
  readonly container: HTMLElement;
  readonly quality: QualityPreset;
  readonly toneMapping: ToneMappingChoice;
}

export class RenderStage {
  readonly renderer: WebGPURenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly passTimer: PassTimer;
  pipeline: RenderPipeline | null;
  /** Shade in corners, under eaves and around feet: on the temporal path until the device proves too slow for it. `?ao` keeps it whatever the frame time (captures). */
  private occlusion = !new URLSearchParams(location.search).has('noao');
  private readonly keepOcclusion = new URLSearchParams(location.search).has('ao');
  private readonly watch = new FrameWatch();
  readonly quality: QualityPreset;
  readonly toneMapping: ToneMappingChoice;

  private readonly uSunScreenPos = uniform(new Vector2(0.5, 0.5));
  private readonly uSunShaftWeight = uniform(float(0.0));
  private readonly uSunShaftSamples = uniform(int(0));
  private readonly uSunShaftTint = uniform(new Vector3(1, 0.94, 0.82));
  private readonly uRelativeExposure = uniform(float(PICTURE_GAIN));
  private readonly uSharpenStrength = uniform(float(0.3));
  private readonly uTexelSize = uniform(new Vector2(1 / 1280, 1 / 720));
  private readonly uViewportSize = uniform(new Vector2(1280, 720));
  private bloomNode: ReturnType<typeof bloom> | null = null;

  private baseDpr = 1;
  private renderScale = 1;
  /** The canvas takes its new size at the next frame, just before it is drawn: setting it clears the picture, and between two frames that shows as a black flash. */
  private resizePending = false;
  /** Called when the picture's shape changed (the shadow cascades follow it). */
  onResized: (() => void) | null = null;
  private lastWidth = 0;
  private lastHeight = 0;
  private readonly tmpVec3 = new Vector3();

  private constructor(
    renderer: WebGPURenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    passTimer: PassTimer,
    quality: QualityPreset,
    toneMapping: ToneMappingChoice,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.passTimer = passTimer;
    this.quality = quality;
    this.toneMapping = toneMapping;

    const qCfg = QUALITY_PRESETS[quality];
    this.uSunShaftSamples.value = qCfg.sunShaftSamples;
    this.uSharpenStrength.value = qCfg.sharpenStrength;
    if (!qCfg.traaEnabled) {
      // Minimal preset for low-end / 3 GB mobile & tablet GPUs (iPad 7, Tab S2 / Adreno 510):
      // render directly to the canvas framebuffer with built-in tone mapping — zero HalfFloatType FBO,
      // zero MRT, zero post-processing passes (halves VRAM & works on older WebGL2 drivers).
      renderer.toneMapping = this.toneMappingEnum;
      renderer.toneMappingExposure = PICTURE_GAIN;
      this.pipeline = null;
      return;
    }
    this.pipeline = this.buildPipeline();
  }

  private buildPipeline(): RenderPipeline {
    const { renderer, scene, camera, quality } = this;
    const qCfg = QUALITY_PRESETS[quality];
    // Temporal AA needs a velocity MRT which adds 4 previous-instance-matrix attributes on instanced meshes,
    // pushing skinned figures past WebGL2's 16-attribute cap (iPad Safari rejects them at 19).
    // Gate TRAA + velocity MRT strictly to High + WebGPU; use FXAA without velocity MRT on WebGL2 & Low!
    const useTemporal = this.temporal;

    // 1. HDR scene pass (MRT velocity only when temporal AA is active).
    const scenePass = pass(scene, camera, { type: HalfFloatType });
    if (useTemporal) {
      scenePass.setMRT(mrt({ output, velocity }));
    }

    const sceneColor = scenePass.getTextureNode('output');
    const sceneDepth = scenePass.getTextureNode('depth');

    // 2. AA stage: TRAA on High WebGPU, FXAA without velocity MRT on WebGL2 / Low.
    let litColor = sceneColor as unknown as Node<'vec4'>;
    if (useTemporal && this.occlusion) {
      const shade = ao(sceneDepth, null as unknown as Node<'vec3'>, camera);
      // Half the picture on Ultra too: at full size it finds every blade of grass and the meadow fills with black dots
      shade.resolutionScale = 0.5;
      shade.useTemporalFiltering = true;
      shade.radius.value = AO_RADIUS_M;
      shade.samples.value = qCfg.occlusionSamples;
      const eyeM = scenePass.getViewZNode().negate();
      const lit = smoothstep(AO_LIT[0], AO_LIT[1], dot(sceneColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
      const open = max(lit, smoothstep(AO_FADE_M[0], AO_FADE_M[1], eyeM));
      litColor = vec4(sceneColor.rgb.mul(mix(shade.getTextureNode().r, float(1), open)), sceneColor.a) as unknown as Node<'vec4'>;
    }
    const aaNode = useTemporal
      ? traa(litColor, sceneDepth, scenePass.getTextureNode('velocity'), camera)
      : fxaa(sceneColor);
    const aaTex = convertToTexture(aaNode);

    // 3. Screen-space radial sun shafts sampling sky pixels only (reversed depth <= 0.0001 on WebGPU High).
    const sunShafts = Fn(() => {
      const accum = float(0.0).toVar();
      const samples = this.uSunShaftSamples;
      const weight = this.uSunShaftWeight;
      const maxCoord = this.uViewportSize.sub(vec2(1.0));
      If(samples.greaterThan(int(0)).and(weight.greaterThan(0.001)), () => {
        const uv0 = screenUV;
        const delta = this.uSunScreenPos.sub(uv0).div(float(samples).max(1.0));
        const coord = uv0.toVar();
        const decay = float(1.0).toVar();
        Loop(samples, () => {
          coord.addAssign(delta);
          const clampedUv = clamp(coord, vec2(0.001), vec2(0.999));
          const texel = ivec2(clamp(clampedUv.mul(this.uViewportSize), vec2(0.0), maxCoord));
          const d = sceneDepth.load(texel).r;
          const isSky = useTemporal
            ? float(1.0).sub(clamp(d.mul(5000.0), 0.0, 1.0))
            : smoothstep(float(0.9995), float(0.99999), d);
          accum.addAssign(isSky.mul(decay));
          decay.mulAssign(0.94);
        });
        accum.divAssign(float(samples).max(1.0));
      });
      return this.uSunShaftTint.mul(accum.mul(weight));
    });

    const withShafts = vec4(aaTex.rgb.add(sunShafts()), aaTex.a);

    // 4. Physical bloom (subtle highlight halo on sunlit steel/water) + pre-tonemap linear HDR film grade (Marchland PLAYBOOK §2).
    this.bloomNode = bloom(withShafts, qCfg.bloomStrength, qCfg.bloomRadius, qCfg.bloomThreshold);
    const hdrRaw = max(withShafts.rgb.add(this.bloomNode.rgb).mul(this.uRelativeExposure), vec3(0.0));
    const hdrLuma = dot(hdrRaw, vec3(0.2126, 0.7152, 0.0722));
    // The scans and the sunlight bring their own colour: more saturation than they have turned roofs to orange plastic
    // and more contrast sank every shadow to black. What is left is a hint of cool shade against warm sun and the vignette.
    const hdrSat = max(mix(vec3(hdrLuma), hdrRaw, float(GRADE_SATURATION)), vec3(0.0));
    const hdrCon = pow(hdrSat.div(float(0.18)), vec3(GRADE_CONTRAST)).mul(float(0.18));
    const toLight = hdrLuma.div(hdrLuma.add(float(0.18)));
    const splitTint = mix(vec3(0.99, 1.0, 1.03), vec3(1.01, 1.0, 0.985), toLight);
    const vc = screenUV.sub(vec2(0.5));
    const vig = float(1.0).sub(smoothstep(float(0.18), float(0.56), dot(vc, vc)).mul(0.08));
    const hdrCombined = vec4(hdrCon.mul(splitTint).mul(vig), float(1.0));

    // 5. Tone map + sRGB output transform ONCE (Khronos Neutral preserves scan hue fidelity without greying).
    const toneMapped = renderOutput(hdrCombined, this.toneMappingEnum, SRGBColorSpace);
    const srgbTex = convertToTexture(toneMapped);

    // 6. 5-tap CAS-style contrast-adaptive sharpen in sRGB (wins back TRAA/FXAA softness).
    const casSharpen = Fn(() => {
      const uv0 = screenUV;
      const c = srgbTex.sample(uv0).rgb;
      const dx = vec2(this.uTexelSize.x, float(0.0));
      const dy = vec2(float(0.0), this.uTexelSize.y);
      const n = srgbTex.sample(uv0.add(dy)).rgb;
      const s = srgbTex.sample(uv0.sub(dy)).rgb;
      const e = srgbTex.sample(uv0.add(dx)).rgb;
      const w = srgbTex.sample(uv0.sub(dx)).rgb;

      const mn = min(c, min(min(n, s), min(e, w)));
      const mx = max(c, max(max(n, s), max(e, w)));
      const amp = clamp(min(mn, vec3(1.0).sub(mx)).div(max(mx, vec3(0.001))), 0.0, 1.0);
      const localAvg = n.add(s).add(e).add(w).mul(0.25);
      const sharpened = clamp(c.add(c.sub(localAvg).mul(amp).mul(this.uSharpenStrength.mul(1.8))), 0.0, 1.0);
      const baseCol = mix(c, sharpened, clamp(this.uSharpenStrength.mul(4.0), 0.0, 1.0));
      return vec4(baseCol, float(1.0));
    });

    const pipeline = new RenderPipeline(renderer, casSharpen());
    pipeline.outputColorTransform = false;
    return pipeline;
  }

  /** High on WebGPU: temporal anti-aliasing with motion vectors, and the ambient occlusion that leans on it. */
  private get temporal(): boolean {
    return isHighOrUltra(this.quality) && this.backendName === 'WebGPU';
  }

  private get toneMappingEnum(): typeof AgXToneMapping | typeof ACESFilmicToneMapping | typeof NeutralToneMapping {
    if (this.toneMapping === 'agx') return AgXToneMapping;
    return this.toneMapping === 'aces' ? ACESFilmicToneMapping : NeutralToneMapping;
  }

  /**
   * A frame of play took this long (s). Once they are too slow on average the occlusion goes for good: the governor's
   * lower resolutions come sooner and are taken back; this is the last thing left to give up.
   */
  watchFrames(frameSeconds: number): void {
    if (!this.occlusion || this.keepOcclusion || !this.temporal) return;
    if (!this.watch.add(frameSeconds * 1000)) return;
    this.occlusion = false;
    const old = this.pipeline;
    const bloomStrength = this.bloomNode?.strength.value;
    this.pipeline = this.buildPipeline();
    if (this.bloomNode && bloomStrength !== undefined) this.bloomNode.strength.value = bloomStrength;
    old?.dispose();
    console.log('[graphics] occlusion dropped: the frames are too slow for it');
  }

  static async create(opts: StageOptions): Promise<RenderStage> {
    installWebGpuCompat();

    const urlParams = new URLSearchParams(location.search);
    const explicitWebGPU = urlParams.has('webgpu');
    let forceWebGL = urlParams.has('gl');
    if (explicitWebGPU) {
      try {
        localStorage.removeItem(FORCE_GL_KEY);
      } catch {
        // Ignore storage restrictions
      }
    } else {
      try {
        forceWebGL ||= localStorage.getItem(FORCE_GL_KEY) === '1';
      } catch {
        // Ignore storage restrictions
      }
      // Skip Chrome's Dawn-over-GLES WebGPU emulation on legacy mobile GPUs (e.g. Adreno 510 / Galaxy Tab S2)
      if (!forceWebGL && shouldPreferWebGL()) {
        forceWebGL = true;
      }
      // Probe WebGPU adapter upfront: if Chrome only offers a fallback/OpenGL-emulated WebGPU adapter, run native WebGL2 directly!
      const gpuNav =
        typeof navigator !== 'undefined'
          ? (navigator as unknown as {
              gpu?: {
                requestAdapter?: () => Promise<{
                  info?: { description?: string; architecture?: string; device?: string };
                  isFallbackAdapter?: boolean;
                } | null>;
              };
            }).gpu
          : undefined;
      if (!forceWebGL && gpuNav?.requestAdapter) {
        try {
          const adapter = await gpuNav.requestAdapter();
          if (!adapter) {
            forceWebGL = true;
          } else {
            const info = adapter.info;
            const desc = `${info?.description ?? ''} ${info?.architecture ?? ''} ${info?.device ?? ''}`;
            if (adapter.isFallbackAdapter || /OpenGL|GLES|SwiftShader|llvmpipe|Adreno\s*\(TM\)\s*[345]\d\d|Adreno\s+[345]\d\d/i.test(desc)) {
              forceWebGL = true;
            }
          }
        } catch {
          forceWebGL = true;
        }
      }
    }

    const qCfg = QUALITY_PRESETS[opts.quality];
    const usePostPipeline = qCfg.traaEnabled;
    const renderer = new WebGPURenderer({
      // Low draws at less than one pixel per point and without FXAA: armour from close up fell apart into stairs and
      // specks. Four samples cost a tablet's tiled GPU little; the weakest GPUs and Ultra Low do without.
      antialias: opts.quality === 'minimal' && !isWeakGpu(),
      powerPreference: 'high-performance',
      trackTimestamp: usePostPipeline,
      reversedDepthBuffer: usePostPipeline && !forceWebGL && isHighOrUltra(opts.quality),
      forceWebGL,
    });
    renderer.toneMapping = NoToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = qCfg.shadowCascades > 0;

    const passTimer = new PassTimer();
    renderer.inspector = passTimer;

    await renderer.init();
    noteReversedDepth(renderer.reversedDepthBuffer);

    const isWebGPU = 'isWebGPUBackend' in (renderer.backend as object);
    if (isWebGPU && !explicitWebGPU) {
      // If a buggy WebGPU driver loses the GPU device (e.g. Dawn GL_INVALID_OPERATION in Queue::Submit),
      // immediately persist WebGL2 preference and reload once cleanly instead of freezing on a black canvas!
      const gpuDevice = (renderer.backend as unknown as { device?: { lost?: Promise<{ reason?: string; message?: string }> } }).device;
      gpuDevice?.lost?.then((info) => {
        if (info?.reason === 'destroyed') return;
        console.error(`[WebGPU] Device lost (${info?.reason ?? 'unknown'}): ${info?.message ?? ''}`);
        triggerWebGLFallback();
      });
    }
    const scene = new Scene();
    const width = Math.max(1, opts.container.clientWidth || window.innerWidth);
    const height = Math.max(1, opts.container.clientHeight || window.innerHeight);
    // Without reversed depth (WebGL2 / Low / Minimal), lift near plane to 1.2 m to keep depth precision crisp.
    const camNear = usePostPipeline && isWebGPU && isHighOrUltra(opts.quality) ? CAMERA.nearM : 1.2;
    const camFar = usePostPipeline ? CAMERA.farM : 1200;
    const camera = new PerspectiveCamera(CAMERA.fovDeg, width / height, camNear, camFar);

    passTimer.mainScene = scene;
    passTimer.mainCamera = camera;

    opts.container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const stage = new RenderStage(renderer, scene, camera, passTimer, opts.quality, opts.toneMapping);
    stage.resize(width, height);
    return stage;
  }

  get backendName(): 'WebGPU' | 'WebGL2' {
    return 'isWebGPUBackend' in (this.renderer.backend as object) ? 'WebGPU' : 'WebGL2';
  }

  /** Height of the drawn picture in device pixels. */
  get pictureHeightPx(): number {
    return this.uViewportSize.value.y;
  }

  get currentRenderScale(): number {
    return this.renderScale;
  }

  /** True when the WebGL context backing this stage is gone (GPU-process reset on Safari/iPad). */
  isContextLost(): boolean {
    if (webglContextLost()) return true;
    const gl = (this.renderer.backend as { gl?: WebGL2RenderingContext }).gl;
    return gl?.isContextLost?.() === true;
  }

  /**
   * Weak presets and Safari's WebGL2 (ANGLE on Metal, which resets its GPU
   * process when one frame links too many programs) warm up a slice per frame.
   */
  private warmUpInBatches(): boolean {
    if (this.quality === 'minimal' || this.quality === 'veryLow') return true;
    if (this.backendName !== 'WebGL2') return false;
    const ua = navigator.userAgent;
    return /AppleWebKit/.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua);
  }

  /** Shares shaders across static instanced meshes and warms every pipeline via real frames. */
  async warmUp(): Promise<{ sharedInstances: number }> {
    const sharedInstances = shareStaticInstanceShaders(this.renderer, this.scene);
    // Playbook §11: wait for a real animation frame so PassNode renders and builds every pipeline (with hidden-tab fallback).
    const nextFrame = (): Promise<void> =>
      new Promise<void>((resolve) => {
        if (document.hidden) {
          window.setTimeout(resolve, 16);
          return;
        }
        let settled = false;
        const done = (): void => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const tid = window.setTimeout(done, 250);
        requestAnimationFrame(() => {
          window.clearTimeout(tid);
          done();
        });
      });
    await nextFrame();
    const render = (): void => {
      if (this.pipeline) {
        this.pipeline.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    };
    if (this.warmUpInBatches()) {
      await warmPipelinesInBatches(this.scene, render, this.quality === 'veryLow' ? 6 : 12, nextFrame, () => this.isContextLost());
    } else {
      warmAllPipelines(this.scene, render);
    }
    if (this.isContextLost()) {
      throw new Error('WebGL context lost while compiling shaders (GPU reset)');
    }
    return { sharedInstances };
  }

  /** Apply governor step via uniforms and render scale only (0 shader recompiles). */
  applyGovernorStep(step: GovernorStep): void {
    const qCfg = QUALITY_PRESETS[this.quality];
    this.uSunShaftSamples.value = Math.min(qCfg.sunShaftSamples, step.sunShaftSamples);
    if (this.bloomNode) {
      this.bloomNode.strength.value = step.bloomEnabled ? qCfg.bloomStrength : 0.0;
    }
    if (Math.abs(step.renderScale - this.renderScale) > 0.001) {
      this.renderScale = step.renderScale;
      this.resizePending = true;
    }
  }

  /** Relative exposure offset (stops from preset anchor EV100). 0.0 = exact preset anchor EV100. */
  setExposureOffsetStops(stops: number): void {
    const gain = Math.pow(2, stops) * PICTURE_GAIN;
    this.uRelativeExposure.value = gain;
    if (!this.pipeline) {
      this.renderer.toneMappingExposure = gain;
    }
  }

  /** Projects sun world direction to screen UV and scales sun shaft weight by view alignment. */
  updateSunShafts(
    sunDirection: Vector3,
    presetStrength: number,
    sunRgb?: { readonly r: number; readonly g: number; readonly b: number },
  ): void {
    if (sunRgb) {
      this.uSunShaftTint.value.set(sunRgb.r, sunRgb.g, sunRgb.b);
    }
    const camForward = this.camera.getWorldDirection(this.tmpVec3);
    const alignment = camForward.dot(sunDirection);
    if (alignment <= 0.1 || presetStrength <= 0.001) {
      this.uSunShaftWeight.value = 0.0;
      return;
    }
    const sunWorld = this.camera.position.clone().addScaledVector(sunDirection, 500);
    sunWorld.project(this.camera);
    const sx = sunWorld.x * 0.5 + 0.5;
    const sy = 1.0 - (sunWorld.y * 0.5 + 0.5);
    this.uSunScreenPos.value.set(sx, sy);
    const fade = Math.max(0, Math.min(1, (alignment - 0.1) / 0.55));
    this.uSunShaftWeight.value = presetStrength * fade * 0.32;
  }

  /** Fits the picture to the page at the next frame. */
  requestResize(): void {
    this.resizePending = true;
  }

  /** The canvas may also change size with no event reaching us (an iPad turned round while the page slept). */
  private fitToPage(): void {
    const host = this.renderer.domElement.parentElement;
    const w = Math.floor(host?.clientWidth || window.innerWidth);
    const h = Math.floor(host?.clientHeight || window.innerHeight);
    const reshaped = w > 0 && h > 0 && (w !== this.lastWidth || h !== this.lastHeight);
    if (!reshaped && !this.resizePending) return;
    this.resizePending = false;
    this.resize(w, h);
    this.onResized?.();
  }

  resize(width: number, height: number): void {
    this.lastWidth = Math.max(1, Math.floor(width));
    this.lastHeight = Math.max(1, Math.floor(height));
    const qCfg = QUALITY_PRESETS[this.quality];
    this.baseDpr = Math.min(qCfg.maxDpr, window.devicePixelRatio || 1);
    this.camera.aspect = this.lastWidth / this.lastHeight;
    this.camera.updateProjectionMatrix();
    this.applyPixelSize();
  }

  private applyPixelSize(): void {
    const dpr = Math.max(0.4, this.baseDpr * this.renderScale);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.lastWidth, this.lastHeight, false);
    const pw = Math.max(1, Math.floor(this.lastWidth * dpr));
    const ph = Math.max(1, Math.floor(this.lastHeight * dpr));
    this.uTexelSize.value.set(1 / pw, 1 / ph);
    this.uViewportSize.value.set(pw, ph);
  }

  render(): void {
    this.fitToPage();
    if (this.pipeline) {
      this.pipeline.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.passTimer.poll(this.renderer);
  }

  dispose(): void {
    this.pipeline?.dispose();
    this.renderer.dispose();
  }
}
