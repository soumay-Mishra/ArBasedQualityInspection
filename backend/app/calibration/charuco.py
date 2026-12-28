"""
ChArUco camera calibration engine (plan.md Phase 4).

Board: 9 x 6 squares, 28 mm squares, 21 mm ArUco markers (DICT_5X5_100) -> 40 inner corners,
printed 1:1 on A4 landscape (252 x 168 mm). The board image/PDF are generated here so the printed
geometry always matches the detector definition.

Calibration: the device uploads frames at its AR stream resolution; corners are detected per frame,
then cv2.calibrateCamera solves K and distortion (k1, k2, p1, p2, k3). Accepted (CALIBRATED) when the
RMS reprojection error is < 0.5 px with >= MIN_VIEWS views; otherwise SCREENING.
"""
from __future__ import annotations

import io
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np

SQUARES_X, SQUARES_Y = 9, 6
SQUARE_MM, MARKER_MM = 28.0, 21.0
DICTIONARY_ID = cv2.aruco.DICT_5X5_100
MIN_CORNERS_PER_VIEW = 10
MIN_VIEWS = 12
MAX_ACCEPT_RMS_PX = 0.5


def board() -> "cv2.aruco.CharucoBoard":
    d = cv2.aruco.getPredefinedDictionary(DICTIONARY_ID)
    return cv2.aruco.CharucoBoard((SQUARES_X, SQUARES_Y), SQUARE_MM, MARKER_MM, d)


def board_image(px_per_mm: float = 20.0) -> np.ndarray:
    w = int(round(SQUARES_X * SQUARE_MM * px_per_mm))
    h = int(round(SQUARES_Y * SQUARE_MM * px_per_mm))
    return board().generateImage((w, h), marginSize=0, borderBits=1)


def board_pdf() -> bytes:
    """A4 landscape PDF with the board at exact 1:1 scale and a 100 mm scale check bar."""
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.units import mm
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    ok, png = cv2.imencode(".png", board_image())
    assert ok
    buf = io.BytesIO()
    page_w, page_h = landscape(A4)
    c = canvas.Canvas(buf, pagesize=(page_w, page_h))
    bw, bh = SQUARES_X * SQUARE_MM * mm, SQUARES_Y * SQUARE_MM * mm
    x0, y0 = (page_w - bw) / 2, (page_h - bh) / 2 + 6 * mm
    c.drawImage(ImageReader(io.BytesIO(png.tobytes())), x0, y0, width=bw, height=bh)
    c.setFont("Helvetica", 8)
    c.drawString(x0, y0 - 6 * mm,
                 f"VisionInspect ChArUco {SQUARES_X}x{SQUARES_Y}, square {SQUARE_MM:.0f} mm, marker {MARKER_MM:.0f} mm, DICT_5X5_100. "
                 "Print at 100% (no 'fit to page'). Check: the bar below must measure exactly 100 mm.")
    c.setLineWidth(1.2)
    c.line(x0, y0 - 11 * mm, x0 + 100 * mm, y0 - 11 * mm)
    c.line(x0, y0 - 12.5 * mm, x0, y0 - 9.5 * mm)
    c.line(x0 + 100 * mm, y0 - 12.5 * mm, x0 + 100 * mm, y0 - 9.5 * mm)
    c.drawString(x0 + 40 * mm, y0 - 15.5 * mm, "100 mm")
    c.showPage()
    c.save()
    return buf.getvalue()


@dataclass
class ViewDetection:
    n_corners: int
    object_points: np.ndarray   # (N, 3) mm
    image_points: np.ndarray    # (N, 2) px


@dataclass
class CalibrationSession:
    session_id: str
    device_key: str
    width: int
    height: int
    views: List[ViewDetection] = field(default_factory=list)
    created: float = field(default_factory=time.monotonic)

    def coverage(self, grid: int = 3) -> List[List[int]]:
        """Corner counts per image cell (grid x grid): guides the operator to cover the whole frame."""
        cells = np.zeros((grid, grid), int)
        for v in self.views:
            gx = np.clip((v.image_points[:, 0] / self.width * grid).astype(int), 0, grid - 1)
            gy = np.clip((v.image_points[:, 1] / self.height * grid).astype(int), 0, grid - 1)
            np.add.at(cells, (gy, gx), 1)
        return cells.tolist()


def detect(gray: np.ndarray) -> Optional[ViewDetection]:
    det = cv2.aruco.CharucoDetector(board())
    cc, ci, _, _ = det.detectBoard(gray)
    if cc is None or ci is None or len(cc) < MIN_CORNERS_PER_VIEW:
        return None
    obj, img = board().matchImagePoints(cc, ci)
    if obj is None or len(obj) < MIN_CORNERS_PER_VIEW:
        return None
    return ViewDetection(int(len(obj)), obj.reshape(-1, 3).astype(np.float32), img.reshape(-1, 2).astype(np.float32))


def solve(session: CalibrationSession) -> Dict:
    if len(session.views) < MIN_VIEWS:
        raise ValueError(f"Need at least {MIN_VIEWS} accepted views, have {len(session.views)}.")
    obj = [v.object_points for v in session.views]
    img = [v.image_points for v in session.views]
    rms, K, dist, _, _ = cv2.calibrateCamera(obj, img, (session.width, session.height), None, None)
    accepted = bool(rms < MAX_ACCEPT_RMS_PX)
    return {
        "device_key": session.device_key,
        "image_width": session.width,
        "image_height": session.height,
        "fx": float(K[0, 0]), "fy": float(K[1, 1]), "cx": float(K[0, 2]), "cy": float(K[1, 2]),
        "dist_coeffs": [float(x) for x in dist.ravel()[:5]],
        "rms_error_px": float(rms),
        "num_views": len(session.views),
        "accepted": accepted,
        "metrology_grade": "CALIBRATED" if accepted else "SCREENING",
        "method": f"ChArUco {SQUARES_X}x{SQUARES_Y} {SQUARE_MM:.0f}/{MARKER_MM:.0f} mm, cv2.calibrateCamera",
    }


class SessionStore:
    def __init__(self, ttl_s: float = 3600.0):
        self._lock = threading.Lock()
        self._items: Dict[str, CalibrationSession] = {}
        self._ttl = ttl_s

    def create(self, device_key: str, width: int, height: int) -> CalibrationSession:
        with self._lock:
            now = time.monotonic()
            for k in [k for k, s in self._items.items() if now - s.created > self._ttl]:
                del self._items[k]
            s = CalibrationSession(uuid.uuid4().hex[:12], device_key, width, height)
            self._items[s.session_id] = s
            return s

    def get(self, session_id: str) -> Optional[CalibrationSession]:
        with self._lock:
            return self._items.get(session_id)


def safe_key(device_key: str) -> str:
    return "".join(c if c.isalnum() or c in ("-", "_") else "_" for c in device_key)[:120]


def view_quality(views: List[ViewDetection]) -> Tuple[int, int]:
    return len(views), int(sum(v.n_corners for v in views))
