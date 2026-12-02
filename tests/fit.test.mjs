import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitLine, diagnose, fitWithout, curvatureCheck, rankByInfluence, isFlagged } from '../site/js/fit.js';
import { tTwoSided, incompleteBeta } from '../site/js/stats.js';

const close = (a, b, rel = 1e-10, msg = '') =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b)), `${msg} expected ${b}, got ${a}`);

// Small deterministic PRNG so tests are reproducible.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('hand-calculated straight line (worked by hand in docs/EVALUATION.md)', () => {
  const xs = [1, 2, 3, 4, 5];
  const ys = [2.0, 4.1, 5.9, 8.2, 9.8];
  const f = fitLine(xs, ys);
  assert.equal(f.ok, true);
  close(f.slope, 1.97, 1e-12, 'slope');
  close(f.intercept, 0.09, 1e-12, 'intercept');
  close(f.sse, 0.091, 1e-12, 'SSE');
  close(f.seSlope, Math.sqrt(0.091 / 3 / 10), 1e-12, 'SE slope');
  close(f.seIntercept, Math.sqrt((0.091 / 3) * (1 / 5 + 9 / 10)), 1e-12, 'SE intercept');
});

test('closed-form leave-one-out equals a brute-force refit (unweighted and weighted)', () => {
  const r = rng(42);
  for (let trial = 0; trial < 50; trial++) {
    const n = 4 + Math.floor(r() * 30);
    const xs = Array.from({ length: n }, () => r() * 10 - 3);
    const ys = xs.map((x) => 1.5 - 0.7 * x + (r() - 0.5) * 2);
    const weighted = trial % 2 === 1;
    const ws = weighted ? xs.map(() => 0.2 + r() * 5) : null;
    const d = diagnose(xs, ys, ws);
    d.points.forEach((p, i) => {
      const refit = fitWithout(xs, ys, ws, i);
      close(p.slopeWithout, refit.slope, 1e-9, `trial ${trial} point ${i} slope`);
      close(p.interceptWithout, refit.intercept, 1e-9, `trial ${trial} point ${i} intercept`);
    });
  }
});

test('externally studentized residual equals the deleted-prediction t statistic', () => {
  const r = rng(7);
  const n = 12;
  const xs = Array.from({ length: n }, (_, i) => i * 0.5);
  const ys = xs.map((x) => 2 + 3 * x + (r() - 0.5));
  ys[4] += 3; // plant an outlier
  const d = diagnose(xs, ys);
  d.points.forEach((p, i) => {
    const xr = xs.filter((_, j) => j !== i);
    const f = fitWithout(xs, ys, null, i);
    const s2 = f.sse / (n - 3);
    const pred = f.intercept + f.slope * xs[i];
    const xbar = xr.reduce((a, b) => a + b, 0) / xr.length;
    const v = s2 * (1 + 1 / (n - 1) + (xs[i] - xbar) ** 2 / f.Sxx);
    close(p.externallyStudentized, (ys[i] - pred) / Math.sqrt(v), 1e-9, `point ${i}`);
  });
  assert.equal(rankByInfluence(d.points).length, n);
  assert.ok(isFlagged(d.points[4]), 'planted outlier should be flagged');
});

test('Student t two-sided p-values match reference values', () => {
  close(tTwoSided(2, 10), 0.07338803477074, 1e-9, 't=2, df=10');
  close(tTwoSided(12.7062047361747, 1), 0.05, 1e-9, 't=12.706, df=1');
  close(tTwoSided(2.0859634472658, 20), 0.05, 1e-9, 't=2.086, df=20');
  close(tTwoSided(-3, 5), 0.0300992445, 1e-8, 't=-3, df=5');
  assert.equal(tTwoSided(0, 5), 1);
  assert.equal(tTwoSided(Infinity, 5), 0);
  assert.ok(Number.isNaN(tTwoSided(1, 0)));
  close(incompleteBeta(0.5, 2, 3), 0.6875, 1e-12, 'I_0.5(2,3)');
});

test('undefined cases return clear failures instead of numbers', () => {
  assert.equal(fitLine([], []).code, 'no-points');
  assert.equal(fitLine([1], [2]).code, 'one-point');
  assert.equal(fitLine([2, 2, 2], [1, 2, 3]).code, 'x-constant');
  const two = fitLine([0, 1], [1, 3]);
  assert.equal(two.ok, true);
  assert.equal(two.seSlope, null);
  assert.match(two.note, /two points/);
  const three = diagnose([0, 1, 2], [0, 1, 3]);
  assert.equal(three.outlierTestAvailable, false, 'outlier test needs n >= 4');
});

