/**
 * Global auto-initialization (plan.md Phase 5, R6): find the e-Clip anywhere in the image from any viewpoint
 * of the upper hemisphere, without the operator matching the init guide first.
 *
 *  1. Templates (built once per camera): the twin's silhouette/crease control points rendered from a grid of
 *     viewpoints (azimuth x elevation x roll) at the nominal working distance, stored relative to the
 *     projection of the part centre. Two banks: views from above (clip lying normally) and from below
 *     (clip lying upside down); successive searches alternate between them.
 *  2. Coarse scan: every template x depth scale x image position is scored on strongly smoothed gradients
 *     (gradient across the template edge minus gradient along it: robust to textured backgrounds) on the half-
 *     or, for a near (large) clip, the quarter-resolution image. Clips partly out of frame still count.
 *  3. Fine scan (lightly smoothed gradients) around the best coarse hits; non-maximum suppression; re-ranking by
 *     region consistency (clip inside vs surroundings), which rejects other high-contrast objects.
 *  4. The best few hypotheses are refined with the full edge tracker (wide search, 3 pyramid levels);
 *     if none is clearly found, the two best are restarted rotated +-10 deg about the camera axes (the
 *     template grid is 20 deg, the tracker converges from ~10 deg). The best tracked result is returned. The registration state machine still requires `lockFrames`
 *     consecutive good frames before it reports "Tracking Quality Good".
 */
import {
  Control, GrayImage, Intrinsics, Mat4, TrackResult, TrackingModel,
  controlPoints, downsample, poseError, poseFromViewpoint, poseMul, regionScore, se3Exp, sobel, trackFrame
} from './modelTracker';

export interface GlobalSearchOptions {
  target: [number, number, number];   // part centre, model mm
  distanceMm: number;                 // nominal working distance (Studio viewpoint distance)
  depthScales: number[];
  azStepDeg: number;
  elevationsDeg: number[];            // upper hemisphere: clip lying normally (toe flat down)
  lowerElevationsDeg: number[];       // lower hemisphere: clip lying upside down ([] disables)
  rollsDeg: number[];
  coarseKeep: number;                 // coarse hits passed to the fine scan
  refine: number;                     // hypotheses refined with the tracker
  maxTemplatePoints: number;
}

export const DEFAULT_GLOBAL_OPTIONS: GlobalSearchOptions = {
  target: [54.6, 34, -7],
  distanceMm: 300,
  depthScales: [0.45, 0.6, 0.8, 1.05, 1.4],      // handheld: ~13 to ~42 cm for a 300 mm Studio distance
  azStepDeg: 20,
  elevationsDeg: [0, 20, 40, 60, 80],          // 0 = seen from table height (clip on its side)
  lowerElevationsDeg: [-20, -40, -60, -80],
  rollsDeg: [-20, 0, 20],
  coarseKeep: 60,
  refine: 6,
  maxTemplatePoints: 90
};

interface Template {
  bank: 0 | 1;                          // 0 upper hemisphere, 1 lower (upside-down clip)
  az: number; el: number; roll: number;
  du: Float32Array; dv: Float32Array;   // offsets from the projected part centre (search-level px, nominal depth)
  nu: Float32Array; nv: Float32Array;   // image normal of the template edge
  minU: number; maxU: number; minV: number; maxV: number;
}

interface Hit { t: number; s: number; u: number; v: number; score: number }

interface GMap { gx: Float32Array; gy: Float32Array; width: number; height: number; E: number }

/** Smoothed gradient map with its contrast normaliser (98th percentile gradient magnitude). */
function gradientMap(img: GrayImage, r: number): GMap {
  const G = sobel(smooth(img, r));
  const m: number[] = [];
  for (let i = 0; i < G.gx.length; i += 7) m.push(Math.hypot(G.gx[i], G.gy[i]));
  m.sort((x, y) => x - y);
  return { gx: G.gx, gy: G.gy, width: img.width, height: img.height, E: Math.max(2, m[Math.floor(m.length * 0.98)] || 2) };
}

