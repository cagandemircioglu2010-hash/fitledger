// Turn a parsed table plus the user's column choices into fit-ready points.
// The imported table is never modified: every point keeps a reference to its source line.

import { parseNumber, splitNameAndUnit } from './csv.js';

const wrap = (u) => (/[/\s·*]/.test(u) ? `(${u})` : u);

export const TRANSFORMS = {
  none: {
    label: 'as recorded',
    apply: (v) => v,
    deriv: () => 1,
    valid: () => true,
    unit: (u) => u,
    name: (n) => n,
  },
  square: {
    label: 'squared',
    apply: (v) => v * v,
    deriv: (v) => 2 * v,
    valid: () => true,
    unit: (u) => (u ? `${wrap(u)}²` : ''),
    name: (n) => `${n}²`,
  },
  sqrt: {
    label: 'square root',
    apply: Math.sqrt,
    deriv: (v) => 0.5 / Math.sqrt(v),
    valid: (v) => v >= 0,
    invalid: 'square root of a negative value',
    unit: (u) => (u ? `√${wrap(u)}` : ''),
    name: (n) => `√${n}`,
  },
  ln: {
    label: 'natural log',
    apply: Math.log,
    deriv: (v) => 1 / v,
    valid: (v) => v > 0,
    invalid: 'log of zero or a negative value',
    unit: () => '',
    name: (n) => `ln ${n}`,
  },
  reciprocal: {
    label: 'reciprocal (1/value)',
    apply: (v) => 1 / v,
    deriv: (v) => -1 / (v * v),
    valid: (v) => v !== 0,
    invalid: 'division by zero',
    unit: (u) => (u ? `1/${wrap(u)}` : ''),
    name: (n) => `1/${n}`,
  },
};

/** Unit of slope = (y unit) / (x unit), written simply. */
export function slopeUnit(yUnit, xUnit) {
  if (!yUnit && !xUnit) return '';
  if (!xUnit) return yUnit;
  if (!yUnit) return `1/${wrap(xUnit)}`;
  if (yUnit === xUnit) return '';
  return `${wrap(yUnit)}/${wrap(xUnit)}`;
}

// Slope units that have a simpler named form: [unit, factor to multiply the slope by].
const NAMED_UNITS = {
  'V/A': ['Ω', 1],
  'V/mA': ['Ω', 1000],
  'mV/mA': ['Ω', 1],
  'mV/A': ['Ω', 0.001],
  'V/µA': ['Ω', 1e6],
  'kg/s²': ['N/m', 1],
};

export function simplifyUnit(u) {
  return NAMED_UNITS[u]?.[0] ?? u;
}

export function unitFactor(u) {
  return NAMED_UNITS[u]?.[1] ?? 1;
}

/** Invert a simple unit: "s²/m" → "m/s²", "Hz" → "1/Hz", "1/m" → "m". */
export function invertUnit(u) {
  if (!u) return '';
  const strip = (s) => (s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s);
  const parts = u.split('/');
  if (parts.length === 2) {
    const [num, den] = parts;
    if (num === '1') return strip(den);
    return `${den}/${wrap(strip(num))}`;
  }
  return `1/${wrap(u)}`;
}

/** Optional physical result computed from the slope, with propagated uncertainty.
 *  rawUnit(slopeUnit) gives the unit before simplification (e.g. "V/mA" → shown as Ω × 1000). */
const FOUR_PI_SQ = 4 * Math.PI * Math.PI;
export const PRESETS = {
  none: { label: 'Just the slope', symbol: null },
  pendulumG: {
    label: 'Pendulum: g = 4π² / slope (T² vs L)',
    symbol: 'g',
    compute(slope, se) {
      if (!(slope > 0)) return { error: 'The slope must be positive to compute g = 4π² / slope.' };
      return { value: FOUR_PI_SQ / slope, se: se == null ? null : (FOUR_PI_SQ * se) / (slope * slope) };
    },
    rawUnit: invertUnit,
  },
  springK: {
    label: 'Mass–spring: k = 4π² / slope (T² vs m)',
    symbol: 'k',
    compute(slope, se) {
      if (!(slope > 0)) return { error: 'The slope must be positive to compute k = 4π² / slope.' };
      return { value: FOUR_PI_SQ / slope, se: se == null ? null : (FOUR_PI_SQ * se) / (slope * slope) };
    },
    rawUnit: invertUnit,
  },
  ohmR: {
    label: "Ohm's law: R = slope (V vs I)",
    symbol: 'R',
    compute: (slope, se) => ({ value: slope, se }),
    rawUnit: (u) => u,
  },
  inverse: {
    label: '1 / slope',
    symbol: '1/slope',
    compute(slope, se) {
      if (slope === 0) return { error: 'The slope is zero, so 1/slope is undefined.' };
      return { value: 1 / slope, se: se == null ? null : se / (slope * slope) };
    },
    rawUnit: invertUnit,
  },
};

