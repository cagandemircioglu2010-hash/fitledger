// Straight-line least squares with per-point influence diagnostics.
// Pure functions, no DOM. Every formula here is checked against exact rational
// arithmetic (verify/exact_check.py) and statsmodels (verify/statsmodels_check.py).
//
// Model: y = intercept + slope * x, optionally weighted.
// - Unweighted fits take their uncertainty from the scatter of the data.
// - Weights from a sigma column (w = 1/sigma^2) are treated as absolute (the usual
//   physics-lab convention); reduced chi-squared shows whether the sigmas are realistic.
// - Relative weights ({ relative: true }) only set how much each point counts, e.g. after
//   squaring a period the scatter grows with the period; uncertainty then comes from the
//   scatter, as in an unweighted fit.

import { tTwoSided } from './stats.js';

/** Neumaier (improved Kahan) summation: keeps long sums accurate. */
export function accurateSum(values) {
  let s = 0;
  let c = 0;
  for (const v of values) {
    const t = s + v;
    c += Math.abs(s) >= Math.abs(v) ? s - t + v : v - t + s;
    s = t;
  }
  return s + c;
}

function failure(code, message) {
  return { ok: false, code, message };
}

/**
 * Fit a straight line.
 * @param {number[]} xs
 * @param {number[]} ys
 * @param {number[]|null} ws optional weights (1/sigma^2); null for an unweighted fit
 */
export function fitLine(xs, ys, ws = null, { relative = false } = {}) {
  const n = xs.length;
  if (ys.length !== n || (ws && ws.length !== n)) throw new Error('fitLine: arrays differ in length');
  if (n === 0) return failure('no-points', 'There are no usable points to fit.');
  if (n === 1) return failure('one-point', 'Only one usable point. A line needs at least two.');
  const weighted = Array.isArray(ws);
  const w = weighted ? ws : new Array(n).fill(1);
  const absolute = weighted && !relative;

  const S = accurateSum(w);
  // Corrected two-pass means: the second pass removes the rounding error of the first,
  // which matters when values sit on a large offset (e.g. x ≈ 10^6 with spread ≈ 10).
  const mean = (vs) => {
    const m0 = accurateSum(vs.map((v, i) => w[i] * v)) / S;
    return m0 + accurateSum(vs.map((v, i) => w[i] * (v - m0))) / S;
  };
  const xbar = mean(xs);
  const ybar = mean(ys);
  const dx = xs.map((x) => x - xbar);
  const Sxx = accurateSum(dx.map((d, i) => w[i] * d * d));
  const Sxy = accurateSum(dx.map((d, i) => w[i] * d * (ys[i] - ybar)));
  const Syy = accurateSum(ys.map((y, i) => w[i] * (y - ybar) ** 2));

  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  if (xMin === xMax || !(Sxx > 0)) {
    return failure(
      'x-constant',
      `Every usable point has the same x value (${xMin}), so a slope cannot be computed.`
    );
  }

  const slope = Sxy / Sxx;
  const intercept = ybar - slope * xbar;
  // Centered form avoids cancellation when x has a large offset (e.g. timestamps).
  const residuals = ys.map((y, i) => y - ybar - slope * dx[i]);
  const sse = accurateSum(residuals.map((e, i) => w[i] * e * e));
  const dof = n - 2;
  const r2 = Syy > 0 ? 1 - sse / Syy : NaN;

  const base = { ok: true, n, weighted, relative: weighted && relative, slope, intercept, xbar, ybar, S, Sxx, Syy, residuals, sse, dof, r2 };
  if (dof < 1) {
    return {
      ...base,
      s2: null,
      seSlope: null,
      seIntercept: null,
      covSlopeIntercept: null,
      chi2: null,
      redChi2: null,
      note: 'With exactly two points the line passes through both, so there is no scatter to estimate uncertainty from. Add at least one more point.',
    };
  }
  // Treat round-off-sized scatter as an exact fit.
  const exact = sse <= 1e-26 * Math.max(Syy, Number.MIN_VALUE) || sse === 0;
  const s2 = exact ? 0 : sse / dof;
  let varSlope;
  let varIntercept;
  let cov;
  if (absolute) {
    varSlope = 1 / Sxx;
    varIntercept = 1 / S + (xbar * xbar) / Sxx;
    cov = -xbar / Sxx;
  } else {
    varSlope = s2 / Sxx;
    varIntercept = s2 * (1 / S + (xbar * xbar) / Sxx);
    cov = (-s2 * xbar) / Sxx;
  }
  return {
    ...base,
    exact,
    s2,
    seSlope: Math.sqrt(varSlope),
    seIntercept: Math.sqrt(varIntercept),
    covSlopeIntercept: cov,
    chi2: absolute ? sse : null,
    redChi2: absolute ? sse / dof : null,
    note: null,
  };
}

