"""
Conservative Interval Classification, Required-Method Disposition & Reference Projection
(VisionInspect_Engineering_Guide_v2.pdf, Sections 01, 02, 04).
"""

from decimal import Decimal
from typing import Dict, Iterable, List, Optional, Sequence, Tuple
import numpy as np


def decide(value: Decimal, u_expanded: Decimal, limits: Tuple[Decimal, Decimal]) -> str:
    """
    Classify a single validated feature interval [value - U, value + U] against absolute [lo, hi].
    Refuses non-finite inputs, unsupported zero/negative uncertainty, or inverted limits.
    """
    lo, hi = limits
    vals = (value, u_expanded, lo, hi)
    # guide v4 ch.25: invalid numbers, unsupported U or inverted limits HOLD the feature (data problem, not a verdict)
    if not all(isinstance(v, Decimal) and v.is_finite() for v in vals):
        return "HOLD"
    if u_expanded <= Decimal("0") or lo > hi:
        return "HOLD"
    low_end = value - u_expanded
    high_end = value + u_expanded
    if low_end >= lo and high_end <= hi:
        return "PASS"
    if high_end < lo or low_end > hi:
        return "FAIL"
    return "REVIEW"


def feature(
    rows: Sequence[Tuple[Decimal, Decimal, bool]],
    limits: Tuple[Decimal, Decimal],
    calibrated: bool,
    approved_method: bool,
    max_spread_mm: Decimal = Decimal("0.50"),
) -> Dict[str, object]:
    """
    Conservatively classify observations from one physical station without averaging.
    Repeating a borderline reading (e.g. 16x) never shrinks uncertainty or flips REVIEW to PASS.
    """
    if not rows:
        return {"decision": "UNMEASURED", "reason": "missing_observation"}   # guide v4 ch.25
    if not calibrated or not approved_method:
        return {"decision": "REVIEW", "reason": "uncalibrated_or_unapproved"}

    decisions = set()
    values: List[Decimal] = []
    for val, u_exp, valid in rows:
        if not valid:
            return {"decision": "REVIEW", "reason": "invalid_observation"}
        d = decide(val, u_exp, limits)
        if d == "HOLD":
            return {"decision": "HOLD", "reason": "invalid_observation_values"}
        decisions.add(d)
        values.append(val)

    if len(decisions) > 1:
        return {"decision": "REVIEW", "reason": "disagreeing_decision_categories"}

    if max(values) - min(values) > max_spread_mm:
        return {"decision": "REVIEW", "reason": "repeatability_spread_exceeded"}

    only_dec = next(iter(decisions))
    return {"decision": only_dec, "reason": "ok"}


def disposition(
    required_keys: Iterable[Tuple[str, ...]],
    results: Dict[Tuple[str, ...], str],
    holds: Optional[Iterable[str]] = None,
) -> str:
    """
    Required-method check (Guide v2 Section 04 + Update 3 Q04):
    - Evaluates active holds and FAILs first (independent of dict insertion order).
    - Empty plan or any absent required method -> INCOMPLETE.
    - Any non-PASS / unresolved / extra result -> REVIEW.
    - All required methods PASS -> AWAITING_APPROVAL (never auto-releases a lot).
    """
    if (holds and any(holds)) or "FAIL" in results.values():
        return "HOLD"

    req_set = set(required_keys)
    if not req_set or (req_set - results.keys()):
        return "INCOMPLETE"

    if req_set != results.keys() or set(results.values()) != {"PASS"}:
        return "REVIEW"

    return "AWAITING_APPROVAL"


def project(K: np.ndarray, T: np.ndarray, points_mm: np.ndarray) -> np.ndarray:
    """
    Numerical reference projection (Guide v2 Section 02):
    Projects Nx3 physical points (mm) via 3x3 K and 4x4 camera_from_part T.
    Checks matrix shapes, finite values, proper rigid rotation, and positive depth.
    """
    K = np.asarray(K, dtype=np.float64)
    T = np.asarray(T, dtype=np.float64)
    pts = np.asarray(points_mm, dtype=np.float64)
    if K.shape != (3, 3) or T.shape != (4, 4) or pts.ndim != 2 or pts.shape[1] != 3:
        raise ValueError("Invalid shapes for K (3x3), T (4x4), or points_mm (Nx3).")
    if not (np.isfinite(K).all() and np.isfinite(T).all() and np.isfinite(pts).all()):
        raise ValueError("Non-finite values in K, T, or points_mm.")

    R = T[:3, :3]
    if not np.allclose(R.T @ R, np.eye(3), atol=1e-4) or abs(np.linalg.det(R) - 1.0) > 1e-3:
        raise ValueError("T[:3, :3] is not a proper rigid rotation (SO(3)).")

    p_cam = (R @ pts.T + T[:3, 3:4]).T
    if (p_cam[:, 2] <= 0.0).any():
        raise ValueError("Non-positive depth in camera frame.")

    uvw = (K @ p_cam.T).T
    return uvw[:, :2] / uvw[:, 2:3]
