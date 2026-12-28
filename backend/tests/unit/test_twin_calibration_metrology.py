import numpy as np
import cv2
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.metrology.edge_measurement import measure_feature_scanlines


def test_edge_scanline_measurement_synthetic_ground_truth():
    """Render a synthetic 23.00 mm bar at Z=300 mm and verify edge scanline measurement."""
    w, h = 640, 480
    fx = fy = 800.0
    cx, cy = 320.0, 240.0
    K = np.array([[fx, 0.0, cx], [0.0, fy, cy], [0.0, 0.0, 1.0]], dtype=np.float64)
    pose = np.eye(4, dtype=np.float64)
    pose[2, 3] = 300.0  # 300 mm depth

    # Bar width = 23.0 mm -> 23 * 800 / 300 = 61.333 px centered at cx=320
    img = np.full((h, w), 220, dtype=np.uint8)
    half_px = int(round((23.0 * fx / 300.0) / 2.0))
    cv2.rectangle(img, (320 - half_px, 140), (320 + half_px, 340), 40, -1)

    res = measure_feature_scanlines(
        gray_image=img,
        pose_4x4=pose,
        camera_matrix=K,
        anchor_mm=np.array([0.0, 0.0, 0.0]),
        axis_3d=np.array([0.0, 1.0, 0.0]),
        nominal_mm=23.0,
        tol_upper_mm=1.0,
        tol_lower_mm=-1.0,
        feature_name="Bar Diameter Leg A",
        feature_type="DIAMETER",
        search_len_mm=8.0,
        n_scanlines=12,
        pose_uncertainty_mm=0.1,
    )
    assert res["actual_mm"] is not None
    assert abs(res["actual_mm"] - 23.0) < 0.8
    assert res["expanded_uncertainty_u_mm"] > 0.0
    assert res["measurement_source"] == "EDGE_SCANLINE_MULTIVIEW"
