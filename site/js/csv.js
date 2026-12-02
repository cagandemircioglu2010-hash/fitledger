// CSV reading that copes with real student files: comma/semicolon/tab separators,
// decimal commas (Turkish and most European Excel exports), quotes, a BOM, blank lines,
// ragged rows, and header units like "length (m)" or "length_m".
// Pure functions, no DOM.

export const LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 20000, maxColumns: 200 };

const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '-', '--', '—', '?', 'missing']);
const DELIMITERS = ['\t', ';', ',', '|'];
const DELIMITER_NAMES = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'vertical bar' };

export class CsvError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Count delimiter characters outside double quotes in one line. */
function countOutsideQuotes(line, ch) {
  let inQ = false;
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQ = !inQ;
    else if (!inQ && c === ch) count++;
  }
  return count;
}

export function detectDelimiter(text) {
  const lines = text.split('\n').filter((l) => l.trim() !== '').slice(0, 30);
  let best = null;
  for (const d of DELIMITERS) {
    const counts = lines.map((l) => countOutsideQuotes(l, d));
    const freq = new Map();
    for (const c of counts) freq.set(c, (freq.get(c) || 0) + 1);
    let mode = 0;
    let modeFreq = 0;
    for (const [c, f] of freq) if (c > 0 && (f > modeFreq || (f === modeFreq && c > mode))) [mode, modeFreq] = [c, f];
    if (mode === 0) continue;
    const consistency = modeFreq / lines.length;
    if (!best || consistency > best.consistency + 1e-9) best = { d, consistency, mode };
  }
  return best ? best.d : null;
}

/** Split text into rows of raw string cells (RFC 4180 style quoting). */
export function tokenize(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
    } else if (ch === '"' && field.trim() === '') {
      inQuotes = true;
      field = '';
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push({ cells: row, line: rowLine });
      row = [];
      field = '';
      line++;
      rowLine = line;
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push({ cells: row, line: rowLine });
  }
  return { rows, unterminatedQuote: inQuotes };
}

const COMMA_DECIMAL = /^[+\-−]?(\d{1,3}(\.\d{3})+|\d+),\d+([eE][+\-]?\d+)?$/;
const DOT_DECIMAL = /^[+\-−]?(\d{1,3}(,\d{3})+|\d*)\.\d+([eE][+\-]?\d+)?$/;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/**
 * Parse one cell. Returns a finite number, null for an empty/missing marker,
 * or NaN for text that is not a number.
 */
export function parseNumber(raw, decimal = '.') {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim().replace(/−/g, '-').replace(/[   ]/g, '');
  if (MISSING_TOKENS.has(s.toLowerCase())) return null;
  if (decimal === ',') {
    if (s.includes(',')) s = s.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.');
  } else if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, '');
  }
  if (!PLAIN_NUMBER.test(s)) return NaN;
  const v = Number(s);
  return Number.isFinite(v) ? v : NaN;
}

const UNIT_SUFFIXES = {
  m: 'm', cm: 'cm', mm: 'mm', km: 'km', s: 's', ms: 'ms', min: 'min', kg: 'kg', g: 'g', mg: 'mg',
  n: 'N', v: 'V', mv: 'mV', kv: 'kV', a: 'A', ma: 'mA', ua: 'µA', ohm: 'Ω', ohms: 'Ω', kohm: 'kΩ',
  hz: 'Hz', khz: 'kHz', j: 'J', w: 'W', pa: 'Pa', kpa: 'kPa', rad: 'rad', deg: '°', degc: '°C',
  ms2: 'm/s²', mps: 'm/s',
};

/** Split a header like "length (m)", "length [m]" or "length_m" into label and unit. */
export function splitNameAndUnit(name) {
  const trimmed = String(name).trim();
  let m = trimmed.match(/^(.*?)[\s_]*[([]\s*([^)\]]+?)\s*[)\]]\s*$/);
  if (m && m[1].trim() !== '') return { label: m[1].trim(), unit: m[2].trim() };
  m = trimmed.match(/^(.*?[^_\s])[_\s]+([A-Za-zµΩ°]+\d?)$/);
  if (m) {
    const unit = UNIT_SUFFIXES[m[2].toLowerCase()];
    if (unit) return { label: m[1], unit };
  }
  return { label: trimmed, unit: '' };
}

