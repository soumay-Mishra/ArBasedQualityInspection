"""Intake of official tolerances, physical clip measurements and the engineering sign-off (on temp copies)."""
import json
import shutil

import pytest

from backend.app.twin.repository import TWIN_DIR
from backend.cad import t5919_intake as intake
from backend.scripts import apply_tolerances, compare_clip_measurements, release_twin


@pytest.fixture()
def twin_copy(tmp_path):
    for n in ("features.json", "manifest.json", "validation_report.json"):
        shutil.copy(TWIN_DIR / n, tmp_path / n)
    return tmp_path


def _write(p, text):
    p.write_text(text, encoding="utf-8")
    return p


def test_apply_tolerances_updates_features_and_overrides(twin_copy, tmp_path):
    csv = _write(tmp_path / "tol.csv", "feature_id,tol_upper_mm,tol_lower_mm,source,nominal_mm,note\n"
                 "D-01,0.8,-0.8,RDSO/T-5920 rev 1 item 3,110.0,\n"
                 "D-13,,,,23.0,left blank\n")
    ov = tmp_path / "ov.json"
    assert apply_tolerances.main([str(csv), "--features", str(twin_copy / "features.json"), "--overrides", str(ov)]) == 0
    f = {x["id"]: x for x in json.loads((twin_copy / "features.json").read_text())["features"]}
    assert (f["D-01"]["tol_upper_mm"], f["D-01"]["tol_lower_mm"], f["D-01"]["tol_source"]) == (0.8, -0.8, "RDSO/T-5920 rev 1 item 3")
    assert f["D-13"]["tol_source"] == "PROVISIONAL"                     # blank row left as it was
    saved = json.loads(ov.read_text())
    assert saved["features"]["D-01"]["tol_source"].startswith("RDSO/T-5920") and len(saved["source_sha256"]) == 64
    # the overrides are re-applied to a freshly built features document (CAD rebuild)
    fresh = json.loads((TWIN_DIR / "features.json").read_text())
    assert intake.apply_overrides(fresh, intake.load_overrides(ov)) == ["D-01"]


@pytest.mark.parametrize("row,msg", [
    ("D-99,1,-1,RDSO/T-5920,,", "unknown feature_id"),
    ("D-01,1,-1,,,", "source"),
    ("D-01,1,-1,PROVISIONAL,,", "source"),
    ("D-01,-0.2,-1,RDSO/T-5920,,", "contain the nominal"),
    ("D-01,1,-1,RDSO/T-5920,111.0,", "differs from the T-5919 nominal"),
])
def test_apply_tolerances_rejects_bad_rows(twin_copy, tmp_path, row, msg, capsys):
    csv = _write(tmp_path / "tol.csv", "feature_id,tol_upper_mm,tol_lower_mm,source,nominal_mm,note\n" + row + "\n")
    before = (twin_copy / "features.json").read_text()
    assert apply_tolerances.main([str(csv), "--features", str(twin_copy / "features.json"), "--overrides", str(tmp_path / "ov.json")]) == 2
    assert msg in capsys.readouterr().err
    assert (twin_copy / "features.json").read_text() == before            # nothing written on error


def test_compare_clip_measurements_report(tmp_path):
    csv = _write(tmp_path / "m.csv", "clip_id,feature_id,measured_mm,instrument,operator,date,note\n"
                 "CLIP-1,D-01,110.4,caliper,,,\nCLIP-2,D-01,109.8,caliper,,,\nCLIP-3,D-01,111.3,caliper,,,\n"
                 "CLIP-1,D-15,20.70,micrometer,,,\nCLIP-1,D-05,,,,,not measured yet\n")
    ar = _write(tmp_path / "report.csv", "Nr,Step,Inspection point,Part ref,Result,Nominal (mm),Actual (mm)\n1,1,D-01 Overall length,D-01,OK,110,110.2\n")
    out = tmp_path / "PV.md"
    assert compare_clip_measurements.main([str(csv), "--ar-report", str(ar), "--out", str(out)]) == 0
    rep = json.loads(out.with_suffix(".json").read_text())
    d01 = next(e for e in rep["features"] if e["feature_id"] == "D-01")
    assert d01["n"] == 3 and d01["mean_mm"] == pytest.approx(110.5, abs=1e-6)
    assert [p["in_tolerance"] for p in d01["per_clip"]] == [True, True, False]   # 111.3 > 110 + 1.0 (provisional)
    assert d01["ar_minus_physical_mm"] == pytest.approx(-0.3, abs=1e-6)
    assert {e["feature_id"] for e in rep["features"]} == {"D-01", "D-15"}      # blank D-05 skipped
    assert "| D-01" in out.read_text()


def test_release_requires_name_role_date_and_passing_checks(twin_copy):
    assert release_twin.main(["--engineer", "", "--role", "x", "--date", "2026-12-20", "--twin-dir", str(twin_copy)]) == 2
    assert release_twin.main(["--engineer", "A. Engineer", "--role", "Design", "--date", "20-12-2026", "--twin-dir", str(twin_copy)]) == 2
    v = json.loads((twin_copy / "validation_report.json").read_text())
    v["all_pass"] = False
    (twin_copy / "validation_report.json").write_text(json.dumps(v))
    assert release_twin.main(["--engineer", "A. Engineer", "--role", "Design", "--date", "2026-12-20", "--twin-dir", str(twin_copy)]) == 2
    assert json.loads((twin_copy / "manifest.json").read_text())["status"] != "RELEASED"
    v["all_pass"] = True
    (twin_copy / "validation_report.json").write_text(json.dumps(v))
    assert release_twin.main(["--engineer", "A. Engineer", "--role", "Design", "--date", "2026-12-20", "--twin-dir", str(twin_copy)]) == 0
    m = json.loads((twin_copy / "manifest.json").read_text())
    assert m["status"] == "RELEASED" and m["signoff"][-1]["engineer"] == "A. Engineer"
    # the real twin is untouched
    assert json.loads((TWIN_DIR / "manifest.json").read_text())["status"] == "DRAWING_CONFORMANT_PENDING_ENGINEERING_SIGNOFF"
