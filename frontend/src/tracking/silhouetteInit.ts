/**
 * Silhouette-based global initialisation (any viewpoint, any roll, any distance, anywhere in the frame).
 *
 * The edge-template search (globalSearch.ts) needs seconds per frame and cannot keep up with a clip turned in the
 * hand. Here the clip is first segmented (dark, low-colour steel against a lighter or coloured background), then
 * its silhouette is matched against a bank of twin silhouettes over the whole view sphere:
 *   - every silhouette is normalised for position (centroid) and size (sqrt area) and resampled in polar
 *     coordinates; an in-plane rotation (roll) is then a circular shift along the angle axis, so the magnitudes of
 *     the per-ring Fourier transform are roll-invariant descriptors, and the roll itself is the peak of the
 *     circular cross-correlation;
 *   - distance and image position follow in closed form from the area and centroid stored with each view;
 *   - the best few candidates are ranked by silhouette overlap (IoU) at 1/4 resolution, and the winner(s) are
 *     handed to the edge tracker for refinement.
 * Cost: one segmentation + 648 descriptor dot products + a few small renders per frame (~10-40 ms).
 */
import { GrayImage, Intrinsics, Mat4, TrackingModel, poseFromViewpoint } from './modelTracker';

const N = 128;              // normalised mask size
const NR = 32;              // polar rings
const NA = 128;             // polar angles
const NH = 24;              // harmonics kept per ring
const NORM_R = 34;          // sqrt(area) of the normalised silhouette (px)

export interface SilhouetteView {
  az: number; el: number;
  pose: Mat4;               // camera_from_model at the bank distance d0, part centre on the optical axis
  desc: Float32Array;       // roll-invariant descriptor (|FFT| per ring), L2-normalised
  re: Float32Array; im: Float32Array;   // per-ring FFT (NR x NH) for the roll correlation
  area: number;             // silhouette area at (f0, d0), px^2
  offU: number; offV: number;           // centroid minus projected part centre at (f0, d0), px
}

export interface SilhouetteBank { views: SilhouetteView[]; f0: number; d0: number; target: [number, number, number] }

export interface SegmentResult { mask: Uint8Array; width: number; height: number; area: number; cx: number; cy: number }

// ------------------------------------------------------------------ small helpers

const COS = new Float32Array(NA * NH), SIN = new Float32Array(NA * NH);
for (let a = 0; a < NA; a++) for (let h = 0; h < NH; h++) {
  COS[a * NH + h] = Math.cos((2 * Math.PI * h * a) / NA);
  SIN[a * NH + h] = Math.sin((2 * Math.PI * h * a) / NA);
}

/** Rasterise the projected mesh into a binary mask (union of all projected faces = silhouette). */
export function rasterSilhouette(model: TrackingModel, pose: Mat4, fx: number, fy: number, cx: number, cy: number,
                                 w: number, h: number, out?: Uint8Array): Uint8Array {
  const m = out ?? new Uint8Array(w * h);
  m.fill(0);
  const V = model.vertices, F = model.faceVerts, nV = V.length / 3;
  const u = new Float32Array(nV), v = new Float32Array(nV);
  for (let i = 0; i < nV; i++) {
    const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
    const Z = pose[2][0] * x + pose[2][1] * y + pose[2][2] * z + pose[2][3];
    if (Z < 10) return m;
    u[i] = cx + (fx * (pose[0][0] * x + pose[0][1] * y + pose[0][2] * z + pose[0][3])) / Z;
    v[i] = cy + (fy * (pose[1][0] * x + pose[1][1] * y + pose[1][2] * z + pose[1][3])) / Z;
  }
  for (let f = 0; f < F.length / 3; f++) {
    const a = F[f * 3], b = F[f * 3 + 1], c = F[f * 3 + 2];
    const ax = u[a], ay = v[a], bx = u[b], by = v[b], qx = u[c], qy = v[c];
    const area2 = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax);
    if (area2 === 0) continue;                         // all non-degenerate faces: the union is the silhouette
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, qx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, qx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, qy))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, qy)));
    if (x0 > x1 || y0 > y1) continue;
    if (x0 === x1 && y0 === y1) { m[y0 * w + x0] = 1; continue; }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = (bx - px) * (qy - py) - (by - py) * (qx - px);
      const w1 = (qx - px) * (ay - py) - (qy - py) * (ax - px);
      const w2 = (ax - px) * (by - py) - (ay - py) * (bx - px);
      if ((w0 <= 0 && w1 <= 0 && w2 <= 0) || (w0 >= 0 && w1 >= 0 && w2 >= 0)) m[y * w + x] = 1;
    }
  }
  return m;
}

function moments(mask: Uint8Array, w: number, h: number): { area: number; cx: number; cy: number } {
  let a = 0, sx = 0, sy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { a++; sx += x + 0.5; sy += y + 0.5; }
  return { area: a, cx: a ? sx / a : 0, cy: a ? sy / a : 0 };
}

/** Normalised (centroid-centred, sqrt-area = NORM_R) N x N float mask, 2x2 supersampled. */
function normalise(mask: Uint8Array, w: number, h: number, area: number, cx: number, cy: number): Float32Array {
  const s = NORM_R / Math.sqrt(area);
  const out = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let acc = 0;
    for (let sj = 0; sj < 2; sj++) for (let si = 0; si < 2; si++) {
      const x = Math.floor(cx + (i + 0.25 + 0.5 * si - N / 2) / s), y = Math.floor(cy + (j + 0.25 + 0.5 * sj - N / 2) / s);
      if (x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x]) acc++;
    }
    out[j * N + i] = acc / 4;
  }
  return out;
}

