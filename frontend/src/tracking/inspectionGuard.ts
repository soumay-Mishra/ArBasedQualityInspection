import type { Intrinsics, Mat4, TrackResult } from './modelTracker';

// Map the full camera image into the CSS object-cover viewport, independent of tracker ROI zoom.
export function displayCamera(k: Intrinsics, width: number, height: number): Intrinsics {
  const s = Math.max(width / k.width, height / k.height);
  return { width, height, fx: k.fx*s, fy: k.fy*s,
    cx: width/2 + (k.cx-k.width/2)*s, cy: height/2 + (k.cy-k.height/2)*s };
}

export function rigid(p: Mat4) {
  if (p.length !== 4 || p.some(row => row.length !== 4 || !row.every(Number.isFinite))) return false;
  const [a,b,c,d] = p;
  if (d.some((x,i) => Math.abs(x - Number(i===3)) > 1e-5)) return false;
  for (let i=0; i<3; i++) for (let j=0; j<=i; j++) {
    const dot = p[i][0]*p[j][0]+p[i][1]*p[j][1]+p[i][2]*p[j][2];
    if (Math.abs(dot - Number(i===j)) > 0.005) return false;
  }
  return a[0]*(b[1]*c[2]-b[2]*c[1])+a[1]*(b[2]*c[0]-b[0]*c[2])+a[2]*(b[0]*c[1]-b[1]*c[0]) > 0;
}

export function plausible(r: TrackResult, acquiring: boolean) {
  if (!rigid(r.pose) || ![r.inlierRatio,r.coverage,r.rmsPx].every(Number.isFinite)) return false;
  if ([r.silIoU,r.depthScore,r.region,r.peak,r.offCentre,r.rmsMm].some(v=>v!==undefined && !Number.isFinite(v))) return false;
  if (r.extent !== undefined && !(r.extent > 0 && r.extent <= (acquiring ? 0.85 : 1.0))) return false;
  return r.inView === undefined || r.inView >= (acquiring ? 0.95 : 0.90) && r.inView <= 1;
}

export function canMeasure(grade: string | undefined, state: string | undefined, age: number) {
  return grade === 'CALIBRATED' && state === 'TRACKING_GOOD' && age >= 0 && age < 1500;
}
