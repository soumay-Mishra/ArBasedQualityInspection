/**
 * Camera intrinsics and intrinsics-exact projection (plan.md Phase 4, fixes audit C8).
 *
 * A real camera maps a point to pixel u = cx + fx*X/Z, v = cy + fy*Y/Z (Y down). The on-screen <video> is
 * shown with CSS object-cover, i.e. scaled by s = max(vpW/W, vpH/H) and centre-cropped. The Three.js
 * camera must reproduce exactly the visible window of the video, including principal point and fx != fy.
 */
import * as THREE from 'three';

export type MetrologyGrade = 'CALIBRATED' | 'SCREENING';

export interface CalibratedIntrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  width: number;   // calibration / stream resolution (px)
  height: number;
  distCoeffs?: number[];
  rmsErrorPx?: number;
  numViews?: number;
  metrologyGrade: MetrologyGrade;
  source: 'CHARUCO' | 'ASSUMED_FOV' | 'AUTO_REFINED';
}

/** Visible window of the video (in video pixels) when displayed with object-cover in a vpW x vpH box. */
export function coverWindow(videoW: number, videoH: number, vpW: number, vpH: number) {
  const s = Math.max(vpW / videoW, vpH / videoH);
  const w = vpW / s;
  const h = vpH / s;
  return { x: (videoW - w) / 2, y: (videoH - h) / 2, w, h, scale: s };
}

/** Configure a THREE.PerspectiveCamera so rendered pixels coincide with the visible video pixels. */
export function applyCalibratedProjection(
  camera: THREE.PerspectiveCamera,
  K: CalibratedIntrinsics,
  viewportW: number,
  viewportH: number,
  near = 1.0,
  far = 4000.0
): void {
  const vpW = Math.max(1, viewportW);
  const vpH = Math.max(1, viewportH);
  const win = coverWindow(K.width, K.height, vpW, vpH);
  const sx = K.fy / K.fx;                 // anisotropy: three.js uses one focal length (fy) for both axes
  const fullW = K.width * sx;
  const fullH = K.height;

  camera.fov = (2 * Math.atan(K.height / (2 * K.fy)) * 180) / Math.PI;
  camera.aspect = fullW / fullH;
  camera.near = near;
  camera.far = far;
  // real pixel u  ->  three pixel u' = fullW/2 + sx * (u - cx);   v' = fullH/2 + (v - cy)
  camera.setViewOffset(
    fullW,
    fullH,
    fullW / 2 + sx * (win.x - K.cx),
    fullH / 2 + (win.y - K.cy),
    sx * win.w,
    win.h
  );
  camera.updateProjectionMatrix();
}

/** Project a camera-space point (Three.js convention: X right, Y up, looking down -Z) to viewport pixels. */
export function projectToViewport(
  camera: THREE.PerspectiveCamera,
  pointCam: THREE.Vector3,
  viewportW: number,
  viewportH: number
): { x: number; y: number } {
  const p = pointCam.clone().applyMatrix4(camera.projectionMatrix);
  return { x: ((p.x + 1) / 2) * viewportW, y: ((1 - p.y) / 2) * viewportH };
}

/**
 * Screening intrinsics when the device has not been calibrated: horizontal FOV assumption (typical
 * phone/tablet main camera ~67 deg). Never metrology grade: dimensional results are not decided with it.
 */
export function assumedIntrinsics(width: number, height: number, hfovDeg = 67): CalibratedIntrinsics {
  // The ~67 deg field of view of a phone/tablet main camera spans the sensor's LONG side. In portrait the
  // stream is taller than wide, so the FOV must be applied to the height, not the width (using the width
  // over-estimates the image scale ~1.8x and the twin can never fit).
  const f = Math.max(width, height) / (2 * Math.tan((hfovDeg * Math.PI) / 360));
  return { fx: f, fy: f, cx: width / 2, cy: height / 2, width, height, metrologyGrade: 'SCREENING', source: 'ASSUMED_FOV' };
}

/** Scale intrinsics to another resolution of the same stream (e.g. a downscaled capture for the server). */
export function scaleIntrinsics(K: CalibratedIntrinsics, width: number, height: number): CalibratedIntrinsics {
  const sx = width / K.width;
  const sy = height / K.height;
  return { ...K, fx: K.fx * sx, fy: K.fy * sy, cx: K.cx * sx, cy: K.cy * sy, width, height };
}

/** Stable key per browser + camera + resolution (calibration is only valid for that combination). */
export function getDeviceFingerprint(trackSettings?: MediaTrackSettings): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
  let h = 0;
  for (let i = 0; i < ua.length; i++) h = (h * 31 + ua.charCodeAt(i)) | 0;
  const cam = (trackSettings?.deviceId || trackSettings?.facingMode || 'default').slice(0, 16);
  const w = trackSettings?.width || 0;
  const hgt = trackSettings?.height || 0;
  return `dev_${(h >>> 0).toString(36)}_${cam.replace(/[^a-zA-Z0-9]/g, '')}_${w}x${hgt}`;
}

const LS_PREFIX = 'visioninspect.calibration.';

export function cacheCalibration(key: string, K: CalibratedIntrinsics): void {
  try { localStorage.setItem(LS_PREFIX + key, JSON.stringify(K)); } catch (_) { /* storage unavailable */ }
}

export function cachedCalibration(key: string): CalibratedIntrinsics | null {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    return raw ? (JSON.parse(raw) as CalibratedIntrinsics) : null;
  } catch (_) {
    return null;
  }
}

/** Convert the backend calibration record to CalibratedIntrinsics. */
export function fromServerRecord(r: {
  fx: number; fy: number; cx: number; cy: number; image_width: number; image_height: number;
  dist_coeffs?: number[]; rms_error_px?: number; num_views?: number; metrology_grade: MetrologyGrade;
}): CalibratedIntrinsics {
  return {
    fx: r.fx, fy: r.fy, cx: r.cx, cy: r.cy, width: r.image_width, height: r.image_height,
    distCoeffs: r.dist_coeffs, rmsErrorPx: r.rms_error_px, numViews: r.num_views,
    metrologyGrade: r.metrology_grade, source: 'CHARUCO'
  };
}