/**
 * Influence diagnostics for every point, using closed-form leave-one-out formulas.
 * Returned per point (index i):
 *   leverage h_i, residual e_i, internally studentized r_i, externally studentized t_i,
 *   two-sided p-value of t_i, Bonferroni-adjusted p (n * p), Cook's distance,
 *   dSlope = slope - slope_without_i, dIntercept likewise, slopeWithout, interceptWithout,
 *   dfbetasSlope (scaled by the deleted-residual standard error).
 */
export function diagnose(xs, ys, ws = null, opts = {}) {
  const fit = fitLine(xs, ys, ws, opts);
  if (!fit.ok) return { fit, points: [], outlierTestAvailable: false };
  const n = fit.n;
  const p = 2;
  const w = ws ?? new Array(n).fill(1);
  const outlierTestAvailable = n - p - 1 >= 1 && fit.s2 !== null;
  const points = [];
  for (let i = 0; i < n; i++) {
    const h = w[i] * (1 / fit.S + (xs[i] - fit.xbar) ** 2 / fit.Sxx);
    const e = fit.residuals[i];
    const oneMinusH = 1 - h;
    const pt = {
      index: i,
      leverage: h,
      residual: e,
      weightedResidual: Math.sqrt(w[i]) * e,
      studentized: null,
      externallyStudentized: null,
      pValue: null,
      pBonferroni: null,
      cooksD: null,
      dSlope: null,
      dIntercept: null,
      slopeWithout: null,
      interceptWithout: null,
      dfbetasSlope: null,
      slopeShiftInSE: null,
      soleSupport: false,
    };
    if (oneMinusH <= 1e-10) {
      // Removing this point leaves every remaining x equal: the slope would be undefined.
      pt.soleSupport = true;
      points.push(pt);
      continue;
    }
    pt.dSlope = ((xs[i] - fit.xbar) * w[i] * e) / (fit.Sxx * oneMinusH);
    pt.dIntercept = ((1 / fit.S + (fit.xbar * (fit.xbar - xs[i])) / fit.Sxx) * w[i] * e) / oneMinusH;
    pt.slopeWithout = fit.slope - pt.dSlope;
    pt.interceptWithout = fit.intercept - pt.dIntercept;
    if (fit.seSlope) pt.slopeShiftInSE = pt.dSlope / fit.seSlope;

    if (fit.s2 !== null && fit.s2 > 0) {
      pt.studentized = (Math.sqrt(w[i]) * e) / Math.sqrt(fit.s2 * oneMinusH);
      pt.cooksD = (pt.studentized ** 2 * h) / (p * oneMinusH);
    } else if (fit.s2 === 0) {
      pt.studentized = 0;
      pt.cooksD = 0;
    }
    if (outlierTestAvailable) {
      const dfDel = n - p - 1;
      const s2Del = ((n - p) * fit.s2 - (w[i] * e * e) / oneMinusH) / dfDel;
      if (fit.s2 === 0) {
        pt.externallyStudentized = 0;
      } else if (s2Del <= 1e-12 * fit.s2) {
        // Every other point lies exactly on a line; this one does not.
        pt.externallyStudentized = e === 0 ? 0 : Math.sign(e) * Infinity;
      } else {
        pt.externallyStudentized = (Math.sqrt(w[i]) * e) / Math.sqrt(s2Del * oneMinusH);
        pt.dfbetasSlope = pt.dSlope / Math.sqrt(s2Del / fit.Sxx);
      }
      pt.pValue = tTwoSided(pt.externallyStudentized, dfDel);
      pt.pBonferroni = Math.min(1, n * pt.pValue);
    }
    points.push(pt);
  }
  return { fit, points, outlierTestAvailable };
}

