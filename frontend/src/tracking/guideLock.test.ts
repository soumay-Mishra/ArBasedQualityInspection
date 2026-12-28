// Twyn-style initialisation on real demo photos: the operator holds the dimmed twin roughly over the part and it
// locks from the CAD edges alone, even when no silhouette evidence exists (busy / coloured background). Uses the
// locked poses of photoLock (photo_lock.json) as the operator's alignment, offset by a few mm / degrees.
import { expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mat4, TrackingModel, poseMul, se3Exp } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { RegistrationController } from './registration';

const D = process.env.PHOTO_DIR || '';
const TW = resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP');

it.skipIf(!D || !existsSync(`${D}/photo_lock.json`))('locks from a roughly aligned guide without silhouette evidence', () => {
  const tm = JSON.parse(readFileSync(`${TW}/tracking_model.json`, 'utf-8'));
  const model = new TrackingModel(tm.vertices, tm.faces);
  const sil = new TrackingModel(tm.silhouette.vertices, tm.silhouette.faces);
  const meta = Object.fromEntries((JSON.parse(readFileSync(`${D}/meta.json`, 'utf-8')) as { n: number }[]).map((m) => [m.n, m]));
  const locked = (JSON.parse(readFileSync(`${D}/photo_lock.json`, 'utf-8')) as { n: number; first: number; pose: Mat4 }[]).filter((r) => r.first >= 0);
  const T = model.centre as [number, number, number];
  let ok = 0;
  for (const r of locked) {
    const it = meta[r.n] as unknown as { W: number; H: number; K: { fx: number; fy: number; cx: number; cy: number; width: number; height: number } };
    const image = { data: Float32Array.from(readFileSync(`${D}/g${r.n}.u8`)), width: it.W, height: it.H };
    // operator alignment: ~6 mm and ~3 deg off the part
    const guide = poseMul(r.pose, se3Exp([4, -3, 3, 0.03, -0.03, 0.03]));
    const proc = new FrameProcessor(model, sil);       // no silhouette bank: no silhouette evidence at all
    const ctrl = new RegistrationController(guide, { guideTarget: T, matchingThreshold: 0.45, requireSilhouette: true, globalInit: false });
    let first = -1;
    for (let f = 0; f < 8 && first < 0; f++) {
      const req = ctrl.nextRequest(true);
      const o = proc.process({ image, chroma: null, K: it.K, pose: req.pose, global: false, region: true });
      if (ctrl.update(o.result, f * 150).state === 'TRACKING_GOOD') first = f;
    }
    console.log(`photo ${r.n}: guide lock at frame ${first}`);
    if (first >= 0) ok++;
  }
  expect(ok).toBeGreaterThanOrEqual(Math.ceil(locked.length * 0.6));
}, 900_000);