/** Polar resampling (angle measured like a camera roll: x right, y down) and per-ring DFT. */
function polarFFT(nm: Float32Array): { re: Float32Array; im: Float32Array; desc: Float32Array } {
  const re = new Float32Array(NR * NH), im = new Float32Array(NR * NH), desc = new Float32Array(NR * NH);
  const ring = new Float32Array(NA);
  for (let r = 0; r < NR; r++) {
    const rad = ((r + 0.5) / NR) * (N / 2);
    for (let a = 0; a < NA; a++) {
      const th = (2 * Math.PI * a) / NA;
      const x = N / 2 + rad * Math.cos(th) - 0.5, y = N / 2 + rad * Math.sin(th) - 0.5;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const g = (xx: number, yy: number) => (xx >= 0 && yy >= 0 && xx < N && yy < N ? nm[yy * N + xx] : 0);
      ring[a] = (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
    }
    for (let h = 0; h < NH; h++) {
      let sr = 0, si = 0;
      for (let a = 0; a < NA; a++) { sr += ring[a] * COS[a * NH + h]; si -= ring[a] * SIN[a * NH + h]; }
      re[r * NH + h] = sr; im[r * NH + h] = si;
      desc[r * NH + h] = Math.hypot(sr, si) * (h === 0 ? 0.5 : 1);
    }
  }
  let n = 0;
  for (const d of desc) n += d * d;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < desc.length; i++) desc[i] /= n;
  return { re, im, desc };
}

/** Roll (rad) that best maps the template's polar signature onto the frame's (circular cross-correlation). */
function bestRoll(fr: { re: Float32Array; im: Float32Array }, tv: SilhouetteView): number {
  // C[h] = sum_r F_frame[r,h] * conj(F_tmpl[r,h]); cc(s) = Re sum_h C[h] e^{+i 2 pi h s / NA}
  const cr = new Float32Array(NH), ci = new Float32Array(NH);
  for (let r = 0; r < NR; r++) for (let h = 0; h < NH; h++) {
    const k = r * NH + h;
    cr[h] += fr.re[k] * tv.re[k] + fr.im[k] * tv.im[k];
    ci[h] += fr.im[k] * tv.re[k] - fr.re[k] * tv.im[k];
  }
  let best = -Infinity, bestS = 0;
  for (let s = 0; s < NA; s++) {
    let v = cr[0];
    for (let h = 1; h < NH; h++) v += 2 * (cr[h] * COS[s * NH + h] - ci[h] * SIN[s * NH + h]);
    if (v > best) { best = v; bestS = s; }
  }
  return (2 * Math.PI * bestS) / NA;
}

function rollPose(P: Mat4, a: number): Mat4 {
  const c = Math.cos(a), s = Math.sin(a);
  const R = [[c, -s, 0], [s, c, 0], [0, 0, 1]];
  const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) out[i][j] = R[i][0] * P[0][j] + R[i][1] * P[1][j] + R[i][2] * P[2][j];
  return out;
}

// ------------------------------------------------------------------ bank

/** Incremental bank construction (one view per step), so a worker can build it between frames. */
export function* buildSilhouetteBankSteps(model: TrackingModel, target: [number, number, number], d0?: number,
                                          azStep = 10, elStep = 10): Generator<number, SilhouetteBank, void> {
  const f0 = 500, W = 360, H = 360;
  if (d0 === undefined) d0 = bankDistance(model, target, f0, W);
  const views: SilhouetteView[] = [];
  const mask = new Uint8Array(W * H);
  const total = Math.ceil(171 / elStep) * Math.ceil(360 / azStep);
  for (let el = -85; el <= 85; el += elStep) {
    for (let az = 0; az < 360; az += azStep) {
      const pose = poseFromViewpoint(az, el, d0, target);
      rasterSilhouette(model, pose, f0, f0, W / 2, H / 2, W, H, mask);
      const mo = moments(mask, W, H);
      if (mo.area >= 50) {
        const pf = polarFFT(normalise(mask, W, H, mo.area, mo.cx, mo.cy));
        views.push({ az, el, pose, desc: pf.desc, re: pf.re, im: pf.im, area: mo.area, offU: mo.cx - W / 2, offV: mo.cy - H / 2 });
      }
      yield views.length / total;
    }
  }
  return { views, f0, d0, target };
}

/** Render distance of the bank views: the whole part fits the W-px bank window (any part size); 250 mm minimum,
 *  which is what a ~110 mm part such as the ERC clip needs. */
export function bankDistance(model: TrackingModel, target: [number, number, number], f0 = 500, W = 360): number {
  const V = model.vertices;
  let r = 0;
  for (let i = 0; i < V.length; i += 3) r = Math.max(r, Math.hypot(V[i] - target[0], V[i + 1] - target[1], V[i + 2] - target[2]));
  return Math.max(250, (r * f0) / (0.45 * W) + r);
}

