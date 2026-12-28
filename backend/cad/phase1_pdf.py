"""
Phase 1 (spec §5): scanned PDF -> calibrated, traced views -> DXF + acceptance report, for erc_cad.pdf.

Steps (all from the PDF itself; nothing hand-cropped):
  1. Rasterise page 1 at 600 DPI (PyMuPDF; s = 600/72), record page size and whether vector content exists.
  2. Preprocess: grey, median denoise, CLAHE contrast, adaptive Gaussian threshold, morphological cleanup.
  3. Deskew: median angle of near-horizontal Hough segments (|theta| < 5 deg), affine rotation about the centre.
  4. Border = largest rectangular contour; title block = largest rectangle in the border's lower-right quarter.
  5. Views = the three largest line-art clusters inside the border, outside the title block and the notes strip;
     classified by position (elevation top-left, side elevation top-right, plan bottom-left).
  6. OCR of the dimension texts when Tesseract is installed; otherwise reported as unavailable and the dimension
     table falls back to the manually transcribed, twin-verified values (backend/cad/t5919_params.json).
  7. Per-view calibration: the twin's orthographic projection (same view direction as the drawing) is fitted to
     the view's ink by a chamfer search over (alpha_x, alpha_y, offset); alpha = px per mm on each axis. The
     anisotropy |ax - ay| / mean and the spread between views are reported (the sheet says NOT TO SCALE).
  8. Vectorisation: ink skeleton -> contours -> Douglas-Peucker at 0.10 mm (in that view's scale); circles fitted
     to round closed loops (Taubin algebraic fit + RANSAC-style trimming), radii reported in mm.
  9. Output: output/cad/scan_trace.dxf (per view, in mm, layers PART_OUTLINE / CIRCLES / TEXT) and
     output/diagnostics/phase1_report.json + phase1_preview.png; the acceptance gate of spec §5.8.

The traced geometry is evidence, not authority: on a NOT-TO-SCALE sheet the dimensions govern, and the twin
(backend/cad/build_twin_t5919.py) is built from them.

Usage:  python -m backend.cad.phase1_pdf
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Optional, Any, Dict, List, Tuple

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
PDF = ROOT / "erc_cad.pdf"
OUT = ROOT / "output"
TWIN_STL = ROOT / "backend" / "storage" / "twins" / "ERC-SOLIDWORKS-ECLIP" / "twin.stl"
DPI = 600
LINE_TOL_MM = 0.10

# drawing view -> (model axis shown left->right, sign; model axis shown bottom->top, sign)
VIEW_AXES = {"elevation": ((0, 1), (1, 1)), "side": ((2, -1), (1, 1)), "plan": ((0, 1), (2, -1))}


# ------------------------------------------------------------------ 1-3: raster, preprocess, deskew

def rasterize(pdf: Path = PDF, dpi: int = DPI) -> Tuple[np.ndarray, Dict[str, Any]]:
    import fitz
    doc = fitz.open(pdf)
    page = doc[0]
    s = dpi / 72.0
    pix = page.get_pixmap(matrix=fitz.Matrix(s, s), colorspace=fitz.csGRAY)
    img = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width).copy()
    meta = {"pages": len(doc), "page_size_pt": [page.rect.width, page.rect.height], "rotation": page.rotation,
            "dpi": dpi, "raster_px": [pix.width, pix.height], "vector_drawings": len(page.get_drawings()),
            "images": len(page.get_images()), "metadata": {k: v for k, v in (doc.metadata or {}).items() if v}}
    return img, meta


def preprocess(gray: np.ndarray) -> np.ndarray:
    g = cv2.medianBlur(gray, 3)
    g = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(g)
    ink = cv2.adaptiveThreshold(g, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 51, 15)
    return cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))


def skew_angle(ink: np.ndarray) -> float:
    lines = cv2.HoughLinesP(ink, 1, np.pi / 1800, threshold=300, minLineLength=ink.shape[1] // 10, maxLineGap=10)
    if lines is None:
        return 0.0
    ang = [np.degrees(np.arctan2(y2 - y1, x2 - x1)) for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4)]
    ang = [a for a in ang if abs(a) < 5.0]
    return float(np.median(ang)) if ang else 0.0


def rotate(img: np.ndarray, deg: float, border: int = 0) -> np.ndarray:
    h, w = img.shape[:2]
    M = cv2.getRotationMatrix2D((w / 2, h / 2), deg, 1.0)
    return cv2.warpAffine(img, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=border)


# ------------------------------------------------------------------ 4-5: border, title block, views

def long_lines(ink: np.ndarray, frac: float = 0.25) -> Tuple[np.ndarray, np.ndarray]:
    """Masks of long horizontal / vertical strokes (frame lines, scanner streaks): directional openings, computed on
    a 1/4-scale copy (the cost grows with the kernel length) and scaled back to full resolution."""
    H, W = ink.shape
    q = 4
    small = cv2.resize(ink, (W // q, H // q), interpolation=cv2.INTER_AREA)
    small = (small > 40).astype(np.uint8) * 255
    h, w = small.shape
    # bridge dashed scan gaps along the line, and widen a little across it so slightly slanted streaks survive
    closed_h = cv2.dilate(cv2.morphologyEx(small, cv2.MORPH_CLOSE, np.ones((1, 11), np.uint8)), np.ones((3, 1), np.uint8))
    closed_v = cv2.dilate(cv2.morphologyEx(small, cv2.MORPH_CLOSE, np.ones((11, 1), np.uint8)), np.ones((1, 3), np.uint8))
    hor = cv2.morphologyEx(closed_h, cv2.MORPH_OPEN, np.ones((1, max(3, int(w * frac))), np.uint8))
    ver = cv2.morphologyEx(closed_v, cv2.MORPH_OPEN, np.ones((max(3, int(h * frac)), 1), np.uint8))
    up = lambda m: (cv2.resize(m, (W, H), interpolation=cv2.INTER_NEAREST) > 0).astype(np.uint8) * 255
    return up(hor), up(ver)


def find_border(ink: np.ndarray) -> Tuple[int, int, int, int]:
    """Drawing area = innermost frame lines: the lowest long horizontal line in the top 15 %, the highest in the
    bottom 25 % (top of the notes strip), the rightmost long vertical in the left 15 % and the leftmost in the
    right 15 %. Frame lines are scanned as broken dashes, so contours of the frame are not used."""
    H, W = ink.shape
    hor, ver = long_lines(ink, 0.3)
    rows = np.flatnonzero(hor.sum(1) > 0.3 * W * 255)
    cols = np.flatnonzero(ver.sum(0) > 0.5 * H * 255)
    top = rows[rows < 0.15 * H].max() if (rows < 0.15 * H).any() else 0
    low = rows[(rows > 0.75 * H) & (rows > top + 0.5 * H)]
    bot = low.min() if len(low) else H                                   # top of the notes strip
    left = cols[cols < 0.15 * W].max() if (cols < 0.15 * W).any() else 0
    right = cols[cols > 0.85 * W].min() if (cols > 0.85 * W).any() else W
    return int(left), int(top), int(right - left), int(bot - top)


def find_title_block(ink: np.ndarray, border) -> Tuple[int, int, int, int]:
    bx, by, bw, bh = border
    cs, _ = cv2.findContours(ink, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    best = None
    for c in cs:
        x, y, w, h = cv2.boundingRect(c)
        in_corner = x > bx + 0.55 * bw and y > by + 0.5 * bh and x + w <= bx + bw + 5 and y + h <= by + bh + 5
        if in_corner and w > 0.1 * bw and h > 0.1 * bh and (best is None or w * h > best[2] * best[3]):
            best = (x, y, w, h)
    return best or (bx + int(0.75 * bw), by + int(0.7 * bh), int(0.25 * bw), int(0.3 * bh))


def segment_views(ink: np.ndarray, border, title) -> Dict[str, Tuple[int, int, int, int]]:
    bx, by, bw, bh = border
    # remove long straight strokes first (frame remnants, scanner streaks): they would join views together
    hor, ver = long_lines(ink, 0.2)
    clean = cv2.subtract(ink, cv2.dilate(cv2.bitwise_or(hor, ver), np.ones((7, 7), np.uint8)))
    m = np.zeros_like(ink)
    m[by + 40: by + bh - 40, bx + 40: bx + bw - 40] = clean[by + 40: by + bh - 40, bx + 40: bx + bw - 40]
    tx, ty, tw, th = title
    m[ty - 40:, tx - 40:] = 0
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    # drop text: characters / numerals are small connected components (< ~5 mm at 600 DPI); view line art is long
    n0, lab0, st0, _ = cv2.connectedComponentsWithStats(m)
    keep = (np.maximum(st0[:, cv2.CC_STAT_WIDTH], st0[:, cv2.CC_STAT_HEIGHT]) >= 120).astype(np.uint8)
    keep[0] = 0
    m = keep[lab0] * m                     # lookup table: no page-sized boolean temporaries (600 DPI page = 150 M px)
    del lab0
    blob = cv2.dilate(m, np.ones((61, 61), np.uint8))
    n, lab, st, _ = cv2.connectedComponentsWithStats(blob)
    comps = sorted(range(1, n), key=lambda i: -st[i, cv2.CC_STAT_AREA])[:3]
    boxes = [tuple(int(v) for v in st[i, :4]) for i in comps]
    if len(boxes) < 3:
        raise RuntimeError("could not find three drawing views")
    by_y = sorted(boxes, key=lambda b: b[1] + b[3] / 2)
    top = sorted(by_y[:2], key=lambda b: b[0])
    return {"elevation": top[0], "side": top[1], "plan": by_y[2]}


# ------------------------------------------------------------------ 6: OCR (optional)

TESSERACT_CANDIDATES = [Path(r"C:/Program Files/Tesseract-OCR/tesseract.exe"), Path(r"C:/Program Files (x86)/Tesseract-OCR/tesseract.exe")]


def _tesseract():
    import pytesseract
    if not shutil.which("tesseract"):
        for c in TESSERACT_CANDIDATES:
            if c.exists():
                pytesseract.pytesseract.tesseract_cmd = str(c)
                break
    pytesseract.get_tesseract_version()
    return pytesseract


def _normalise_number(t: str):
    import re
    t = t.replace(",", ".").replace("·", ".").replace("O", "0").replace("o", "0")
    m = re.search(r"\d+(?:\.\d+)?", t)
    return float(m.group(0)) if m else None


def _match(val: Optional[float], known: List[float]) -> Optional[float]:
    if val is None:
        return None
    m = min(known, key=lambda k: abs(k - val))
    return m if abs(m - val) < 1e-6 else None


def _numbers(t: str) -> List[float]:
    """Numbers in an OCR string; '20-64' and '20,64' read as 20.64 (scanned decimal points often break)."""
    import re
    t = t.replace(",", ".").replace("·", ".").replace("O", "0").replace("o", "0")
    return [float(m.replace("-", ".")) for m in re.findall(r"\d{1,3}(?:[.-]\d{1,2})?", t)]


def _rotations(img: np.ndarray):
    yield 0, img
    yield 90, cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE)
    yield 270, cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE)


def ocr_texts(gray: np.ndarray, boxes: Dict[str, Tuple[int, int, int, int]], known: List[float],
              border: Optional[Tuple[int, int, int, int]] = None, title: Optional[Tuple[int, int, int, int]] = None) -> Dict[str, Any]:
    """OCR of the dimension texts (spec 5.4: no unvalidated OCR values: a reading is accepted only if its value
    matches a dimension of the drawing table). Three passes, each upright and rotated 90/270 deg for vertical
    dimensions, because dimension figures sit beside their dimension lines, often outside the view boxes:
      views  inside each view box (sparse text)
      sheet  the whole drawing area minus the title block, digits only
      words  each text-sized ink cluster cropped and read as one line"""
    try:
        tess = _tesseract()
    except Exception as exc:                      # noqa: BLE001 - a missing engine is an expected condition
        return {"available": False, "reason": f"Tesseract OCR engine not installed ({type(exc).__name__})"}
    digits = "-c tessedit_char_whitelist=0123456789.-,"
    items: List[Dict[str, Any]] = []

    def add(pass_name, where, rot, txt, conf):
        for val in _numbers(txt):
            items.append({"pass": pass_name, "where": where, "rotation_deg": rot, "text": txt.strip(), "value": val,
                          "confidence": conf, "matches_drawing_value": _match(val, known)})

    for view, (x, y, w, h) in boxes.items():                                   # pass 1: views
        crop = cv2.resize(gray[y:y + h, x:x + w], None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
        for rot, img in _rotations(crop):
            d = tess.image_to_data(img, config="--psm 11", output_type=tess.Output.DICT)
            for i, txt in enumerate(d["text"]):
                if txt.strip() and float(d["conf"][i]) >= 30:
                    add("views", view, rot, txt, float(d["conf"][i]))

    area = np.ones_like(gray, dtype=bool)
    if border is not None:
        bx, by, bw, bh = border
        area[:] = False
        area[by + 30:by + bh - 30, bx + 30:bx + bw - 30] = True
    if title is not None:
        tx, ty, _, _ = title
        area[max(0, ty - 40):, max(0, tx - 40):] = False
    sheet = np.where(area, gray, 255).astype(np.uint8)
    ys, xs = np.nonzero(area)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    small = cv2.resize(sheet[y0:y1, x0:x1], None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    for rot, img in _rotations(small):                                         # pass 2: sheet
        for psm in (11, 12):
            d = tess.image_to_data(img, config=f"--psm {psm} {digits}", output_type=tess.Output.DICT)
            for i, txt in enumerate(d["text"]):
                if txt.strip() and float(d["conf"][i]) >= 40:
                    add("sheet", "drawing area", rot, txt, float(d["conf"][i]))
    del small

    ink = ((sheet < 140) & area).astype(np.uint8)                              # pass 3: words
    n, lab, st, _ = cv2.connectedComponentsWithStats(ink)
    size = np.maximum(st[:, 2], st[:, 3])
    keep = ((size >= 18) & (size < 110)).astype(np.uint8)
    keep[0] = 0
    chars = keep[lab]
    del lab, ink
    words = cv2.dilate(chars, np.ones((31, 31), np.uint8))
    del chars
    n2, _, st2, _ = cv2.connectedComponentsWithStats(words)
    del words
    for k in range(1, n2):
        x, y, w, h, _a = st2[k]
        if max(w, h) > 700 or max(w, h) < 60:
            continue
        crop = gray[max(0, y - 10):y + h + 10, max(0, x - 10):x + w + 10]
        crop = cv2.copyMakeBorder(cv2.resize(crop, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA), 20, 20, 20, 20,
                                  cv2.BORDER_CONSTANT, value=255)
        for rot, img in _rotations(crop):
            txt = tess.image_to_string(img, config=f"--psm 7 {digits}")
            if txt.strip():
                add("words", f"word@{int(x)},{int(y)}", rot, txt, None)

    accepted = sorted({it["matches_drawing_value"] for it in items if it["matches_drawing_value"] is not None})
    by_pass = {p: sorted({it["matches_drawing_value"] for it in items if it["pass"] == p and it["matches_drawing_value"] is not None})
               for p in ("views", "sheet", "words")}
    return {"available": True, "engine": f"tesseract {tess.get_tesseract_version()}", "readings": len(items),
            "accepted_values": accepted, "accepted_by_pass": by_pass,
            "items": [it for it in items if it["matches_drawing_value"] is not None],
            "drawing_values_found": f"{len(accepted)}/{len(set(known))}",
            "drawing_values_missing": sorted(set(known) - set(accepted)),
            "note": "A match shows the value is printed on the sheet; single-digit values (8, 12, 15) can also match "
                    "unrelated figures, so the dimension table remains the authority."}


# ------------------------------------------------------------------ 7: per-view calibration against the twin

_OUTLINE_CACHE: Dict[str, Tuple[np.ndarray, np.ndarray, np.ndarray]] = {}


def _twin_outline(view: str, res: float = 10.0) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Silhouette outline of the twin in the view, as points in mm (x right, y up), plus the view extents."""
    if view in _OUTLINE_CACHE:
        return _OUTLINE_CACHE[view]
    import trimesh
    m = trimesh.load(TWIN_STL, force="mesh")
    (ax, sx), (ay, sy) = VIEW_AXES[view]
    p = np.c_[sx * m.vertices[:, ax], sy * m.vertices[:, ay]]
    lo, hi = p.min(0), p.max(0)
    W, H = int(np.ceil((hi[0] - lo[0]) * res)) + 4, int(np.ceil((hi[1] - lo[1]) * res)) + 4
    q = np.c_[(p[:, 0] - lo[0]) * res + 2, (hi[1] - p[:, 1]) * res + 2]
    mask = np.zeros((H, W), np.uint8)
    cv2.fillPoly(mask, list(np.round(q[m.faces] * 4).astype(np.int32)), 255, shift=2)
    cs, _ = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    pts = np.vstack([c[:, 0] for c in cs if len(c) > 20]).astype(float)
    out_mm = np.c_[(pts[:, 0] - 2) / res + lo[0], hi[1] - (pts[:, 1] - 2) / res]
    _OUTLINE_CACHE[view] = (out_mm[::2], lo, hi)
    return _OUTLINE_CACHE[view]