function decodeIssues(text) {
  if (text.includes('\u0000') || text.startsWith('PK\u0003\u0004')) {
    return new CsvError(
      'not-text',
      "This file isn't plain-text CSV (it may be an Excel .xlsx or .numbers file). In your spreadsheet app choose File → Save As / Download → CSV, then import that file."
    );
  }
  return null;
}

/**
 * Parse CSV text into a table.
 * Throws CsvError with a user-facing message for anything that can't become a table.
 */
export function parseCsv(input) {
  if (typeof input !== 'string') throw new CsvError('not-text', 'Expected text.');
  if (input.length > LIMITS.maxBytes) {
    throw new CsvError('too-large', `This file is larger than ${LIMITS.maxBytes / 1024 / 1024} MB. FitLedger is meant for lab-sized datasets.`);
  }
  const issue = decodeIssues(input);
  if (issue) throw issue;
  const text = input.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (text.trim() === '') throw new CsvError('empty', 'The file is empty.');

  const delimiter = detectDelimiter(text);
  if (!delimiter) {
    throw new CsvError(
      'one-column',
      'Only one column was found. FitLedger needs at least two columns (x and y) separated by commas, semicolons, or tabs.'
    );
  }
  const { rows: rawRows, unterminatedQuote } = tokenize(text, delimiter);
  const rows = rawRows.filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (rows.length === 0) throw new CsvError('empty', 'The file has no data.');

  // Decimal separator: only ambiguous when the delimiter isn't a comma.
  let decimal = '.';
  const warnings = [];
  if (delimiter !== ',') {
    let commaCells = 0;
    let dotCells = 0;
    for (const r of rows.slice(0, 200)) {
      for (const c of r.cells) {
        const s = c.trim();
        if (COMMA_DECIMAL.test(s)) commaCells++;
        else if (DOT_DECIMAL.test(s)) dotCells++;
      }
    }
    if (commaCells > dotCells) decimal = ',';
    if (commaCells > 0 && dotCells > 0) {
      warnings.push(
        `Some numbers use a decimal comma and some a decimal point. Treating "${decimal}" as the decimal mark; check the values below.`
      );
    }
  }

  // Header: the first row is a header if most of its non-empty cells are not numbers.
  const first = rows[0].cells;
  const nonEmpty = first.filter((c) => c.trim() !== '');
  const nonNumeric = nonEmpty.filter((c) => Number.isNaN(parseNumber(c, decimal)));
  const hasHeader = nonEmpty.length > 0 && nonNumeric.length >= Math.ceil(nonEmpty.length / 2);
  const dataRows = hasHeader ? rows.slice(1) : rows;
  if (dataRows.length === 0) throw new CsvError('no-data', 'The file has a header row but no data rows.');
  if (dataRows.length > LIMITS.maxRows) {
    throw new CsvError('too-many-rows', `This file has ${dataRows.length.toLocaleString()} rows; the limit is ${LIMITS.maxRows.toLocaleString()}.`);
  }

  const width = Math.max(first.length, ...dataRows.map((r) => r.cells.length));
  if (width < 2) throw new CsvError('one-column', 'Only one column was found. FitLedger needs at least two columns (x and y).');
  if (width > LIMITS.maxColumns) throw new CsvError('too-many-columns', `This file has ${width} columns; the limit is ${LIMITS.maxColumns}.`);

  const seen = new Map();
  const headers = [];
  for (let c = 0; c < width; c++) {
    let name = hasHeader ? (first[c] ?? '').trim() : '';
    if (name === '') name = `Column ${c + 1}`;
    const count = seen.get(name) || 0;
    seen.set(name, count + 1);
    headers.push(count ? `${name} (${count + 1})` : name);
  }

  const ragged = dataRows.filter((r) => r.cells.length !== first.length).map((r) => r.line);
  if (ragged.length) {
    warnings.push(
      `${ragged.length} row${ragged.length > 1 ? 's have' : ' has'} a different number of cells than the header (line${ragged.length > 1 ? 's' : ''} ${ragged.slice(0, 5).join(', ')}${ragged.length > 5 ? ', …' : ''}). Missing cells are treated as empty.`
    );
  }
  if (unterminatedQuote) warnings.push('A quotation mark is never closed, so the end of the file may be read as one cell.');

  const seenRows = new Map();
  const duplicates = [];
  for (const r of dataRows) {
    const key = r.cells.map((c) => c.trim()).join('\u0001');
    if (seenRows.has(key)) duplicates.push([seenRows.get(key), r.line]);
    else seenRows.set(key, r.line);
  }
  if (duplicates.length) {
    const list = duplicates.slice(0, 4).map(([a, b]) => `${b} repeats ${a}`).join('; ');
    warnings.push(
      `${duplicates.length} row${duplicates.length > 1 ? 's are' : ' is'} an exact copy of an earlier row (line ${list}${duplicates.length > 4 ? '; …' : ''}). They are kept. Check that nothing was pasted twice.`
    );
  }

  return {
    delimiter,
    delimiterName: DELIMITER_NAMES[delimiter],
    decimal,
    hasHeader,
    headers,
    rows: dataRows.map((r) => ({ line: r.line, cells: Array.from({ length: width }, (_, c) => r.cells[c] ?? '') })),
    warnings,
    duplicates,
  };
}

