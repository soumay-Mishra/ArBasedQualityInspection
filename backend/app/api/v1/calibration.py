"""
Camera Calibration API (plan.md Phase 4).

Intrinsics are computed on the server from ChArUco views captured by the device at its AR stream
resolution; clients cannot submit intrinsics directly. Results are stored per device key
(user agent + camera + resolution) in storage/calibrations/<key>.json.
"""
import json
from pathlib import Path
from typing import Any, Dict

import cv2
import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from backend.app.calibration import charuco

router = APIRouter(prefix="/calibration", tags=["Camera Calibration"])

CAL_DIR = Path(__file__).resolve().parents[3] / "storage" / "calibrations"
_sessions = charuco.SessionStore()


@router.get("/board.pdf")
def board_pdf():
    """Printable A4 ChArUco board at 1:1 scale (with a 100 mm check bar)."""
    return Response(charuco.board_pdf(), media_type="application/pdf",
                    headers={"Content-Disposition": 'inline; filename="visioninspect_charuco_A4.pdf"'})


@router.get("/board.png")
def board_png(px_per_mm: float = 8.0):
    """Board image for on-screen display (e.g. on a second monitor; measure the square size first)."""
    ok, png = cv2.imencode(".png", charuco.board_image(min(max(px_per_mm, 2.0), 20.0)))
    return Response(png.tobytes(), media_type="image/png")


@router.get("/board")
def board_spec() -> Dict[str, Any]:
    return {"squares_x": charuco.SQUARES_X, "squares_y": charuco.SQUARES_Y, "square_mm": charuco.SQUARE_MM,
            "marker_mm": charuco.MARKER_MM, "dictionary": "DICT_5X5_100",
            "min_views": charuco.MIN_VIEWS, "min_corners_per_view": charuco.MIN_CORNERS_PER_VIEW,
            "max_accept_rms_px": charuco.MAX_ACCEPT_RMS_PX}


@router.post("/sessions")
def create_session(device_key: str = Form(...), image_width: int = Form(...), image_height: int = Form(...)):
    if image_width < 320 or image_height < 240:
        raise HTTPException(status_code=422, detail="Calibrate at the AR stream resolution (>= 320x240).")
    s = _sessions.create(device_key, image_width, image_height)
    return {"session_id": s.session_id, "device_key": s.device_key, "image_width": s.width, "image_height": s.height}


@router.post("/sessions/{session_id}/frames")
def add_frame(session_id: str, file: UploadFile = File(...)):
    s = _sessions.get(session_id)
    if s is None:
        raise HTTPException(status_code=404, detail="Calibration session not found or expired.")
    data = file.file.read()
    if len(data) > 12 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Frame too large.")
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise HTTPException(status_code=400, detail="Unable to decode frame.")
    if (img.shape[1], img.shape[0]) != (s.width, s.height):
        raise HTTPException(status_code=422, detail=f"Frame is {img.shape[1]}x{img.shape[0]}, session expects {s.width}x{s.height}.")
    view = charuco.detect(img)
    if view is not None:
        s.views.append(view)
    n_views, n_corners = charuco.view_quality(s.views)
    return {
        "accepted": view is not None,
        "corners": view.n_corners if view else 0,
        "views": n_views,
        "total_corners": n_corners,
        "min_views": charuco.MIN_VIEWS,
        "coverage_3x3": s.coverage(),
        "hint": None if view else "Board not found: show the whole board, avoid glare, hold steady.",
    }


@router.post("/sessions/{session_id}/solve")
def solve_session(session_id: str):
    s = _sessions.get(session_id)
    if s is None:
        raise HTTPException(status_code=404, detail="Calibration session not found or expired.")
    try:
        result = charuco.solve(s)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    CAL_DIR.mkdir(parents=True, exist_ok=True)
    (CAL_DIR / f"{charuco.safe_key(s.device_key)}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


@router.get("/lookup/{device_key}")
def lookup_calibration(device_key: str) -> Dict[str, Any]:
    """Calibration of this device if one exists ({"found": false} otherwise; not an error)."""
    in_path = CAL_DIR / f"{charuco.safe_key(device_key)}.json"
    if not in_path.exists():
        return {"found": False}
    return {"found": True, **json.loads(in_path.read_text(encoding="utf-8"))}


@router.get("/{device_key}")
def get_calibration(device_key: str) -> Dict[str, Any]:
    in_path = CAL_DIR / f"{charuco.safe_key(device_key)}.json"
    if not in_path.exists():
        raise HTTPException(status_code=404, detail="Device calibration not found.")
    return json.loads(in_path.read_text(encoding="utf-8"))