export function buildSilhouetteBank(model: TrackingModel, target: [number, number, number], d0?: number,
                                    azStep = 10, elStep = 10): SilhouetteBank {
  const it = buildSilhouetteBankSteps(model, target, d0, azStep, elStep);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

// ------------------------------------------------------------------ segmentation

/**
 * Segment the clip in a (downscaled) frame: pixels darker than the Otsu threshold and with low colour (steel is
 * grey; skin, a green wall or a coloured cup are not), cleaned, then the largest component that does not touch
 * the top border (walls, monitors) and is not tiny. `chroma` = max(R,G,B) - min(R,G,B) per pixel.
 */
export function segmentClip(gray: GrayImage, chroma: Uint8Array | null, scale = 4, maxChroma = 45,
                            prior: Uint8Array | null = null, rank = 0, centreOtsu = false): SegmentResult | null {
  // dark steel on a lighter surface first; a light clip on a dark mat as the fallback. With a `prior` (the twin's
  // silhouette at the current pose, at the segmentation resolution) the component that overlaps it most is chosen,
  // so a clip held from the top edge of the frame is still found while tracking.
  // `rank` > 0: the 2nd / 3rd largest plausible component (the largest dark blob may be a keyboard, a drawer front
  // or a laptop screen rather than the part; seen on demo photos)
  if (centreOtsu) return segmentClass(gray, chroma, scale, maxChroma, true, null, 0, true) ?? segmentClass(gray, chroma, scale, 255, true, null, 0, true);
  const grey = segmentClass(gray, chroma, scale, maxChroma, true, prior, rank) ?? (rank ? null : segmentClass(gray, chroma, scale, maxChroma, false, prior));
  if (grey || !chroma || maxChroma >= 255) return grey;
  // coloured parts (rusty, painted or coated clips): the same search without the "steel is grey" colour filter
  return segmentClass(gray, chroma, scale, 255, true, prior, rank) ?? (rank ? null : segmentClass(gray, chroma, scale, 255, false, prior));
}

function segmentClass(gray: GrayImage, chroma: Uint8Array | null, scale: number, maxChroma: number, dark: boolean,
                      prior: Uint8Array | null, rank = 0, centreOtsu = false): SegmentResult | null {
  const w = Math.floor(gray.width / scale), h = Math.floor(gray.height / scale);
  const g = new Float32Array(w * h), c = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sg = 0, sc = 0;
    for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) {
      const k = (y * scale + j) * gray.width + x * scale + i;
      sg += gray.data[k]; sc += chroma ? chroma[k] : 0;
    }
    g[y * w + x] = sg / (scale * scale); c[y * w + x] = sc / (scale * scale);
  }
  // Otsu on grey
  const hist = new Float64Array(256);
  if (centreOtsu) {
    for (let y = Math.floor(h * 0.25); y < h * 0.75; y++) for (let x = Math.floor(w * 0.2); x < w * 0.8; x++) hist[Math.max(0, Math.min(255, g[y * w + x] | 0))]++;
  } else for (const v of g) hist[Math.max(0, Math.min(255, v | 0))]++;
  let sum = 0, hTot = 0;
  for (let i = 0; i < 256; i++) { sum += i * hist[i]; hTot += hist[i]; }
  let wB = 0, sB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = hTot - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  const m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = (dark ? g[i] < thr : g[i] > thr) && (!chroma || c[i] < maxChroma) ? 1 : 0;
  // opening (3x3) to drop thin noise
  const er = new Uint8Array(w * h), op = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let ok = 1;
    for (let j = -1; j <= 1 && ok; j++) for (let i = -1; i <= 1; i++) if (!m[(y + j) * w + x + i]) { ok = 0; break; }
    er[y * w + x] = ok;
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let any = 0;
    for (let j = -1; j <= 1 && !any; j++) for (let i = -1; i <= 1; i++) if (er[(y + j) * w + x + i]) { any = 1; break; }
    op[y * w + x] = any;
  }
  detachFromTop(op, w, h);
  // connected components (4-neighbour flood fill)
  const lab = new Int32Array(w * h);
  let best2 = { id: 0, area: 0 }, next = 1, bestScore = 0;
  let bestPrior = { id: 0, overlap: 0, area: 0 };
  const ranked: { id: number; area: number }[] = [];
  const stack: number[] = [];
  for (let i0 = 0; i0 < op.length; i0++) {
    if (!op[i0] || lab[i0]) continue;
    let area = 0, sy = 0, sx = 0, touchesTop = false, overlap = 0, side = 0, x0b = w, x1b = 0, y0b = h, y1b = 0;
    lab[i0] = next; stack.push(i0);
    while (stack.length) {
      const i = stack.pop()!;
      area++;
      if (prior && prior[i]) overlap++;
      const y = (i / w) | 0, x = i - y * w;
      sy += y; sx += x;
      if (y <= 1) touchesTop = true;
      if (x <= 1 || x >= w - 2) side++;
      if (x < x0b) x0b = x; if (x > x1b) x1b = x; if (y < y0b) y0b = y; if (y > y1b) y1b = y;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const q of nb) if (q >= 0 && op[q] && !lab[q]) { lab[q] = next; stack.push(q); }
    }
    const cyFrac = sy / area / h;
    // the operator aims at the part: a blob near the centre of the view beats a larger one at the edge, and a blob
    // running in from the side border (cables, a bag strap, the table edge) is down-weighted (field frames: the cable
    // coil at the frame edge was chosen instead of the clip in the centre)
    const dc = Math.hypot(sx / area / w - 0.5, (cyFrac - 0.55) * (h / w)) / 0.5;
    // a laptop / phone screen, a monitor or a dark box is a SOLID rectangle; the clip is a bent bar with a bow and
    // gaps (fills well under 80 % of its bounding box from every side): solid blobs are almost never the part
    const fill = area / ((x1b - x0b + 1) * (y1b - y0b + 1));
    const score = area * Math.exp(-dc * dc) * (side > 1 ? 0.35 : 1) * (fill > 0.8 ? 0.05 : fill > 0.7 ? 0.4 : 1);
    if (!touchesTop && cyFrac > 0.2 && area >= 0.004 * w * h && area <= 0.45 * w * h) ranked.push({ id: next, area: score });
    if (!touchesTop && cyFrac > 0.2 && area <= 0.45 * w * h && score > bestScore) { best2 = { id: next, area }; bestScore = score; }
    if (prior && overlap > bestPrior.overlap && area < 0.45 * w * h) bestPrior = { id: next, overlap, area };
    next++;
  }
  if (prior) {
    // verifying a pose: only a component that actually covers the pose's silhouette is evidence about it. When none
    // does (clip not separable from the background in this class, e.g. grey steel on grey) there is no silhouette
    // evidence (null), rather than an IoU of 0 against some other dark object in the scene.
    let priorArea = 0;
    for (let i = 0; i < prior.length; i++) priorArea += prior[i];
    // a component mostly INSIDE the prior is evidence too (a twin far too large around the real part): compared,
    // so the low IoU vetoes the pose. Only a component unrelated to the pose gives no evidence.
    if (!priorArea || (bestPrior.overlap < 0.25 * priorArea && bestPrior.overlap < 0.5 * bestPrior.area)) return null;
    best2 = { id: bestPrior.id, area: bestPrior.area };
  }
  if (!prior && rank > 0) {
    ranked.sort((a, b) => b.area - a.area);
    const r = ranked[rank];
    if (!r) return null;
    let a = 0;
    for (let i = 0; i < lab.length; i++) if (lab[i] === r.id) a++;
    best2 = { id: r.id, area: a };
  }
  // a plausible part: not tiny, not most of the frame (that is the table / background)
  // (0.15 % of the frame: a clip seen from 50-70 cm away is still segmented; tiny specks remain excluded)
  if (best2.area < 0.0015 * w * h || best2.area > 0.45 * w * h) return null;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = lab[i] === best2.id ? 1 : 0;
  // a light component mostly ringed by dark pixels is a hole in a dark object (the bright table seen through the
  // bow of a dark clip), not a light clip: seen on real footage when the dark clip merges with a dark keyboard
  // the same for a dark component ringed by a light object (the dark table seen through the bow of a light clip)
  // A dark hole in a light clip is surrounded almost completely; a dark clip standing on a small light table in front
  // of a dark (coloured) wall is only partly ringed by the table, so dark components need 80 % (phone recording).
  if (ringEnclosedFraction(mask, g, thr, w, h, !dark) > (dark ? 0.8 : 0.5)) return null;
  const mo = moments(mask, w, h);
  return { mask, width: w, height: h, area: mo.area, cx: mo.cx, cy: mo.cy };
}

