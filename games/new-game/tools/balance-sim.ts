// Headless Automated AI-vs-AI Balance Simulator (`npm run balance`).
// Runs deterministic AI-vs-AI matches (builder vs raider vs knight across maps) in seconds and
// prints Era 2/3 entry times, personality winrates, infantry/ranged/cavalry/artillery loss ratios,
// and economy resource bottlenecks — replacing guesswork with telemetry.
//
// Usage:
//   npm run balance
//   node --experimental-strip-types tools/balance-sim.ts --maps=openField,crossing,forest --minutes=55 --fast-ages --seeds=1

import { SimEngine } from '../src/sim/engine.ts';
import { eraOfSide, listBottlenecks } from '../src/sim/economy.ts';
import type { MapLayoutId } from '../src/sim/terrain.ts';
import type { AiPersonality, Difficulty } from '../src/sim/types.ts';

type UnitClassKey = 'infantry' | 'ranged' | 'cavalry' | 'siege';

interface MatchResult {
  readonly mapId: MapLayoutId;
  readonly p0: AiPersonality;
  readonly p1: AiPersonality;
  readonly seed: number;
  readonly winner: 'p0' | 'p1' | 'draw';
  readonly durationMin: number;
  readonly era2Min: [number | null, number | null];
  readonly era3Min: [number | null, number | null];
  readonly maxKeepLvl: [number, number];
  readonly maxHouseLvl: [number, number];
  readonly lossesByClass: Record<UnitClassKey, number>;
  readonly bottlenecks: Map<string, number>;
  readonly wallMs: number;
}

const VALID_MAPS = new Set<MapLayoutId>(['crossing', 'openField', 'forest', 'valley', 'fortress', 'triangle']);

function parseArgs(): {
  maps: MapLayoutId[];
  minutes: number;
  dtS: number;
  seeds: number;
  difficulty: Difficulty;
  fastAges: boolean;
} {
  const args = process.argv.slice(2);
  let maps: MapLayoutId[] = ['openField', 'crossing', 'forest'];
  let minutes = 55;
  let dtS = 0.5;
  let seeds = 1;
  let difficulty: Difficulty = 'normal';
  let fastAges = true;

  for (const a of args) {
    if (a.startsWith('--maps=')) {
      const parsed = a
        .slice('--maps='.length)
        .split(',')
        .map((s) => s.trim() as MapLayoutId)
        .filter((m) => VALID_MAPS.has(m));
      if (parsed.length > 0) maps = parsed;
    } else if (a.startsWith('--minutes=')) {
      const n = Number(a.slice('--minutes='.length));
      if (Number.isFinite(n) && n >= 5) minutes = n;
    } else if (a.startsWith('--dt=')) {
      const n = Number(a.slice('--dt='.length));
      if (Number.isFinite(n) && n > 0 && n <= 1.0) dtS = n;
    } else if (a.startsWith('--seeds=')) {
      const n = Number(a.slice('--seeds='.length));
      if (Number.isFinite(n) && n >= 1) seeds = Math.floor(n);
    } else if (a.startsWith('--diff=')) {
      const d = a.slice('--diff='.length);
      if (d === 'easy' || d === 'normal' || d === 'hard') difficulty = d;
    } else if (a === '--standard-ages') {
      fastAges = false;
    } else if (a === '--fast-ages') {
      fastAges = true;
    }
  }
  return { maps, minutes, dtS, seeds, difficulty, fastAges };
}

