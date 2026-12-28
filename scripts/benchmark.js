#!/usr/bin/env node
/**
 * Winter Maze — offline benchmark.
 *
 * Evaluates every candidate optimizer method (engine.js METHODS) on every
 * map template in templates/ for both optimizer modes ('clear' and
 * 'points'), prints a per-map comparison table, picks the winning method
 * per map/mode, and writes templates/best-methods.json which the web app
 * loads to auto-apply each map's best method.
 *
 * Usage:
 *   node scripts/benchmark.js [--trials 200] [--out templates/best-methods.json]
 *
 * Zero dependencies. Uses the exact same engine code as the browser app.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const E = require('../engine.js');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATES_DIR = path.join(ROOT, 'templates');

// ---- CLI args ----
function parseArgs(argv) {
  const args = { trials: 200, out: path.join(TEMPLATES_DIR, 'best-methods.json') };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--trials' && argv[i + 1]) {
      args.trials = Math.max(1, parseInt(argv[i + 1], 10) || args.trials);
      i++;
    } else if (argv[i] === '--out' && argv[i + 1]) {
      args.out = path.resolve(argv[i + 1]);
      i++;
    }
  }
  return args;
}

// ---- Level loading ----
function loadLevelFiles() {
  const manifestPath = path.join(TEMPLATES_DIR, 'manifest.json');
  let files = [];
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (Array.isArray(manifest)) {
      files = manifest.map(f => path.join(ROOT, f));
    }
  } catch (e) {
    // Fallback: all templates/*.json except manifest.json and best-methods.json
    files = fs.readdirSync(TEMPLATES_DIR)
      .filter(f => f.endsWith('.json') && f !== 'manifest.json' && f !== 'best-methods.json')
      .map(f => path.join(TEMPLATES_DIR, f));
  }
  return files.filter(f => fs.existsSync(f));
}

function normalizeLevel(item, fallbackIndex) {
  if (!item || !Array.isArray(item.tiles) || !item.startPos) return null;
  return {
    id: String(item.id || ('builtin_' + fallbackIndex)),
    name: String(item.name || ('Level ' + (fallbackIndex + 1))),
    tiles: item.tiles,
    startPos: { q: Number(item.startPos.q) || 0, r: Number(item.startPos.r) || 0 }
  };
}

function loadLevels() {
  const levels = [];
  const seenIds = new Set();
  for (const file of loadLevelFiles()) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (e) {
      console.warn(`  ! Skipping invalid JSON: ${path.relative(ROOT, file)}`);
      continue;
    }
    const list = Array.isArray(data) ? data : [data];
    list.forEach(item => {
      const lvl = normalizeLevel(item, levels.length);
      if (!lvl || seenIds.has(lvl.id)) return;
      seenIds.add(lvl.id);
      levels.push(lvl);
    });
  }
  return levels;
}

function createRunState(level) {
  const cells = new Map();
  for (const [k, v] of level.tiles) {
    if (v !== 'void') cells.set(k, v);
  }
  const sk = E.keyOf(level.startPos.q, level.startPos.r);
  cells.set(sk, 'ice'); // start hex is pre-cleared
  return {
    cells,
    player: { q: level.startPos.q, r: level.startPos.r },
    moves: 0,
    points: 0
  };
}

function countTeleports(level) {
  let n = 0;
  for (const [, v] of level.tiles) {
    if (v === 'teleport') n++;
  }
  return n;
}

// ---- Benchmarking ----
function benchmarkMethod(level, method, optMode, trials) {
  const cfg = E.methodConfig(method, optMode);
  let solvedCount = 0;
  let sumMoves = 0;
  let sumPoints = 0;
  let minMoves = Infinity;
  let maxMoves = 0;
  let totalTimeMs = 0;

  for (let trial = 0; trial < trials; trial++) {
    // Paired deterministic seeds: every method on trial i sees the exact
    // same sequence of random teleport outcomes. TWO separate RNGs keep the
    // environment (teleport landings) strictly isolated from the strategy's
    // internal sampling (tie-break jitter, teleport-outcome averaging), so a
    // strategy that draws more random numbers cannot shift the environment.
    // The strat seed is decorrelated from env's so the two streams don't
    // mirror each other's first draws.
    const rng = { env: E.makeRng(trial + 1), strat: E.makeRng((trial + 1) ^ 0x9e3779b9) };
    const startState = createRunState(level);
    const t0 = process.hrtime.bigint();
    const run = E.runFullSimulation(method.strategy, startState, cfg, rng);
    totalTimeMs += Number(process.hrtime.bigint() - t0) / 1e6;

    if (run.solved) {
      solvedCount++;
      sumMoves += run.moves;
      sumPoints += run.points;
      if (run.moves < minMoves) minMoves = run.moves;
      if (run.moves > maxMoves) maxMoves = run.moves;
    }
  }

  const solvedRate = (solvedCount / trials) * 100;
  return {
    methodId: method.id,
    solvedRate,
    minMoves: solvedCount > 0 ? minMoves : null,
    avgMoves: solvedCount > 0 ? sumMoves / solvedCount : null,
    maxMoves: solvedCount > 0 ? maxMoves : null,
    avgPoints: solvedCount > 0 ? sumPoints / solvedCount : null,
    avgPointsPerMove: solvedCount > 0 ? sumPoints / sumMoves : null,
    avgTimeMs: totalTimeMs / trials
  };
}

// ---- Winner selection ----
function pickClearWinner(results) {
  const qualified = results.filter(r => r.solvedRate >= 95);
  const pool = qualified.length > 0 ? qualified : results.filter(r => r.solvedRate > 0);
  if (pool.length === 0) return null;
  return pool.slice().sort((a, b) => {
    if (b.solvedRate !== a.solvedRate) return b.solvedRate - a.solvedRate;
    if (a.avgMoves !== b.avgMoves) return a.avgMoves - b.avgMoves;
    return b.avgPoints - a.avgPoints;
  })[0];
}

function pickPointsWinner(results) {
  // Disqualify ice-farming loops: require >= 98% solved rate.
  const qualified = results.filter(r => r.solvedRate >= 98);
  if (qualified.length === 0) return null;
  return qualified.slice().sort((a, b) => {
    if (b.avgPointsPerMove !== a.avgPointsPerMove) return b.avgPointsPerMove - a.avgPointsPerMove;
    return b.avgPoints - a.avgPoints;
  })[0];
}

// ---- Output ----
function fmt(v, digits = 1) {
  return v === null || v === undefined ? '—' : v.toFixed(digits);
}

function printTable(level, optMode, results, deterministic) {
  console.log(`\n  [${optMode.toUpperCase()} mode]${deterministic ? '  (deterministic map — 1 trial)' : ''}`);
  const header = ['methodId', 'solved%', 'minMoves', 'avgMoves', 'maxMoves', 'avgPoints', 'avgPts/move', 'avgTimeMs'];
  const rows = results.map(r => [
    r.methodId,
    r.solvedRate.toFixed(0),
    r.minMoves === null ? '—' : String(r.minMoves),
    fmt(r.avgMoves),
    r.maxMoves === null ? '—' : String(r.maxMoves),
    fmt(r.avgPoints),
    fmt(r.avgPointsPerMove),
    fmt(r.avgTimeMs, 2)
  ]);
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map(row => row[i].length))
  );
  const line = (cells) => '    ' + cells.map((c, i) => c.padEnd(widths[i])).join('  ');
  console.log(line(header));
  console.log('    ' + widths.map(w => '─'.repeat(w)).join('  '));
  for (const row of rows) console.log(line(row));
}

function main() {
  const args = parseArgs(process.argv);
  console.log('Winter Maze offline benchmark');
  console.log(`  trials/map: ${args.trials} (paired seeds: trial i uses seed i+1)`);
  console.log(`  methods:    ${E.METHODS.length}`);

  const levels = loadLevels();
  if (levels.length === 0) {
    console.error('No level templates found in templates/. Nothing to do.');
    process.exit(1);
  }
  console.log(`  levels:     ${levels.length}`);

  const output = {
    generatedAt: new Date().toISOString(),
    trials: args.trials,
    levels: {}
  };

  for (const level of levels) {
    const teleports = countTeleports(level);
    // Maps without teleports are 100% deterministic — one trial is enough.
    const trials = teleports === 0 ? 1 : args.trials;
    const deterministic = teleports === 0;

    console.log(`\n=== ${level.name} (${level.id}) — ${teleports} teleport(s) ===`);

    const resultsByMode = {};
    for (const optMode of ['clear', 'points']) {
      const results = [];
      for (const method of E.METHODS) {
        results.push(benchmarkMethod(level, method, optMode, trials));
      }
      resultsByMode[optMode] = results;
      printTable(level, optMode, results, deterministic);

      const winner = optMode === 'clear' ? pickClearWinner(results) : pickPointsWinner(results);
      if (winner) {
        console.log(`    → Winner (${optMode}): ${winner.methodId}` +
          (optMode === 'clear'
            ? ` — avg ${fmt(winner.avgMoves)} moves, ${winner.solvedRate.toFixed(0)}% solved`
            : ` — ${fmt(winner.avgPointsPerMove)} pts/move, ${winner.solvedRate.toFixed(0)}% solved`));
        output.levels[level.id] = output.levels[level.id] || { name: level.name };
        output.levels[level.id][optMode] = optMode === 'clear'
          ? {
              method: winner.methodId,
              avgMoves: Number(fmt(winner.avgMoves)),
              avgPoints: Number(fmt(winner.avgPoints)),
              solvedRate: Number(winner.solvedRate.toFixed(1))
            }
          : {
              method: winner.methodId,
              avgPointsPerMove: Number(fmt(winner.avgPointsPerMove)),
              avgMoves: Number(fmt(winner.avgMoves)),
              solvedRate: Number(winner.solvedRate.toFixed(1))
            };
      } else {
        console.log(`    → Winner (${optMode}): none qualified`);
      }
    }

    if (!output.levels[level.id]) {
      output.levels[level.id] = { name: level.name };
    } else {
      output.levels[level.id].name = level.name;
    }
  }

  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(output, null, 2) + '\n');
  console.log(`\nWrote ${path.relative(ROOT, args.out)}`);
}

main();