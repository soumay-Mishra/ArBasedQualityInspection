"""Spec §4.3 / §6.9 / §6.10: export mesh (50k..100k triangles) and the reconstructed DXF of the T-5919 twin."""
import json
from pathlib import Path

import numpy as np
import pytest
import trimesh

from backend.cad import mesh_export as me

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "output"
TWIN = ROOT / "backend" / "storage" / "twins" / "ERC-SOLIDWORKS-ECLIP"


def test_self_intersection_detector_controls():
    b1, b2 = trimesh.creation.box((10, 10, 10)), trimesh.creation.box((10, 10, 10))
    b2.apply_translation((4, 3, 2))
    assert me.self_intersections(trimesh.util.concatenate([b1, b2]))[0] > 0      # overlapping solids
    b3 = trimesh.creation.box((10, 10, 10))
    b3.apply_translation((10, 0, 0))
    assert me.self_intersections(trimesh.util.concatenate([trimesh.creation.box((10, 10, 10)), b3]))[0] == 0   # touching
    assert me.self_intersections(trimesh.creation.torus(major_radius=20, minor_radius=11.5, major_sections=120, minor_sections=60))[0] == 0


@pytest.mark.parametrize("path", [TWIN / "twin.stl", OUT / "meshes" / "part_model.stl", OUT / "meshes" / "part_model.glb"])
def test_export_mesh_meets_spec(path):
    m = trimesh.load(path, force="mesh")
    assert me.MESH_MIN_TRIANGLES <= len(m.faces) <= me.MESH_MAX_TRIANGLES
    assert m.is_watertight and m.is_winding_consistent and m.volume > 0
    assert len(m.split(only_watertight=False)) == 1
    assert int((m.area_faces < 1e-10).sum()) == 0
    # extents match the drawing: 110.0 overall length, 68 height, rear of arch at X = -0.7
    assert m.bounds[1][0] == pytest.approx(110.0, abs=0.05)
    assert m.bounds[1][1] == pytest.approx(68.0, abs=0.05)
    assert m.bounds[0][0] == pytest.approx(-0.7, abs=0.05)


def test_export_mesh_has_no_self_intersections():
    m = trimesh.load(TWIN / "twin.stl", force="mesh")
    assert me.self_intersections(m)[0] == 0


def test_geometry_validation_report():
    v = json.loads((OUT / "diagnostics" / "geometry_validation.json").read_text(encoding="utf-8"))
    assert v["all_pass"] is True
    assert v["mesh"]["all_pass"] is True and all(v["mesh"]["checks"].values())
    assert 50_000 <= v["mesh"]["triangles"] <= 100_000
    assert v["mesh"]["bbox_max_deviation_from_brep_mm"] <= 0.05
    assert v["mesh"]["volume_deviation_rel"] <= 0.005
    assert all(c["pass"] for c in v["drawing_checks"].values())
    assert (OUT / "diagnostics" / "geometry_preview.png").stat().st_size > 10_000


def test_reconstructed_dxf():
    import ezdxf
    doc = ezdxf.readfile(OUT / "cad" / "reconstructed.dxf")
    assert doc.header["$INSUNITS"] == 4                              # millimetres
    layers = {l.dxf.name for l in doc.layers}
    assert {"PART_OUTLINE", "HIDDEN_LINES", "CENTERLINES", "DIMENSION_LINES", "TEXT"} <= layers
    msp = doc.modelspace()
    assert len(msp.query('LWPOLYLINE[layer=="PART_OUTLINE"]')) > 30
    dims = msp.query("DIMENSION")
    assert len(dims) >= 14
    values = sorted(d.get_measurement() for d in dims)
    for nominal in (110.0, 68.0, 50.5, 21.2, 4.9, 34.7, 48.7, 82.0, 90.0, 8.0, 41.8, 42.5, 54.0, 15.0):
        assert any(abs(v - nominal) <= 0.1 for v in values), (nominal, values)
    texts = " ".join(t.dxf.text for t in msp.query("TEXT"))
    for view in ("ELEVATION", "SIDE ELEVATION", "PLAN"):
        assert view in texts
