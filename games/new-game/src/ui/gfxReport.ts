// Graphics & runtime diagnostics: catches silent WebGL2 shader link errors (empty Adreno logs),
// persists errors across runs in localStorage for copyable bug reports, detects weak mobile GPUs,
// and auto-falls back from broken WebGPU drivers to WebGL2 (`?gl=1`).

const PATTERN = /THREE|WebGL|WebGPU|WGSL|GLSL|shader|GPU|GL_|validation|context lost/i;
const MAX = 12;
const HARMLESS = /WebGPU is not available|toInspector|captureStackTrace/;
const PIPELINE_FAULT =
  /pipeline creation failed|ShaderModule|Invalid .*Pipeline|exceeds the maximum|WebGPU Device Lost|Device Lost|GL_INVALID_OPERATION|dawn\/native\/opengl|Queue::Submit failed/i;

export const FORCE_GL_KEY = 'marchland.forceWebGL';
const LAST_KEY = 'marchland.lastErrors';

const caught: string[] = [];
const others: string[] = [];
let pipelineFault = false;
let shown = false;

function keep(): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ at: new Date().toISOString(), lines: [...caught, ...others].slice(0, 20) }));
  } catch {
    // Ignore storage restrictions
  }
}

function note(text: string, error: boolean): void {
  if (PIPELINE_FAULT.test(text)) pipelineFault = true;
  if (HARMLESS.test(text)) return;
  const line = text.length > 600 ? `${text.slice(0, 600)}…` : text;
  if (PATTERN.test(text)) {
    if (caught.length >= MAX) return;
    caught.push(line);
  } else if (error && others.length < MAX) {
    others.push(line);
  } else {
    return;
  }
  keep();
}

/** Detects legacy/weak mobile & tablet GPUs that should start in Minimal quality. */
export function isWeakGpu(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /Adreno\s*\(TM\)\s*[345]\d\d|Adreno\s+[345]\d\d|Mali-T\d|Mali-G5[12]|PowerVR\s*(SGX|GE8|Rogue)/i.test(name);
  } catch {
    return false;
  }
}

/**
 * Legacy mobile GPUs (e.g. Adreno 510 on Galaxy Tab S2 / Android 10) lack Vulkan WebGPU drivers;
 * Chrome runs Dawn's OpenGL ES emulation backend on them which fails with GL_INVALID_OPERATION / Device Lost.
 * Skip WebGPU upfront on these GPUs and run directly on native WebGL2.
 */
export function shouldPreferWebGL(): boolean {
  return isWeakGpu();
}

export function lastErrors(): string | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const kept = JSON.parse(raw) as { at: string; lines: string[] };
    return kept.lines.length > 0
      ? [`Marchland · ${kept.at}`, `GPU: ${gpuName()}`, gpuLimits(), navigator.userAgent, '', ...kept.lines].join('\n')
      : null;
  } catch {
    return null;
  }
}

export function errorsThisRun(): boolean {
  return caught.length + others.length > 0;
}

export function clearLastErrors(): void {
  try {
    localStorage.removeItem(LAST_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

/** Starts listening for GPU/runtime errors. Call before constructing the renderer. */
export function watchGraphics(): void {
  for (const level of ['error', 'warn'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]): void => {
      try {
        note(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(' '), level === 'error');
      } catch {
        // Never break the game
      }
      original(...args);
    };
  }
  watchPrograms();
  window.addEventListener('error', (e) => note(`${e.message} (${e.filename}:${e.lineno})`, true));
  window.addEventListener('unhandledrejection', (e) => note(String((e as PromiseRejectionEvent).reason), true));
  window.addEventListener(
    'webglcontextlost',
    () => {
      contextLost = true;
      note('WebGL context lost', true);
    },
    true,
  );
}

/** Persists WebGL2 preference and reloads once with `?gl=1` (used on WebGPU pipeline failure or Device Lost). */
export function triggerWebGLFallback(): boolean {
  try {
    localStorage.setItem(FORCE_GL_KEY, '1');
  } catch {
    // Ignore storage restrictions
  }
  const params = new URLSearchParams(location.search);
  if (params.has('gl') || params.has('webgpu')) return false;
  params.set('gl', '1');
  location.search = params.toString();
  return true;
}

/** On WebGPU pipeline refusal or Device Lost, persists WebGL2 preference and reloads once with `?gl=1`. */
export function fallBackToWebGL(backend: string): boolean {
  if (!pipelineFault || backend !== 'WebGPU') return false;
  return triggerWebGLFallback();
}

let contextLost = false;

/** True once any WebGL context of this page was lost (Safari GPU-process reset, iPad memory pressure). */
export function webglContextLost(): boolean {
  return contextLost;
}

/** WeakMap/WeakSet keys must be objects: after a context loss create*() returns null. */
const isHandle = (v: unknown): v is object => typeof v === 'object' && v !== null;

function watchPrograms(): void {
  if (typeof WebGL2RenderingContext === 'undefined') return;
  const P = WebGL2RenderingContext.prototype;
  const sources = new WeakMap<WebGLShader, string>();
  const attached = new WeakMap<WebGLProgram, string[]>();
  const reported = new WeakSet<WebGLProgram>();
  const shaderSource = P.shaderSource;
  const attachShader = P.attachShader;
  const getProgramParameter = P.getProgramParameter;

  P.shaderSource = function (shader: WebGLShader, source: string): void {
    try {
      if (isHandle(shader)) sources.set(shader, source);
    } catch {
      // Never break the game
    }
    shaderSource.call(this, shader, source);
  };
  P.attachShader = function (program: WebGLProgram, shader: WebGLShader): void {
    try {
      if (isHandle(program)) {
        const list = attached.get(program) ?? [];
        list.push((isHandle(shader) ? sources.get(shader) : undefined) ?? '');
        attached.set(program, list);
      }
    } catch {
      // Never break the game
    }
    attachShader.call(this, program, shader);
  };
  P.getProgramParameter = function (program: WebGLProgram, name: GLenum): unknown {
    const value: unknown = getProgramParameter.call(this, program, name);
    try {
      if (name === this.LINK_STATUS && value === false && isHandle(program) && !reported.has(program)) {
        reported.add(program);
        const lost = this.isContextLost();
        if (lost) contextLost = true;
        const [vert = '', frag = ''] = [...(attached.get(program) ?? [])].sort(
          (a, b) => Number(/gl_Position/.test(b)) - Number(/gl_Position/.test(a)),
        );
        const count = (s: string, re: RegExp): number => (s.match(re) ?? []).length;
        note(
          `WebGL link failed${lost ? ' (context lost)' : ''}: vertex ${vert.length} chars, ${count(vert, /uniform\s+\w*sampler/g)} samplers, ${count(vert, /^\s*layout\s*\(\s*location[^)]*\)\s*in\s/gm)} attributes, ${count(vert, /^\s*(flat\s+)?out\s/gm)} varyings; fragment ${frag.length} chars, ${count(frag, /uniform\s+\w*sampler/g)} samplers, ${count(frag, /texture\w*\(/g)} texture reads`,
          true,
        );
      }
    } catch {
      // Never break the game
    }
    return value;
  };
}

function gpuLimits(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return '';
    const p = (n: GLenum): string => String(gl.getParameter(n));
    const line = `limits: attribs ${p(gl.MAX_VERTEX_ATTRIBS)}, varyings ${p(gl.MAX_VARYING_VECTORS)}, vertex uniforms ${p(gl.MAX_VERTEX_UNIFORM_VECTORS)}, fragment uniforms ${p(gl.MAX_FRAGMENT_UNIFORM_VECTORS)}, textures ${p(gl.MAX_TEXTURE_IMAGE_UNITS)}/${p(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS)} vertex, uniform blocks ${p(gl.MAX_VERTEX_UNIFORM_BLOCKS)}/${p(gl.MAX_FRAGMENT_UNIFORM_BLOCKS)}, block size ${p(gl.MAX_UNIFORM_BLOCK_SIZE)}`;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return line;
  } catch {
    return '';
  }
}

function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
    if (!gl) return 'no WebGL';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const label = `${String(name)} (${gl instanceof WebGL2RenderingContext ? 'WebGL2' : 'WebGL1 only'})`;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return label;
  } catch {
    return 'unknown';
  }
}