interface SearchJob {
  image: GrayImage; K: Intrinsics; bank: 0 | 1;
  half: GrayImage; Ks: Intrinsics;              // half-resolution frame and camera (search + refinement level)
  Gc: GMap; Gq: GMap; Gf: GMap;                 // smoothed gradient maps: coarse half / coarse quarter / fine half
  order: number[]; next: number;                // templates of this bank, next to scan
  hits: Hit[]; floor: number;                   // best coarse hits so far
  phase: 'coarse' | 'select' | 'refine' | 'polish' | 'done';
  hyps: { pose: Mat4; score: number }[];
  queue: Mat4[]; qi: number;                    // refinement queue
  best: TrackResult | null;
}

/** Separable box blur (radius r), applied twice ~ Gaussian: fine texture fades, large step edges remain. */
function smooth(img: GrayImage, r: number): GrayImage {
  const { width: w, height: h } = img;
  let src = img.data;
  for (let pass = 0; pass < 2; pass++) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let a = 0, n = 0;
        for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) { a += src[y * w + k]; n++; }
        tmp[y * w + x] = a / n;
      }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let a = 0, n = 0;
        for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) { a += tmp[k * w + x]; n++; }
        out[y * w + x] = a / n;
      }
    }
    src = out;
  }
  return { data: src, width: w, height: h };
}

/** Rotate a pose by the rotation vector `w` (camera frame) about the part centre `T` (model mm). */
function rotateAboutPart(pose: Mat4, T: [number, number, number], w: number[]): Mat4 {
  const c = [0, 1, 2].map((i) => pose[i][0] * T[0] + pose[i][1] * T[1] + pose[i][2] * T[2] + pose[i][3]);
  const toC: Mat4 = [[1, 0, 0, -c[0]], [0, 1, 0, -c[1]], [0, 0, 1, -c[2]], [0, 0, 0, 1]];
  const back: Mat4 = [[1, 0, 0, c[0]], [0, 1, 0, c[1]], [0, 0, 1, c[2]], [0, 0, 0, 1]];
  return poseMul(back, poseMul(se3Exp([0, 0, 0, ...w]), poseMul(toC, pose)));
}

export class GlobalSearcher {
  private templates: Template[] = [];
  private key = '';
  readonly opts: GlobalSearchOptions;

  constructor(private readonly model: TrackingModel, opts: Partial<GlobalSearchOptions> = {}) {
    this.opts = { ...DEFAULT_GLOBAL_OPTIONS, ...opts };
  }

  private nextBank: 0 | 1 = 0;

  get templateCount(): number { return this.templates.length; }

  private build(Ks: Intrinsics): void {
    const key = [Ks.fx, Ks.fy, Ks.cx, Ks.cy, Ks.width, Ks.height, this.opts.distanceMm].map((x) => x.toFixed(2)).join('|');
    if (key === this.key) return;
    this.key = key;
    this.templates = [];
    const { target: T, distanceMm: d0 } = this.opts;
    const views: [number, 0 | 1][] = [...this.opts.elevationsDeg.map((e) => [e, 0] as [number, 0]), ...this.opts.lowerElevationsDeg.map((e) => [e, 1] as [number, 1])];
    for (let az = 0; az < 360; az += this.opts.azStepDeg) {
      for (const [el, bank] of views) {
        for (const roll of this.opts.rollsDeg) {
          const pose = poseFromViewpoint(az, el, d0, T, roll);
          const all: Control[] = controlPoints(this.model, pose, Ks, 3, 4000);
          // silhouette points: the outline contrasts with any background; internal creases depend on lighting
          // and are weak on dark or rusty clips, so they are used only if the outline alone is too short
          let pts = all.filter((c) => c.kind === 0);
          if (pts.length < 40) pts = all;
          if (pts.length < 20) continue;
          const n = this.opts.maxTemplatePoints;
          if (pts.length > n) {
            const stride = pts.length / n;
            pts = Array.from({ length: n }, (_, i) => pts[Math.floor(i * stride)]);
          }
          const Zc = pose[2][0] * T[0] + pose[2][1] * T[1] + pose[2][2] * T[2] + pose[2][3];
          const uc = Ks.cx + (Ks.fx * (pose[0][0] * T[0] + pose[0][1] * T[1] + pose[0][2] * T[2] + pose[0][3])) / Zc;
          const vc = Ks.cy + (Ks.fy * (pose[1][0] * T[0] + pose[1][1] * T[1] + pose[1][2] * T[2] + pose[1][3])) / Zc;
          const m = pts.length;
          const t: Template = {
            bank, az, el, roll,
            du: new Float32Array(m), dv: new Float32Array(m), nu: new Float32Array(m), nv: new Float32Array(m),
            minU: Infinity, maxU: -Infinity, minV: Infinity, maxV: -Infinity
          };
          pts.forEach((p, i) => {
            t.du[i] = p.u - uc; t.dv[i] = p.v - vc; t.nu[i] = p.nu; t.nv[i] = p.nv;
            t.minU = Math.min(t.minU, t.du[i]); t.maxU = Math.max(t.maxU, t.du[i]);
            t.minV = Math.min(t.minV, t.dv[i]); t.maxV = Math.max(t.maxV, t.dv[i]);
          });
          this.templates.push(t);
        }
      }
    }
  }

