"""
Model-guided dimensional measurement on a registered keyframe (plan.md Phase 8).

Principle (deviation from the registered twin): the twin, rendered with a depth buffer at the registered
pose, predicts exactly where each feature's visible edge must appear (limbs of round bars included). For
each scanline the engine finds the predicted silhouette boundary, verifies with the depth buffer that the
boundary belongs to the feature (not an occluding part of the clip), searches the real image edge within a
few pixels of it, and converts the offset to millimetres:

  EDGE_PAIR_ACROSS_AXIS  bar diameter: actual = nominal + (offset_left + offset_right) * mm/px
  EXTREME_ALONG_AXIS     extreme surface: actual = nominal + sense * offset_outward * mm/px
  CENTRE_SHIFT           bar position:  actual = nominal + sense * shift_of_centre * mm/px
  NOT_OPTICALLY_OBSERVABLE -> UNMEASURED with the reason

Uncertainty (GUM, k = 2): scanline dispersion / sqrt(n), edge localisation (0.25 px), calibration scale
(0.2 % of the value) and registration residual (RMS px / sqrt 2).
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from backend.app.metrology.tolerance_evaluator import ToleranceEvaluator

EDGE_LOC_PX = 0.25
CAL_SCALE_REL = 0.002
MIN_STATIONS = 4
REAL_SEARCH_PX = 6          # real edge must lie within this distance of the predicted twin edge


# ------------------------------------------------------------------ rendering of the registered twin

DEPTH_SS = 2   # the predicted silhouette is rasterised at 2x: cv2.fillPoly's inclusive edge rule then
               # biases the predicted boundary by ~1/4 px instead of ~1/2 px at the image resolution


def render_twin_depth(verts: np.ndarray, faces, pose: np.ndarray, K: np.ndarray, width: int, height: int,
                      ss: int = DEPTH_SS) -> np.ndarray:
    """Depth (camera Z, mm) of the twin per pixel at `ss` x the image resolution, +inf outside.
    Painter's algorithm with sub-pixel polygon vertices; pixel centres follow the OpenCV convention."""
    Pc = verts @ pose[:3, :3].T + pose[:3, 3]
    tri = np.asarray(faces)
    z = Pc[tri, 2].mean(axis=1)
    keep = (Pc[tri, 2].min(axis=1) > 10)
    uv = np.c_[K[0, 0] * Pc[:, 0] / Pc[:, 2] + K[0, 2], K[1, 1] * Pc[:, 1] / Pc[:, 2] + K[1, 2]]
    uv = uv * ss + (ss - 1) / 2.0
    depth = np.full((height * ss, width * ss), np.inf, np.float32)
    pts = np.round(uv * 16).astype(np.int32)
    for i in np.argsort(-z):
        if keep[i]:
            cv2.fillPoly(depth, [pts[tri[i]]], float(z[i]), shift=4)
    return depth


# ------------------------------------------------------------------ helpers

