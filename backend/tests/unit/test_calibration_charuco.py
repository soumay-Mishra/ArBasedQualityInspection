"""
Phase 4 calibration: ground-truth test with synthetic ChArUco views rendered through a known camera.
The API must recover K within 0.5 % and report a sub-pixel RMS.
"""
import cv2
import numpy as np
from fastapi.testclient import TestClient

from backend.app.calibration import charuco
from backend.app.main import app

W, H = 1280, 720
K_TRUE = np.array([[1012.0, 0.0, 652.0], [0.0, 1012.0, 349.0], [0.0, 0.0, 1.0]])
PPM = 10.0  # board image px per mm


def _render_view(rng: np.random.Generator) -> np.ndarray:
    board_img = charuco.board_image(PPM)
    bw_mm = charuco.SQUARES_X * charuco.SQUARE_MM
    bh_mm = charuco.SQUARES_Y * charuco.SQUARE_MM
    rvec = np.array([rng.uniform(-0.45, 0.45), rng.uniform(-0.45, 0.45), rng.uniform(-0.3, 0.3)])
    R, _ = cv2.Rodrigues(rvec)
    t = np.array([-bw_mm / 2 + rng.uniform(-40, 40), -bh_mm / 2 + rng.uniform(-25, 25), rng.uniform(330, 520)])
    # homography board-pixel -> image: K [r1 r2 t] * diag(1/PPM, 1/PPM, 1)
    Hm = K_TRUE @ np.column_stack([R[:, 0], R[:, 1], t]) @ np.diag([1 / PPM, 1 / PPM, 1.0])
    img = cv2.warpPerspective(board_img, Hm, (W, H), flags=cv2.INTER_AREA, borderValue=200)
    img = cv2.GaussianBlur(img, (3, 3), 0.6)
    return img


def test_board_pdf_and_spec():
    client = TestClient(app)
    pdf = client.get("/api/v1/calibration/board.pdf")
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    spec = client.get("/api/v1/calibration/board").json()
    assert (spec["squares_x"], spec["squares_y"], spec["square_mm"]) == (9, 6, 28.0)


def test_calibration_recovers_known_intrinsics():
    client = TestClient(app)
    s = client.post("/api/v1/calibration/sessions",
                    data={"device_key": "pytest_synthetic_1280x720", "image_width": W, "image_height": H}).json()
    rng = np.random.default_rng(7)
    accepted = 0
    for _ in range(16):
        ok, png = cv2.imencode(".png", _render_view(rng))
        r = client.post(f"/api/v1/calibration/sessions/{s['session_id']}/frames",
                        files={"file": ("f.png", png.tobytes(), "image/png")}).json()
        accepted += int(r["accepted"])
    assert accepted >= charuco.MIN_VIEWS
    res = client.post(f"/api/v1/calibration/sessions/{s['session_id']}/solve").json()
    assert abs(res["fx"] - K_TRUE[0, 0]) / K_TRUE[0, 0] < 0.005
    assert abs(res["fy"] - K_TRUE[1, 1]) / K_TRUE[1, 1] < 0.005
    assert abs(res["cx"] - K_TRUE[0, 2]) < 4.0 and abs(res["cy"] - K_TRUE[1, 2]) < 4.0
    assert res["rms_error_px"] < 0.5 and res["metrology_grade"] == "CALIBRATED"
    stored = client.get("/api/v1/calibration/pytest_synthetic_1280x720").json()
    assert stored["fx"] == res["fx"]


def test_rejects_wrong_resolution_and_too_few_views():
    client = TestClient(app)
    s = client.post("/api/v1/calibration/sessions",
                    data={"device_key": "pytest_few", "image_width": W, "image_height": H}).json()
    ok, png = cv2.imencode(".png", np.zeros((480, 640), np.uint8))
    r = client.post(f"/api/v1/calibration/sessions/{s['session_id']}/frames", files={"file": ("f.png", png.tobytes(), "image/png")})
    assert r.status_code == 422
    assert client.post(f"/api/v1/calibration/sessions/{s['session_id']}/solve").status_code == 422
