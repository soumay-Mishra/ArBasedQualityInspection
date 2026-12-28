"""
Server-side silhouette view bank: the any-angle initialisation data of a twin, built once when the twin is built,
so phones only download it (no multi-second build on the device).

Exact port of frontend/src/tracking/silhouetteInit.ts (buildSilhouetteBankSteps, rasterSilhouette, normalise,
polarFFT, bankDistance); frontend/src/tracking/serverBank.test.ts checks that the two agree.

Files written next to the twin:
  silhouette_bank.json   header: version, f0, d0, target, NR, NH, count, views [{az, el, pose, area, offU, offV}]
  silhouette_bank.bin    float32 [count][3][NR*NH]: desc, re, im per view

  python -m backend.app.twin.silhouette_bank <PRODUCT_CODE> [--target x y z]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Optional, Sequence

import cv2
import numpy as np

from backend.app.twin.render import pose_from_viewpoint

N, NR, NA, NH, NORM_R = 128, 32, 128, 24, 34
F0, W, H = 500.0, 360, 360
VERSION = 1

_a = np.arange(NA)[:, None]
_h = np.arange(NH)[None, :]
COS = np.cos(2 * np.pi * _h * _a / NA)
SIN = np.sin(2 * np.pi * _h * _a / NA)
# polar sampling grid (identical for every view)
_rad = ((np.arange(NR) + 0.5) / NR) * (N / 2)
_th = 2 * np.pi * np.arange(NA) / NA
PX = N / 2 + _rad[:, None] * np.cos(_th)[None, :] - 0.5
PY = N / 2 + _rad[:, None] * np.sin(_th)[None, :] - 0.5


def bank_distance(V: np.ndarray, target: Sequence[float]) -> float:
    r = float(np.linalg.norm(V - np.asarray(target, float), axis=1).max())
    return max(250.0, r * F0 / (0.45 * W) + r)


def raster(V: np.ndarray, F: np.ndarray, pose: np.ndarray, ss: int = 4) -> Optional[np.ndarray]:
    """Union of all projected faces; a pixel is set when its centre (x+0.5, y+0.5) lies in a triangle (the app's
    rule). OpenCV fills boundary pixels inclusively, so the faces are filled at `ss` x resolution and each pixel
    takes the majority of its 2x2 central sub-pixels: the boundary bias shrinks by `ss`."""
    P = V @ pose[:3, :3].T + pose[:3, 3]
    if (P[:, 2] < 10).any():
        return None
    u = W / 2 + F0 * P[:, 0] / P[:, 2]
    v = H / 2 + F0 * P[:, 1] / P[:, 2]
    pts = np.round(np.stack([u * ss - 0.5, v * ss - 0.5], 1) * 16).astype(np.int32)   # cv2 pixel centres are integers
    m = np.zeros((H * ss, W * ss), np.uint8)
    for tri in pts[F]:
        cv2.fillConvexPoly(m, tri, 1, lineType=cv2.LINE_8, shift=4)
    a, b = ss // 2 - 1, ss // 2
    c = m[a::ss, a::ss].astype(np.int16) + m[a::ss, b::ss] + m[b::ss, a::ss] + m[b::ss, b::ss]
    return (c >= 2).astype(np.uint8)


def normalise(mask: np.ndarray, area: int, cx: float, cy: float) -> np.ndarray:
    s = NORM_R / np.sqrt(area)
    i = np.arange(N)
    acc = np.zeros((N, N))
    for sj in (0, 1):
        for si in (0, 1):
            x = np.floor(cx + (i + 0.25 + 0.5 * si - N / 2) / s).astype(int)[None, :].repeat(N, 0)
            y = np.floor(cy + (i + 0.25 + 0.5 * sj - N / 2) / s).astype(int)[:, None].repeat(N, 1)
            ok = (x >= 0) & (y >= 0) & (x < W) & (y < H)
            val = np.zeros((N, N))
            val[ok] = mask[y[ok], x[ok]]
            acc += val
    return acc / 4


def polar_fft(nm: np.ndarray):
    x0, y0 = np.floor(PX).astype(int), np.floor(PY).astype(int)
    fx, fy = PX - x0, PY - y0

    def g(xx, yy):
        ok = (xx >= 0) & (yy >= 0) & (xx < N) & (yy < N)
        out = np.zeros(xx.shape)
        out[ok] = nm[yy[ok], xx[ok]]
        return out
    ring = (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy
    re = ring @ COS                      # (NR, NH)
    im = -(ring @ SIN)
    desc = np.hypot(re, im)
    desc[:, 0] *= 0.5
    n = np.sqrt((desc ** 2).sum()) or 1.0
    return desc / n, re, im


def build_bank(V: np.ndarray, F: np.ndarray, target: Sequence[float], az_step: int = 10, el_step: int = 10):
    target = [float(t) for t in target]
    d0 = bank_distance(V, target)
    views, arrays = [], []
    for el in range(-85, 86, el_step):
        for az in range(0, 360, az_step):
            pose = pose_from_viewpoint(az, el, d0, target)
            m = raster(V, F, pose)
            if m is None:
                continue
            ys, xs = np.nonzero(m)
            area = len(xs)
            if area < 50:
                continue
            cx, cy = float(xs.mean() + 0.5), float(ys.mean() + 0.5)
            desc, re, im = polar_fft(normalise(m, area, cx, cy))
            views.append({"az": az, "el": el, "pose": np.round(pose, 9).tolist(), "area": area,
                          "offU": cx - W / 2, "offV": cy - H / 2})
            arrays.append(np.stack([desc.ravel(), re.ravel(), im.ravel()]))
    header = {"version": VERSION, "f0": F0, "d0": d0, "target": target, "NR": NR, "NH": NH, "count": len(views), "views": views}
    return header, np.asarray(arrays, np.float32)


def write_bank(twin_dir: Path, target: Sequence[float]) -> dict:
    tm = json.loads((twin_dir / "tracking_model.json").read_text(encoding="utf-8"))
    sil = tm.get("silhouette") or tm
    V = np.asarray(sil["vertices"], float).reshape(-1, 3)
    F = np.asarray(sil["faces"], np.int32).reshape(-1, 3)
    header, data = build_bank(V, F, target)
    (twin_dir / "silhouette_bank.bin").write_bytes(data.tobytes())
    (twin_dir / "silhouette_bank.json").write_text(json.dumps(header), encoding="utf-8")
    return {"views": header["count"], "d0": round(header["d0"], 1), "bytes": int(data.nbytes)}


def main() -> None:
    from backend.app.twin import repository as twin
    ap = argparse.ArgumentParser()
    ap.add_argument("product_code")
    ap.add_argument("--target", nargs=3, type=float)
    a = ap.parse_args()
    m = twin.manifest(a.product_code)
    target = a.target or (m.get("recommended_viewpoint") or {}).get("target_mm")
    if target is None:
        from backend.app.api.v1.ar import DEFAULT_VIEWPOINT
        target = DEFAULT_VIEWPOINT["target_mm"]
    print(a.product_code, write_bank(twin.twin_dir(a.product_code), target))


if __name__ == "__main__":
    main()
