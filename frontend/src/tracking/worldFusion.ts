/**
 * Multi-view fusion of the part's pose in the room (AR mode).
 *
 * A single monocular registration is precise across the image (sub-mm) but uncertain along the viewing ray (a few
 * percent of the distance). Anchoring the twin at one view's estimate therefore shows a visible gap from another
 * angle. Here every registered view adds its estimate with an anisotropic uncertainty (tight across, loose along its
 * own viewing ray) to an information filter in world coordinates: views from different angles triangulate the
 * position, so the twin settles on the part from all sides. Rotations are averaged with weights. A forgetting factor
 * lets the estimate follow a part that is moved slowly; an estimate that disagrees beyond the combined uncertainty
 * twice in a row means the part was moved: the fusion restarts there.
 */
import type { Mat4 } from './modelTracker';

type V3 = [number, number, number];
type Q = [number, number, number, number];   // w x y z

function matToQuat(R: number[][]): Q {
  const t = R[0][0] + R[1][1] + R[2][2];
  let w, x, y, z;
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    w = 0.25 * s; x = (R[2][1] - R[1][2]) / s; y = (R[0][2] - R[2][0]) / s; z = (R[1][0] - R[0][1]) / s;
  } else if (R[0][0] > R[1][1] && R[0][0] > R[2][2]) {
    const s = Math.sqrt(1 + R[0][0] - R[1][1] - R[2][2]) * 2;
    w = (R[2][1] - R[1][2]) / s; x = 0.25 * s; y = (R[0][1] + R[1][0]) / s; z = (R[0][2] + R[2][0]) / s;
  } else if (R[1][1] > R[2][2]) {
    const s = Math.sqrt(1 + R[1][1] - R[0][0] - R[2][2]) * 2;
    w = (R[0][2] - R[2][0]) / s; x = (R[0][1] + R[1][0]) / s; y = 0.25 * s; z = (R[1][2] + R[2][1]) / s;
  } else {
    const s = Math.sqrt(1 + R[2][2] - R[0][0] - R[1][1]) * 2;
    w = (R[1][0] - R[0][1]) / s; x = (R[0][2] + R[2][0]) / s; y = (R[1][2] + R[2][1]) / s; z = 0.25 * s;
  }
  const n = Math.hypot(w, x, y, z);
  return [w / n, x / n, y / n, z / n];
}

function quatToMat(q: Q): number[][] {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

function slerp(a: Q, b: Q, t: number): Q {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const bb: Q = d < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b;
  d = Math.abs(d);
  if (d > 0.9995) {
    const r: Q = [a[0] + t * (bb[0] - a[0]), a[1] + t * (bb[1] - a[1]), a[2] + t * (bb[2] - a[2]), a[3] + t * (bb[3] - a[3])];
    const n = Math.hypot(...r);
    return [r[0] / n, r[1] / n, r[2] / n, r[3] / n];
  }
  const th = Math.acos(d), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return [wa * a[0] + wb * bb[0], wa * a[1] + wb * bb[1], wa * a[2] + wb * bb[2], wa * a[3] + wb * bb[3]];
}

function inv3(M: number[][]): number[][] | null {
  const [a, b, c] = M[0], [d, e, f] = M[1], [g, h, i] = M[2];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-18) return null;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}

export interface FusionObs {
  sigmaAcrossMm: number;   // across the image (sub-mm .. 1-2 mm)
  sigmaAlongMm: number;    // along the viewing ray (a few % of the distance)
  weight?: number;         // 1 for a good lock, lower for a degraded one
}

