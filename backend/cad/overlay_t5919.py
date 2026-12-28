"""
Overlay the T-5919 twin on the scanned drawing views (plan.md Phase 3.3, check 2).

Each view of erc_cad.pdf is scaled from its own dimension lines (the sheet is NOT TO SCALE, the
measured px/mm differs between and within views), then the twin silhouette is projected with the
same orthographic direction and drawn in red over the scan.

Output: drawings/T-5919/overlay_<view>.png and docs/twin_validation/overlay_summary.png, plus the
outline-to-ink distance statistics in docs/twin_validation/overlay_report.json (informative only).

Usage:  python -m backend.cad.overlay_t5919
"""
from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[2]
TWIN = ROOT / "backend" / "storage" / "twins" / "ERC-SOLIDWORKS-ECLIP" / "twin.stl"
VIEWS = ROOT / "drawings" / "T-5919" / "views"
OUT = ROOT / "docs" / "twin_validation"

# Per-view mapping canonical (X, Y, Z) mm -> crop pixels, from the dimension lines of each view:
#   elevation: D face x=58, 110.0 -> 705 px  (6.41 px/mm), baseline y=630; looking along Z
#   side:      leg axis x=410, baseline y=497, 68 -> 462 px (6.79 px/mm vertical),
#              34.7 -> 225 px (6.48), 48.7 -> 330 px (6.78) horizontal; looking along X (end A on the left)
#   plan:      D face x=72, 90 -> 513 px (5.70 px/mm), leg axis y=420; looking down -Y (toe at the top)
VIEW_MAPS = {
    "elevation": lambda p: np.column_stack([58 + 6.41 * p[:, 0], 630 - 6.41 * p[:, 1]]),
    "side": lambda p: np.column_stack([410 - np.where(p[:, 2] > 0, 6.48, 6.78) * p[:, 2], 497 - 6.79 * p[:, 1]]),
    "plan": lambda p: np.column_stack([72 + 5.70 * p[:, 0], 420 + 5.70 * p[:, 2]]),
}
PX_PER_MM = {"elevation": 6.41, "side": 6.7, "plan": 5.70}


def silhouette(mesh: trimesh.Trimesh, fn, shape) -> np.ndarray:
    mask = np.zeros(shape[:2], np.uint8)
    tri2d = fn(mesh.vertices)[mesh.faces]
    cv2.fillPoly(mask, np.round(tri2d).astype(np.int32), 255)
    return mask


def main() -> dict:
    OUT.mkdir(parents=True, exist_ok=True)
    mesh = trimesh.load(TWIN, force="mesh")
    report, tiles = {}, []
    for view, fn in VIEW_MAPS.items():
        scan = cv2.imread(str(VIEWS / f"{view}.png"))
        mask = silhouette(mesh, fn, scan.shape)
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
        contours = [c for c in contours if cv2.contourArea(c) > 200]
        over = scan.copy()
        tint = over.copy()
        tint[mask > 0] = (0.6 * tint[mask > 0] + 0.4 * np.array([255, 120, 40])).astype(np.uint8)
        over = tint
        cv2.drawContours(over, contours, -1, (0, 0, 255), 2)
        cv2.imwrite(str(ROOT / "drawings" / "T-5919" / f"overlay_{view}.png"), over)

        # informative: distance from the twin outline to the nearest drawing ink pixel
        gray = cv2.cvtColor(scan, cv2.COLOR_BGR2GRAY)
        ink = (gray < 110).astype(np.uint8)
        dist = cv2.distanceTransform(1 - ink, cv2.DIST_L2, 5)
        pts = np.vstack([c.reshape(-1, 2) for c in contours])
        pts = pts[(pts[:, 0] >= 0) & (pts[:, 1] >= 0) & (pts[:, 0] < scan.shape[1]) & (pts[:, 1] < scan.shape[0])]
        d_mm = dist[pts[:, 1], pts[:, 0]] / PX_PER_MM[view]
        report[view] = {
            "outline_points": int(len(pts)),
            "outline_to_ink_mm": {"median": round(float(np.median(d_mm)), 2), "p90": round(float(np.percentile(d_mm, 90)), 2),
                                  "max": round(float(d_mm.max()), 2)},
        }
        h = 520
        tiles.append(cv2.resize(over, (int(over.shape[1] * h / over.shape[0]), h)))
        cv2.putText(tiles[-1], view.upper(), (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 0, 200), 2)
    summary = np.hstack(tiles)
    cv2.imwrite(str(OUT / "overlay_summary.png"), summary)
    twin_dir = TWIN.parent
    cv2.imwrite(str(twin_dir / "overlay_summary.png"), summary)       # served with the twin (/storage/twins/...)
    report["note"] = ("Drawing is NOT TO SCALE; each view is scaled from its own dimension lines. Distances are informative "
                      "for undimensioned curves; dimensioned values are verified exactly in validation_report.json.")
    (OUT / "overlay_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    (twin_dir / "overlay_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


if __name__ == "__main__":
    print(json.dumps(main(), indent=2))
