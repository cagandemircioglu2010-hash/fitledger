"""Recompute FitLedger's fit and diagnostics in exact rational arithmetic.

Python standard library only (fractions.Fraction), so it shares no code or
floating-point shortcuts with the JavaScript implementation. Every input float is
converted to the exact rational number it represents, all algebra is exact, and
square roots are taken only at the very end for comparison.

Usage:
    node scripts/dump-diagnostics.mjs > verify/cases.json
    python3 verify/exact_check.py verify/cases.json
"""
import json
import math
import sys
from fractions import Fraction as F


def rel_err(js, exact, scale=None):
    """Error relative to max(|exact|, scale). `scale` is the RMS size of this quantity
    across the dataset, so a value whose true size is ~0 (a residual of a point lying
    on the line) is judged against the dataset's typical size instead of against 0."""
    if js is None or exact is None:
        return 0.0 if js is None and exact is None else float("inf")
    exact = float(exact)
    if math.isinf(js) or math.isinf(exact):
        return 0.0 if js == exact else float("inf")
    denom = max(abs(exact), scale or 0.0, 1e-300)
    return abs(js - exact) / denom


def check(case):
    xs = [F(v) for v in case["xs"]]
    ys = [F(v) for v in case["ys"]]
    n = len(xs)
    ws = [F(v) for v in case["ws"]] if case["ws"] else [F(1)] * n
    absolute = case["ws"] is not None and not case.get("relative")
    S = sum(ws)
    xbar = sum(w * x for w, x in zip(ws, xs)) / S
    ybar = sum(w * y for w, y in zip(ws, ys)) / S
    Sxx = sum(w * (x - xbar) ** 2 for w, x in zip(ws, xs))
    Sxy = sum(w * (x - xbar) * (y - ybar) for w, x, y in zip(ws, xs, ys))
    b = Sxy / Sxx
    a = ybar - b * xbar
    e = [y - a - b * x for x, y in zip(xs, ys)]
    sse = sum(w * r * r for w, r in zip(ws, e))
    s2 = sse / (n - 2)
    var_b = (1 / Sxx) if absolute else s2 / Sxx
    var_a = (1 / S + xbar ** 2 / Sxx) * (1 if absolute else s2)

    errs = {}

    pending = {}

    def rec(name, js, exact):
        pending.setdefault(name, []).append((js, exact))

    f = case["fit"]
    rec("slope", f["slope"], b)
    rec("intercept", f["intercept"], a)
    rec("SSE", f["sse"], sse)
    rec("SE(slope)", f["seSlope"], math.sqrt(var_b))
    rec("SE(intercept)", f["seIntercept"], math.sqrt(var_a))

    for i, p in enumerate(case["points"]):
        h = ws[i] * (1 / S + (xs[i] - xbar) ** 2 / Sxx)
        rec("leverage", p["leverage"], h)
        r2 = ws[i] * e[i] ** 2 / (s2 * (1 - h))
        rec("studentized^2", p["studentized"] ** 2, r2)
        rec("Cook's D", p["cooksD"], r2 * h / (2 * (1 - h)))
        dslope = (xs[i] - xbar) * ws[i] * e[i] / (Sxx * (1 - h))
        rec("slope change if removed", p["dSlope"], dslope)
        if n >= 4:
            s2del = ((n - 2) * s2 - ws[i] * e[i] ** 2 / (1 - h)) / (n - 3)
            t2 = ws[i] * e[i] ** 2 / (s2del * (1 - h))
            rec("ext. studentized^2", p["externallyStudentized"] ** 2, t2)
    for name, pairs in pending.items():
        finite = [float(e) for _, e in pairs if e is not None and not math.isinf(float(e))]
        scale = math.sqrt(sum(v * v for v in finite) / len(finite)) if finite else 0.0
        errs[name] = max(rel_err(js, ex, scale) for js, ex in pairs)
    return errs


def main(path):
    cases = json.load(open(path))
    worst = {}
    for c in cases:
        for k, v in check(c).items():
            if v > worst.get(k, (0.0, ""))[0]:
                worst[k] = (v, c["name"])
            worst.setdefault(k, (v, c["name"]))
    print(f"Exact rational check: {len(cases)} datasets, {sum(len(c['points']) for c in cases)} points")
    print(f"{'quantity':28s} {'max relative error':>20s}  worst dataset")
    ok = True
    for k, (v, name) in worst.items():
        print(f"{k:28s} {v:20.3e}  {name}")
        ok &= v < 1e-9
    print("PASS (all < 1e-9)" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "verify/cases.json")