function runAiMatch(
  mapId: MapLayoutId,
  p0: AiPersonality,
  p1: AiPersonality,
  seed: number,
  maxMinutes: number,
  dtS: number,
  difficulty: Difficulty,
  fastAges: boolean,
): MatchResult {
  const t0 = performance.now();
  const sim = new SimEngine({
    mapId,
    mode: 'skirmish',
    difficulty,
    aiPersonality: p1,
    fastAges,
    seed,
  });
  sim.aiControlsSide0 = true;
  sim.aiSide0Personality = p0;

  const era2Min: [number | null, number | null] = [null, null];
  const era3Min: [number | null, number | null] = [null, null];
  const maxKeepLvl: [number, number] = [1, 1];
  const maxHouseLvl: [number, number] = [1, 1];
  const bottlenecks = new Map<string, number>();

  const totalSteps = Math.round((maxMinutes * 60) / dtS);
  const sampleEvery = Math.max(1, Math.round(30 / dtS));

  for (let step = 0; step < totalSteps; step++) {
    sim.step(dtS);
    if (step % sampleEvery === 0) {
      const minNow = sim.state.timeS / 60;
      for (const side of [0, 1] as const) {
        const era = eraOfSide(sim.state, side);
        if (era >= 2 && era2Min[side] === null) era2Min[side] = minNow;
        if (era >= 3 && era3Min[side] === null) era3Min[side] = minNow;
        for (const b of sim.state.buildings) {
          if (b.side !== side || b.hp <= 0) continue;
          if (b.type === 'keep' && b.level > maxKeepLvl[side]) maxKeepLvl[side] = b.level;
          if (b.type === 'house' && b.level > maxHouseLvl[side]) maxHouseLvl[side] = b.level;
        }
        for (const bn of listBottlenecks(sim.state, side)) {
          const key =
            bn.status === 'noInput' && bn.missingGood
              ? `noInput:${bn.missingGood}`
              : `${bn.status}:${bn.buildingType}`;
          bottlenecks.set(key, (bottlenecks.get(key) ?? 0) + 1);
        }
      }
    }
    if (sim.state.scenario.outcome !== 'playing') break;
  }

  let winner: 'p0' | 'p1' | 'draw' = 'draw';
  if (sim.state.scenario.outcome === 'victory') winner = 'p0';
  else if (sim.state.scenario.outcome === 'defeat') winner = 'p1';

  const lossesByClass: Record<UnitClassKey, number> = { infantry: 0, ranged: 0, cavalry: 0, siege: 0 };
  for (const s of [0, 1] as const) {
    const lc = sim.state.sides[s].lossesByClass;
    if (!lc) continue;
    for (const k of ['infantry', 'ranged', 'cavalry', 'siege'] as const) {
      lossesByClass[k] += lc[k] ?? 0;
    }
  }

  return {
    mapId,
    p0,
    p1,
    seed,
    winner,
    durationMin: sim.state.timeS / 60,
    era2Min,
    era3Min,
    maxKeepLvl,
    maxHouseLvl,
    lossesByClass,
    bottlenecks,
    wallMs: performance.now() - t0,
  };
}

function fmtMin(v: number | null): string {
  return v === null ? '  -  ' : `${v.toFixed(1).padStart(4)}m`;
}

