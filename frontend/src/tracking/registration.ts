/**
 * Registration state machine (plan.md Phase 5): Twyn-style init guide -> lock -> continuous tracking.
 *
 *  NOT_TRACKED      the twin is shown dimmed at the authored initial viewpoint (guide pose). Frames try the
 *                   guide pose and nearby hypotheses (round-robin). After `globalEveryFrames` frames without a
 *                   candidate, one frame runs the global auto-initialization (globalSearch.ts: any viewpoint,
 *                   anywhere in the image), so the operator does not have to match the guide. A candidate that
 *                   passes the quality gate for `lockFrames` consecutive frames is locked.
 *  TRACKING_GOOD    frame-to-frame tracking from the previous pose ("Tracking Quality Good").
 *  DEGRADED         quality below the gate; previous pose kept. After `lostAfterFrames` and `lostAfterMs` -> NOT_TRACKED,
 *                   with the twin HELD at its last pose (not the guide) while re-acquiring; re-locks in 1 frame there.
 *
 * The quality gate uses the project's Global Matching Threshold (edge inlier ratio, 0.40..0.80).
 */
import { Mat4, TrackResult, poseMul, se3Exp } from './modelTracker';

export type RegistrationState = 'NOT_TRACKED' | 'TRACKING_GOOD' | 'DEGRADED';

export interface RegistrationConfig {
  matchingThreshold: number;   // min edge inlier ratio (0..1), Twyn "Global Matching Threshold"
  maxRmsPx: number;       // keep tracking while RMS <= this
  lockMaxRmsPx: number;   // stricter RMS to *acquire* a lock (px; used when the tracker reports no mm scale)
  lockMaxRmsMm: number;   // the same on the part (mm); should be ~0.65 x the tracker's inlierMm
  keepMaxRmsMm: number;   // RMS (mm) to keep a lock; >= lockMaxRmsMm (~0.75 x the tracker's inlierMm)
  minSilIoU: number;      // silhouette overlap with the segmented clip (when available) to KEEP a lock
  lockMinSilIoU: number;
  requireSilhouette: boolean;  // acquire only with silhouette evidence (set once the silhouette bank is loaded)
  heapMode: boolean;
  lockMaxOffCentre: number;    // acquire only when the part centre is within this fraction of the image centre           // operator-selected "Lot mode": parts in a heap, edge-only locks under the guide allowed  // ... to ACQUIRE a lock (correct real locks: median 0.76, 10th pct 0.59; wrong poses lower)
  strongSilIoU: number;   // silhouette overlap that lets edge agreement drop to 60 % of the matching threshold
  minRegion: number;      // region consistency needed to acquire a lock (inside = clip vs. band = surroundings);
                          // rejects poses that hug other high-contrast objects (phones, paper) on real images
  minCoverage: number;
  lockFrames: number;
  relockFrames: number;        // frames to re-lock shortly after a lock was lost
  relockWindowMs: number;
  lostAfterMs: number;
  lostAfterFrames: number;     // a lock survives at least this many bad frames (and lostAfterMs) before it is dropped
  guideTarget: [number, number, number]; // part centre (model mm) used for hypothesis rotations
  globalInit: boolean;                   // run the global auto-initialization when the guide does not match
  globalEveryFrames: number;             // failed guide-hypothesis frames between two global searches
  anchoredHoldMs: number;                // how long a lost twin is held where it was when the camera motion is known
}

export const DEFAULT_REGISTRATION_CONFIG: RegistrationConfig = {
  anchoredHoldMs: 8000,
  matchingThreshold: 0.45,     // validated on real footage (correct fits at 42-71 % edge agreement)
  maxRmsPx: 2.0,
  lockMaxRmsPx: 1.2,
  lockMaxRmsMm: 1.3,      // tracker inlierMm 2.0 (a forged clip deviates 1-2 mm from the drawing's nominal curves)
  keepMaxRmsMm: 1.5,
  minRegion: 0.15,
  minSilIoU: 0.4,
  lockMinSilIoU: 0.6,
  requireSilhouette: false,
  heapMode: false,
  lockMaxOffCentre: 0.3,
  strongSilIoU: 0.7,
  minCoverage: 0.3,
  lockFrames: 5,
  relockFrames: 2,
  relockWindowMs: 4000,
  lostAfterMs: 1200,
  lostAfterFrames: 6,
  guideTarget: [54.6, 34, -7],
  globalInit: true,
  globalEveryFrames: 5
};

