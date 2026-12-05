"""Cross-engine validation: TypeScript (XChart SDK) vs independent Python/NumPy formulas.

Run scripts/validation/run-ts.ts first (writes validation/ts-output/), then:
    uv run python -m validation.compare [--json out.json]
Each (indicator, output, dataset) is classified:
  match       — same null pattern and max relative difference ≤ REL_TOL everywhere
  converges   — differs only early on (seeding/initialisation convention); the last half matches
  null-diff   — values agree where both exist, but one engine produces values where the other has none
  mismatch    — values differ beyond tolerance in the converged region (defect in one engine)
  py-missing  — no independent Python formula yet
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np

from app.indicators.formulas import FORMULAS

from .talib_ref import REF as TALIB

HERE = Path(__file__).parent
REL_TOL = 1e-6
# Datasets that test the missing-data policy rather than the formula (reported separately).
POLICY_DATASETS = ("missing",)


def load(name: str) -> dict[str, Any]:
    raw = json.loads((HERE / "datasets" / f"{name}.json").read_text())
    arr = lambda k: np.array([math.nan if v is None else float(v) for v in raw[k]])  # noqa: E731
    return {**{k: arr(k) for k in ("open", "high", "low", "close", "volume", "benchmark")}, "time": np.array(raw["time"], dtype=float), "intraday": raw.get("intraday", False)}


def skip_missing(fn: Any, data: dict[str, Any], params: dict[str, float]) -> dict[str, np.ndarray]:
    """Documented missing-data policy (both engines): bars with a missing value are skipped before the
    calculation (recursions continue across the gap) and get no output."""
    cols = ("open", "high", "low", "close", "volume")
    ok = np.ones(len(data["close"]), dtype=bool)
    for c in cols:
        ok &= ~np.isnan(data[c])
    if ok.all():
        return fn(data, params)  # type: ignore[no-any-return]
    sub = {k: (v[ok] if isinstance(v, np.ndarray) else v) for k, v in data.items()}
    out = fn(sub, params)
    full = {}
    for k, v in out.items():
        a = np.full(len(ok), math.nan)
        a[ok] = v
        full[k] = a
    return full


def rel_diff(a: np.ndarray, b: np.ndarray) -> float:
    m = ~np.isnan(a) & ~np.isnan(b)
    if not m.any():
        return 0.0
    mag = np.abs(b[m])
    med = float(np.median(mag))
    if med == 0 and (mag > 0).any():
        # A series that is exactly zero on most bars (e.g. an oscillator pinned at 0 through a trend) has a zero
        # median; the typical magnitude is then that of its non-zero values, not the 1e-12 floor.
        med = float(np.median(mag[mag > 0]))
    scale = max(med, 1e-12)
    return float(np.max(np.abs(a[m] - b[m])) / scale)


def classify(ts: np.ndarray, py: np.ndarray) -> dict[str, Any]:
    nts, npy = np.isnan(ts), np.isnan(py)
    only_ts, only_py = int((~nts & npy).sum()), int((nts & ~npy).sum())
    full = rel_diff(ts, py)
    half = len(ts) // 2
    tail = rel_diff(ts[half:], py[half:])
    tail_nulls = int((np.isnan(ts[half:]) != np.isnan(py[half:])).sum())
    if full <= REL_TOL and only_ts == 0 and only_py == 0:
        status = "match"
    elif tail <= REL_TOL and tail_nulls == 0:
        status = "converges"
    elif full <= REL_TOL:
        status = "null-diff"
    else:
        status = "mismatch"
    return {"status": status, "maxRel": full, "tailRel": tail, "onlyTs": only_ts, "onlyPy": only_py}


def run() -> dict[str, Any]:
    catalog = json.loads((HERE / "ts-output" / "_catalog.json").read_text())
    datasets = sorted(p.stem for p in (HERE / "datasets").glob("*.json"))
    results: dict[str, Any] = {}
    for ind, meta in sorted(catalog.items()):
        if ind not in FORMULAS:
            results[ind] = {"name": meta["name"], "category": meta["category"], "status": "py-missing", "outputs": {}}
            continue
        fn, defaults = FORMULAS[ind]
        params = {k: float(meta["params"].get(k, v)) for k, v in defaults.items()}
        alt_params = {k: float(meta.get("altParams", {}).get(k, v)) for k, v in defaults.items()}
        per: dict[str, dict[str, Any]] = {}
        # "<dataset>" runs with the defaults; "<dataset>@alt" with the non-default parameter set.
        runs = datasets + [f"{ds}@alt" for ds in datasets if (HERE / "ts-output" / f"{ds}.alt.json").exists()]
        for run_id in runs:
            ds, is_alt = run_id.removesuffix("@alt"), run_id.endswith("@alt")
            data = load(ds)
            ts_all = json.loads((HERE / "ts-output" / (f"{ds}.alt.json" if is_alt else f"{ds}.json")).read_text())[ind]
            run_params = alt_params if is_alt else params
            if "error" in ts_all:
                per[run_id] = {"*": {"status": "ts-error", "error": ts_all["error"]}}
                continue
            with np.errstate(all="ignore"):
                py_all = fn(data, run_params)
            for out in meta["outputs"]:
                ts = np.array([math.nan if v is None else v for v in ts_all.get(out, [])], dtype=float)
                if out not in py_all:
                    per.setdefault(run_id, {})[out] = {"status": "py-missing-output"}
                    continue
                pyv = np.asarray(py_all[out], dtype=float)
                if ds in POLICY_DATASETS:
                    # Compare only bars that have input data: the TypeScript engine shows the last value on a
                    # missing bar (carried forward), which is a display choice, not a calculation.
                    present = ~np.isnan(data["close"])
                    ts, pyv = np.where(present, ts, math.nan), np.where(present, pyv, math.nan)
                per.setdefault(run_id, {})[out] = classify(ts, pyv)
                if ind in TALIB and ds not in POLICY_DATASETS and not is_alt:
                    with np.errstate(all="ignore"):
                        ref = TALIB[ind](data, run_params).get(out)
                    if ref is not None:
                        per[run_id][out]["talib"] = classify(np.asarray(ref, dtype=float), pyv)["status"]
        order = ["mismatch", "ts-error", "py-missing-output", "null-diff", "converges", "match"]

        def worst(dss: list[str], per: dict[str, dict[str, Any]] = per, order: list[str] = order) -> str:
            st = [r["status"] for ds in dss for r in per.get(ds, {}).values()]
            return min(st, key=order.index) if st else "match"

        complete = [r for r in runs if r.removesuffix("@alt") not in POLICY_DATASETS]
        tl = [r["talib"] for ds in complete for r in per.get(ds, {}).values() if "talib" in r]
        talib_status = min(tl, key=order.index) if tl else None
        results[ind] = {
            "name": meta["name"],
            "category": meta["category"],
            "params": params,
            "altParams": alt_params,
            "status": worst(complete),
            "nonDefaultParams": worst([r for r in complete if r.endswith("@alt")]),
            "missingPolicy": worst(list(POLICY_DATASETS)),
            "talib": talib_status,
            "outputs": per,
        }
    return results


def _bound(x: float | None) -> float | None:
    """Upper bound (power of ten, floor 1e-12) of the largest difference. Exact values below ~1e-12 are
    floating-point noise that varies by machine and library build, so the committed summary records a
    bound and stays reproducible across machines."""
    if x is None:
        return None
    return 1e-12 if x <= 1e-12 else float(10 ** math.ceil(math.log10(x)))


def main() -> None:
    res = run()
    counts: dict[str, int] = {}
    for r in res.values():
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    print(json.dumps(counts))
    pol: dict[str, int] = {}
    for r in res.values():
        if "missingPolicy" in r:
            pol[r["missingPolicy"]] = pol.get(r["missingPolicy"], 0) + 1
    print("missing-data policy:", json.dumps(pol))
    tl: dict[str, int] = {}
    for r in res.values():
        if r.get("talib"):
            tl[r["talib"]] = tl.get(r["talib"], 0) + 1
    print("TA-Lib reference:", json.dumps(tl))
    if "--talib" in sys.argv:
        for k, r in res.items():
            if r.get("talib") and r["talib"] != "match":
                det = {ds: {o: x.get("talib") for o, x in outs.items() if x.get("talib") not in (None, "match")} for ds, outs in r["outputs"].items()}
                print(f"  TA-Lib {k:12} {r['talib']:10} {json.dumps({d: v for d, v in det.items() if v})[:300]}")
    for k, r in res.items():
        if r["status"] != "match" or ("--policy" in sys.argv and r.get("missingPolicy") != "match"):
            bad = {
                ds: {o: (x["status"], round(x.get("maxRel", 0), 6), round(x.get("tailRel", 0), 6), x.get("onlyTs"), x.get("onlyPy")) for o, x in outs.items() if x["status"] != "match"}
                for ds, outs in r["outputs"].items()
                if ds not in POLICY_DATASETS
            }
            bad = {ds: v for ds, v in bad.items() if v}
            if "--policy" in sys.argv:
                bad = {
                    ds: {o: (x["status"], round(x.get("maxRel", 0), 6), round(x.get("tailRel", 0), 6), x.get("onlyTs"), x.get("onlyPy")) for o, x in outs.items() if x["status"] != "match"}
                    for ds, outs in r["outputs"].items()
                    if ds in POLICY_DATASETS
                }
                bad = {ds: v for ds, v in bad.items() if v}
            print(f"{k:16} {r['status']:12} {json.dumps(bad)[:400]}")
    if "--summary" in sys.argv:
        summary = {
            "generatedBy": "python -m validation.compare --summary",
            "relTolerance": REL_TOL,
            "datasets": sorted(p.stem for p in (HERE / "datasets").glob("*.json")),
            "indicators": {
                k: {
                    "status": r["status"],
                    "nonDefaultParams": r.get("nonDefaultParams"),
                    "missingPolicy": r.get("missingPolicy"),
                    "talib": r.get("talib"),
                    "maxRelAtMost": _bound(max((x.get("maxRel", 0.0) for ds, outs in r["outputs"].items() if ds not in POLICY_DATASETS for x in outs.values()), default=None)),
                    "datasets": sum(1 for ds in r["outputs"] if ds not in POLICY_DATASETS),
                }
                for k, r in res.items()
            },
        }
        (HERE.parent / "app" / "indicators" / "validation.json").write_text(json.dumps(summary, indent=1) + "\n")
        print("wrote app/indicators/validation.json")
    if "--check" in sys.argv:
        bad = [k for k, r in res.items() if r["status"] != "match"]
        if bad:
            print("FAILED: complete-data mismatch for " + ", ".join(bad), file=sys.stderr)
            raise SystemExit(1)
        print("cross-engine validation: all indicators match on complete data")
    if "--json" in sys.argv:
        Path(sys.argv[sys.argv.index("--json") + 1]).write_text(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