/** Compute the preset's physical result from a slope (and its standard error, if any). */
export function derive(presetId, slope, se, sUnit) {
  const preset = PRESETS[presetId];
  if (!preset || !preset.compute) return null;
  const raw = preset.rawUnit(sUnit || '');
  const unit = simplifyUnit(raw);
  const out = preset.compute(slope, se);
  if (out.error) return { symbol: preset.symbol, unit, error: out.error };
  const factor = unitFactor(raw);
  return { symbol: preset.symbol, unit, value: out.value * factor, se: out.se == null ? null : out.se * factor };
}

/**
 * Build fit-ready points.
 * mapping: { labelCol, xCol, yCol, sigmaCol, xTransform, yTransform, xUnit, yUnit }
 * Returns { points, skipped, axis: { xName, yName, xUnit, yUnit }, weighted }
 */
export function buildDataset(table, mapping) {
  const xT = TRANSFORMS[mapping.xTransform || 'none'];
  const yT = TRANSFORMS[mapping.yTransform || 'none'];
  const header = (c) => table.headers[c] ?? `Column ${c + 1}`;
  const axisName = (c) => splitNameAndUnit(header(c)).label || header(c);
  const xBase = axisName(mapping.xCol);
  const yBase = axisName(mapping.yCol);
  const hasSigma = mapping.sigmaCol !== null && mapping.sigmaCol !== undefined;
  // 'given': weights 1/sigma^2 from the uncertainty column (absolute).
  // 'transform': equal scatter in the recorded y, carried through the transform (relative).
  // 'none': every point counts equally.
  const weighting = hasSigma ? 'given' : mapping.weighting !== 'equal' && (mapping.yTransform || 'none') !== 'none' ? 'transform' : 'none';
  const points = [];
  const skipped = [];
  table.rows.forEach((r, rowIndex) => {
    const label =
      mapping.labelCol !== null && mapping.labelCol !== undefined && String(r.cells[mapping.labelCol]).trim() !== ''
        ? `${axisName(mapping.labelCol)} ${String(r.cells[mapping.labelCol]).trim()}`
        : `line ${r.line}`;
    const skip = (reason) => skipped.push({ rowIndex, line: r.line, label, reason });
    const xRaw = parseNumber(r.cells[mapping.xCol], table.decimal);
    const yRaw = parseNumber(r.cells[mapping.yCol], table.decimal);
    if (xRaw === null) return skip(`${xBase} is empty`);
    if (Number.isNaN(xRaw)) return skip(`${xBase} is not a number ("${String(r.cells[mapping.xCol]).trim()}")`);
    if (yRaw === null) return skip(`${yBase} is empty`);
    if (Number.isNaN(yRaw)) return skip(`${yBase} is not a number ("${String(r.cells[mapping.yCol]).trim()}")`);
    if (!xT.valid(xRaw)) return skip(`${xBase}: ${xT.invalid}`);
    if (!yT.valid(yRaw)) return skip(`${yBase}: ${yT.invalid}`);
    let sigmaRaw = null;
    let sigma = null;
    let weight = 1;
    if (weighting === 'transform') {
      const d = Math.abs(yT.deriv(yRaw));
      if (!(d > 0) || !Number.isFinite(d)) return skip(`${yBase} is zero, so its weight after the transform is undefined`);
      weight = 1 / (d * d);
    }
    if (hasSigma) {
      sigmaRaw = parseNumber(r.cells[mapping.sigmaCol], table.decimal);
      if (sigmaRaw === null) return skip('uncertainty is empty');
      if (Number.isNaN(sigmaRaw)) return skip(`uncertainty is not a number ("${String(r.cells[mapping.sigmaCol]).trim()}")`);
      if (!(sigmaRaw > 0)) return skip('uncertainty must be greater than zero');
      sigma = Math.abs(yT.deriv(yRaw)) * sigmaRaw;
      if (!(sigma > 0) || !Number.isFinite(sigma)) return skip('uncertainty becomes zero or undefined after the transform');
      weight = 1 / (sigma * sigma);
    }
    const x = xT.apply(xRaw);
    const y = yT.apply(yRaw);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return skip('value is too large after the transform');
    points.push({ rowIndex, line: r.line, label, xRaw, yRaw, sigmaRaw, x, y, sigma, weight });
  });
  return {
    points,
    skipped,
    weighted: weighting !== 'none',
    weighting,
    transformLabel: yT.label,
    yBase,
    axis: {
      xName: xT.name(xBase),
      yName: yT.name(yBase),
      xUnit: xT.unit(mapping.xUnit || ''),
      yUnit: yT.unit(mapping.yUnit || ''),
    },
  };
}
