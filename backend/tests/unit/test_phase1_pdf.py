"""Phase 1 (scanned PDF processing) building blocks on synthetic images, and the report produced for erc_cad.pdf."""
import json
from pathlib import Path

import cv2
import numpy as np
import pytest

from backend.cad import phase1_pdf as p1

ROOT = Path(__file__).resolve().parents[3]


def test_skew_estimate_and_correction():
    img = np.full((1200, 1600), 255, np.uint8)
    for y in range(200, 1100, 150):
        cv2.line(img, (100, y), (1500, y), 0, 3)
    rot = p1.rotate(img, 2.0, border=255)
    ink = p1.preprocess(rot)
    est = p1.skew_angle(ink)
    assert abs(abs(est) - 2.0) < 0.15
    assert abs(p1.skew_angle(p1.preprocess(p1.rotate(rot, est, border=255)))) < 0.15


def test_taubin_circle_fit_with_outliers():
    rng = np.random.default_rng(1)
    t = rng.uniform(0, 1.5 * np.pi, 400)                   # 270 deg arc
    pts = np.c_[50 + 23.0 * np.cos(t), 40 + 23.0 * np.sin(t)] + rng.normal(0, 0.05, (400, 2))
    pts = np.vstack([pts, rng.uniform(0, 100, (40, 2))])   # 10 % clutter
    cx, cy, r, rms = p1.fit_circle_robust(pts)
    assert (cx, cy, r) == pytest.approx((50, 40, 23.0), abs=0.05)


def test_long_line_masks_catch_dashed_and_slanted_strokes():
    img = np.zeros((1000, 1000), np.uint8)
    for x in range(50, 950, 40):
        cv2.line(img, (x, 100), (x + 30, 100), 255, 3)      # dashed horizontal frame line
    cv2.line(img, (500, 50), (510, 950), 255, 3)            # slightly slanted vertical streak
    cv2.circle(img, (300, 600), 80, 255, 3)                 # drawing content must survive
    hor, ver = p1.long_lines(img, 0.3)
    assert hor[98:103, 100:900].any(axis=0).mean() > 0.9
    assert ver[100:900, 495:515].any(axis=1).mean() > 0.9
    assert not hor[520:680, 220:380].any() and not ver[520:680, 220:380].any()


@pytest.mark.skipif(not (ROOT / "output" / "diagnostics" / "phase1_report.json").exists(), reason="run python -m backend.cad.phase1_pdf")
def test_phase1_report_on_erc_cad_pdf():
    r = json.loads((ROOT / "output" / "diagnostics" / "phase1_report.json").read_text(encoding="utf-8"))
    assert r["raster"]["dpi"] == 600 and r["gate_pass"] is True
    assert set(r["views"]) == {"elevation", "side", "plan"}
    assert abs(r["skew_deg"]) < 3
    assert r["not_to_scale_confirmed"] is True
    # the sheet is NOT TO SCALE: the raster must not be used metrically (spec 5.5)
    assert r["metric_tracing_allowed"] is False
    assert r["ocr"]["available"] in (True, False)
    # bar sections drawn as circles in the side elevation read as ~Ø23 at that view's fitted scale
    side = [c["diameter_mm"] for c in r["views"]["side"]["circles"]]
    assert any(abs(d - 23.0) < 1.0 for d in side)
    assert (ROOT / "output" / "cad" / "scan_trace.dxf").exists()
