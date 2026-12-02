// SVG scatter plot with fitted lines and a residual panel underneath.
// Colors are written as attributes (not CSS variables) so the same function can
// produce an exportable, self-contained SVG for the PNG download.

const NS = 'http://www.w3.org/2000/svg';

// Series slots 1 and 2 of the validated reference palette (blue, orange) for the two
// fits; points stay neutral ink; flagged points use a distinct shape plus a label.
export const PALETTES = {
  light: {
    surface: '#fcfcfb', ink: '#0b0b0b', ink2: '#52514e', grid: '#e9e8e4', axis: '#bdbcb5',
    fitAll: '#2a78d6', fitWithout: '#eb6834', point: '#3d3c39', flag: '#d03b3b', errbar: '#9b9a94',
  },
  dark: {
    surface: '#1a1a19', ink: '#f0efec', ink2: '#c3c2b7', grid: '#2e2e2c', axis: '#55554f',
    fitAll: '#3987e5', fitWithout: '#d95926', point: '#d6d5cf', flag: '#e66767', errbar: '#77766f',
  },
};

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

function el(tag, attrs = {}, parent = null, text = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  if (text !== null) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}

function niceNumber(range, round) {
  const exp = Math.floor(Math.log10(range));
  const f = range / 10 ** exp;
  let nf;
  if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

/** Nice axis ticks covering [lo, hi]. */
export function niceTicks(lo, hi, maxTicks = 6) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: 0, hi: 1, step: 0.2, ticks: [0, 0.2, 0.4, 0.6, 0.8, 1] };
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const step = niceNumber((hi - lo) / (maxTicks - 1), true);
  const nlo = Math.floor(lo / step) * step;
  const nhi = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = nlo; v <= nhi + step * 0.5; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { lo: nlo, hi: nhi, step, ticks };
}

function tickLabel(v, step) {
  const a = Math.abs(step);
  if (a >= 1e5 || (a < 1e-3 && v !== 0)) return v.toExponential(1).replace('e', '×10^');
  const decimals = Math.max(0, -Math.floor(Math.log10(a) + 1e-9));
  return v.toFixed(Math.min(decimals, 8));
}

const axisTitle = (name, unit) => (unit ? `${name} (${unit})` : name);

/**
 * @param {object} model
 *   points: [{ x, y, sigma, label, flagged, selected }]
 *   fitAll: { slope, intercept } | null
 *   fitWithout: { slope, intercept } | null  (fit without the selected point)
 *   selectedLabel: string | null
 *   axis: { xName, yName, xUnit, yUnit }
 * @param {object} opts { width, palette, interactive, header: [{text,size,weight,color}], footer: [string] }
 */
