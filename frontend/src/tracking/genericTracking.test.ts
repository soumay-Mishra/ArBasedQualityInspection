// Generic markerless 6-DoF lock (any product): a box twin (a book, 210 x 30 x 148 mm, as built by POST /twin/box)
// seen from random viewpoints far from the guide. The app's per-frame path (FrameProcessor: silhouette bank +
// template fallback + edge tracker, RegistrationController lock gate) must lock and superimpose the twin.
// A box is symmetric, so the check is on the image: the projected corners of the locked twin vs the true ones.
import { describe, expect, it } from 'vitest';
import { Intrinsics, Mat4, TrackingModel, poseFromViewpoint } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { RegistrationController } from './registration';
import { buildSilhouetteBank } from './silhouetteInit';
import { renderTwin } from './testing/renderTwin';

const L = 210, H = 30, D = 148;
const V: number[][] = [];
for (const x of [-L / 2, L / 2]) for (const y of [0, H]) for (const z of [-D / 2, D / 2]) V.push([x, y, z]);
const F: number[][] = [];
for (const [a, b, c, e] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) F.push([a, b, c], [a, c, e]);
const twin = { vertices: V, faces: F };
const model = new TrackingModel(V, F);
const T: [number, number, number] = [0, H / 2, 0];
const DIST = 420;                                  // recommended viewpoint distance of the builder (1.7 x diagonal)
const K: Intrinsics = { fx: 860, fy: 860, cx: 640, cy: 360, width: 1280, height: 720 };

const project = (P: Mat4, p: number[]) => {
  const x = P[0][0] * p[0] + P[0][1] * p[1] + P[0][2] * p[2] + P[0][3];
  const y = P[1][0] * p[0] + P[1][1] * p[1] + P[1][2] * p[2] + P[1][3];
  const z = P[2][0] * p[0] + P[2][1] * p[1] + P[2][2] * p[2] + P[2][3];
  return [K.fx * x / z + K.cx, K.fy * y / z + K.cy];
};
/** Symmetric corner distance (px): each true corner to the nearest locked corner and back. */
function cornerError(a: Mat4, b: Mat4): number {
  const pa = V.map((v) => project(a, v)), pb = V.map((v) => project(b, v));
  const d = (p: number[][], q: number[][]) => Math.max(...p.map((u) => Math.min(...q.map((w) => Math.hypot(u[0] - w[0], u[1] - w[1])))));
  return Math.max(d(pa, pb), d(pb, pa));
}

describe('generic product: markerless lock from any angle', () => {
  it('locks a box twin (book) from random viewpoints far from the guide', () => {
    const proc = new FrameProcessor(model);
    proc.setBank(buildSilhouetteBank(model, T));
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const res: string[] = [];
    let locked = 0;
    const N = 6;
    for (let k = 0; k < N; k++) {
      const truth = poseFromViewpoint(rnd() * 360, 15 + rnd() * 60, DIST * (0.75 + rnd() * 0.5), T, -25 + rnd() * 50);
      truth[0][3] += -40 + rnd() * 80; truth[1][3] += -30 + rnd() * 60;
      const ctrl = new RegistrationController(poseFromViewpoint(35, 35, DIST, T), { guideTarget: T, matchingThreshold: 0.45 });
      let first = -1, err = Infinity;
      for (let f = 0; f < 14; f++) {
        const img = renderTwin(twin as never, model, K, truth, 100 * k + f);   // still camera: same view, new noise
        const req = ctrl.nextRequest(true);
        const out = proc.process({ image: img, chroma: null, K, pose: req.pose, global: req.global, region: ctrl.currentState !== 'TRACKING_GOOD',
                                   globalOptions: { target: T, distanceMm: DIST }, templateBudgetMs: 400 });
        const upd = ctrl.update(out.result, f * 100);
        if (upd.state === 'TRACKING_GOOD') { if (first < 0) first = f; err = cornerError(upd.pose, truth); }
      }
      res.push(`view ${k}: lock at frame ${first}, corner error ${err.toFixed(1)} px`);
      if (first >= 0 && err < 6) locked++;
    }
    console.log(res.join('\n'));
    expect(locked).toBeGreaterThanOrEqual(N - 1);
  }, 900_000);
});
