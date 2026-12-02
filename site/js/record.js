// The exported record: a plain Markdown file a student can attach to a lab report.
// It states what was imported (with a fingerprint of the exact bytes), what was
// compared, what the student decided and why, and what the app does not claim.

import { headline, fmtQuantity, reasonsFor } from './analysis.js';
import { fmtUnc, fmtSig, withUnit } from './format.js';

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const iso = (d) => (d instanceof Date ? d : new Date(d)).toISOString().replace('.000Z', 'Z');

function localTime(d) {
  const dt = d instanceof Date ? d : new Date(d);
  return dt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * @param {object} ctx
 *  source { name, kind, size, sha256, encodingNote, delimiterName, decimal, synthetic }
 *  mapping description strings, dataset, analysis, comparison (or null), decisions [{index,label,status,reason,at}],
 *  final { fit, derived, excludedLabels }, reference { value, unit, revealedAt } | null, version, now
 */
export function buildRecord(ctx) {
  const { source, dataset, analysis, comparison, decisions, final, reference, version, now } = ctx;
  const fit = analysis.diag.fit;
  const L = [];
  L.push('# FitLedger comparison record');
  L.push('');
  L.push(`Generated ${localTime(now)} (${iso(now)}) by FitLedger ${version.commit ? `commit ${version.commit.slice(0, 7)}` : version.label}.`);
  L.push(`${version.url}`);
  L.push('');
  L.push('## Imported data');
  L.push('');
  L.push(`- File: \`${source.name}\` (${source.kind === 'example' ? 'bundled example' : source.kind === 'paste' ? 'pasted text' : 'uploaded file'}), ${source.size.toLocaleString('en-US')} bytes`);
  L.push(`- SHA-256 of the exact bytes: \`${source.sha256}\``);
  if (source.synthetic) L.push(`- **Synthetic data.** ${source.synthetic}`);
  L.push(`- Read as ${source.delimiterName}-separated values with a decimal ${source.decimal === ',' ? 'comma' : 'point'}${source.encodingNote ? `; ${source.encodingNote}` : ''}.`);
  L.push(`- Columns: x = ${dataset.axis.xName}${dataset.axis.xUnit ? ` [${dataset.axis.xUnit}]` : ''}, y = ${dataset.axis.yName}${dataset.axis.yUnit ? ` [${dataset.axis.yUnit}]` : ''}${dataset.weighted ? ', weighted by the uncertainty column' : ''}.`);
  L.push(`- Rows used: ${dataset.points.length} of ${dataset.points.length + dataset.skipped.length}.`);
  for (const s of dataset.skipped) L.push(`  - Not used: ${s.label} (line ${s.line}): ${s.reason}.`);
  L.push('- FitLedger never changes the imported data. Every comparison below is computed on a copy.');
  L.push('');

  L.push('## Fit with all points');
  L.push('');
  if (!fit.ok) {
    L.push(fit.message);
  } else {
    L.push(`- Slope: ${withUnit(fmtUnc(fit.slope, fit.seSlope), analysis.sUnit)}`);
    L.push(`- Intercept: ${withUnit(fmtUnc(fit.intercept, fit.seIntercept), dataset.axis.yUnit)}`);
    if (analysis.derivedAll && !analysis.derivedAll.error) L.push(`- ${analysis.derivedAll.symbol}: ${fmtQuantity(analysis.derivedAll)}`);
    L.push(`- Points: ${fit.n}; R² = ${Number.isFinite(fit.r2) ? fit.r2.toFixed(4) : '—'}`);
    if (fit.weighted) L.push(`- Weighted least squares; reduced χ² = ${fit.redChi2 === null ? '—' : fmtSig(fit.redChi2, 3)} (about 1 means the stated uncertainties match the scatter).`);
    else L.push('- Unweighted least squares; uncertainties (±) are one standard error, estimated from the scatter about the line.');
    if (analysis.curvature.available) {
      L.push(
        analysis.curvature.pValue < 0.01
          ? `- Model check: a curved fit is noticeably better (p = ${fmtSig(analysis.curvature.pValue, 2)}). The straight-line model may not hold over the whole range.`
          : `- Model check: no clear sign of curvature (p = ${fmtSig(analysis.curvature.pValue, 2)}).`
      );
    }
  }
  L.push('');

  L.push('## Points flagged to inspect');
  L.push('');
  if (!analysis.diag.outlierTestAvailable) L.push('The outlier test needs at least 4 points with scatter.');
  else if (!analysis.flagged.length) L.push('None. No point passed the Bonferroni-corrected outlier test at the 5% level.');
  for (const i of analysis.flagged) {
    L.push(`- ${dataset.points[i].label} (line ${dataset.points[i].line})`);
    for (const r of reasonsFor(analysis, dataset, i)) L.push(`  - ${r.text}`);
  }
  L.push('');
  L.push('A flag is a reason to look at a measurement again, not a reason to delete it.');
  L.push('');

  if (comparison) {
    const c = comparison;
    const hAll = headline(c.all, c.derivedAll, analysis.sUnit);
    L.push(`## Comparison: with and without ${c.point.label}`);
    L.push('');
    L.push(`| | With ${c.point.label} (${c.all.n} points) | Without ${c.point.label} (${c.all.n - 1} points) |`);
    L.push('|---|---|---|');
    if (c.without.ok) {
      const hWo = headline(c.without, c.derivedWithout, analysis.sUnit);
      L.push(`| ${hAll.symbol} | ${fmtQuantity(hAll)} | ${fmtQuantity(hWo)} |`);
      if (hAll.symbol !== 'slope') L.push(`| slope | ${withUnit(fmtUnc(c.all.slope, c.all.seSlope), analysis.sUnit)} | ${withUnit(fmtUnc(c.without.slope, c.without.seSlope), analysis.sUnit)} |`);
      L.push(`| intercept | ${withUnit(fmtUnc(c.all.intercept, c.all.seIntercept), dataset.axis.yUnit)} | ${withUnit(fmtUnc(c.without.intercept, c.without.seIntercept), dataset.axis.yUnit)} |`);
    } else {
      L.push(`| result | ${fmtQuantity(hAll)} | not computable: ${c.without.message} |`);
    }
    L.push('');
    L.push(`Point ${c.point.label} as recorded (line ${c.point.line}): x = ${String(c.point.xRaw)}, y = ${String(c.point.yRaw)}.`);
    L.push('');
  }

  L.push("## Student's decisions");
  L.push('');
  if (!decisions.length) {
    L.push('No decision recorded. All points are kept.');
  } else {
    for (const d of decisions) {
      L.push(`- ${d.label}: **${d.status === 'exclude' ? 'excluded from the final result' : 'kept in the final result'}** (recorded ${localTime(d.at)})`);
      L.push(`  - Reason, in the student's words: ${d.reason ? `"${d.reason.replace(/\s+/g, ' ').trim()}"` : '(none given)'}`);
    }
  }
  L.push('');
  if (final && final.fit.ok) {
    const h = headline(final.fit, final.derived, analysis.sUnit);
    L.push(`**Final result:** ${h.symbol} = ${fmtQuantity(h)} from ${final.fit.n} points${final.excludedLabels.length ? ` (excluded: ${final.excludedLabels.join(', ')})` : ' (all points kept)'}.`);
  } else if (final) {
    L.push(`**Final result:** not computable: ${final.fit.message}`);
  }
  L.push('');

  if (reference && reference.value !== null) {
    L.push('## Reference value');
    L.push('');
    if (reference.revealedAt) {
      L.push(`Reference ${reference.symbol || 'value'} = ${withUnit(String(reference.value), reference.unit)}; shown to the student only after their first decision (${localTime(reference.revealedAt)}).`);
    } else {
      L.push('A reference value was entered but has not been revealed, because no decision has been recorded yet.');
    }
    L.push('');
  }

  L.push('## What this record does not show');
  L.push('');
  L.push('- Statistics can show that a point is unusual. They cannot show that it is wrong. Only evidence from the experiment can justify excluding a measurement.');
  L.push('- The fit assumes a straight line, x values without significant error, and independent y errors.');
  L.push('');
  return L.join('\n');
}
