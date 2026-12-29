// Field replay: raw tracker frames the app uploaded from a phone while searching (backend/storage/diagnostics/<session>,
// prepared to gray / chroma / depth with prep_diag.py). Runs the app's per-frame acquisition logic on them and prints
// what happened on each frame. Set DIAG_DIR; skipped otherwise.
import { it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TrackingModel, poseFromViewpoint } from './modelTracker';
import { FrameProcessor, depthRatio } from './frameProcessor';
import { RegistrationController } from './registration';
import { normalizeLighting } from '../utils/lighting';

const D = process.env.DIAG_DIR || '';

it.skipIf(!D || !existsSync(`${D}/meta.json`))('phone replay', () => {
  const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
  const model = process.env.LIGHT && twin.silhouette ? new TrackingModel(twin.silhouette.vertices, twin.silhouette.faces) : new TrackingModel(twin.vertices, twin.faces);
  const sil = twin.silhouette ? new TrackingModel(twin.silhouette.vertices, twin.silhouette.faces) : model;
  const T: [number, number, number] = [54.6, 34, -7];
  const proc = new FrameProcessor(model, sil);
  proc.stepBank(T, 1e9);
  const ctrl = new RegistrationController(poseFromViewpoint(35, 48, 300, T), { guideTarget: T });
  ctrl.anchored = true;
  const meta = JSON.parse(readFileSync(`${D}/meta.json`, 'utf-8'));
  let t = 0, locks = 0;
  const poses: Record<string, unknown> = {};
  let stickZoom = 0;
  for (const f of meta.frames) {
    if (stickZoom && f.zoom !== stickZoom) continue;          // the app keeps the zoom while acquiring (zoomPolicy)
    const g = new Float32Array(readFileSync(`${D}/g${f.n}.f32`).buffer.slice(0));
    normalizeLighting(g);
    const chroma = new Uint8Array(readFileSync(`${D}/c${f.n}.u8`));
    const depth = f.depth && !process.env.NODEPTH ? { data: new Float32Array(readFileSync(`${D}/d${f.n}.f32`).buffer.slice(0)), width: f.dw, height: f.dh } : null;
    const req = ctrl.nextRequest(true);
    const t0 = performance.now();
    const out = proc.process({ image: { data: g, width: f.W, height: f.H }, chroma, K: f.K, pose: req.pose, global: req.global,
                               region: ctrl.currentState !== 'TRACKING_GOOD', depth: depth ?? undefined });
    const r = out.result;
    t = f.t ? f.t - meta.frames[0].t : t + 1000;
    const upd = ctrl.update({ ...r, extent: r.extent !== undefined ? r.extent / f.zoom : undefined, offCentre: r.offCentre !== undefined ? r.offCentre / f.zoom : undefined }, t);   // as SessionScreen
    if (upd.state === 'TRACKING_GOOD') locks++;
    stickZoom = upd.state === 'NOT_TRACKED' && (upd as { goodStreak?: number }).goodStreak ? f.zoom : 0;
    const ratio = depth && (r.silIoU ?? 0) >= 0.7 && r.inlierRatio >= 0.4 ? depthRatio(sil, r.pose, f.K, depth) : undefined;
    if (ratio) console.log(`RATIO ${f.n} ${ratio.toFixed(3)} z=${r.pose[2][3].toFixed(0)}`);
    poses[f.n] = { pose: r.pose, K: f.K, state: upd.state };
    console.log(`${f.n} z${f.zoom} d${f.depth ? 1 : 0} glob=${req.global} init=${out.init?.method ?? '-'} sil=${r.silIoU?.toFixed(2) ?? '-'} inl=${r.inlierRatio.toFixed(2)} dS=${r.depthScore?.toFixed(2) ?? '-'} pk=${r.peak?.toFixed(2) ?? '-'} cov=${r.coverage.toFixed(2)} rmm=${r.rmsMm?.toFixed(2)} rpx=${r.rmsPx.toFixed(2)} reg=${r.region?.toFixed(2)} off=${r.offCentre?.toFixed(2)} ext=${r.extent?.toFixed(2)} z=${r.pose[2][3].toFixed(0)} -> ${upd.state} ${(performance.now() - t0).toFixed(0)}ms`);
  }
  writeFileSync(`${D}/poses.json`, JSON.stringify(poses));
  console.log(`REPLAY: ${meta.frames.length} frames, locked on ${locks}`);
}, 3_600_000);
