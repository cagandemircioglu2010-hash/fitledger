// Dump FitLedger's computed fits and diagnostics for a fixed set of datasets, so the
// verify/*.py scripts can recompute everything independently and compare.
// Usage: node scripts/dump-diagnostics.mjs > verify/cases.json
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseCsv, suggestMapping } from '../site/js/csv.js';
import { buildDataset } from '../site/js/dataset.js';
import { diagnose, curvatureCheck } from '../site/js/fit.js';
import { mulberry32, gaussian } from './sim.mjs';

const example = (name) => readFileSync(fileURLToPath(new URL(`../site/examples/${name}`, import.meta.url)), 'utf8');

const datasets = [];
datasets.push({ name: 'hand-worked 5 points', xs: [1, 2, 3, 4, 5], ys: [2.0, 4.1, 5.9, 8.2, 9.8], ws: null, relative: false });

for (const [name, transform] of [
  ['pendulum-planted.csv', 'square'],
  ['pendulum-clean.csv', 'square'],
  ['ohms-law-warming.csv', 'none'],
]) {
  const t = parseCsv(example(name));
  const d = buildDataset(t, { ...suggestMapping(t), yTransform: transform });
  const ws = d.weighted ? d.points.map((p) => p.weight) : null;
  datasets.push({ name: `${name} (y ${transform}, weighting ${d.weighting})`, xs: d.points.map((p) => p.x), ys: d.points.map((p) => p.y), ws, relative: d.weighting === 'transform' });
}

const rand = mulberry32(99);
for (let k = 0; k < 30; k++) {
  const n = 4 + Math.floor(rand() * 37);
  const scale = [1, 1e-6, 1e6, 1][k % 4];
  const offset = k % 4 === 3 ? 1e6 : 0;
  const xs = Array.from({ length: n }, () => offset + (rand() * 20 - 5) * scale);
  const ys = xs.map((x) => 3 - 0.4 * (x - offset) / scale + gaussian(rand) * (0.2 + rand()));
  if (k % 3 === 0) ys[Math.floor(rand() * n)] += 4;
  const weighted = k >= 20;
  const relative = k >= 26;
  const ws = weighted ? xs.map(() => 1 / (0.05 + rand()) ** 2) : null;
  datasets.push({ name: `random #${k + 1} (n=${n}${weighted ? (relative ? ', relative weights' : ', weighted') : ''}${scale !== 1 ? `, x scale ${scale}` : ''}${offset ? ', x offset 1e6' : ''})`, xs, ys, ws, relative });
}

const out = datasets.map((ds) => {
  const d = diagnose(ds.xs, ds.ys, ds.ws, { relative: ds.relative });
  const c = curvatureCheck(ds.xs, ds.ys, ds.ws);
  return {
    name: ds.name,
    xs: ds.xs,
    ys: ds.ys,
    ws: ds.ws,
    relative: ds.relative,
    fit: {
      slope: d.fit.slope,
      intercept: d.fit.intercept,
      seSlope: d.fit.seSlope,
      seIntercept: d.fit.seIntercept,
      sse: d.fit.sse,
      r2: d.fit.r2,
    },
    curvatureP: c.available ? c.pValue : null,
    points: d.points.map((p) => ({
      leverage: p.leverage,
      studentized: p.studentized,
      externallyStudentized: p.externallyStudentized,
      pValue: p.pValue,
      cooksD: p.cooksD,
      dSlope: p.dSlope,
      dfbetasSlope: p.dfbetasSlope,
    })),
  };
});
process.stdout.write(JSON.stringify(out));
