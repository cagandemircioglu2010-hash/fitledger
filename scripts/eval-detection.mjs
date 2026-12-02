// Evaluation E3: how well does FitLedger's flag find a planted recording error, and
// what happens with the obvious alternative of "drop the point farthest from the line"?
//
// Simulated pendulum labs (same generator as the bundled examples: 8 lengths × 3 trials,
// stopwatch scatter σ = 0.10 s on each 10-swing time, true g = 9.81 m/s²).
// Usage: node scripts/eval-detection.mjs [trialsPerCondition]   (default 4000, fixed seeds)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pendulumRuns, PENDULUM_LENGTHS } from './sim.mjs';
import { diagnose, fitLine, isFlagged } from '../site/js/fit.js';

const TRIALS = Number(process.argv[2] || 4000);
const G = 9.81;
const K = 4 * Math.PI * Math.PI;

// Two analyses of the same data:
//  - "spreadsheet": an ordinary unweighted trendline (what Excel/Sheets would draw);
//    the baseline student move is to drop the point farthest from that line.
//  - "FitLedger": the app's default for T² vs L, weighted for equal scatter in the
//    recorded period (w = 1/(2T)², relative), with the Bonferroni-corrected flag.
const argmax = (a) => a.reduce((best, v, i) => (v > a[best] ? i : best), 0);
const toG = (f) => ({ g: K / f.slope, se: (K * f.seSlope) / f.slope ** 2 });

function analyse(rows) {
  const xs = rows.map((r) => r.length_m);
  const ys = rows.map((r) => r.period_s ** 2);
  const ws = rows.map((r) => 1 / (2 * r.period_s) ** 2);
  const sheet = diagnose(xs, ys);
  const app = diagnose(xs, ys, ws, { relative: true });
  const without = (drop, weights, opts) => {
    const keep = (_, i) => !drop.includes(i);
    return toG(fitLine(xs.filter(keep), ys.filter(keep), weights ? weights.filter(keep) : null, opts));
  };
  const farthest = argmax(sheet.points.map((p) => Math.abs(p.residual)));
  const gSheet = K / sheet.fit.slope;
  const mostInfluentialSheet = argmax(sheet.points.map((p) => Math.abs(K / p.slopeWithout - gSheet)));
  const flagged = app.points.map((p, i) => (isFlagged(p) ? i : -1)).filter((i) => i >= 0);
  return {
    farthest,
    mostInfluentialSheet,
    topT: argmax(app.points.map((p) => Math.abs(p.externallyStudentized))),
    flagged,
    unweightedFlagCount: sheet.points.filter(isFlagged).length,
    sheetAll: toG(sheet.fit),
    sheetDropFarthest: without([farthest], null, {}),
    appAll: toG(app.fit),
    appDropFlagged: flagged.length ? without(flagged, ws, { relative: true }) : toG(app.fit),
  };
}

const covers = (r) => Math.abs(r.g - G) <= r.se;
const pct = (n, d) => (100 * n) / d;

// --- Clean data: false alarms, coverage, and "farthest point ≠ most influential point".
function cleanStudy() {
  const c = { anyFlag: 0, anyFlagUnweighted: 0, coverSheet: 0, coverSheetDrop: 0, coverApp: 0, coverAppDrop: 0, farthestIsMostInfluential: 0, seRatio: 0 };
  for (let t = 0; t < TRIALS; t++) {
    const a = analyse(pendulumRuns({ seed: 1_000_000 + t }));
    if (a.flagged.length) c.anyFlag++;
    if (a.unweightedFlagCount) c.anyFlagUnweighted++;
    if (covers(a.sheetAll)) c.coverSheet++;
    if (covers(a.sheetDropFarthest)) c.coverSheetDrop++;
    if (covers(a.appAll)) c.coverApp++;
    if (covers(a.appDropFlagged)) c.coverAppDrop++;
    if (a.farthest === a.mostInfluentialSheet) c.farthestIsMostInfluential++;
    c.seRatio += a.sheetDropFarthest.se / a.sheetAll.se;
  }
  return {
    trials: TRIALS,
    falseAlarmRate: pct(c.anyFlag, TRIALS),
    falseAlarmRateIfUnweighted: pct(c.anyFlagUnweighted, TRIALS),
    coverageSpreadsheetAllPoints: pct(c.coverSheet, TRIALS),
    coverageSpreadsheetDropFarthest: pct(c.coverSheetDrop, TRIALS),
    coverageFitLedgerAllPoints: pct(c.coverApp, TRIALS),
    coverageFitLedgerExcludeFlaggedOnly: pct(c.coverAppDrop, TRIALS),
    farthestIsMostInfluential: pct(c.farthestIsMostInfluential, TRIALS),
    meanUncertaintyRatioAfterDroppingFarthest: c.seRatio / TRIALS,
  };
}

