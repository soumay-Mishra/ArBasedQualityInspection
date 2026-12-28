/**
 * Single definition of the AR camera stream (plan.md Phase 4.4). Calibration is valid only for the
 * camera + resolution it was computed at, so the calibration screen and the AR screen must open the
 * camera with exactly these constraints.
 */
export const AR_STREAM_WIDTH = 1280;
export const AR_STREAM_HEIGHT = 720;

export async function openArCameraStream(
  deviceId?: string,
  facingMode: 'environment' | 'user' = 'environment'
): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera requires HTTPS (or localhost) and a browser with camera access.');
  }
  const video: MediaTrackConstraints = {
    width: { ideal: AR_STREAM_WIDTH },
    height: { ideal: AR_STREAM_HEIGHT },
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facingMode } })
  };
  const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
  // Focus is left to the browser default. Autofocus "breathing" changes the effective focal length by
  // ~0.5-1 %; this is part of the measurement uncertainty budget (Phase 8) rather than locked here,
  // because a fixed focus would blur the clip at working distances other than the calibration distance.
  return stream;
}

export function streamSettings(stream: MediaStream | null): MediaTrackSettings | undefined {
  return stream?.getVideoTracks()[0]?.getSettings();
}

/** Grab the current video frame at full stream resolution. */
export async function grabFrame(video: HTMLVideoElement, type: 'image/png' | 'image/jpeg' = 'image/jpeg', quality = 0.95): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  const ctx = c.getContext('2d');
  if (!ctx || !c.width) throw new Error('No camera frame available.');
  ctx.drawImage(video, 0, 0, c.width, c.height);
  return await new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error('Frame encoding failed.'))), type, quality)
  );
}

/**
 * Keep the camera in continuous autofocus and auto exposure. A "manual" focus lock without a focus distance makes many
 * Android cameras jump to a default (often infinity) focus: the image blurs, the CAD edges vanish and the twin can
 * neither lock nor self-calibrate. So focus is never locked; `lock` is kept for API compatibility and ignored.
 */
export async function lockCameraFocusAndExposure(stream: MediaStream | null, _lock = false): Promise<void> {
  const track = stream?.getVideoTracks()?.[0];
  if (!track || typeof track.applyConstraints !== 'function') return;
  try {
    await track.applyConstraints({
      advanced: [{ focusMode: 'continuous', exposureMode: 'continuous' } as unknown as MediaTrackConstraintSet]
    });
  } catch {
    // focusMode / exposureMode not supported by this browser / device: its defaults are continuous already
  }
}

/**
 * Focus (and meter exposure) on a point of the image, u/v in 0..1 (Chrome on Android: image-capture
 * pointsOfInterest). Focus stays continuous, so it keeps following the part as the distance changes.
 */
export async function focusAt(stream: MediaStream | null, u: number, v: number): Promise<void> {
  const track = stream?.getVideoTracks()?.[0];
  if (!track || typeof track.applyConstraints !== 'function') return;
  const caps = (typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}) as Record<string, unknown>;
  if (!('pointsOfInterest' in caps) && !('focusMode' in caps)) return;
  const x = Math.min(1, Math.max(0, u)), y = Math.min(1, Math.max(0, v));
  try {
    await track.applyConstraints({ advanced: [{ pointsOfInterest: [{ x, y }], focusMode: 'continuous', exposureMode: 'continuous' } as unknown as MediaTrackConstraintSet] });
  } catch {
    try { await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' } as unknown as MediaTrackConstraintSet] }); } catch { /* not supported */ }
    try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet] }); } catch { /* not supported */ }
  }
}
