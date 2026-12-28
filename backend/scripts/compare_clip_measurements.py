"""
Compare physical measurements of real MK-V clips with drawing RDSO/T-5919, the twin and (optionally) the app.

    python -m backend.scripts.compare_clip_measurements inputs/clip_measurements.csv
           [--ar-report path/to/report.csv ...] [--out docs/PHYSICAL_VALIDATION.md]

Writes a markdown table (per feature: nominal and tolerance, mean/std over clips, clips in tolerance, AR mean
and AR - physical bias) and the same data as JSON next to it.
"""
import argparse
import json
import sys
from pathlib import Path

from backend.cad.t5919_intake import IntakeError, compare, comparison_markdown, read_ar_report_csvs, read_measurements_csv
from backend.app.twin.repository import TWIN_DIR

ROOT = Path(__file__).resolve().parents[2]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("csv", type=Path)
    ap.add_argument("--ar-report", type=Path, nargs="*", default=[])
    ap.add_argument("--out", type=Path, default=ROOT / "docs" / "PHYSICAL_VALIDATION.md")
    a = ap.parse_args(argv)
    features = json.loads((TWIN_DIR / "features.json").read_text(encoding="utf-8"))
    validation = json.loads((TWIN_DIR / "validation_report.json").read_text(encoding="utf-8"))
    try:
        rows = read_measurements_csv(a.csv, features)
    except (IntakeError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    rep = compare(rows, features, validation, read_ar_report_csvs(a.ar_report) if a.ar_report else None)
    md = comparison_markdown(rep)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(md, encoding="utf-8")
    a.out.with_suffix(".json").write_text(json.dumps(rep, indent=2), encoding="utf-8")
    print(md)
    print(f"written: {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