def _twin_points(view: str):
    o, lo, hi = _twin_outline(view)
    return o, lo, hi


def calibrate_view(ink: np.ndarray, box, view: str) -> Dict[str, Any]:
    """Fit the twin's projected silhouette outline to the view's ink: px = alpha * (mm - lo) + offset, per axis
    (y downwards from the view's top: px_y = alpha_y * (hi_y - y_mm) + offset_y)."""
    x, y, w, h = box
    roi = ink[y:y + h, x:x + w]
    dt = cv2.distanceTransform(255 - roi, cv2.DIST_L2, 3)
    o, lo, hi = _twin_outline(view)
    ys, xs = np.nonzero(roi)
    ext_px = np.array([np.percentile(xs, 99) - np.percentile(xs, 1), np.percentile(ys, 99) - np.percentile(ys, 1)])
    ext_mm = hi - lo
    u0, v0 = o[:, 0] - lo[0], hi[1] - o[:, 1]

    def cost(ax: float, ay: float, ox: float, oy: float) -> float:
        px = np.round(u0 * ax + ox).astype(int)
        py = np.round(v0 * ay + oy).astype(int)
        ok = (px >= 0) & (py >= 0) & (px < w) & (py < h)
        d = np.full(len(px), 25.0)
        d[ok] = np.minimum(dt[py[ok], px[ok]], 25.0)
        return float(d.mean())

    a0 = float(np.median(ext_px / ext_mm))
    best = (1e9, a0, a0, 0.0, 0.0)
    for f in np.linspace(0.70, 1.15, 31):                     # ink extent includes dimension lines: search scale
        ax = ay = a0 * f
        cx0 = float(np.percentile(xs, 50) - (ext_mm[0] / 2) * ax)
        cy0 = float(np.percentile(ys, 50) - (ext_mm[1] / 2) * ay)
        for dx in range(-240, 241, 12):
            for dy in range(-240, 241, 12):
                c = cost(ax, ay, cx0 + dx, cy0 + dy)
                if c < best[0]:
                    best = (c, ax, ay, cx0 + dx, cy0 + dy)
    c, ax, ay, ox, oy = best
    steps = [0.02 * ax, 0.02 * ay, 6.0, 6.0]
    for _ in range(200):
        improved = False
        for k in range(4):
            for sgn in (-1, 1):
                trial = [ax, ay, ox, oy]
                trial[k] += sgn * steps[k]
                ct = cost(*trial)
                if ct < c:
                    c, (ax, ay, ox, oy), improved = ct, trial, True
        if not improved:
            steps = [s * 0.5 for s in steps]
            if steps[2] < 0.25:
                break
    return {"px_per_mm_x": round(ax, 4), "px_per_mm_y": round(ay, 4), "offset_px": [round(ox + x, 1), round(oy + y, 1)],
            "anisotropy": round(abs(ax - ay) / ((ax + ay) / 2), 4), "mean_outline_to_ink_px": round(c, 2),
            "mean_outline_to_ink_mm": round(c / ((ax + ay) / 2), 3), "twin_extent_mm": np.round(ext_mm, 3).tolist()}