/** Summarize each column: how many cells are numbers, missing, or text. */
export function profileColumns(table) {
  return table.headers.map((name, c) => {
    let numeric = 0;
    let missing = 0;
    let text = 0;
    const values = [];
    for (const r of table.rows) {
      const v = parseNumber(r.cells[c], table.decimal);
      if (v === null) missing++;
      else if (Number.isNaN(v)) text++;
      else {
        numeric++;
        values.push(v);
      }
    }
    const integerSequence =
      values.length === table.rows.length && values.every((v, i) => Number.isInteger(v) && (i === 0 || v > values[i - 1]));
    return { index: c, name, ...splitNameAndUnit(name), numeric, missing, text, integerSequence };
  });
}

const LABEL_NAMES = /^(run|trial|id|#|no\.?|number|sample|measurement|reading|row|obs|observation)(\s*(#|no\.?|number))?$/i;

/** Pick sensible default columns: label, x, y and an optional uncertainty column. */
export function suggestMapping(table) {
  const profile = profileColumns(table);
  const label =
    profile.find((p) => LABEL_NAMES.test(p.label)) ??
    profile.find((p) => p.text > 0 && p.numeric === 0) ??
    null;
  const isSigma = (p) => /(^|[\s_(])(sigma|σ|unc|uncert|uncertainty|err|error|delta|±|u_|dy)/i.test(p.name);
  const numericCols = profile.filter((p) => p !== label && p.numeric > 0 && p.numeric >= p.text && !p.integerSequence);
  const fallbackCols = profile.filter((p) => p !== label && p.numeric > 0);
  const pool = numericCols.length >= 2 ? numericCols : fallbackCols;
  const nonSigma = pool.filter((p) => !isSigma(p));
  const x = nonSigma[0] ?? pool[0] ?? null;
  const y = nonSigma.find((p) => p !== x && !/^t\d+/i.test(p.label)) ?? nonSigma.find((p) => p !== x) ?? pool.find((p) => p !== x) ?? null;
  const sigma = pool.find((p) => isSigma(p) && p !== x && p !== y) ?? null;
  return {
    labelCol: label ? label.index : null,
    xCol: x ? x.index : null,
    yCol: y ? y.index : null,
    sigmaCol: sigma ? sigma.index : null,
    xUnit: x ? x.unit : '',
    yUnit: y ? y.unit : '',
    profile,
  };
}
