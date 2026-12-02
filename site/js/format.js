// Number formatting for results: value ± uncertainty rounded consistently
// (uncertainty to 2 significant figures, value to the same decimal place).

const SUPERSCRIPT = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const sup = (n) => String(n).split('').map((c) => SUPERSCRIPT[c] ?? c).join('');

/** Format with n significant figures without switching to exponent notation for everyday sizes. */
export function fmtSig(v, n = 4) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '−∞';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-4) {
    const e = Math.floor(Math.log10(a));
    const m = v / 10 ** e;
    return `${Number(m.toPrecision(n))} × 10${sup(e)}`;
  }
  const decimals = Math.max(0, n - 1 - Math.floor(Math.log10(a)));
  return v.toFixed(Math.min(decimals, 12));
}

function fixedPair(value, se, sig) {
  const e = Math.floor(Math.log10(Math.abs(se)));
  let decimals = sig - 1 - e;
  // Rounding can carry into a new digit (0.0996 → 0.10); recompute once.
  const rounded = Number(se.toFixed(Math.max(0, Math.min(decimals, 15))));
  if (rounded > 0 && Math.floor(Math.log10(rounded)) !== e) decimals -= 1;
  if (decimals >= 0) {
    const d = Math.min(decimals, 15);
    return [value.toFixed(d), se.toFixed(d)];
  }
  const step = 10 ** -decimals;
  return [String(Math.round(value / step) * step), String(Math.round(se / step) * step)];
}

/** "9.81 ± 0.07"; falls back to 4 significant figures when there is no uncertainty. */
export function fmtUnc(value, se, sig = 2) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  if (se === null || se === undefined || !Number.isFinite(se) || se <= 0) return fmtSig(value, 4);
  const a = Math.abs(value);
  if (a >= 1e6 || (a < 1e-3 && a !== 0) || se >= 1e6 || se < 1e-6) {
    const ref = a !== 0 ? a : se;
    const ex = Math.floor(Math.log10(ref));
    const [v, s] = fixedPair(value / 10 ** ex, se / 10 ** ex, sig);
    return `(${v} ± ${s}) × 10${sup(ex)}`;
  }
  const [v, s] = fixedPair(value, se, sig);
  return `${v} ± ${s}`;
}

/** Format a p-value-style probability as "1 in N" for plain-language reasons. */
export function oneIn(p) {
  if (!(p > 0)) return 'less than 1 in a billion';
  const n = 1 / p;
  if (n >= 1e9) return 'less than 1 in a billion';
  if (n >= 1e6) return `about 1 in ${Math.round(n / 1e6)} million`;
  if (n >= 1000) return `about 1 in ${Math.round(n / 1000).toLocaleString('en-US')},000`;
  if (n >= 20) return `about 1 in ${Math.round(n)}`;
  return `about ${Math.round(p * 100)}%`;
}

export function withUnit(text, unit) {
  return unit ? `${text}\u00a0${unit}` : text;
}
