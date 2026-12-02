# How FitLedger was tested

Every number below was produced by a script in this repository. Each section says what the check establishes and what it does not.
The simulation and numerical fixtures use synthetic data with fixed seeds. E9 uses real, published classroom measurements. The checks assess software behavior and calculation accuracy. They do not measure student or teacher usability.

| Check | Establishes | Command |
|---|---|---|
| E1. Hand calculation | The fit formulas match a calculation done by hand | `npm test` (first test) |
| E2. Exact arithmetic | Every computed quantity matches an exact rational-number calculation | `node scripts/dump-diagnostics.mjs > verify/cases.json && python3 verify/exact_check.py` |
| E3. Independent library | The same quantities match statsmodels / scipy | `.venv-verify/bin/python verify/statsmodels_check.py` |
| E4. Leave-one-out identity | The closed-form "without this point" results equal a brute-force refit | `npm test` |
| E5. Known-answer examples | The bundled examples recover the true value and find the planted error | below |
| E6. Detection study | How often the flag finds a planted error, how often it fires on clean data, and what "drop the farthest point" does | `node scripts/eval-detection.mjs` |
| E7. Input and edge cases | Malformed, missing, duplicate, empty and undefined inputs give clear messages without losing work | `npm test` and browser checks |
| E8. Deployed site | The public URL serves the tested commit and the judge workflow works there | `node scripts/check-live.mjs` |
| E9. Measured classroom data | Real CSV readings import and the all-run and leave-one-out slopes match a separate calculation | `node scripts/verify-measured-pendulum.mjs` |

E1, E2 and E4 run automatically on every push in GitHub Actions (`.github/workflows/pages.yml`). The site deploys only if they pass.

---

## E1. Hand calculation

Data: x = 1, 2, 3, 4, 5 and y = 2.0, 4.1, 5.9, 8.2, 9.8.

| Step | By hand | FitLedger |
|---|---|---|
| x̄, ȳ | 3, 6 | same |
| Sxx = Σ(x − x̄)² | 10 | same |
| Sxy = Σ(x − x̄)(y − ȳ) | 8 + 1.9 + 0 + 2.2 + 7.6 = 19.7 | same |
| slope = Sxy / Sxx | 1.97 | 1.97 |
| intercept = ȳ − slope·x̄ | 0.09 | 0.09 |
| residuals | −0.06, 0.07, −0.10, 0.23, −0.14 | same |
| SSE | 0.091 | 0.091 |
| SE(slope) = √(SSE / 3 / Sxx) | 0.05508 | 0.05508 |
| SE(intercept) = √(SSE/3 · (1/5 + 9/10)) | 0.18267 | 0.18267 |

Test tolerance: relative error < 10⁻¹².

## E2. Exact rational arithmetic (Python standard library only)

`verify/exact_check.py` converts every input float to the exact fraction it represents (`fractions.Fraction`). It then recomputes the following with no rounding at all:
- slope, intercept and SSE;
- standard errors;
- leverage;
- squared internally and externally studentized residuals;
- Cook's distance;
- the change in slope when each point is removed.

It shares no code with the JavaScript.

**Datasets:** 34 in total, with 782 points:
- the hand example and the three bundled examples;
- 30 random datasets with 4–40 points;
- variants that are unweighted, absolute-weighted and relative-weighted;
- x scaled by 10⁻⁶ and 10⁶, or offset by 10⁶;
- datasets with a planted outlier.

Errors are measured relative to max(|exact value|, typical size of that quantity in the dataset). A point lying exactly on the line has a true residual of 0, so a pure relative error would be meaningless there.

| Quantity | Worst error |
|---|---|
| slope | 1.7 × 10⁻¹⁶ |
| intercept | 6.5 × 10⁻¹⁴ |
| SSE, SE(slope), SE(intercept) | ≤ 2.1 × 10⁻¹⁵ |
| leverage | 1.1 × 10⁻¹¹ (x offset 10⁶) |
| studentized residuals², Cook's D | ≤ 9.4 × 10⁻¹¹ (x offset 10⁶) |
| slope change if removed | 2.0 × 10⁻¹⁰ (x offset 10⁶) |