export interface RegistrationUpdate {
  state: RegistrationState;
  pose: Mat4;            // pose to render (guide pose while NOT_TRACKED)
  quality: { inlierRatio: number; rmsPx: number; coverage: number };
  goodStreak: number;
  justLocked: boolean;
  fitAccepted: boolean;
  poseSource: 'LIVE_FIT' | 'HELD' | 'GUIDE';
  evidenceAgeMs: number;
  rejectionReasons: string[];
}

/**
 * Twyn's initialisation: the operator holds the dimmed twin over the part (init viewpoint) and the lock is taken when
 * the CAD edges match the image ("global matching threshold"). No silhouette is needed, so a busy or coloured
 * background, or objects around the part, cannot prevent it. Safety: only for a fit that converged FROM the guide
 * (checked by the caller), with a SHARP edge fit (agreement collapses when moved a few mm: a real part, not a desk
 * edge or screen text), the twin's measured depth where available, and no implausible size.
 */
function passesGuideLock(r: TrackResult, c: RegistrationConfig): boolean {
  if (r.inView !== undefined && r.inView < 0.95) return false;          // whole part in view
  if (r.depthScore !== undefined && r.depthScore < 0.4) return false;
  if (r.extent !== undefined && r.extent > 1.15) return false;
  if (r.silIoU !== undefined && r.silIoU < (c.heapMode ? 0.3 : 0.5)) return false;   // outline beside / off the part
  const rmsOk = r.rmsMm !== undefined && Number.isFinite(r.rmsMm) ? r.rmsMm <= c.lockMaxRmsMm : r.rmsPx <= c.lockMaxRmsPx;
  return r.inlierRatio >= c.matchingThreshold && r.coverage >= c.minCoverage && rmsOk && (r.peak ?? 0) >= 0.12;
}

