// Ties the pure math together into what the screen, the chart and the record show.
// No DOM here, so the same results can be tested in Node.

import { diagnose, fitLine, fitWithout, curvatureCheck, isFlagged, isHighLeverage, rankByInfluence } from './fit.js';
import { derive, slopeUnit } from './dataset.js';
import { fmtUnc, fmtSig, oneIn, withUnit } from './format.js';

export function analyze(dataset, presetId) {
  const xs = dataset.points.map((p) => p.x);
  const ys = dataset.points.map((p) => p.y);
  const ws = dataset.weighted ? dataset.points.map((p) => p.weight) : null;
  const fitOpts = { relative: dataset.weighting === 'transform' };
  const diag = diagnose(xs, ys, ws, fitOpts);
  const sUnit = slopeUnit(dataset.axis.yUnit, dataset.axis.xUnit);
  const derivedAll = diag.fit.ok ? derive(presetId, diag.fit.slope, diag.fit.seSlope, sUnit) : null;
  const curvature = curvatureCheck(xs, ys, ws);
  let influenceOrder = diag.fit.ok ? rankByInfluence(diag.points) : [];
  const resultChanges = diag.points.map((pt) => {
    if (pt.slopeWithout === null) return null;
    if (derivedAll && !derivedAll.error) {
      const w = derive(presetId, pt.slopeWithout, null, sUnit);
      return w && !w.error ? w.value - derivedAll.value : null;
    }
    return -pt.dSlope;
  });
  if (derivedAll && !derivedAll.error) {
    const key = (i) => (diag.points[i].soleSupport ? Infinity : resultChanges[i] === null ? -1 : Math.abs(resultChanges[i]));
    influenceOrder = [...influenceOrder].sort((a, b) => key(b) - key(a) || a - b);
  }
  const flagged = diag.points.filter(isFlagged).map((p) => p.index);
  return { xs, ys, ws, fitOpts, weighting: dataset.weighting, diag, sUnit, derivedAll, curvature, influenceOrder, resultChanges, flagged, presetId };
}

/** Full comparison of the all-points fit with the fit that leaves out point `index`. */
export function compare(analysis, dataset, index) {
  const { xs, ys, ws, diag, sUnit, presetId, fitOpts } = analysis;
  const without = fitWithout(xs, ys, ws, index, fitOpts);
  const derivedWithout = without.ok ? derive(presetId, without.slope, without.seSlope, sUnit) : null;
  return { index, point: dataset.points[index], diag: diag.points[index], all: diag.fit, without, derivedAll: analysis.derivedAll, derivedWithout };
}

/** Fit using only the points the student has not excluded. */
export function finalFit(analysis, excludedIndices) {
  const keep = (_, i) => !excludedIndices.has(i);
  const fit = fitLine(analysis.xs.filter(keep), analysis.ys.filter(keep), analysis.ws ? analysis.ws.filter(keep) : null, analysis.fitOpts);
  const derived = fit.ok ? derive(analysis.presetId, fit.slope, fit.seSlope, analysis.sUnit) : null;
  return { fit, derived };
}

/** Keep the selected quantity even if the fit cannot yield a value for it. */
export function headline(fit, derived, sUnit) {
  if (derived) return derived;
  return { symbol: 'slope', value: fit.slope, se: fit.seSlope, unit: sUnit };
}

/** Plain-language reasons a point stands out. Each reason names the number behind it. */
export function reasonsFor(analysis, dataset, index) {
  const pt = analysis.diag.points[index];
  const n = analysis.diag.fit.n;
  const out = [];
  if (isFlagged(pt)) {
    const t = pt.externallyStudentized;
    const dir = t > 0 ? 'above' : 'below';
    const size = Number.isFinite(t) ? `${Math.abs(t).toFixed(1)} standard errors` : 'far';
    out.push({
      kind: 'outlier',
      text: `Sits ${size} ${dir} the line fitted to the other points. Under the straight-line model and its error assumptions, the Bonferroni-adjusted probability bound for a gap at least this large among ${n} points is ${oneIn(pt.pBonferroni)}.`,
    });
  }
  if (isHighLeverage(pt.leverage, n)) {
    out.push({
      kind: 'leverage',
      text: `Its x value is near the edge of the data, so it pulls the line harder than most points (leverage ${pt.leverage.toFixed(2)}; the average is ${(2 / n).toFixed(2)}).`,
    });
  }
  if (pt.soleSupport) {
    out.push({ kind: 'sole', text: 'Every other point has the same x value, so without this point the slope cannot be computed at all.' });
  } else if (pt.dSlope !== null && analysis.diag.fit.seSlope) {
    const shift = Math.abs(pt.slopeShiftInSE);
    if (analysis.influenceOrder[0] === index) {
      out.push({ kind: 'influence', text: `Removing it changes the result more than removing any other point would (the slope moves by ${shift.toFixed(2)} standard errors).` });
    }
  }
  return out;
}

/** One sentence describing the fitted line in the student's units. */
export function describeFit(fit, axis, sUnit) {
  if (!fit.ok) return fit.message;
  const amount = fmtSig(Math.abs(fit.slope), 3);
  const yu = axis.yUnit ? ` ${axis.yUnit}` : '';
  const verb = fit.slope >= 0 ? 'adds' : 'takes away';
  const step = axis.xUnit ? `Each extra 1 ${axis.xUnit} of ${axis.xName}` : `Each increase of 1 in ${axis.xName}`;
  return `${step} ${verb} about ${amount}${yu} ${fit.slope >= 0 ? 'to' : 'from'} ${axis.yName}.`;
}

/** One sentence on how points are weighted and where ± comes from. */
export function describeWeighting(fit, dataset) {
  if (dataset.weighting === 'given') {
    return 'Weighted by your uncertainty column (1/σ²); ± comes from those uncertainties. Reduced χ² near 1 means they match the scatter; much larger means they are too small or the model is wrong.';
  }
  if (dataset.weighting === 'transform') {
    return `Because ${dataset.yBase} is ${dataset.transformLabel} before fitting, equal scatter in the recorded values becomes unequal scatter on the plot. Each point is weighted to undo that, and ± is one standard error estimated from the scatter around the line.`;
  }
  return '± is one standard error, estimated from how far the points scatter around the line.';
}

export function fmtQuantity(q, includeUnit = true) {
  if (!q) return '—';
  if (q.error) return `Unavailable: ${q.error}`;
  const formatted = fmtUnc(q.value, q.se);
  return includeUnit ? withUnit(formatted, q.unit) : formatted;
}
