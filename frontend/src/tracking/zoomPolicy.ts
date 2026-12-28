/**
 * Region-of-interest zoom for the tracking image. The tracker works on a 640 px image; a far part covers few pixels
 * there. Zoom 2 = the image centre at the camera's full resolution (exact intrinsics: cropped, not scaled).
 * - tracked: zoom while the part is small (< 40 % of the full view) and near the centre (where the crop sees it)
 * - searching: alternate full view / zoom; once a candidate appears, stay in the view that found it (a lock needs
 *   consecutive agreeing frames)
 * `extent` / `offCentre` are in full-view units (the frame's own value divided by its zoom).
 */
export interface ZoomInput {
  state: 'NOT_TRACKED' | 'TRACKING_GOOD' | 'DEGRADED';
  holding: boolean;
  acquiring: number;
  lastZoom: number;
  tick: number;
  extent: number | null;
  offCentre: number | null;
}

export function chooseZoom(z: ZoomInput): 1 | 2 {
  if (z.state !== 'NOT_TRACKED' || z.holding) {
    return z.extent !== null && z.extent < 0.4 && z.offCentre !== null && z.offCentre < 0.2 ? 2 : 1;
  }
  if (z.acquiring > 0) return z.lastZoom === 2 ? 2 : 1;
  return z.tick % 2 === 1 ? 2 : 1;
}
