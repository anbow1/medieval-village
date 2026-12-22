// Writes src/render/buildingSmoke.ts: where smoke rises from each building model, read from the `smoke_*` points its
// GLB carries (the thinned `_far` models carry none, and the weak presets load only those).
//   node --experimental-strip-types tools/building-smoke.ts
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const DIR = new URL('../public/assets/marchland/buildings/', import.meta.url);
/** Lower points are open fires and forges in the yard: they glow, and the chimney does the smoking (m). */
const CHIMNEY_FROM_M = 2.2;

interface GltfNode {
  readonly name?: string;
  readonly translation?: readonly number[];
}

const rows: string[] = [];
for (const file of readdirSync(DIR).sort()) {
  const name = /^([A-Za-z]+_[1-5]b?)\.glb$/.exec(file)?.[1];
  if (!name) continue;
  const bytes = readFileSync(new URL(file, DIR));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')) as { nodes: GltfNode[] };
  const points = json.nodes
    .filter((n) => n.name?.startsWith('smoke') && (n.translation?.[1] ?? 0) >= CHIMNEY_FROM_M)
    .map((n) => `[${(n.translation ?? []).map((v) => Number(v.toFixed(2))).join(', ')}]`);
  if (points.length > 0) rows.push(`  ${name}: [${points.join(', ')}],`);
}
writeFileSync(
  new URL('../src/render/buildingSmoke.ts', import.meta.url),
  `// Written by tools/building-smoke.ts from the building models. Do not edit.

/** The chimneys of each building model (its file's name), in the model's own metres. Levels 4 and 5 hold only what they add. */
export const BUILDING_SMOKE: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
${rows.join('\n')}
};
`,
);