The larger errors appear only when x has an offset of 10⁶. That is the limit of float64 input itself.

A bug this check caught: the first version computed residuals as y − (a + bx), which lost about 8 digits when x ≈ 10⁶. Residuals now use centered values with a corrected two-pass mean.

## E3. Independent library (statsmodels 0.15.0, numpy 2.4.6, scipy 1.17.1)

Same 34 datasets. statsmodels has no influence diagnostics for weighted fits, so weighted cases use the standard equivalence: an ordinary fit on √w-scaled rows.

| Quantity | Worst relative error |
|---|---|
| slope, intercept, their SEs | ≤ 2.8 × 10⁻¹¹ |
| leverage | 8.6 × 10⁻¹¹ |
| studentized residuals (internal, external), Cook's D | ≤ 2.3 × 10⁻⁹ |
| two-sided t p-values (vs `scipy.stats.t.sf`) | 1.8 × 10⁻⁹ |
| DFBETAS (slope) | 1.6 × 10⁻⁹ |
| curvature F-test p-value | 1.2 × 10⁻⁸ |

## E4. Leave-one-out identity

FitLedger ranks points using closed-form deletion formulas instead of refitting n times. The unit tests check, for 50 random unweighted and weighted datasets and for relative weights, that the closed-form slope and intercept without each point equal a brute-force refit (relative error < 10⁻⁹).
They also check that the externally studentized residual equals the t-statistic of the point's deleted-fit prediction error.

## E5. Known-answer examples

Generated by `scripts/generate-examples.mjs` (seed 20261205). The answer key is `site/examples/answer-key.json`.
Pendulum: 8 lengths × 3 trials, true g = 9.81 m/s², stopwatch scatter σ = 0.10 s on each 10-swing time.
The planted file is identical to the clean one except run 20, where only 9 swings were timed but recorded as 10.

| Dataset | All points | Flagged | Without the top point |
|---|---|---|---|
| `pendulum-clean.csv` | g = 9.801 ± 0.063 m/s² | none | (most influential: run 3) 9.760 ± 0.062 |
| `pendulum-planted.csv` | g = 10.11 ± 0.24 m/s² | run 20 only (t = −16.2, Bonferroni p = 6 × 10⁻¹²) | **g = 9.808 ± 0.066 m/s²** |
| `ohms-law-warming.csv` | R = 48.92 ± 0.18 Ω (true cool R = 47 Ω) | none | curvature check p = 6 × 10⁻⁹ |

What this shows:
- One miscounted run moves g by about 0.30 m/s² and makes its uncertainty 3.7 times larger.
- The inflated uncertainty hides the problem: 10.11 ± 0.24 is only 1.2 standard errors from 9.81.
- In the Ohm's-law example no single point is wrong. The model is. The app's curvature warning, not the outlier flag, is the right signal there.

## E6. Detection study: `scripts/eval-detection.mjs`

4,000 simulated pendulum labs per condition (fixed seeds; runs in about 2 seconds).
- **Baseline:** what a student does with a spreadsheet. Draw an ordinary trendline, then drop the point farthest from it.
- **FitLedger default:** the transform-weighted fit, with the Bonferroni-corrected flag at the 5% level.

Full output: `docs/evaluation-output.txt`; raw numbers: `docs/evaluation-results.json`.

### Clean data (no recording errors)