function main(): void {
  const cfg = parseArgs();
  const matchups: readonly [AiPersonality, AiPersonality][] = [
    ['builder', 'raider'],
    ['builder', 'knight'],
    ['raider', 'knight'],
  ];

  console.log(
    `\n=== Marchland AI-vs-AI Balance Simulator ===\n` +
      `Maps: ${cfg.maps.join(', ')} | Matchups: ${matchups.length} | Seeds/pair: ${cfg.seeds} | Max: ${cfg.minutes}m | Ages: ${cfg.fastAges ? 'fast (25m)' : 'standard (50m)'} | Diff: ${cfg.difficulty}\n`,
  );

  const results: MatchResult[] = [];
  let seedBase = 4100;
  for (const mapId of cfg.maps) {
    for (const [p0, p1] of matchups) {
      for (let s = 0; s < cfg.seeds; s++) {
        seedBase += 37;
        const r = runAiMatch(mapId, p0, p1, seedBase, cfg.minutes, cfg.dtS, cfg.difficulty, cfg.fastAges);
        results.push(r);
        const winTxt = r.winner === 'p0' ? p0 : r.winner === 'p1' ? p1 : 'DRAW';
        console.log(
          `[${r.mapId.padEnd(9)}] ${r.p0.padEnd(7)} vs ${r.p1.padEnd(7)} -> ${winTxt.padEnd(7)} ` +
            `(${r.durationMin.toFixed(1).padStart(4)}m) | ` +
            `Era2: ${fmtMin(r.era2Min[0])}/${fmtMin(r.era2Min[1])} | ` +
            `Era3: ${fmtMin(r.era3Min[0])}/${fmtMin(r.era3Min[1])} | ` +
            `Keep L${r.maxKeepLvl[0]}/L${r.maxKeepLvl[1]} House L${r.maxHouseLvl[0]}/L${r.maxHouseLvl[1]} | ` +
            `${(r.wallMs / 1000).toFixed(2)}s`,
        );
      }
    }
  }

  // Aggregate personality winrates
  const personalities: readonly AiPersonality[] = ['builder', 'raider', 'knight'];
  const stats: Record<AiPersonality, { wins: number; draws: number; losses: number; era2: number[]; era3: number[] }> = {
    builder: { wins: 0, draws: 0, losses: 0, era2: [], era3: [] },
    raider: { wins: 0, draws: 0, losses: 0, era2: [], era3: [] },
    knight: { wins: 0, draws: 0, losses: 0, era2: [], era3: [] },
  };
  const totalLosses: Record<UnitClassKey, number> = { infantry: 0, ranged: 0, cavalry: 0, siege: 0 };
  const totalBottlenecks = new Map<string, number>();

  for (const r of results) {
    if (r.winner === 'p0') {
      stats[r.p0].wins++;
      stats[r.p1].losses++;
    } else if (r.winner === 'p1') {
      stats[r.p1].wins++;
      stats[r.p0].losses++;
    } else {
      stats[r.p0].draws++;
      stats[r.p1].draws++;
    }
    if (r.era2Min[0] !== null) stats[r.p0].era2.push(r.era2Min[0]);
    if (r.era2Min[1] !== null) stats[r.p1].era2.push(r.era2Min[1]);
    if (r.era3Min[0] !== null) stats[r.p0].era3.push(r.era3Min[0]);
    if (r.era3Min[1] !== null) stats[r.p1].era3.push(r.era3Min[1]);
    for (const k of ['infantry', 'ranged', 'cavalry', 'siege'] as const) {
      totalLosses[k] += r.lossesByClass[k];
    }
    for (const [k, v] of r.bottlenecks) {
      totalBottlenecks.set(k, (totalBottlenecks.get(k) ?? 0) + v);
    }
  }

  const avg = (arr: number[]): string =>
    arr.length === 0 ? '  -  ' : `${(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1).padStart(4)}m`;

  console.log('\n--- Personality Summary ---');
  for (const p of personalities) {
    const st = stats[p];
    const total = st.wins + st.draws + st.losses;
    const wr = total > 0 ? (((st.wins + st.draws * 0.5) / total) * 100).toFixed(0) : '0';
    console.log(
      `  ${p.padEnd(8)} W:${String(st.wins).padStart(2)} D:${String(st.draws).padStart(2)} L:${String(st.losses).padStart(2)} ` +
        `| Score: ${wr.padStart(3)}% | Avg Era2: ${avg(st.era2)} (${st.era2.length}/${total}) | Avg Era3: ${avg(st.era3)} (${st.era3.length}/${total})`,
    );
  }

  const sumLosses = Math.max(1, totalLosses.infantry + totalLosses.ranged + totalLosses.cavalry + totalLosses.siege);
  console.log('\n--- Casualties by Unit Class ---');
  console.log(
    `  Infantry: ${totalLosses.infantry} (${((totalLosses.infantry / sumLosses) * 100).toFixed(1)}%) | ` +
      `Ranged: ${totalLosses.ranged} (${((totalLosses.ranged / sumLosses) * 100).toFixed(1)}%) | ` +
      `Cavalry: ${totalLosses.cavalry} (${((totalLosses.cavalry / sumLosses) * 100).toFixed(1)}%) | ` +
      `Artillery: ${totalLosses.siege} (${((totalLosses.siege / sumLosses) * 100).toFixed(1)}%)`,
  );

  const topBn = [...totalBottlenecks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  console.log('\n--- Top Resource / Workshop Bottlenecks (30s samples) ---');
  if (topBn.length === 0) {
    console.log('  (none detected)');
  } else {
    for (const [k, v] of topBn) {
      console.log(`  ${k.padEnd(24)} ${v} samples`);
    }
  }
  console.log('');
}

main();
