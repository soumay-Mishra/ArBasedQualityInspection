"""
Phase 8 ground truth: render the twin through a known calibrated camera at a known pose, then measure the
drawing features with the model-guided engine. Nominal geometry must measure within a few tenths of a mm;
a deliberately deformed clip (heel pushed out 1.6 mm) must be detected as FAIL on D-01.
"""
import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from backend.app.metrology.twin_measurement import aggregate_keyframes, measure_edge_deviation, measure_feature, render_twin_depth
from backend.app.twin import repository as twin
from backend.app.twin.render import pose_from_viewpoint, render_shaded

K = np.array([[1012.0, 0, 652.0], [0, 1012.0, 349.0], [0, 0, 1.0]])
W, H = 1280, 720


def render(verts, faces, pose, seed=3):
    """Sensor-exact synthetic calibrated camera (shared renderer), with sensor noise."""
    return render_shaded(verts, faces, pose, K, W, H, noise_sigma=1.5, seed=seed)


@pytest.fixture(scope="module")
def mesh():
    v, f = twin.mesh()
    return v.astype(np.float64), f


@pytest.fixture(scope="module")
def features():
    return {x["id"]: x for x in twin.features()["features"]}


VIEWS = [(35, 48, 300), (-40, 35, 300), (120, 40, 300), (0, 10, 280)]


def test_nominal_clip_measures_nominal(mesh, features):
    verts, faces = mesh
    per = {k: [] for k in features}
    for az, el, d in VIEWS:
        pose = pose_from_viewpoint(az, el, d)
        img = render(verts, faces, pose)
        depth = render_twin_depth(verts, faces, pose, K, W, H)          # the nominal twin at the registered pose
        for k, f in features.items():
            per[k].append(measure_feature(img, pose, K, f, depth, reg_rms_px=0.3))
    fused = {k: aggregate_keyframes(per[k], features[k]) for k in features}
    report = {k: (r["actual_mm"], r["expanded_uncertainty_u_mm"], r["decision"], r.get("reason")) for k, r in fused.items()}
    print(json.dumps(report, indent=1))
    measured = {k: r for k, r in fused.items() if r["actual_mm"] is not None}
    # the optically observable features must be measured from these four views
    for k in ["D-15", "D-13", "D-01", "D-05", "D-06", "D-03"]:
        assert k in measured, f"{k} not measured: {fused[k].get('reason')}"
    for k, r in measured.items():
        assert abs(r["deviation_mm"]) < 0.5, (k, r)
        assert r["decision"] != "FAIL", (k, r)
    # underside features are honestly reported as not observable
    for k in ["D-16", "D-17", "D-02"]:
        assert fused[k]["decision"] == "UNMEASURED" and "underside" in fused[k]["reason"] or "contact flat" in fused[k]["reason"]


def test_deformed_heel_is_detected(mesh, features):
    verts, faces = mesh
    bent = verts.copy()
    bent[bent[:, 0] > 95.0, 0] += 1.6                   # heel pushed out by 1.6 mm (tolerance +-1.0)
    results = []
    for az, el, d in VIEWS[:2]:
        pose = pose_from_viewpoint(az, el, d)
        depth = render_twin_depth(verts, faces, pose, K, W, H)          # prediction from the NOMINAL twin
        results.append(measure_feature(render(bent, faces, pose), pose, K, features["D-01"], depth, reg_rms_px=0.3))
    r = aggregate_keyframes(results, features["D-01"])
    print(r)
    assert r["actual_mm"] == pytest.approx(111.6, abs=0.35)
    assert r["decision"] == "FAIL"


@pytest.mark.parametrize("bump_mm", [0.0, 1.6, -1.2])
def test_measurement_tool_real_edge_mode(mesh, bump_mm):
    """Measurement Tool, twin-to-real-edge: tap the heel's outermost point (surface normal +X)."""
    verts, faces = mesh
    real = verts.copy()
    real[real[:, 0] > 95.0, 0] += bump_mm               # real heel moved along +X
    tap = verts[np.argmax(verts[:, 0])]
    pose = pose_from_viewpoint(35, 48, 300)
    r = measure_edge_deviation(render(real, faces, pose), pose, K, tap, [1.0, 0.0, 0.0], verts, faces, reg_rms_px=0.3)
    print(bump_mm, r)
    assert r["actual_mm"] is not None, r.get("reason")
    # the probe runs along the image-plane component of +X; expected reading = bump * cos(angle to +X)
    R, t = pose[:3, :3], pose[:3, 3]
    cam = -R.T @ t
    view = (tap - cam) / np.linalg.norm(tap - cam)
    n = np.array([1.0, 0, 0])
    out = n - n.dot(view) * view
    out /= np.linalg.norm(out)
    expected = bump_mm * out[0]
    assert r["actual_mm"] == pytest.approx(expected, abs=0.3)
    assert r["expanded_uncertainty_u_mm"] < 0.6
    assert r["decision"] is None and r["probe"] is not None
