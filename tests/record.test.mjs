import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../site/js/csv.js';
import { buildDataset } from '../site/js/dataset.js';
import { analyze, compare, finalFit, fmtQuantity, headline, reasonsFor } from '../site/js/analysis.js';
import { buildRecord } from '../site/js/record.js';
import { currentDecisions, decisionHistoryLabel, decisionPhase, phaseLabel, restoreLedger } from '../site/js/ledger.js';

function fixture(csv = 'x,y\n1,4\n2,3\n3,2\n4,14') {
  const dataset = buildDataset(parseCsv(csv), {
    xCol: 0, yCol: 1, xUnit: 'm', yUnit: 's²', yTransform: 'none',
  });
  const analysis = analyze(dataset, 'pendulumG');
  return { dataset, analysis, comparison: compare(analysis, dataset, 3) };
}

function recordContext({ dataset, analysis, comparison }) {
  return {
    dataset, analysis, comparison, decisions: [],
    source: { name: 'measurements.csv', kind: 'file', size: 24, sha256: 'example', delimiterName: 'comma', decimal: '.' },
    final: { ...finalFit(analysis, new Set()), excludedLabels: [] },
    version: { label: 'test', url: 'https://example.com/' }, now: new Date('2026-12-02T10:00:00Z'),
  };
}

test('undefined gravity stays unavailable in the comparison and exported report', () => {
  const ctx = fixture();
  const c = ctx.comparison;
  assert.equal(c.all.slope, 2.9);
  assert.equal(c.without.slope, -1);
  const h = headline(c.without, c.derivedWithout, ctx.analysis.sUnit);
  assert.equal(h.symbol, 'g');
  assert.match(fmtQuantity(h, false), /^Unavailable: The slope must be positive/);
  const md = buildRecord(recordContext(ctx));
  assert.match(md, /^\| g \| .* \| Unavailable: The slope must be positive/m);
  assert.match(md, /^\| slope \| .* \| -1[^|]*s²\/m \|/m);
});

test('a comparison still shows the valid derived value when the full fit has none', () => {
  const ctx = fixture('x,y\n1,2\n2,3\n3,4\n4,-8');
  const md = buildRecord(recordContext(ctx));
  assert.match(md, /^\| g \| Unavailable: The slope must be positive.* \| 39\.48[^|]*m\/s² \|/m);
});

test('outlier copy explains the model assumptions and multiple-point adjustment', () => {
  const { analysis, dataset } = fixture('x,y\n1,2\n2,4\n3,6\n4,24\n5,10');
  const reason = reasonsFor(analysis, dataset, 3).find((r) => r.kind === 'outlier');
  assert.match(reason.text, /straight-line model and its error assumptions/);
  assert.match(reason.text, /Bonferroni-adjusted probability bound/);
});

test('history preserves the original, marks updates and undoes only the active choice', () => {
  const hidden = { value: 9.81, unit: 'm/s²', symbol: 'g', revealedAt: null };
  const time = (seconds) => new Date(Date.UTC(2026, 11, 2, 10, 0, seconds));
  const first = { line: 5, label: 'run 4', status: 'exclude', action: 'record', reason: 'Lab note: stopwatch stopped early.', at: time(0), phase: decisionPhase(hidden) };
  const revealed = { ...hidden, revealedAt: first.at };
  const change = { ...first, status: 'keep', action: 'update', reason: 'The recorded time was confirmed.', at: time(10), phase: decisionPhase(revealed) };
  const undo = { ...change, action: 'undo', reason: '', at: time(20) };
  const saved = JSON.parse(JSON.stringify({ history: [first, change, undo], reference: revealed }));
  const { history, reference } = restoreLedger(saved);
  assert.equal(history.length, 3);
  assert.equal(reference.revealedAt.toISOString(), first.at.toISOString());
  assert.equal(currentDecisions(history.slice(0, 2)).get(5).status, 'keep');
  assert.equal(currentDecisions(history).size, 0);
  assert.equal(decisionPhase({ value: null, revealedAt: first.at }), 'no-reference');

  const md = buildRecord({ ...recordContext(fixture()), decisionHistory: history, reference });
  assert.match(md, /## Decision history/);
  assert.match(md, /2026-12-02T10:00:00Z .*\*\*Exclude\*\* · Before reference reveal/);
  assert.match(md, /Lab note: stopwatch stopped early/);
  assert.match(md, /2026-12-02T10:00:10Z .*\*\*Updated decision: Keep\*\* · After reference reveal/);
  assert.match(md, /2026-12-02T10:00:20Z .*\*\*Undid keep decision\*\* · After reference reveal/);
  assert.ok(md.indexOf('Before reference reveal') < md.indexOf('After reference reveal'));
});

test('earlier saved decisions are kept with an explicit unknown reveal status', () => {
  const { history, reference } = restoreLedger({
    decisions: [[4, { status: 'exclude', reason: 'Lab note', at: '2026-12-02T10:00:00Z', label: 'run 4' }]],
  });
  assert.equal(reference, null);
  assert.equal(currentDecisions(history).get(4).status, 'exclude');
  assert.equal(decisionHistoryLabel(history[0]), 'Imported prior decision: Exclude');
  assert.equal(phaseLabel(history[0].phase), 'Original reveal status unknown');
});
