/**
 * Per-frame tracking logic shared by the Web Worker (tracker.worker.ts) and the offline tests on real video, so
 * what is tested is exactly what runs in the app.
 *
 *  acquiring (global = true): silhouette initialisation (segment the clip, match the twin's view bank, refine the
 *    best two candidates with the edge tracker) and, while the bank is still being built in slices, a time-sliced
 *    edge-template search. The frame is also tracked from the guide / candidate pose; the better result is kept.
 *  tracking (global = false): edge tracking from the previous pose.
 */
import { GrayImage, Intrinsics, Mat4, TrackResult, TrackerOptions, TrackingModel, poseMul, regionScore, se3Exp, trackFrame } from './modelTracker';
import { GlobalSearcher, GlobalSearchOptions } from './globalSearch';
import { blobFarMm, blurBehind, depthSegmentAt, depthSegments } from './depthSegment';
import { SilhouetteBank, buildSilhouetteBankSteps, segmentClip, segmentAtTap, silhouetteCandidates, silhouetteIoU, silhouettePrior, centroidSnap, refineByOverlap } from './silhouetteInit';

/** A refined initialisation must still cover the segmented clip: rejects e.g. a too-small twin whose edges happen to
 *  line up with contours inside the real clip (seen on real footage). */
const MIN_INIT_IOU = 0.4;

export interface FrameRequest {
  image: GrayImage;
  chroma: Uint8Array | null;
  K: Intrinsics;
  pose: Mat4;
  global: boolean;
  region: boolean;                 // compute the region score (needed by the lock gate while acquiring)
  options?: Partial<TrackerOptions>;
  globalOptions?: Partial<GlobalSearchOptions>;
  /** Operator's tap on the part to inspect (normalised image coords): init searches there, locks must be near it. */
  focus?: [number, number] | null;
  /** Measured depth (mm) on a coarse grid aligned with the image (ARCore depth / ToF); 0 = no value. */
  depth?: { data: Float32Array; width: number; height: number } | null;
  bankBudgetMs?: number;
  templateBudgetMs?: number;
  /** time budget (ms) of the silhouette candidate search per frame */
  searchBudgetMs?: number;
  /** Focal-length factors to probe on this frame (automatic calibration, utils/autoCalibration.ts). */
  focalScales?: number[];
}

export interface FrameOutput {
  result: TrackResult; init: { method: 'silhouette' | 'template'; iou?: number } | null; bankReady: boolean;
  focalProbe?: { scales: number[]; scores: number[] };
}

/** Precise enough to be locked by the registration gate (registration.ts lockMaxRmsMm 1.3). */
const lockable = (r: TrackResult) => r.inlierRatio >= 0.5 && (r.rmsMm ?? Infinity) <= 1.3;
/** Ranking: a lockable result always beats a non-lockable one (a coarse init with a good silhouette overlap but
 *  3 mm edge error must not replace precise tracking), then edge inliers + region contrast. */
const key = (r: TrackResult) => r.inlierRatio + (r.region ?? 0) + (r.silIoU ?? 0) + (lockable(r) ? 1 : 0);

/**
 * Fraction of strong-gradient pixels (central differences, 2-px step grid). A part on a table or in the hand: 1-2 %
 * (real footage, max 1.8 %); a pile of parts / busy workshop scene: 5-70 % (photo of an ERC lot: 67 %). Above CLUTTER_DENSITY nothing can be cut out as
 * "the part", so silhouette initialisation, silhouette and region checks are meaningless there and are skipped.
 */
export const CLUTTER_DENSITY = 0.1;   // close-up clip on a table: ~3-4 % (phone recording); heap 12-67 %
export function edgeDensity(img: GrayImage): number {
  const { data, width: W, height: H } = img;
  let n = 0, k = 0;
  for (let y = 1; y < H - 1; y += 2) for (let x = 1; x < W - 1; x += 2) {
    const i = y * W + x;
    if (Math.abs(data[i + 1] - data[i - 1]) + Math.abs(data[i + W] - data[i - W]) > 40) k++;
    n++;
  }
  return n ? k / n : 0;
}

/**
 * Sharpness of an edge fit: agreement at the pose minus the mean agreement with the twin shifted by `mm` in four
 * directions (image plane) and rolled by +-6 deg. On a real part the agreement collapses when the twin is moved off it;
 * on a heap of clutter it barely changes (edges are everywhere), which is how a false fit is recognised there.
 */
