# FitLedger comparison record

Generated 2 Dec 2026, 17:59 (2026-12-02T14:59:45.324Z) by FitLedger commit d01a5ff.
https://github.com/cagandemircioglu2010-hash/fitledger/commit/d01a5ff0082515c14cbd0b9c5b5a03a2f3b2c3f4

## Imported data

- File: `pendulum-planted.csv` (bundled example), 468 bytes
- SHA-256 of the exact bytes: `2ee176dee0e147352c96d7223bdb88270da1ebc6b18a7fd8040153521a3caacb`
- **Synthetic data.** 24 simulated pendulum runs (8 lengths × 3 trials) with a known true g. One run contains a planted recording error. Answer key: True g = 9.81 m/s². The planted error is run 20: only 9 swings were timed, but the time was recorded as 10 swings, so its period is 10% short.
- Read as comma-separated values with a decimal point.
- Columns: x = length [m], y = period² [s²].
- Rows used: 24 of 24.
- FitLedger never changes the imported data. Every comparison below is computed on a copy.

## Fit with all points

- Slope: 3.905 ± 0.094 s²/m
- Intercept: 0.035 ± 0.046 s²
- g: 10.11 ± 0.24 m/s²
- Points: 24; R² = 0.9875
- Because period is squared before fitting, equal scatter in the recorded values becomes unequal scatter on the plot. Each point is weighted to undo that, and ± is one standard error estimated from the scatter around the line.
- Model check: no clear sign of curvature (p = 0.92).

## Points flagged to inspect

- run 20 (line 21)
  - Sits 16.2 standard errors below the line fitted to the other points. If nothing had gone wrong, a gap this large would appear by chance in less than 1 in a billion datasets of 24 points (Bonferroni-corrected outlier test).
  - Removing it changes the result more than removing any other point would (the slope moves by 1.29 standard errors).

A flag is a reason to look at a measurement again, not a reason to delete it.

## Comparison: with and without run 20

| | With run 20 (24 points) | Without run 20 (23 points) |
|---|---|---|
| g | 10.11 ± 0.24 m/s² | 9.808 ± 0.066 m/s² |
| slope | 3.905 ± 0.094 s²/m | 4.025 ± 0.027 s²/m |
| intercept | 0.035 ± 0.046 s² | -0.001 ± 0.013 s² |

Point run 20 as recorded (line 21): x = 0.8, y = 1.62.

## Student's decisions

- run 20: **excluded from the final result** (recorded 2 Dec 2026, 17:59)
  - Reason, in the student's words: "Lab notebook: lost count on run 20; probably timed 9 swings."

**Final result:** g = 9.808 ± 0.066 m/s² from 23 points (excluded: run 20).

## Reference value

Reference g = 9.81 m/s²; shown to the student only after their first decision (2 Dec 2026, 17:59).

## What this record does not show

- Statistics can show that a point is unusual. They cannot show that it is wrong. Only evidence from the experiment can justify excluding a measurement.
- The fit assumes a straight line, x values without significant error, and independent y errors.
