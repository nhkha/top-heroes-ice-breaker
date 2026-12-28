/**
 * Winter Maze — shared game engine & optimizer.
 *
 * Pure, DOM-free logic used by BOTH the browser app (index.html, exposed as
 * window.WinterEngine) and the offline benchmark (scripts/benchmark.js,
 * exposed via module.exports). Keeping one copy of the physics and optimizer
 * guarantees the benchmark measures exactly what the app runs.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api; // Node.js
  }
  if (root) {
    root.WinterEngine = api; // Browser
  }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

  // ---- Directions (axial coordinates, pointy-top hexes) ----
  const DIRS = [
    { name: 'N',  dq:  0, dr: -1 },
    { name: 'NE', dq:  1, dr: -1 },
    { name: 'SE', dq:  1, dr:  0 },
    { name: 'S',  dq:  0, dr:  1 },
    { name: 'SW', dq: -1, dr:  1 },
    { name: 'NW', dq: -1, dr:  0 }
  ];

  const DIR_BY_NAME = Object.fromEntries(DIRS.map(d => [d.name, d]));

  // Ice-point economy (from the real game): snow hex = 10 pts, ice hex = 1 pt.
  const PTS_SNOW = 10;
  const PTS_ICE = 1;

  const MAX_MOVES_LIMIT = 120;

  // ---- Key helpers ----
  function keyOf(q, r) {
    return q + ',' + r;
  }

  function parseKey(k) {
    const parts = k.split(',');
    return { q: Number(parts[0]), r: Number(parts[1]) };
  }

  // ---- Tile counting ----
  function countByType(mapCells) {
    let snow = 0, ice = 0;
    for (const v of mapCells.values()) {
      if (v === 'snow') snow++;
      else if (v === 'ice') ice++;
    }
    return { snow, ice };
  }

  function getSnowKeys(mapCells) {
    const list = [];
    for (const [k, v] of mapCells.entries()) {
      if (v === 'snow') list.push(k);
    }
    return list;
  }

  // ---- Slide simulation ----
  // Pure slide simulation on a state object. `randomFn` defaults to
  // Math.random; the benchmark injects a seeded PRNG for paired trials.
  function simulateSlide(state, dir, forcedTpKey = null, deferTeleport = false, randomFn = Math.random) {
    const nextCells = new Map(state.cells);
    let cq = state.player.q;
    let cr = state.player.r;
    const path = [];
    let converted = 0;
    let pointsGained = 0;
    let hitTeleport = false;
    let tpTarget = null;

    while (true) {
      const nq = cq + dir.dq;
      const nr = cr + dir.dr;
      const nk = keyOf(nq, nr);
      if (!nextCells.has(nk)) break;
      const tile = nextCells.get(nk);
      if (tile === 'rock') break;

      cq = nq;
      cr = nr;
      path.push({ q: cq, r: cr });

      if (tile === 'snow') {
        nextCells.set(nk, 'ice');
        converted++;
        pointsGained += PTS_SNOW;
      } else if (tile === 'ice') {
        pointsGained += PTS_ICE;
      } else if (tile === 'teleport') {
        hitTeleport = true;
        break;
      }
    }

    if (path.length === 0) {
      return null; // blocked immediately
    }

    if (hitTeleport && !deferTeleport) {
      const snowList = getSnowKeys(nextCells);
      if (snowList.length > 0) {
        const chosenKey = (forcedTpKey && nextCells.get(forcedTpKey) === 'snow')
          ? forcedTpKey
          : snowList[Math.floor(randomFn() * snowList.length)];
        tpTarget = chosenKey;
        const pos = parseKey(chosenKey);
        cq = pos.q;
        cr = pos.r;
        nextCells.set(chosenKey, 'ice');
        converted++;
        pointsGained += PTS_SNOW; // landing on snow scores like a normal snow hex
      }
    }

    return {
      state: {
        cells: nextCells,
        player: { q: cq, r: cr },
        moves: state.moves + 1,
        points: (state.points || 0) + pointsGained
      },
      path,
      converted,
      hitTeleport,
      tpTarget
    };
  }

  function getSlidePreview(state, dir) {
    let cq = state.player.q;
    let cr = state.player.r;
    const path = [];
    while (true) {
      const nq = cq + dir.dq;
      const nr = cr + dir.dr;
      const nk = keyOf(nq, nr);
      if (!state.cells.has(nk)) break;
      const tile = state.cells.get(nk);
      if (tile === 'rock') break;
      cq = nq;
      cr = nr;
      path.push(nk);
      if (tile === 'teleport') break;
    }
    return path;
  }

  // ---- Heuristics ----

  // BFS over slide moves: how many slides away is the nearest snow (or teleport)?
  // Optimistic heuristic — reaching a teleport counts as progress even though
  // the landing hex is random. Returns a fixed penalty when nothing is reachable.
  function bfsDistToSnow(cells, startPos) {
    const startKey = keyOf(startPos.q, startPos.r);
    const visited = new Set([startKey]);
    const queue = [[startPos, 0]];
    let head = 0;
    while (head < queue.length) {
      const [pos, dist] = queue[head++];
      for (const d of DIRS) {
        let cq = pos.q, cr = pos.r, moved = false;
        let hitSnowOrTeleport = false;
        while (true) {
          const nq = cq + d.dq, nr = cr + d.dr;
          const nk = keyOf(nq, nr);
          if (!cells.has(nk)) break;
          const t = cells.get(nk);
          if (t === 'rock') break;
          cq = nq; cr = nr; moved = true;
          if (t === 'snow') { hitSnowOrTeleport = true; break; }
          if (t === 'teleport') { hitSnowOrTeleport = true; break; }
        }
        if (hitSnowOrTeleport) return dist + 1;
        if (moved) {
          const stopKey = keyOf(cq, cr);
          if (!visited.has(stopKey)) {
            visited.add(stopKey);
            queue.push([{ q: cq, r: cr }, dist + 1]);
          }
        }
      }
    }
    return 15; // unreachable fallback penalty
  }

  // Compact identity of a state: player position + remaining snow hexes.
  // Rock/teleport are static and ice is just cleared snow, so this is lossless.
  function stateKey(cells, player) {
    const snowKeys = [];
    for (const [k, v] of cells.entries()) {
      if (v === 'snow') snowKeys.push(k);
    }
    snowKeys.sort();
    return keyOf(player.q, player.r) + '|' + snowKeys.join(';');
  }

  // Best immediate ice-point gain available from this state (teleport
  // landing is estimated as a snow hex).
  function bestNextPoints(cells, player) {
    let best = 0;
    for (const d of DIRS) {
      let cq = player.q, cr = player.r, gain = 0, steps = 0;
      while (true) {
        const nq = cq + d.dq, nr = cr + d.dr;
        const nk = keyOf(nq, nr);
        if (!cells.has(nk)) break;
        const t = cells.get(nk);
        if (t === 'rock') break;
        cq = nq; cr = nr; steps++;
        if (t === 'snow') gain += PTS_SNOW;
        else if (t === 'ice') gain += PTS_ICE;
        else if (t === 'teleport') { gain += PTS_SNOW; break; }
      }
      if (steps > 0 && gain > best) best = gain;
    }
    return best;
  }

  // ---- Scoring ----
  // `cfg` carries the optimizer mode and tunable economy weights:
  //   { optMode: 'clear' | 'points', moveCost, clearBonus }
  function scoreState(state, cfg) {
    const { snow } = countByType(state.cells);
    const moveCost = cfg.moveCost;
    const clearBonus = cfg.clearBonus;

    if (cfg.optMode === 'points') {
      // Points-per-move mode: maximize net value = points - move cost.
      // The move cost prevents infinite ice-farming loops.
      if (snow === 0) {
        // Win offset (>50000) so the beam search early-exit triggers and
        // winning branches are compared fairly by actual points.
        return 100000 + (state.points || 0) + clearBonus - moveCost * state.moves;
      }
      const bnp = bestNextPoints(state.cells, state.player);
      const d = bnp > 0 ? 1 : bfsDistToSnow(state.cells, state.player);
      return (state.points || 0) - moveCost * state.moves + 0.6 * bnp - 1.5 * d;
    }

    if (snow === 0) {
      // Points tie-breaker (0.01) never outweighs saving a move (100),
      // so equal-move finishes always pick the longest, highest-scoring slide.
      return 100000 - state.moves * 100 + (state.points || 0) * 0.01;
    }
    // Best immediate conversion available from this state
    let bestNext = 0;
    for (const d of DIRS) {
      let cq = state.player.q, cr = state.player.r, gain = 0, steps = 0;
      while (true) {
        const nq = cq + d.dq, nr = cr + d.dr;
        const nk = keyOf(nq, nr);
        if (!state.cells.has(nk)) break;
        const t = state.cells.get(nk);
        if (t === 'rock') break;
        cq = nq; cr = nr; steps++;
        if (t === 'snow') gain++;
        if (t === 'teleport') { gain += 1.2; break; }
      }
      if (steps > 0 && gain > bestNext) bestNext = gain;
    }
    // Distance gradient toward the nearest snow via BFS when no immediate gain
    const d = bestNext > 0 ? 1 : bfsDistToSnow(state.cells, state.player);
    return -snow * 10 - state.moves * 1.5 - d * 2.5 + bestNext * 1.2;
  }

  // ---- Move selection strategies ----
  // All strategies receive:
  //   { state, cfg, randomFn, onBranch }
  // `randomFn` is the PRNG used for teleport sampling / tie-break jitter.
  // `onBranch(dirs)` (optional) receives the winning branch's full direction
  // sequence — used by the app's Multi-Step Hint feature.

  function chooseMoveGreedy(ctx) {
    const { state, cfg, randomFn } = ctx;
    const byPoints = cfg && cfg.optMode === 'points';
    let bestDir = null;
    let bestScore = -Infinity;
    for (const d of DIRS) {
      const res = simulateSlide(state, d, null, false, randomFn);
      if (!res) continue;
      // 'clear' mode: prefer converting snow; if teleport, treat as +1.1 snow.
      // 'points' mode: score by actual points gained. simulateSlide() already
      // credits the teleport landing (+PTS_SNOW) in res.state.points when it
      // resolves, so no extra PTS_SNOW is added here (that would double-count).
      let score;
      if (byPoints) {
        score = (res.state.points || 0) - (state.points || 0);
      } else {
        score = res.converted + (res.hitTeleport ? 0.2 : 0);
      }
      score += randomFn() * 0.05;
      if (score > bestScore) {
        bestScore = score;
        bestDir = d;
      }
    }
    return bestDir;
  }

  function chooseMoveLookahead(ctx) {
    const { state, cfg, randomFn } = ctx;
    let bestDir = null;
    let bestVal = -Infinity;
    let bestWinDir = null;
    let bestWinScore = -Infinity;
    for (const d1 of DIRS) {
      const r1 = simulateSlide(state, d1, null, false, randomFn);
      if (!r1) continue;
      const s1 = countByType(r1.state.cells).snow;
      // Compare ALL winning directions by score instead of returning the
      // first one, so the longest/highest-scoring finish wins.
      if (s1 === 0) {
        const winSc = scoreState(r1.state, cfg);
        if (winSc > bestWinScore) {
          bestWinScore = winSc;
          bestWinDir = d1;
        }
        continue;
      }

      // If teleport, sample 3 outcomes and average
      let val = 0;
      const samples = r1.hitTeleport ? 3 : 1;
      for (let k = 0; k < samples; k++) {
        const sampleRes = (k === 0) ? r1 : simulateSlide(state, d1, null, false, randomFn);
        let bestSecond = -Infinity;
        for (const d2 of DIRS) {
          const r2 = simulateSlide(sampleRes.state, d2, null, false, randomFn);
          if (!r2) continue;
          const sc = scoreState(r2.state, cfg);
          if (sc > bestSecond) bestSecond = sc;
        }
        val += (bestSecond === -Infinity ? scoreState(sampleRes.state, cfg) : bestSecond);
      }
      val = val / samples + randomFn() * 0.05;
      if (val > bestVal) {
        bestVal = val;
        bestDir = d1;
      }
    }
    if (bestWinDir) return bestWinDir;
    return bestDir;
  }

  function chooseMoveBeam(ctx) {
    const { state, cfg, randomFn, onBranch } = ctx;
    const BEAM_WIDTH = cfg.beamWidth || 24;
    const DEPTH = cfg.beamDepth || 5;

    // First ply: average teleport outcomes over 4 samples (expected value)
    let frontier = [];
    const seenFirst = new Set();
    let bestWinDir = null;
    let bestWinScore = -Infinity;

    for (const d of DIRS) {
      const r = simulateSlide(state, d, null, false, randomFn);
      if (!r) continue;
      // Compare ALL winning directions by score instead of returning the
      // first one, so equal-move finishes pick the longest, highest-
      // scoring slide (works for both 'clear' and 'points' modes).
      if (countByType(r.state.cells).snow === 0) {
        const winSc = scoreState(r.state, cfg);
        if (winSc > bestWinScore) {
          bestWinScore = winSc;
          bestWinDir = d;
        }
        continue;
      }

      if (r.hitTeleport) {
        // Sample 3 more outcomes and average the scores
        const samples = [r];
        for (let k = 0; k < 3; k++) {
          const extra = simulateSlide(state, d, null, false, randomFn);
          if (extra) samples.push(extra);
        }
        let sum = 0;
        for (const s of samples) sum += scoreState(s.state, cfg);
        const avgScore = sum / samples.length;
        // Keep the sample closest to the average as the representative
        let best = samples[0];
        let bestDiff = Math.abs(scoreState(best.state, cfg) - avgScore);
        for (const s of samples) {
          const diff = Math.abs(scoreState(s.state, cfg) - avgScore);
          if (diff < bestDiff) { bestDiff = diff; best = s; }
        }
        const key = stateKey(best.state.cells, best.state.player);
        if (!seenFirst.has(key)) {
          seenFirst.add(key);
          frontier.push({ firstDir: d, dirs: [d], state: best.state, score: avgScore });
        }
      } else {
        const key = stateKey(r.state.cells, r.state.player);
        if (!seenFirst.has(key)) {
          seenFirst.add(key);
          frontier.push({ firstDir: d, dirs: [d], state: r.state, score: scoreState(r.state, cfg) });
        }
      }
    }

    if (bestWinDir) {
      if (onBranch) onBranch([bestWinDir]);
      return bestWinDir;
    }
    if (frontier.length === 0) return null;

    for (let depth = 1; depth < DEPTH; depth++) {
      const nextFrontier = [];
      for (const node of frontier) {
        for (const d of DIRS) {
          const r = simulateSlide(node.state, d, null, false, randomFn);
          if (!r) continue;
          // scoreState() already handles winning states correctly for
          // both 'clear' and 'points' optimizer modes.
          const sc = scoreState(r.state, cfg);
          nextFrontier.push({
            firstDir: node.firstDir,
            dirs: node.dirs.concat([d]),
            state: r.state,
            score: sc
          });
        }
      }
      if (nextFrontier.length === 0) break;
      // Sort first, then dedup while taking the top BEAM_WIDTH so the
      // highest-scoring branch survives for each unique state.
      nextFrontier.sort((a, b) => b.score - a.score);
      const seen = new Set();
      frontier = [];
      for (const node of nextFrontier) {
        const key = stateKey(node.state.cells, node.state.player);
        if (seen.has(key)) continue;
        seen.add(key);
        frontier.push(node);
        if (frontier.length >= BEAM_WIDTH) break;
      }
      if (frontier[0].score > 50000) break;
    }

    frontier.sort((a, b) => b.score - a.score);
    // Expose the winning branch's full direction sequence (firstDir remains
    // the first element) for the Multi-Step Hint feature.
    if (onBranch) onBranch(frontier[0].dirs.slice());
    return frontier[0].firstDir;
  }

  function chooseMoveRandom(ctx) {
    const { state, randomFn } = ctx;
    const valid = [];
    for (const d of DIRS) {
      if (getSlidePreview(state, d).length > 0) valid.push(d);
    }
    if (valid.length === 0) return null;
    return valid[Math.floor(randomFn() * valid.length)];
  }

  const STRATEGIES = {
    beam: chooseMoveBeam,
    lookahead: chooseMoveLookahead,
    greedy: chooseMoveGreedy,
    random: chooseMoveRandom
  };

  // pickMove keeps the simple single-direction contract used by the app's
  // simulations, benchmarks, and heavy runs.
  function pickMove(strategy, state, cfg, randomFn = Math.random, onBranch = null) {
    const fn = STRATEGIES[strategy] || chooseMoveRandom;
    return fn({ state, cfg, randomFn, onBranch });
  }

  // ---- Full-run simulation ----
  // `randomFn` may be a single PRNG or an object { env, strat }: `env` drives
  // the real game's teleport landings (simulateSlide) while `strat` drives the
  // strategy's internal sampling (tie-break jitter, teleport-outcome averaging).
  // Keeping them separate means a strategy's extra random draws can never
  // perturb the environment's teleport sequence across methods.
  function runFullSimulation(strategy, startState, cfg, randomFn = Math.random) {
    const envRng = (randomFn && typeof randomFn === 'object') ? randomFn.env : randomFn;
    const stratRng = (randomFn && typeof randomFn === 'object') ? randomFn.strat : randomFn;
    let st = startState;
    const steps = [];
    while (countByType(st.cells).snow > 0 && st.moves < MAX_MOVES_LIMIT) {
      const dir = pickMove(strategy, st, cfg, stratRng);
      if (!dir) break;
      const res = simulateSlide(st, dir, null, false, envRng);
      if (!res) break;
      steps.push({ dirName: dir.name, tpTarget: res.tpTarget });
      st = res.state;
    }
    const solved = countByType(st.cells).snow === 0;
    return { solved, moves: st.moves, points: st.points || 0, steps };
  }

  // ---- Candidate methods ----
  // Named configs shared by the offline benchmark and the web app. Each
  // method bundles a strategy with beam width/depth and the points-mode
  // economy weights (moveCost / clearBonus).
  const METHODS = [
    { id: 'beam_default',   label: 'Beam Search (default)',        strategy: 'beam',      beamWidth: 24, beamDepth: 5, moveCost: 15, clearBonus: 30 },
    { id: 'beam_deep',      label: 'Beam Search (deep, 16x7)',     strategy: 'beam',      beamWidth: 16, beamDepth: 7, moveCost: 15, clearBonus: 30 },
    { id: 'beam_wide',      label: 'Beam Search (wide, 40x5)',     strategy: 'beam',      beamWidth: 40, beamDepth: 5, moveCost: 15, clearBonus: 30 },
    { id: 'beam_low_cost',  label: 'Beam (low move cost 10)',      strategy: 'beam',      beamWidth: 24, beamDepth: 5, moveCost: 10, clearBonus: 30 },
    { id: 'beam_high_cost', label: 'Beam (high move cost 20)',     strategy: 'beam',      beamWidth: 24, beamDepth: 5, moveCost: 20, clearBonus: 30 },
    { id: 'beam_cost25',    label: 'Beam (very high move cost 25)', strategy: 'beam',     beamWidth: 24, beamDepth: 5, moveCost: 25, clearBonus: 30 },
    { id: 'beam_bonus50',   label: 'Beam (clear bonus 50)',        strategy: 'beam',      beamWidth: 24, beamDepth: 5, moveCost: 15, clearBonus: 50 },
    { id: 'lookahead_2',    label: '2-Step Lookahead',             strategy: 'lookahead', beamWidth: 24, beamDepth: 5, moveCost: 15, clearBonus: 30 },
    { id: 'greedy',         label: 'Greedy (max snow / slide)',    strategy: 'greedy',    beamWidth: 24, beamDepth: 5, moveCost: 15, clearBonus: 30 }
  ];

  const METHOD_BY_ID = Object.fromEntries(METHODS.map(m => [m.id, m]));

  // Build the scoring config for a method + optimizer mode.
  function methodConfig(method, optMode) {
    return {
      optMode,
      moveCost: method.moveCost,
      clearBonus: method.clearBonus,
      beamWidth: method.beamWidth,
      beamDepth: method.beamDepth
    };
  }

  // ---- Seeded PRNG (mulberry32) for paired deterministic trials ----
  function makeRng(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  return {
    DIRS,
    DIR_BY_NAME,
    PTS_SNOW,
    PTS_ICE,
    MAX_MOVES_LIMIT,
    keyOf,
    parseKey,
    countByType,
    getSnowKeys,
    simulateSlide,
    getSlidePreview,
    bfsDistToSnow,
    stateKey,
    bestNextPoints,
    scoreState,
    chooseMoveGreedy,
    chooseMoveLookahead,
    chooseMoveBeam,
    chooseMoveRandom,
    pickMove,
    runFullSimulation,
    METHODS,
    METHOD_BY_ID,
    methodConfig,
    makeRng
  };
});