/**
 * Fraction of the cells within 2 cells around `mask` (not in it) that belong to an OBJECT of the opposite class
 * (`ringDark`: darker than `thr`, else lighter): a dark connected
 * region smaller than 45 % of the frame. A light component ringed by such a region is a hole in a dark object;
 * a light object on a dark table is ringed by the background, which is not an object and does not count.
 */
function ringEnclosedFraction(mask: Uint8Array, g: Float32Array, thr: number, w: number, h: number, ringDark = true): number {
  const inRing = (v: number) => (ringDark ? v < thr : v > thr);
  const lab = new Int32Array(w * h), areas: number[] = [0];
  const stack: number[] = [];
  for (let i0 = 0; i0 < w * h; i0++) {
    if (lab[i0] || !inRing(g[i0])) continue;
    const id = areas.length;
    let area = 0;
    lab[i0] = id; stack.push(i0);
    while (stack.length) {
      const i = stack.pop()!;
      area++;
      const y = (i / w) | 0, x = i - y * w;
      if (x > 0 && !lab[i - 1] && inRing(g[i - 1])) { lab[i - 1] = id; stack.push(i - 1); }
      if (x < w - 1 && !lab[i + 1] && inRing(g[i + 1])) { lab[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && !lab[i - w] && inRing(g[i - w])) { lab[i - w] = id; stack.push(i - w); }
      if (y < h - 1 && !lab[i + w] && inRing(g[i + w])) { lab[i + w] = id; stack.push(i + w); }
    }
    areas.push(area);
  }
  let ring = 0, enclosed = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (mask[i]) continue;
    let near = false;
    for (let j = -2; j <= 2 && !near; j++) for (let k = -2; k <= 2; k++) {
      const yy = y + j, xx = x + k;
      if (yy >= 0 && xx >= 0 && yy < h && xx < w && mask[yy * w + xx]) { near = true; break; }
    }
    if (!near) continue;
    ring++;
    if (lab[i] && areas[lab[i]] < 0.45 * w * h) enclosed++;
  }
  return ring ? enclosed / ring : 0;
}

