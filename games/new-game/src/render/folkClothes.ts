// Period clothes for the townsfolk.
//
// The seven bodies came from modern character packs: bare legs, short skirts, shorts, pigtails. Here each gets what a
// late-medieval towns(wo)man would wear, sewn onto the rigged body when it is loaded: a gown to the ankles with a linen
// apron, a wimple or a coif, a hood with its shoulder cape, a knee-length tunic, a straw hat, and hose on bare legs.
// Everything is cut in the standing pose, measured from the body itself, and skinned to the same bones, so it walks,
// chops and digs with the body and costs a few hundred triangles.
//
// A cloth vertex whose third `surface` value is negative is dyed: the figure's shader gives it one of the town's dyes,
// different from person to person (see `dyeColourNode` in marchlandUnits.ts).

/** What of a rigged body is needed to dress it. */
export interface FolkBody {
  readonly bones: string[];
  readonly clips: readonly { readonly name: string; readonly start: number }[];
  readonly frames: number[];
  readonly positions: number[];
  readonly normals: number[];
  readonly colours: number[];
  readonly surface: number[];
  readonly skin: number[];
  readonly weights: number[];
  readonly triangles: number[];
}

type Rgb = readonly [number, number, number];

interface Outfit {
  /** Hem of the gown or tunic, as a share of the way from the ground (0) to the hips (1); null for none. */
  readonly hem: number | null;
  readonly apron: boolean;
  readonly head: 'wimple' | 'hood' | 'coif' | 'straw' | null;
  /** Bare or stockinged legs become woollen hose of this colour. */
  readonly hose: Rgb | null;
  /** Turn near-black modern cloth on the body into dyed wool this many times lighter. */
  readonly lighten: number;
  /** Hair hanging outside the head-dress is cut off. */
  readonly tuckHair: boolean;
}

const HOSE_BROWN: Rgb = [0.1, 0.07, 0.045];
const HOSE_GREY: Rgb = [0.13, 0.12, 0.1];
const SHOE: Rgb = [0.05, 0.032, 0.02];
const LINEN: Rgb = [0.56, 0.52, 0.43];
const STRAW: Rgb = [0.47, 0.33, 0.12];
/** The cloth's own lightness, multiplied by the wearer's dye. */
const WOOL: Rgb = [0.92, 0.92, 0.92];

const OUTFITS: Readonly<Record<string, Outfit>> = {
  'townsman-wool.json': { hem: 0.5, apron: false, head: 'hood', hose: HOSE_GREY, lighten: 1, tuckHair: false },
  'townsman-beard.json': { hem: null, apron: false, head: 'straw', hose: null, lighten: 9, tuckHair: false },
  'townsman-linen.json': { hem: 0.55, apron: false, head: 'coif', hose: HOSE_BROWN, lighten: 1, tuckHair: false },
  'townswoman.json': { hem: 0.07, apron: true, head: 'wimple', hose: HOSE_BROWN, lighten: 1, tuckHair: true },
  'townswoman-dress.json': { hem: 0.07, apron: false, head: 'coif', hose: HOSE_BROWN, lighten: 1, tuckHair: true },
  'townswoman-worker.json': { hem: 0.1, apron: true, head: 'straw', hose: HOSE_BROWN, lighten: 1, tuckHair: true },
};