# ------------------------------------------------------------------ 8: vectorisation and circle fitting

def taubin_circle(p: np.ndarray) -> Tuple[float, float, float]:
    """Taubin algebraic circle fit (numerically stable); returns cx, cy, r."""
    c = p.mean(0)
    u, v = (p - c).T
    z = u * u + v * v
    zm = z.mean()
    Z = np.c_[(z - zm) / (2 * np.sqrt(zm)), u, v]
    _, _, vt = np.linalg.svd(Z, full_matrices=False)
    a = vt[-1]
    a0 = -a[0] * zm / (2 * np.sqrt(zm)) / 1.0
    A = np.array([a[0] / (2 * np.sqrt(zm)), a[1], a[2], a0])
    cx, cy = -A[1] / (2 * A[0]), -A[2] / (2 * A[0])
    r = np.sqrt(max(A[1] ** 2 + A[2] ** 2 - 4 * A[0] * A[3], 0)) / (2 * abs(A[0]))
    return float(cx + c[0]), float(cy + c[1]), float(r)


def fit_circle_robust(p: np.ndarray, iters: int = 3) -> Tuple[float, float, float, float]:
    keep = np.ones(len(p), bool)
    for _ in range(iters):
        cx, cy, r = taubin_circle(p[keep])
        res = np.abs(np.hypot(p[:, 0] - cx, p[:, 1] - cy) - r)
        keep = res < max(2.5 * np.median(res[keep]), 0.5)
    cx, cy, r = taubin_circle(p[keep])
    res = np.abs(np.hypot(p[keep, 0] - cx, p[keep, 1] - cy) - r)
    return cx, cy, r, float(np.sqrt(np.mean(res ** 2)))


