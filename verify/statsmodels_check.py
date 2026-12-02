"""Cross-check FitLedger against statsmodels / scipy (an independent, widely used library).

Compares: slope, intercept and their standard errors, leverage, internally and
externally studentized residuals, Cook's distance, DFBETAS for the slope, the
two-sided t p-values (scipy.stats.t), and the curvature F-test.

Usage:
    python3 -m venv .venv-verify && .venv-verify/bin/pip install numpy scipy statsmodels
    node scripts/dump-diagnostics.mjs > verify/cases.json
    .venv-verify/bin/python verify/statsmodels_check.py verify/cases.json
"""
import json
import sys

import numpy as np
import statsmodels
import statsmodels.api as sm
from scipy import stats


def rel(a, b):
    """Error relative to max(|b|, RMS of b): values whose true size is ~0 are judged
    against the typical size of that quantity in the dataset, not against 0."""
    a = np.asarray(a, dtype=float)
    b = np.asarray(b, dtype=float)
    both_inf = np.isinf(a) & np.isinf(b) & (np.sign(a) == np.sign(b))
    finite = b[np.isfinite(b)]
    scale = float(np.sqrt(np.mean(finite**2))) if finite.size else 0.0
    d = np.abs(a - b) / np.maximum(np.maximum(np.abs(b), scale), 1e-300)
    d[both_inf] = 0.0
    return float(np.nanmax(d)) if d.size else 0.0


def check(case):
    x = np.array(case["xs"])
    y = np.array(case["ys"])
    X = sm.add_constant(x)
    weighted = case["ws"] is not None
    if weighted:
        # Weighted least squares == ordinary least squares on sqrt(w)-scaled rows.
        # (statsmodels only exposes influence diagnostics on OLS results.)
        sw = np.sqrt(np.array(case["ws"]))
        res = sm.OLS(y * sw, X * sw[:, None]).fit()
        # Absolute sigmas: statsmodels' bse is scaled by the residual variance, so undo that.
        # Relative weights: FitLedger also scales by the residual variance, like statsmodels.
        se = res.bse if case.get("relative") else res.bse / np.sqrt(res.scale)
    else:
        res = sm.OLS(y, X).fit()
        se = res.bse
    infl = res.get_influence()
    n = len(x)
    pts = case["points"]
    out = {
        "slope": rel([case["fit"]["slope"]], [res.params[1]]),
        "intercept": rel([case["fit"]["intercept"]], [res.params[0]]),
        "SE(slope)": rel([case["fit"]["seSlope"]], [se[1]]),
        "SE(intercept)": rel([case["fit"]["seIntercept"]], [se[0]]),
        "leverage": rel([p["leverage"] for p in pts], infl.hat_matrix_diag),
        "studentized (internal)": rel([p["studentized"] for p in pts], infl.resid_studentized_internal),
        "Cook's D": rel([p["cooksD"] for p in pts], infl.cooks_distance[0]),
    }
    if n >= 4:
        t_ext = infl.resid_studentized_external
        out["studentized (external)"] = rel([p["externallyStudentized"] for p in pts], t_ext)
        out["p-value (scipy t)"] = rel([p["pValue"] for p in pts], 2 * stats.t.sf(np.abs(t_ext), n - 3))
        # statsmodels' dfbetas sign convention is (full - deleted); FitLedger's dSlope is the same.
        out["DFBETAS (slope)"] = rel([p["dfbetasSlope"] for p in pts], infl.dfbetas[:, 1])
        if case["curvatureP"] is not None:
            Xq = np.column_stack([np.ones(n), x - x.mean(), (x - x.mean()) ** 2])
            w = np.array(case["ws"]) if weighted else np.ones(n)
            rq = sm.WLS(y, Xq, weights=w).fit()
            p_curv = rq.pvalues[2]
            out["curvature p-value"] = rel([case["curvatureP"]], [p_curv])
    return out


def main(path):
    cases = json.load(open(path))
    worst = {}
    for c in cases:
        for k, v in check(c).items():
            if k not in worst or v > worst[k][0]:
                worst[k] = (v, c["name"])
    print(f"statsmodels {statsmodels.__version__} / numpy {np.__version__} check: {len(cases)} datasets")
    print(f"{'quantity':26s} {'max relative error':>20s}  worst dataset")
    ok = True
    for k, (v, name) in worst.items():
        print(f"{k:26s} {v:20.3e}  {name}")
        ok &= v < 1e-7
    print("PASS (all < 1e-7)" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "verify/cases.json")
