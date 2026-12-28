"""
Sub-Pixel Edge Scanline Metrology Engine (Phase 8).
Projects CAD feature anchor & axis using validated pose + calibrated K,
extracts sub-pixel edge pairs along perpendicular scanlines with MAD outlier rejection,
back-projects to the CAD feature plane (mm), and computes GUM expanded uncertainty U.
"""

from typing import Dict, Any, List, Optional, Tuple
import numpy as np
import cv2
from backend.app.metrology.tolerance_evaluator import ToleranceEvaluator


def _subpixel_edge_peak(profile: np.ndarray) -> Optional[float]:
    """Parabolic sub-pixel peak localization on 1D gradient magnitude."""
    if len(profile) < 5:
        return None
    grad = np.abs(np.gradient(profile.astype(np.float64)))
    idx = int(np.argmax(grad))
    if idx <= 0 or idx >= len(grad) - 1:
        return float(idx)
    g0, g1, g2 = grad[idx - 1], grad[idx], grad[idx + 1]
    denom = 2.0 * (g0 - 2.0 * g1 + g2)
    if abs(denom) < 1e-6:
        return float(idx)
    offset = np.clip((g0 - g2) / denom, -0.5, 0.5)
    return float(idx + offset)


def measure_feature_scanlines(
    gray_image: np.ndarray,
    pose_4x4: np.ndarray,
    camera_matrix: np.ndarray,
    anchor_mm: np.ndarray,
    axis_3d: np.ndarray,
    nominal_mm: float,
    tol_upper_mm: float,
    tol_lower_mm: float,
    feature_name: str,
    feature_type: str = "LINEAR",
    search_len_mm: float = 14.0,
    n_scanlines: int = 16,
    pose_uncertainty_mm: float = 0.25,
) -> Dict[str, Any]:
    """
    Measure a single CAD feature via perpendicular image scanlines and GUM uncertainty.
    Returns actual_mm, deviation_mm, expanded_uncertainty_u_mm, decision, and valid_scanlines.
    """
    h_img, w_img = gray_image.shape[:2]
    R = pose_4x4[:3, :3]
    t = pose_4x4[:3, 3]

    # Transform anchor & axis into camera frame
    p_cam = R @ anchor_mm + t
    z_mm = float(p_cam[2])
    if z_mm <= 10.0:
        return {
            "feature_name": feature_name,
            "actual_mm": None,
            "deviation_mm": None,
            "expanded_uncertainty_u_mm": None,
            "decision": "UNCERTAIN",
            "valid_scanlines": 0,
            "reason": "Invalid negative/zero camera depth",
        }

    ax_norm = axis_3d / max(1e-6, float(np.linalg.norm(axis_3d)))
    # Choose perpendicular vector in image-plane (X-Y) for scanline direction
    ref = np.array([0.0, 0.0, 1.0]) if abs(ax_norm[2]) < 0.8 else np.array([1.0, 0.0, 0.0])
    perp_cad = np.cross(ax_norm, ref)
    perp_cad /= max(1e-6, float(np.linalg.norm(perp_cad)))

    fx, fy = float(camera_matrix[0, 0]), float(camera_matrix[1, 1])
    cx, cy = float(camera_matrix[0, 2]), float(camera_matrix[1, 2])

    widths_mm: List[float] = []
    half_span = nominal_mm * 0.5 + search_len_mm

    for s_idx in range(n_scanlines):
        offset_along_axis = ((s_idx / max(1, n_scanlines - 1)) - 0.5) * 6.0
        p_center_cad = anchor_mm + ax_norm * offset_along_axis
        p_left_cad = p_center_cad - perp_cad * half_span
        p_right_cad = p_center_cad + perp_cad * half_span

        p_l_cam = R @ p_left_cad + t
        p_r_cam = R @ p_right_cad + t
        p_c_cam = R @ p_center_cad + t
        if p_l_cam[2] <= 10.0 or p_r_cam[2] <= 10.0:
            continue

        u_l, v_l = fx * p_l_cam[0] / p_l_cam[2] + cx, fy * p_l_cam[1] / p_l_cam[2] + cy
        u_r, v_r = fx * p_r_cam[0] / p_r_cam[2] + cx, fy * p_r_cam[1] / p_r_cam[2] + cy

        line_len_px = float(np.hypot(u_r - u_l, v_r - v_l))
        if line_len_px < 12.0:
            continue

        n_samples = int(np.clip(line_len_px, 24, 160))
        xs = np.linspace(u_l, u_r, n_samples)
        ys = np.linspace(v_l, v_r, n_samples)
        valid_mask = (xs >= 0) & (xs < w_img - 1) & (ys >= 0) & (ys < h_img - 1)
        if not valid_mask.all():
            continue

        profile = gray_image[ys.astype(int), xs.astype(int)]
        mid = n_samples // 2
        left_peak = _subpixel_edge_peak(profile[:mid])
        right_peak = _subpixel_edge_peak(profile[mid:])
        if left_peak is None or right_peak is None:
            continue

        px_dist = (mid + right_peak) - left_peak
        mm_per_px = float(p_c_cam[2]) / max(1.0, (fx + fy) * 0.5)
        widths_mm.append(px_dist * mm_per_px)

    if len(widths_mm) < 4:
        return {
            "feature_name": feature_name,
            "actual_mm": None,
            "deviation_mm": None,
            "expanded_uncertainty_u_mm": None,
            "decision": "UNCERTAIN",
            "valid_scanlines": len(widths_mm),
            "reason": "Insufficient edge scanline observations",
        }

    arr = np.array(widths_mm, dtype=np.float64)
    med = float(np.median(arr))
    mad = float(np.median(np.abs(arr - med))) + 1e-6
    inliers = arr[np.abs(arr - med) <= 2.5 * 1.4826 * mad]
    if len(inliers) < 3:
        inliers = arr

    actual_mm = float(np.median(inliers))
    u_edge = float(np.std(inliers) / np.sqrt(len(inliers)))
    u_combined = float(np.hypot(u_edge, pose_uncertainty_mm))

    evaluator = ToleranceEvaluator(coverage_factor_k=2.0)
    eval_res = evaluator.evaluate_feature(
        feature_name=feature_name,
        feature_type=feature_type,
        nominal_mm=nominal_mm,
        actual_mm=actual_mm,
        upper_tolerance_mm=tol_upper_mm,
        lower_tolerance_mm=tol_lower_mm,
        combined_std_uncertainty_mm=u_combined,
        registration_fitness=0.95,
    )

    return {
        "feature_name": feature_name,
        "actual_mm": round(actual_mm, 3),
        "deviation_mm": round(actual_mm - nominal_mm, 3),
        "expanded_uncertainty_u_mm": round(float(eval_res["expanded_uncertainty_u_mm"]), 3),
        "decision": eval_res["decision"].value if hasattr(eval_res["decision"], "value") else str(eval_res["decision"]),
        "valid_scanlines": int(len(inliers)),
        "measurement_source": "EDGE_SCANLINE_MULTIVIEW",
    }
