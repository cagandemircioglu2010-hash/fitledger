# FitLedger comparison record

Generated 2 Dec 2026, 18:01 (2026-12-02T15:01:30Z) by FitLedger illustrative export.
https://cagandemircioglu2010-hash.github.io/fitledger/

## Imported data

- File: `pendulum-planted.csv` (bundled example), 468 bytes
- SHA-256 of the exact bytes: `2ee176dee0e147352c96d7223bdb88270da1ebc6b18a7fd8040153521a3caacb`
- **Synthetic data.** 24 simulated pendulum runs. This illustrative history shows an exclusion, followed by an amendment to its reason.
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
  - Sits 16.2 standard errors below the line fitted to the other points. Under the straight-line model and its error assumptions, the Bonferroni-adjusted probability bound for a gap at least this large among 24 points is less than 1 in a billion.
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

- run 20: **excluded from the final result** (recorded 2 Dec 2026, 18:01)
  - Reason, in the student's words: "Timing sheet confirms the earlier note that only nine swings were timed."

**Final result:** g = 9.808 ± 0.066 m/s² from 23 points (excluded: run 20).

## Decision history

- 2026-12-02T15:00:00Z · run 20 (line 21) · **Exclude** · Before reference reveal
  - Reason: “Lab notebook: lost count and timed nine swings.”
- 2026-12-02T15:01:00Z · run 20 (line 21) · **Updated decision: Exclude** · After reference reveal
  - Reason: “Timing sheet confirms the earlier note that only nine swings were timed.”

## Reference value

Reference g = 9.81 m/s²; comparison revealed at 2026-12-02T15:00:00Z after recording a decision.

## What this record does not show

- Statistics can show that a point is unusual. They cannot show that it is wrong. Only evidence from the experiment can justify excluding a measurement.
- The fit assumes a straight line, x values without significant error, and independent y errors.
