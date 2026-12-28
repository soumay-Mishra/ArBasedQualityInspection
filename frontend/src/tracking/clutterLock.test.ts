// Inspection in the lot (real scenario: thousands of identical ERC clips heaped on the floor): the operator holds the
// guide over ONE clip; the twin must lock on that clip only (not a neighbour, not the heap) within ~3 s, through the
// app's per-frame path (FrameProcessor clutter mode + RegistrationController).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Intrinsics, Mat4, TrackingModel, poseFromViewpoint, poseMul, se3Exp } from './modelTracker';
import { FrameProcessor, edgeDensity, CLUTTER_DENSITY } from './frameProcessor';
import { RegistrationController } from './registration';
import { rasterSilhouette } from './silhouetteInit';
import { renderTwin } from './testing/renderTwin';

const DIR = resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP');
const K: Intrinsics = { fx: 520, fy: 520, cx: 320, cy: 240, width: 640, height: 480 };   // app tracking resolution
const T: [number, number, number] = [54.6, 34, -7];
// photo of a real ERC lot (640 x 480 grey) as the floor under the rendered heap
const LOT = resolve(__dirname, 'testing/erc_lot_640x480.u8');
const lotImage = existsSync(LOT) ? Float32Array.from(readFileSync(LOT)) : null;

function iou(model: TrackingModel, a: Mat4, b: Mat4): number {
  const A = rasterSilhouette(model, a, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
  const B = rasterSilhouette(model, b, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
  let i = 0, u = 0;
  for (let q = 0; q < A.length; q++) { i += A[q] & B[q]; u += A[q] | B[q]; }
  return u ? i / u : 0;
}
/** Rotate about the part centre (camera frame) and shift. */
function perturb(P: Mat4, w: number[], t: number[]): Mat4 {
  const c = [0, 1, 2].map((i) => P[i][0] * T[0] + P[i][1] * T[1] + P[i][2] * T[2] + P[i][3]);
  const toC: Mat4 = [[1, 0, 0, -c[0]], [0, 1, 0, -c[1]], [0, 0, 1, -c[2]], [0, 0, 0, 1]];
  const back: Mat4 = [[1, 0, 0, c[0] + t[0]], [0, 1, 0, c[1] + t[1]], [0, 0, 1, c[2] + t[2]], [0, 0, 0, 1]];
  return poseMul(back, poseMul(se3Exp([0, 0, 0, ...w]), poseMul(toC, P)));
}

describe('lock on one clip inside a heap of identical clips', () => {
  it('locks the clip under the guide, never a neighbour', () => {
    const tm = JSON.parse(readFileSync(`${DIR}/tracking_model.json`, 'utf-8'));
    const model = new TrackingModel(tm.vertices, tm.faces);
    const sil = tm.silhouette ? new TrackingModel(tm.silhouette.vertices, tm.silhouette.faces) : model;
    const proc = new FrameProcessor(model, sil);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const lines: string[] = [];
    let ok = 0, totalWrong = 0;
    const N = 5;
    for (let k = 0; k < N; k++) {
      const guide = poseFromViewpoint(20 + 40 * k, 50 + 5 * k, 300, T, 0);
      // where the operator actually holds the phone: up to ~8 deg / 10 mm off the guide
      const d = 0.14;
      const w0 = [(rnd() - 0.5) * d, (rnd() - 0.5) * d, (rnd() - 0.5) * d], t0 = [(rnd() - 0.5) * 20, (rnd() - 0.5) * 20, (rnd() - 0.5) * 20];
      // the operator sees the guide and steers the phone onto the clip: the misalignment shrinks over ~1.5 s
      const truthAt = (f: number) => { const a = Math.max(0.25, 1 - f / 12); return perturb(guide, w0.map((x) => x * a), t0.map((x) => x * a)); };
      // the heap: 45 identical clips around and below the target, random orientations
      const extra: Mat4[] = [];
      for (let e = 0; e < 45; e++) {
        const P = poseFromViewpoint(rnd() * 360, 10 + rnd() * 80, 300 + 25 + rnd() * 90, T, rnd() * 360);
        P[0][3] += (rnd() - 0.5) * 420; P[1][3] += (rnd() - 0.5) * 320;
        extra.push(P);
      }
      const ctrl = new RegistrationController(guide, { guideTarget: T, matchingThreshold: 0.45, heapMode: true });
      let first = -1, last: Mat4 | null = null, dens = 0, wrong = 0, truth = truthAt(0);
      for (let f = 0; f < 14; f++) {
        truth = truthAt(f);
        const img = renderTwin(tm, model, K, truth, 100 * k + f, { extraPoses: extra, background: 60, backgroundImage: lotImage });
        dens = edgeDensity(img);
        const req = ctrl.nextRequest(true);
        const out = proc.process({ image: img, chroma: null, K, pose: req.pose, global: req.global, region: ctrl.currentState !== 'TRACKING_GOOD' });
        const upd = ctrl.update(out.result, f * 120);
        if (process.env.DBG) console.log(k, f, out.result.clutter, out.result.inlierRatio.toFixed(2), out.result.coverage.toFixed(2), out.result.rmsMm?.toFixed(2), out.result.rmsPx.toFixed(2), 'peak', out.result.peak?.toFixed(2), iou(sil, out.result.pose, truth).toFixed(2), upd.state);
        if (upd.state === 'TRACKING_GOOD') { if (first < 0) first = f; last = upd.pose; if (iou(sil, upd.pose, truth) < 0.8) wrong++; }
      }
      const q = last ? iou(sil, last, truth) : 0;
      lines.push(`heap ${k}: edge density ${(dens * 100).toFixed(0)} %, lock at frame ${first}, wrong-lock frames ${wrong}, overlap with the true clip ${(q * 100).toFixed(1)} %`);
      if (dens > CLUTTER_DENSITY && first >= 0 && first <= 12 && q >= 0.85) ok++;
      totalWrong += wrong;
    }
    console.log(lines.join('\n'));
    expect(totalWrong).toBe(0);            // never superimposed on the wrong clip / the heap
    expect(ok).toBeGreaterThanOrEqual(N - 1);
  }, 600_000);
});
