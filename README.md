# FitLedger

**See which lab measurement moves your fitted result, compare the fit with and without it, and keep a record of what you decided and why.**

**Live demo:** https://cagandemircioglu2010-hash.github.io/fitledger/
No sign-in and no API key. Your data never leaves the browser.

**Demo video (2:41):** https://cagandemircioglu2010-hash.github.io/fitledger/demo/ (plays in the browser). The file is in [site/demo/](site/demo/), with [captions](site/demo/fitledger-demo-captions.srt).
It is a recorded walkthrough of the live site. The narration uses an open-source text-to-speech voice (Kokoro-82M).

![FitLedger with the pendulum example: run 20 is flagged, and the comparison shows g = 10.11 ± 0.24 m/s² with it and 9.808 ± 0.066 m/s² without it](docs/screenshots/desktop-first-screen.png)

## The problem

A student fits a straight line to a pendulum lab (period² against length) and gets g = 10.1 m/s². One run "looks off".
In a spreadsheet the easy move is to delete that row and refit until the number looks right. That loses the original data, keeps no record, and quietly biases the result.
Lab guidance says the opposite: keep the point, show the result with and without it, and exclude it only for a reason from the experiment itself.
Today that means a lot of manual work, so it rarely happens.

## Try it in under a minute

1. Open the link. A synthetic pendulum lab with a planted recording error is already loaded.
2. Run 20 is flagged, with a concrete reason: it sits 16 standard errors below the line fitted to the other points.
3. The comparison is already open:
   - with run 20: g = 10.11 ± 0.24 m/s²
   - without run 20: **g = 9.808 ± 0.066 m/s²**
4. Choose *Exclude*, type a reason ("counted only 9 swings"), and press *Record decision*.
   The hidden reference value (9.81) and the answer key appear only now.
5. Open **Decision history** to see the original choice and its timestamp. Any change or undo stays in the history with its reference-reveal status.
6. Export the chart (PNG), the record (Markdown), or the original file, byte-for-byte unchanged. See an [example record](docs/example-record.md) and an [exported chart](docs/screenshots/exported-chart.png).

You can also import your own CSV (or paste from a spreadsheet). Comma, semicolon or tab separators and Turkish/European decimal commas all work.

## The workflow compared with a basic spreadsheet trendline

| | Spreadsheet trendline | FitLedger |
|---|---|---|
| Which point changes my result most? | Guess by eye | Exact change in the result for every point, ranked |
| Is this point unusual or just noise? | Guess by eye | Outlier test corrected for checking every point (5.6% false alarms on clean data) |
| Compare with and without a point | Copy the sheet, delete a row, refit | One click, side by side, with uncertainties |
| Original data | Edited in place | Never modified; exported byte-for-byte |
| Record of the decision | Manual notes | Markdown record with a SHA-256 fingerprint, the comparison, and timestamped decisions and reasons |
| Reference comparison | Separate setup | Bundled answers appear after a decision, and later changes are labeled |

## What the evaluation found

The numerical cross-check and detection simulation use synthetic data with known answers. The measured-data check uses classroom stopwatch readings. See [docs/EVALUATION.md](docs/EVALUATION.md) for methods and limits.
- **The maths is right.** Every fitted quantity matches exact rational arithmetic to within 2 × 10⁻¹⁰, and statsmodels/scipy to within 1.2 × 10⁻⁸. The test set has 34 datasets and 782 points, including weighted fits and x offset by 10⁶.
- **Planted errors are found.** A miscounted run (9 swings recorded as 10) was flagged in **100%** of 4,000 simulated labs, and a wrong point was flagged in **0.0%**.
- **Small errors usually aren't.** Errors of 2–3 times the stopwatch scatter were flagged only 8–32% of the time. Statistics cannot separate those from noise.
- **Dropping "the point that looks off" is worse than it seems.** On clean data, removing the point farthest from the trendline:
  - makes the reported uncertainty 10% too small;
  - lowers how often the ±1 SE range contains the true g from 65.9% to 57.4%.

  That farthest point is also the one that changes g most in only 41% of datasets.