  // ------------------------------------------------------------------ resumable search job
  // The search is split into stages that can run in time slices (stepSearch), so the tracking worker can keep
  // following the operator's manual alignment between slices instead of blocking for the whole search.

  private prepare(image: GrayImage, K: Intrinsics, bank: 0 | 1): SearchJob {
    const half = downsample(image);
    const Ks: Intrinsics = { fx: K.fx / 2, fy: K.fy / 2, cx: (K.cx + 0.5) / 2 - 0.5, cy: (K.cy + 0.5) / 2 - 0.5, width: half.width, height: half.height };
    this.build(Ks);
    const quarter = downsample(half);
    const order: number[] = [];
    this.templates.forEach((t, i) => { if (t.bank === bank) order.push(i); });
    return { image, K, bank, half, Ks, Gc: gradientMap(half, 3), Gq: gradientMap(quarter, 2), Gf: gradientMap(half, 1), order, next: 0, hits: [], floor: 0,
             phase: 'coarse', queue: [], qi: 0, best: null, hyps: [] };
  }

  /** Smoothed-gradient score: a point earns |grad across the template edge| - |grad along it| (normalised,
   *  clipped to 0..1). Background texture is fine-scale and randomly oriented (fades in the smoothing and averages
   *  to ~0); the clip's outline is a large step edge. The smoothing radius sets the spatial tolerance of each stage.
   *  Points outside the image earn 0 but still count: a clip partly out of frame ranks lower, never excluded. */
  private score(t: Template, sc: number, u0: number, v0: number, G: GMap, stride = 1): number {
    let acc = 0, cnt = 0;
    const n = t.du.length, Wl = G.width, Hl = G.height, E = G.E;
    for (let i = 0; i < n; i += stride) {
      cnt++;
      const x = (u0 + t.du[i] * sc + 0.5) | 0, y = (v0 + t.dv[i] * sc + 0.5) | 0;
      if (x < 0 || y < 0 || x >= Wl || y >= Hl) continue;
      const k = y * Wl + x;
      const gx = G.gx[k], gy = G.gy[k];
      const r = (Math.abs(gx * t.nu[i] + gy * t.nv[i]) - Math.abs(gy * t.nu[i] - gx * t.nv[i])) / E;
      acc += r > 1 ? 1 : r > 0 ? r : 0;
    }
    return acc / cnt;
  }