/** The twin's silhouette at `pose`, rasterised at the segmentation resolution of a w x h (scale 4) grid. */
export function silhouettePrior(model: TrackingModel, pose: Mat4, K: Intrinsics, scale = 4): Uint8Array {
  const w = Math.floor(K.width / scale), h = Math.floor(K.height / scale);
  return rasterSilhouette(model, pose, K.fx / scale, K.fy / scale, K.cx / scale, K.cy / scale, w, h);
}

/** Overlap (IoU) of the twin's silhouette at `pose` with the segmented clip (at the segmentation resolution). */
export function silhouetteIoU(model: TrackingModel, pose: Mat4, seg: SegmentResult, K: Intrinsics): number {
  const scale = K.width / seg.width;
  const buf = rasterSilhouette(model, pose, K.fx / scale, K.fy / scale, K.cx / scale, K.cy / scale, seg.width, seg.height);
  let inter = 0, uni = 0;
  for (let q = 0; q < buf.length; q++) { const a = buf[q], b = seg.mask[q]; inter += a & b; uni += a | b; }
  return uni ? inter / uni : 0;
}

// ------------------------------------------------------------------ initialisation

export interface SilhouetteCandidate { pose: Mat4; iou: number; descScore: number; az: number; el: number }

/** Candidate poses (full-resolution camera K) for a segmented frame, best first. */
export function silhouetteCandidates(bank: SilhouetteBank, model: TrackingModel, seg: SegmentResult, K: Intrinsics,
                                     topViews = 10, keep = 3): SilhouetteCandidate[] {
  const scale = K.width / seg.width;                     // segmentation px -> full-res px
  const nm = normalise(seg.mask, seg.width, seg.height, seg.area, seg.cx, seg.cy);
  const fr = polarFFT(nm);
  const scores = bank.views.map((v, i) => {
    let s = 0;
    for (let k = 0; k < v.desc.length; k++) s += v.desc[k] * fr.desc[k];
    return { i, s };
  }).sort((a, b) => b.s - a.s).slice(0, topViews);
  const areaFull = seg.area * scale * scale, cuFull = seg.cx * scale, cvFull = seg.cy * scale;
  const f = 0.5 * (K.fx + K.fy);
  const T = bank.target;
  const out: SilhouetteCandidate[] = [];
  const mw = seg.width, mh = seg.height;
  const buf = new Uint8Array(mw * mh);
  for (const { i, s } of scores) {
    const v = bank.views[i];
    const roll = bestRoll(fr, v);
    // distance from the area ratio (area ~ (f/Z)^2), position from the centroid (offset rotated by the roll)
    const Z = bank.d0 * (f / bank.f0) * Math.sqrt(v.area / areaFull);
    const k = (f / Z) / (bank.f0 / bank.d0);
    const c = Math.cos(roll), sn = Math.sin(roll);
    const ou = (c * v.offU - sn * v.offV) * k, ov = (sn * v.offU + c * v.offV) * k;
    const pu = cuFull - ou, pv = cvFull - ov;            // where the part centre must project
    let P = rollPose(v.pose, roll);
    const zc = P[2][0] * T[0] + P[2][1] * T[1] + P[2][2] * T[2] + P[2][3];
    // move the camera along its axes so the part centre sits at depth Z and projects at (pu, pv)
    const want = [((pu - K.cx) * Z) / K.fx, ((pv - K.cy) * Z) / K.fy, Z];
    const have = [0, 1, 2].map((r) => P[r][0] * T[0] + P[r][1] * T[1] + P[r][2] * T[2] + P[r][3]);
    P = P.map((row, r) => (r < 3 ? [row[0], row[1], row[2], row[3] + want[r] - have[r]] : row)) as Mat4;
    void zc;
    // silhouette overlap at the segmentation resolution
    rasterSilhouette(model, P, K.fx / scale, K.fy / scale, K.cx / scale, K.cy / scale, mw, mh, buf);
    let inter = 0, uni = 0;
    for (let q = 0; q < buf.length; q++) { const a = buf[q], b = seg.mask[q]; inter += a & b; uni += a | b; }
    out.push({ pose: P, iou: uni ? inter / uni : 0, descScore: s, az: v.az, el: v.el });
  }
  return out.sort((a, b) => b.iou - a.iou).slice(0, keep);
}

/**
 * Pose shifted sideways so the twin's projected silhouette centroid lands on the segmented clip's centroid
 * (same depth and rotation). Fixes a lock that sits beside the part (edges of the twin on one contour of the
 * real clip). Returns null when the centroids already agree (< 3 % of the silhouette size).
 */
export function centroidSnap(model: TrackingModel, pose: Mat4, seg: SegmentResult, K: Intrinsics): Mat4 | null {
  const scale = K.width / seg.width;
  const buf = rasterSilhouette(model, pose, K.fx / scale, K.fy / scale, K.cx / scale, K.cy / scale, seg.width, seg.height);
  const mo = moments(buf, seg.width, seg.height);
  if (!mo.area || !seg.area) return null;
  const dx = (seg.cx - mo.cx) * scale, dy = (seg.cy - mo.cy) * scale;
  if (Math.hypot(dx, dy) < 0.03 * Math.sqrt(mo.area) * scale) return null;
  const z = pose[2][3];
  const P = pose.map((row) => row.slice()) as Mat4;
  P[0][3] += (dx * z) / K.fx;
  P[1][3] += (dy * z) / K.fy;
  return P;
}

