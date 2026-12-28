"""
Offscreen rendering of the twin (report images, synthetic test camera).

`pose_from_viewpoint` matches frontend/src/tracking/modelTracker.ts (OpenCV camera_from_twin, mm).
`render_shaded` is sensor-exact: Lambert-shaded faces rasterised at ss x resolution and area-averaged.
"""
from __future__ import annotations

from typing import Optional, Sequence, Tuple

import cv2
import numpy as np

DEFAULT_TARGET = np.array([54.6, 34.0, -7.0])


def pose_from_viewpoint(az_deg: float, el_deg: float, dist_mm: float, target: Sequence[float] = DEFAULT_TARGET,
                        roll_deg: float = 0.0) -> np.ndarray:
    target = np.asarray(target, float)
    az, el = np.radians(az_deg), np.radians(el_deg)
    eye = target + dist_mm * np.array([np.cos(el) * np.sin(az), np.sin(el), np.cos(el) * np.cos(az)])
    f = (target - eye) / np.linalg.norm(target - eye)
    r = np.cross(f, [0, 1, 0])
    r /= np.linalg.norm(r)
    d = np.cross(f, r)
    if roll_deg:
        c, s = np.cos(np.radians(roll_deg)), np.sin(np.radians(roll_deg))
        r, d = c * r - s * d, s * r + c * d
    R = np.array([r, d, f])
    T = np.eye(4)
    T[:3, :3] = R
    T[:3, 3] = -R @ eye
    return T


def render_shaded(verts: np.ndarray, faces, pose: np.ndarray, K: np.ndarray, width: int, height: int,
                  background: int = 45, base: int = 150, gain: int = 60, ss: int = 4,
                  noise_sigma: float = 0.0, seed: int = 0, color: Optional[Tuple[int, int, int]] = None) -> np.ndarray:
    """Grayscale (or BGR if `color`) Lambert rendering with exact pixel coverage."""
    Ks = K.astype(float).copy()
    Ks[:2] *= ss
    Ks[0, 2] = K[0, 2] * ss + (ss - 1) / 2
    Ks[1, 2] = K[1, 2] * ss + (ss - 1) / 2
    Pc = verts @ pose[:3, :3].T + pose[:3, 3]
    uv = np.c_[Ks[0, 0] * Pc[:, 0] / Pc[:, 2] + Ks[0, 2], Ks[1, 1] * Pc[:, 1] / Pc[:, 2] + Ks[1, 2]]
    tri = np.asarray(faces)
    n = np.cross(verts[tri[:, 1]] - verts[tri[:, 0]], verts[tri[:, 2]] - verts[tri[:, 0]])
    n /= np.linalg.norm(n, axis=1)[:, None] + 1e-12
    nc = n @ pose[:3, :3].T
    light = np.array([0.3, -0.8, -0.5])
    light /= np.linalg.norm(light)
    lam = np.clip(-(nc @ light), 0, 1)
    depth = Pc[tri, 2].mean(axis=1)
    pts = np.round(uv * 16).astype(np.int32)
    if color is None:
        big = np.full((height * ss, width * ss), background, np.uint8)
        shade = (base + gain * lam).astype(int)
        for i in np.argsort(-depth):
            cv2.fillPoly(big, [pts[tri[i]]], int(shade[i]), shift=4)
    else:
        big = np.full((height * ss, width * ss, 3), background, np.uint8)
        col = np.asarray(color, float)
        for i in np.argsort(-depth):
            k = 0.45 + 0.55 * lam[i]
            cv2.fillPoly(big, [pts[tri[i]]], tuple(int(c * k) for c in col), shift=4)
    img = cv2.resize(big, (width, height), interpolation=cv2.INTER_AREA).astype(np.float64)
    img = cv2.GaussianBlur(img, (3, 3), 0.7)
    if noise_sigma > 0:
        img += np.random.default_rng(seed).normal(0, noise_sigma, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)
