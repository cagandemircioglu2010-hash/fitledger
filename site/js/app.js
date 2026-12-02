// FitLedger UI: state, loading, rendering and events.
import { parseCsv, suggestMapping, profileColumns, splitNameAndUnit, CsvError } from './csv.js';
import { buildDataset, TRANSFORMS, PRESETS, derive } from './dataset.js';
import { analyze, compare, finalFit, headline, reasonsFor, describeFit, describeWeighting, fmtQuantity } from './analysis.js';
import { isFlagged } from './fit.js';
import { renderChart, svgToPngBlob, PALETTES } from './chart.js';
import { buildRecord, sha256Hex } from './record.js';
import { currentDecisions, decisionHistoryLabel, decisionPhase, phaseLabel, restoreLedger } from './ledger.js';
import { fmtUnc, fmtSig, withUnit } from './format.js';

const REPO = 'https://github.com/cagandemircioglu2010-hash/fitledger';
const SITE = 'https://cagandemircioglu2010-hash.github.io/fitledger/';

const EXAMPLES = {
  'pendulum-planted': {
    file: 'examples/pendulum-planted.csv',
    title: 'Pendulum with a recording error',
    synthetic: '24 simulated pendulum runs (8 lengths × 3 trials) with a known true g. One run contains a planted recording error.',
    map: { label: 'run', x: 'length_m', y: 'period_s', yTransform: 'square', preset: 'pendulumG' },
    reference: { symbol: 'g', value: 9.81, unit: 'm/s²' },
    answer: 'True g = 9.81 m/s². The planted error is run 20: only 9 swings were timed, but the time was recorded as 10 swings, so its period is 10% short.',
    selectTopFlag: true,
  },
  'pendulum-clean': {
    file: 'examples/pendulum-clean.csv',
    title: 'Pendulum, clean',
    synthetic: 'The same 24 simulated runs without the recording error. Only ordinary stopwatch scatter.',
    map: { label: 'run', x: 'length_m', y: 'period_s', yTransform: 'square', preset: 'pendulumG' },
    reference: { symbol: 'g', value: 9.81, unit: 'm/s²' },
    answer: 'True g = 9.81 m/s². Nothing was planted in this file; any differences are ordinary stopwatch scatter (σ = 0.10 s on each 10-swing time).',
    selectTopFlag: false,
  },
  'measured-pendulum': {
    file: 'examples/geol-333-714-station-a.csv',
    title: 'Measured classroom pendulum',
    measured: '25 measurements from station A in the GEOL 333/714 classroom lab. All station A readings are included. Run labels were added for comparison.',
    provenance: 'https://github.com/soule-geophysics/geol-333-714/blob/7ec970ef42f09a39e3477b007d61b8407a9f5967/data/pendulum_inclass_PROVENANCE.md',
    map: { label: 'run', x: 'length_m', y: 'period_s', yTransform: 'square', preset: 'pendulumG' },
    selectTopFlag: true,
  },
  'ohms-law-warming': {
    file: 'examples/ohms-law-warming.csv',
    title: "Ohm's law, warming resistor",
    synthetic: '20 simulated readings on a 47 Ω resistor driven up to 100 mA. Nothing was recorded wrongly.',
    map: { label: 'reading', x: 'current_mA', y: 'voltage_V', yTransform: 'none', preset: 'ohmR' },
    reference: { symbol: 'R', value: 47, unit: 'Ω' },
    answer: 'The resistor is 47 Ω when cool and warms up at high current (about 4% higher at 100 mA). The high-current points are real physics, not mistakes: excluding them would hide the effect.',
    selectTopFlag: false,
  },
};

const state = {
  source: null, // { name, kind, bytes, size, sha256, encodingNote, exampleId }
  table: null,
  mapping: null,
  dataset: null,
  analysis: null,
  selectedLine: null,
  decisions: new Map(), // source line → latest active decision
  decisionHistory: [],
  reference: { value: null, unit: '', symbol: '', revealedAt: null },
  sort: 'influence',
  version: { commit: null, label: 'local build', url: SITE },
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

// ---------- Messages ----------
function setStatus(text) {
  $('status').textContent = text;
}
function showError(message) {
  const box = $('error');
  const keep = state.source ? ' Your previous data and decisions are still loaded.' : '';
  box.innerHTML = `<p>${esc(message)}${esc(keep)}</p><button type="button" class="btn btn-small" id="error-close">Dismiss</button>`;
  box.hidden = false;
  $('error-close').addEventListener('click', () => {
    box.hidden = true;
  });
}
function clearError() {
  $('error').hidden = true;
}

// ---------- Loading ----------
function decode(bytes) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encodingNote: null };
  } catch {
    return {
      text: new TextDecoder('windows-1254').decode(bytes),
      encodingNote: 'decoded as Windows-1254 (Turkish) because the file is not valid UTF-8',
    };
  }
}

async function fingerprint(bytes) {
  try {
    return await sha256Hex(bytes);
  } catch {
    return 'unavailable (this page needs https or localhost to compute it)';
  }
}

function mappingFromNames(table, map) {
  const col = (name) => {
    const i = table.headers.indexOf(name);
    return i >= 0 ? i : null;
  };
  const prof = profileColumns(table);
  const x = col(map.x);
  const y = col(map.y);
  return {
    labelCol: col(map.label),
    xCol: x,
    yCol: y,
    sigmaCol: map.sigma ? col(map.sigma) : null,
    weighting: 'auto',
    xTransform: map.xTransform || 'none',
    yTransform: map.yTransform || 'none',
    xUnit: x !== null ? prof[x].unit : '',
    yUnit: y !== null ? prof[y].unit : '',
    preset: map.preset || 'none',
  };
}

