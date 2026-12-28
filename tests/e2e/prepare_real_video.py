"""Decode a real clip video into the frames the app's tracker sees (plan.md Phase 13, real-footage validation).

Usage:  python tests/e2e/prepare_real_video.py erc_real_video.mp4 <out_dir> [--every 3]

Writes <out_dir>/fNNNN.u8 (grey, 640 px wide, as SessionScreen scales the stream), cNNNN.u8 (colourfulness
max-min of RGB, as sent to the worker for segmentation) and meta.json (size, frames, fps, default intrinsics:
67 deg FOV on the long side, as cameraCalibration.assumedIntrinsics). Then run:
  set VIDEO_DIR=<out_dir> && cd frontend && npx vitest run src/tracking/realVideo.test.ts
  python tests/e2e/render_real_video.py <out_dir> <out.mp4>
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("video")
ap.add_argument("out", type=Path)
ap.add_argument("--every", type=int, default=3, help="process every Nth frame (~10 fps from 30 fps)")
a = ap.parse_args()
a.out.mkdir(parents=True, exist_ok=True)
cap = cv2.VideoCapture(a.video)
fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
W, H, frames, k = 640, None, [], 0
while True:
    ok, f = cap.read()
    if not ok:
        break
    if k % a.every == 0:
        H = round(f.shape[0] * W / f.shape[1])
        f = cv2.resize(f, (W, H), interpolation=cv2.INTER_LINEAR)
        cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).tofile(a.out / f"f{k:04d}.u8")
        fi = f.astype(np.int16)
        (fi.max(2) - fi.min(2)).astype(np.uint8).tofile(a.out / f"c{k:04d}.u8")
        frames.append(k)
    k += 1
fpx = max(W, H) / (2 * np.tan(np.radians(67) / 2))
json.dump({"video": str(Path(a.video).resolve()), "W": W, "H": H, "frames": frames, "fps": fps,
           "K": {"fx": fpx, "fy": fpx, "cx": W / 2, "cy": H / 2, "width": W, "height": H}}, open(a.out / "meta.json", "w"))
print(f"{len(frames)} frames ({W}x{H}) -> {a.out}")