export function fitPeak(model: TrackingModel, img: GrayImage, K: Intrinsics, r: TrackResult, mm = 5): number {
  const P = r.pose;
  const at = (Q: Mat4) => trackFrame(model, img, K, Q, { iterations: 0, levels: 1 }).inlierRatio;
  const shifted: Mat4[] = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const Q = P.map((row) => row.slice()) as Mat4;
    Q[0][3] += dx * mm; Q[1][3] += dy * mm;
    shifted.push(Q);
  }
  const c = model.centre;
  const pc = [0, 1, 2].map((i) => P[i][0] * c[0] + P[i][1] * c[1] + P[i][2] * c[2] + P[i][3]);
  for (const a of [0.1, -0.1]) {
    const toC: Mat4 = [[1, 0, 0, -pc[0]], [0, 1, 0, -pc[1]], [0, 0, 1, -pc[2]], [0, 0, 0, 1]];
    const back: Mat4 = [[1, 0, 0, pc[0]], [0, 1, 0, pc[1]], [0, 0, 1, pc[2]], [0, 0, 0, 1]];
    shifted.push(poseMul(back, poseMul(se3Exp([0, 0, 0, 0, 0, a]), poseMul(toC, P))));
  }
  const base = at(P);
  return base - shifted.reduce((s, Q) => s + at(Q), 0) / shifted.length;
}

/** Projected size of the part relative to the image (max of bbox width / W and height / H); Infinity if behind the camera. */
const partAxisCache = new WeakMap<TrackingModel, { axis: number; lo: number; hi: number }>();
/**
 * Edge agreement per third of the part along its longest axis (ERC: D end / U opening / A end and toe). A fit that
 * matches one half of the part (wrong leg, flipped U) scores well overall but fails on the other end. Thirds with too
 * few visible samples (occluded, edge-on) are skipped. undefined: no samples.
 */
export function partCoverage(model: TrackingModel, P: Mat4, samples: { found: boolean; X?: number; Y?: number; Z?: number }[] | undefined): number | undefined {
  if (!samples || !samples.length) return undefined;
  let ax = partAxisCache.get(model);
  if (!ax) {
    const V = model.vertices, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < V.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], V[i + k]); hi[k] = Math.max(hi[k], V[i + k]); }
    const axis = [0, 1, 2].reduce((a, k) => (hi[k] - lo[k] > hi[a] - lo[a] ? k : a), 0);
    ax = { axis, lo: lo[axis], hi: hi[axis] };
    partAxisCache.set(model, ax);
  }
  const hit = [0, 0, 0], tot = [0, 0, 0];
  for (const s of samples) {
    if (s.X === undefined || s.Y === undefined || s.Z === undefined) continue;
    // camera frame -> twin frame (rigid inverse), coordinate along the long axis
    const dx = s.X - P[0][3], dy = s.Y - P[1][3], dz = s.Z - P[2][3];
    const m = P[0][ax.axis] * dx + P[1][ax.axis] * dy + P[2][ax.axis] * dz;
    const b = Math.max(0, Math.min(2, Math.floor(((m - ax.lo) / (ax.hi - ax.lo)) * 3)));
    tot[b]++; if (s.found) hit[b]++;
  }
  let min: number | undefined;
  for (let b = 0; b < 3; b++) if (tot[b] >= 6) min = Math.min(min ?? 1, hit[b] / tot[b]);
  return min;
}

/** Share of the twin's (sampled) vertices that project inside the image. */
export function inViewShare(model: TrackingModel, P: Mat4, K: Intrinsics): number {
  const V = model.vertices;
  let n = 0, inside = 0;
  const step = Math.max(1, Math.floor(V.length / 3 / 400)) * 3;
  for (let i = 0; i < V.length; i += step) {
    const z = P[2][0] * V[i] + P[2][1] * V[i + 1] + P[2][2] * V[i + 2] + P[2][3];
    n++;
    if (z < 20) continue;
    const u = K.fx * (P[0][0] * V[i] + P[0][1] * V[i + 1] + P[0][2] * V[i + 2] + P[0][3]) / z + K.cx;
    const v = K.fy * (P[1][0] * V[i] + P[1][1] * V[i + 1] + P[1][2] * V[i + 2] + P[1][3]) / z + K.cy;
    if (u >= 0 && v >= 0 && u < K.width && v < K.height) inside++;
  }
  return n ? inside / n : 0;
}