  /** Coarse scan of the job's templates until the deadline. Templates are in half-resolution px at the nominal
   *  distance; a near (large) template is scanned on the quarter-resolution image instead, so the cost per
   *  template stays about constant and the tolerance/step stay proportional to the clip's apparent size. */
  private coarse(job: SearchJob, deadline: number): void {
    const keep = this.opts.coarseKeep;
    while (job.next < job.order.length && performance.now() < deadline) {
      const ti = job.order[job.next++], t = this.templates[ti];
      this.opts.depthScales.forEach((ds, si) => {
        const ext = Math.max(t.maxU - t.minU, t.maxV - t.minV) / ds;          // apparent size, half-res px
        const useQ = ext > 110;
        const f = useQ ? 0.5 : 1;                                           // level px per half-res px
        const sc = f / ds;
        const G = useQ ? job.Gq : job.Gc;
        const slack = 0.25 * ext * f;                                       // up to ~25 % of the clip may be outside
        const u0 = Math.ceil(-t.minU * sc - slack), u1 = Math.floor(G.width - 1 - t.maxU * sc + slack);
        const v0 = Math.ceil(-t.minV * sc - slack), v1 = Math.floor(G.height - 1 - t.maxV * sc + slack);
        const step = 6;
        for (let v = v0; v <= v1; v += step) {
          for (let u = u0; u <= u1; u += step) {
            const sco = this.score(t, sc, u, v, G, 2);   // every 2nd point: the coarse stage only ranks
            if (job.hits.length < keep || sco > job.floor) {
              job.hits.push({ t: ti, s: si, u: u / f, v: v / f, score: sco });   // stored in half-res px
              if (job.hits.length > keep * 2) {
                job.hits.sort((a, b) => b.score - a.score);
                job.hits = job.hits.slice(0, keep);
                job.floor = job.hits[job.hits.length - 1].score;
              }
            }
          }
        }
      });
    }
    if (job.next >= job.order.length) job.phase = 'select';
  }

  /** Fine scan around the coarse hits, non-maximum suppression, re-rank by region consistency. */
  private select(job: SearchJob): void {
    const { Ks, Gf } = job;
    job.hits.sort((a, b) => b.score - a.score);
    const fine = job.hits.slice(0, this.opts.coarseKeep).map((h) => {
      const t = this.templates[h.t];
      const sc = 1 / this.opts.depthScales[h.s];
      const ext = Math.max(t.maxU - t.minU, t.maxV - t.minV) * sc;
      const r = Math.max(8, Math.round(0.06 * ext));
      let best = { ...h, score: -1 };
      for (let dv = -r; dv <= r; dv += 2) {
        for (let du = -r; du <= r; du += 2) {
          const sco = this.score(t, sc, h.u + du, h.v + dv, Gf);
          if (sco > best.score) best = { ...h, u: h.u + du, v: h.v + dv, score: sco };
        }
      }
      return best;
    }).sort((a, b) => b.score - a.score);
    const out: { pose: Mat4; score: number }[] = [];
    for (const h of fine) {
      const t = this.templates[h.t];
      const Zc = this.opts.distanceMm * this.opts.depthScales[h.s];
      const pose = poseFromViewpoint(t.az, t.el, Zc, this.opts.target, t.roll);
      // shift the part centre to the detected image position (camera-frame translation at depth Zc)
      pose[0][3] += ((h.u - Ks.cx) * Zc) / Ks.fx;
      pose[1][3] += ((h.v - Ks.cy) * Zc) / Ks.fy;
      if (out.some((o) => { const e = poseError(o.pose, pose); return e.rotDeg < 12 && e.transMm < 15; })) continue;
      out.push({ pose, score: h.score });
      if (out.length >= 3 * this.opts.refine) break;
    }
    // re-rank by edge score plus region consistency (clip inside vs surroundings): on real images other
    // high-contrast objects (paper, a phone) can out-score the clip on edges alone
    for (const o of out) o.score += regionScore(this.model, job.half, Ks, o.pose, 3);
    out.sort((a, b) => b.score - a.score);
    job.hyps = out.slice(0, this.opts.refine);
    // refinement queue: the hypotheses, then the two best restarted +-10 deg about the camera axes (the template
    // grid is 20 deg, the tracker converges from ~10 deg)
    const d = (10 * Math.PI) / 180, T = this.opts.target;
    job.queue = [...job.hyps.map((h) => h.pose)];
    for (const h of job.hyps.slice(0, 2)) {
      for (const w of [[0, d, 0], [0, -d, 0], [d, 0, 0], [-d, 0, 0], [0, 0, d], [0, 0, -d]]) job.queue.push(rotateAboutPart(h.pose, T, w));
    }
    job.phase = 'refine';
  }

  private static key(r: TrackResult): number { return r.inlierRatio + (r.region ?? 0); }
  private static lockable(r: TrackResult | null): boolean { return !!r && r.inlierRatio >= 0.6 && (r.region ?? 0) >= 0.25; }

