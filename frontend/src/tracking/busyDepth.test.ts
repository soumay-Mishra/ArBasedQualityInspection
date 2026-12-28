// Busy background in AR mode (Android app / Chrome AR): the part cannot be segmented and the guide is NOT held over
// it. ARCore depth must let the app find and lock the part anyway, and must never lock where nothing sits at the
// measured distance.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Intrinsics, Mat4, TrackingModel, poseFromViewpoint } from './modelTracker';
import { FrameProcessor, edgeDensity } from './frameProcessor';
import { RegistrationController } from './registration';
import { rasterSilhouette } from './silhouetteInit';
import { renderTwin } from './testing/renderTwin';

const DIR = resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP');
const K: Intrinsics = { fx: 520, fy: 520, cx: 320, cy: 240, width: 640, height: 480 };
const T: [number, number, number] = [54.6, 34, -7];
/** Desk clutter (not clips): boxes, cables and text-like strokes of random grey levels. */
function clutter(seed: number): Float32Array {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const img = new Float32Array(K.width * K.height).fill(150);
  const W = K.width, H = K.height;
  for (let b = 0; b < 40; b++) {
    const x0 = rnd() * W, y0 = rnd() * H, w = 20 + rnd() * 160, h = 10 + rnd() * 120, g = 40 + rnd() * 200;
    for (let y = Math.max(0, y0 | 0); y < Math.min(H, y0 + h); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(W, x0 + w); x++) img[y * W + x] = g;
  }
  for (let c = 0; c < 25; c++) {
    let x = rnd() * W, y = rnd() * H, a = rnd() * 6.28;
    const g = rnd() * 255, th = 1 + rnd() * 4;
    for (let k = 0; k < 400; k++) {
      a += (rnd() - 0.5) * 0.3; x += Math.cos(a) * 2; y += Math.sin(a) * 2;
      for (let dy = -th; dy <= th; dy++) for (let dx = -th; dx <= th; dx++) {
        const xx = (x + dx) | 0, yy = (y + dy) | 0;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) img[yy * W + xx] = g;
      }
    }
  }
  return img;
}
const busy = clutter(11);

