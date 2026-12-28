/**
 * 6-DoF pose filter for the displayed overlay (spec §8.6): an error-state (multiplicative) extended Kalman
 * filter with a constant-velocity model.
 *
 *  state     position p (mm) and velocity v (mm/s), per axis; orientation quaternion q and angular velocity w
 *            (rad/s) in the camera frame. Orientation is propagated on the quaternion and updated through a
 *            3-vector error (rotation vector), never by averaging Euler angles.
 *  noise     process noise: white acceleration (sigmaA) and angular acceleration (sigmaAlpha). Measurement noise
 *            scales with the tracker's RMS residual (a less certain measurement moves the estimate less).
 *  outliers  a measurement more than `maxJumpDeg` / `maxJumpMm` away from the prediction is rejected; after
 *            `resetAfter` consecutive rejections the filter re-initialises on the measurement (genuine motion).
 *
 * Poses are OpenCV camera_from_model 4x4 matrices (mm), as everywhere else in the app.
 */
import { Mat4 } from './modelTracker';

type Quat = [number, number, number, number];   // w, x, y, z

function quatFromMat(R: number[][]): Quat {
  const t = R[0][0] + R[1][1] + R[2][2];
  let q: Quat;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    q = [0.25 * s, (R[2][1] - R[1][2]) / s, (R[0][2] - R[2][0]) / s, (R[1][0] - R[0][1]) / s];
  } else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) {
    const s = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2;
    q = [(R[2][1] - R[1][2]) / s, 0.25 * s, (R[0][1] + R[1][0]) / s, (R[0][2] + R[2][0]) / s];
  } else if (R[1][1] > R[2][2]) {
    const s = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2;
    q = [(R[0][2] - R[2][0]) / s, (R[0][1] + R[1][0]) / s, 0.25 * s, (R[1][2] + R[2][1]) / s];
  } else {
    const s = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2;
    q = [(R[1][0] - R[0][1]) / s, (R[0][2] + R[2][0]) / s, (R[1][2] + R[2][1]) / s, 0.25 * s];
  }
  return qNorm(q);
}

function matFromQuat(q: Quat): number[][] {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]
  ];
}

function qNorm(q: Quat): Quat {
  const n = Math.hypot(...q) || 1;
  const s = q[0] < 0 ? -1 : 1;                  // canonical hemisphere
  return [s * q[0] / n, s * q[1] / n, s * q[2] / n, s * q[3] / n];
}

function qMul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
  ];
}

function qConj(q: Quat): Quat { return [q[0], -q[1], -q[2], -q[3]]; }

function qExp(r: number[]): Quat {
  const th = Math.hypot(r[0], r[1], r[2]);
  if (th < 1e-12) return [1, r[0] / 2, r[1] / 2, r[2] / 2];
  const s = Math.sin(th / 2) / th;
  return [Math.cos(th / 2), r[0] * s, r[1] * s, r[2] * s];
}

function qLog(q: Quat): number[] {
  const qq = qNorm(q);
  const v = Math.hypot(qq[1], qq[2], qq[3]);
  if (v < 1e-12) return [2 * qq[1], 2 * qq[2], 2 * qq[3]];
  const th = 2 * Math.atan2(v, qq[0]);
  return [qq[1] / v * th, qq[2] / v * th, qq[3] / v * th];
}

export interface PoseFilterOptions {
  sigmaA: number;        // mm/s^2 process noise (hand motion)
  sigmaAlpha: number;    // rad/s^2
  baseMeasMm: number;    // measurement std at 1 px RMS (mm)
  baseMeasRad: number;   // measurement std at 1 px RMS (rad)
  maxJumpDeg: number;
  maxJumpMm: number;
  resetAfter: number;
}

export const DEFAULT_POSE_FILTER: PoseFilterOptions = {
  sigmaA: 300, sigmaAlpha: 1, baseMeasMm: 0.8, baseMeasRad: 0.006, maxJumpDeg: 20, maxJumpMm: 40, resetAfter: 3
};

/** Two-state (value, rate) Kalman filter for one axis: P = [[p00, p01], [p01, p11]]. */
class Axis {
  x = 0; v = 0; p00 = 1e6; p01 = 0; p11 = 1e6;
  predict(dt: number, q: number): void {
    this.x += this.v * dt;
    const p00 = this.p00 + dt * (2 * this.p01 + dt * this.p11) + (q * dt ** 4) / 4;
    const p01 = this.p01 + dt * this.p11 + (q * dt ** 3) / 2;
    const p11 = this.p11 + q * dt * dt;
    this.p00 = p00; this.p01 = p01; this.p11 = p11;
  }
  /** Update with an innovation (measurement - prediction) of variance r. */
  update(innov: number, r: number): void {
    const s = this.p00 + r, k0 = this.p00 / s, k1 = this.p01 / s;
    this.x += k0 * innov; this.v += k1 * innov;
    const p00 = (1 - k0) * this.p00, p01 = (1 - k0) * this.p01, p11 = this.p11 - k1 * this.p01;
    this.p00 = p00; this.p01 = p01; this.p11 = p11;
  }
}

