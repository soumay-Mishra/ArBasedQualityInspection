/**
 * Automatic camera calibration, no target needed.
 *
 *  CameraAutoCalibrator.resolve(stream): best intrinsics available the moment the camera opens:
 *    1. a board (ChArUco) calibration of this device + resolution (cached or on the server): metrology grade
 *    2. the focal length this device refined itself in an earlier session (FocalRefiner, below)
 *    3. a field-of-view prior: 67 deg on the long side of the sensor, divided by the current zoom
 *  FocalRefiner: while the twin is locked, the tracker re-fits the pose with the focal length scaled by a few
 *    factors (tracker.worker.ts 'focalProbe'). The scale with the lowest edge residual, accumulated over several
 *    frames and views, is the device's focal correction. It is applied only when the minimum is clear, and saved
 *    per device so the next session starts calibrated.
 *
 * The refined focal length is AUTO grade: good for superimposition and screening measurements (about 1-2 % of
 * size). A board calibration stays the only metrology grade.
 */
import { CalibratedIntrinsics, assumedIntrinsics, cacheCalibration, cachedCalibration, fromServerRecord, getDeviceFingerprint } from './cameraCalibration';
import { api } from '../services/api';

const AUTO_PREFIX = 'visioninspect.autofocal.';

export type CalibrationSource = 'BOARD' | 'AUTO_REFINED' | 'FOV_PRIOR';

export interface AutoCalibrationState {
  K: CalibratedIntrinsics;
  source: CalibrationSource;
  deviceKey: string;
  focalScale: number;        // applied correction relative to the FOV prior (1 = none)
}

export class CameraAutoCalibrator {
  constructor(private readonly hfovDeg = 67) {}

  async resolve(settings: MediaTrackSettings | undefined): Promise<AutoCalibrationState> {
    const w = settings?.width || 1280, h = settings?.height || 720;
    const deviceKey = getDeviceFingerprint(settings);
    let board = cachedCalibration(deviceKey);
    if (!board) {
      const rec = await api.getCalibration(deviceKey).catch(() => null);
      if (rec) { board = fromServerRecord(rec); cacheCalibration(deviceKey, board); }
    }
    if (board && board.width === w && board.height === h) return { K: board, source: 'BOARD', deviceKey, focalScale: 1 };
    const prior = this.prior(w, h, settings);
    const scale = CameraAutoCalibrator.savedScale(deviceKey);
    if (scale) return { K: CameraAutoCalibrator.withScale(prior, scale, 'AUTO_REFINED'), source: 'AUTO_REFINED', deviceKey, focalScale: scale };
    return { K: prior, source: 'FOV_PRIOR', deviceKey, focalScale: 1 };
  }

  /** FOV prior; an optical/digital zoom reported by the browser narrows the field of view. */
  prior(w: number, h: number, settings?: MediaTrackSettings): CalibratedIntrinsics {
    const K = assumedIntrinsics(w, h, this.hfovDeg);
    const zoom = Number((settings as MediaTrackSettings & { zoom?: number } | undefined)?.zoom) || 1;
    return zoom > 1 ? { ...K, fx: K.fx * zoom, fy: K.fy * zoom } : K;
  }

  static withScale(K: CalibratedIntrinsics, s: number, source: string): CalibratedIntrinsics {
    return { ...K, fx: K.fx * s, fy: K.fy * s, source: source as CalibratedIntrinsics['source'] };
  }

  static savedScale(deviceKey: string): number | null {
    try {
      const v = Number(localStorage.getItem(AUTO_PREFIX + deviceKey));
      return v > 0.5 && v < 2 ? v : null;
    } catch (_) {
      return null;
    }
  }

  static saveScale(deviceKey: string, s: number): void {
    try { localStorage.setItem(AUTO_PREFIX + deviceKey, String(s)); } catch (_) { /* storage unavailable */ }
  }
}

/** Probe results of one locked frame: residual score per focal scale factor. */
export interface FocalProbe { scales: number[]; scores: number[] }

export class FocalRefiner {
  static readonly SCALES = [0.88, 0.94, 1.0, 1.06, 1.12];
  private sums: number[] = FocalRefiner.SCALES.map(() => 0);
  private n = 0;
  private rounds = 0;
  done = false;

  constructor(readonly minFrames = 6, readonly maxRounds = 2) {}

  /** Factors to probe around the current focal length (narrower in later rounds). */
  get scales(): number[] {
    return this.rounds === 0 ? FocalRefiner.SCALES : FocalRefiner.SCALES.map((s) => 1 + (s - 1) / 2);
  }

  /**
   * Add one probe. Returns the focal correction to apply (relative to the current K) once enough frames agree,
   * else null. A clear interior minimum is required: the correction is never extrapolated past the probed range.
   */
  add(p: FocalProbe): number | null {
    if (this.done || p.scores.length !== this.sums.length || p.scores.some((x) => !isFinite(x))) return null;
    const base = p.scores[2];
    p.scores.forEach((x, i) => { this.sums[i] += x / base; });       // normalised: every frame weighs the same
    this.n++;
    if (this.n < this.minFrames) return null;
    const s = this.scales, y = this.sums.map((v) => v / this.n);
    const i = y.indexOf(Math.min(...y));
    let corr = 1;
    if (i > 0 && i < y.length - 1) {
      const den = y[i - 1] - 2 * y[i] + y[i + 1];                     // parabola through the minimum and its neighbours
      const off = den > 1e-9 ? (0.5 * (y[i - 1] - y[i + 1])) / den : 0;
      corr = s[i] + Math.max(-0.5, Math.min(0.5, off)) * (s[1] - s[0]);
    } else {
      corr = s[i];                                                     // at the edge: move there, probe again
    }
    const gain = 1 - y[i] / y[2];
    this.rounds++;
    this.sums = this.sums.map(() => 0);
    this.n = 0;
    if (this.rounds >= this.maxRounds || (i > 0 && i < y.length - 1 && Math.abs(corr - 1) < 0.01)) this.done = true;
    return gain > 0.02 ? corr : null;
  }
}