function guessPreset(mapping, table) {
  const name = (c) => (c === null ? '' : table.headers[c].toLowerCase());
  const x = name(mapping.xCol);
  const y = name(mapping.yCol);
  if (/(length|uzunluk|\bl\b|^l[_ (])/.test(x) && /(period|periyot|^t[_ (]|^t$)/.test(y)) return { preset: 'pendulumG', yTransform: 'square' };
  if (/(current|akım|akim|^i[_ (]|^i$)/.test(x) && /(volt|gerilim|^v[_ (]|^v$)/.test(y)) return { preset: 'ohmR', yTransform: 'none' };
  return { preset: 'none', yTransform: 'none' };
}

async function loadSource({ name, kind, bytes, exampleId = null }) {
  clearError();
  setStatus(`Reading ${name}…`);
  try {
    if (/\.(xlsx|xls|xlsm|numbers|ods)$/i.test(name)) {
      throw new CsvError('not-text', `"${name}" is a spreadsheet file, not CSV. In your spreadsheet app choose File → Save As / Download → CSV, then import that file.`);
    }
    if (bytes.byteLength === 0) throw new CsvError('empty', 'The file is empty.');
    const { text, encodingNote } = decode(bytes);
    const table = parseCsv(text);
    const example = exampleId ? EXAMPLES[exampleId] : null;
    let mapping;
    if (example) {
      mapping = mappingFromNames(table, example.map);
    } else {
      const s = suggestMapping(table);
      if (s.xCol === null || s.yCol === null) {
        throw new CsvError('no-numbers', 'FitLedger could not find two columns of numbers in this file. Check that the values are numbers without units in the cells (put units in the header, like "length (m)").');
      }
      mapping = { labelCol: s.labelCol, xCol: s.xCol, yCol: s.yCol, sigmaCol: s.sigmaCol, weighting: 'auto', xTransform: 'none', xUnit: s.xUnit, yUnit: s.yUnit, ...guessPreset(s, table) };
    }
    const dataset = buildDataset(table, mapping);
    const sha256 = await fingerprint(bytes);

    // Only replace the current work once everything above succeeded.
    state.source = { name, kind, bytes, size: bytes.byteLength, sha256, encodingNote, exampleId };
    state.table = table;
    state.mapping = mapping;
    state.dataset = dataset;
    state.selectedLine = null;
    state.decisions = new Map();
    state.decisionHistory = [];
    state.reference = example?.reference
      ? { ...example.reference, revealedAt: null }
      : { value: null, unit: '', symbol: PRESETS[mapping.preset]?.symbol || '', revealedAt: null };
    const restored = restoreDecisionHistory();
    recompute();
    if (example?.selectTopFlag) {
      const top = state.analysis.influenceOrder.find((i) => state.analysis.flagged.includes(i));
      if (top !== undefined) state.selectedLine = state.dataset.points[top].line;
    }
    $('columns').open = kind !== 'example';
    render();
    const used = state.dataset.points.length;
    setStatus(
      `Loaded ${example ? `example "${example.title}"` : name}: ${used} point${used === 1 ? '' : 's'} used${state.dataset.skipped.length ? `, ${state.dataset.skipped.length} row(s) not used` : ''}.${restored ? ` Restored ${restored} decision history ${restored === 1 ? 'entry' : 'entries'} for this file.` : ''}`
    );
  } catch (err) {
    setStatus('');
    if (err instanceof CsvError) showError(err.message);
    else {
      console.error(err);
      showError(`Something went wrong while reading "${name}": ${err.message}`);
    }
  }
}

async function loadExample(id) {
  const ex = EXAMPLES[id];
  setStatus(`Loading example "${ex.title}"…`);
  try {
    const res = await fetch(ex.file, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    await loadSource({ name: ex.file.split('/').pop(), kind: 'example', bytes, exampleId: id });
  } catch (err) {
    setStatus('');
    showError(`Couldn't load the example (${err.message}). Check your connection and try again, or import your own CSV.`);
  }
}

// ---------- Persistence (imported files only, keyed by content hash) ----------
const storeKey = () => `fitledger:v1:${state.source?.sha256}`;
function canSaveDecisionHistory() {
  return state.source?.kind !== 'example' && /^[a-f0-9]{64}$/i.test(state.source?.sha256 ?? '');
}
function saveDecisionHistory() {
  if (!canSaveDecisionHistory()) return;
  try {
    localStorage.setItem(storeKey(), JSON.stringify({
      history: state.decisionHistory,
      reference: state.reference.revealedAt ? state.reference : null,
    }));
  } catch {
    /* Storage may be unavailable. The session can still be exported. */
  }
}
function restoreDecisionHistory() {
  if (!canSaveDecisionHistory()) return 0;
  try {
    const raw = localStorage.getItem(storeKey());
    if (!raw) return 0;
    const { history, reference } = restoreLedger(JSON.parse(raw));
    state.decisionHistory = history;
    state.decisions = currentDecisions(history);
    if (reference) state.reference = reference;
    return history.length;
  } catch {
    return 0;
  }
}

// ---------- Derived state ----------
function recompute() {
  const m = state.mapping;
  if (m.xCol === null || m.yCol === null || m.xCol === m.yCol) {
    state.dataset = null;
    state.analysis = null;
    return;
  }
  state.dataset = buildDataset(state.table, m);
  state.analysis = analyze(state.dataset, m.preset);
}

const selectedIndex = () =>
  state.selectedLine === null || !state.dataset ? -1 : state.dataset.points.findIndex((p) => p.line === state.selectedLine);

function excludedIndices() {
  const set = new Set();
  if (!state.dataset) return set;
  state.dataset.points.forEach((p, i) => {
    if (state.decisions.get(p.line)?.status === 'exclude') set.add(i);
  });
  return set;
}

// ---------- Rendering ----------
function render() {
  const focusId = document.activeElement?.id;
  renderExampleButtons();
  renderBanner();
  renderMapping();
  renderChartArea();
  renderFitSummary();
  renderCompare();
  renderFinal();
  renderTable();
  if (focusId && document.activeElement?.id !== focusId) {
    const again = document.getElementById(focusId);
    if (again) again.focus({ preventScroll: true });
  }
}

function renderExampleButtons() {
  for (const b of document.querySelectorAll('[data-example]')) {
    b.setAttribute('aria-pressed', String(state.source?.exampleId === b.dataset.example));
  }
}

function renderBanner() {
  const s = state.source;
  if (!s) {
    $('banner').innerHTML = '';
    return;
  }
  const ex = s.exampleId ? EXAMPLES[s.exampleId] : null;
  const warnings = state.table.warnings.map((w) => `<li>${esc(w)}</li>`).join('');
  const format = `${esc(state.table.delimiterName)}-separated, decimal ${state.table.decimal === ',' ? 'comma' : 'point'}${s.encodingNote ? `, ${esc(s.encodingNote)}` : ''}`;
  if (ex?.measured) {
    $('banner').innerHTML = `<span class="tag">Measured data</span><strong>${esc(ex.title)}.</strong> ${esc(ex.measured)}
      <a href="${esc(ex.provenance)}">Source and protocol</a>`;
  } else if (ex) {
    const revealed = state.reference.revealedAt;
    $('banner').innerHTML = `<span class="tag">Synthetic data</span><strong>${esc(ex.title)}.</strong> ${esc(ex.synthetic)} ${
      revealed ? `<br><strong>Answer key:</strong> ${esc(ex.answer)}` : '<span class="muted">The answer key appears after you record a decision.</span>'
    }`;
  } else {
    $('banner').innerHTML = `<strong>${esc(s.name)}</strong> <span class="muted">· ${state.table.rows.length} data rows · ${format} · SHA-256 <code>${esc(String(s.sha256).slice(0, 12))}…</code></span>${warnings ? `<ul>${warnings}</ul>` : ''}`;
  }
}

function options(list, value) {
  return list.map(([v, label]) => `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(label)}</option>`).join('');
}

function renderMapping() {
  if (!state.table) return;
  const m = state.mapping;
  const cols = state.table.headers.map((h, i) => [i, h]);
  const optional = [['', '(none)'], ...cols];
  $('m-x').innerHTML = options(cols, m.xCol);
  $('m-y').innerHTML = options(cols, m.yCol);
  $('m-label').innerHTML = options(optional, m.labelCol ?? '');
  $('m-sigma').innerHTML = options(optional, m.sigmaCol ?? '');
  const tr = Object.entries(TRANSFORMS).map(([k, t]) => [k, t.label]);
  $('m-xt').innerHTML = options(tr, m.xTransform);
  $('m-yt').innerHTML = options(tr, m.yTransform);
  $('m-preset').innerHTML = options(Object.entries(PRESETS).map(([k, p]) => [k, p.label]), m.preset);
  $('m-weight').innerHTML = options([['auto', 'Automatic (recommended)'], ['equal', 'Equal weights']], m.weighting);
  $('m-weight').disabled = m.sigmaCol !== null;
  if (document.activeElement !== $('m-xunit')) $('m-xunit').value = m.xUnit;
  if (document.activeElement !== $('m-yunit')) $('m-yunit').value = m.yUnit;
  const err = $('mapping-error');
  if (m.xCol === m.yCol) {
    err.textContent = 'Choose different columns for x and y.';
    err.hidden = false;
  } else err.hidden = true;
  const d = state.dataset;
  $('columns-summary').textContent = d
    ? `${d.axis.yName} vs ${d.axis.xName}${m.preset !== 'none' ? ` → ${PRESETS[m.preset].symbol}` : ''}`
    : '';
}

function chartModel() {
  const d = state.dataset;
  const a = state.analysis;
  const sel = selectedIndex();
  const fitAll = a?.diag.fit.ok ? a.diag.fit : null;
  let fitWithout = null;
  if (sel >= 0 && a) {
    const c = compare(a, d, sel);
    if (c.without.ok) fitWithout = c.without;
  }
  return {
    points: (d?.points || []).map((p, i) => ({
      x: p.x,
      y: p.y,
      sigma: p.sigma,
      label: p.label,
      flagged: a ? a.flagged.includes(i) : false,
      selected: i === sel,
    })),
    fitAll,
    fitWithout,
    selectedLabel: sel >= 0 ? d.points[sel].label : null,
    axis: d ? d.axis : { xName: 'x', yName: 'y', xUnit: '', yUnit: '' },
  };
}

function renderChartArea() {
  const box = $('chart');
  const width = box.clientWidth || 700;
  const svg = renderChart(chartModel(), { width, palette: darkQuery.matches ? PALETTES.dark : PALETTES.light, interactive: true });
  box.replaceChildren(svg);
}

function renderFitSummary() {
  const out = $('fit-summary');
  const a = state.analysis;
  const d = state.dataset;
  if (!a) {
    out.innerHTML = '<p class="muted">Choose an x and a y column to fit.</p>';
    return;
  }
  const fit = a.diag.fit;
  const parts = [];
  if (!fit.ok) {
    parts.push(`<p class="note warn">${esc(fit.message)}</p>`);
  } else {
    const h = headline(fit, a.derivedAll, a.sUnit);
    parts.push(`<p class="headline"><span class="sym">${esc(h.symbol)}</span> = ${esc(fmtQuantity(h))}</p>`);
    if (a.derivedAll?.error) parts.push(`<p class="note warn">${esc(a.derivedAll.error)}</p>`);
    parts.push(`<p>${esc(describeFit(fit, d.axis, a.sUnit))}</p>`);
    parts.push(
      `<dl class="kv"><dt>Slope</dt><dd>${esc(withUnit(fmtUnc(fit.slope, fit.seSlope), a.sUnit))}</dd><dt>Intercept</dt><dd>${esc(withUnit(fmtUnc(fit.intercept, fit.seIntercept), d.axis.yUnit))}</dd><dt>Points used</dt><dd>${fit.n}${d.skipped.length ? ` of ${fit.n + d.skipped.length}` : ''}</dd><dt>R²</dt><dd>${Number.isFinite(fit.r2) ? fit.r2.toFixed(4) : '—'}</dd>${
        fit.weighted && fit.redChi2 !== null ? `<dt>Reduced χ²</dt><dd>${esc(fmtSig(fit.redChi2, 3))}</dd>` : ''
      }</dl>`
    );
    if (fit.note) parts.push(`<p class="note">${esc(fit.note)}</p>`);
    else parts.push(`<p class="muted small">${esc(describeWeighting(fit, d))}</p>`);
    const c = a.curvature;
    if (c.available) {
      parts.push(
        c.pValue < 0.01
          ? `<p class="note warn"><strong>Model check:</strong> a curved line fits noticeably better than a straight one (p = ${esc(fmtSig(c.pValue, 2))}). The straight-line model may not hold over the whole range. Unusual points near the ends may be telling you about the model, not about recording mistakes.</p>`
          : `<p class="muted small">Model check: no clear sign of curvature (p = ${esc(fmtSig(c.pValue, 2))}).</p>`
      );
    }
    if (!a.diag.outlierTestAvailable && fit.n >= 2) parts.push('<p class="muted small">The outlier test needs at least 4 points.</p>');
  }
  if (d.skipped.length) {
    parts.push(`<p class="note">${d.skipped.length} row${d.skipped.length > 1 ? 's were' : ' was'} not used. They are listed under the table.</p>`);
  }
  out.innerHTML = parts.join('');
}

function candidateList() {
  const a = state.analysis;
  const d = state.dataset;
  const flagged = a.influenceOrder.filter((i) => a.flagged.includes(i));
  if (flagged.length) {
    return `<p>${flagged.length === 1 ? 'One point is' : `${flagged.length} points are`} flagged to inspect:</p><ul class="candidates">${flagged
      .map(
        (i) =>
          `<li><span class="flag-badge">Inspect</span> <strong>${esc(d.points[i].label)}</strong><ul class="reasons">${reasonsFor(a, d, i)
            .map((r) => `<li>${esc(r.text)}</li>`)
            .join('')}</ul><button type="button" class="btn btn-small" data-select="${d.points[i].line}">Compare without ${esc(d.points[i].label)}</button></li>`
      )
      .join('')}</ul>`;
  }
  const top = a.influenceOrder[0];
  if (top === undefined) return '';
  return `<p class="note good">No point is flagged by the outlier test.</p><p>The most influential point is <strong>${esc(d.points[top].label)}</strong>. Even an unflagged point can matter.</p><button type="button" class="btn btn-small" data-select="${d.points[top].line}">Compare without ${esc(d.points[top].label)}</button>`;
}

function renderCompare() {
  const out = $('compare');
  const a = state.analysis;
  const d = state.dataset;
  if (!a || !a.diag.fit.ok) {
    out.innerHTML = '<p class="muted">A comparison needs a working fit first.</p>';
    return;
  }
  const sel = selectedIndex();
  if (sel < 0) {
    out.innerHTML = `<p class="muted">Pick a point to see exactly how the result changes without it. The original data is never changed.</p>${candidateList()}`;
    return;
  }
  const c = compare(a, d, sel);
  const p = c.point;
  const hAll = headline(c.all, c.derivedAll, a.sUnit);
  const parts = [];
  const cells = state.table.rows[p.rowIndex].cells;
  const recorded = (col) => `${splitNameAndUnit(state.table.headers[col]).label} = ${String(cells[col]).trim()}`;
  const where = p.label === `line ${p.line}` ? 'as recorded' : `line ${p.line}, as recorded`;
  parts.push(`<p><strong>${esc(p.label)}</strong> <span class="muted">(${where}: ${esc(recorded(state.mapping.xCol))}, ${esc(recorded(state.mapping.yCol))})</span></p>`);
  if (!c.without.ok) {
    parts.push(`<p class="note warn">Without ${esc(p.label)}: ${esc(c.without.message)}</p>`);
  } else {
    const hWo = headline(c.without, c.derivedWithout, a.sUnit);
    const delta = hWo.value - hAll.value;
    const unitTh = (u) => (u ? ` <span class="muted unit">(${esc(u)})</span>` : '');
    parts.push(`<table class="cmp"><thead><tr><th scope="col"></th><th scope="col"><span class="swatch all" aria-hidden="true"></span>With (${c.all.n})</th><th scope="col"><span class="swatch without" aria-hidden="true"></span>Without (${c.without.n})</th></tr></thead><tbody>
      <tr class="key"><th scope="row"><i>${esc(hAll.symbol)}</i>${unitTh(hAll.unit)}</th><td>${esc(fmtQuantity(hAll, false))}</td><td>${esc(fmtQuantity(hWo, false))}</td></tr>
      ${hAll.symbol !== 'slope' ? `<tr><th scope="row">slope${unitTh(a.sUnit)}</th><td>${esc(fmtUnc(c.all.slope, c.all.seSlope))}</td><td>${esc(fmtUnc(c.without.slope, c.without.seSlope))}</td></tr>` : ''}
      <tr><th scope="row">intercept${unitTh(d.axis.yUnit)}</th><td>${esc(fmtUnc(c.all.intercept, c.all.seIntercept))}</td><td>${esc(fmtUnc(c.without.intercept, c.without.seIntercept))}</td></tr>
    </tbody></table>`);
    if (c.without.seSlope === null && c.without.note) parts.push(`<p class="muted small">Without ${esc(p.label)}: ${esc(c.without.note)}</p>`);
    if (!hAll.error && !hWo.error) {
      const bits = [`Leaving out ${esc(p.label)} changes <i>${esc(hAll.symbol)}</i> by <strong class="big-change">${esc(withUnit((delta >= 0 ? '+' : '−') + fmtSig(Math.abs(delta), 3), hAll.unit))}</strong>`];
      if (hAll.se) bits.push(`, which is ${esc(fmtSig(Math.abs(delta) / hAll.se, 2))} times the all-points uncertainty`);
      let tail = '.';
      if (hAll.se && hWo.se) {
        const ratio = hAll.se / hWo.se;
        if (ratio >= 1.5) tail = `. Including it also makes the uncertainty ${esc(fmtSig(ratio, 2))} times larger.`;
        else if (ratio <= 1 / 1.5) tail = `. Leaving it out makes the uncertainty ${esc(fmtSig(1 / ratio, 2))} times larger: this point is doing a lot of the work.`;
      }
      parts.push(`<p>${bits.join('')}${tail}</p>`);
    }
  }
  const reasons = reasonsFor(a, d, sel);
  if (reasons.length) parts.push(`<ul class="reasons">${reasons.map((r) => `<li>${r.kind === 'outlier' ? '<span class="flag-badge">Inspect</span> ' : ''}${esc(r.text)}</li>`).join('')}</ul>`);
  else parts.push(`<p class="muted small">${esc(p.label)} is not flagged. It is an ordinary point by the outlier test.</p>`);
  parts.push(
    `<p class="caution">A flag is a reason to look, not a reason to delete. Exclude ${esc(p.label)} from your final result only if the experiment gives a reason, such as a note in your lab book, a miscount, or an equipment problem. Report that you did.</p>`
  );
  const prev = state.decisions.get(p.line);
  parts.push(`<form class="decide" id="decide-form" novalidate>
    <fieldset>
      <legend>Your decision for ${esc(p.label)}</legend>
      <label class="radio"><input type="radio" name="decision" value="keep" id="dec-keep" ${prev?.status !== 'exclude' ? 'checked' : ''}> Keep it in my final result</label>
      <label class="radio"><input type="radio" name="decision" value="exclude" id="dec-exclude" ${prev?.status === 'exclude' ? 'checked' : ''}> Exclude it from my final result</label>
    </fieldset>
    <label class="block" for="dec-reason">Reason from the experiment <span class="muted small">(required to exclude)</span></label>
    <textarea id="dec-reason" rows="3" maxlength="600" placeholder="e.g. Lab notebook: I lost count on run 20 and may have timed only 9 swings.">${esc(prev?.reason || '')}</textarea>
    <p id="dec-error" class="field-error" hidden></p>
    <div class="row-actions">
      <button type="submit" class="btn btn-primary" id="dec-save">${prev ? 'Update decision' : 'Record decision'}</button>
      <button type="button" class="btn" id="clear-selection">Pick another point</button>
    </div>
  </form>`);
  out.innerHTML = parts.join('');
}

function referenceBlock() {
  const r = state.reference;
  const a = state.analysis;
  const ex = state.source?.exampleId ? EXAMPLES[state.source.exampleId] : null;
  const unit = a?.derivedAll?.unit || a?.sUnit || '';
  if (!r.revealedAt) {
    if (ex?.reference) return `<p class="note"><strong>Reference value: hidden.</strong> This example has a known answer. It appears after you record your first decision. Later changes are marked in the history.</p>`;
    return `<div class="ref-input"><label for="ref-value">Reference value to check against (optional)</label><div class="ref-row"><input id="ref-value" type="text" inputmode="decimal" value="${r.value ?? ''}" placeholder="e.g. 9.81"><span class="muted">${esc(unit)}</span></div><p class="muted small">The comparison appears when you record a decision with a reference entered.</p></div>`;
  }
  if (r.value === null || !a?.diag.fit.ok) return '';
  const rows = [];
  const fin = finalFit(a, excludedIndices());
  const lines = [['All points', headline(a.diag.fit, a.derivedAll, a.sUnit)]];
  if (fin.fit.ok) lines.push(['Your final result', headline(fin.fit, fin.derived, a.sUnit)]);
  for (const [name, h] of lines) {
    if (h.symbol !== r.symbol || h.unit !== r.unit) continue;
    const z = h.se ? (h.value - r.value) / h.se : null;
    rows.push(`<li>${esc(name)}: ${esc(fmtQuantity(h))}${z !== null ? `, ${esc(fmtSig(Math.abs(z), 2))} standard errors ${z >= 0 ? 'above' : 'below'} the reference` : ''}</li>`);
  }
  const comparison = rows.length
    ? `<ul class="reasons">${rows.join('')}</ul>`
    : '<p class="muted small">The current result uses a different quantity or unit. Return to the original analysis settings to compare.</p>';
  return `<p class="note"><strong>Reference ${esc(r.symbol || 'value')} = ${esc(withUnit(String(r.value), r.unit))}</strong> (revealed after your decision)</p>${comparison}`;
}

function renderFinal() {
  const out = $('final');
  const a = state.analysis;
  const d = state.dataset;
  if (!a) {
    out.innerHTML = '';
    return;
  }
  const parts = [];
  const decided = [...state.decisions.entries()].filter(([line]) => d.points.some((p) => p.line === line));
  if (!decided.length) {
    parts.push('<p class="muted">No decisions yet. Every point counts in your result.</p>');
  } else {
    parts.push(
      `<ul class="decisions">${decided
        .map(
          ([line, dec]) =>
            `<li><strong>${esc(dec.label)}</strong>: ${dec.status === 'exclude' ? 'excluded' : 'kept'}${dec.reason ? `: “${esc(dec.reason)}”` : ''} <button type="button" class="linklike" data-undo="${line}">Undo</button></li>`
        )
        .join('')}</ul>`
    );
    const fin = finalFit(a, excludedIndices());
    if (fin.fit.ok) {
      const h = headline(fin.fit, fin.derived, a.sUnit);
      parts.push(`<p>Final result: <strong><i>${esc(h.symbol)}</i> = ${esc(fmtQuantity(h))}</strong> from ${fin.fit.n} points.</p>`);
    } else parts.push(`<p class="note warn">Final result can't be computed: ${esc(fin.fit.message)}</p>`);
  }
  parts.push(referenceBlock());
  if (state.decisionHistory.length) {
    const wasOpen = $('decision-history')?.open;
    const items = state.decisionHistory.map((entry) => {
      const reason = entry.action !== 'undo' && entry.reason ? `: “${esc(entry.reason)}”` : '';
      const time = entry.at.toLocaleTimeString(undefined, { hour12: false });
      return `<li><strong>${esc(entry.label)}</strong> · ${esc(decisionHistoryLabel(entry))}${reason}
        <span class="muted small"> · <time datetime="${entry.at.toISOString()}" title="${entry.at.toISOString()}">${esc(time)}</time> · ${esc(phaseLabel(entry.phase))}</span></li>`;
    });
    parts.push(`<details id="decision-history"${wasOpen ? ' open' : ''}><summary>Decision history (${items.length})</summary><ol class="decisions">${items.join('')}</ol></details>`);
  }
  out.innerHTML = parts.join('');
}

function renderTable() {
  const a = state.analysis;
  const d = state.dataset;
  const wrap = $('points');
  for (const b of document.querySelectorAll('[data-sort]')) b.setAttribute('aria-pressed', String(b.dataset.sort === state.sort));
  if (!a || !a.diag.fit.ok) {
    wrap.innerHTML = '<p class="muted">No fit yet.</p>';
    $('skipped').innerHTML = skippedHtml();
    return;
  }
  const order = state.sort === 'influence' ? a.influenceOrder : d.points.map((_, i) => i);
  const sym = a.derivedAll && !a.derivedAll.error ? a.derivedAll.symbol : 'slope';
  const unit = a.derivedAll && !a.derivedAll.error ? a.derivedAll.unit : a.sUnit;
  const sel = selectedIndex();
  const rows = order.map((i, rank) => {
    const p = d.points[i];
    const dg = a.diag.points[i];
    const change = dg.soleSupport ? 'undefined' : a.resultChanges[i] === null ? '—' : fmtSig(a.resultChanges[i], 3);
    const flagged = isFlagged(dg);
    const pressed = i === sel;
    return `<tr class="${flagged ? 'is-flagged' : ''} ${pressed ? 'is-selected' : ''}">
      <td>${state.sort === 'influence' ? rank + 1 : p.line}</td>
      <td class="left"><strong>${esc(p.label)}</strong></td>
      <td>${esc(fmtSig(p.x, 4))}</td><td>${esc(fmtSig(p.y, 4))}</td>
      <td>${esc(fmtSig(dg.residual, 3))}</td>
      <td>${esc(fmtSig(dg.leverage, 2))}</td>
      <td>${dg.externallyStudentized === null ? '—' : esc(fmtSig(dg.externallyStudentized, 3))}</td>
      <td>${dg.cooksD === null ? '—' : esc(fmtSig(dg.cooksD, 2))}</td>
      <td>${esc(change)}</td>
      <td class="left">${flagged ? '<span class="flag-badge">Inspect</span>' : ''}${state.decisions.get(p.line)?.status === 'exclude' ? ' <span class="muted small">excluded</span>' : ''}</td>
      <td><button type="button" class="btn btn-small" id="cmp-${p.line}" data-select="${p.line}" aria-pressed="${pressed}">${pressed ? 'Comparing' : 'Compare'}</button></td>
    </tr>`;
  });
  wrap.innerHTML = `<table class="points">
    <caption class="visually-hidden">Every point with its influence on the fit. ${state.sort === 'influence' ? 'Sorted by how much removing it changes the result.' : 'In file order.'}</caption>
    <thead><tr>
      <th scope="col">${state.sort === 'influence' ? 'Rank' : 'Line'}</th>
      <th scope="col" class="left">Point</th>
      <th scope="col">${esc(withUnit(d.axis.xName, d.axis.xUnit ? `(${d.axis.xUnit})` : ''))}</th>
      <th scope="col">${esc(withUnit(d.axis.yName, d.axis.yUnit ? `(${d.axis.yUnit})` : ''))}</th>
      <th scope="col"><abbr title="Distance of the point from the fitted line, in y units">Residual</abbr></th>
      <th scope="col"><abbr title="How strongly the point's x position lets it pull the line (0 to 1)">Leverage</abbr></th>
      <th scope="col"><abbr title="Externally studentized residual: gap from the line fitted to the other points, in standard errors">t</abbr></th>
      <th scope="col"><abbr title="Cook's distance: overall influence on the fitted line">Cook's D</abbr></th>
      <th scope="col">If removed, ${esc(sym)} changes by${unit ? ` (${esc(unit)})` : ''}</th>
      <th scope="col" class="left">Flag</th>
      <th scope="col"><span class="visually-hidden">Action</span></th>
    </tr></thead><tbody>${rows.join('')}</tbody></table>`;
  $('skipped').innerHTML = skippedHtml();
}

function skippedHtml() {
  const d = state.dataset;
  if (!d || !d.skipped.length) return '';
  return `<details class="note"><summary>${d.skipped.length} row${d.skipped.length > 1 ? 's' : ''} not used</summary><ul>${d.skipped
    .slice(0, 200)
    .map((s) => `<li>Line ${s.line} (${esc(s.label)}): ${esc(s.reason)}</li>`)
    .join('')}</ul></details>`;
}

// ---------- Actions ----------
function selectLine(line, { scroll = false } = {}) {
  state.selectedLine = state.selectedLine === line ? line : line;
  render();
  if (scroll) {
    const card = $('compare-card');
    const r = card.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight * 0.6) card.scrollIntoView({ block: 'start' });
    $('compare-h').focus({ preventScroll: true });
  }
}

function recordDecision(ev) {
  ev.preventDefault();
  const idx = selectedIndex();
  if (idx < 0) return;
  const p = state.dataset.points[idx];
  const status = document.querySelector('input[name="decision"]:checked')?.value || 'keep';
  const reason = $('dec-reason').value.trim();
  const err = $('dec-error');
  if (status === 'exclude' && reason.replace(/\s/g, '').length < 3) {
    err.textContent = `Write the experimental reason before excluding ${p.label}, e.g. what your lab notes say about it.`;
    err.hidden = false;
    $('dec-reason').focus();
    return;
  }
  const refInput = $('ref-value');
  if (refInput) {
    const v = Number(refInput.value.replace(',', '.'));
    state.reference.value = refInput.value.trim() !== '' && Number.isFinite(v) ? v : null;
    state.reference.unit = state.analysis.derivedAll?.unit || state.analysis.sUnit;
    state.reference.symbol = state.analysis.derivedAll?.symbol || 'slope';
  }
  const at = new Date();
  const phase = decisionPhase(state.reference);
  const action = state.decisions.has(p.line) ? 'update' : 'record';
  const entry = { line: p.line, label: p.label, action, status, reason, at, phase };
  state.decisionHistory.push(entry);
  state.decisions.set(p.line, entry);
  const first = phase === 'before-reveal';
  if (first) state.reference.revealedAt = at;
  saveDecisionHistory();
  render();
  setStatus(`Recorded: ${p.label} ${status === 'exclude' ? 'excluded from' : 'kept in'} your final result.${first && state.reference.value !== null ? ' The reference value is now shown.' : ''}`);
}

function undoDecision(line) {
  const dec = state.decisions.get(line);
  if (!dec) return;
  state.decisionHistory.push({ ...dec, action: 'undo', reason: '', at: new Date(), phase: decisionPhase(state.reference) });
  state.decisions.delete(line);
  saveDecisionHistory();
  render();
  setStatus(`Removed the decision for ${dec?.label ?? 'that point'}.`);
}

function onMappingChange(ev) {
  const m = state.mapping;
  const val = (id) => $(id).value;
  const num = (id) => (val(id) === '' ? null : Number(val(id)));
  const prevY = m.yCol;
  const prevX = m.xCol;
  m.xCol = num('m-x');
  m.yCol = num('m-y');
  m.labelCol = num('m-label');
  m.sigmaCol = num('m-sigma');
  m.xTransform = val('m-xt');
  m.yTransform = val('m-yt');
  m.preset = val('m-preset');
  m.weighting = val('m-weight');
  const prof = profileColumns(state.table);
  if (ev.target.id === 'm-x' && m.xCol !== prevX) m.xUnit = prof[m.xCol].unit;
  else m.xUnit = $('m-xunit').value.trim();
  if (ev.target.id === 'm-y' && m.yCol !== prevY) m.yUnit = prof[m.yCol].unit;
  else m.yUnit = $('m-yunit').value.trim();
  if (m.sigmaCol !== null && (m.sigmaCol === m.xCol || m.sigmaCol === m.yCol)) m.sigmaCol = null;
  recompute();
  if (selectedIndex() < 0) state.selectedLine = null;
  render();
}

// ---------- Export ----------
const baseName = () => (state.source?.name || 'data').replace(/\.[^.]+$/, '');

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

function exportContext() {
  const sel = selectedIndex();
  const a = state.analysis;
  const ex = state.source.exampleId ? EXAMPLES[state.source.exampleId] : null;
  const excluded = excludedIndices();
  const fin = finalFit(a, excluded);
  return {
    source: {
      ...state.source,
      delimiterName: state.table.delimiterName,
      decimal: state.table.decimal,
      synthetic: ex?.synthetic ? `${ex.synthetic}${state.reference.revealedAt ? ` Answer key: ${ex.answer}` : ''}` : null,
      measured: ex?.measured ?? null,
      provenance: ex?.provenance ?? null,
    },
    dataset: state.dataset,
    analysis: a,
    comparison: sel >= 0 ? compare(a, state.dataset, sel) : null,
    decisions: [...state.decisions.entries()].filter(([line]) => state.dataset.points.some((p) => p.line === line)).map(([line, d]) => ({ line, ...d })),
    final: { ...fin, excludedLabels: [...excluded].map((i) => state.dataset.points[i].label) },
    decisionHistory: state.decisionHistory,
    reference: Number.isFinite(state.reference.value) ? state.reference : null,
    version: state.version,
    now: new Date(),
  };
}

async function exportPng() {
  if (!state.analysis?.diag.fit.ok) return showError('There is no fit to export yet.');
  try {
    const ctx = exportContext();
    const a = state.analysis;
    const hAll = headline(a.diag.fit, a.derivedAll, a.sUnit);
    const dataLabel = ctx.source.synthetic ? ' (synthetic example)' : ctx.source.measured ? ' (measured data)' : '';
    const header = [
      { text: `FitLedger: ${state.source.name}${dataLabel}`, size: 20, weight: 700 },
      { text: `All ${a.diag.fit.n} points: ${hAll.symbol} = ${fmtQuantity(hAll)}`, size: 15 },
    ];
    if (ctx.comparison?.without.ok) {
      const hWo = headline(ctx.comparison.without, ctx.comparison.derivedWithout, a.sUnit);
      header.push({ text: `Without ${ctx.comparison.point.label}: ${hWo.symbol} = ${fmtQuantity(hWo)}`, size: 15 });
    }
    for (const d of ctx.decisions.slice(0, 3)) {
      header.push({ text: `Decision: ${d.label} ${d.status === 'exclude' ? 'excluded' : 'kept'}${d.reason ? `: "${d.reason.slice(0, 90)}${d.reason.length > 90 ? '…' : ''}"` : ''}`, size: 13, color: PALETTES.light.ink2 });
    }
    const footer = [
      `Data SHA-256 ${String(state.source.sha256).slice(0, 16)}… · ${ctx.now.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · FitLedger ${state.version.commit ? state.version.commit.slice(0, 7) : state.version.label}`,
      'A flagged point is a candidate to inspect, not proof of an error. The original data is unchanged.',
    ];
    const svg = renderChart(chartModel(), { width: 1000, palette: PALETTES.light, header, footer });
    const blob = await svgToPngBlob(svg, 2);
    download(blob, `${baseName()}-fitledger-chart.png`);
    setStatus('Chart downloaded as PNG.');
  } catch (err) {
    showError(`Couldn't create the PNG: ${err.message}`);
  }
}

function exportRecord() {
  if (!state.analysis) return showError('There is no analysis to record yet.');
  try {
    const md = buildRecord(exportContext());
    download(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${baseName()}-fitledger-record.md`);
    setStatus('Record downloaded (.md). It opens in any text editor.');
  } catch (err) {
    showError(`Couldn't create the record: ${err.message}`);
  }
}

function exportOriginal() {
  if (!state.source) return;
  download(new Blob([state.source.bytes], { type: 'text/csv' }), state.source.name);
  setStatus(`Original data downloaded unchanged (${state.source.size.toLocaleString('en-US')} bytes).`);
}

// ---------- Tooltip ----------
function showTooltip(ev, index) {
  const d = state.dataset;
  const a = state.analysis;
  if (!d || !d.points[index]) return;
  const p = d.points[index];
  const dg = a?.diag.points[index];
  const tip = $('tooltip');
  tip.innerHTML = `<strong>${esc(p.label)}</strong>${esc(d.axis.xName)} = ${esc(fmtSig(p.x, 4))}<br>${esc(d.axis.yName)} = ${esc(fmtSig(p.y, 4))}${
    dg ? `<br>residual ${esc(fmtSig(dg.residual, 3))}${dg.externallyStudentized !== null ? ` · t = ${esc(fmtSig(dg.externallyStudentized, 3))}` : ''}` : ''
  }${dg && isFlagged(dg) ? '<br><span class="flag-badge">Inspect</span>' : ''}<br><span class="muted">Click to compare without it</span>`;
  tip.hidden = false;
  const x = Math.min(ev.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  const y = Math.min(ev.clientY + 14, window.innerHeight - tip.offsetHeight - 8);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

// ---------- Wiring ----------
function wire() {
  for (const b of document.querySelectorAll('[data-example]')) b.addEventListener('click', () => loadExample(b.dataset.example));
  $('file-input').addEventListener('change', async (ev) => {
    const f = ev.target.files?.[0];
    if (!f) return;
    await loadFile(f);
    ev.target.value = '';
  });
  const dz = $('dropzone');
  const page = document.body;
  page.addEventListener('dragover', (ev) => {
    if ([...(ev.dataTransfer?.types || [])].includes('Files')) {
      ev.preventDefault();
      dz.classList.add('dragover');
    }
  });
  page.addEventListener('dragleave', (ev) => {
    if (ev.target === page || !page.contains(ev.relatedTarget)) dz.classList.remove('dragover');
  });
  page.addEventListener('drop', async (ev) => {
    if (!ev.dataTransfer?.files?.length) return;
    ev.preventDefault();
    dz.classList.remove('dragover');
    await loadFile(ev.dataTransfer.files[0]);
  });
  $('paste-toggle').addEventListener('click', () => {
    const panel = $('paste-panel');
    panel.hidden = !panel.hidden;
    $('paste-toggle').setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) $('paste-text').focus();
  });
  $('paste-cancel').addEventListener('click', () => {
    $('paste-panel').hidden = true;
    $('paste-toggle').setAttribute('aria-expanded', 'false');
    $('paste-toggle').focus();
  });
  $('paste-use').addEventListener('click', async () => {
    const text = $('paste-text').value;
    await loadSource({ name: 'pasted-data.csv', kind: 'paste', bytes: new TextEncoder().encode(text) });
    if (state.source?.kind === 'paste') {
      $('paste-panel').hidden = true;
      $('paste-toggle').setAttribute('aria-expanded', 'false');
    }
  });
  $('mapping').addEventListener('change', onMappingChange);
  for (const id of ['m-xunit', 'm-yunit']) {
    $(id).addEventListener('input', () => {
      state.mapping[id === 'm-xunit' ? 'xUnit' : 'yUnit'] = $(id).value.trim();
      recompute();
      render();
    });
  }
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-select],[data-undo],[data-sort],#clear-selection');
    if (!t) return;
    if (t.dataset.select) selectLine(Number(t.dataset.select), { scroll: true });
    else if (t.dataset.undo) undoDecision(Number(t.dataset.undo));
    else if (t.dataset.sort) {
      state.sort = t.dataset.sort;
      renderTable();
    } else if (t.id === 'clear-selection') {
      state.selectedLine = null;
      render();
      $('compare-h').focus();
    }
  });
  document.addEventListener('submit', (ev) => {
    if (ev.target.id === 'decide-form') recordDecision(ev);
  });
  document.addEventListener('input', (ev) => {
    if (ev.target.id === 'ref-value') {
      const value = ev.target.value.trim();
      const numeric = Number(value.replace(',', '.'));
      state.reference.value = value && Number.isFinite(numeric) ? numeric : null;
    }
    if (ev.target.id === 'dec-reason') $('dec-error').hidden = true;
  });
  const chart = $('chart');
  chart.addEventListener('pointermove', (ev) => {
    const hit = ev.target.closest('.hit');
    if (hit) showTooltip(ev, Number(hit.dataset.index));
    else $('tooltip').hidden = true;
  });
  chart.addEventListener('pointerleave', () => {
    $('tooltip').hidden = true;
  });
  chart.addEventListener('click', (ev) => {
    const hit = ev.target.closest('.hit');
    if (!hit) return;
    $('tooltip').hidden = true;
    const p = state.dataset.points[Number(hit.dataset.index)];
    if (p) selectLine(p.line, { scroll: window.innerWidth < 980 });
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') $('tooltip').hidden = true;
  });
  $('export-png').addEventListener('click', exportPng);
  $('export-record').addEventListener('click', exportRecord);
  $('export-original').addEventListener('click', exportOriginal);
  let pending = false;
  new ResizeObserver(() => {
    if (pending || !state.source) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      renderChartArea();
    });
  }).observe(chart);
  darkQuery.addEventListener('change', () => state.source && renderChartArea());
}

async function loadFile(file) {
  if (file.size > 5 * 1024 * 1024) {
    showError(`"${file.name}" is larger than 5 MB. FitLedger is meant for lab-sized datasets.`);
    return;
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await loadSource({ name: file.name, kind: 'file', bytes });
  } catch (err) {
    showError(`Couldn't read "${file.name}": ${err.message}`);
  }
}

async function loadVersion() {
  try {
    const res = await fetch('version.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('no version file');
    const v = await res.json();
    state.version = { commit: v.commit, label: v.commit.slice(0, 7), url: `${REPO}/commit/${v.commit}`, builtAt: v.builtAt };
    $('version').innerHTML = `version <a href="${esc(state.version.url)}"><code>${esc(state.version.label)}</code></a>`;
  } catch {
    $('version').textContent = 'local build';
  }
}

wire();
loadVersion();
loadExample('pendulum-planted');