function passes(r: TrackResult, c: RegistrationConfig, acquiring = false): boolean {
  // measured depth (ARCore / ToF, AR mode): the twin must sit at the real distance of the part
  if (r.depthScore !== undefined && r.depthScore < (acquiring ? 0.4 : 0.2)) return false;   // synthetic: true pose 0.68, 4-8 cm off <= 0.17
  // physically implausible: the twin drawn larger than the whole frame (fits edges of the table / background at a huge
  // scale; seen on phone recordings), or a pixel error so large that only the tiny mm-per-pixel scale of such a pose
  // makes it look precise
  if (r.extent !== undefined && r.extent > 1.15) return false;
  // a NEW lock needs the part to fit on screen with margin: a twin spanning almost the whole frame was a dark chair /
  // bag behind the part, fitted ~5x too near (field data: extent 0.95-0.97 while the real clip was 1 m away)
  if (acquiring && r.extent !== undefined && r.extent > 0.85) return false;
  // ... and the WHOLE part in view: fits cut by the image border were dark table edges / floor (field data)
  if (acquiring && r.inView !== undefined && r.inView < 0.95) return false;
  // a NEW lock is taken only on the part the operator points the camera at (near the image centre): cables, keyboards,
  // drawers and screens off to the side were taken for the part on demo photos. Keeping a lock works anywhere.
  if (acquiring && r.offCentre !== undefined && r.offCentre > c.lockMaxOffCentre) return false;
  // an edge-only fit is not evidence of the part (screen text, desk edges and keyboards match CAD edges too, seen on
  // demo photos): with the silhouette bank loaded a lock is only acquired with silhouette evidence, except in Lot mode
  // measured depth agreeing with the twin (ARCore / ToF) is background-independent evidence of the part: it stands in
  // for the silhouette on a busy background, where the part cannot be segmented
  const depthOk = r.depthScore !== undefined && r.depthScore >= 0.5 && (r.peak ?? 0) >= 0.1;
  if (acquiring && c.requireSilhouette && !c.heapMode && r.silIoU === undefined && !depthOk) return false;
  if (r.clutter && c.heapMode) {
    // busy scene (pile of parts): no silhouette / region evidence exists. Edges are found everywhere there, so edge
    // agreement alone cannot tell the part from the heap: a lock also needs a SHARP fit (agreement collapses when the
    // twin is moved a few mm off it; measured on a heap of ERC clips: true fits 0.14-0.20, false fits <= 0.10).
    // Neighbouring clips hide parts of the outline, so the edge agreement is naturally lower than on a table.
    if (acquiring && r.silIoU !== undefined) {
      // busy surroundings but the part itself separates (laptop / screen text next to it): outline + sharp edges
      return r.silIoU >= c.lockMinSilIoU && (r.peak ?? 0) >= 0.12 && r.inlierRatio >= 0.38 && r.coverage >= 0.38 &&
        (r.rmsMm ?? Infinity) <= 1.3;
    }
    if (acquiring) {
      return (r.peak ?? 0) >= 0.12 && r.inlierRatio >= 0.38 && r.coverage >= 0.38 &&
        (r.rmsMm !== undefined && Number.isFinite(r.rmsMm) ? r.rmsMm <= 1.0 : r.rmsPx <= c.lockMaxRmsPx);
    }
    return r.inlierRatio >= 0.75 * c.matchingThreshold && r.coverage >= 0.3 &&
      (r.rmsPx <= c.maxRmsPx || (r.rmsMm !== undefined && r.rmsMm <= c.keepMaxRmsMm));
  }
  // Evidence fusion (validated on real footage): the silhouette overlap with the segmented part and the edge
  // agreement are complementary. A poor silhouette fails whatever the edges say (edges can lock onto contours
  // inside the part at a wrong scale).
  // a lock is only ACQUIRED when the twin covers the segmented part well: a pose shifted onto the wrong leg / bow of
  // the part matches half of the edges but not the silhouette (seen on phone recordings)
  // (thin parts seen edge-on give narrow silhouettes with a lower overlap: there strong edges (>= 60 %) carry 0.45;
  // the wrong-leg poses on phone recordings matched only 48-55 % of the edges)
  const silMin = acquiring ? (r.inlierRatio >= 0.6 ? Math.min(0.45, c.lockMinSilIoU) : c.lockMinSilIoU) : c.minSilIoU;
  if (r.silIoU !== undefined && r.silIoU < silMin) return false;
  const strongSil = r.silIoU !== undefined && r.silIoU >= c.strongSilIoU;
  // A strong silhouette lets weaker edges KEEP a lock (dark steel under uneven light), but never ACQUIRE one with
  // weak edges: another object of a similar outline (a bottle on the desk) must not be taken for the part.
  // KEEPING a lock is more lenient than acquiring one: the outline is not re-checked on every tracking frame and the
  // edge agreement frame to frame sits just under the acquisition fit (field data: locked at 0.41-0.46 on a clean
  // table, every frame under 0.45 dropped the lock). The RMS check below still bounds the keep.
  const veryStrongSil = r.silIoU !== undefined && r.silIoU >= 0.78 && (r.region ?? 0) >= 0.2;
  const edgeMin = veryStrongSil && acquiring ? 0.65 * c.matchingThreshold
    : strongSil ? (acquiring ? 0.85 : 0.6) * c.matchingThreshold
    : (acquiring ? 1 : 0.75) * c.matchingThreshold;
  const covMin = strongSil ? (acquiring ? 0.85 : 0.6) * c.minCoverage : (acquiring ? 1 : 0.75) * c.minCoverage;
  if (r.inlierRatio < edgeMin || r.coverage < covMin) return false;
  // keeping a lock must be at least as lenient as acquiring one: real clips fit at ~1 mm RMS (4 px at 20 cm)
  if (!acquiring) return r.rmsPx <= c.maxRmsPx || (r.rmsMm !== undefined && r.rmsMm <= c.keepMaxRmsMm);
  // overwhelming evidence (silhouette >= 0.8 AND edges >= 70 %): a forged part that deviates more from the nominal
  // CAD (longer toe leg on demo photos: 1.6 mm RMS at sil 0.88 / edges 0.81) still locks
  const rmsCapMm = (r.silIoU ?? 0) >= 0.8 && r.inlierRatio >= 0.7 ? 1.8 : c.lockMaxRmsMm;
  const rmsOk = r.rmsMm !== undefined && Number.isFinite(r.rmsMm) ? r.rmsMm <= rmsCapMm || r.rmsPx <= c.lockMaxRmsPx : r.rmsPx <= c.lockMaxRmsPx;
  return rmsOk && (r.region === undefined || r.region >= c.minRegion);
}

