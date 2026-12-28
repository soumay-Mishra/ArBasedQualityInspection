"""
Record the engineering sign-off of the twin and set manifest.json status to RELEASED.

    python -m backend.scripts.release_twin --engineer "Name" --role "Design engineer, RDSO" --date 2026-12-20
           [--note "Reviewed CAD_VALIDATION.md rev ..."]

To be run by (or on the instruction of) the approving engineer only. Refused unless every drawing check in
validation_report.json passes. The sign-off is appended to manifest.json (name, role, date, note, timestamp).
"""
import argparse
import json
import sys

from backend.cad.t5919_intake import IntakeError, release
from backend.app.twin.repository import TWIN_DIR


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--engineer", required=True)
    ap.add_argument("--role", required=True)
    ap.add_argument("--date", required=True, help="YYYY-MM-DD of the approval")
    ap.add_argument("--note", default="")
    ap.add_argument("--twin-dir", default=str(TWIN_DIR))
    a = ap.parse_args(argv)
    from pathlib import Path
    d = Path(a.twin_dir)
    validation = json.loads((d / "validation_report.json").read_text(encoding="utf-8"))
    try:
        m = release(d / "manifest.json", validation, a.engineer, a.role, a.date, a.note)
    except (IntakeError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    print(f"status: {m['status']}; sign-off recorded: {m['signoff'][-1]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