type Weights = readonly (readonly [bone: number, weight: number])[];

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The body dressed for its town; a body without an outfit (or without the bones for one) comes back as it is. */
export function dressFolk<T extends FolkBody>(model: T, file: string): T {
  const outfit = OUTFITS[file];
  if (!outfit) return model;
  const bone = (name: string): number => model.bones.indexOf(name);
  const hips = bone('Hips');
  const head = bone('Head');
  const neck = bone('Neck');
  const chest = bone('Spine2');
  const legs = [bone('LeftUpLeg'), bone('RightUpLeg'), bone('LeftLeg'), bone('RightLeg')] as const;
  const feet = [bone('LeftFoot'), bone('RightFoot'), bone('LeftToeBase'), bone('RightToeBase')];
  if ([hips, head, neck, chest, ...legs, ...feet].some((b) => b < 0)) return model;

  const nb = model.bones.length;
  const n = model.positions.length / 3;
  const base = (model.clips.find((c) => c.name === 'idle')?.start ?? 0) * nb * 12;
  const at = (b: number, i: number): number => model.frames[base + b * 12 + i] ?? 0;
  const blend = (weights: Weights): number[] => {
    const m = new Array<number>(12).fill(0);
    for (const [b, w] of weights) for (let i = 0; i < 12; i++) m[i]! += at(b, i) * w;
    return m;
  };

  // Everybody standing at ease, and the bone that holds each vertex most
  const posed = new Float32Array(n * 3);
  const holder = new Int16Array(n);
  for (let v = 0; v < n; v++) {
    const weights: [number, number][] = [];
    let best = -1;
    for (let k = 0; k < 4; k++) {
      const w = model.weights[v * 4 + k] ?? 0;
      const b = model.skin[v * 4 + k] ?? 0;
      weights.push([b, w]);
      if (w > best) {
        best = w;
        holder[v] = b;
      }
    }
    const m = blend(weights);
    const [x, y, z] = [model.positions[v * 3]!, model.positions[v * 3 + 1]!, model.positions[v * 3 + 2]!];
    for (let r = 0; r < 3; r++) posed[v * 3 + r] = m[r * 4]! * x + m[r * 4 + 1]! * y + m[r * 4 + 2]! * z + m[r * 4 + 3]!;
  }

  const positions = model.positions.slice();
  const normals = model.normals.slice();
  const colours = model.colours.slice();
  const surface = model.surface.slice();
  const skin = model.skin.slice();
  const weightsOut = model.weights.slice();
  let triangles = model.triangles.slice();

  /** Adds a vertex given in the standing pose, taken back to the body's bind pose under its own weights. */
  const addVertex = (p: Rgb, normal: Rgb, colour: Rgb, rough: number, dye: number, weights: Weights): number => {
    const m = blend(weights);
    const [a, b, c, d, e, f, g, h, i] = [m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!];
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) || 1;
    const inv = [
      (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
      (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
      (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
    ];
    const q = [p[0] - m[3]!, p[1] - m[7]!, p[2] - m[11]!];
    const back = (v: readonly number[]): number[] =>
      [0, 1, 2].map((r) => inv[r * 3]! * v[0]! + inv[r * 3 + 1]! * v[1]! + inv[r * 3 + 2]! * v[2]!);
    const local = back(q);
    const nl = back(normal);
    const len = Math.hypot(nl[0]!, nl[1]!, nl[2]!) || 1;
    positions.push(local[0]!, local[1]!, local[2]!);
    normals.push(nl[0]! / len, nl[1]! / len, nl[2]! / len);
    colours.push(colour[0], colour[1], colour[2]);
    surface.push(0, rough, -dye);
    for (let k = 0; k < 4; k++) {
      skin.push(weights[k]?.[0] ?? 0);
      weightsOut.push(weights[k]?.[1] ?? 0);
    }
    return positions.length / 3 - 1;
  };

  interface ClothPoint {
    readonly p: Rgb;
    readonly colour: Rgb;
    readonly dye: number;
    readonly weights: Weights;
  }
  /** Sews rows of points (all the same length) into a sheet, closed into a tube if asked, with smooth normals. */
  const sew = (rows: readonly (readonly ClothPoint[])[], closed: boolean, rough = 0.92): void => {
    const cols = rows[0]!.length;
    const point = (r: number, c: number): Rgb => {
      const row = rows[Math.min(rows.length - 1, Math.max(0, r))]!;
      const cc = closed ? (c + cols) % cols : Math.min(cols - 1, Math.max(0, c));
      return row[cc]!.p;
    };
    const ids: number[][] = [];
    for (let r = 0; r < rows.length; r++) {
      const line: number[] = [];
      for (let c = 0; c < cols; c++) {
        const [u0, u1, w0, w1] = [point(r, c - 1), point(r, c + 1), point(r - 1, c), point(r + 1, c)];
        const du = [u1[0] - u0[0], u1[1] - u0[1], u1[2] - u0[2]] as const;
        const dw = [w1[0] - w0[0], w1[1] - w0[1], w1[2] - w0[2]] as const;
        const nx = dw[1] * du[2] - dw[2] * du[1];
        const ny = dw[2] * du[0] - dw[0] * du[2];
        const nz = dw[0] * du[1] - dw[1] * du[0];
        const len = Math.hypot(nx, ny, nz);
        const q = rows[r]![c]!;
        line.push(addVertex(q.p, len > 1e-7 ? [nx / len, ny / len, nz / len] : [0, 1, 0], q.colour, rough, q.dye, q.weights));
      }
      ids.push(line);
    }
    for (let r = 0; r + 1 < rows.length; r++) {
      for (let c = 0; c < (closed ? cols : cols - 1); c++) {
        const [a, b] = [ids[r]![c]!, ids[r]![(c + 1) % cols]!];
        const [d, e] = [ids[r + 1]![c]!, ids[r + 1]![(c + 1) % cols]!];
        triangles.push(a, d, b, b, d, e);
      }
    }
  };

  const legBones = new Set<number>([...legs, ...feet]);
  const torso = new Set<number>([hips, bone('Spine'), bone('Spine1'), chest]);
  const below = new Set<number>([hips, bone('Spine'), ...legBones]);
  const bandOf = (y: number, half: number, who: ReadonlySet<number>): { cx: number; cz: number; rx: number; rz: number } | null => {
    let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let v = 0; v < n; v++) {
      if (Math.abs(posed[v * 3 + 1]! - y) > half || !who.has(holder[v]!)) continue;
      x0 = Math.min(x0, posed[v * 3]!);
      x1 = Math.max(x1, posed[v * 3]!);
      z0 = Math.min(z0, posed[v * 3 + 2]!);
      z1 = Math.max(z1, posed[v * 3 + 2]!);
    }
    return x1 > x0 ? { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, rx: (x1 - x0) / 2, rz: (z1 - z0) / 2 } : null;
  };

  // --- Hose and shoes on whoever came with bare legs; modern black cloth becomes dyed wool
  for (let v = 0; v < n; v++) {
    const h = holder[v]!;
    const [r, g, b] = [colours[v * 3]!, colours[v * 3 + 1]!, colours[v * 3 + 2]!];
    if (outfit.hose && legBones.has(h)) {
      const c = feet.includes(h) ? SHOE : outfit.hose;
      const shade = 0.8 + 0.5 * clamp01((r + g + b) / 3);
      colours.splice(v * 3, 3, c[0] * shade, c[1] * shade, c[2] * shade);
      surface[v * 3 + 2] = 0;
    } else if (outfit.lighten > 1 && h !== head && h !== neck && !legBones.has(h) && Math.max(r, g, b) < 0.12) {
      const l = Math.min(0.95, 0.42 + ((r + g + b) / 3) * outfit.lighten);
      colours.splice(v * 3, 3, l, l, l);
      surface[v * 3 + 2] = -1;
    }
  }

  // --- Gown or tunic: rings from the waist to the hem, each as wide as the body there and never narrower than above
  if (outfit.hem !== null) {
    // The hips' height in the standing pose: the top of what the thighs hold
    let hipJointY = 0;
    for (let v = 0; v < n; v++) if (holder[v] === legs[0] || holder[v] === legs[1]) hipJointY = Math.max(hipJointY, posed[v * 3 + 1]!);
    const waistY = hipJointY + 0.13;
    const hemY = hipJointY * outfit.hem;

    // The bodice is cut from the gown's own cloth
    let brightest = 0.05;
    const bodice: number[] = [];
    for (let v = 0; v < n; v++) {
      const [cr, cg, cb] = [colours[v * 3]!, colours[v * 3 + 1]!, colours[v * 3 + 2]!];
      if (!torso.has(holder[v]!) || (cr > 0.3 && cr > cg * 1.45)) continue;
      bodice.push(v);
      brightest = Math.max(brightest, (cr + cg + cb) / 3);
    }
    for (const v of bodice) {
      const l = 0.5 + (0.5 * (colours[v * 3]! + colours[v * 3 + 1]! + colours[v * 3 + 2]!)) / 3 / brightest;
      colours.splice(v * 3, 3, l, l, l);
      surface[v * 3 + 2] = -1;
    }
    // Whatever the gown hides goes: it would only poke through in a stride
    const long = outfit.hem < 0.3;
    const hidden = (v: number): boolean => {
      const h = holder[v]!;
      const y = posed[v * 3 + 1]!;
      if (y > waistY - 0.05) return false;
      return torso.has(h) && y > hemY - 0.12;
    };
    const underGown = (v: number): boolean => long && legBones.has(holder[v]!) && posed[v * 3 + 1]! > 0.38;
    const seen: number[] = [];
    for (let i = 0; i < triangles.length; i += 3) {
      const [a, b, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
      const gone = (hidden(a) && hidden(b) && hidden(c)) || underGown(a) || underGown(b) || underGown(c);
      if (!gone) seen.push(a, b, c);
    }
    triangles = seen;
    const rowsN = outfit.hem < 0.3 ? 7 : 5;
    const colsN = 16;
    const rows: ClothPoint[][] = [];
    const apron: ClothPoint[][] = [];
    let last: { cx: number; cz: number; rx: number; rz: number } | null = null;
    for (let r = 0; r < rowsN; r++) {
      const t = r / (rowsN - 1);
      const y = waistY + (hemY - waistY) * t;
      const m = bandOf(y, 0.07, below) ?? last;
      if (!m) break;
      const flare = 0.018 + 0.05 * t * (outfit.hem < 0.3 ? 1.5 : 1);
      const rx: number = Math.max(m.rx + flare, last ? last.rx + 0.006 : 0);
      const rz: number = Math.max(m.rz + flare, last ? last.rz + 0.008 : 0, rx * 0.72);
      const cx: number = last ? last.cx + (m.cx - last.cx) * 0.5 : m.cx;
      const cz: number = last ? last.cz + (m.cz - last.cz) * 0.4 : m.cz;
      last = { cx, cz, rx, rz };
      const legShare = 0.84 * smooth(0, 0.42, t);
      const shinShare = 0.5 * smooth(hipJointY * 0.55, hipJointY * 0.12, y);
      const ring: ClothPoint[] = [];
      const front: ClothPoint[] = [];
      const bind = (dx: number): Weights => {
        const right = smooth(-0.55, 0.55, dx);
        const mainLeg = dx < 0 ? 2 : 3;
        const shin = legShare * shinShare * Math.abs(right - 0.5) * 2;
        const thigh = legShare - shin;
        return [
          [hips, 1 - legShare],
          [legs[0], thigh * (1 - right)],
          [legs[1], thigh * right],
          [legs[mainLeg]!, shin],
        ];
      };
      for (let c = 0; c < colsN; c++) {
        const a = (c / colsN) * Math.PI * 2;
        const fold = 1 + (c % 2 === 0 ? 0.045 : -0.045) * t;
        const [dx, dz] = [Math.sin(a), -Math.cos(a)];
        // Folds and the shade under them; a darker, muddied hem
        const l = (c % 2 === 0 ? 1 : 0.8) * (1 - 0.28 * smooth(0.82, 1, t)) * (r === 0 ? 0.55 : 1);
        ring.push({
          p: [cx + dx * rx * fold, y, cz + dz * rz * fold],
          colour: [WOOL[0] * l, WOOL[1] * l, WOOL[2] * l],
          dye: 1,
          weights: bind(dx),
        });
      }
      rows.push(ring);
      if (outfit.apron && t <= 0.84) {
        for (let c = 0; c < 5; c++) {
          const a = (c / 4 - 0.5) * 1.5;
          const [dx, dz] = [Math.sin(a), -Math.cos(a)];
          const l = (0.9 + 0.1 * (c % 2)) * (1 - 0.2 * t);
          front.push({
            p: [cx + dx * (rx * 1.05 + 0.014), y, cz + dz * (rz * 1.05 + 0.014)],
            colour: [LINEN[0] * l, LINEN[1] * l, LINEN[2] * l],
            dye: 0,
            weights: bind(dx),
          });
        }
        apron.push(front);
      }
    }
    if (rows.length > 1) sew(rows, true);
    if (apron.length > 1) sew(apron, false);
  }

  // --- Head-dress, measured on the skull: the top 12 cm of what the head bone holds
  if (outfit.head) {
    let topY = 0;
    for (let v = 0; v < n; v++) if (holder[v] === head) topY = Math.max(topY, posed[v * 3 + 1]!);
    const xs: number[] = [];
    const zs: number[] = [];
    for (let v = 0; v < n; v++) {
      if (holder[v] !== head || posed[v * 3 + 1]! < topY - 0.13) continue;
      xs.push(posed[v * 3]!);
      zs.push(posed[v * 3 + 2]!);
    }
    xs.sort((a, b) => a - b);
    zs.sort((a, b) => a - b);
    const pick = (list: number[], q: number): number => list[Math.floor((list.length - 1) * q)] ?? 0;
    const hx = (pick(xs, 0.04) + pick(xs, 0.96)) / 2;
    const hz = (pick(zs, 0.04) + pick(zs, 0.96)) / 2;
    const rx = Math.min(0.1, Math.max(0.074, (pick(xs, 0.97) - pick(xs, 0.03)) / 2)) + 0.012;
    const rz = Math.min(0.118, Math.max(0.094, (pick(zs, 0.97) - pick(zs, 0.03)) / 2)) + 0.012;
    const ry = 0.128;
    const hy = topY - ry + 0.014;
    const onHead: Weights = [[head, 1]];

    if (outfit.tuckHair) {
      const kept: number[] = [];
      const loose = (v: number): boolean => {
        if (v >= n || (holder[v] !== head && holder[v] !== neck)) return false;
        const [dx, dy, dz] = [(posed[v * 3]! - hx) / rx, (posed[v * 3 + 1]! - hy) / ry, (posed[v * 3 + 2]! - hz) / rz];
        return Math.hypot(dx, dy, dz) > 1.16 && dz > -0.7;
      };
      for (let i = 0; i < triangles.length; i += 3) {
        const [a, b, c] = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
        if (loose(a) || loose(b) || loose(c)) continue;
        kept.push(a, b, c);
      }
      triangles = kept;
    }

    const cols = 14;
    const wraps = outfit.head === 'wimple' || outfit.head === 'hood';
    const cloth: Rgb = outfit.head === 'hood' ? WOOL : LINEN;
    const dye = outfit.head === 'hood' ? 1 : 0;
    // A cap over the skull: how far down it comes (from the crown, rad) at the brow, over the ears and at the nape
    const cap = (brow: number, ear: number, nape: number, grow: number, rowsN: number, colour: Rgb, dyed: number): ClothPoint[][] => {
      const rows: ClothPoint[][] = [];
      for (let r = 0; r <= rowsN; r++) {
        const ring: ClothPoint[] = [];
        for (let c = 0; c < cols; c++) {
          const a = (c / cols) * Math.PI * 2;
          const facing = Math.cos(a); // 1 at the face
          const edge = facing > 0 ? ear + (brow - ear) * smooth(0, 0.85, facing) : ear + (nape - ear) * smooth(0, 0.9, -facing);
          const polar = (r / rowsN) * edge;
          const s = Math.sin(polar);
          const l = 0.86 + 0.14 * Math.cos(polar) - (c % 2) * 0.05;
          ring.push({
            p: [
              hx + Math.sin(a) * s * rx * grow,
              hy + Math.cos(polar) * ry * grow,
              hz - Math.cos(a) * s * rz * grow,
            ],
            colour: [colour[0] * l, colour[1] * l, colour[2] * l],
            dye: dyed,
            weights: onHead,
          });
        }
        rows.push(ring);
      }
      return rows;
    };

    if (wraps) {
      const rows = cap(0.92, 1.75, 2.15, 1.14, 5, cloth, dye);
      sew(rows, true);
      // The cloth round the chin and neck, spreading into a cape on the shoulders
      const shoulder = bandOf(hy - 0.27, 0.05, new Set([chest, bone('LeftShoulder'), bone('RightShoulder'), neck]));
      const sx = Math.min(0.2, (shoulder?.rx ?? 0.17) + 0.02);
      const sz = Math.min(0.17, (shoulder?.rz ?? 0.13) + 0.03);
      const [scx, scz] = [hx * 0.5 + (shoulder?.cx ?? hx) * 0.5, shoulder?.cz ?? hz];
      const collar: ClothPoint[][] = [];
      const steps = [
        { y: hy - 0.035, ax: rx * 1.15, az: rz * 1.15, m: 0 },
        { y: hy - 0.115, ax: rx * 1.02, az: rz * 0.98, m: 0.1 },
        { y: hy - 0.17, ax: 0.092, az: 0.095, m: 0.45 },
        { y: hy - 0.225, ax: sx * 0.78, az: sz * 0.9, m: 0.85 },
        { y: hy - (dye ? 0.33 : 0.285), ax: sx * 1.12, az: sz * 1.08, m: 1 },
      ];
      steps.forEach((s, r) => {
        const ring: ClothPoint[] = [];
        for (let c = 0; c < cols; c++) {
          const a = (c / cols) * Math.PI * 2;
          const facing = Math.cos(a);
          // The first two rows leave the face free: at the front they sink to under the chin
          const open = r === 0 ? smooth(0.35, 0.8, facing) : r === 1 ? smooth(0.5, 0.9, facing) * 0.4 : 0;
          const l = (0.94 - (c % 2) * 0.12) * (r === 2 ? 0.8 : 1);
          ring.push({
            p: [
              hx + (scx - hx) * s.m + Math.sin(a) * s.ax,
              s.y - open * 0.085,
              hz + (scz - hz) * s.m - Math.cos(a) * s.az * (1 - open * 0.12),
            ],
            colour: [cloth[0] * l, cloth[1] * l, cloth[2] * l],
            dye,
            weights: r < 2 ? onHead : r === 2 ? [[neck, 0.6], [chest, 0.4]] : [[chest, 1]],
          });
        }
        collar.push(ring);
      });
      sew(collar, true);
    } else if (outfit.head === 'coif') {
      sew(cap(1.0, 1.72, 2.0, 1.12, 4, LINEN, 0), true);
    } else {
      // Straw hat: a low crown and a wide, slightly drooping brim
      const rows = cap(1.18, 1.18, 1.18, 1.12, 3, STRAW, 0);
      const edgeY = hy + Math.cos(1.18) * ry * 1.12;
      for (const [k, out, drop, shade] of [[0, 1.35, 0.004, 0.72], [1, 2.15, 0.03, 0.95]] as const) {
        const ring: ClothPoint[] = [];
        for (let c = 0; c < cols; c++) {
          const a = (c / cols) * Math.PI * 2;
          const l = shade - (c % 2) * 0.08;
          ring.push({
            p: [
              hx + Math.sin(a) * rx * out,
              edgeY - drop - k * 0.008 * Math.sin(a * 2 + 0.7),
              hz - Math.cos(a) * rz * out,
            ],
            colour: [STRAW[0] * l, STRAW[1] * l, STRAW[2] * l],
            dye: 0,
            weights: onHead,
          });
        }
        rows.push(ring);
      }
      sew(rows, true, 0.85);
    }
  }

  return { ...model, positions, normals, colours, surface, skin, weights: weightsOut, triangles };
}
