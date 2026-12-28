// Real-footage regression (plan.md Phase 13): the app's own per-frame logic (FrameProcessor + RegistrationController +
// PoseFilter) on a real video of the clip turned in the hand. Prepare the frames with tests/e2e/prepare_real_video.py
// and set VIDEO_DIR; skipped otherwise. Render the result with tests/e2e/render_real_video.py.
import { expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TrackingModel, poseFromViewpoint } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { RegistrationController } from './registration';
import { PoseFilter } from './poseFilter';

const D = process.env.VIDEO_DIR || '';
const THR = Number(process.env.THR || 0.45);

it.skipIf(!D || !existsSync(`${D}/meta.json`))('real video', () => {
  const twin = JSON.parse(readFileSync(resolve(__dirname, '../../public/erc-fit-v2/tracking_model.json'), 'utf-8'));
  const model = new TrackingModel(twin.vertices, twin.faces);
  const meta = JSON.parse(readFileSync(`${D}/meta.json`, 'utf-8'));
  const K = meta.K;
  const T: [number, number, number] = [54.6, 34, -7];
  const ctrl = new RegistrationController(poseFromViewpoint(35, 35, 265, T), { guideTarget: T, matchingThreshold: THR, requireSilhouette:true });
  const sil = twin.silhouette ? new TrackingModel(twin.silhouette.vertices, twin.silhouette.faces) : model;
  const proc = new FrameProcessor(model, sil);
  const tb = performance.now();
  proc.stepBank(T, 1e9);
  console.log(`BANK built in ${(performance.now() - tb).toFixed(0)} ms`);
  const filt = new PoseFilter();
  const rec: unknown[] = [];
  for (const k of meta.frames as number[]) {
    const id = String(k).padStart(4, '0');
    const buf = readFileSync(`${D}/f${id}.u8`);
    const data = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) data[i] = buf[i];
    const chroma = new Uint8Array(readFileSync(`${D}/c${id}.u8`));
    const t0 = performance.now();
    const req = ctrl.nextRequest(true);
    const out = proc.process({ image: { whiteBase:true,data, width: meta.W, height: meta.H }, chroma, K, pose: req.pose, global: req.global,
                               globalOptions:{target:T,distanceMm:265}, region: ctrl.currentState !== 'TRACKING_GOOD' });
    const r = out.result;
    const tNow = (k / meta.fps) * 1000;
    const upd = ctrl.update(r, tNow);
    if (upd.state === 'NOT_TRACKED' || out.init) filt.reset();   // as SessionScreen
    const shown = upd.state === 'NOT_TRACKED' ? upd.pose : filt.update(upd.pose, tNow, r.rmsPx);
    rec.push({ k, state: upd.state, pose: shown, raw: r.pose, inl: r.inlierRatio, rmsMm: r.rmsMm ?? null, region: r.region ?? null, silIoU: r.silIoU ?? null,
               cov: r.coverage, fromGlobal: !!out.init, ms: performance.now() - t0 });
  }
  writeFileSync(`${D}/track.json`, JSON.stringify(rec));
  const st = (rec as { state: string }[]).map((x) => x.state);
  const ms = (rec as { ms: number }[]).map((x) => x.ms).sort((a, b) => a - b);
  const msTrk = (rec as { ms: number; state: string; fromGlobal: boolean }[]).filter((x) => x.state === 'TRACKING_GOOD' && !x.fromGlobal).map((x) => x.ms).sort((a, b) => a - b);
  if (msTrk.length) console.log(`while locked: median ${msTrk[msTrk.length >> 1].toFixed(0)} ms/frame, p90 ${msTrk[Math.floor(msTrk.length * 0.9)].toFixed(0)} ms`);
  console.log(`VIDEO thr ${THR}: frames ${st.length}, first lock #${st.indexOf('TRACKING_GOOD')}, tracked ${st.filter((s) => s === 'TRACKING_GOOD').length}, degraded ${st.filter((s) => s === 'DEGRADED').length}, not tracked ${st.filter((s) => s === 'NOT_TRACKED').length}; ms/frame median ${ms[ms.length >> 1].toFixed(0)}`);
  // acceptance on the user's clip video (erc_real_video.mp4): lock within ~1 s, twin overlaid on >= 85 % of frames
  const firstLock = st.indexOf('TRACKING_GOOD');
  expect(firstLock).toBeGreaterThanOrEqual(0);
  expect(firstLock).toBeLessThanOrEqual(10);
  expect(st.filter((s) => s !== 'NOT_TRACKED').length / st.length).toBeGreaterThanOrEqual(0.85);
  expect(st.filter((s) => s === 'NOT_TRACKED').length / st.length).toBeLessThanOrEqual(0.10);
}, 3_600_000);