/** Translation (mm) and rotation (deg) between two poses. */
function poseDistance(A: Mat4, B: Mat4): { mm: number; deg: number } {
  let tr = 0;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) tr += A[i][k] * B[i][k];
  return { mm: Math.hypot(A[0][3] - B[0][3], A[1][3] - B[1][3], A[2][3] - B[2][3]),
           deg: (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI };
}

/** Rotate a pose about the part centre (camera frame) and scale its distance. */
function hypothesis(pose: Mat4, target: [number, number, number], rollRad: number, depthScale: number): Mat4 {
  const c = [0, 1, 2].map((i) => pose[i][0] * target[0] + pose[i][1] * target[1] + pose[i][2] * target[2] + pose[i][3]);
  const toC: Mat4 = [[1, 0, 0, -c[0]], [0, 1, 0, -c[1]], [0, 0, 1, -c[2]], [0, 0, 0, 1]];
  const back: Mat4 = [[1, 0, 0, c[0] * depthScale], [0, 1, 0, c[1] * depthScale], [0, 0, 1, c[2] * depthScale], [0, 0, 0, 1]];
  return poseMul(back, poseMul(se3Exp([0, 0, 0, 0, 0, rollRad]), poseMul(toC, pose)));
}

export class RegistrationController {
  private cfg: RegistrationConfig;
  private guide: Mat4;
  private state: RegistrationState = 'NOT_TRACKED';
  private pose: Mat4;
  private streak = 0;
  private candidate: Mat4 | null = null;
  private degradedSince = 0;
  private hypIndex = 0;
  private sinceGlobal = 0;
  private prevPose: Mat4 | null = null;     // pose of the previous good frame (constant-velocity prediction)
  private badFrames = 0;
  private softBad = 0;
  private lostAt = -Infinity;
  private held: Mat4 | null = null;         // last good pose once locked: shown (not the guide) while re-acquiring
  private holdTick = 0;
  private nearMisses = 0;   // consecutive near misses on the same candidate (a stuck candidate blocks a fresh search)
  private heldSince = 0;
  private lastClutter = false;
  private altTick = 0;
  private lastAcceptedAt = -Infinity;
  private readonly hypotheses: [number, number][] = [
    [0, 1], [0.21, 1], [-0.21, 1], [0, 0.88], [0, 1.12], [0.21, 0.88], [-0.21, 1.12], [0.21, 1.12], [-0.21, 0.88]
  ];

  private readonly clutterHypotheses: [number, number][] = [[0, 1], [0.07, 1], [0, 0.96], [-0.07, 1], [0, 1.04]];

  constructor(guidePose: Mat4, cfg: Partial<RegistrationConfig> = {}) {
    this.cfg = { ...DEFAULT_REGISTRATION_CONFIG, ...cfg };
    this.guide = guidePose;
    this.pose = guidePose;
  }

  /** consecutive passing frames towards a new lock (0 while plainly searching) */
  get currentStreak(): number { return this.streak; }
  get currentState(): RegistrationState { return this.state; }
  get guidePose(): Mat4 { return this.guide; }

