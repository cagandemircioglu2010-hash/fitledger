// Verify FitLedger on each apparatus separately. Optionally regenerate the
// browser example from the original classroom transcription.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCsv } from '../site/js/csv.js';
import { buildDataset } from '../site/js/dataset.js';
import { analyze, compare } from '../site/js/analysis.js';
import { fmtUnc } from '../site/js/format.js';

const source = new URL('../verify/fixtures/geol-333-714-pendulum.csv', import.meta.url);
const browserExample = new URL('../site/examples/geol-333-714-station-a.csv', import.meta.url);
const table = parseCsv(readFileSync(source, 'utf8'));
assert.deepEqual(table.headers, ['station', 'trial', 'length_m', 't10_s', 'period_s']);
assert.equal(table.rows.length, 125);

// An independent weighted regression of squared period on length, using raw sums.
function referenceSlope(rows) {
  let sw = 0, swx = 0, swy = 0, swxx = 0, swxy = 0;
  for (const { cells } of rows) {
    const x = Number(cells[2]);
    const y = Number(cells[4]) ** 2;
    assert.ok(Math.abs(Number(cells[3]) / 10 - Number(cells[4])) < 1e-12);
    const w = 1 / (4 * y);
    sw += w;
    swx += w * x;
    swy += w * y;
    swxx += w * x * x;
    swxy += w * x * y;
  }
  return (sw * swxy - swx * swy) / (sw * swxx - swx * swx);
}

console.log('| Station | Runs | g ± 1 SE (m/s²) | Flagged runs | Most influential run | g without that run (m/s²) |');
console.log('|---|---:|---:|---:|---:|---:|');
for (const station of ['A', 'B', 'C', 'D', 'E']) {
  const rows = table.rows.filter((row) => row.cells[0] === station);
  assert.equal(rows.length, 25);
  assert.equal(new Set(rows.map((row) => row.cells[2])).size, 5);
  const csv = 'run,length_m,t10_s,period_s\n' + rows.map(({ cells }, index) =>
    [station + String(index + 1).padStart(2, '0'), ...cells.slice(2)].join(',')
  ).join('\n') + '\n';
  if (station === 'A') {
    if (process.argv.includes('--write-example')) writeFileSync(browserExample, csv);
    assert.equal(readFileSync(browserExample, 'utf8'), csv, 'The bundled example matches the measured fixture.');
  }
  const dataset = buildDataset(parseCsv(csv), {
    labelCol: 0, xCol: 1, yCol: 3, sigmaCol: null, xUnit: 'm', yUnit: 's',
    yTransform: 'square', weighting: 'auto',
  });
  assert.equal(dataset.points.length, 25);
  const result = analyze(dataset, 'pendulumG');
  assert.equal(result.diag.fit.ok, true);
  assert.ok(Math.abs(result.diag.fit.slope - referenceSlope(rows)) < 1e-11, `Station ${station}: all-run slope`);
  const top = result.influenceOrder[0];
  const without = compare(result, dataset, top);
  assert.equal(without.without.ok, true);
  assert.ok(Math.abs(without.without.slope - referenceSlope(rows.filter((_, index) => index !== top))) < 1e-11, `Station ${station}: deleted-run slope`);
  const g = fmtUnc(result.derivedAll.value, result.derivedAll.se);
  const gWithout = fmtUnc(without.derivedWithout.value, without.derivedWithout.se);
  const flags = result.flagged.map((index) => dataset.points[index].label.replace('run ', '')).join(', ') || 'None';
  console.log(`| ${station} | 25 | ${g} | ${flags} | ${without.point.label.replace('run ', '')} | ${gWithout} |`);
}