test('exact straight line: zero scatter, no flags, no NaN', () => {
  const xs = [0, 1, 2, 3, 4];
  const ys = xs.map((x) => 3 * x - 1);
  const d = diagnose(xs, ys);
  assert.equal(d.fit.s2, 0);
  assert.equal(d.fit.seSlope, 0);
  for (const p of d.points) {
    assert.equal(p.externallyStudentized, 0);
    assert.equal(isFlagged(p), false);
  }
});

test('one point off an otherwise exact line gets an infinite t and is flagged', () => {
  const xs = [0, 1, 2, 3, 4, 5];
  const ys = xs.map((x) => 2 * x);
  ys[2] += 1;
  const d = diagnose(xs, ys);
  assert.equal(d.points[2].externallyStudentized, Infinity);
  assert.equal(d.points[2].pBonferroni, 0);
  assert.ok(isFlagged(d.points[2]));
});

test('a point whose removal leaves all x equal is marked, not divided by zero', () => {
  const d = diagnose([1, 1, 1, 2], [1, 1.1, 0.9, 5]);
  assert.equal(d.points[3].soleSupport, true);
  assert.equal(d.points[3].slopeWithout, null);
  assert.equal(fitWithout([1, 1, 1, 2], [1, 1.1, 0.9, 5], null, 3).code, 'x-constant');
});

test('large offsets do not lose precision (centered sums)', () => {
  const xs = [1e9 + 1, 1e9 + 2, 1e9 + 3, 1e9 + 4];
  const ys = [2, 4.1, 5.9, 8.2];
  const shifted = fitLine([1, 2, 3, 4], ys);
  const f = fitLine(xs, ys);
  close(f.slope, shifted.slope, 1e-6, 'slope with 1e9 offset');
});

test('curvature check separates a curve from a noisy line', () => {
  const r = rng(3);
  const xs = Array.from({ length: 20 }, (_, i) => i / 2);
  const curved = xs.map((x) => 1 + 0.5 * x + 0.08 * x * x + (r() - 0.5) * 0.05);
  const straight = xs.map((x) => 1 + 0.5 * x + (r() - 0.5) * 0.05);
  assert.ok(curvatureCheck(xs, curved).pValue < 1e-6);
  assert.ok(curvatureCheck(xs, straight).pValue > 0.001);
  assert.equal(curvatureCheck([1, 2, 3], [1, 2, 3]).available, false);
});

test('weighted fit uses the given uncertainties as absolute', () => {
  const xs = [1, 2, 3, 4];
  const ys = [1.1, 1.9, 3.2, 3.9];
  const ws = [1, 1, 1, 1].map((s) => 1 / (0.1 * s) ** 2);
  const f = fitLine(xs, ys, ws);
  close(f.seSlope, Math.sqrt(1 / (100 * 5)), 1e-12, 'absolute SE');
  close(f.redChi2, f.sse / 2, 1e-12, 'reduced chi2');
});

test('relative weights: same line as absolute weights, uncertainty from the scatter', () => {
  const xs = [0.2, 0.4, 0.6, 0.8, 1.0, 1.2];
  const ys = [0.81, 1.6, 2.43, 3.2, 4.05, 4.81];
  const ws = ys.map((y) => 1 / (2 * Math.sqrt(y)) ** 2);
  const abs = fitLine(xs, ys, ws);
  const rel = fitLine(xs, ys, ws, { relative: true });
  close(rel.slope, abs.slope, 1e-14, 'slope');
  close(rel.seSlope, Math.sqrt(rel.sse / (xs.length - 2) / rel.Sxx), 1e-12, 'scaled SE');
  assert.equal(rel.redChi2, null, 'no chi-squared for relative weights');
  assert.equal(rel.relative, true);
  // Scaling every weight by a constant must not change anything for relative weights.
  const rel10 = fitLine(xs, ys, ws.map((w) => w * 10), { relative: true });
  close(rel10.seSlope, rel.seSlope, 1e-12, 'scale invariance');
  const d = diagnose(xs, ys, ws, { relative: true });
  d.points.forEach((p, i) => close(p.slopeWithout, fitWithout(xs, ys, ws, i, { relative: true }).slope, 1e-10, `LOO ${i}`));
});
