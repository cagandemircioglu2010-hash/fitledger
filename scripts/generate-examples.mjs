// Regenerate the bundled example datasets (deterministic: fixed seeds).
// Usage: node scripts/generate-examples.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pendulumRuns, ohmsLawReadings, toCsv } from './sim.mjs';

const out = (name) => fileURLToPath(new URL(`../site/examples/${name}`, import.meta.url));

const SEED = 20261205;
const PLANTED_RUN = 20;

const clean = pendulumRuns({ seed: SEED });
const planted = pendulumRuns({ seed: SEED, plant: { run: PLANTED_RUN, type: 'miscount' } });
const ohm = ohmsLawReadings({ seed: SEED + 1 });

writeFileSync(out('pendulum-planted.csv'), toCsv(planted));
writeFileSync(out('pendulum-clean.csv'), toCsv(clean));
writeFileSync(out('ohms-law-warming.csv'), toCsv(ohm));
// Same clean pendulum data, saved the way Turkish-locale Excel saves CSV (for import testing).
writeFileSync(out('pendulum-clean-tr-excel.csv'), toCsv(clean, ';', true));

const differing = clean.filter((r, i) => r.t10_s !== planted[i].t10_s).map((r) => r.run);

const key = {
  generatedBy: 'scripts/generate-examples.mjs',
  seed: SEED,
  datasets: {
    'pendulum-planted.csv': {
      synthetic: true,
      trueValue: { symbol: 'g', value: 9.81, unit: 'm/s²' },
      model: 'T = 2π√(L/g); 8 lengths × 3 trials; stopwatch noise σ = 0.10 s on the 10-swing time',
      plantedIssue: { run: PLANTED_RUN, description: 'Only 9 swings were timed but the time was recorded as 10 swings, so the period is 10% short.' },
      differsFromClean: differing,
    },
    'pendulum-clean.csv': {
      synthetic: true,
      trueValue: { symbol: 'g', value: 9.81, unit: 'm/s²' },
      model: 'Same as pendulum-planted.csv without the planted error.',
      plantedIssue: null,
    },
    'ohms-law-warming.csv': {
      synthetic: true,
      trueValue: { symbol: 'R0', value: 47, unit: 'Ω', note: 'resistance when cool (low current)' },
      model: 'V = I·R0·(1 + 0.04·(I/100 mA)²) + noise σ = 0.01 V. The resistor warms up at high current.',
      plantedIssue: null,
      lesson: 'The high-current points are real physics (heating), not recording errors. Excluding them would hide the effect.',
    },
  },
};
writeFileSync(out('answer-key.json'), JSON.stringify(key, null, 2) + '\n');
console.log('Wrote examples. Planted dataset differs from clean only in runs:', differing.join(', '));