| Measure | Result |
|---|---|
| Datasets where FitLedger flags any point (false alarm) | **5.6%** |
| Same test without the transform weighting (the first version) | 10.9% |
| "Farthest point from the trendline" picks a point on every dataset | 100% (by definition) |
| ±1 SE interval covers the true g: spreadsheet, all points | 65.9% (theory: about 68%) |
| ±1 SE interval covers the true g: spreadsheet after dropping the farthest point | **57.4%** |
| ±1 SE interval covers the true g: FitLedger, excluding flagged points only | 65.2% |
| Reported uncertainty after dropping the farthest point, relative to all points | × 0.90 |
| The farthest point is also the point that changes g most | **41.1%** |

Dropping the farthest point "because it looks off" makes the reported uncertainty about 10% too small, so the result is overconfident.
The farthest point is not even the most influential one most of the time.

### One planted error

Run 11 sits in the middle (L = 0.5 m) and run 23 at the edge (L = 0.9 m). An offset of 0.2 s on a 10-swing time is twice the stopwatch scatter.

| Planted error | Position | Flag finds it | Another point flagged | Ranked #1 by t | Farthest from trendline | ±1 SE covers g, all points | ±1 SE covers g, excluding flagged |
|---|---|---|---|---|---|---|---|
| ±0.2 s | middle | 9.6% | 2.4% | 41.7% | 36.3% | 71.1% | 69.2% |
| ±0.2 s | edge | 8.2% | 2.6% | 36.5% | 48.3% | 63.6% | 62.3% |
| ±0.3 s | middle | 32.1% | 0.8% | 75.2% | 69.2% | 74.7% | 70.1% |
| ±0.3 s | edge | 27.8% | 1.4% | 70.1% | 78.8% | 57.5% | 57.9% |
| ±0.5 s | middle | 89.0% | 0.0% | 99.4% | 98.4% | 82.8% | 67.4% |
| ±0.5 s | edge | 86.8% | 0.3% | 98.5% | 99.1% | 46.0% | 64.7% |
| ±1.0 s | middle | 100.0% | 0.0% | 100.0% | 100.0% | 95.9% | 68.6% |
| ±1.0 s | edge | 100.0% | 0.0% | 100.0% | 100.0% | 23.6% | 67.3% |
| miscount (9 swings) | middle | 100.0% | 0.0% | 100.0% | 100.0% | 99.1% | 66.5% |
| miscount (9 swings) | edge | 100.0% | 0.0% | 100.0% | 100.0% | **1.2%** | **67.3%** |

**What this shows:**
- Errors of 5 or more times the stopwatch scatter are flagged 87–100% of the time, with almost no wrong flags.
- Excluding only flagged points brings coverage back to about 65–70% in every condition. With a miscount at the edge, coverage is 1.2% when every point is kept.
- An error at the edge biases g. An error in the middle mostly inflates the uncertainty (coverage 99%: honest, but imprecise).

**What it does not show:**
- Small slips (2–3 × the normal scatter) are usually *not* flagged. They are statistically indistinguishable from ordinary noise in a 24-run lab. Only lab notes can catch those.
- Ranking points by the outlier statistic finds the planted run about as often as eyeballing the farthest point, so the ranking is not where the value lies.
  The value is in the controlled flag, which is quiet on clean data, and in the exact "what changes without it" comparison. The record keeps the decision honest.

### Design decision this study forced

The first version used an unweighted fit and claimed a false-flag rate of "at most 1 in 20". The study measured 10.9%.
Squaring a period makes its scatter grow with the period, which breaks the equal-scatter assumption behind the 5% guarantee.
FitLedger now weights transformed data for equal scatter in what was recorded (w = 1/f′(y)², relative weights, uncertainty still from the scatter). The measured rate fell to 5.6%. The help text quotes the measured number.

## E7. Input and edge cases

Unit tests (`tests/csv.test.mjs`, `tests/dataset.test.mjs`, `tests/fit.test.mjs`; 32 tests) and a browser run against the local build. Each case, and what the app does:

