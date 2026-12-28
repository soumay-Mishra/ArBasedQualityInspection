import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GrayImage, Intrinsics, Mat4, TrackingModel, poseError, poseFromViewpoint, trackFrame } from './modelTracker';
import { buildSilhouetteBank, segmentClip, silhouetteCandidates } from './silhouetteInit';
import { renderTwin } from './testing/renderTwin';

const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
const model = new TrackingModel(twin.vertices, twin.faces);
const sil = new TrackingModel(twin.silhouette.vertices, twin.silhouette.faces);
const T: [number, number, number] = [54.6, 34, -7];
// portrait phone stream as the app tracks it (640 wide), FOV 67 deg on the long side
const K: Intrinsics = { fx: 859.7, fy: 859.7, cx: 320, cy: 569, width: 640, height: 1138 };
const t0 = performance.now();
const bank = buildSilhouetteBank(sil, T);
const bankMs = performance.now() - t0;

/** dark steel on a light table: the renderer draws a bright part on a dark background, so invert it */
function scene(pose: Mat4, seed: number): GrayImage {
  const img = renderTwin(twin, model, K, pose, seed, { background: 40, shadeMin: 60, shadeRange: 120 });
  for (let i = 0; i < img.data.length; i++) img.data[i] = 255 - img.data[i];
  return img;
}

describe('silhouette initialisation', () => {
  it('finds the pose from random views of a dark clip on a light table, any roll / distance / position', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let ok = 0, refinedOk = 0;
    const log: string[] = [];
    let ms = 0;
    for (let k = 0; k < 12; k++) {
      const truth = poseFromViewpoint(rnd() * 360, -70 + rnd() * 140, 170 + rnd() * 120, T, -180 + rnd() * 360);
      truth[0][3] += -30 + rnd() * 60; truth[1][3] += -60 + rnd() * 120;
      const img = scene(truth, 10 + k);
      const t1 = performance.now();
      const seg = segmentClip(img, null)!;
      const cands = silhouetteCandidates(bank, sil, seg, K);
      ms += performance.now() - t1;
      const e0 = poseError(cands[0].pose, truth);
      if (e0.rotDeg < 20) ok++;
      // the app refines the best candidates with the edge tracker and keeps the best
      let best = null as null | ReturnType<typeof trackFrame>;
      for (const c of cands.slice(0, 2)) {
        let r = trackFrame(model, img, K, c.pose, { levels: 3, searchPx: 24, iterations: 10 });
        r = trackFrame(model, img, K, r.pose);
        if (!best || r.inlierRatio > best.inlierRatio) best = r;
      }
      const e1 = poseError(best!.pose, truth);
      if (e1.rotDeg < 1.5 && e1.transMm < 3) refinedOk++;
      log.push(`iou ${cands[0].iou.toFixed(2)} init ${e0.rotDeg.toFixed(0)}deg -> ${e1.rotDeg.toFixed(1)}deg/${e1.transMm.toFixed(1)}mm`);
    }
    console.log(`SILHOUETTE bank ${bank.views.length} views in ${bankMs.toFixed(0)} ms; per frame ${(ms / 12).toFixed(0)} ms; init <20deg ${ok}/12, refined ${refinedOk}/12 | ${log.join(' | ')}`);
    expect(refinedOk).toBeGreaterThanOrEqual(9);
  }, 600000);

  it('returns nothing on an empty table', () => {
    const img: GrayImage = { data: new Float32Array(K.width * K.height).fill(215), width: K.width, height: K.height };
    expect(segmentClip(img, null)).toBeNull();
  });
});