/** Significance level for the Bonferroni-corrected outlier test used for flags. */
export const FLAG_ALPHA = 0.05;

/** Leverage above 2p/n = 4/n is the usual "high leverage" rule of thumb. */
export function isHighLeverage(h, n) {
  return n >= 4 && h > 4 / n;
}

export function isFlagged(pt) {
  return pt.pBonferroni !== null && pt.pBonferroni < FLAG_ALPHA;
}

/** Indices ordered by |change in slope if removed|, largest first. */
export function rankByInfluence(points) {
  return points
    .map((p, i) => ({ i, v: p.dSlope === null ? (p.soleSupport ? Infinity : -1) : Math.abs(p.dSlope) }))
    .sort((a, b) => b.v - a.v || a.i - b.i)
    .map((o) => o.i);
}

/** Indices ordered by |externally studentized residual|, largest first. */
export function rankByOutlierness(points) {
  return points
    .map((p, i) => ({ i, v: p.externallyStudentized === null ? -1 : Math.abs(p.externallyStudentized) }))
    .sort((a, b) => b.v - a.v || a.i - b.i)
    .map((o) => o.i);
}

/** Refit without one point (brute force). Used for the comparison view. */
export function fitWithout(xs, ys, ws, index, opts = {}) {
  const keep = (_, i) => i !== index;
  return fitLine(xs.filter(keep), ys.filter(keep), ws ? ws.filter(keep) : null, opts);
}

// Solve a small dense linear system with partial pivoting. Returns null if singular.
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    if (Math.abs(M[piv][col]) < 1e-300) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let r = col + 1; r < n; r++) {
      const f = M[r][col] / M[col][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let c = r + 1; c < n; c++) s -= M[r][c] * x[c];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * Does a quadratic fit the data significantly better than a straight line?
 * F-test with 1 and n-3 degrees of freedom (equivalently a t-test on the x^2 term).
 */
export function curvatureCheck(xs, ys, ws = null) {
  const n = xs.length;
  const distinct = new Set(xs).size;
  if (n < 4 || distinct < 3) return { available: false };
  const line = fitLine(xs, ys, ws);
  if (!line.ok) return { available: false };
  const w = ws ?? new Array(n).fill(1);
  const spread = Math.sqrt(line.Sxx / line.S) || 1;
  const u = xs.map((x) => (x - line.xbar) / spread);
  const cols = [u.map(() => 1), u, u.map((v) => v * v)];
  const A = [0, 1, 2].map((r) => [0, 1, 2].map((c) => accurateSum(u.map((_, i) => w[i] * cols[r][i] * cols[c][i]))));
  const b = [0, 1, 2].map((r) => accurateSum(u.map((_, i) => w[i] * cols[r][i] * ys[i])));
  const coef = solveLinear(A, b);
  if (!coef) return { available: false };
  const sseQuad = accurateSum(u.map((v, i) => w[i] * (ys[i] - coef[0] - coef[1] * v - coef[2] * v * v) ** 2));
  const dfQuad = n - 3;
  if (sseQuad <= 0) return { available: true, F: Infinity, pValue: line.sse > 0 ? 0 : 1, curvesUp: coef[2] > 0 };
  const F = Math.max(0, (line.sse - sseQuad) / (sseQuad / dfQuad));
  return { available: true, F, pValue: tTwoSided(Math.sqrt(F), dfQuad), curvesUp: coef[2] > 0 };
}