def _bilinear(img: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    h, w = img.shape
    x = np.clip(x, 0, w - 1.001)
    y = np.clip(y, 0, h - 1.001)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    ax, ay = x - x0, y - y0
    return ((img[y0, x0] * (1 - ax) + img[y0, x0 + 1] * ax) * (1 - ay)
            + (img[y0 + 1, x0] * (1 - ax) + img[y0 + 1, x0 + 1] * ax) * ay)


def _project(K: np.ndarray, P: np.ndarray) -> np.ndarray:
    return np.array([K[0, 0] * P[0] / P[2] + K[0, 2], K[1, 1] * P[1] / P[2] + K[1, 2]])


def _twin_boundary(depth: np.ndarray, p0: np.ndarray, d: np.ndarray, max_px: float, z_ref: float, z_tol: float) -> Optional[float]:
    """Walk from p0 along d: position (px) where the twin mask ends, if the last inside pixel belongs to the
    feature (depth within z_tol of z_ref, i.e. not an occluding part). Sub-pixel by 0.25 px steps."""
    h, w = depth.shape
    ss = DEPTH_SS
    prev_inside = None
    for s in np.arange(-4.0, max_px, 0.5 / ss):
        x, y = (p0 + s * d) * ss + (ss - 1) / 2.0
        xi, yi = int(round(x)), int(round(y))
        if not (0 <= xi < w and 0 <= yi < h):
            return None
        inside = np.isfinite(depth[yi, xi])
        if prev_inside is not None and prev_inside[0] and not inside:
            return s - 0.25 / ss if abs(prev_inside[1] - z_ref) <= z_tol else None
        prev_inside = (inside, depth[yi, xi])
    return None


def _real_edge(img: np.ndarray, p: np.ndarray, d: np.ndarray) -> Optional[float]:
    """Offset (px along d) of the strongest gradient within +-REAL_SEARCH_PX of p (nearest preferred)."""
    t = np.arange(-REAL_SEARCH_PX - 1, REAL_SEARCH_PX + 1.01, 0.25)
    prof = _bilinear(img, p[0] + t * d[0], p[1] + t * d[1])
    g = np.abs(np.gradient(prof, 0.25))
    g[:4] = 0
    g[-4:] = 0
    wgt = g * np.exp(-(t ** 2) / (2 * (REAL_SEARCH_PX / 1.5) ** 2))
    i = int(np.argmax(wgt))
    if g[i] < 4.0:
        return None
    if 0 < i < len(g) - 1:
        a, b, c = g[i - 1], g[i], g[i + 1]
        den = a - 2 * b + c
        off = 0.5 * (a - c) / den if abs(den) > 1e-9 else 0.0
        return float(t[i] + np.clip(off, -0.5, 0.5) * 0.25)
    return float(t[i])


def _result(feature: Dict[str, Any], **kw) -> Dict[str, Any]:
    base = {"feature_id": feature["id"], "feature_name": f"{feature['id']} {feature['name']}",
            "nominal_mm": feature["nominal_mm"], "tol_upper_mm": feature["tol_upper_mm"],
            "tol_lower_mm": feature["tol_lower_mm"], "tol_source": feature["tol_source"],
            "actual_mm": None, "deviation_mm": None, "expanded_uncertainty_u_mm": None,
            "decision": "UNMEASURED", "stations": 0, "method": feature["measure"]["method"]}
    base.update(kw)
    return base


def _decide(feature: Dict[str, Any], actual: float, u_c: float) -> str:
    ev = ToleranceEvaluator(coverage_factor_k=2.0).evaluate_feature(
        feature_name=feature["name"], feature_type=feature["type"], nominal_mm=feature["nominal_mm"], actual_mm=actual,
        upper_tolerance_mm=feature["tol_upper_mm"], lower_tolerance_mm=feature["tol_lower_mm"],
        combined_std_uncertainty_mm=u_c, registration_fitness=0.95)
    return ev["decision"].value if hasattr(ev["decision"], "value") else str(ev["decision"])


def _finish(feature: Dict[str, Any], values: List[float], mm_per_px: float, reg_rms_px: float) -> Dict[str, Any]:
    arr = np.asarray(values, float)
    med = float(np.median(arr))
    mad = float(np.median(np.abs(arr - med))) * 1.4826
    keep = arr[np.abs(arr - med) <= 3 * max(mad, 0.05)]
    if len(keep) < MIN_STATIONS:
        return _result(feature, stations=int(len(keep)), reason="too few consistent edge observations")
    actual = float(np.median(keep))
    u_disp = float(np.std(keep, ddof=1) / np.sqrt(len(keep))) if len(keep) > 1 else 0.0
    u_edge = EDGE_LOC_PX * mm_per_px
    u_cal = CAL_SCALE_REL * abs(feature["nominal_mm"])
    u_reg = reg_rms_px * mm_per_px / np.sqrt(2)
    u_c = float(np.sqrt(u_disp ** 2 + u_edge ** 2 + u_cal ** 2 + u_reg ** 2))
    return _result(feature, actual_mm=round(actual, 3), deviation_mm=round(actual - feature["nominal_mm"], 3),
                   expanded_uncertainty_u_mm=round(2 * u_c, 3), decision=_decide(feature, actual, u_c),
                   stations=int(len(keep)),
                   uncertainty_budget_mm={"dispersion": round(u_disp, 4), "edge": round(u_edge, 4),
                                          "calibration": round(u_cal, 4), "registration": round(u_reg, 4)})


def _bar_scan(K, R, t, centre, axis):
    """Image scan direction across a round bar at `centre` (perpendicular to axis and viewing ray)."""
    Pc = R @ centre + t
    if Pc[2] <= 20:
        return None
    a = R @ axis
    a = a / np.linalg.norm(a)
    e = np.cross(a, Pc / np.linalg.norm(Pc))
    if np.linalg.norm(e) < 0.3:
        return None
    e /= np.linalg.norm(e)
    uc = _project(K, Pc)
    d = _project(K, Pc + e * 5.0) - uc
    L = np.linalg.norm(d)
    if L < 1e-6:
        return None
    return uc, d / L, Pc[2], 5.0 / L        # centre px, unit dir, depth, mm per px along d


# ------------------------------------------------------------------ public API

def measure_feature(gray: np.ndarray, pose: np.ndarray, K: np.ndarray, feature: Dict[str, Any],
                    depth: np.ndarray, reg_rms_px: float = 0.5) -> Dict[str, Any]:
    """Measure one feature on a registered keyframe. `depth` = render_twin_depth(...) for this pose."""
    m = feature["measure"]
    method = m["method"]
    if method == "NOT_OPTICALLY_OBSERVABLE":
        return _result(feature, reason=m.get("reason", "not observable"))
    img = gray.astype(np.float64)
    R, t = pose[:3, :3], pose[:3, 3]
    anchor = np.asarray(feature["anchor_mm"], float)
    axis = np.asarray(feature["axis"], float)
    axis /= np.linalg.norm(axis)

    if method in ("EDGE_PAIR_ACROSS_AXIS", "CENTRE_SHIFT"):
        r = (feature["nominal_mm"] if method == "EDGE_PAIR_ACROSS_AXIS" else float(m.get("bar_diameter_mm", 23.0))) / 2.0
        if method == "CENTRE_SHIFT":
            outward = np.asarray(m["outward"], float)
            bar_axis = np.cross(outward, [0.0, 1.0, 0.0])
            bar_axis = bar_axis / np.linalg.norm(bar_axis) if np.linalg.norm(bar_axis) > 1e-6 else np.array([1.0, 0, 0])
        else:
            bar_axis = axis
        vals, mmpp = [], []
        for s in np.linspace(-4.0, 4.0, 9):
            c = anchor + bar_axis * s
            sc = _bar_scan(K, R, t, c, bar_axis)
            if sc is None:
                continue
            uc, d, z, mm_per_px = sc
            max_px = 1.8 * r / mm_per_px + 6
            bl = _twin_boundary(depth, uc, -d, max_px, z, r + 4)
            br = _twin_boundary(depth, uc, d, max_px, z, r + 4)
            if bl is None or br is None:
                continue
            ol = _real_edge(img, uc - d * bl, -d)
            orr = _real_edge(img, uc + d * br, d)
            if ol is None or orr is None:
                continue
            if method == "EDGE_PAIR_ACROSS_AXIS":
                vals.append(feature["nominal_mm"] + (ol + orr) * mm_per_px)
            else:
                Pc = R @ c + t
                o3 = R @ outward
                do = _project(K, Pc + o3 * 5.0) - _project(K, Pc)
                Ld = float(np.linalg.norm(do))
                if Ld < 0.35 * 5.0 / mm_per_px:
                    continue
                shift_px = 0.5 * (orr - ol)                                   # centre shift along +d
                shift_mm_along_outward = shift_px * float(np.dot(d, do / Ld)) * 5.0 / Ld
                vals.append(feature["nominal_mm"] + float(m.get("sense", 1)) * shift_mm_along_outward)
            mmpp.append(mm_per_px)
        if len(vals) < MIN_STATIONS:
            return _result(feature, stations=len(vals), reason="bar edges not visible from this view")
        return _finish(feature, vals, float(np.median(mmpp)), reg_rms_px)

    if method == "EXTREME_ALONG_AXIS":
        outward = np.asarray(m["outward"], float)
        outward /= np.linalg.norm(outward)
        sense = float(m.get("sense", 1))
        P0 = R @ anchor + t
        if P0[2] <= 20:
            return _result(feature, reason="feature behind the camera")
        u0 = _project(K, P0)
        d = _project(K, R @ (anchor + outward * 5.0) + t) - u0
        L = float(np.linalg.norm(d))
        f_mean = 0.5 * (K[0, 0] + K[1, 1])
        if L < 0.35 * 5.0 * f_mean / P0[2]:
            return _result(feature, reason="measuring direction points at the camera; view the clip from the side")
        d /= L
        mm_per_px = 5.0 / L
        perp = np.array([-d[1], d[0]])
        vals = []
        for k in np.linspace(-5, 5, 9):
            p = u0 + perp * k
            b = _twin_boundary(depth, p, d, 40.0, P0[2], 25.0)
            if b is None:
                continue
            o = _real_edge(img, p + d * b, d)
            if o is not None:
                vals.append(feature["nominal_mm"] + sense * o * mm_per_px)
        if len(vals) < MIN_STATIONS:
            return _result(feature, stations=len(vals), reason="feature edge not visible from this view")
        return _finish(feature, vals, mm_per_px, reg_rms_px)

    return _result(feature, reason=f"unsupported method {method}")


def measure_edge_deviation(gray: np.ndarray, pose: np.ndarray, K: np.ndarray, point_mm, normal,
                           verts: np.ndarray, faces, reg_rms_px: float = 0.5,
                           depth: Optional[np.ndarray] = None) -> Dict[str, Any]:
    """Measurement Tool, real-edge mode: deviation (mm) of the real part's edge from the twin's edge at a
    tapped spot. The probe direction is the surface normal at the tap, projected perpendicular to the viewing
    ray (the direction in which the twin's silhouette is reached). Positive = the real part extends beyond
    the CAD surface (material excess), negative = the real edge lies inside the CAD outline.
    Stations: 9 parallel probes +-5 px around the tap; same GUM budget as the feature measurement."""
    P = np.asarray(point_mm, float)
    n = np.asarray(normal, float)
    n = n / (np.linalg.norm(n) or 1.0)
    R, t = pose[:3, :3], pose[:3, 3]
    Pc = R @ P + t
    info = {"id": "EDGE", "name": "Edge deviation at tapped point", "type": "LINEAR", "nominal_mm": 0.0,
            "tol_upper_mm": 1e6, "tol_lower_mm": -1e6, "tol_source": "n/a", "measure": {"method": "EDGE_DEVIATION"}}
    if Pc[2] <= 20:
        return {**_result(info, reason="point behind the camera"), "probe": None}
    cam_model = -R.T @ t                                    # camera centre in the twin frame
    view = P - cam_model
    view /= np.linalg.norm(view)
    out = n - np.dot(n, view) * view                         # surface normal in the image plane
    if np.linalg.norm(out) < 0.2:
        return {**_result(info, reason="the tapped surface faces the camera: tap closer to the part's outline"), "probe": None}
    out /= np.linalg.norm(out)
    if depth is None:
        depth = render_twin_depth(verts, faces, pose, K, gray.shape[1], gray.shape[0])
    img = gray.astype(np.float64)
    u0 = _project(K, Pc)
    d = _project(K, R @ (P + out * 5.0) + t) - u0
    L = float(np.linalg.norm(d))
    if L < 1e-6:
        return {**_result(info, reason="degenerate probe direction"), "probe": None}
    d /= L
    mm_per_px = 5.0 / L
    perp = np.array([-d[1], d[0]])
    vals, twin_pts, real_pts = [], [], []
    for k in np.linspace(-5, 5, 9):
        p = u0 + perp * k
        b = _twin_boundary(depth, p, d, 120.0, Pc[2], 30.0)
        if b is None:
            continue
        o = _real_edge(img, p + d * b, d)
        if o is None:
            continue
        vals.append(o * mm_per_px)
        twin_pts.append((p + d * b).tolist())
        real_pts.append((p + d * (b + o)).tolist())
    if len(vals) < MIN_STATIONS:
        return {**_result(info, stations=len(vals), reason="no clear real edge next to the twin outline here"), "probe": None}
    r = _finish(info, vals, mm_per_px, reg_rms_px)
    r["decision"] = None                                      # informative: no tolerance attached to a tap
    i = len(twin_pts) // 2
    r["probe"] = {"twin_edge_px": twin_pts[i], "real_edge_px": real_pts[i], "direction_px": d.tolist(),
                  "mm_per_px": round(mm_per_px, 4)}
    return r


def measure_keyframe(gray: np.ndarray, pose: np.ndarray, K: np.ndarray, features: List[Dict[str, Any]],
                     verts: np.ndarray, faces, reg_rms_px: float = 0.5) -> List[Dict[str, Any]]:
    depth = render_twin_depth(verts, faces, pose, K, gray.shape[1], gray.shape[0])
    return [measure_feature(gray, pose, K, f, depth, reg_rms_px) for f in features]


def aggregate_keyframes(
    results: List[Dict[str, Any]],
    feature: Dict[str, Any],
    verified: bool = True,
    approved: bool = True,
    max_spread_mm: float = 0.50,
) -> Dict[str, Any]:
    """Select the lowest-uncertainty valid observation without shrinking systematic uncertainty by sqrt(n)."""
    ok = [r for r in results if r.get("actual_mm") is not None]
    if not ok:
        reasons = sorted({r.get("reason", "") for r in results if r.get("reason")})
        return _result(feature, reason="; ".join(reasons) or "not measured", keyframes=len(results))

    # Pick the single best-quality observation rather than averaging correlated/duplicate frames.
    best = min(ok, key=lambda r: float(r.get("expanded_uncertainty_u_mm") or 1e9))
    actual = float(best["actual_mm"])
    u_exp = float(best["expanded_uncertainty_u_mm"])
    u_c = u_exp / 2.0

    vals = [float(r["actual_mm"]) for r in ok]
    spread = max(vals) - min(vals) if len(vals) > 1 else 0.0
    decs = {_decide(feature, float(r["actual_mm"]), float(r["expanded_uncertainty_u_mm"]) / 2.0) for r in ok}

    if not verified or not approved:
        decision = "UNCERTAIN"
        reason = "unverified_camera_or_provisional_tolerance"
    elif u_exp <= 0.0 or not np.isfinite(actual) or not np.isfinite(u_exp):
        decision = "UNCERTAIN"
        reason = "invalid_uncertainty"
    elif len(decs) > 1 or spread > max_spread_mm:
        decision = "UNCERTAIN"
        reason = "repeatability_or_decision_disagreement"
    else:
        decision = _decide(feature, actual, u_c)
        reason = best.get("reason", "")

    return _result(
        feature,
        actual_mm=round(actual, 3),
        deviation_mm=round(actual - feature["nominal_mm"], 3),
        expanded_uncertainty_u_mm=round(u_exp, 3),
        decision=decision,
        reason=reason,
        stations=int(best.get("stations", 0)),
        keyframes=len(ok),
    )