export class PoseFilter {
  private pos = [new Axis(), new Axis(), new Axis()];
  private rot = [new Axis(), new Axis(), new Axis()];   // error state (rotation vector) + angular velocity
  private q: Quat = [1, 0, 0, 0];
  private t = 0;
  private init = false;
  private rejects = 0;
  readonly opts: PoseFilterOptions;

  constructor(opts: Partial<PoseFilterOptions> = {}) {
    this.opts = { ...DEFAULT_POSE_FILTER, ...opts };
  }

  get initialised(): boolean { return this.init; }

  reset(): void { this.init = false; this.rejects = 0; }

  private start(pose: Mat4, tMs: number): Mat4 {
    this.q = quatFromMat(pose);
    this.pos.forEach((a, i) => { a.x = pose[i][3]; a.v = 0; a.p00 = 1; a.p01 = 0; a.p11 = 1e4; });
    this.rot.forEach((a) => { a.x = 0; a.v = 0; a.p00 = 1e-4; a.p01 = 0; a.p11 = 1; });
    this.t = tMs; this.init = true; this.rejects = 0;
    return pose.map((r) => [...r]);
  }

  /** Feed one tracked pose (camera_from_model, mm) at time tMs with the tracker's RMS (px); returns the estimate. */
  update(pose: Mat4, tMs: number, rmsPx = 1): Mat4 {
    if (!this.init) return this.start(pose, tMs);
    const dt = Math.min(0.5, Math.max(1e-3, (tMs - this.t) / 1000));
    this.t = tMs;
    // predict: position with velocity, orientation with angular velocity (camera frame, left-multiplied)
    this.pos.forEach((a) => a.predict(dt, this.opts.sigmaA ** 2));
    const w = this.rot.map((a) => a.v);
    this.q = qNorm(qMul(qExp(w.map((x) => x * dt)), this.q));
    // the motion is already in q: the error state stays 0, only its covariance (and the rate) propagate
    this.rot.forEach((a) => { a.x = 0; a.predict(dt, this.opts.sigmaAlpha ** 2); a.x = 0; });
    // innovations
    const qm = quatFromMat(pose);
    const rErr = qLog(qMul(qm, qConj(this.q)));                        // rotation from prediction to measurement
    const tErr = [0, 1, 2].map((i) => pose[i][3] - this.pos[i].x);
    const jumpDeg = (Math.hypot(...rErr) * 180) / Math.PI, jumpMm = Math.hypot(...tErr);
    if (jumpDeg > this.opts.maxJumpDeg || jumpMm > this.opts.maxJumpMm) {
      if (++this.rejects >= this.opts.resetAfter) return this.start(pose, tMs);   // sustained: real motion
      return this.estimate();
    }
    this.rejects = 0;
    const s = Math.max(0.25, rmsPx);
    const rp = (this.opts.baseMeasMm * s) ** 2, rr = (this.opts.baseMeasRad * s) ** 2;
    this.pos.forEach((a, i) => a.update(tErr[i], rp));
    this.rot.forEach((a, i) => a.update(rErr[i], rr));
    // fold the orientation error back into the quaternion (multiplicative EKF reset)
    this.q = qNorm(qMul(qExp(this.rot.map((a) => a.x)), this.q));
    this.rot.forEach((a) => { a.x = 0; });
    return this.estimate();
  }

  estimate(): Mat4 {
    const R = matFromQuat(this.q);
    return [[...R[0], this.pos[0].x], [...R[1], this.pos[1].x], [...R[2], this.pos[2].x], [0, 0, 0, 1]];
  }
}

/** Overlay pose for the inspection modes (spec §8.9): free tracking, angle lock or full freeze. */
export type InspectionMode = 'FREE' | 'ANGLE_LOCK' | 'FREEZE';

/**
 * ANGLE_LOCK keeps the orientation captured at activation (camera_from_model rotation, i.e. the part's
 * orientation relative to the camera) and keeps following translation/depth. FREEZE keeps the whole pose.
 */
export function modePose(mode: InspectionMode, current: Mat4, locked: Mat4 | null): Mat4 {
  if (!locked || mode === 'FREE') return current;
  if (mode === 'FREEZE') return locked;
  return [[...locked[0].slice(0, 3), current[0][3]], [...[locked[1].slice(0, 3)][0], current[1][3]], [...locked[2].slice(0, 3), current[2][3]], [0, 0, 0, 1]];
}