  /** Refine queued hypotheses (on the half-resolution frame) until the deadline or a clear winner. */
  private refine(job: SearchJob, deadline: number): void {
    const T = this.opts.target, Kh = job.Ks;
    while (job.qi < job.queue.length && performance.now() < deadline) {
      const pose = job.queue[job.qi++];
      let r = trackFrame(this.model, job.half, Kh, pose, { levels: 2, searchPx: 10, iterations: 8 });
      r = trackFrame(this.model, job.half, Kh, r.pose, { levels: 1, searchPx: 7 });
      // discard refinements that ran away (part centre outside a plausible working distance)
      const zc = r.pose[2][0] * T[0] + r.pose[2][1] * T[1] + r.pose[2][2] * T[2] + r.pose[2][3];
      if (!(zc > 0.3 * this.opts.distanceMm && zc < 2 * this.opts.distanceMm)) continue;
      r.region = regionScore(this.model, job.half, Kh, r.pose, 3);
      if (!job.best || GlobalSearcher.key(r) > GlobalSearcher.key(job.best)) job.best = r;
      if (GlobalSearcher.lockable(job.best)) { job.qi = job.queue.length; break; }
    }
    if (job.qi >= job.queue.length) job.phase = 'polish';
  }

  /** Final full-resolution pass on the winner. */
  private polish(job: SearchJob): TrackResult | null {
    const r = job.best;
    job.phase = 'done';
    if (!r) return null;
    const f = trackFrame(this.model, job.image, job.K, r.pose);
    f.region = regionScore(this.model, job.image, job.K, f.pose);
    return GlobalSearcher.key(f) >= GlobalSearcher.key(r) - 0.05 ? f : r;
  }

  private pickBank(bank?: 0 | 1): 0 | 1 {
    if (bank !== undefined) return bank;
    const b: 0 | 1 = this.opts.lowerElevationsDeg.length ? this.nextBank : 0;
    this.nextBank = b === 0 && this.opts.lowerElevationsDeg.length ? 1 : 0;
    return b;
  }

  /** Coarse poses (full-resolution camera) of the best hypotheses, best first. */
  hypotheses(image: GrayImage, K: Intrinsics, bank: 0 | 1 = 0): { pose: Mat4; score: number }[] {
    const job = this.prepare(image, K, bank);
    this.coarse(job, Infinity);
    this.select(job);
    return job.hyps;
  }

  /**
   * Full global initialization in one call: coarse hypotheses refined by the edge tracker; best tracked result.
   * Without `bank`, successive calls alternate upper / lower hemisphere (an upside-down clip is found on the
   * next search, the common upright case does not pay for both).
   */
  search(image: GrayImage, K: Intrinsics, bank?: 0 | 1): TrackResult | null {
    const job = this.prepare(image, K, this.pickBank(bank));
    this.coarse(job, Infinity);
    this.select(job);
    this.refine(job, Infinity);
    return this.polish(job);
  }

  private job: SearchJob | null = null;

  /**
   * Time-sliced global search: works on the current job for about `budgetMs` (starting a new one on `image` if
   * none is running) and returns the result when the job completes, otherwise null. The job keeps the frame it
   * started on (the operator holds the device roughly still while it runs: 1-3 s on a PC).
   */
  stepSearch(image: GrayImage, K: Intrinsics, budgetMs: number): { done: boolean; result: TrackResult | null } {
    const deadline = performance.now() + budgetMs;
    if (!this.job) this.job = this.prepare(image, K, this.pickBank());
    const job = this.job;
    if (job.phase === 'coarse') this.coarse(job, deadline);
    if (job.phase === 'select' && performance.now() < deadline) this.select(job);
    if (job.phase === 'refine' && performance.now() < deadline) this.refine(job, deadline);
    if (job.phase === 'polish') {
      const result = this.polish(job);
      this.job = null;
      return { done: true, result };
    }
    return { done: false, result: null };
  }

  /** Abandon the running job (e.g. the clip was locked by other means). */
  cancel(): void { this.job = null; }
}