export class WorldPoseFuser {
  private L: number[][] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];   // information matrix (1/mm^2)
  private eta: V3 = [0, 0, 0];
  private q: Q | null = null;
  private qWeight = 0;
  private outliers = 0;
  private rotOutliers = 0;
  constructor(private readonly forget = 0.85, private readonly gate = 25) {}

  reset(): void {
    this.L = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    this.eta = [0, 0, 0];
    this.q = null; this.qWeight = 0; this.outliers = 0; this.rotOutliers = 0;
  }

  get empty(): boolean { return this.q === null; }

  /** Current fused position (mm) and its covariance. */
  private state(): { t: V3; S: number[][] } | null {
    const S = inv3(this.L);
    if (!S) return null;
    const t: V3 = [0, 1, 2].map((i) => S[i][0] * this.eta[0] + S[i][1] * this.eta[1] + S[i][2] * this.eta[2]) as V3;
    return { t, S };
  }

  /**
   * Add one view: the part's pose in the room from this view (world_from_obj) and the camera pose of that view
   * (world_from_cam, OpenCV camera: z = viewing direction). Returns the fused world_from_obj.
   */
  add(worldFromObj: Mat4, worldFromCam: Mat4, o: FusionObs): Mat4 {
    const w = o.weight ?? 1;
    const t: V3 = [worldFromObj[0][3], worldFromObj[1][3], worldFromObj[2][3]];
    const R = worldFromCam;    // columns: camera x, y, z axes in the world
    const d = [1 / (o.sigmaAcrossMm ** 2), 1 / (o.sigmaAcrossMm ** 2), 1 / (o.sigmaAlongMm ** 2)];
    const Lo = [0, 1, 2].map((i) => [0, 1, 2].map((j) => w * (R[i][0] * d[0] * R[j][0] + R[i][1] * d[1] * R[j][1] + R[i][2] * d[2] * R[j][2])));
    const cur = this.state();
    // the part was turned (revolved / flipped) in the room: orientation far from the fused one in 2 views in a row
    // -> follow it at once instead of blending slowly
    if (this.q) {
      const qn = matToQuat(worldFromObj);
      const dot = Math.min(1, Math.abs(this.q[0] * qn[0] + this.q[1] * qn[1] + this.q[2] * qn[2] + this.q[3] * qn[3]));
      if (2 * Math.acos(dot) > (12 * Math.PI) / 180) {
        if (++this.rotOutliers >= 2) { this.reset(); }
        else return this.pose(worldFromObj);
      } else this.rotOutliers = 0;
    }
    if (cur && this.q) {
      // innovation test: does this view agree with the fused estimate within the combined uncertainty?
      const So = inv3(Lo);
      if (So) {
        const Sin = [0, 1, 2].map((i) => [0, 1, 2].map((j) => cur.S[i][j] / this.forget + So[i][j]));
        const Si = inv3(Sin);
        const e = [t[0] - cur.t[0], t[1] - cur.t[1], t[2] - cur.t[2]];
        const d2 = Si ? [0, 1, 2].reduce((acc, i) => acc + e[i] * (Si[i][0] * e[0] + Si[i][1] * e[1] + Si[i][2] * e[2]), 0) : 0;
        if (d2 > this.gate) {
          if (++this.outliers >= 2) this.reset();            // the part was moved: start again from here
          else return this.pose(worldFromObj);                // single outlier: keep the fused pose
        } else {
          this.outliers = 0;
        }
      }
    }
    for (let i = 0; i < 3; i++) {
      this.eta[i] *= this.forget;
      for (let j = 0; j < 3; j++) this.L[i][j] = this.L[i][j] * this.forget + Lo[i][j];
    }
    for (let i = 0; i < 3; i++) this.eta[i] += Lo[i][0] * t[0] + Lo[i][1] * t[1] + Lo[i][2] * t[2];
    const qo = matToQuat(worldFromObj);
    if (!this.q) { this.q = qo; this.qWeight = w; }
    else {
      this.qWeight = this.qWeight * this.forget + w;
      this.q = slerp(this.q, qo, w / this.qWeight);
    }
    return this.pose(worldFromObj);
  }

  private pose(fallback: Mat4): Mat4 {
    const s = this.state();
    if (!s || !this.q) return fallback;
    const R = quatToMat(this.q);
    return [[...R[0], s.t[0]], [...R[1], s.t[1]], [...R[2], s.t[2]], [0, 0, 0, 1]];
  }
}

/**
 * ARCore relocalisation jump between two consecutive camera poses (world_from_camera, mm): a motion no hand can make
 * in `dtMs` (field log, white desk: 303 mm + 49 deg, then 483 mm, between frames 0.3 s apart). The phone really
 * moved little, so the part's pose relative to the camera is kept and the world anchor rebased on the new pose.
 */
export function vioJump(a: Mat4, b: Mat4, dtMs: number): boolean {
  const dt = Math.max(0, Math.min(dtMs, 1000));
  const dx = b[0][3] - a[0][3], dy = b[1][3] - a[1][3], dz = b[2][3] - a[2][3];
  const dist = Math.hypot(dx, dy, dz);
  let tr = 0;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) tr += a[k][i] * b[k][i];   // trace(A^T B)
  const deg = (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI;
  return dist > 40 + 0.6 * dt || deg > 10 + 0.1 * dt;          // hand: < 0.6 m/s, < 100 deg/s
}