export function reportGraphics(root: HTMLElement, backend: string, lang: 'pl' | 'en' = 'pl', force = false): void {
  if (shown || (caught.length === 0 && !force)) return;
  caught.push(...others);
  shown = true;
  const box = document.createElement('div');
  box.className = 'gfxReport';
  const lines = [
    `Marchland · ${backend}`,
    `GPU: ${gpuName()}`,
    gpuLimits(),
    `${navigator.userAgent}`,
    `screen ${screen.width}×${screen.height} @${window.devicePixelRatio}`,
    '',
    ...caught,
  ];
  const text = document.createElement('p');
  text.textContent =
    lang === 'pl'
      ? 'Wykryto problem z grafiką. Możesz spróbować trybu WebGL2 lub skopiować raport błędów:'
      : 'A graphics problem was detected. You can retry with WebGL2 or copy the diagnostic report:';
  const pre = document.createElement('pre');
  pre.textContent = lines.join('\n');
  const copy = document.createElement('button');
  copy.className = 'btn';
  copy.textContent = lang === 'pl' ? 'Kopiuj raport' : 'Copy report';
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(lines.join('\n'));
    copy.textContent = lang === 'pl' ? 'Skopiowano' : 'Copied';
  });
  const retry = document.createElement('button');
  retry.className = 'btn btn-primary';
  retry.textContent = 'WebGL2';
  retry.addEventListener('click', () => {
    try {
      localStorage.setItem(FORCE_GL_KEY, '1');
    } catch {
      // Ignore storage restrictions
    }
    const params = new URLSearchParams(location.search);
    params.set('gl', '1');
    location.search = params.toString();
  });
  const close = document.createElement('button');
  close.className = 'btn';
  close.textContent = lang === 'pl' ? 'Zamknij' : 'Close';
  close.addEventListener('click', () => box.remove());
  box.append(text, pre, copy, retry, close);
  root.appendChild(box);
}

export function showLastErrors(root: HTMLElement, text: string, lang: 'pl' | 'en' = 'pl'): void {
  const box = document.createElement('div');
  box.className = 'gfxReport';
  const head = document.createElement('p');
  head.textContent =
    lang === 'pl'
      ? 'Błędy zapisane z poprzedniego uruchomienia gry (możesz je skopiować lub wyczyścić):'
      : 'Errors recorded during the previous run (copy or dismiss):';
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.rows = 10;
  area.style.width = '100%';
  const copy = document.createElement('button');
  copy.className = 'btn btn-primary';
  copy.textContent = lang === 'pl' ? 'Kopiuj tekst' : 'Copy text';
  copy.addEventListener('click', () => {
    area.select();
    void navigator.clipboard?.writeText(text).catch(() => document.execCommand('copy'));
    copy.textContent = lang === 'pl' ? 'Skopiowano' : 'Copied';
  });
  const close = document.createElement('button');
  close.className = 'btn';
  close.textContent = lang === 'pl' ? 'Zamknij' : 'Close';
  close.addEventListener('click', () => {
    clearLastErrors();
    box.remove();
  });
  box.append(head, area, copy, close);
  root.appendChild(box);
}