export function projectedExtent(model: TrackingModel, P: Mat4, K: Intrinsics): number {
  const V = model.vertices;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  const step = Math.max(1, Math.floor(V.length / 3 / 400)) * 3;
  for (let i = 0; i < V.length; i += step) {
    const x = P[0][0] * V[i] + P[0][1] * V[i + 1] + P[0][2] * V[i + 2] + P[0][3];
    const y = P[1][0] * V[i] + P[1][1] * V[i + 1] + P[1][2] * V[i + 2] + P[1][3];
    const z = P[2][0] * V[i] + P[2][1] * V[i + 1] + P[2][2] * V[i + 2] + P[2][3];
    if (z < 20) return Infinity;
    const u = K.fx * x / z, v = K.fy * y / z;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  return Math.max((u1 - u0) / K.width, (v1 - v0) / K.height);
}

/** Distance of the projected part centre from the image centre, or from the operator's tap (max of |du|/W, |dv|/H). */
export function offCentre(model: TrackingModel, P: Mat4, K: Intrinsics, focus?: [number, number] | null): number {
  const c = model.centre;
  const x = P[0][0] * c[0] + P[0][1] * c[1] + P[0][2] * c[2] + P[0][3];
  const y = P[1][0] * c[0] + P[1][1] * c[1] + P[1][2] * c[2] + P[1][3];
  const z = P[2][0] * c[0] + P[2][1] * c[1] + P[2][2] * c[2] + P[2][3];
  if (z <= 1) return Infinity;
  if (focus) {
    // tap-to-select: the twin must COVER the tapped point (a twin on a neighbouring part / cable is rejected).
    // Distance from the tap to the nearest projected surface point, x6 so that 0.05 of the image = the 0.3 lock gate.
    const V = model.vertices, n = V.length / 3, step = Math.max(1, Math.floor(n / 3000));
    const u0 = focus[0] * K.width, v0 = focus[1] * K.height;
    let best = Infinity;
    for (let i = 0; i < n; i += step) {
      const X = V[3 * i], Y = V[3 * i + 1], Z = V[3 * i + 2];
      const zc = P[2][0] * X + P[2][1] * Y + P[2][2] * Z + P[2][3];
      if (zc <= 1) continue;
      const u = (K.fx * (P[0][0] * X + P[0][1] * Y + P[0][2] * Z + P[0][3])) / zc + K.cx;
      const v = (K.fy * (P[1][0] * X + P[1][1] * Y + P[1][2] * Z + P[1][3])) / zc + K.cy;
      const d = Math.max(Math.abs(u - u0) / K.width, Math.abs(v - v0) / K.height);
      if (d < best) best = d;
    }
    return 6 * best;
  }
  return Math.max(Math.abs(K.fx * x / z + K.cx - K.width / 2) / K.width, Math.abs(K.fy * y / z + K.cy - K.height / 2) / K.height);
}

/**
 * Depth agreement (ToF / ARCore depth): share of the twin's surface samples whose depth agrees with the measured
 * depth at their pixel. A visible point measures ~ its own depth; a point on the far side of the part is hidden
 * behind the front surface (measured up to one part size closer). A twin placed on another object at a different
 * distance (laptop, cable, the table behind) or at the wrong scale fails. undefined: not enough depth values.
 */
export function depthScore(model: TrackingModel, P: Mat4, K: Intrinsics, depth: { data: Float32Array; width: number; height: number }): number | undefined {
  // samples: face centres whose normal faces the camera (visible, apart from modest self-occlusion), which must
  // measure their own depth within the sensor noise
  const C = model.faceCenters, N = model.faceNormals, n = C.length / 3, step = Math.max(1, Math.floor(n / 600));
  const ms: number[] = [], zs: number[] = [], cells = new Set<number>();
  for (let i = 0; i < n; i += step) {
    const X = C[3 * i], Y = C[3 * i + 1], Z = C[3 * i + 2];
    const xc = P[0][0] * X + P[0][1] * Y + P[0][2] * Z + P[0][3];
    const yc = P[1][0] * X + P[1][1] * Y + P[1][2] * Z + P[1][3];
    const zc = P[2][0] * X + P[2][1] * Y + P[2][2] * Z + P[2][3];
    if (zc <= 1) continue;
    const nx = P[0][0] * N[3 * i] + P[0][1] * N[3 * i + 1] + P[0][2] * N[3 * i + 2];
    const ny = P[1][0] * N[3 * i] + P[1][1] * N[3 * i + 1] + P[1][2] * N[3 * i + 2];
    const nz = P[2][0] * N[3 * i] + P[2][1] * N[3 * i + 1] + P[2][2] * N[3 * i + 2];
    if ((nx * xc + ny * yc + nz * zc) / Math.hypot(xc, yc, zc) > -0.3) continue;   // facing away / grazing
    const u = (K.fx * xc) / zc + K.cx, v = (K.fy * yc) / zc + K.cy;
    const gx = Math.floor((u / K.width) * depth.width), gy = Math.floor((v / K.height) * depth.height);
    if (gx < 0 || gy < 0 || gx >= depth.width || gy >= depth.height) continue;
    const m = depth.data[gy * depth.width + gx];
    if (!(m > 0)) continue;
    ms.push(m); zs.push(zc); cells.add(gy * depth.width + gx);
  }
  // a part covering only a few cells of the (coarse, smoothed) depth grid is mixed with the background behind it:
  // no evidence either way (field data: clip at 65 cm on 15 cells read 1.46x too far)
  if (ms.length < 30 || cells.size < 20) return undefined;
  // phones without a ToF sensor give ARCore depth-from-motion: smooth and often biased by 10-30 % in scale
  // (field data: twin fitted at 540 mm, depth said ~650 mm). A consistent bias within that range is removed before
  // comparing; a twin at a clearly different distance (on the bag / wall behind, 2x too near) still fails.
  const ratios = ms.map((m, k) => m / zs[k]).sort((a, b) => a - b);
  const rho = ratios[ratios.length >> 1];
  // one-sided: smoothing blends the FARTHER background into a small part, so the bias is "measured too far"
  const bias = rho >= 0.97 && rho <= 1.3 ? rho : 1;
  let ok = 0;
  for (let k = 0; k < ms.length; k++) if (Math.abs(ms[k] / bias - zs[k]) <= 15 + 0.04 * zs[k]) ok++;   // noise grows with distance
  return ok / ms.length;
}

/** Median measured depth (mm) in a small window around the projected part centre; undefined: no values there. */
export function depthAtCentre(model: TrackingModel, P: Mat4, K: Intrinsics, depth: { data: Float32Array; width: number; height: number }): number | undefined {
  const c = model.centre;
  const x = P[0][0] * c[0] + P[0][1] * c[1] + P[0][2] * c[2] + P[0][3];
  const y = P[1][0] * c[0] + P[1][1] * c[1] + P[1][2] * c[2] + P[1][3];
  const z = P[2][0] * c[0] + P[2][1] * c[1] + P[2][2] * c[2] + P[2][3];
  if (z <= 1) return undefined;
  const gx = Math.floor(((K.fx * x / z + K.cx) / K.width) * depth.width), gy = Math.floor(((K.fy * y / z + K.cy) / K.height) * depth.height);
  const v: number[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const xx = gx + dx, yy = gy + dy;
    if (xx < 0 || yy < 0 || xx >= depth.width || yy >= depth.height) continue;
    const q = depth.data[yy * depth.width + xx]; if (q > 0) v.push(q);
  }
  if (v.length < 3) return undefined;
  v.sort((a, b) => a - b);
  return v[v.length >> 1];
}

/** Median ratio measured depth / twin depth over the twin's visible surface (undefined: too few depth samples). */
export function depthRatio(model: TrackingModel, P: Mat4, K: Intrinsics, depth: { data: Float32Array; width: number; height: number }): number | undefined {
  const C = model.faceCenters, N = model.faceNormals, n = C.length / 3, step = Math.max(1, Math.floor(n / 600));
  const r: number[] = [];
  for (let i = 0; i < n; i += step) {
    const X = C[3 * i], Y = C[3 * i + 1], Z = C[3 * i + 2];
    const xc = P[0][0] * X + P[0][1] * Y + P[0][2] * Z + P[0][3];
    const yc = P[1][0] * X + P[1][1] * Y + P[1][2] * Z + P[1][3];
    const zc = P[2][0] * X + P[2][1] * Y + P[2][2] * Z + P[2][3];
    if (zc <= 1) continue;
    const nx = P[0][0] * N[3 * i] + P[0][1] * N[3 * i + 1] + P[0][2] * N[3 * i + 2];
    const ny = P[1][0] * N[3 * i] + P[1][1] * N[3 * i + 1] + P[1][2] * N[3 * i + 2];
    const nz = P[2][0] * N[3 * i] + P[2][1] * N[3 * i + 1] + P[2][2] * N[3 * i + 2];
    if ((nx * xc + ny * yc + nz * zc) / Math.hypot(xc, yc, zc) > -0.3) continue;
    const gx = Math.floor((((K.fx * xc) / zc + K.cx) / K.width) * depth.width), gy = Math.floor((((K.fy * yc) / zc + K.cy) / K.height) * depth.height);
    if (gx < 0 || gy < 0 || gx >= depth.width || gy >= depth.height) continue;
    const m = depth.data[gy * depth.width + gx];
    if (m > 0) r.push(m / zc);
  }
  if (r.length < 30) return undefined;
  r.sort((a, b) => a - b);
  return r[r.length >> 1];
}

/** Small disk around the operator's tap at the segmentation resolution (scale 4): picks the blob that was tapped. */
function focusPrior(width: number, height: number, focus: [number, number], scale = 4): Uint8Array {
  const w = Math.floor(width / scale), h = Math.floor(height / scale);
  const m = new Uint8Array(w * h);
  const r = Math.max(3, Math.round(0.04 * Math.min(w, h)));
  const fx = focus[0] * w, fy = focus[1] * h;
  for (let y = Math.max(0, Math.floor(fy - r)); y <= Math.min(h - 1, Math.ceil(fy + r)); y++) {
    for (let x = Math.max(0, Math.floor(fx - r)); x <= Math.min(w - 1, Math.ceil(fx + r)); x++) {
      if ((x - fx) ** 2 + (y - fy) ** 2 <= r * r) m[y * w + x] = 1;
    }
  }
  return m;
}

export class FrameProcessor {
  private searcher: GlobalSearcher | null = null;
  private searcherKey = '';
  private bank: SilhouetteBank | null = null;
  private bankIter: Generator<number, SilhouetteBank, void> | null = null;
  private bankTarget = '';
  private silTick = 0;

  /** `silModel`: light mesh for the silhouette bank and candidate overlaps (defaults to the tracking model). */
  constructor(readonly model: TrackingModel, readonly silModel: TrackingModel = model) {}

  get bankReady(): boolean { return !!this.bank; }

  /** Use a bank built elsewhere (silhouetteBank.worker.ts). */
  setBank(bank: SilhouetteBank): void { this.bank = bank; this.bankIter = null; }

  /** Build the silhouette view bank for `budgetMs` (call repeatedly; no-op once built). */
  stepBank(target: [number, number, number], budgetMs: number): void {
    if (this.bank || budgetMs <= 0) return;
    const k = JSON.stringify(target);
    if (!this.bankIter || this.bankTarget !== k) { this.bankIter = buildSilhouetteBankSteps(this.silModel, target); this.bankTarget = k; }
    const end = performance.now() + budgetMs;
    while (performance.now() < end) {
      const r = this.bankIter.next();
      if (r.done) { this.bank = r.value; this.bankIter = null; break; }
    }
  }

  private lockedN = 0;

  process(req: FrameRequest): FrameOutput {
    const { model } = this;
    const { K } = req;
    let img = req.image;
    let r: TrackResult | null = null;
    let init: FrameOutput['init'] = null;
    let seg: ReturnType<typeof segmentClip> = null;
    // parts standing out of the support surface in the measured depth (any background); empty without depth
    const dsegs = req.depth && (req.global || req.region) ? depthSegments(req.depth, K, req.focus) : [];
    // measured depth: blur everything well behind the part out of the tracking image (busy background loses its
    // edges; the part itself is never blurred). Part distance: the tracked twin, else the best depth blob.
    if (req.depth) {
      const far = !req.global && req.pose[2][3] > 0 ? req.pose[2][3] + 80 : dsegs.length ? blobFarMm(dsegs[0], req.depth) : undefined;
      if (far) img = blurBehind(img, req.depth, far).image;
    }
    const clutter = edgeDensity(img) > CLUTTER_DENSITY;
    // search time budget per frame (phones: a full search of every candidate took seconds per frame); the coarse
    // fit on the light mesh ranks the candidates, only the best ones get the precise fit on the full mesh
    const tStart = performance.now(), budget = req.searchBudgetMs ?? 180;
    const overBudget = () => performance.now() - tStart > budget;
    // measured depth vs the candidate's distance: a dark chair / bag behind a small part gives silhouette
    // candidates at a fraction of the real distance (field data: fitted at 9-22 cm, depth 95-130 cm). Those are
    // skipped before any fitting, so the search reaches the real (smaller) part within the time budget.
    const depthFits = (P: Mat4) => {
      if (!req.depth) return true;
      const m = depthAtCentre(model, P, K, req.depth);
      if (m === undefined) return true;
      const ratio = m / P[2][3];
      return ratio > 0.7 && ratio < 1.6;
    };
    const tryCands = (sg: NonNullable<typeof seg>, nCand: number) => {
      const coarse: { t: TrackResult; iou: number }[] = [];
      for (const c of silhouetteCandidates(this.bank!, this.silModel, sg, K).slice(0, nCand)) {
        if (!depthFits(c.pose)) continue;
        const t = trackFrame(this.silModel, img, K, c.pose, { levels: 3, searchPx: 24, iterations: 10 });
        const iou = silhouetteIoU(this.silModel, t.pose, sg, K);
        if (iou >= MIN_INIT_IOU - 0.05) coarse.push({ t, iou });
      }
      coarse.sort((a, b) => b.iou - a.iou);
      // every candidate that passed the coarse check gets the precise fit, best first (keeping only the best 2, or
      // cutting them by time, lost real-video frames: the budget only limits the search over further blobs)
      for (const { t: c0 } of coarse) {
        // a clearly good fit already found (lockable, outline overlap >= 0.8): the remaining, lower-ranked candidates
        // cannot win and each precise fit costs ~100 ms on a phone (guide v4 ch.21: bounded search)
        { const q = r as TrackResult | null; if (q && lockable(q) && (q.silIoU ?? 0) >= 0.8) break; }
        const t = trackFrame(model, img, K, c0.pose);
        if (!depthFits(t.pose)) continue;
        let iou = silhouetteIoU(this.silModel, t.pose, sg, K);
        if (iou < MIN_INIT_IOU) continue;
        if (!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.NOIOUREF) {
          // ends of the clip (toe / heel) turned about the centre leg: re-seat the pose on the whole outline, then
          // let the edges refine it again; kept only when the outline overlap really improves
          const o = refineByOverlap(this.silModel, t.pose, sg, K, (req.globalOptions?.target || model.centre) as [number, number, number]);
          if (o.iou > iou + 0.02) {
            const t2 = trackFrame(model, img, K, o.pose);
            const iou2 = silhouetteIoU(this.silModel, t2.pose, sg, K);
            if (iou2 > iou + 0.01 && t2.inlierRatio >= 0.9 * t.inlierRatio) { Object.assign(t, t2); iou = iou2; }
          }
        }
        t.region = regionScore(model, img, K, t.pose);
        t.silIoU = iou;
        t.offCentre = offCentre(model, t.pose, K, req.focus);
        if (!r || key(t) - 0.6 * Math.max(0, t.offCentre - 0.15) > key(r) - 0.6 * Math.max(0, (r.offCentre ?? 0) - 0.15)) { r = t; init = { method: 'silhouette', iou }; }
      }
    };
    // r is also set inside tryCands (closure): read it through a typed accessor
    const goodFit = () => { const q = r as TrackResult | null; return !!q && lockable(q) && (q.silIoU ?? 0) >= 0.6 && (q.offCentre ?? 0) <= 0.45; };
    if (req.global) {
      const target = (req.globalOptions?.target || model.centre) as [number, number, number];
      this.stepBank(target, req.bankBudgetMs ?? 80);
      // the three largest plausible blobs each get candidates: the largest may be a keyboard / drawer, not the part
      // with a tap: the tapped blob first (rank -1)
      // depth blobs first: their outline is the part's, whatever the background looks like
      for (const ds of this.bank ? dsegs.slice(0, 2) : []) {
        if (goodFit() || overBudget()) break;
        tryCands(ds, 3);
      }
      // fixed blob order: consecutive frames must find the same part to lock (an alternating order broke that)
      // -2: the largest blob with the dark / light threshold taken from the CENTRE of the view (a grey part in front of
      // a black chair and a dark floor is 'light' for a threshold over the whole frame; field data)
      const order = [...(req.focus ? [-1] : []), 0, -2, 1, 2];
      for (const rank of order) {
        if (!this.bank || goodFit() || (rank !== 0 && overBudget())) break;   // already a good fit / out of time
        seg = rank === -1 ? (segmentAtTap(img, req.focus!) ?? segmentClip(img, req.chroma, 4, 45, focusPrior(img.width, img.height, req.focus!)))
          : rank === -2 ? segmentClip(img, req.chroma, 4, 45, null, 0, true) : segmentClip(img, req.chroma, 4, 45, null, rank);
        if (!seg) { if (rank < 0) continue; break; }
        tryCands(seg, rank > 0 ? 2 : 3);
      }
      // busy scene: the edge-template search finds desk edges too, so it runs there only with measured depth (AR mode),
      // which rejects any fit not sitting at the real distance of the part
      if ((!r || !lockable(r)) && (!clutter || !!req.depth)) {
        // bank not ready yet, no segmentable silhouette (cluttered / low-contrast scene) or no precise silhouette
        // initialisation (small / far clip): time-sliced edge-template search as well
        const k = JSON.stringify(req.globalOptions || {});
        if (!this.searcher || this.searcherKey !== k) { this.searcher = new GlobalSearcher(model, req.globalOptions || {}); this.searcherKey = k; }
        const step = this.searcher.stepSearch(img, K, req.templateBudgetMs ?? 60);
        if (step.done && step.result) {
          const t = step.result;
          if (t.region === undefined) t.region = regionScore(model, img, K, t.pose);
          if (!r || key(t) > key(r)) { r = t; init = { method: 'template' }; }
        }
      }
      // keep the initialisation only if it beats tracking from the current guide / candidate
      const g = trackFrame(model, img, K, req.pose, req.options || {});
      g.region = regionScore(model, img, K, g.pose);
      if (!r || key(g) >= key(r)) { r = g; init = null; }
    } else if (this.searcher) {
      this.searcher.cancel();
    }
    if (clutter && req.global && (!r || !lockable(r))) {
      const r0 = r;
      // busy scene: lock only where the operator holds the guide, refined by the CAD edges (Twyn init viewpoint);
      // a coarse-to-fine pass absorbs the operator's alignment error
      const w = trackFrame(this.silModel, img, K, req.pose, { ...(req.options || {}), levels: 3, searchPx: 20, iterations: 10 });
      const fine = trackFrame(model, img, K, w.pose, req.options || {});
      const plain = trackFrame(model, img, K, req.pose, req.options || {});
      const g = key(fine) >= key(plain) ? fine : plain;
      r = r0 && key(r0) >= key(g) ? r0 : g;
    }
    if (!r) {
      r = trackFrame(model, img, K, req.pose, req.options || {});
      if (!lockable(r)) {
        // fast motion: the edges moved beyond the normal search window. Retry once with a coarse pyramid and a
        // wide search from the same predicted pose, and keep the better fit.
        const w = trackFrame(this.silModel, img, K, req.pose, { ...(req.options || {}), levels: 3, searchPx: 28, iterations: 8 });
        const fine = trackFrame(model, img, K, w.pose, req.options || {});
        if (key(fine) > key(r)) r = fine;
      }
      // locked: every 4th frame re-seat the pose on the clip's whole outline (the edge fit alone leaves the toe / heel
      // ends turned about the centre leg on field frames); kept only when the overlap and the edges both agree
      if (!req.region && !req.global && this.bank && lockable(r) && this.lockedN++ % 4 === 0
          && !(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.NOIOUREF) {
        const pseg = this.verifySeg(img, K, req, r.pose, dsegs);
        if (pseg) {
          const iou0 = silhouetteIoU(this.silModel, r.pose, pseg, K);
          const o = refineByOverlap(this.silModel, r.pose, pseg, K, model.centre as [number, number, number], 48);
          if (o.iou > iou0 + 0.02) {
            const t2 = trackFrame(model, img, K, o.pose, req.options || {});
            const iou2 = silhouetteIoU(this.silModel, t2.pose, pseg, K);
            if (iou2 > iou0 + 0.01 && t2.inlierRatio >= 0.9 * r.inlierRatio) r = t2;
          }
        }
      }
    }
    if (clutter) {
      r.clutter = true;
      if (this.bank && req.region) {
        const pseg = this.verifySeg(img, K, req, r.pose, dsegs);
        if (pseg) { r.silIoU = silhouetteIoU(this.silModel, r.pose, pseg, K); r = this.snap(r, img, K, req, pseg); r.clutter = true; }
      }
      r.extent = projectedExtent(model, r.pose, K);
      r.inView = inViewShare(model, r.pose, K);
      r.offCentre = offCentre(model, r.pose, K, req.focus);
      // sharpness (6 extra edge evaluations) only while acquiring and only for a fit that could pass the lock gate
      if (req.region && r.inlierRatio >= 0.38 && r.coverage >= 0.38 && (r.rmsMm ?? Infinity) <= 1.3) r.peak = fitPeak(this.silModel, img, K, r);
      if (req.depth) { r = this.depthSnap(r, img, K, req, dsegs); r.clutter = true; }
      return { result: r, init, bankReady: !!this.bank };
    }
    if (req.region && r.region === undefined) r.region = regionScore(model, img, K, r.pose);
    // sharpness of the fit while acquiring (guide-aligned lock on any background, Twyn style): 6 edge evaluations
    if (req.region && r.peak === undefined && r.inlierRatio >= 0.38 && r.coverage >= 0.38 && (r.rmsMm ?? Infinity) <= 1.3) {
      r.peak = fitPeak(this.silModel, img, K, r);
    }
    // silhouette consistency on every frame once the bank is ready: catches tracking that drifts into a wrong scale
    // (edges lining up with contours inside the real clip), which edges and region alone accept
    // (every frame while acquiring; every 3rd frame while tracking, to keep the frame rate up)
    if (this.bank && (req.global || req.region || ++this.silTick % 3 === 0)) {
      // segment around the pose being verified: the component overlapping its silhouette most is the clip
      const pseg = this.verifySeg(img, K, req, r.pose, dsegs);
      if (pseg) { r.silIoU = silhouetteIoU(this.silModel, r.pose, pseg, K); r = this.snap(r, img, K, req, pseg); }
    }
    r.extent = projectedExtent(model, r.pose, K);
    r.inView = inViewShare(model, r.pose, K);
    r.offCentre = offCentre(model, r.pose, K, req.focus);
    if (req.depth) r = this.depthSnap(r, img, K, req, dsegs);
    const out: FrameOutput = { result: r, init, bankReady: !!this.bank };
    if (req.focalScales && r.inlierRatio >= 0.6 && (r.rmsMm ?? Infinity) <= 1.0) out.focalProbe = this.probeFocal(img, K, r, req.focalScales);
    return out;
  }

  /** The part's segmented outline under `pose`: from the image, or from the measured depth when that fits better. */
  private verifySeg(img: GrayImage, K: Intrinsics, req: FrameRequest, pose: Mat4, dsegs: ReturnType<typeof depthSegments>) {
    const prior = silhouettePrior(this.silModel, pose, K);
    const a = segmentClip(img, req.chroma, 4, 45, prior);
    const b = dsegs.length ? depthSegmentAt(dsegs, prior) : null;
    if (!a || !b) return a ?? b;
    return silhouetteIoU(this.silModel, pose, b, K) > silhouetteIoU(this.silModel, pose, a, K) ? b : a;
  }

  /**
   * Measured depth (ARCore / ToF) against the twin: sets depthScore. While acquiring, a fit at the wrong distance
   * (wrong scale: the twin fitted to contours inside / around the part, frequent on a busy background) is moved along
   * the viewing ray to the measured distance and re-fitted; the re-fit is kept if it agrees better with the depth.
   */
  private depthSnap(r: TrackResult, img: GrayImage, K: Intrinsics, req: FrameRequest, dsegs: ReturnType<typeof depthSegments>): TrackResult {
    const d = req.depth!;
    r.depthScore = depthScore(this.model, r.pose, K, d);
    if (!req.region || (r.depthScore ?? 0) >= 0.6) return r;
    let cur = r;
    for (let pass = 0; pass < 2; pass++) {
      const ratio = depthRatio(this.silModel, cur.pose, K, d);
      if (ratio === undefined || Math.abs(ratio - 1) < 0.03 || Math.abs(ratio - 1) > 0.5) break;
      const P = cur.pose.map((row) => row.slice()) as Mat4;
      for (let i = 0; i < 3; i++) P[i][3] *= ratio;
      let t = trackFrame(this.silModel, img, K, P, { ...(req.options || {}), levels: 3, searchPx: 16, iterations: 8 });
      t = trackFrame(this.model, img, K, t.pose, req.options || {});
      t.depthScore = depthScore(this.model, t.pose, K, d);
      if ((t.depthScore ?? 0) <= (cur.depthScore ?? 0) + 0.05 || t.inlierRatio < 0.85 * r.inlierRatio) break;
      t.region = regionScore(this.model, img, K, t.pose);
      t.extent = projectedExtent(this.model, t.pose, K);
      t.inView = inViewShare(this.model, t.pose, K);
      t.offCentre = offCentre(this.model, t.pose, K, req.focus);
      if (t.inlierRatio >= 0.38) t.peak = fitPeak(this.silModel, img, K, t);
      if (this.bank) {
        const pseg = this.verifySeg(img, K, req, t.pose, dsegs);
        t.silIoU = pseg ? silhouetteIoU(this.silModel, t.pose, pseg, K) : undefined;
      }
      cur = t;
    }
    return cur;
  }

  /**
   * A fit sitting beside the part (partial silhouette overlap): shift it onto the segmented clip's centroid and
   * re-fit; keep the shifted fit only if it overlaps clearly better without losing edge support.
   */
  private snap(r: TrackResult, img: GrayImage, K: Intrinsics, req: FrameRequest, seg: NonNullable<ReturnType<typeof segmentClip>>): TrackResult {
    const iou = r.silIoU ?? 0;
    if (iou >= 0.75 || iou < 0.1) return r;
    const P = centroidSnap(this.silModel, r.pose, seg, K);
    if (!P) return r;
    let t = trackFrame(this.silModel, img, K, P, { ...(req.options || {}), levels: 3, searchPx: 16, iterations: 8 });
    t = trackFrame(this.model, img, K, t.pose, req.options || {});
    const iou2 = silhouetteIoU(this.silModel, t.pose, seg, K);
    if (iou2 < iou + 0.08 || t.inlierRatio < 0.9 * r.inlierRatio) return r;
    t.silIoU = iou2;
    if (r.region !== undefined) t.region = regionScore(this.model, img, K, t.pose);
    if (r.peak !== undefined && t.inlierRatio >= 0.38) t.peak = fitPeak(this.silModel, img, K, t);
    return t;
  }

  /**
   * Edge residual of the best pose for each focal-length factor s (fx, fy scaled; depth scaled the same so the
   * part keeps its image size). Score = RMS / inlier ratio: a wrong focal length bends the projected outline
   * (perspective), which raises the residual and drops inliers.
   */
  probeFocal(img: GrayImage, K: Intrinsics, r: TrackResult, scales: number[]): { scales: number[]; scores: number[] } {
    const scores = scales.map((s) => {
      const Ks: Intrinsics = { ...K, fx: K.fx * s, fy: K.fy * s };
      const P0 = r.pose.map((row) => row.slice()) as Mat4;
      for (let i = 0; i < 3; i++) P0[i][3] *= s;
      const t = trackFrame(this.model, img, Ks, P0, { iterations: 8 });
      return t.rmsPx / Math.max(0.05, t.inlierRatio);
    });
    return { scales, scores };
  }
}