/**
 * A dark part touching a dark background (bag, wall, shadow) in the image merges with it into one region that
 * reaches the top border, which is then discarded as background. Split such regions at their narrow joins: erode
 * until a piece that does not reach the top appears, grow every eroded piece back inside the region (first come),
 * and cut a 1-pixel gap where a piece meets the background piece. Isolated parts are left unchanged.
 */
export function detachFromTop(op: Uint8Array, w: number, h: number) {
  const comp = new Int32Array(w * h);
  let next = 1;
  const st: number[] = [];
  for (let i0 = 0; i0 < op.length; i0++) {
    if (!op[i0] || comp[i0]) continue;
    const cells: number[] = [];
    let top = false;
    comp[i0] = next; st.push(i0);
    while (st.length) {
      const i = st.pop()!; cells.push(i);
      const y = (i / w) | 0, x = i - y * w;
      if (y <= 1) top = true;
      if (x > 0 && op[i - 1] && !comp[i - 1]) { comp[i - 1] = next; st.push(i - 1); }
      if (x < w - 1 && op[i + 1] && !comp[i + 1]) { comp[i + 1] = next; st.push(i + 1); }
      if (y > 0 && op[i - w] && !comp[i - w]) { comp[i - w] = next; st.push(i - w); }
      if (y < h - 1 && op[i + w] && !comp[i + w]) { comp[i + w] = next; st.push(i + w); }
    }
    const id = next++;
    if (top && cells.length > 0.01 * w * h && !splitRegion(op, comp, id, cells, w, h) && cells.length < 0.4 * w * h) splitThick(op, cells, w, h);   // a bag, not the whole background
  }
}

/**
 * Second split for a dark region reaching the top border when it has no narrow join: a dark bag / chair the clip
 * leans against along a wide stretch (field frames). The background mass is THICK, the clip is a tube: remove every
 * pixel covered by a disk of radius T that fits inside the region (morphological opening), plus a 1-cell margin. What
 * remains of the clip is a separate piece not reaching the top. T scales with the image (12 cells at 448 px).
 */
function splitThick(op: Uint8Array, cells: number[], w: number, h: number) {
  const INF = 1e9;
  const dt = new Float32Array(w * h);
  for (const i of cells) dt[i] = INF;
  // chamfer distance to the region border (3-4 weights / 3)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!dt[i]) continue;
    let v = dt[i];
    if (x > 0) v = Math.min(v, dt[i - 1] + 1); else v = Math.min(v, 1);
    if (y > 0) v = Math.min(v, dt[i - w] + 1); else v = Math.min(v, 1);
    if (x > 0 && y > 0) v = Math.min(v, dt[i - w - 1] + 1.34);
    if (x < w - 1 && y > 0) v = Math.min(v, dt[i - w + 1] + 1.34);
    dt[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x; if (!dt[i]) continue;
    let v = dt[i];
    if (x < w - 1) v = Math.min(v, dt[i + 1] + 1); else v = Math.min(v, 1);
    if (y < h - 1) v = Math.min(v, dt[i + w] + 1); else v = Math.min(v, 1);
    if (x < w - 1 && y < h - 1) v = Math.min(v, dt[i + w + 1] + 1.34);
    if (x > 0 && y < h - 1) v = Math.min(v, dt[i + w - 1] + 1.34);
    dt[i] = v;
  }
  const T = Math.max(5, Math.round((12 * w) / 112));
  const minArea = 0.004 * w * h;
  for (const t of [T, Math.round(T * 0.75)]) {
    // thick = union of disks of radius t centred on cells with dt >= t (+1 margin)
    const thick = new Uint8Array(w * h);
    const r = t + 1, r2 = r * r;
    for (const i of cells) {
      if (dt[i] < t) continue;
      const y0 = (i / w) | 0, x0 = i - y0 * w;
      for (let y = Math.max(0, y0 - r); y <= Math.min(h - 1, y0 + r); y++) for (let x = Math.max(0, x0 - r); x <= Math.min(w - 1, x0 + r); x++) {
        if ((x - x0) ** 2 + (y - y0) ** 2 <= r2) thick[y * w + x] = 1;
      }
    }
    // pieces left after removing the thick mass: any that does not reach the top and is not tiny?
    const lab = new Int32Array(w * h);
    let ok = false, pid = 0;
    const st: number[] = [];
    for (const i0 of cells) {
      if (thick[i0] || lab[i0]) continue;
      let area = 0, top = false;
      lab[i0] = ++pid; st.push(i0);
      while (st.length) {
        const i = st.pop()!; area++;
        const y = (i / w) | 0, x = i - y * w;
        if (y <= 1) top = true;
        for (const q of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (q >= 0 && op[q] && !thick[q] && !lab[q] && dt[q]) { lab[q] = pid; st.push(q); }
        }
      }
      if (!top && area >= minArea) ok = true;
    }
    if (!ok) continue;
    for (const i of cells) if (thick[i]) op[i] = 0;
    return;
  }
}

