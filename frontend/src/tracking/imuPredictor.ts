/**
 * Device-motion anchoring (Twyn "extendible tracking", browser version): the phone's orientation sensor (gyro +
 * accelerometer fusion) gives the camera rotation between two frames. Every stored pose of the part (tracked,
 * predicted, held, candidate) is rotated by it, so the twin stays on the part in the room while the phone turns,
 * moves fast or the part is hidden, instead of staying frozen on the screen.
 *
 * Frames: device (x right, y up, z out of the screen), CV camera of the back camera (x right, y down, z forward).
 * R_wc = R_wd * R_ds(screen angle) * diag(1,-1,-1);  camera delta between t0 and t1: D = R_wc(t1)^T * R_wc(t0)
 * and a pose of a static part maps as P(t1) = [D | 0] * P(t0) (rotation about the camera centre).
 */
export type Mat3 = number[][];

const rad = Math.PI / 180;

export function mat3Mul(A: Mat3, B: Mat3): Mat3 {
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j]));
}
export function mat3T(A: Mat3): Mat3 {
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[j][i]));
}

/** W3C DeviceOrientation (Z-X'-Y'' intrinsic, alpha/beta/gamma in degrees) -> rotation world <- device. */
export function deviceRotation(alpha: number, beta: number, gamma: number): Mat3 {
  const a = alpha * rad, b = beta * rad, g = gamma * rad;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  const Rz: Mat3 = [[ca, -sa, 0], [sa, ca, 0], [0, 0, 1]];
  const Rx: Mat3 = [[1, 0, 0], [0, cb, -sb], [0, sb, cb]];
  const Ry: Mat3 = [[cg, 0, sg], [0, 1, 0], [-sg, 0, cg]];
  return mat3Mul(mat3Mul(Rz, Rx), Ry);
}

/** Rotation world <- CV camera for a device rotation and the screen orientation angle (deg). */
export function cameraRotation(Rwd: Mat3, screenAngleDeg: number): Mat3 {
  const s = -screenAngleDeg * rad, c = Math.cos(s), n = Math.sin(s);   // screen turned CCW by angle: axes by -angle
  // the image is shown upright on the rotated screen: screen axes are the device axes turned by the screen angle
  const Rds: Mat3 = [[c, -n, 0], [n, c, 0], [0, 0, 1]];
  const flip: Mat3 = [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  return mat3Mul(mat3Mul(Rwd, Rds), flip);
}

/** Small-angle size of a rotation (deg). */
export function rotationDeg(D: Mat3): number {
  return Math.acos(Math.max(-1, Math.min(1, (D[0][0] + D[1][1] + D[2][2] - 1) / 2))) / rad;
}

export class ImuPredictor {
  private Rwc: Mat3 | null = null;
  private lastRead: Mat3 | null = null;
  private stamp = 0;
  private handler = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    const angle = (typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : (window as unknown as { orientation?: number }).orientation) || 0;
    this.Rwc = cameraRotation(deviceRotation(e.alpha, e.beta, e.gamma), angle);
    this.stamp = performance.now();
  };
  started = false;
  /**
   * Self-check against the tracker (browsers / phones differ in sensor conventions): the sensor is only used once its
   * rotation agrees with the rotation the tracker observed between two locked frames ('direct'), or agrees inverted
   * ('inverse'); 'off' when it agrees with neither. Until then ('unknown') it is not applied.
   */
  mode: 'unknown' | 'direct' | 'inverse' | 'off' = 'unknown';
  private votes = { direct: 0, inverse: 0, none: 0 };

  /** Rotation the sensor says to apply (null: none / not validated). */
  usable(D: Mat3 | null): Mat3 | null {
    if (!D) return null;
    return this.mode === 'direct' ? D : this.mode === 'inverse' ? mat3T(D) : null;
  }

  /**
   * Vote with two consecutive locked poses (rotation parts Rprev, Rnow, camera <- part) and the sensor rotation D over
   * the same interval. A static part seen by a turning camera gives Rnow = D * Rprev.
   */
  vote(Rprev: Mat3, Rnow: Mat3, D: Mat3): void {
    const obs = mat3Mul(Rnow, mat3T(Rprev));
    const eNone = rotationDeg(obs);
    if (eNone < 3) return;                                   // too little motion to judge
    const eDir = rotationDeg(mat3Mul(obs, mat3T(D))), eInv = rotationDeg(mat3Mul(obs, D));
    if (eDir < 0.6 * eNone && eDir < eInv) this.votes.direct++;
    else if (eInv < 0.6 * eNone) this.votes.inverse++;
    else this.votes.none++;
    const v = this.votes, n = v.direct + v.inverse + v.none;
    if (n >= 3) {
      const best = Math.max(v.direct, v.inverse, v.none);
      const next = best === v.direct && v.direct >= 2 ? 'direct' : best === v.inverse && v.inverse >= 2 ? 'inverse' : 'off';
      if (next !== this.mode) this.mode = next;
      if (n >= 8) this.votes = { direct: v.direct >> 1, inverse: v.inverse >> 1, none: v.none >> 1 };   // keep adapting
    }
  }

  /** Start listening; on iOS the permission request must come from a user gesture (call again from a tap). */
  async start(): Promise<boolean> {
    if (this.started || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return this.started;
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    try {
      if (DOE.requestPermission && (await DOE.requestPermission()) !== 'granted') return false;
    } catch (_) {
      return false;
    }
    window.addEventListener('deviceorientation', this.handler);
    this.started = true;
    return true;
  }

  stop(): void {
    window.removeEventListener('deviceorientation', this.handler);
    this.started = false;
  }

  /** Sensor alive (a reading in the last 0.5 s). */
  get live(): boolean { return !!this.Rwc && performance.now() - this.stamp < 500; }

  /** Current camera orientation (world <- camera), null without a live sensor. */
  current(): Mat3 | null { return this.live ? this.Rwc : null; }

  /**
   * Validated camera rotation from orientation `Rfrom` (an earlier `current()`) to now, as a pose correction
   * (camera(then) -> camera(now)); null when there is no live, validated sensor.
   */
  since(Rfrom: Mat3 | null): Mat3 | null {
    const Rnow = this.current();
    if (!Rfrom || !Rnow) return null;
    return this.usable(mat3Mul(mat3T(Rnow), Rfrom));
  }

  /** Feed a camera rotation directly (tests, or another pose source such as WebXR). */
  feed(Rwc: Mat3): void { this.Rwc = Rwc; this.stamp = performance.now(); }

  /**
   * Camera rotation since the previous call (maps camera(t_prev) coordinates to camera(now)); null when there is
   * no sensor. Implausible jumps (> 45 deg in one frame: sensor glitch / compass re-alignment) are ignored.
   */
  delta(): Mat3 | null {
    if (!this.Rwc || !this.live) { this.lastRead = null; return null; }
    const prev = this.lastRead;
    this.lastRead = this.Rwc;
    if (!prev) return null;
    const D = mat3Mul(mat3T(this.Rwc), prev);
    return rotationDeg(D) > 45 ? null : D;
  }
}
