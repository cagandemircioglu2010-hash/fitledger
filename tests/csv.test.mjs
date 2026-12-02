import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseNumber, splitNameAndUnit, suggestMapping, CsvError } from '../site/js/csv.js';

const throwsCode = (fn, code) =>
  assert.throws(fn, (e) => e instanceof CsvError && e.code === code, `expected CsvError ${code}`);

test('comma CSV with header', () => {
  const t = parseCsv('run,length_m,period_s\n1,0.20,0.897\n2,0.30,1.099\n');
  assert.equal(t.delimiter, ',');
  assert.equal(t.decimal, '.');
  assert.equal(t.hasHeader, true);
  assert.deepEqual(t.headers, ['run', 'length_m', 'period_s']);
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[1].line, 3);
});

test('Turkish/European Excel export: semicolons and decimal commas', () => {
  const t = parseCsv('uzunluk (m);periyot (s)\n0,20;0,897\n0,30;1,099\n0,40;1,269\n');
  assert.equal(t.delimiter, ';');
  assert.equal(t.decimal, ',');
  assert.equal(parseNumber(t.rows[0].cells[1], t.decimal), 0.897);
  assert.deepEqual(splitNameAndUnit(t.headers[0]), { label: 'uzunluk', unit: 'm' });
});

test('tab-separated, BOM and Windows line endings', () => {
  const t = parseCsv('﻿x\ty\r\n1\t2\r\n3\t4\r\n');
  assert.equal(t.delimiter, '\t');
  assert.deepEqual(t.headers, ['x', 'y']);
  assert.equal(t.rows.length, 2);
});

test('quoted fields and blank lines', () => {
  const t = parseCsv('"label, with comma",x,y\n"a",1,2\n\n"b ""quoted""",3,4\n');
  assert.equal(t.headers[0], 'label, with comma');
  assert.equal(t.rows[1].cells[0], 'b "quoted"');
  assert.equal(t.rows.length, 2);
});

test('no header row gets generated names', () => {
  const t = parseCsv('1,2\n3,4\n5,6\n');
  assert.equal(t.hasHeader, false);
  assert.deepEqual(t.headers, ['Column 1', 'Column 2']);
  assert.equal(t.rows.length, 3);
});

test('duplicates and ragged rows produce warnings, not errors', () => {
  const t = parseCsv('x,y\n1,2\n1,2\n3\n');
  assert.equal(t.duplicates.length, 1);
  assert.ok(t.warnings.some((w) => /exact copy/.test(w)));
  assert.ok(t.warnings.some((w) => /different number of cells/.test(w)));
  assert.equal(t.rows[2].cells[1], '');
});

test('unusable files raise clear errors', () => {
  throwsCode(() => parseCsv(''), 'empty');
  throwsCode(() => parseCsv('   \n \n'), 'empty');
  throwsCode(() => parseCsv('x,y\n'), 'no-data');
  throwsCode(() => parseCsv('just one column\n1\n2\n'), 'one-column');
  throwsCode(() => parseCsv('PK\u0003\u0004binary\u0000stuff'), 'not-text');
  throwsCode(() => parseCsv('x,y\n' + 'a'.repeat(6 * 1024 * 1024)), 'too-large');
});

test('number parsing', () => {
  assert.equal(parseNumber('1.234,5', ','), 1234.5);
  assert.equal(parseNumber('9,81', ','), 9.81);
  assert.equal(parseNumber('0.5', ','), 0.5);
  assert.equal(parseNumber('1,234.5', '.'), 1234.5);
  assert.equal(parseNumber('−3.2'), -3.2);
  assert.equal(parseNumber('1e-3'), 0.001);
  assert.equal(parseNumber(' 7 '), 7);
  assert.equal(parseNumber(''), null);
  assert.equal(parseNumber('n/a'), null);
  assert.ok(Number.isNaN(parseNumber('abc')));
  assert.ok(Number.isNaN(parseNumber('0.5 m')));
  assert.ok(Number.isNaN(parseNumber('1.2.3')));
  assert.ok(Number.isNaN(parseNumber('1e999')));
});

test('header units', () => {
  assert.deepEqual(splitNameAndUnit('length (m)'), { label: 'length', unit: 'm' });
  assert.deepEqual(splitNameAndUnit('Current [mA]'), { label: 'Current', unit: 'mA' });
  assert.deepEqual(splitNameAndUnit('voltage_V'), { label: 'voltage', unit: 'V' });
  assert.deepEqual(splitNameAndUnit('period_s'), { label: 'period', unit: 's' });
  assert.deepEqual(splitNameAndUnit('temperature'), { label: 'temperature', unit: '' });
});

test('column suggestions pick label, x and y sensibly', () => {
  const t = parseCsv('run,length_m,t10_s,period_s\n1,0.2,8.97,0.897\n2,0.3,10.99,1.099\n3,0.4,12.69,1.269\n');
  const m = suggestMapping(t);
  assert.equal(t.headers[m.labelCol], 'run');
  assert.equal(t.headers[m.xCol], 'length_m');
  assert.equal(t.headers[m.yCol], 'period_s');
  assert.equal(m.xUnit, 'm');
  assert.equal(m.yUnit, 's');
});
