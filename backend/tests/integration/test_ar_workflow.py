"""
End-to-end AR inspection workflow (Phases 4b, 8, 10, 10b, 11, 12) on an isolated database and storage.
"""
import io

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from backend.app.core.config import settings
from backend.app.core.database import Base, get_db
from backend.app.main import app
from backend.app.twin import repository as twin
from backend.app.twin.render import pose_from_viewpoint, render_shaded

K = np.array([[1012.0, 0, 652.0], [0, 1012.0, 349.0], [0, 0, 1.0]])


@pytest.fixture()
def client(tmp_path, monkeypatch):
    engine = create_engine(f"sqlite:///{tmp_path / 'ar.db'}", connect_args={"check_same_thread": False})
    import backend.app.models  # noqa: F401  (register all tables)
    Base.metadata.create_all(engine)
    TestSession = sessionmaker(bind=engine)

    def _db():
        db = TestSession()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = _db
    monkeypatch.setattr(settings, "STORAGE_PATH", tmp_path)
    yield TestClient(app)
    app.dependency_overrides.clear()


def _png(img: np.ndarray) -> bytes:
    ok, b = cv2.imencode(".png", img)
    return b.tobytes()


def test_full_inspection_workflow(client):
    # Twin Studio: default project
    projects = client.get("/api/v1/ar/projects").json()
    assert len(projects) == 1
    p = projects[0]
    assert p["published"] and len(p["steps"]) == 4 and p["matching_threshold"] == 0.45

    # editing unpublishes; sessions are blocked until published again
    p = client.put(f"/api/v1/ar/projects/{p['uid']}", json={"matching_threshold": 0.6, "part_class": "ERC MK-V",
            "initial_viewpoint": {"azimuth_deg": 35, "elevation_deg": 48, "distance_mm": 300, "target_mm": [54.6, 34, -7]}}).json()
    assert p["published"] is False
    assert client.post(f"/api/v1/ar/projects/{p['uid']}/sessions", json={}).status_code == 409
    assert client.put(f"/api/v1/ar/projects/{p['uid']}/steps", json=[{"name": "x", "feature_refs": ["NOPE"]}]).status_code == 422
    p = client.post(f"/api/v1/ar/projects/{p['uid']}/publish").json()
    assert p["published"] and p["revision"] == 2

    # Home: start session
    s = client.post(f"/api/v1/ar/projects/{p['uid']}/sessions",
                    json={"name": "Lot 17 incoming", "author": "QA", "inspector": "R. Kumar", "metrology_grade": "CALIBRATED",
                          "calibration_key": "dev_test_1280x720"}).json()
    assert s["status"] == "OPEN" and s["step_count"] == 4

    # manual inspection point with capture (Twyn observation)
    pt = client.post(f"/api/v1/ar/sessions/{s['uid']}/points",
                     json={"part_reference": "Toe", "classification": "NOK", "deviation_characteristic": "Surface defect",
                           "deviation_xyz_mm": [0.5, None, -1.2], "anchor_mm": [41.8, 21.2, -48.7], "notes": "Coating damage"}).json()
    assert pt["title"] == "New Inspection Point 1" and pt["classification"] == "NOK"
    img = np.full((360, 640, 3), 120, np.uint8)
    cv2.circle(img, (320, 180), 60, (0, 0, 255), 4)
    pt = client.post(f"/api/v1/ar/points/{pt['uid']}/captures", files={"merged": ("m.png", _png(img), "image/png")},
                     data={"notes": "circled"}).json()
    assert len(pt["captures"]) == 1
    assert client.get(pt["captures"][0]["url"]).status_code in (200, 404)  # static mount points at real storage
    assert client.post(f"/api/v1/ar/points/{pt['uid']}/captures", files={"merged": ("m.gif", b"GIF89a", "image/gif")}).status_code == 415

    # registered keyframe (step 1: D-01, D-05, D-03) on a synthetic calibrated camera
    v, f = twin.mesh()
    pose = pose_from_viewpoint(35, 48, 300)
    frame = render_shaded(v.astype(float), f, pose, K, 1280, 720, noise_sigma=1.5)
    r = client.post(f"/api/v1/ar/sessions/{s['uid']}/keyframes",
                    files={"image": ("kf.png", _png(frame), "image/png")},
                    data={"pose_json": str(pose.tolist()), "quality_json": '{"rmsPx": 0.3}',
                          "intrinsics_json": '{"fx":1012,"fy":1012,"cx":652,"cy":349,"width":1280,"height":720}'}).json()
    fused = {x["feature_id"]: x for x in r["fused"]}
    assert set(fused) == {"D-01", "D-05", "D-03"}
    assert fused["D-01"]["actual_mm"] == pytest.approx(110.0, abs=0.3)
    auto = [x for x in r["session"]["points"] if x["source"] == "AUTO_MEASUREMENT"]
    assert {a["part_reference"] for a in auto} >= {"D-01", "D-03"}
    assert all(a["classification"] in ("OK", "NEUTRAL") for a in auto)

    # Measurement Tool, real-edge mode at the heel's outermost point (nominal clip -> ~0 mm)
    heel = v[np.argmax(v[:, 0])].astype(float).tolist()
    e = client.post(f"/api/v1/ar/sessions/{s['uid']}/edge-deviation",
                    files={"image": ("f.png", _png(frame), "image/png")},
                    data={"pose_json": str(pose.tolist()), "point_json": str(heel), "normal_json": "[1, 0, 0]",
                          "quality_json": '{"rmsPx": 0.3}',
                          "intrinsics_json": '{"fx":1012,"fy":1012,"cx":652,"cy":349,"width":1280,"height":720}'})
    assert e.status_code == 200, e.text
    assert e.json()["actual_mm"] == pytest.approx(0.0, abs=0.3)
    assert client.post(f"/api/v1/ar/sessions/{s['uid']}/edge-deviation",
                       files={"image": ("f.png", _png(frame), "image/png")},
                       data={"pose_json": str(pose.tolist()), "point_json": "[1, 2]", "normal_json": "[1, 0, 0]",
                             "intrinsics_json": '{"fx":1012,"fy":1012,"cx":652,"cy":349,"width":1280,"height":720}'}).status_code == 422

    # steps, Leave Inspection (continue later), resume, finish
    s = client.post(f"/api/v1/ar/sessions/{s['uid']}/step", json={"current_step": 1, "mark_done": 0}).json()
    assert s["current_step"] == 1 and s["completed_steps"] == [0]
    s = client.post(f"/api/v1/ar/sessions/{s['uid']}/leave", json={"continue_later": True}).json()
    assert s["status"] == "PAUSED"
    s = client.post(f"/api/v1/ar/sessions/{s['uid']}/resume").json()
    assert s["status"] == "OPEN"
    s = client.post(f"/api/v1/ar/sessions/{s['uid']}/leave", json={"continue_later": False, "name": "Lot 17 final"}).json()
    assert s["status"] == "FINISHED" and s["name"] == "Lot 17 final" and s["duration_s"] >= 0
    assert client.post(f"/api/v1/ar/sessions/{s['uid']}/points", json={}).status_code == 409

    # reports
    pdf = client.get(f"/api/v1/ar/sessions/{s['uid']}/report.pdf")
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    xlsx = client.get(f"/api/v1/ar/sessions/{s['uid']}/report.xlsx")
    assert xlsx.status_code == 200 and xlsx.content[:2] == b"PK"
    csv_all = client.get(f"/api/v1/ar/sessions/{s['uid']}/report.csv").content.decode("utf-8-sig")
    assert "New Inspection Point 1" in csv_all and "D-01 Overall length" in csv_all
    csv_nok = client.get(f"/api/v1/ar/sessions/{s['uid']}/report.csv", params={"nok_only": True}).content.decode("utf-8-sig")
    assert "New Inspection Point 1" in csv_nok and "D-01 Overall length" not in csv_nok
    summary_pdf = client.get(f"/api/v1/ar/sessions/{s['uid']}/report.pdf", params={"detailed": False})
    assert len(summary_pdf.content) < len(pdf.content)
