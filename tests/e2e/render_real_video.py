"""Overlay the tracked twin on the real video (after realVideo.test.ts). Usage: python tests/e2e/render_real_video.py <dir> [out.mp4]"""
import sys, json, cv2, numpy as np
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]

S = sys.argv[1]
name = "track"
out_mp4 = sys.argv[2] if len(sys.argv) > 2 else None
meta = json.load(open(f"{S}/meta.json"))
rec = json.load(open(f"{S}/{name}.json"))
tm = json.load(open(ROOT / "backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json"))
V = np.array(tm["vertices"], float); F = np.array(tm["faces"])
K = meta["K"]; W, H = meta["W"], meta["H"]
cap = cv2.VideoCapture(meta["video"])
frames = {}
k = 0
while True:
    ok, f = cap.read()
    if not ok: break
    if k in set(meta["frames"]): frames[k] = cv2.resize(f, (W, H))
    k += 1
COL = {"TRACKING_GOOD": (0, 220, 0), "DEGRADED": (0, 200, 255), "NOT_TRACKED": (170, 170, 170)}
outs = []
for r in rec:
    img = frames[r["k"]].copy()
    P = np.array(r["pose"])
    Pc = V @ P[:3, :3].T + P[:3, 3]
    if (Pc[:, 2] > 10).all():
        uv = np.c_[K["fx"] * Pc[:, 0] / Pc[:, 2] + K["cx"], K["fy"] * Pc[:, 1] / Pc[:, 2] + K["cy"]]
        m = np.zeros((H, W), np.uint8)
        cv2.fillPoly(m, list(np.round(uv[F] * 4).astype(np.int32)), 255, shift=2)
        cs, _ = cv2.findContours(m, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
        cv2.drawContours(img, cs, -1, COL[r["state"]], 3)
    reg = r["region"] if r["region"] is not None else float("nan")
    cv2.putText(img, f"#{r['k']} {r['state']}", (12, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, COL[r["state"]], 3)
    cv2.putText(img, f"inl {r['inl']*100:.0f}% reg {reg:.2f}{' G' if r['fromGlobal'] else ''}", (12, 80), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (255, 255, 255), 2)
    outs.append(img)
idx = np.linspace(0, len(outs) - 1, 16).astype(int)
row1 = np.hstack([cv2.resize(outs[i], (160, 284)) for i in idx[:8]])
row2 = np.hstack([cv2.resize(outs[i], (160, 284)) for i in idx[8:]])
cv2.imwrite(f"{S}/{name}_contact.png", np.vstack([row1, row2]))
if out_mp4:
    vw = cv2.VideoWriter(out_mp4, cv2.VideoWriter_fourcc(*"mp4v"), 10, (W // 2, H // 2))
    for o in outs: vw.write(cv2.resize(o, (W // 2, H // 2)))
    vw.release()
print("rendered", len(outs))
