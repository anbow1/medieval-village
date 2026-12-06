// Lightweight zero-3D SVG cartographic preview generator for the Start Menu map selector.
// Draws rivers, lakes, mountain ridges, citadel plateau/walls, woods, roads, lord Keeps, and
// strategic Capture Points in crisp medieval parchment cartography with instant (< 1 ms) render cost.

import type { LangCode } from '../config.ts';
import type { MapLayoutId } from '../sim/terrain.ts';
import { STRINGS } from './strings.ts';

interface PreviewLake {
  readonly cx: number;
  readonly cz: number;
  readonly rx: number;
  readonly rz: number;
}

interface PreviewRiver {
  readonly axis: 'ns' | 'ew';
  readonly base: number;
  readonly amp: number;
  readonly freq: number;
  readonly halfW: number;
  readonly crossings: readonly { readonly coord: number; readonly kind: 'causeway' | 'ford' }[];
}

interface PreviewKeep {
  readonly x: number;
  readonly z: number;
  readonly side: 0 | 1 | 2;
}

interface PreviewPoint {
  readonly x: number;
  readonly z: number;
  readonly kind: 'iron' | 'stone' | 'gold';
}

interface PreviewMapMeta {
  readonly sizeM: number;
  readonly river?: PreviewRiver;
  readonly lakes: readonly PreviewLake[];
  readonly roads: readonly (readonly (readonly [number, number])[])[];
  readonly woods: readonly (readonly [number, number, number])[]; // [x, z, r]
  readonly ridges?: readonly (readonly [number, number, number, number])[]; // [x, z, rx, rz]
  readonly plateau?: { readonly cx: number; readonly cz: number; readonly r: number; readonly wallRx: number; readonly wallRz: number };
  readonly keeps: readonly PreviewKeep[];
  readonly capturePoints: readonly PreviewPoint[];
}

const TRI_R = 290;
const TRI_KEEP_0: readonly [number, number] = [0, TRI_R];
const TRI_KEEP_1: readonly [number, number] = [Math.round(-TRI_R * 0.866), Math.round(-TRI_R * 0.5)];
const TRI_KEEP_2: readonly [number, number] = [Math.round(TRI_R * 0.866), Math.round(-TRI_R * 0.5)];