| Input | Behavior |
|---|---|
| Empty file / whitespace only | "The file is empty." Previous data kept |
| Header row only | "The file has a header row but no data rows." Previous data kept |
| One column | Explains that two columns are needed. Previous data kept |
| `.xlsx` / binary file | Explains how to save as CSV. Previous data kept |
| Semicolons + decimal commas (Turkish/European Excel) | Read correctly. Gives the same g as the comma version |
| Windows-1254 (Turkish ANSI) encoding | Decoded, with "ı", "ş" and "ü" intact. The banner says so |
| Missing cells, "n/a", text in numeric cells | Row skipped with a per-row reason. Shown as "4 of 7 points used" |
| Exact duplicate rows | Warning naming the lines. Rows kept |
| All x equal | "Every usable point has the same x value, so a slope cannot be computed." |
| 2 points | Line shown. Explains there is no uncertainty without a third point |
| 3 points | Fit with uncertainty. Explains the outlier test needs 4 points |
| Removing a point leaves all x equal | "Without this point the slope cannot be computed." |
| Points exactly on a line | Zero scatter, no flags, no division by zero |
| One point off an otherwise exact line | t = ∞, flagged |
| Exclude without a reason | Refused: "Write the experimental reason before excluding…" |
| Export: original data | Byte-for-byte identical to the imported file (checked by comparing bytes) |

## E8. Deployed site

`node scripts/check-live.mjs [url]` starts Google Chrome with a new, empty profile (no cookies, no cache) and uses the public site the way a judge would. It checks the following, then prints the commit it verified:
- the page shows the deployed commit;
- the example loads with the expected result and the flagged point is compared;
- the reference stays hidden until a decision, then appears;
- all three exports work, and the original is byte-for-byte identical;
- a spreadsheet upload is refused without losing work;
- a semicolon/decimal-comma CSV imports correctly;
- the page fits a 375 px phone screen;
- there are no JavaScript errors.

`--screenshots docs/screenshots` saves the screenshots used in the README.

## E9. Measured classroom data

The GEOL 333/714 class recorded 125 stopwatch measurements on September 9, 2026. At each of five stations, students timed ten swings five times at each of five lengths. The repository contains the original CSV as a verification fixture. The browser example copies the 25 station A measurements and adds run labels. Each station is analyzed separately because the apparatus and timing process can differ between stations.

Run `node scripts/verify-measured-pendulum.mjs` to reproduce the table. The script compares FitLedger against an independent raw-sum weighted regression for the all-run fit and the fit without the most influential run at each station. Both slopes agree to an absolute tolerance of 10⁻¹¹ at all five stations.

| Station | Runs | g ± 1 SE (m/s²) | Flagged runs | Most influential run | g without that run (m/s²) |
|---|---:|---:|---:|---:|---:|
| A | 25 | 9.892 ± 0.099 | A13 | A24 | 9.828 ± 0.093 |
| B | 25 | 9.478 ± 0.087 | None | B20 | 9.442 ± 0.082 |
| C | 25 | 10.46 ± 0.18 | None | C19 | 10.50 ± 0.18 |
| D | 25 | 9.77 ± 0.22 | None | D24 | 9.66 ± 0.21 |
| E | 25 | 9.11 ± 0.23 | None | E01 | 8.96 ± 0.20 |

Station A is useful for teaching because A13 is flagged for its residual, while A24 changes the estimate most. The source supplies no verified mistake label for those runs. The table keeps every reading in the main results, and the final column is a sensitivity comparison. The standard errors reflect scatter around each station's fitted line. They do not capture systematic differences in length or timing across stations.

[Classroom CSV](https://github.com/soule-geophysics/geol-333-714/blob/7ec970ef42f09a39e3477b007d61b8407a9f5967/data/pendulum_inclass.csv) · [Provenance and redistribution terms](https://github.com/soule-geophysics/geol-333-714/blob/7ec970ef42f09a39e3477b007d61b8407a9f5967/data/pendulum_inclass_PROVENANCE.md)
