"""
Apply official tolerances (RDSO/T-5920, IRS T-31) to the twin's inspection features.

    python -m backend.scripts.apply_tolerances inputs/tolerances.csv [--dry-run]

Validates every row (known feature, zone contains the nominal, source document named, nominal unchanged),
records them in backend/cad/t5919_tolerances.json (applied again on every CAD rebuild) and updates
features.json in place. The AR measurements and reports use the new tolerances immediately.
"""
import argparse
import json
import sys
from pathlib import Path

from backend.cad.t5919_intake import IntakeError, apply_overrides, read_tolerances_csv, save_overrides
from backend.app.twin.repository import TWIN_DIR


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv", type=Path)
    ap.add_argument("--features", type=Path, default=TWIN_DIR / "features.json")
    ap.add_argument("--overrides", type=Path, default=None, help="override file (default backend/cad/t5919_tolerances.json)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    features = json.loads(a.features.read_text(encoding="utf-8"))
    try:
        tol = read_tolerances_csv(a.csv, features)
    except (IntakeError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    before = {f["id"]: (f["tol_upper_mm"], f["tol_lower_mm"], f["tol_source"]) for f in features["features"]}
    changed = apply_overrides(features, tol)
    for fid in changed:
        f = next(x for x in features["features"] if x["id"] == fid)
        print(f"{fid}: {before[fid][1]:+}/{before[fid][0]:+} ({before[fid][2]})  ->  {f['tol_lower_mm']:+}/{f['tol_upper_mm']:+} ({f['tol_source']})")
    left = [f["id"] for f in features["features"] if f["tol_source"] == "PROVISIONAL"]
    print(f"{len(changed)} feature(s) updated; still PROVISIONAL: {', '.join(left) or 'none'}")
    if a.dry_run:
        print("dry run: nothing written")
        return 0
    kw = {"path": a.overrides} if a.overrides else {}
    save_overrides(tol, a.csv, **kw)
    a.features.write_text(json.dumps(features, indent=2), encoding="utf-8")
    print(f"written: {a.features} and the override file")
    return 0


if __name__ == "__main__":
    sys.exit(main())