function splitRegion(op: Uint8Array, comp: Int32Array, id: number, cells: number[], w: number, h: number): boolean {
  const minArea = 0.003 * w * h;
  let cur = new Uint8Array(w * h);
  for (const i of cells) cur[i] = 1;
  for (let k = 1; k <= 5; k++) {
    const er = new Uint8Array(w * h);
    for (const i of cells) {
      if (!cur[i]) continue;
      const y = (i / w) | 0, x = i - y * w;
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && cur[i - 1] && cur[i + 1] && cur[i - w] && cur[i + w]) er[i] = 1;
    }
    cur = er;
    // pieces of the eroded region
    const lab = new Int32Array(w * h);
    const pieces: { top: boolean; area: number }[] = [{ top: false, area: 0 }];
    const st: number[] = [];
    for (const i0 of cells) {
      if (!cur[i0] || lab[i0]) continue;
      const pid = pieces.length;
      let area = 0, top = false;
      lab[i0] = pid; st.push(i0);
      while (st.length) {
        const i = st.pop()!; area++;
        const y = (i / w) | 0, x = i - y * w;
        if (y <= 1 + k) top = true;
        for (const q of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (q >= 0 && cur[q] && !lab[q]) { lab[q] = pid; st.push(q); }
        }
      }
      pieces.push({ top, area });
    }
    if (!pieces.some((p) => !p.top && p.area >= minArea / (1 + k))) continue;
    // grow all pieces back inside the region (breadth-first, first come)
    let front = cells.filter((i) => lab[i] > 0);
    for (let g = 0; g < k + 2 && front.length; g++) {
      const nf: number[] = [];
      for (const i of front) {
        const y = (i / w) | 0, x = i - y * w;
        for (const q of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
          if (q >= 0 && comp[q] === id && !lab[q]) { lab[q] = lab[i]; nf.push(q); }
        }
      }
      front = nf;
    }
    // cut: drop region pixels not reached, and pixels of a non-top piece that touch a different piece
    for (const i of cells) {
      if (!lab[i]) { op[i] = 0; continue; }
      if (pieces[lab[i]].top) continue;
      const y = (i / w) | 0, x = i - y * w;
      for (const q of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (q >= 0 && lab[q] && lab[q] !== lab[i]) { op[i] = 0; break; }
      }
    }
    return true;
  }
  return false;
}

/**
 * Segment the part the operator TAPPED: the dark / light threshold is taken from a window around the tap (not the
 * whole frame, where a black chair or a dark floor sets it), the region containing the tap is grown, and where it
 * runs into the window border (merged with the background behind) it is split at its narrowest join, keeping the
 * tapped piece. null: nothing separable at the tap.
 */