  /**
   * The camera focal length was corrected by factor `s` (automatic calibration): scale the depth of the tracked
   * and candidate poses by the same factor, so the twin keeps its image size and the lock is kept.
   */
  rescaleDepth(s: number): void {
    const sc = (P: Mat4): Mat4 => P.map((row, i) => (i < 3 ? [row[0], row[1], row[2], row[3] * s] : row.slice()));
    this.pose = sc(this.pose);
    if (this.candidate) this.candidate = sc(this.candidate);
  }
  get config(): RegistrationConfig { return this.cfg; }

  /**
   * The camera rotated by D (3x3, camera(t_prev) -> camera(now), from the phone's motion sensor): rotate every stored
   * pose of the part with it, so the twin stays on the part in the room (tracked, predicted, degraded and held alike)
   * instead of being frozen on the screen while the phone turns.
   */
  applyCameraRotation(D: number[][]): void {
    this.applyCameraMotion([[D[0][0], D[0][1], D[0][2], 0], [D[1][0], D[1][1], D[1][2], 0], [D[2][0], D[2][1], D[2][2], 0], [0, 0, 0, 1]]);
  }

  /** Full camera motion T (4x4, camera(t_prev) -> camera(now), mm), e.g. from ARCore world tracking (WebXR). */
  applyCameraMotion(T: Mat4): void {
    const mv = (P: Mat4): Mat4 => {
      const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
        out[i][j] = T[i][0] * P[0][j] + T[i][1] * P[1][j] + T[i][2] * P[2][j] + (j === 3 ? T[i][3] : 0);
      }
      return out;
    };
    if (this.state !== 'NOT_TRACKED') this.pose = mv(this.pose);
    // the sensor now accounts for the camera motion: the constant-velocity prediction would count it a second time
    this.prevPose = null;
    if (this.held) this.held = mv(this.held);
    if (this.candidate) this.candidate = mv(this.candidate);
  }

  /** Motion sensor available: a held twin stays anchored for longer (otherwise it would drift with the phone). */
  anchored = false;

  setThreshold(t: number): void { this.cfg.matchingThreshold = Math.min(0.8, Math.max(0.4, t)); }

  setGuide(guidePose: Mat4): void {
    this.guide = guidePose;
    if (this.state === 'NOT_TRACKED') this.pose = guidePose;
  }

  /** Back to the init guide (re-initialize button). */
  /** Full reset (re-initialise button, new camera): forget the held pose and start from the guide. */
  reset(): void {
    this.held = null;
    this.lose();
  }

  /** Lock lost but the twin is held at its last pose while the part is re-acquired. */
  get holding(): boolean { return this.state === 'NOT_TRACKED' && !!this.held; }

  /** Without a motion sensor a held twin is only trusted briefly; with one (anchored) for longer. */
  private expireHold(nowMs: number): void {
    if (this.held && nowMs - this.heldSince > (this.anchored ? this.cfg.anchoredHoldMs : 2500)) this.held = null;
  }

  private lose(): void {
    this.state = 'NOT_TRACKED';
    this.pose = this.guide;
    this.streak = 0;
    this.candidate = null;
    this.sinceGlobal = 0;
    this.prevPose = null;
    this.badFrames = 0;
  }

  /**
   * True when the next frame should run the global auto-initialization instead of a guide hypothesis:
   * not tracked and `globalEveryFrames` frames since the last one (a candidate does not block it: a wrong candidate
   * clinging to clutter must not prevent re-initialisation).
   */
  wantsGlobalSearch(): boolean {
    return this.cfg.globalInit && this.state === 'NOT_TRACKED' && this.sinceGlobal >= this.cfg.globalEveryFrames;
  }

  /**
   * Start pose and mode for the next frame (call once per frame, then `update` with its result). With `sliced`
   * the global search runs in time slices alongside normal tracking from the guide, so it is requested on every
   * frame while acquiring; otherwise one blocking search runs every `globalEveryFrames` frames.
   */
  nextRequest(sliced = false): { pose: Mat4; global: boolean } {
    if (sliced) {
      // initialise on every acquiring frame, even while refining a candidate: the frame processor keeps the better
      // of (fresh initialisation, candidate tracking), so a wrong candidate clinging to clutter cannot block
      // re-initialisation
      // also while DEGRADED: after a fast turn the previous pose is stale and plain tracking cannot recover
      const acquiring = this.cfg.globalInit && this.state !== 'TRACKING_GOOD';
      // fast confirmation: the last frame already passed the lock gate with this candidate, so the next frame only
      // tracks from it (no new search: ~5x cheaper); a candidate that then fails is dropped and the search resumes
      if (acquiring && this.state === 'NOT_TRACKED' && this.candidate && this.streak >= 1) return { pose: this.candidate, global: false };
      return { pose: this.nextStartPose(), global: acquiring };
    }
    if (this.wantsGlobalSearch()) {
      this.sinceGlobal = 0;
      return { pose: this.guide, global: true };
    }
    if (this.state === 'NOT_TRACKED') this.sinceGlobal++;
    return { pose: this.nextStartPose(), global: false };
  }

  /**
   * Constant-velocity prediction: the last inter-frame motion of the part relative to the camera (phone OR object
   * moved) is applied once more, so a fast turn still starts the tracker near the new pose.
   * Delta = P_k * P_{k-1}^-1 (camera frame), prediction = Delta * P_k; not extrapolated past 25 deg / 60 mm.
   */
  predictedPose(): Mat4 {
    const P = this.pose, Q = this.prevPose;
    if (!Q) return P;
    const Rq = [0, 1, 2].map((i) => [0, 1, 2].map((j) => Q[j][i]));
    const tq = [0, 1, 2].map((i) => -(Rq[i][0] * Q[0][3] + Rq[i][1] * Q[1][3] + Rq[i][2] * Q[2][3]));
    const D = poseMul(P, [[...Rq[0], tq[0]], [...Rq[1], tq[1]], [...Rq[2], tq[2]], [0, 0, 0, 1]]);
    const ang = Math.acos(Math.max(-1, Math.min(1, (D[0][0] + D[1][1] + D[2][2] - 1) / 2)));
    if (ang > (25 * Math.PI) / 180 || Math.hypot(D[0][3], D[1][3], D[2][3]) > 60) return P;
    return poseMul(D, P);
  }

  /** Pose the tracker should start from for the next frame. */
  nextStartPose(): Mat4 {
    if (this.state !== 'NOT_TRACKED') return this.predictedPose();
    // keep refining a promising candidate; in a heap alternate with fresh starts at the guide, since a candidate there
    // may be a neighbouring clip and the operator keeps steering the phone onto the right one
    if (this.candidate && !(this.lastClutter && this.altTick++ % 2 === 1)) return this.candidate;
    if (this.held && this.holdTick++ % 2 === 0) return this.held;   // the part is most likely still where it was
    // in a heap the operator holds the guide on the clip: small hypotheses only (large ones land on neighbours)
    const hyps = this.lastClutter ? this.clutterHypotheses : this.hypotheses;
    const [roll, depth] = hyps[this.hypIndex++ % hyps.length];
    return hypothesis(this.guide, this.cfg.guideTarget, roll, depth);
  }

  update(result: TrackResult, nowMs: number): RegistrationUpdate {
    // physically impossible fit (twin metres away / a few pixels big: phone log z = 7.3 m, extent 0.02): it matches
    // noise trivially, so never keep it as a candidate or a pose - fall back to the guide and search again
    const zc = result.pose[2][3];
    if (!Number.isFinite(zc) || zc < 30 || (result.extent !== undefined && result.extent < 0.06)) {
      this.candidate = null;
      result = { ...result, inlierRatio: 0, coverage: 0 };
    }
    // acquiring and recovering from DEGRADED (where re-initialisation also runs) use the strict gate incl. region
    // strict gate when acquiring, or when a degraded lock would jump far (a re-initialisation elsewhere); a lock
    // that stays consistent with its pose is kept with the lenient, occlusion-tolerant gate
    const far = this.state === 'DEGRADED' && (poseDistance(result.pose, this.pose).mm > 40 || poseDistance(result.pose, this.pose).deg > 25);
    const guideNear = (() => { const g = poseDistance(result.pose, this.guide); return g.mm < 45 && g.deg < 30; })();
    const ok = passes(result, this.cfg, this.state === 'NOT_TRACKED' || far) ||
      (this.state === 'NOT_TRACKED' && guideNear && passesGuideLock(result, this.cfg));
    let justLocked = false;
    let fitAccepted = false;
    const rejectionReasons: string[] = [];
    if (!ok) rejectionReasons.push('gate_failed');
    this.lastClutter = !!result.clutter;
    this.expireHold(nowMs);
    if (this.state === 'NOT_TRACKED') {
      // in a busy scene a lock is only taken where the operator holds the guide (or where the twin is held):
      // identical neighbouring parts and other objects elsewhere in the image are never grabbed
      const nearGuide = (P: Mat4) => {
        const g = poseDistance(P, this.guide), h = this.held ? poseDistance(P, this.held) : null;
        return (g.mm < 45 && g.deg < 30) || (!!h && h.mm < 45 && h.deg < 30);
      };
      // a lock needs consecutive frames that agree with each other (a real part does not jump between frames)
      // (compared at the part centre: symmetric parts (box, bottle) come back in equivalent orientations, same image)
      const T = this.cfg.guideTarget;
      const at = (P: Mat4) => [0, 1, 2].map((i) => P[i][0] * T[0] + P[i][1] * T[1] + P[i][2] * T[2] + P[i][3]);
      const tolMm = (result.silIoU ?? 0) >= 0.7 && result.inlierRatio >= 0.55 ? 10 : 8;
      const stable = !this.candidate || Math.hypot(...at(result.pose).map((v, i) => v - at(this.candidate!)[i])) < tolMm;
      // without any silhouette evidence a lock is only taken where the operator holds the guide: in a heap (identical
      // parts everywhere) and, once the bank is loaded, anywhere (an edge-only fit elsewhere locked onto a desk edge)
      const depthOk = result.depthScore !== undefined && result.depthScore >= 0.5 && (result.peak ?? 0) >= 0.1;
      if (ok && result.silIoU === undefined && result.clutter && !nearGuide(result.pose) && !depthOk) {
        this.streak = 0;
        this.candidate = null;
        rejectionReasons.push('clutter_without_silhouette');
      } else if (ok) {
        this.streak = stable ? this.streak + 1 : 1;
        this.nearMisses = 0;
        this.candidate = result.pose;
        // re-acquired where the twin is held: lock at once; shortly after a loss or with a strong silhouette: quickly
        const d = this.held ? poseDistance(result.pose, this.held) : null;
        const need = d && d.mm < 40 && d.deg < 25 ? 1
          : nowMs - this.lostAt < this.cfg.relockWindowMs ? this.cfg.relockFrames
          : result.clutter || (guideNear && result.silIoU === undefined) ? 3
          // overwhelming evidence (silhouette and edges both strong): 2 consistent frames are enough (faster start)
          : (result.silIoU ?? 0) >= 0.75 && result.inlierRatio >= 0.6 ? Math.min(2, this.cfg.lockFrames)
          : (result.silIoU ?? 0) >= this.cfg.strongSilIoU ? Math.min(3, this.cfg.lockFrames) : this.cfg.lockFrames;
        if (this.streak >= need) {
          this.state = 'TRACKING_GOOD';
          this.pose = result.pose;
          this.prevPose = null;
          this.candidate = null;
          this.badFrames = 0;
          this.held = null;
          justLocked = true;
          fitAccepted = true;
          this.lastAcceptedAt = nowMs;
        } else {
          rejectionReasons.push('acquiring_streak');
        }
      } else {
        this.streak = 0;
        // a near miss keeps being refined; a clear miss returns to the hypotheses
        // (in a heap only a sharp near miss: a blunt one is clutter and would block the other start hypotheses)
        this.candidate = (result.clutter ? (result.peak ?? 0) >= 0.1 : result.inlierRatio >= 0.6 * this.cfg.matchingThreshold) ? result.pose : null;
        // a candidate that keeps missing for ~6 frames is dropped: the search restarts from the guide hypotheses
        if (this.candidate && ++this.nearMisses > 6) { this.candidate = null; this.nearMisses = 0; }
        if (!this.candidate) this.nearMisses = 0;
      }
    } else {
      // jump check against the motion prediction, not the previous pose: fast but smooth motion is genuine
      const pred = this.predictedPose();
      const jump = poseDistance(result.pose, pred);
      // a big jump is accepted only from a strong fit (the part itself was moved / turned), never from a weak one
      const strongFit = result.inlierRatio >= 0.7 && (result.silIoU ?? 0) >= 0.75 && result.coverage >= 0.6;
      const implausibleSnap = this.state === 'TRACKING_GOOD' && (jump.mm > 60 || jump.deg > 35) && !strongFit;
      if (implausibleSnap) rejectionReasons.push('implausible_jump');
      if (ok && !implausibleSnap) {
        this.prevPose = this.state === 'TRACKING_GOOD' ? this.pose : null;
        this.pose = result.pose;
        this.state = 'TRACKING_GOOD';
        this.badFrames = 0;
        this.softBad = 0;
        fitAccepted = true;
        this.lastAcceptedAt = nowMs;
      } else {
        // hysteresis: one bad frame never drops a lock; it is dropped only after several bad frames AND some time,
        // and even then the twin stays where it was (held) while the part is re-acquired
        // one bad frame keeps the lock (twin stays at its last good pose); a second one in a row degrades it.
        // A cut-off / impossible view drops it at once.
        const dip = (result.inView === undefined || result.inView >= 0.9) && (result.extent === undefined || result.extent <= 1.0);
        if (this.state === 'TRACKING_GOOD' && dip && ++this.softBad < 2) {
          this.prevPose = null;
          return {
            state: this.state,
            pose: this.pose,
            quality: { inlierRatio: result.inlierRatio, rmsPx: result.rmsPx, coverage: result.coverage },
            goodStreak: this.streak,
            justLocked: false,
            fitAccepted: false,
            poseSource: 'HELD',
            evidenceAgeMs: Number.isFinite(this.lastAcceptedAt) ? Math.max(0, nowMs - this.lastAcceptedAt) : Infinity,
            rejectionReasons: rejectionReasons.length ? rejectionReasons : ['soft_bad_frame'],
          };
        }
        if (this.state === 'TRACKING_GOOD') { this.state = 'DEGRADED'; this.degradedSince = nowMs; this.badFrames = 0; }
        this.badFrames++;
        this.prevPose = null;
        if (this.badFrames >= this.cfg.lostAfterFrames && nowMs - this.degradedSince > this.cfg.lostAfterMs) {
          this.lostAt = nowMs;
          this.held = this.pose;
          this.heldSince = nowMs;
          this.lose();
        }
      }
    }
    const poseSource = fitAccepted ? 'LIVE_FIT' : (this.state === 'NOT_TRACKED' ? (this.held ? 'HELD' : 'GUIDE') : 'HELD');
    return {
      state: this.state,
      pose: this.state === 'NOT_TRACKED' ? (this.held ?? this.guide) : this.pose,
      quality: { inlierRatio: result.inlierRatio, rmsPx: result.rmsPx, coverage: result.coverage },
      goodStreak: this.streak,
      justLocked,
      fitAccepted,
      poseSource,
      evidenceAgeMs: Number.isFinite(this.lastAcceptedAt) ? Math.max(0, nowMs - this.lastAcceptedAt) : Infinity,
      rejectionReasons,
    };
  }
}