// --- Planted errors: one run's 10-swing time is wrong.
const POSITIONS = {
  middle: PENDULUM_LENGTHS.indexOf(0.5) * 3 + 2, // run number of a trial at L = 0.5 m
  edge: PENDULUM_LENGTHS.indexOf(0.9) * 3 + 2, // run number of a trial at L = 0.9 m
};
const ERRORS = [
  { id: 'offset 0.2 s', plant: (run, sign) => ({ run, type: 'offset', seconds: 0.2 * sign }) },
  { id: 'offset 0.3 s', plant: (run, sign) => ({ run, type: 'offset', seconds: 0.3 * sign }) },
  { id: 'offset 0.5 s', plant: (run, sign) => ({ run, type: 'offset', seconds: 0.5 * sign }) },
  { id: 'offset 1.0 s', plant: (run, sign) => ({ run, type: 'offset', seconds: 1.0 * sign }) },
  { id: 'miscount (9 swings)', plant: (run) => ({ run, type: 'miscount' }) },
];

function plantedStudy() {
  const rows = [];
  let seed = 2_000_000;
  for (const err of ERRORS) {
    for (const [pos, run] of Object.entries(POSITIONS)) {
      let flaggedPlanted = 0;
      let falseFlags = 0;
      let topTHit = 0;
      let eyeballHit = 0;
      let coverAll = 0;
      let coverFlagged = 0;
      for (let t = 0; t < TRIALS; t++) {
        const sign = t % 2 === 0 ? 1 : -1;
        const a = analyse(pendulumRuns({ seed: seed++, plant: err.plant(run, sign) }));
        const planted = run - 1;
        if (a.flagged.includes(planted)) flaggedPlanted++;
        if (a.flagged.some((i) => i !== planted)) falseFlags++;
        if (a.topT === planted) topTHit++;
        if (a.farthest === planted) eyeballHit++;
        if (covers(a.appAll)) coverAll++;
        if (covers(a.appDropFlagged)) coverFlagged++;
      }
      rows.push({
        error: err.id,
        position: `${pos} (L = ${PENDULUM_LENGTHS[Math.floor((run - 1) / 3)]} m, run ${run})`,
        trials: TRIALS,
        flagFindsPlanted: pct(flaggedPlanted, TRIALS),
        otherPointFlagged: pct(falseFlags, TRIALS),
        topRankIsPlanted: pct(topTHit, TRIALS),
        farthestFromLineIsPlanted: pct(eyeballHit, TRIALS),
        coverageAllPoints: pct(coverAll, TRIALS),
        coverageAfterExcludingFlagged: pct(coverFlagged, TRIALS),
      });
    }
  }
  return rows;
}

const started = Date.now();
const results = {
  generatedBy: 'scripts/eval-detection.mjs',
  setup: { lengths: PENDULUM_LENGTHS, trialsPerLength: 3, sigmaT10: 0.1, trueG: G, trialsPerCondition: TRIALS },
  clean: cleanStudy(),
  planted: plantedStudy(),
};
results.seconds = (Date.now() - started) / 1000;
writeFileSync(fileURLToPath(new URL('../docs/evaluation-results.json', import.meta.url)), JSON.stringify(results, null, 2) + '\n');

const f = (v) => `${v.toFixed(1)}%`;
const C = results.clean;
console.log(`Clean datasets (${TRIALS}):`);
console.log(`  false alarm (any point flagged): FitLedger default ${f(C.falseAlarmRate)}; same test without transform weighting ${f(C.falseAlarmRateIfUnweighted)}`);
console.log(`  ±1 SE covers true g: spreadsheet all points ${f(C.coverageSpreadsheetAllPoints)}, spreadsheet after dropping farthest point ${f(C.coverageSpreadsheetDropFarthest)}, FitLedger all points ${f(C.coverageFitLedgerAllPoints)}, FitLedger excluding flagged only ${f(C.coverageFitLedgerExcludeFlaggedOnly)}`);
console.log(`  farthest point from the trendline is also the one that moves g most: ${f(C.farthestIsMostInfluential)}`);
console.log(`  uncertainty after dropping the farthest point, relative to all points: ×${C.meanUncertaintyRatioAfterDroppingFarthest.toFixed(3)}`);
console.log('\n| Planted error | Position | Flag finds it | Another point flagged | Ranked #1 by t | Farthest from trendline | ±1 SE covers g (all points) | ±1 SE covers g (excluding flagged) |');
console.log('|---|---|---|---|---|---|---|---|');
for (const r of results.planted) {
  console.log(`| ${r.error} | ${r.position} | ${f(r.flagFindsPlanted)} | ${f(r.otherPointFlagged)} | ${f(r.topRankIsPlanted)} | ${f(r.farthestFromLineIsPlanted)} | ${f(r.coverageAllPoints)} | ${f(r.coverageAfterExcludingFlagged)} |`);
}
console.log(`\n${results.seconds.toFixed(1)} s`);