const MAP_PREVIEW_META: Record<MapLayoutId, PreviewMapMeta> = {
  crossing: {
    sizeM: 560,
    river: {
      axis: 'ns',
      base: 10,
      amp: 20,
      freq: 0.0155,
      halfW: 15,
      crossings: [
        { coord: -90, kind: 'ford' },
        { coord: 6, kind: 'causeway' },
        { coord: 96, kind: 'ford' },
      ],
    },
    lakes: [{ cx: -12, cz: 56, rx: 20, rz: 14 }],
    roads: [
      [[-82, -4], [-32, 4], [10, 6], [62, 6], [104, 6]],
      [[-82, -4], [-58, -80], [10, -90], [82, -62], [104, 6]],
      [[-82, -4], [-56, 86], [10, 96], [84, 78], [104, 6]],
    ],
    woods: [
      [-155, -135, 52],
      [-165, 130, 56],
      [170, -130, 50],
      [165, 135, 54],
      [-75, -165, 42],
      [85, 165, 44],
    ],
    keeps: [
      { x: -82, z: -4, side: 0 },
      { x: 104, z: 6, side: 1 },
    ],
    capturePoints: [
      { x: 12, z: -90, kind: 'iron' },
      { x: 20, z: 6, kind: 'gold' },
      { x: 29, z: 96, kind: 'stone' },
    ],
  },
  openField: {
    sizeM: 560,
    lakes: [
      { cx: -95, cz: 92, rx: 24, rz: 16 },
      { cx: 95, cz: -92, rx: 24, rz: 16 },
    ],
    roads: [
      [[-134, -4], [-54, -2], [0, 0], [58, -1], [136, -2]],
      [[-134, -4], [-68, -72], [0, -72], [72, -68], [136, -2]],
      [[-134, -4], [-66, 70], [0, 72], [74, 68], [136, -2]],
    ],
    woods: [
      [-185, -145, 48],
      [185, 145, 48],
      [-185, 155, 44],
      [185, -155, 44],
      [0, -175, 40],
      [0, 175, 40],
    ],
    ridges: [[0, 0, 32, 68]],
    keeps: [
      { x: -134, z: -4, side: 0 },
      { x: 136, z: -2, side: 1 },
    ],
    capturePoints: [
      { x: 0, z: -72, kind: 'iron' },
      { x: 0, z: 0, kind: 'gold' },
      { x: 0, z: 72, kind: 'stone' },
    ],
  },
  forest: {
    sizeM: 560,
    lakes: [{ cx: 8, cz: -64, rx: 21, rz: 15 }],
    roads: [
      [[-126, -16], [-56, -8], [0, 4], [58, 12], [112, 16]],
      [[-126, -16], [-64, -76], [8, -42], [74, -44], [112, 16]],
      [[-126, -16], [-56, 74], [10, 74], [68, 64], [112, 16]],
    ],
    woods: [
      [-150, -135, 68],
      [-20, -155, 74],
      [135, -135, 70],
      [-160, 130, 72],
      [-15, 158, 68],
      [145, 138, 72],
      [-64, 42, 42],
      [64, -34, 42],
    ],
    keeps: [
      { x: -126, z: -16, side: 0 },
      { x: 112, z: 16, side: 1 },
    ],
    capturePoints: [
      { x: 8, z: -42, kind: 'iron' },
      { x: 0, z: 4, kind: 'gold' },
      { x: 10, z: 74, kind: 'stone' },
    ],
  },
  valley: {
    sizeM: 560,
    lakes: [{ cx: -24, cz: -86, rx: 26, rz: 16 }],
    roads: [
      [[-156, -4], [-86, -2], [-16, 0], [56, 0], [118, 0], [210, 0]],
      [[-16, 0], [28, -56], [118, 0]],
      [[-16, 0], [32, 54], [118, 0]],
    ],
    woods: [
      [-170, 92, 42],
      [-80, 98, 44],
      [48, -96, 40],
      [165, 92, 38],
    ],
    ridges: [
      [-110, -178, 115, 36],
      [95, -178, 120, 36],
      [-110, 178, 115, 36],
      [95, 178, 120, 36],
    ],
    keeps: [
      { x: -156, z: -4, side: 0 },
      { x: 118, z: 0, side: 1 },
    ],
    capturePoints: [
      { x: -16, z: 0, kind: 'stone' },
      { x: 118, z: 0, kind: 'gold' },
      { x: 210, z: 0, kind: 'iron' },
    ],
  },
  fortress: {
    sizeM: 560,
    river: {
      axis: 'ew',
      base: 116,
      amp: 12,
      freq: 0.014,
      halfW: 13,
      crossings: [{ coord: 0, kind: 'ford' }],
    },
    lakes: [],
    roads: [
      [[0, 174], [0, 116], [0, 44], [0, -28]],
      [[-95, 174], [0, 174], [95, 174]],
    ],
    woods: [
      [-175, 165, 50],
      [175, 165, 50],
      [-185, -40, 54],
      [185, -40, 54],
      [-160, -170, 48],
      [160, -170, 48],
    ],
    plateau: { cx: 0, cz: -46, r: 96, wallRx: 62, wallRz: 56 },
    keeps: [
      { x: 0, z: 174, side: 0 },
      { x: 0, z: -46, side: 1 },
    ],
    capturePoints: [
      { x: 0, z: 116, kind: 'stone' },
      { x: 0, z: 26, kind: 'iron' },
      { x: 0, z: -28, kind: 'gold' },
    ],
  },
  triangle: {
    sizeM: 860,
    lakes: [
      { cx: 62, cz: 224, rx: 24, rz: 18 },
      { cx: -225, cz: -58, rx: 24, rz: 18 },
      { cx: 163, cz: -166, rx: 24, rz: 18 },
    ],
    roads: [
      [TRI_KEEP_0, [0, 120], [0, 0]],
      [TRI_KEEP_1, [-110, -64], [0, 0]],
      [TRI_KEEP_2, [110, -64], [0, 0]],
      [
        [0, -122],
        [105, 61],
        [-105, 61],
        [0, -122],
      ],
    ],
    woods: [
      [-180, 195, 72],
      [180, 195, 72],
      [0, -240, 74],
      [-285, 35, 68],
      [285, 35, 68],
    ],
    ridges: [
      [0, -325, 76, 48],
      [281, 162, 72, 52],
      [-281, 162, 72, 52],
    ],
    keeps: [
      { x: TRI_KEEP_0[0], z: TRI_KEEP_0[1], side: 0 },
      { x: TRI_KEEP_1[0], z: TRI_KEEP_1[1], side: 1 },
      { x: TRI_KEEP_2[0], z: TRI_KEEP_2[1], side: 2 },
    ],
    capturePoints: [
      { x: 0, z: -122, kind: 'gold' },
      { x: 105, z: 61, kind: 'iron' },
      { x: -105, z: 61, kind: 'stone' },
    ],
  },
};