export function renderChart(model, opts = {}) {
  const P = opts.palette || PALETTES.light;
  const width = Math.max(300, Math.round(opts.width || 760));
  const compact = width < 520;
  const fs = compact ? 11 : 12;
  const headerLines = opts.header || [];
  const footerLines = opts.footer || [];
  const headerH = headerLines.reduce((h, l) => h + (l.size || 14) * 1.45, 0) + (headerLines.length ? 14 : 0);
  const legendH = 26;
  const mainH = Math.round(Math.min(420, Math.max(220, width * (compact ? 0.62 : 0.5))));
  const gap = 14;
  const resH = compact ? 92 : 110;
  const bottomAxis = 46;
  const footerH = footerLines.length ? footerLines.length * 16 + 12 : 0;
  const height = headerH + legendH + mainH + gap + resH + bottomAxis + footerH + 8;
  const margin = { left: compact ? 52 : 66, right: compact ? 12 : 22 };
  const plotW = width - margin.left - margin.right;
  const top = headerH + legendH;

  const svg = el('svg', {
    xmlns: NS,
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: 'img',
    'font-family': FONT,
    'aria-labelledby': 'chart-title chart-desc',
  });
  el('rect', { x: 0, y: 0, width, height, fill: P.surface }, svg);
  const pts = model.points || [];
  el('title', { id: 'chart-title' }, svg, `Scatter plot of ${axisTitle(model.axis.yName, model.axis.yUnit)} against ${axisTitle(model.axis.xName, model.axis.xUnit)}`);
  el(
    'desc',
    { id: 'chart-desc' },
    svg,
    `${pts.length} points with a straight-line fit${model.fitWithout ? ` and a second fit without ${model.selectedLabel}` : ''}. Residuals are shown in a lower panel. The table below the chart lists every point.`
  );

  // Header (export only)
  let hy = 10;
  for (const line of headerLines) {
    const size = line.size || 14;
    hy += size * 1.3;
    el('text', { x: margin.left, y: hy, 'font-size': size, 'font-weight': line.weight || 400, fill: line.color || P.ink }, svg, line.text);
    hy += size * 0.15;
  }

  if (!pts.length) {
    el('text', { x: width / 2, y: top + mainH / 2, 'text-anchor': 'middle', 'font-size': 14, fill: P.ink2 }, svg, 'No points to plot yet.');
    return svg;
  }

  // Scales
  const xs = pts.map((p) => p.x);
  const ysLo = pts.map((p) => p.y - (p.sigma || 0));
  const ysHi = pts.map((p) => p.y + (p.sigma || 0));
  const xT = niceTicks(Math.min(...xs), Math.max(...xs), compact ? 5 : 7);
  const yT = niceTicks(Math.min(...ysLo), Math.max(...ysHi), 6);
  const sx = (v) => margin.left + ((v - xT.lo) / (xT.hi - xT.lo)) * plotW;
  const sy = (v) => top + mainH - ((v - yT.lo) / (yT.hi - yT.lo)) * mainH;

  const residuals = pts.map((p) => (model.fitAll ? p.y - (model.fitAll.intercept + model.fitAll.slope * p.x) : 0));
  const resErr = pts.map((p) => p.sigma || 0);
  const rMax = Math.max(...residuals.map((r, i) => Math.abs(r) + resErr[i]), 1e-300);
  const rT = niceTicks(-rMax, rMax, 5);
  const rTop = top + mainH + gap;
  const sr = (v) => rTop + resH - ((v - rT.lo) / (rT.hi - rT.lo)) * resH;

  const clipId = `clip-${Math.random().toString(36).slice(2, 8)}`;
  const defs = el('defs', {}, svg);
  const cp = el('clipPath', { id: clipId }, defs);
  el('rect', { x: margin.left, y: top, width: plotW, height: mainH }, cp);

  // Grid + axes (hairline, solid, recessive)
  const grid = el('g', { stroke: P.grid, 'stroke-width': 1 }, svg);
  for (const t of yT.ticks) el('line', { x1: margin.left, x2: margin.left + plotW, y1: sy(t), y2: sy(t) }, grid);
  for (const t of xT.ticks) {
    el('line', { x1: sx(t), x2: sx(t), y1: top, y2: top + mainH }, grid);
    el('line', { x1: sx(t), x2: sx(t), y1: rTop, y2: rTop + resH }, grid);
  }
  for (const t of rT.ticks) el('line', { x1: margin.left, x2: margin.left + plotW, y1: sr(t), y2: sr(t) }, grid);
  el('rect', { x: margin.left, y: top, width: plotW, height: mainH, fill: 'none', stroke: P.axis, 'stroke-width': 1 }, svg);
  el('rect', { x: margin.left, y: rTop, width: plotW, height: resH, fill: 'none', stroke: P.axis, 'stroke-width': 1 }, svg);
  el('line', { x1: margin.left, x2: margin.left + plotW, y1: sr(0), y2: sr(0), stroke: P.ink2, 'stroke-width': 1 }, svg);

  const labels = el('g', { 'font-size': fs, fill: P.ink2 }, svg);
  for (const t of yT.ticks) el('text', { x: margin.left - 6, y: sy(t) + 4, 'text-anchor': 'end' }, labels, tickLabel(t, yT.step));
  for (const t of [rT.ticks[0], 0, rT.ticks[rT.ticks.length - 1]]) {
    el('text', { x: margin.left - 6, y: sr(t) + 4, 'text-anchor': 'end' }, labels, tickLabel(t, rT.step));
  }
  for (const t of xT.ticks) el('text', { x: sx(t), y: rTop + resH + 16, 'text-anchor': 'middle' }, labels, tickLabel(t, xT.step));
  const titles = el('g', { 'font-size': fs + 1, fill: P.ink, 'font-weight': 600 }, svg);
  el('text', { x: margin.left + plotW / 2, y: rTop + resH + 38, 'text-anchor': 'middle' }, titles, axisTitle(model.axis.xName, model.axis.xUnit));
  el('text', { transform: `translate(${compact ? 13 : 16} ${top + mainH / 2}) rotate(-90)`, 'text-anchor': 'middle' }, titles, axisTitle(model.axis.yName, model.axis.yUnit));
  el('text', { transform: `translate(${compact ? 13 : 16} ${rTop + resH / 2}) rotate(-90)`, 'text-anchor': 'middle', 'font-weight': 400, 'font-size': fs }, titles, 'residual');

  // Fitted lines (clipped to the plot)
  const lines = el('g', { 'clip-path': `url(#${clipId})`, fill: 'none', 'stroke-width': 2, 'stroke-linecap': 'round' }, svg);
  const drawFit = (fit, color, dash) => {
    if (!fit || !Number.isFinite(fit.slope)) return;
    const x0 = xT.lo;
    const x1 = xT.hi;
    el('line', { x1: sx(x0), y1: sy(fit.intercept + fit.slope * x0), x2: sx(x1), y2: sy(fit.intercept + fit.slope * x1), stroke: color, 'stroke-dasharray': dash }, lines);
  };
  drawFit(model.fitAll, P.fitAll, null);
  drawFit(model.fitWithout, P.fitWithout, '7 5');

  // Error bars
  const bars = el('g', { stroke: P.errbar, 'stroke-width': 1.25 }, svg);
  pts.forEach((p, i) => {
    if (!p.sigma) return;
    const cx = sx(p.x);
    for (const [cy, s] of [[sy, (v) => v], [sr, () => residuals[i]]]) {
      const yc = s(p.y);
      el('line', { x1: cx, x2: cx, y1: cy(yc - p.sigma), y2: cy(yc + p.sigma) }, bars);
      el('line', { x1: cx - 3, x2: cx + 3, y1: cy(yc - p.sigma), y2: cy(yc - p.sigma) }, bars);
      el('line', { x1: cx - 3, x2: cx + 3, y1: cy(yc + p.sigma), y2: cy(yc + p.sigma) }, bars);
    }
  });

  // Points: neutral circles; flagged = diamond; selected = ring + label.
  const marks = el('g', {}, svg);
  const drawMark = (parent, cx, cy, p, r) => {
    if (p.flagged) {
      const s = r * 1.35;
      el('path', { d: `M${cx} ${cy - s}L${cx + s} ${cy}L${cx} ${cy + s}L${cx - s} ${cy}Z`, fill: P.flag, stroke: P.surface, 'stroke-width': 2 }, parent);
    } else {
      el('circle', { cx, cy, r, fill: p.selected ? P.surface : P.point, stroke: p.selected ? P.point : P.surface, 'stroke-width': 2 }, parent);
    }
    if (p.selected) el('circle', { cx, cy, r: r + 5.5, fill: 'none', stroke: P.ink, 'stroke-width': 2 }, parent);
  };
  pts.forEach((p, i) => {
    const g = el('g', { 'data-index': i }, marks);
    drawMark(g, sx(p.x), sy(p.y), p, 4.5);
    drawMark(g, sx(p.x), sr(residuals[i]), p, 3.5);
  });

  // Label the selected point directly (selective labelling).
  const sel = pts.findIndex((p) => p.selected);
  if (sel >= 0) {
    const p = pts[sel];
    const cx = sx(p.x);
    const cy = sy(p.y);
    // Try several placements and keep the one farthest from both fitted lines (inside the plot).
    // If the long label can't be placed clear of the lines, use the short one.
    const fits = [model.fitAll, model.fitWithout].filter((f) => f && Number.isFinite(f.slope));
    const lineY = (f, px) => sy(f.intercept + f.slope * (xT.lo + ((px - margin.left) / plotW) * (xT.hi - xT.lo)));
    const place = (text) => {
      const textW = text.length * fs * 0.6;
      let best = null;
      for (const [dx, anchor] of [[10, 'start'], [-10, 'end']]) {
        for (const baseline of [cy - 13, cy + 24, cy - 30, cy + 40]) {
          const x0 = anchor === 'start' ? cx + dx : cx + dx - textW;
          const x1 = x0 + textW;
          const yTop = baseline - fs;
          if (x0 < margin.left + 2 || x1 > margin.left + plotW - 2 || yTop < top + 2 || baseline > top + mainH - 3) continue;
          let clearance = Infinity;
          for (const f of fits) {
            for (let k = 0; k <= 10; k++) {
              const ly = lineY(f, x0 + ((x1 - x0) * k) / 10);
              clearance = Math.min(clearance, ly < yTop ? yTop - ly : ly > baseline + 3 ? ly - baseline - 3 : 0);
            }
          }
          if (!best || clearance > best.clearance) best = { x: cx + dx, y: baseline, anchor, clearance, text };
        }
      }
      return best;
    };
    let best = model.fitWithout && !compact ? place(`${p.label} — left out of dashed fit`) : null;
    if (!best || best.clearance < 6) best = place(p.label) || { x: cx + 10, y: cy - 13, anchor: 'start', text: p.label };
    const t = el('text', { x: best.x, y: best.y, 'text-anchor': best.anchor, 'font-size': fs, 'font-weight': 600, fill: P.ink, stroke: P.surface, 'stroke-width': 4, 'paint-order': 'stroke' }, svg, best.text);
    t.setAttribute('aria-hidden', 'true');
  }

  // Legend (always present when there are two fits; keyed by line style too, not colour alone).
  const legend = el('g', { 'font-size': fs, fill: P.ink2 }, svg);
  let lx = margin.left;
  const ly = headerH + 14;
  const item = (draw, label) => {
    draw(lx, ly);
    const t = el('text', { x: lx + 26, y: ly + 4 }, legend, label);
    lx += 26 + label.length * fs * 0.56 + 18;
    return t;
  };
  item((x, y) => el('line', { x1: x, x2: x + 20, y1: y, y2: y, stroke: P.fitAll, 'stroke-width': 2 }, legend), 'Fit, all points');
  if (model.fitWithout) item((x, y) => el('line', { x1: x, x2: x + 20, y1: y, y2: y, stroke: P.fitWithout, 'stroke-width': 2, 'stroke-dasharray': '7 5' }, legend), `Fit without ${model.selectedLabel}`);
  if (pts.some((p) => p.flagged) && !compact) {
    item((x, y) => el('path', { d: `M${x + 10} ${y - 6}L${x + 16} ${y}L${x + 10} ${y + 6}L${x + 4} ${y}Z`, fill: P.flag }, legend), 'Flagged: inspect');
  }

  // Hit targets (bigger than the marks) for hover and click.
  if (opts.interactive) {
    const hits = el('g', { fill: 'transparent', cursor: 'pointer' }, svg);
    pts.forEach((p, i) => {
      el('circle', { cx: sx(p.x), cy: sy(p.y), r: 12, 'data-index': i, class: 'hit' }, hits);
      el('circle', { cx: sx(p.x), cy: sr(residuals[i]), r: 10, 'data-index': i, class: 'hit' }, hits);
    });
  }

  // Footer (export only)
  let fy = rTop + resH + bottomAxis + 18;
  for (const line of footerLines) {
    el('text', { x: margin.left, y: fy, 'font-size': 11.5, fill: P.ink2 }, svg, line);
    fy += 16;
  }
  return svg;
}

/** Render an SVG element to a PNG blob at the given pixel ratio. */
export function svgToPngBlob(svg, scale = 2) {
  return new Promise((resolve, reject) => {
    const w = Number(svg.getAttribute('width'));
    const h = Number(svg.getAttribute('height'));
    const data = new XMLSerializer().serializeToString(svg);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not create the PNG.'))), 'image/png');
    };
    img.onerror = () => reject(new Error('The browser could not draw the chart image.'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(data)}`;
  });
}
