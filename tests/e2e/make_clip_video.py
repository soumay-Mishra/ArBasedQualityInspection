"""Usage: python tests/e2e/make_clip_video.py <out_dir>/clip.mjpeg [--far]

--far: the part is seen from az 160 / el 62 / 280 mm, off-centre (about 125 deg from the Studio guide), so it
can only lock through the global auto-initialization.

Synthetic camera video: the twin on a textured table, through the browser's assumed-FOV K (1280x720),
starting 6 deg / 10 mm off the Studio guide pose, then moving slowly (handheld)."""
import sys, json, pathlib, numpy as np, cv2
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from backend.app.twin.render import pose_from_viewpoint
out = sys.argv[1]
d = json.load(open(ROOT / "backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json"))
V = np.array(d["vertices"], float); F = np.array(d["faces"])
W, H = 1280, 720
f = W / (2 * np.tan(np.radians(67) / 2))           # = assumedIntrinsics(1280, 720) in the browser
K = np.array([[f, 0, 640], [0, f, 360], [0, 0, 1.0]])
TARGET = np.array([54.6, 34.0, -7.0])
guide = pose_from_viewpoint(35, 48, 300, TARGET)
if "--far" in sys.argv:
    guide = pose_from_viewpoint(160, 62, 280, TARGET)
    guide[0, 3] += 25.0; guide[1, 3] -= 12.0
def rot(ax, ay, az):
    Rx = cv2.Rodrigues(np.array([ax, 0, 0.]))[0]; Ry = cv2.Rodrigues(np.array([0, ay, 0.]))[0]; Rz = cv2.Rodrigues(np.array([0, 0, az]))[0]
    return Rz @ Ry @ Rx
def perturb(P, r, t):
    c = P[:3, :3] @ TARGET + P[:3, 3]
    R = rot(*r); Q = P.copy()
    Q[:3, :3] = R @ P[:3, :3]; Q[:3, 3] = R @ (P[:3, 3] - c) + c + np.array(t)
    return Q
rng = np.random.default_rng(5)
bg = (rng.normal(0, 1, (H // 8, W // 8)) * 9 + 92).astype(np.float32)
bg = cv2.resize(bg, (W, H), interpolation=cv2.INTER_CUBIC)
cv2.line(bg, (0, 600), (W, 560), 60, 3)                       # table edge clutter
n = 220
with open(out, "wb") as fh:
    for i in range(n):
        s = i / n
        r = (0.06 * (1 - s) + 0.03 * np.sin(2 * np.pi * s), -0.07 * (1 - s) + 0.02 * np.sin(4 * np.pi * s), 0.05 * (1 - s))
        t = (8 * (1 - s) + 6 * np.sin(2 * np.pi * s), -6 * (1 - s), 10 * np.sin(np.pi * s))
        P = perturb(guide, r, t)
        Pc = V @ P[:3, :3].T + P[:3, 3]
        uv = np.c_[K[0, 0] * Pc[:, 0] / Pc[:, 2] + K[0, 2], K[1, 1] * Pc[:, 1] / Pc[:, 2] + K[1, 2]] * 2 + 0.5
        nrm = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); nrm /= np.linalg.norm(nrm, axis=1)[:, None] + 1e-12
        lam = np.clip(-(nrm @ P[:3, :3].T) @ np.array([0.3, -0.8, -0.5]) / 0.995, 0, 1)
        big = cv2.resize(bg, (W * 2, H * 2)).astype(np.uint8)
        pts = np.round(uv * 16).astype(np.int32); z = Pc[F, 2].mean(1)
        for k in np.argsort(-z):
            cv2.fillPoly(big, [pts[F[k]]], int(150 + 70 * lam[k]), shift=4)
        img = cv2.resize(big, (W, H), interpolation=cv2.INTER_AREA)
        img = cv2.GaussianBlur(img, (3, 3), 0.7)
        ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(img, cv2.COLOR_GRAY2BGR), [cv2.IMWRITE_JPEG_QUALITY, 92])
        fh.write(jpg.tobytes())
print("frames", n, "f", round(f, 2))
