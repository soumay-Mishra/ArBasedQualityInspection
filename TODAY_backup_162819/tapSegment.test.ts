// A tap on a dark part that touches a dark background (bag / chair behind it in the image): the tapped region must be
// the part, not the part + background (field data: the whole-frame threshold merged them, so a tap did not help).
import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Intrinsics, TrackingModel, poseFromViewpoint } from './modelTracker';
import { rasterSilhouette, segmentAtTap } from './silhouetteInit';
import { renderTwin } from './testing/renderTwin';

const DIR = resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP');
const K: Intrinsics = { fx: 520, fy: 520, cx: 320, cy: 240, width: 640, height: 480 };
const T: [number, number, number] = [54.6, 34, -7];

it('tap segmentation separates a dark part from a dark background it touches', () => {
  const tm = JSON.parse(readFileSync(`${DIR}/tracking_model.json`, 'utf-8'));
  const model = new TrackingModel(tm.vertices, tm.faces);
  let good = 0;
  for (let k = 0; k < 3; k++) {
    const P = poseFromViewpoint(30 + 60 * k, 45, 330, T, 10 * k);
    const img = renderTwin(tm, model, K, P, 7 + k, { background: 190 });
    const S = rasterSilhouette(model, P, K.fx, K.fy, K.cx, K.cy, K.width, K.height);
    // dark 'bag' filling the top of the frame down to 40 % into the part's height, touching it
    let top = K.height, bot = 0;
    for (let i = 0; i < S.length; i++) if (S[i]) { const y = (i / K.width) | 0; top = Math.min(top, y); bot = Math.max(bot, y); }
    const cut = Math.round(top + 0.4 * (bot - top));
    for (let y = 0; y < cut; y++) for (let x = 0; x < K.width; x++) if (!S[y * K.width + x] && (x < K.width * 0.3 || y < top + 4)) img.data[y * K.width + x] = 35;
    // tap: centroid of the lower half of the part
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < S.length; i++) if (S[i] && ((i / K.width) | 0) > cut) { sx += i % K.width; sy += (i / K.width) | 0; n++; }
    const seg = segmentAtTap(img, [sx / n / K.width, sy / n / K.height]);
    if (process.env.DBG) {
      const W = K.width, H = K.height, out = new Uint8Array(W * 2 * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        out[y * 2 * W + x] = img.data[y * W + x];
        out[y * 2 * W + W + x] = seg ? 255 * seg.mask[((y / 4) | 0) * seg.width + ((x / 4) | 0)] : 0;
      }
      writeFileSync(`${process.env.DBG}/tap${k}.pgm`, Buffer.concat([Buffer.from(`P5 ${2 * W} ${H} 255\n`), Buffer.from(out)]));
    }
    expect(seg).not.toBeNull();
    let inter = 0, uni = 0;
    for (let y = 0; y < seg!.height; y++) for (let x = 0; x < seg!.width; x++) {
      const a = seg!.mask[y * seg!.width + x], b = S[(y * 4 + 2) * K.width + x * 4 + 2];
      inter += a & b; uni += a | b;
    }
    const iou = inter / uni;
    console.log(`view ${k}: tap segment IoU ${iou.toFixed(2)}`);
    if (iou >= 0.6) good++;
  }
  expect(good).toBeGreaterThanOrEqual(2);
});
