// SCRATCH experiment (delete): silhouette-IoU pose refinement on phone diag frames.
import { it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TrackingModel, Mat4 } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { segmentClip, silhouetteCandidates, silhouetteIoU } from './silhouetteInit';
import { normalizeLighting } from '../utils/lighting';

const D = process.env.DIAG_DIR || '';

function rot(P: Mat4, axis: number, a: number, T: number[]): Mat4 {
  // rotate the model about its own target point T, axis in camera frame
  const c = Math.cos(a), s = Math.sin(a);
  const R = axis === 0 ? [[1, 0, 0], [0, c, -s], [0, s, c]] : axis === 1 ? [[c, 0, s], [0, 1, 0], [-s, 0, c]] : [[c, -s, 0], [s, c, 0], [0, 0, 1]];
  const pc = [0, 1, 2].map((r) => P[r][0] * T[0] + P[r][1] * T[1] + P[r][2] * T[2] + P[r][3]);
  const out = [0, 1, 2].map((r) => [0, 1, 2].map((k) => R[r][0] * P[0][k] + R[r][1] * P[1][k] + R[r][2] * P[2][k]));
  const rows = out.map((row, r) => {
    const t = pc[r] - (row[0] * T[0] + row[1] * T[1] + row[2] * T[2]);
    return [...row, t];
  });
  return [...rows, [0, 0, 0, 1]] as Mat4;
}
function trans(P: Mat4, axis: number, d: number): Mat4 { const Q = P.map((r) => r.slice()) as Mat4; Q[axis][3] += d; return Q; }

it.skipIf(!D || !existsSync(`${D}/meta.json`))('sil fit', () => {
  const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
  const model = new TrackingModel(twin.vertices, twin.faces);
  const sil = twin.silhouette ? new TrackingModel(twin.silhouette.vertices, twin.silhouette.faces) : model;
  const T: [number, number, number] = [54.6, 34, -7];
  const proc = new FrameProcessor(model, sil);
  proc.stepBank(T, 1e9);
  const bank = (proc as unknown as { bank: Parameters<typeof silhouetteCandidates>[0] }).bank;
  const meta = JSON.parse(readFileSync(`${D}/meta.json`, 'utf-8'));
  const out: Record<string, unknown> = {};
  const step = Number(process.env.STEP || 3);
  for (let fi = 0; fi < meta.frames.length; fi += step) {
    const f = meta.frames[fi];
    const g = new Float32Array(readFileSync(`${D}/g${f.n}.f32`).buffer.slice(0));
    normalizeLighting(g);
    const chroma = new Uint8Array(readFileSync(`${D}/c${f.n}.u8`));
    const img = { data: g, width: f.W, height: f.H };
    const K = f.K;
    const seg = segmentClip(img, chroma, 4, 45, null, 0);
    if (!seg) { console.log(f.n, 'noseg'); continue; }
    const t0 = performance.now();
    const cands = silhouetteCandidates(bank, sil, seg, K, 60, 12);
    const iou = (P: Mat4) => silhouetteIoU(sil, P, seg, K);
    let best = { P: cands[0].pose, s: cands[0].iou };
    const first = cands[0].iou;
    for (const c of cands.slice(0, 6)) {
      let P = c.pose, s = c.iou;
      let da = 0.15, dt = 0.03 * P[2][3];
      for (let it = 0; it < 40 && da > 0.01; it++) {
        let improved = false;
        for (let ax = 0; ax < 6; ax++) for (const sg of [-1, 1]) {
          const Q = ax < 3 ? rot(P, ax, sg * da, T) : trans(P, ax - 3, sg * (ax === 5 ? dt * 2 : dt));
          const v = iou(Q);
          if (v > s) { s = v; P = Q; improved = true; }
        }
        if (!improved) { da *= 0.5; dt *= 0.5; }
      }
      if (s > best.s) best = { P, s };
    }
    const ms = performance.now() - t0;
    console.log(`${f.n} seg=${seg.area} cand0=${first.toFixed(2)} best=${best.s.toFixed(2)} ${ms.toFixed(0)}ms`);
    out[f.n] = { pose: best.P, K, state: best.s.toFixed(2), mask: Array.from(seg.mask), mw: seg.width, mh: seg.height };
  }
  writeFileSync(`${D}/silfit.json`, JSON.stringify(out));
}, 3_600_000);