function riverCenter(rv: PreviewRiver, along: number): number {
  return (
    rv.base +
    Math.sin(along * rv.freq + 0.4) * rv.amp +
    Math.sin(along * rv.freq * 2.15 - 1.2) * (rv.amp * 0.32)
  );
}

/**
 * Generates an inline SVG tactical parchment preview for the given map layout ID.
 * Pure string generator — zero DOM mutation, zero 3D/WebGPU cost.
 */
export function renderMapPreviewSvg(mapId: MapLayoutId, lang: LangCode): string {
  const meta = MAP_PREVIEW_META[mapId];
  const s = STRINGS[lang];
  const W = 260;
  const H = 168;
  const pad = 12;
  const mapSpan = Math.min(W - pad * 2 - 58, H - pad * 2);
  const ox = pad + 2;
  const oy = (H - mapSpan) * 0.5;
  const half = meta.sizeM * 0.5;

  const toX = (wx: number): number => ox + ((wx + half) / meta.sizeM) * mapSpan;
  const toY = (wz: number): number => oy + ((wz + half) / meta.sizeM) * mapSpan;
  const toR = (rM: number): number => (rM / meta.sizeM) * mapSpan;

  const parts: string[] = [];
  const uid = `mp_${mapId}`;

  parts.push(
    `<svg class="map-preview-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${s.mapNames[mapId]}" xmlns="http://www.w3.org/2000/svg">`,
    `<defs>`,
    `<linearGradient id="${uid}_bg" x1="0" y1="0" x2="1" y2="1">`,
    `<stop offset="0%" stop-color="#2c3322"/>`,
    `<stop offset="55%" stop-color="#262e1e"/>`,
    `<stop offset="100%" stop-color="#1e2418"/>`,
    `</linearGradient>`,
    `<clipPath id="${uid}_clip"><rect x="${ox}" y="${oy}" width="${mapSpan}" height="${mapSpan}" rx="5"/></clipPath>`,
    `</defs>`,
  );

  // Outer card frame
  parts.push(
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="8" fill="rgba(18,16,13,0.72)" stroke="rgba(218,176,94,0.38)" stroke-width="1"/>`,
    `<rect x="${ox}" y="${oy}" width="${mapSpan}" height="${mapSpan}" rx="5" fill="url(#${uid}_bg)" stroke="rgba(218,176,94,0.52)" stroke-width="1"/>`,
  );

  // Clipped terrain canvas
  parts.push(`<g clip-path="url(#${uid}_clip)">`);

  // Subtle parchment contour grid
  for (let i = 1; i <= 3; i++) {
    const gx = (ox + (mapSpan * i) / 4).toFixed(1);
    const gy = (oy + (mapSpan * i) / 4).toFixed(1);
    parts.push(
      `<line x1="${gx}" y1="${oy}" x2="${gx}" y2="${oy + mapSpan}" stroke="rgba(220,200,150,0.07)" stroke-width="0.7"/>`,
      `<line x1="${ox}" y1="${gy}" x2="${ox + mapSpan}" y2="${gy}" stroke="rgba(220,200,150,0.07)" stroke-width="0.7"/>`,
    );
  }

  // Forests / woodlands
  for (const [wx, wz, rM] of meta.woods) {
    parts.push(
      `<circle cx="${toX(wx).toFixed(1)}" cy="${toY(wz).toFixed(1)}" r="${toR(rM).toFixed(1)}" fill="rgba(29,68,32,0.58)" stroke="rgba(82,132,68,0.28)" stroke-width="0.8"/>`,
    );
  }

  // Mountain ridges
  if (meta.ridges) {
    for (const [rx, rz, rrx, rrz] of meta.ridges) {
      parts.push(
        `<ellipse cx="${toX(rx).toFixed(1)}" cy="${toY(rz).toFixed(1)}" rx="${toR(rrx).toFixed(1)}" ry="${toR(rrz).toFixed(1)}" fill="rgba(116,104,88,0.46)" stroke="rgba(196,178,146,0.34)" stroke-width="0.9"/>`,
      );
    }
  }

  // Fortress elevated plateau & twin walls
  if (meta.plateau) {
    const p = meta.plateau;
    const pcx = toX(p.cx);
    const pcy = toY(p.cz);
    parts.push(
      `<circle cx="${pcx.toFixed(1)}" cy="${pcy.toFixed(1)}" r="${toR(p.r).toFixed(1)}" fill="rgba(138,122,94,0.34)" stroke="rgba(218,195,148,0.45)" stroke-width="1"/>`,
      `<rect x="${(pcx - toR(p.wallRx)).toFixed(1)}" y="${(pcy - toR(p.wallRz)).toFixed(1)}" width="${toR(p.wallRx * 2).toFixed(1)}" height="${toR(p.wallRz * 2).toFixed(1)}" rx="2" fill="none" stroke="#d9ccb2" stroke-width="1.8"/>`,
      `<rect x="${(pcx - toR(p.wallRx * 0.66)).toFixed(1)}" y="${(pcy - toR(p.wallRz * 0.62)).toFixed(1)}" width="${toR(p.wallRx * 1.32).toFixed(1)}" height="${toR(p.wallRz * 1.24).toFixed(1)}" rx="1.5" fill="none" stroke="rgba(217,204,178,0.72)" stroke-width="1.2"/>`,
    );
  }

  // Roads
  for (const road of meta.roads) {
    const pts = road.map(([x, z]) => `${toX(x).toFixed(1)},${toY(z).toFixed(1)}`).join(' ');
    parts.push(
      `<polyline points="${pts}" fill="none" stroke="rgba(214,186,132,0.52)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="3 2"/>`,
    );
  }

  // River & crossings
  if (meta.river) {
    const rv = meta.river;
    const pts: string[] = [];
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const along = -half + (meta.sizeM * i) / steps;
      const across = riverCenter(rv, along);
      const sx = rv.axis === 'ns' ? toX(across) : toX(along);
      const sy = rv.axis === 'ns' ? toY(along) : toY(across);
      pts.push(`${sx.toFixed(1)},${sy.toFixed(1)}`);
    }
    const strokeW = Math.max(4.5, toR(rv.halfW * 2));
    parts.push(
      `<polyline points="${pts.join(' ')}" fill="none" stroke="#39729e" stroke-width="${strokeW.toFixed(1)}" stroke-linecap="round"/>`,
      `<polyline points="${pts.join(' ')}" fill="none" stroke="rgba(140,206,244,0.45)" stroke-width="${(strokeW * 0.36).toFixed(1)}" stroke-linecap="round"/>`,
    );

    for (const cr of rv.crossings) {
      const across = riverCenter(rv, cr.coord);
      const sx = rv.axis === 'ns' ? toX(across) : toX(cr.coord);
      const sy = rv.axis === 'ns' ? toY(cr.coord) : toY(across);
      const fill = cr.kind === 'causeway' ? '#d9c8a2' : '#c6aa76';
      parts.push(
        `<rect x="${(sx - 4.5).toFixed(1)}" y="${(sy - 2.6).toFixed(1)}" width="9" height="5.2" rx="1.2" fill="${fill}" stroke="#3e3322" stroke-width="0.7"/>`,
      );
    }
  }

  // Lakes
  for (const lk of meta.lakes) {
    parts.push(
      `<ellipse cx="${toX(lk.cx).toFixed(1)}" cy="${toY(lk.cz).toFixed(1)}" rx="${Math.max(3, toR(lk.rx)).toFixed(1)}" ry="${Math.max(2.5, toR(lk.rz)).toFixed(1)}" fill="#376d96" stroke="rgba(166,214,242,0.48)" stroke-width="0.8"/>`,
    );
  }

  // Capture points (gold / iron / stone diamonds)
  for (const cp of meta.capturePoints) {
    const cx = toX(cp.x);
    const cy = toY(cp.z);
    const col = cp.kind === 'gold' ? '#f2c14e' : cp.kind === 'iron' ? '#a6b8cc' : '#d2cab6';
    parts.push(
      `<polygon points="${cx.toFixed(1)},${(cy - 4.4).toFixed(1)} ${(cx + 4.4).toFixed(1)},${cy.toFixed(1)} ${cx.toFixed(1)},${(cy + 4.4).toFixed(1)} ${(cx - 4.4).toFixed(1)},${cy.toFixed(1)}" fill="${col}" stroke="#1c1610" stroke-width="1"/>`,
    );
  }

  // Lord Keeps (Cobalt / Crimson / Ochre castles)
  const keepColors: Record<0 | 1 | 2, string> = {
    0: '#3f8cff',
    1: '#e4524c',
    2: '#e6a838',
  };
  for (const kp of meta.keeps) {
    const kx = toX(kp.x);
    const ky = toY(kp.z);
    const fill = keepColors[kp.side];
    parts.push(
      `<circle cx="${kx.toFixed(1)}" cy="${ky.toFixed(1)}" r="7.5" fill="${fill}" fill-opacity="0.24"/>`,
      `<rect x="${(kx - 4.5).toFixed(1)}" y="${(ky - 4.5).toFixed(1)}" width="9" height="9" rx="1.6" fill="${fill}" stroke="#fff4d6" stroke-width="1.2"/>`,
    );
  }

  parts.push(`</g>`);

  // Right-hand tactical legend & map stats
  const lx = ox + mapSpan + 10;
  const sizeTxt = `${meta.sizeM}×${meta.sizeM} m`;
  const lordsTxt = meta.keeps.length === 3 ? '3 Lords' : '1 vs 1';

  parts.push(
    `<text x="${lx}" y="${oy + 14}" fill="#f0d9a3" font-size="10.5" font-weight="700" font-family="system-ui,sans-serif">${sizeTxt}</text>`,
    `<text x="${lx}" y="${oy + 27}" fill="#b8ad94" font-size="9" font-family="system-ui,sans-serif">${lordsTxt}</text>`,
    // Legend rows
    `<rect x="${lx}" y="${oy + 42}" width="7" height="7" rx="1.3" fill="#3f8cff" stroke="#fff4d6" stroke-width="0.9"/>`,
    `<text x="${lx + 11}" y="${oy + 49}" fill="#e6dcc6" font-size="8.5" font-family="system-ui,sans-serif">${s.mapPreviewKeep}</text>`,

    `<rect x="${lx}" y="${oy + 57}" width="7" height="7" rx="1.3" fill="#e4524c" stroke="#fff4d6" stroke-width="0.9"/>`,
    `<text x="${lx + 11}" y="${oy + 64}" fill="#e6dcc6" font-size="8.5" font-family="system-ui,sans-serif">${s.mapPreviewEnemy}</text>`,

    `<polygon points="${lx + 3.5},${oy + 73} ${lx + 7},${oy + 76.5} ${lx + 3.5},${oy + 80} ${lx},${oy + 76.5}" fill="#f2c14e" stroke="#1c1610" stroke-width="0.8"/>`,
    `<text x="${lx + 11}" y="${oy + 79.5}" fill="#e6dcc6" font-size="8.5" font-family="system-ui,sans-serif">${s.mapPreviewPoint}</text>`,
  );

  if (meta.river) {
    parts.push(
      `<rect x="${lx}" y="${oy + 89}" width="7" height="4.5" rx="1" fill="#d9c8a2" stroke="#39729e" stroke-width="0.9"/>`,
      `<text x="${lx + 11}" y="${oy + 94.5}" fill="#e6dcc6" font-size="8.5" font-family="system-ui,sans-serif">${s.mapPreviewFord}</text>`,
    );
  }

  // Mini compass rose at bottom-right
  const cx = W - 22;
  const cy = oy + mapSpan - 14;
  parts.push(
    `<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="rgba(218,176,94,0.34)" stroke-width="0.8"/>`,
    `<polygon points="${cx},${cy - 8} ${cx + 2.4},${cy} ${cx},${cy - 1.5} ${cx - 2.4},${cy}" fill="#e8c373"/>`,
    `<text x="${cx}" y="${cy - 11.5}" text-anchor="middle" fill="rgba(232,195,115,0.85)" font-size="7" font-weight="700" font-family="system-ui,sans-serif">N</text>`,
  );

  parts.push(`</svg>`);
  return parts.join('');
}