**Measured classroom data.** The **Measured pendulum** example loads 25 readings from one of five GEOL 333/714 classroom stations. FitLedger flags run A13 for inspection, while A24 has the largest effect on the estimated gravity. I verified the full and leave-one-out slopes against a separate calculation for all five stations. [Classroom evaluation](docs/EVALUATION.md#e9-measured-classroom-data)

## How it works

- **Fit.** Straight-line least squares with numerically careful sums: Neumaier summation and a corrected two-pass mean.
  - When y is transformed (for example period²), points are weighted so that equal scatter in the recorded value counts equally (w = 1/f′(y)²).
  - With an uncertainty column, weights are 1/σ² and reduced χ² is reported.
- **Influence.** Closed-form leave-one-out formulas give, for every point:
  - leverage;
  - internally and externally studentized residuals;
  - Cook's distance;
  - the exact slope and result without that point.

  There is no refitting; a brute-force refit cross-checks it in the tests.
- **Flags.** Bonferroni-corrected outlier test on the externally studentized residual (Student t; the incomplete beta function is implemented in `stats.js`). Each flag states the number behind it.
- **Model check.** An F-test for curvature warns when a straight line is the wrong model, as in the Ohm's-law example, where the resistor warms up. There, the "unusual" points are real physics, not mistakes.
- **Decision history.** Bundled reference values appear after the first decision. The record preserves the original choice, later updates, and undos, with their relation to the reveal. Imported-file history can be restored in the same browser using the file fingerprint.

## Architecture

Static site with no build step and no runtime dependencies. Everything runs in the browser.

```
site/
  index.html, css/styles.css, favicon.svg
  js/stats.js      log-gamma, incomplete beta, Student t tail probability
  js/fit.js        least squares, influence diagnostics, outlier test, curvature test
  js/csv.js        CSV reading: delimiters, decimal commas, quotes, BOM, header units
  js/dataset.js    column mapping, transforms, weighting, derived results (g, k, R)
  js/analysis.js   combines the above into what the screen and the record show
  js/chart.js      SVG chart + residual panel, PNG export
  js/record.js     Markdown record and SHA-256 fingerprint
  js/ledger.js     decision history, reveal labels and recovery of prior local saves
  js/app.js        UI state, loading, rendering, events
  examples/        synthetic datasets + answer-key.json
scripts/           example generator, detection evaluation, live-site check, dev server
tests/             Node unit tests (node --test)
verify/            independent checks in Python (exact fractions; statsmodels/scipy)
docs/              evaluation write-up, results, screenshots
```

GitHub Actions (`.github/workflows/pages.yml`) runs the unit tests and the exact-arithmetic check on every push. It then deploys `site/` to GitHub Pages and stamps the commit hash into `version.json`, which the page footer and every exported record show.

## Run it locally

Requires Node 20+ and Python 3.

```bash
git clone https://github.com/cagandemircioglu2010-hash/fitledger.git
cd fitledger
npm run serve      # http://127.0.0.1:8765
```

## Verify it yourself

```bash
npm test                                             # 32 unit tests
node scripts/dump-diagnostics.mjs > verify/cases.json
python3 verify/exact_check.py verify/cases.json      # exact rational arithmetic (stdlib only)
node scripts/eval-detection.mjs                      # detection study, about 2 s
node scripts/verify-measured-pendulum.mjs             # classroom-data cross-check
node scripts/check-live.mjs                          # 18 checks on the live site in a fresh Chrome profile
```

The statsmodels cross-check needs `pip install numpy scipy statsmodels`, then `python verify/statsmodels_check.py verify/cases.json`.
`node scripts/generate-examples.mjs` regenerates the example files exactly.

## Limitations

- Straight lines only. Curves must be linearized with a transform (square, square root, log, reciprocal).
- Uncertainty in x is ignored, and errors in y are assumed independent.
- One point is compared at a time. Decisions can exclude several points, and the final result reflects all of them.
- The outlier flag can't detect errors that are about the size of ordinary scatter. It is a prompt to check lab notes, not a verdict.
- The planted and clean pendulum and resistor examples are simulated. The measured pendulum example uses an open classroom dataset. The measured-data check tests import and calculation. Usability with students or teachers still needs to be measured.
- The interface is in English only.

## Data and credits

- Example datasets are synthetic, generated by `scripts/generate-examples.mjs` with fixed seeds. Their true values are in `site/examples/answer-key.json`.
- The app uses no third-party code or libraries. Verification uses Python's standard library, plus numpy, scipy and statsmodels outside the app.
- The chart colours come from a palette validated for colour-vision deficiency.
- Methods follow standard references:
  - regression influence diagnostics, as in Penn State STAT 501, Lesson 11;
  - blind analysis (Klein & Roodman, *Annu. Rev. Nucl. Part. Sci.* 55, 2005);
  - "compare, then decide" lab practice (Holmes, Wieman & Bonn, *PNAS* 112, 2015).

MIT licence. The measured data are credited separately in the [evaluation](docs/EVALUATION.md#e9-measured-classroom-data).
