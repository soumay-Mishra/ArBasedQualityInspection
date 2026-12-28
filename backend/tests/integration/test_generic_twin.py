"""
Generic twin pipeline: CAD upload (3D / 2D DXF) or parametric box -> twin folder + published inspection project,
then a registered keyframe of the new product is measured with its generated features.
"""
import io
import json
import shutil

import cv2
import ezdxf
import numpy as np
import pytest
import trimesh
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.config import settings
from backend.app.core.database import Base, get_db
from backend.app.main import app
from backend.app.twin import repository as twin
from backend.app.twin.repository import TwinRepository
from backend.app.twin.render import pose_from_viewpoint, render_shaded


@pytest.fixture()
def client(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'ar.db'}", connect_args={"check_same_thread": False})
    import backend.app.models  # noqa: F401
    Base.metadata.create_all(engine)
    TestSession = sessionmaker(bind=engine)

    def _db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    root = tmp_path / "twins"
    root.mkdir()
    shutil.copytree(twin.TWINS_ROOT / twin.PRODUCT_CODE, root / twin.PRODUCT_CODE)   # default product stays available
    monkeypatch.setattr(twin, "TWINS_ROOT", root)
    monkeypatch.setattr(twin, "repo", TwinRepository(root))
    app.dependency_overrides[get_db] = _db
    monkeypatch.setattr(settings, "STORAGE_PATH", tmp_path)
    yield TestClient(app), root
    app.dependency_overrides.clear()


def _dxf_plate() -> bytes:
    d = ezdxf.new()
    d.header["$INSUNITS"] = 4
    m = d.modelspace()
    m.add_lwpolyline([(0, 0), (120, 0), (120, 60), (0, 60)], close=True)
    m.add_circle((60, 30), 15)
    s = io.StringIO()
    d.write(s)
    return s.getvalue().encode()


def test_box_twin_and_project(client):
    c, root = client
    r = c.post("/api/v1/twin/box", json={"name": "Book A5", "length_mm": 210, "height_mm": 25, "depth_mm": 148})
    assert r.status_code == 200, r.text
    out = r.json()
    code = out["twin"]["product_code"]
    assert out["twin"]["bbox_mm"]["size"] == [210.0, 25.0, 148.0]
    p = out["project"]
    assert p["published"] and p["product_code"] == code and p["initial_viewpoint"]["target_mm"] == [0.0, 12.5, 0.0]
    tm = json.loads((root / code / "tracking_model.json").read_text())
    assert len(tm["faces"]) == 12 and len(tm["vertices"][0]) == 3 and len(tm["crease_segments"]) == 12   # nested, 12 box edges
    feats = c.get(f"/api/v1/twin/features?product_code={code}").json()["features"]
    assert {f["id"]: f["nominal_mm"] for f in feats} == {"G-LEN": 210.0, "G-HGT": 25.0, "G-DEP": 148.0}
    lib = {t["product_code"] for t in c.get("/api/v1/twin/library").json()}
    assert {code, twin.PRODUCT_CODE} <= lib
    assert c.get(f"/api/v1/twin/preview.png?product_code={code}").content[:4] == b"\x89PNG"


def test_dxf_extrude_and_revolve_and_step(client, tmp_path):
    c, _ = client
    r = c.post("/api/v1/twin/upload", files={"file": ("plate.dxf", _dxf_plate(), "application/dxf")},
               data={"name": "Plate", "dxf_mode": "extrude", "thickness_mm": "6"})
    assert r.status_code == 200, r.text
    assert r.json()["twin"]["bbox_mm"]["size"] == [120.0, 60.0, 6.0]
    r = c.post("/api/v1/twin/upload", files={"file": ("plate.dxf", _dxf_plate(), "application/dxf")},
               data={"name": "Disc", "dxf_mode": "revolve"})
    assert r.status_code == 200, r.text
    size = r.json()["twin"]["bbox_mm"]["size"]
    assert abs(size[0] - 240.0) < 1.0 and abs(size[1] - 60.0) < 1e-6           # radius 120 about the left edge
    import cadquery as cq
    step = tmp_path / "blk.step"
    cq.exporters.export(cq.Workplane().box(60, 40, 20).faces(">Z").hole(10), str(step))
    r = c.post("/api/v1/twin/upload", files={"file": ("blk.step", step.read_bytes(), "application/step")}, data={"name": "Block"})
    assert r.status_code == 200, r.text
    assert np.allclose(r.json()["twin"]["bbox_mm"]["size"], [60, 40, 20], atol=0.05)
    stl = trimesh.exchange.stl.export_stl(trimesh.creation.box(extents=[3, 2, 1]))
    r = c.post("/api/v1/twin/upload", files={"file": ("m.stl", stl, "model/stl")}, data={"name": "Metres", "units": "cm"})
    assert r.status_code == 200 and r.json()["twin"]["bbox_mm"]["size"] == [30.0, 20.0, 10.0]
    assert c.post("/api/v1/twin/upload", files={"file": ("x.pdf", b"%PDF", "application/pdf")}, data={"name": "X"}).status_code == 415


def test_generic_session_measures_overall_length(client):
    c, root = client
    out = c.post("/api/v1/twin/box", json={"name": "Carton", "length_mm": 160, "height_mm": 60, "depth_mm": 100}).json()
    code, puid = out["twin"]["product_code"], out["project"]["uid"]
    s = c.post(f"/api/v1/ar/projects/{puid}/sessions", json={"name": "t"}).json()
    v, f = twin.repo.get(code).mesh()
    K = np.array([[1000.0, 0, 640], [0, 1000.0, 400], [0, 0, 1]])
    vp = out["project"]["initial_viewpoint"]
    pose = pose_from_viewpoint(30, 25, vp["distance_mm"] * 0.8, vp["target_mm"])
    img = render_shaded(v.astype(float), f, pose, K, 1280, 800, background=235, color=(60, 60, 60), ss=2)
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    ok, png = cv2.imencode(".png", gray)
    r = c.post(f"/api/v1/ar/sessions/{s['uid']}/keyframes", files={"image": ("k.png", png.tobytes(), "image/png")},
               data={"pose_json": json.dumps(pose.tolist()), "feature_ids": "G-LEN",
                     "intrinsics_json": json.dumps({"fx": 1000.0, "fy": 1000.0, "cx": 640, "cy": 400, "width": 1280, "height": 800}),
                     "quality_json": json.dumps({"rmsPx": 0.3})})
    assert r.status_code == 200, r.text
    body = r.json()
    res = (body.get("results") or body.get("measurements") or [body])[0]
    actual = res.get("actual_mm") or res.get("value_mm") or res.get("fused", {}).get("actual_mm")
    assert actual is not None and abs(actual - 160.0) < 1.0, res
