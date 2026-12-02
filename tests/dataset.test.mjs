import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../site/js/csv.js';
import { buildDataset, slopeUnit, invertUnit, derive } from '../site/js/dataset.js';
import { fmtUnc, fmtSig, oneIn } from '../site/js/format.js';

test('transform y → y² with uncertainty propagation', () => {
  const t = parseCsv('L,T,dT\n0.5,1.4,0.01\n1.0,2.0,0.02\n');
  const d = buildDataset(t, { labelCol: null, xCol: 0, yCol: 1, sigmaCol: 2, yTransform: 'square', xUnit: 'm', yUnit: 's' });
  assert.equal(d.points.length, 2);
  assert.ok(Math.abs(d.points[0].y - 1.96) < 1e-12);
  assert.ok(Math.abs(d.points[0].sigma - 2 * 1.4 * 0.01) < 1e-12);
  assert.equal(d.axis.yName, 'T²');
  assert.equal(d.axis.yUnit, 's²');
});

test('rows that cannot be used are listed with reasons; the table is untouched', () => {
  const csv = 'id,x,y,u\na,1,2,0.1\nb,,3,0.1\nc,2,oops,0.1\nd,3,-1,0.1\ne,4,5,0\nf,5,6,0.1\n';
  const t = parseCsv(csv);
  const before = JSON.stringify(t);
  const d = buildDataset(t, { labelCol: 0, xCol: 1, yCol: 2, sigmaCol: 3, yTransform: 'ln' });
  assert.equal(JSON.stringify(t), before, 'buildDataset must not modify the parsed table');
  assert.deepEqual(d.points.map((p) => p.label), ['id a', 'id f']);
  const reasons = Object.fromEntries(d.skipped.map((s) => [s.label, s.reason]));
  assert.match(reasons['id b'], /x is empty/);
  assert.match(reasons['id c'], /not a number/);
  assert.match(reasons['id d'], /log of zero or a negative/);
  assert.match(reasons['id e'], /greater than zero/);
});

test('units for slope and derived results', () => {
  assert.equal(slopeUnit('s²', 'm'), 's²/m');
  assert.equal(invertUnit('s²/m'), 'm/s²');
  assert.equal(invertUnit('1/m'), 'm');
  assert.equal(slopeUnit('V', 'mA'), 'V/mA');
  const g = derive('pendulumG', 4.0243, 0.03, 's²/m');
  assert.equal(g.unit, 'm/s²');
  assert.ok(Math.abs(g.value - (4 * Math.PI ** 2) / 4.0243) < 1e-12);
  assert.ok(Math.abs(g.se - (4 * Math.PI ** 2 * 0.03) / 4.0243 ** 2) < 1e-12);
  const r = derive('ohmR', 0.047, 0.001, 'V/mA');
  assert.equal(r.unit, 'Ω');
  assert.ok(Math.abs(r.value - 47) < 1e-9 && Math.abs(r.se - 1) < 1e-9, 'V/mA slope converts to ohms');
  assert.equal(derive('springK', 0.5, 0.01, 's²/kg').unit, 'N/m');
  assert.match(derive('pendulumG', -1, 0.1, 's²/m').error, /positive/);
  assert.equal(derive('none', 1, 1, ''), null);
});

test('number formatting rounds value to the uncertainty', () => {
  assert.equal(fmtUnc(9.81234, 0.0712), '9.812 ± 0.071');
  assert.equal(fmtUnc(9.81234, 0.0996), '9.81 ± 0.10');
  assert.equal(fmtUnc(12345, 123), '12350 ± 120');
  assert.equal(fmtUnc(0.000123, 0.0000045), '(1.230 ± 0.045) × 10⁻⁴');
  assert.equal(fmtUnc(5, null), '5.000');
  assert.equal(fmtSig(0.001234, 3), '0.00123');
  assert.equal(oneIn(0.0001), 'about 1 in 10,000');
  assert.equal(oneIn(0), 'less than 1 in a billion');
});

test('weighting mode: transform → relative weights, sigma column → absolute, equal on request', () => {
  const t = parseCsv('L,T,dT\n0.5,1.4,0.01\n1.0,2.0,0.02\n1.5,2.45,0.02\n');
  const auto = buildDataset(t, { xCol: 0, yCol: 1, sigmaCol: null, yTransform: 'square' });
  assert.equal(auto.weighting, 'transform');
  assert.equal(auto.yBase, 'T');
  assert.ok(Math.abs(auto.points[1].weight - 1 / (2 * 2.0) ** 2) < 1e-15);
  assert.equal(buildDataset(t, { xCol: 0, yCol: 1, sigmaCol: null, yTransform: 'square', weighting: 'equal' }).weighting, 'none');
  assert.equal(buildDataset(t, { xCol: 0, yCol: 1, sigmaCol: null, yTransform: 'none' }).weighting, 'none');
  const given = buildDataset(t, { xCol: 0, yCol: 1, sigmaCol: 2, yTransform: 'square' });
  assert.equal(given.weighting, 'given');
  assert.ok(Math.abs(given.points[0].weight - 1 / (2 * 1.4 * 0.01) ** 2) < 1e-9);
  const zero = buildDataset(parseCsv('x,y\n1,0\n2,1\n3,2\n'), { xCol: 0, yCol: 1, sigmaCol: null, yTransform: 'square' });
  assert.match(zero.skipped[0].reason, /weight after the transform is undefined/);
});
