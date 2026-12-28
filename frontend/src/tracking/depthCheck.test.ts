import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TrackingModel, Mat4, poseFromViewpoint } from './modelTracker';
import { depthScore } from './frameProcessor';
import { RegistrationController } from './registration';

const TW = resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP');
const tm = JSON.parse(readFileSync(`${TW}/tracking_model.json`, 'utf-8'));
const model = new TrackingModel(tm.silhouette.vertices, tm.silhouette.faces);
const K = { fx: 860, fy: 860, cx: 320, cy: 569, width: 640, height: 1138 };

/** Depth map as ARCore would measure it: the part's front surface over a table 120 mm behind it. */
function measuredDepth(P: Mat4, tableMm: number) {
  const w = 96, h = Math.round((w * K.height) / K.width);
  const data = new Float32Array(w * h).fill(tableMm);
  const V = model.vertices;
  for (let i = 0; i < V.length / 3; i++) {
    const X = V[3 * i], Y = V[3 * i + 1], Z = V[3 * i + 2];
    const z = P[2][0] * X + P[2][1] * Y + P[2][2] * Z + P[2][3];
    const u = (K.fx * (P[0][0] * X + P[0][1] * Y + P[0][2] * Z + P[0][3])) / z + K.cx;
    const v = (K.fy * (P[1][0] * X + P[1][1] * Y + P[1][2] * Z + P[1][3])) / z + K.cy;
    const gx = Math.floor((u / K.width) * w), gy = Math.floor((v / K.height) * h);
    if (gx < 0 || gy < 0 || gx >= w || gy >= h) continue;
    const k = gy * w + gx;
    data[k] = Math.min(data[k], z);
  }
  return { data, width: w, height: h };
}

describe('depth check (ARCore depth / ToF)', () => {
  const T = model.centre as [number, number, number];
  const P = poseFromViewpoint(35, 35, 265, T);
  const depth = measuredDepth(P, 265 + 120);

  it('accepts the twin at the measured distance', () => {
    const s = depthScore(model, P, K, depth)!; console.log("true pose depth score", s); expect(s).toBeGreaterThan(0.5);
  });

  it('rejects a twin placed 80 mm too far or too close (another object / wrong scale)', () => {
    // a twin NEARER than the measured surface by up to ~25 % is within the bias of ARCore depth-from-motion (smoothing
    // blends the farther background in; field data ~20 % on a phone without ToF), which the score tolerates; the
    // image fit fixes the scale there. Farther than measured (+40 mm) or much nearer (-80 mm and more) must fail.
    for (const dz of [80, 40, -80, -110]) {
      const Q = P.map((r) => r.slice()) as Mat4;
      Q[2][3] += dz;
      const s = depthScore(model, Q, K, depth)!; console.log('offset', dz, 'score', s); expect(s).toBeLessThan(0.3);
    }
  });

  it('the lock gate refuses a depth-inconsistent candidate', () => {
    const ctrl = new RegistrationController(P);
    const good = { pose: P, inlierRatio: 0.8, rmsPx: 0.8, rmsMm: 0.6, coverage: 0.8, region: 0.5, silIoU: 0.8, samples: [], converged: true };
    let st = '';
    for (let f = 0; f < 6; f++) st = ctrl.update({ ...good, depthScore: 0.2 }, f * 150).state;
    expect(st).toBe('NOT_TRACKED');
    for (let f = 6; f < 14; f++) st = ctrl.update({ ...good, depthScore: 0.9 }, f * 150).state;
    expect(st).toBe('TRACKING_GOOD');
  });
});
