// Simulated school-lab measurements with known answers.
// Used to generate the bundled examples and to run the detection evaluation.

export function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rand) {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const round = (v, d) => Number(v.toFixed(d));

export const PENDULUM_LENGTHS = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

/**
 * A simple-pendulum lab: for each length, time 10 swings with a hand stopwatch, 3 trials.
 * Stopwatch reaction error on the 10-swing time: sigma = 0.10 s (so 0.01 s on one period).
 * plant: null | { run, type: 'miscount' } (9 swings timed but recorded as 10)
 *              | { run, type: 'offset', seconds } (stopwatch started/stopped late by `seconds`)
 */
export function pendulumRuns({ seed, g = 9.81, lengths = PENDULUM_LENGTHS, trials = 3, sigmaT10 = 0.1, plant = null }) {
  const rand = mulberry32(seed);
  const rows = [];
  let run = 0;
  for (const L of lengths) {
    for (let k = 0; k < trials; k++) {
      run++;
      const T = 2 * Math.PI * Math.sqrt(L / g);
      const noise = sigmaT10 * gaussian(rand);
      let swings = 10;
      let offset = 0;
      if (plant && plant.run === run) {
        if (plant.type === 'miscount') swings = 9;
        if (plant.type === 'offset') offset = plant.seconds;
      }
      const t10 = round(swings * T + noise + offset, 2);
      rows.push({ run, length_m: round(L, 3), t10_s: t10, period_s: round(t10 / 10, 4) });
    }
  }
  return rows;
}

/**
 * Ohm's-law lab on a 47 Ω, 1/4-W resistor driven up to 100 mA: it warms up, so its
 * resistance rises about 4% at the top current (R = R0 (1 + beta (I/Imax)^2)).
 * Nothing is recorded wrongly; the straight-line model is what fails at high current.
 */
export function ohmsLawReadings({ seed, R0 = 47, beta = 0.04, currents = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100], trials = 2, sigmaV = 0.01 }) {
  const rand = mulberry32(seed);
  const rows = [];
  let reading = 0;
  for (const I of currents) {
    for (let k = 0; k < trials; k++) {
      reading++;
      const R = R0 * (1 + beta * (I / 100) ** 2);
      const V = (I / 1000) * R + sigmaV * gaussian(rand);
      rows.push({ reading, current_mA: I, voltage_V: round(V, 3) });
    }
  }
  return rows;
}

export function toCsv(rows, delimiter = ',', decimalComma = false) {
  const cols = Object.keys(rows[0]);
  const fmt = (v) => (decimalComma && typeof v === 'number' ? String(v).replace('.', ',') : String(v));
  return [cols.join(delimiter), ...rows.map((r) => cols.map((c) => fmt(r[c])).join(delimiter))].join('\n') + '\n';
}
