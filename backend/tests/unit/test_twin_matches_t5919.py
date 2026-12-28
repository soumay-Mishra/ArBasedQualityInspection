"""
Regression tests: the published digital twin must equal the 2D drawing RDSO/T-5919 (erc_cad.pdf).

These tests re-measure the published twin independently of the build script, so a stale or
hand-edited twin fails the suite. Rebuild with:  python -m backend.cad.build_twin_t5919
"""
import json
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.app.main import app

TWIN_DIR = Path(__file__).resolve().parents[2] / "storage" / "twins" / "ERC-SOLIDWORKS-ECLIP"


def _json(name):
    return json.loads((TWIN_DIR / name).read_text(encoding="utf-8"))


def _stl_vertices(path: Path) -> np.ndarray:
    import struct
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 80)[0]
    if len(data) == 84 + 50 * n:
        dt = np.dtype([("n", "<f4", (3,)), ("v", "<f4", (3, 3)), ("a", "<u2")])
        return np.frombuffer(data, dt, count=n, offset=84)["v"].reshape(-1, 3).astype(float)
    txt = data.decode("utf-8", errors="ignore").splitlines()
    return np.array([[float(x) for x in l.split()[1:4]] for l in txt if l.strip().startswith("vertex")])


def test_build_validation_report_all_pass():
    rep = _json("validation_report.json")
    assert rep["all_pass"] is True
    failed = [k for k, c in rep["checks"].items() if not c["pass"]]
    assert failed == []
    assert all(f["pass"] for f in rep["feasibility"].values())
    assert rep["mesh"]["watertight"] is True


def test_manifest_identifies_drawing_and_exact_extents():
    m = _json("manifest.json")
    assert m["product_code"] == "ERC-SOLIDWORKS-ECLIP"
    assert "T-5919" in m["drawing"]
    assert m["units"] == "mm" and m["coordinate_system"] == "right_handed_y_up"
    assert m["bbox_mm"]["source"] == "exact B-Rep bounding box"
    assert m["bbox_mm"]["max"][0] == pytest.approx(110.0, abs=0.01)   # 110.0 overall length
    assert m["bbox_mm"]["max"][1] == pytest.approx(68.0, abs=0.01)    # 68 overall height
    assert m["bbox_mm"]["min"][0] == pytest.approx(-0.7, abs=0.01)    # 42.5 - 41.8
    for f in m["files"].values():
        assert (TWIN_DIR / f).exists(), f


def test_independent_mesh_measurement_matches_drawing():
    v = _stl_vertices(TWIN_DIR / "twin.stl")
    assert v[:, 0].max() == pytest.approx(110.0, abs=0.05)
    assert v[:, 1].max() == pytest.approx(68.0, abs=0.05)
    heel = v[(v[:, 0] > 60) & (v[:, 2] < 0) & (v[:, 2] > -40)]
    assert heel[:, 1].max() == pytest.approx(50.5, abs=0.05)           # heel arch top
    end_a = v[v[:, 2] > 20]
    assert end_a[:, 1].min() == pytest.approx(4.9, abs=0.05)           # end-A underside
    toe = v[(v[:, 2] < -30) & (np.abs(v[:, 1] - 21.2) < 1e-3)]
    assert len(toe) > 0 and v[v[:, 2] < -30][:, 1].min() == pytest.approx(21.2, abs=1e-3)   # flat toe plane
    # cylinder tessellation has vertices only on its end circles: use the D end face (X = 0)
    leg = v[(np.abs(v[:, 0]) < 1e-3) & (np.abs(v[:, 2]) < 12) & (v[:, 1] < 22)]
    r = np.hypot(leg[:, 1] - 10.32, leg[:, 2])
    assert 2 * r.max() == pytest.approx(20.64, abs=0.02)                # centre leg Ø20.64
    # toe centre line (centre of the flat contact face) 41.8 from D; 42.5 from the rear of the outer arch
    flat = v[(v[:, 2] < -30) & (np.abs(v[:, 1] - 21.2) < 1e-3)]
    toe_cl = 0.5 * (flat[:, 0].min() + flat[:, 0].max())
    assert toe_cl == pytest.approx(41.8, abs=0.15)
    assert toe_cl - v[:, 0].min() == pytest.approx(42.5, abs=0.15)
    assert "D02_toe_cl_from_D_41_8" in _json("validation_report.json")["checks"]
    # end A is cut obliquely: the cut face runs from X = 54 to X = 54 + 15 = 69 (elevation)
    chk = _json("validation_report.json")["checks"]
    assert chk["D04_end_A_cut_start_54"]["measured"] == pytest.approx(54.0, abs=0.1)
    assert chk["D04_end_A_cut_tip_54_plus_15"]["measured"] == pytest.approx(69.0, abs=0.1)
    end_a = v[(v[:, 2] > 20) & (v[:, 0] > 45)]
    assert end_a[:, 0].max() == pytest.approx(69.0, abs=0.1)             # nothing of end A beyond the tip


def test_features_carry_drawing_tolerances():
    f = {x["id"]: x for x in _json("features.json")["features"]}
    assert f["D-15"]["nominal_mm"] == 20.64
    assert (f["D-15"]["tol_upper_mm"], f["D-15"]["tol_lower_mm"]) == (0.20, -0.15)   # Note 3
    assert (f["D-16"]["nominal_mm"], f["D-16"]["tol_upper_mm"], f["D-16"]["tol_lower_mm"]) == (35.0, 2.0, -2.0)
    assert (f["D-17"]["nominal_mm"], f["D-17"]["tol_upper_mm"], f["D-17"]["tol_lower_mm"]) == (12.0, 1.0, -2.0)
    for x in f.values():
        assert x["tol_source"] in {"T-5919", "T-5919 Note 3", "PROVISIONAL"}
        assert len(x["anchor_mm"]) == 3 and abs(np.linalg.norm(x["axis"]) - 1.0) < 1e-3


def test_twin_api_serves_t5919_twin_only():
    client = TestClient(app)
    m = client.get("/api/v1/twin/manifest").json()
    assert m["name"] == "RDSO Elastic Rail Clip MK-V (RDSO/T-5919)"
    feats = client.get("/api/v1/twin/features").json()
    assert len(feats["features"]) >= 14
    assert client.get("/api/v1/twin/manifest", params={"product_code": "PRD-ELBOW-01"}).status_code == 404
    glb = client.get(m["urls"]["glb"])
    assert glb.status_code == 200 and glb.content[:4] == b"glTF"