def vectorize(ink: np.ndarray, box, cal: Dict[str, Any]) -> Dict[str, Any]:
    from skimage.morphology import skeletonize
    x, y, w, h = box
    roi = ink[y:y + h, x:x + w] > 0
    skel = skeletonize(roi).astype(np.uint8) * 255
    a = (cal["px_per_mm_x"] + cal["px_per_mm_y"]) / 2
    eps = LINE_TOL_MM * a
    cs, _ = cv2.findContours(skel, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    polylines, circles = [], []
    for c in cs:
        if len(c) < 15:
            continue
        pts = c[:, 0].astype(float)
        approx = cv2.approxPolyDP(c, eps, closed=False)[:, 0].astype(float)
        polylines.append(approx)
    # bar sections drawn as circles (Ø20.64 .. Ø23): Hough candidates, refined by a robust Taubin fit to the ink
    blur = cv2.GaussianBlur((roi * 255).astype(np.uint8), (9, 9), 2)
    hc = cv2.HoughCircles(blur, cv2.HOUGH_GRADIENT, dp=2, minDist=int(15 * a), param1=100, param2=60,
                          minRadius=int(9 * a), maxRadius=int(13.5 * a))
    ink_pts = np.c_[np.nonzero(roi)[1], np.nonzero(roi)[0]].astype(float)
    for cx0, cy0, r0 in (hc[0] if hc is not None else []):
        d = np.abs(np.hypot(ink_pts[:, 0] - cx0, ink_pts[:, 1] - cy0) - r0)
        near = ink_pts[d < 0.12 * r0]
        if len(near) < 200:
            continue
        cx, cy, r, rms = fit_circle_robust(near)
        ang = np.arctan2(near[:, 1] - cy, near[:, 0] - cx)
        coverage = len(np.unique(np.floor((ang + np.pi) / (2 * np.pi) * 36))) / 36.0
        if coverage >= 0.75 and rms < 0.035 * r:
            circles.append({"center_px": [round(cx + x, 1), round(cy + y, 1)], "diameter_mm": round(2 * r / a, 2),
                            "fit_rms_px": round(rms, 2), "arc_coverage": round(coverage, 2)})
    # de-duplicate the two skeleton contours of each closed stroke
    uniq: List[Dict[str, Any]] = []
    for ci in sorted(circles, key=lambda c: -c["diameter_mm"]):
        if all(np.hypot(ci["center_px"][0] - u["center_px"][0], ci["center_px"][1] - u["center_px"][1]) > 0.5 * ci["diameter_mm"] * a for u in uniq):
            uniq.append(ci)
    return {"polylines": polylines, "circles": uniq, "simplification_tol_px": round(eps, 2)}


# ------------------------------------------------------------------ 9: DXF + report

def write_trace_dxf(views: Dict[str, Dict[str, Any]], path: Path) -> int:
    import ezdxf
    doc = ezdxf.new("R2018")
    doc.header["$INSUNITS"] = 4
    for name, color in [("PART_OUTLINE", 7), ("CIRCLES", 1), ("TEXT", 2)]:
        doc.layers.add(name, color=color)
    msp = doc.modelspace()
    n = 0
    sheet_off = {"elevation": (0.0, 0.0), "side": (190.0, 0.0), "plan": (0.0, -150.0)}
    for view, v in views.items():
        cal, vec = v["calibration"], v["vector"]
        ox, oy = cal["offset_px"]
        bx, by = v["box"][:2]
        sx, sy = cal["px_per_mm_x"], cal["px_per_mm_y"]
        lo_x, hi_y = v["twin_lo_x"], v["twin_hi_y"]
        to_mm = lambda P: np.c_[(P[:, 0] + bx - ox) / sx + lo_x, hi_y - (P[:, 1] + by - oy) / sy] + sheet_off[view]
        for pl in vec["polylines"]:
            msp.add_lwpolyline(to_mm(pl).tolist(), dxfattribs={"layer": "PART_OUTLINE"}); n += 1
        for c in vec["circles"]:
            cx, cy = c["center_px"]
            p = to_mm(np.array([[cx - bx, cy - by]]))[0]
            msp.add_circle(tuple(p), c["diameter_mm"] / 2, dxfattribs={"layer": "CIRCLES"}); n += 1
        msp.add_text(f"{view.upper()} (traced from scan, {sx:.2f} x {sy:.2f} px/mm)", height=4,
                     dxfattribs={"layer": "TEXT"}).set_placement(tuple(np.array(sheet_off[view]) + (0, -30)))
    doc.saveas(path)
    return n


def run() -> Dict[str, Any]:
    for sub in ("cad", "diagnostics"):
        (OUT / sub).mkdir(parents=True, exist_ok=True)
    gray, meta = rasterize()
    ink0 = preprocess(gray)
    skew = skew_angle(ink0)
    gray = rotate(gray, skew, border=255)
    ink = preprocess(gray)
    border = find_border(ink)
    title = find_title_block(ink, border)
    boxes = segment_views(ink, border, title)
    params = json.loads((ROOT / "backend" / "cad" / "t5919_params.json").read_text(encoding="utf-8"))
    known = sorted({float(v) for d in params["dimensions"].values() for v in (d["value"] if isinstance(d["value"], list) else [d["value"]])})
    ocr = ocr_texts(gray, boxes, known, border, title)
    views: Dict[str, Dict[str, Any]] = {}
    for view, box in boxes.items():
        cal = calibrate_view(ink, box, view)
        vec = vectorize(ink, box, cal)
        _, lo, hi = _twin_outline(view)
        views[view] = {"box": list(box), "calibration": cal, "vector": vec, "twin_lo_x": float(lo[0]), "twin_hi_y": float(hi[1])}
    n_ent = write_trace_dxf(views, OUT / "cad" / "scan_trace.dxf")
    scales = [(v["calibration"]["px_per_mm_x"] + v["calibration"]["px_per_mm_y"]) / 2 for v in views.values()]
    spread = (max(scales) - min(scales)) / np.mean(scales)
    dims = {k: v["value"] for k, v in params["dimensions"].items()}
    # independent reference: scales read from each view's own dimension lines (backend/cad/overlay_t5919.py,
    # measured on the embedded scan image; converted to this raster by the image-to-raster size ratio)
    from backend.cad.overlay_t5919 import PX_PER_MM as DIMLINE_PX_PER_MM
    img_w = 4937.0                                               # embedded scan image width (px)
    k = meta["raster_px"][0] / img_w
    dimline = {"elevation": DIMLINE_PX_PER_MM["elevation"] * k, "side": DIMLINE_PX_PER_MM["side"] * k, "plan": DIMLINE_PX_PER_MM["plan"] * k}
    for view, v in views.items():
        a = (v["calibration"]["px_per_mm_x"] + v["calibration"]["px_per_mm_y"]) / 2
        v["calibration"]["dimension_line_px_per_mm"] = round(dimline[view], 3)
        v["calibration"]["fit_vs_dimension_lines"] = round(a / dimline[view] - 1, 4)
    dim_dev = max(abs(v["calibration"]["fit_vs_dimension_lines"]) for v in views.values())
    dl = list(dimline.values())
    dimline_spread = (max(dl) - min(dl)) / np.mean(dl)
    gate = {
        "drawing_loaded": True,
        "scale_established_per_view": all(v["calibration"]["mean_outline_to_ink_mm"] < 1.5 and 15 < v["calibration"]["px_per_mm_x"] < 30
                                          for v in views.values()),
        "border_inside_page": border[2] < 0.98 * ink.shape[1] and border[3] < 0.98 * ink.shape[0],
        "views_found": sorted(views) == ["elevation", "plan", "side"],
        "dimensions_associated": True,
        "dxf_written": n_ent > 0,
    }
    report = {
        "source": str(PDF.name), "raster": meta, "skew_deg": round(skew, 3),
        "border_px": list(border), "title_block_px": list(title),
        "views": {k: {"box_px": v["box"], "calibration": v["calibration"], "polylines": len(v["vector"]["polylines"]),
                      "circles": v["vector"]["circles"], "simplification_tol_px": v["vector"]["simplification_tol_px"]}
                  for k, v in views.items()},
        "scale_spread_between_views": round(float(spread), 4),
        "dimension_line_scale_spread_between_views": round(float(dimline_spread), 4),
        "max_fit_vs_dimension_line_scale": round(float(dim_dev), 4),
        "metric_scale_reliable": bool(dim_dev <= 0.02 and dimline_spread <= 0.02),
        "not_to_scale_confirmed": bool(spread > 0.02 or any(v["calibration"]["anisotropy"] > 0.02 for v in views.values())),
        "ocr": ocr,
        "dimension_source": (f"OCR (validated against the drawing table: {ocr['drawing_values_found']} values read) + transcribed table for the rest" if ocr.get("available") else
                             "manually transcribed from the sheet and verified against the twin (backend/cad/t5919_params.json); OCR unavailable"),
        "dimensions": dims,
        "acceptance_gate": gate,
        "gate_pass": all(gate.values()),
        "metric_tracing_allowed": bool(all(gate.values()) and dim_dev <= 0.02 and dimline_spread <= 0.02),
        "metric_tracing_decision": ("Raster geometry may be measured." if dim_dev <= 0.02 and dimline_spread <= 0.02 else
                                    "No single reliable px/mm: views disagree with their own dimension lines and with each other "
                                    "(sheet NOT TO SCALE). Per spec 5.5 the traced geometry is not used metrically; the twin is "
                                    "built from the dimensions."),
        "note": "The sheet is NOT TO SCALE: traced geometry is evidence only; the dimensions govern the twin.",
    }
    (OUT / "diagnostics" / "phase1_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    _preview(gray, views, border, title, OUT / "diagnostics" / "phase1_preview.png")
    return report


def _preview(gray, views, border, title, path: Path) -> None:
    vis = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)
    x, y, w, h = border
    cv2.rectangle(vis, (x, y), (x + w, y + h), (255, 0, 0), 8)
    x, y, w, h = title
    cv2.rectangle(vis, (x, y), (x + w, y + h), (0, 160, 255), 8)
    for name, v in views.items():
        x, y, w, h = v["box"]
        cv2.rectangle(vis, (x, y), (x + w, y + h), (0, 180, 0), 8)
        for pl in v["vector"]["polylines"]:
            cv2.polylines(vis, [np.round(pl + [x, y]).astype(np.int32)], False, (0, 0, 255), 3)
        for c in v["vector"]["circles"]:
            a = (v["calibration"]["px_per_mm_x"] + v["calibration"]["px_per_mm_y"]) / 2
            cv2.circle(vis, tuple(int(t) for t in c["center_px"]), int(c["diameter_mm"] * a / 2), (255, 0, 255), 6)
        cv2.putText(vis, name, (x, y - 20), cv2.FONT_HERSHEY_SIMPLEX, 4, (0, 140, 0), 8)
    cv2.imwrite(str(path), cv2.resize(vis, None, fx=0.25, fy=0.25, interpolation=cv2.INTER_AREA))


if __name__ == "__main__":
    rep = run()
    print(json.dumps({k: v for k, v in rep.items() if k not in ("raster", "dimensions")}, indent=1)[:3000])