export function segmentAtTap(gray: GrayImage, tap: [number, number], scale = 4): SegmentResult | null {
  const w = Math.floor(gray.width / scale), h = Math.floor(gray.height / scale);
  const g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sg = 0;
    for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) sg += gray.data[(y * scale + j) * gray.width + x * scale + i];
    g[y * w + x] = sg / (scale * scale);
  }
  const tx = Math.min(w - 1, Math.max(0, Math.round(tap[0] * w))), ty = Math.min(h - 1, Math.max(0, Math.round(tap[1] * h)));
  const R = Math.round(0.25 * Math.max(w, h));
  const x0 = Math.max(0, tx - R), x1 = Math.min(w - 1, tx + R), y0 = Math.max(0, ty - R), y1 = Math.min(h - 1, ty + R);
  // Otsu inside the window
  const hist = new Float64Array(256);
  let n = 0, sum = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = Math.max(0, Math.min(255, g[y * w + x] | 0)); hist[v]++; n++; sum += v; }
  let wB = 0, sB = 0, best = -1, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = n - wB; if (!wF) break;
    sB += t * hist[t];
    const bt = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (bt > best) { best = bt; thr = t; }
  }
  const sv: number[] = [];
  for (let y = Math.max(0, ty - 2); y <= Math.min(h - 1, ty + 2); y++) for (let x = Math.max(0, tx - 2); x <= Math.min(w - 1, tx + 2); x++) sv.push(g[y * w + x]);
  sv.sort((a, b) => a - b);
  // the darker / lighter half of the patch: a tap at the edge of a thin bar also covers some table
  const darkPart = sv[sv.length >> 1] < thr;
  const half = darkPart ? sv.slice(0, Math.ceil(sv.length / 2)) : sv.slice(sv.length >> 1);
  const seedV = half.reduce((a, b) => a + b, 0), sc = half.length;
  const seedMean = seedV / sc, dark = seedMean < thr;
  // the other class (the table): mean of the window pixels on the other side of the threshold
  let om = 0, on = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = g[y * w + x]; if (dark ? v >= thr : v <= thr) { om += v; on++; } }
  const other = on ? om / on : (dark ? 255 : 0);
  // grow by similarity to the TAPPED tone: a dark-grey part is kept apart from a black bag behind it, which a plain
  // dark / light split puts in the same class
  const tol = Math.max(18, 0.45 * Math.abs(other - seedMean));
  const inWin = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const cls = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = g[y * w + x]; cls[y * w + x] = Math.abs(v - seedMean) <= tol ? 1 : 0; }
  // seed: the class pixel nearest the tap (a tap may land just beside a thin bar)
  let seed = -1;
  for (let r = 0; r <= 4 && seed < 0; r++) for (let y = ty - r; y <= ty + r && seed < 0; y++) for (let x = tx - r; x <= tx + r; x++) {
    if (inWin(x, y) && cls[y * w + x]) { seed = y * w + x; break; }
  }
  if (seed < 0) return null;
  const grow = (allowed: Uint8Array, from: number[]) => {
    const lab = new Uint8Array(w * h), st = [...from];
    for (const s of from) lab[s] = 1;
    let border = false;
    while (st.length) {
      const i = st.pop()!, y = (i / w) | 0, x = i - y * w;
      if (x <= x0 || x >= x1 || y <= y0 || y >= y1) border = true;
      for (const q of [x > x0 ? i - 1 : -1, x < x1 ? i + 1 : -1, y > y0 ? i - w : -1, y < y1 ? i + w : -1]) if (q >= 0 && allowed[q] && !lab[q]) { lab[q] = 1; st.push(q); }
    }
    return { lab, border };
  };
  let { lab: comp, border } = grow(cls, [seed]);
  if (border) {
    // merged with the background: erode until the tapped piece is free of the window border, then grow it back
    let cur = comp;
    for (let k = 1; k <= 6 && border; k++) {
      const er = new Uint8Array(w * h);
      for (let y = y0 + 1; y < y1; y++) for (let x = x0 + 1; x < x1; x++) {
        const i = y * w + x;
        if (cur[i] && cur[i - 1] && cur[i + 1] && cur[i - w] && cur[i + w]) er[i] = 1;
      }
      cur = er;
      let s2 = -1, bd = Infinity;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (er[y * w + x]) { const d = (x - tx) ** 2 + (y - ty) ** 2; if (d < bd) { bd = d; s2 = y * w + x; } }
      if (s2 < 0 || bd > (3 + k) ** 2) return null;
      const piece = grow(er, [s2]);
      if (piece.border) continue;
      // grow back k + 1 cells, only inside the original region
      let front: number[] = [];
      const out = piece.lab;
      for (let i = 0; i < out.length; i++) if (out[i]) front.push(i);
      for (let it = 0; it <= k; it++) {
        const nf: number[] = [];
        for (const i of front) {
          const y = (i / w) | 0, x = i - y * w;
          for (const q of [x > x0 ? i - 1 : -1, x < x1 ? i + 1 : -1, y > y0 ? i - w : -1, y < y1 ? i + w : -1]) if (q >= 0 && comp[q] && !out[q]) { out[q] = 1; nf.push(q); }
        }
        front = nf;
      }
      comp = out; border = false;
    }
    if (border) return null;
  }
  const mo = moments(comp, w, h);
  if (mo.area < 0.002 * w * h || mo.area > 0.45 * w * h) return null;
  return { mask: comp, width: w, height: h, area: mo.area, cx: mo.cx, cy: mo.cy };
}

/**
 * Pose refinement that maximises the overlap of the twin's silhouette (holes included) with the segmented clip:
 * coordinate search over 3 rotations about the part centre and 3 translations, step halving. The edge fit is
 * dominated by the long arch and can leave the toe / heel ends turned about the centre leg; the outline overlap
 * weighs every part of the clip by its area (field frames: overlap 0.77 -> 0.83). Bounded by `maxEvals`.
 */
export function refineByOverlap(model: TrackingModel, pose: Mat4, seg: SegmentResult, K: Intrinsics, centre: [number, number, number],
                                maxEvals = 90): { pose: Mat4; iou: number } {
  let P = pose, best = silhouetteIoU(model, P, seg, K);
  const z = Math.max(50, P[2][3]);
  let da = 0.06, dt = 0.015 * z, evals = 1;
  const rot = (Q: Mat4, axis: number, a: number): Mat4 => {
    const c = Math.cos(a), s = Math.sin(a);
    const R = axis === 0 ? [[1, 0, 0], [0, c, -s], [0, s, c]] : axis === 1 ? [[c, 0, s], [0, 1, 0], [-s, 0, c]] : [[c, -s, 0], [s, c, 0], [0, 0, 1]];
    const pc = [0, 1, 2].map((r) => Q[r][0] * centre[0] + Q[r][1] * centre[1] + Q[r][2] * centre[2] + Q[r][3]);
    const rows = [0, 1, 2].map((r) => {
      const row = [0, 1, 2].map((k) => R[r][0] * Q[0][k] + R[r][1] * Q[1][k] + R[r][2] * Q[2][k]);
      return [...row, pc[r] - (row[0] * centre[0] + row[1] * centre[1] + row[2] * centre[2])];
    });
    return [...rows, [0, 0, 0, 1]] as Mat4;
  };
  while (evals < maxEvals && da > 0.005) {
    let improved = false;
    for (let ax = 0; ax < 6 && evals < maxEvals; ax++) for (const sg of [-1, 1]) {
      let Q: Mat4;
      if (ax < 3) Q = rot(P, ax, sg * da);
      else { Q = P.map((r) => r.slice()) as Mat4; Q[ax - 3][3] += sg * (ax === 5 ? 2 * dt : dt); }
      const v = silhouetteIoU(model, Q, seg, K); evals++;
      if (v > best + 1e-4) { best = v; P = Q; improved = true; }
    }
    if (!improved) { da *= 0.5; dt *= 0.5; }
  }
  return { pose: P, iou: best };
}
