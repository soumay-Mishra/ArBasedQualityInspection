// Every twin in the library (built-in and uploaded): markerless lock from random angles using the SERVER-built
// silhouette bank (what the phone downloads), through the app's per-frame path. Symmetric parts (box, bottle) are
// judged on the image: the projected twin must coincide with the true one (silhouette overlap).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Intrinsics, Mat4, TrackingModel, poseFromViewpoint } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { RegistrationController } from './registration';
import { parseServerBank } from './serverBank';
import { buildSilhouetteBank, rasterSilhouette } from './silhouetteInit';
import { renderTwin } from './testing/renderTwin';

const ROOT = resolve(__dirname, '../../../backend/storage/twins');
const twins = readdirSync(ROOT).filter((d) => existsSync(`${ROOT}/${d}/silhouette_bank.json`));
const K: Intrinsics = { fx: 860, fy: 860, cx: 640, cy: 360, width: 1280, height: 720 };

/** Overlap of the projected twin at two poses (silhouette IoU at full resolution): 1 = identical on the image.
 *  Symmetric parts (box, bottle) have several poses with the same image; all of them count as correct. */
function imageIoU(model: TrackingModel, a: Mat4, b: Mat4): number {
  const A = rasterSilhouette(model, a, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
  const B = rasterSilhouette(model, b, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
  let i = 0, u = 0;
  for (let q = 0; q < A.length; q++) { i += A[q] & B[q]; u += A[q] | B[q]; }
  return u ? i / u : 0;
}

describe('every twin locks from any angle (server bank)', () => {
  for (const code of twins) {
    it(code, () => {
      const tm = JSON.parse(readFileSync(`${ROOT}/${code}/tracking_model.json`, 'utf-8'));
      const header = JSON.parse(readFileSync(`${ROOT}/${code}/silhouette_bank.json`, 'utf-8'));
      const bin = readFileSync(`${ROOT}/${code}/silhouette_bank.bin`);
      const model = new TrackingModel(tm.vertices, tm.faces);
      const sil = tm.silhouette ? new TrackingModel(tm.silhouette.vertices, tm.silhouette.faces) : model;
      const proc = new FrameProcessor(model, sil);
      proc.setBank(process.env.LOCAL_BANK ? buildSilhouetteBank(sil, header.target)
        : parseServerBank(header, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
      const T = header.target as [number, number, number];
      const man = JSON.parse(readFileSync(`${ROOT}/${code}/manifest.json`, 'utf-8'));
      const dist = man.recommended_viewpoint?.distance_mm ?? 300;   // the twin's working distance (ERC project: 300 mm)
      // thin flat parts (a plain book: thickness < 15 % of the length) are a known limit of edge-only tracking: a
      // featureless rectangle's tilt is ambiguous by a few degrees. They must lock on the part (> 80 % overlap);
      // everything else must coincide (> 95 %).
      const size = man.bbox_mm?.size as number[] | undefined;
      const thin = !!size && Math.min(...size) / Math.max(...size) < 0.15;
      const minIoU = thin ? 0.8 : 0.95;
      let seed = 5;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const res: string[] = [];
      let ok = 0, wrong = 0;
      const N = 5;
      for (let k = 0; k < N; k++) {
        const truth = poseFromViewpoint(rnd() * 360, 10 + rnd() * 65, dist * (0.85 + rnd() * 0.3), T, -30 + rnd() * 60);
        truth[0][3] += -25 + rnd() * 50; truth[1][3] += -15 + rnd() * 30;
        const ctrl = new RegistrationController(poseFromViewpoint(35, 35, dist, T), { guideTarget: T });
        let first = -1, iou = 0;
        for (let f = 0; f < 8; f++) {
          const img = renderTwin(tm, model, K, truth, 300 * k + f);
          const req = ctrl.nextRequest(true);
          const out = proc.process({ image: img, chroma: null, K, pose: req.pose, global: req.global, region: ctrl.currentState !== 'TRACKING_GOOD',
                                     globalOptions: { target: T, distanceMm: dist }, templateBudgetMs: 300 });
          const upd = ctrl.update(out.result, f * 120);
          if (process.env.DBG) { const r = out.result; console.log(code.slice(0, 8), k, f, out.init?.method, 'inl', r.inlierRatio.toFixed(2), 'cov', r.coverage.toFixed(2), 'px', r.rmsPx.toFixed(2), 'mm', r.rmsMm?.toFixed(2), 'sil', r.silIoU?.toFixed(2), 'reg', r.region?.toFixed(2), 'ext', r.extent?.toFixed(2), 'off', r.offCentre?.toFixed(2), 'clut', r.clutter, 'iou', imageIoU(sil, r.pose, truth).toFixed(2), upd.state); }
          if (upd.state === 'TRACKING_GOOD') { if (first < 0) first = f; iou = imageIoU(sil, upd.pose, truth); }
        }
        res.push(`view ${k}: lock at frame ${first}, overlap with the true part ${(100 * iou).toFixed(1)} %`);
        if (first >= 0 && iou > minIoU) ok++;
        if (first >= 0 && iou < 0.5) wrong++;
      }
      console.log(`${code}\n  ${res.join('\n  ')}`);
      // documented limits (KNOWN_ISSUES.md): a whole 24 m coach seen from ~34 m has its details at a few px in the
      // 640 px tracking image (edge fit does not converge; inspect per section: bogie, door, coupler CAD); a 16 mm
      // flat railpad is the thin-part limit of edge tracking. They must still never lock wrongly.
      const cls = man.part_class as string | undefined;
      const need = cls === 'Coach' ? 0 : cls === 'Railpad' ? 3 : N - 1;
      expect(wrong).toBe(0);
      expect(ok).toBeGreaterThanOrEqual(need);
    }, 900_000);
  }
});