function depthOf(model: TrackingModel, poses: Mat4[], tableMm: number) {
  const w = 96, h = Math.round((w * K.height) / K.width);
  // tilted table: the plane z - 0.35 y = tableMm (camera looking down at it)
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const yn = ((y + 0.5) / h * K.height - K.cy) / K.fy;
    data[y * w + x] = tableMm / (1 - 0.35 * yn);
  }
  const V = model.vertices;
  for (const P of poses) for (let i = 0; i < V.length / 3; i++) {
    const X = V[3 * i], Y = V[3 * i + 1], Z = V[3 * i + 2];
    const z = P[2][0] * X + P[2][1] * Y + P[2][2] * Z + P[2][3];
    const u = (K.fx * (P[0][0] * X + P[0][1] * Y + P[0][2] * Z + P[0][3])) / z + K.cx;
    const v = (K.fy * (P[1][0] * X + P[1][1] * Y + P[1][2] * Z + P[1][3])) / z + K.cy;
    const gx = Math.floor((u / K.width) * w), gy = Math.floor((v / K.height) * h);
    if (gx < 0 || gy < 0 || gx >= w || gy >= h) continue;
    data[gy * w + gx] = Math.min(data[gy * w + gx], z);
  }
  return { data, width: w, height: h };
}
function iou(model: TrackingModel, a: Mat4, b: Mat4): number {
  const A = rasterSilhouette(model, a, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
  const B = rasterSilhouette(model, b, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
  let i = 0, u = 0;
  for (let q = 0; q < A.length; q++) { i += A[q] & B[q]; u += A[q] | B[q]; }
  return u ? i / u : 0;
}

describe('busy background with ARCore depth', () => {
  const tm = JSON.parse(readFileSync(`${DIR}/tracking_model.json`, 'utf-8'));
  const model = new TrackingModel(tm.vertices, tm.faces);
  const sil = tm.silhouette ? new TrackingModel(tm.silhouette.vertices, tm.silhouette.faces) : model;

  it('locks the part without the guide held over it, never on the wrong place', () => {
    const lines: string[] = [];
    let locked = 0, wrong = 0;
    // the app loads the twin's silhouette bank from the server (built at CAD upload): ready from the first frame
    const shared = new FrameProcessor(model, sil);
    shared.stepBank(model.centre as [number, number, number], 1e9);
    for (let k = 0; k < (process.env.ONE ? 1 : 3); k++) {
      const truth = poseFromViewpoint(30 + 50 * k, 40 + 8 * k, 280, T, 15 * k);
      const guide = poseFromViewpoint(200, 60, 300, T, 90);              // operator did not align anything
      const proc = shared;
      const ctrl = new RegistrationController(guide, { guideTarget: T });
      const depth = depthOf(sil, [truth], 280 + 110);
      // case 2: the table ends; the upper 40 % of the view is a busy room ~0.9 m away (blurred out for the tracker)
      if (k === 2) for (let q = 0; q < Math.floor(0.4 * depth.height) * depth.width; q++) { if (depth.data[q] > 340) depth.data[q] = 900; }   // only the table, not the part
      let first = -1, dens = 0, q = 0;
      for (let f = 0; f < 12 && first < 0; f++) {
        const img = renderTwin(tm, model, K, truth, 300 + 10 * k + f, { background: 60, backgroundImage: clutter(20 + k) });
        dens = edgeDensity(img);
        const req = ctrl.nextRequest(true);
        const out = proc.process({ image: img, chroma: null, K, pose: req.pose, global: req.global, region: true, depth: { data: depth.data.slice(), width: depth.width, height: depth.height }, bankBudgetMs: 400 });
        const upd = ctrl.update(out.result, f * 150);
        if (process.env.DBG) console.log(k, f, req.global, out.bankReady, out.init?.method, out.result.silIoU?.toFixed(2), out.result.clutter, out.result.inlierRatio.toFixed(2), out.result.depthScore?.toFixed(2), out.result.peak?.toFixed(2), iou(sil, out.result.pose, truth).toFixed(2), upd.state);
        if (upd.state === 'TRACKING_GOOD') { first = f; q = iou(sil, upd.pose, truth); if (q < 0.8) wrong++; }
      }
      if (first >= 0 && q >= 0.8) locked++;
      lines.push(`busy ${k}: edge density ${(dens * 100).toFixed(0)} %, lock at frame ${first}, overlap ${(q * 100).toFixed(1)} %`);
      expect(dens).toBeGreaterThan(0.08);   // busy desk (clutter switch at 10 %)
    }
    console.log(lines.join('\n'));
    expect(wrong).toBe(0);
    expect(locked).toBeGreaterThanOrEqual(2);
  }, 600_000);

  it('never locks on the busy background alone (depth = flat table)', () => {
    const proc = new FrameProcessor(model, sil);
    proc.stepBank(model.centre as [number, number, number], 1e9);
    const guide = poseFromViewpoint(30, 40, 280, T, 0);
    const ctrl = new RegistrationController(guide, { guideTarget: T });
    const depth = depthOf(sil, [], 390);
    let st = '';
    for (let f = 0; f < 20; f++) {
      const img = Float32Array.from(busy);
      const req = ctrl.nextRequest(true);
      const out = proc.process({ image: { data: img, width: K.width, height: K.height } as never, chroma: null, K, pose: req.pose, global: req.global, region: true, depth: { data: depth.data.slice(), width: depth.width, height: depth.height }, bankBudgetMs: 400 });
      st = ctrl.update(out.result, f * 150).state;
      expect(st).toBe('NOT_TRACKED');
    }
  }, 600_000);
});
