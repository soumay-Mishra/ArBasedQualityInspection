// Real photos of the part on the demo backgrounds (office desk, wood table, white desk next to a laptop, held in the
// hand): the app's per-frame path on a still camera (same photo, several frames) must lock automatically. Prepare
// the photos as 640-px grey + chroma .u8 with a meta.json and set PHOTO_DIR; skipped otherwise. Writes photo_lock.json
// for rendering / review.
import { expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TrackingModel, poseFromViewpoint } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { RegistrationController } from './registration';
import { parseServerBank } from './serverBank';
import { normalizeLighting } from '../utils/lighting';
import { chooseZoom } from './zoomPolicy';

const D = process.env.PHOTO_DIR || '';
const TW = resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP');

it.skipIf(!D || !existsSync(`${D}/meta.json`))('locks on real photos of the demo backgrounds', () => {
  const tm = JSON.parse(readFileSync(`${TW}/tracking_model.json`, 'utf-8'));
  const model = new TrackingModel(tm.vertices, tm.faces);
  const sil = tm.silhouette ? new TrackingModel(tm.silhouette.vertices, tm.silhouette.faces) : model;
  const proc = new FrameProcessor(model, sil);
  const header = JSON.parse(readFileSync(`${TW}/silhouette_bank.json`, 'utf-8'));
  const bin = readFileSync(`${TW}/silhouette_bank.bin`);
  proc.setBank(parseServerBank(header, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength)));
  const T = header.target as [number, number, number];
  // optional operator taps on the part (PHOTO_TAPS = json {n: [u, v]}): tap-to-select; only those photos are run
  const taps: Record<string, [number, number]> | null = process.env.PHOTO_TAPS ? JSON.parse(readFileSync(process.env.PHOTO_TAPS, 'utf-8')) : null;
  const items = (JSON.parse(readFileSync(`${D}/meta.json`, 'utf-8')) as { n: number }[]).filter((x) => !taps || taps[String(x.n)]);
  const out: unknown[] = [];
  let locked = 0;
  for (const it of items as any[]) {
    const g = readFileSync(`${D}/g${it.n}.u8`), c = readFileSync(`${D}/c${it.n}.u8`);
    let image = { data: Float32Array.from(g), width: it.W, height: it.H };
    let chroma = new Uint8Array(c);
    // PHOTO_GAIN: simulate a dark scene (gain + sensor noise), then the app's automatic lighting compensation
    const GAIN = Number(process.env.PHOTO_GAIN || 0);
    if (GAIN) {
      let seed = 7;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
      for (let i = 0; i < image.data.length; i++) image.data[i] = Math.max(0, Math.min(255, Math.round(image.data[i] * GAIN + rnd() * 6)));
      normalizeLighting(image.data);
    }
    // PHOTO_W: run at the app's smaller search width (nearest-neighbour resample, intrinsics scaled)
    const PW = Number(process.env.PHOTO_W || 0);
    // PHOTO_ZOOM (with PHOTO_W): the app's zoomed search - every 2nd searching frame is the image centre at the
    // camera's full resolution (here: the original photo), cropped to the tracking size
    const full = { image: { ...image }, chroma, K: { ...it.K } };
    let zoomed: { image: typeof image; chroma: Uint8Array; K: typeof it.K } | null = null;
    if (PW && process.env.PHOTO_ZOOM && PW < it.W) {
      const zw = Math.round(it.W * (PW / it.W)), zh = Math.round(it.H * (PW / it.W));
      const x0 = Math.round((it.W - zw) / 2), y0 = Math.round((it.H - zh) / 2);
      const d = new Float32Array(zw * zh), cc = new Uint8Array(zw * zh);
      for (let y = 0; y < zh; y++) for (let x = 0; x < zw; x++) { const k = (y + y0) * it.W + x + x0; d[y * zw + x] = full.image.data[k]; cc[y * zw + x] = full.chroma[k]; }
      zoomed = { image: { data: d, width: zw, height: zh }, chroma: cc, K: { ...full.K, cx: full.K.cx - x0, cy: full.K.cy - y0, width: zw, height: zh } };
    }
    // PHOTO_FAR: the clip seen from twice the distance by a camera with twice the tracking resolution (the photo
    // centred in a 2x wider field of view, edge-extended). Full-view frames: that view at tracking size (clip at half
    // size). With PHOTO_ZOOM the zoomed search frames are its centre at native resolution = the original photo.
    if (process.env.PHOTO_FAR) {
      const W = it.W, H = it.H, d = new Float32Array(W * H), cc = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const X = Math.min(W - 1, Math.max(0, 2 * x - W / 2)), Y = Math.min(H - 1, Math.max(0, 2 * y - H / 2));
        const k = Math.round(Y) * W + Math.round(X);
        d[y * W + x] = full.image.data[k]; cc[y * W + x] = full.chroma[k];
      }
      zoomed = process.env.PHOTO_ZOOM ? { image: full.image, chroma: full.chroma, K: full.K } : null;
      image = { data: d, width: W, height: H }; chroma = cc;
      it.K = { fx: full.K.fx / 2, fy: full.K.fy / 2, cx: (full.K.cx + W / 2) / 2, cy: (full.K.cy + H / 2) / 2, width: W, height: H };
    }
    if (PW && PW < it.W) {
      const s = PW / it.W, w = PW, h = Math.round(it.H * s);
      const d = new Float32Array(w * h), cc = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const k = Math.min(it.H - 1, Math.floor(y / s)) * it.W + Math.min(it.W - 1, Math.floor(x / s));
        d[y * w + x] = image.data[k]; cc[y * w + x] = chroma[k];
      }
      image = { data: d, width: w, height: h }; chroma = cc;
      it.K = { fx: it.K.fx * s, fy: it.K.fy * s, cx: it.K.cx * s, cy: it.K.cy * s, width: w, height: h };
    }
    const ctrl = new RegistrationController(poseFromViewpoint(35, 35, 265, T), { guideTarget: T, matchingThreshold: 0.45, requireSilhouette: true });
    let lockInfo = '', first = -1, last: unknown = null, lastRaw: unknown = null, info = '';
    const t0 = performance.now();
    let acq = 0, lastZoom = 1, zExt: number | null = null, zOff: number | null = null;
    for (let f = 0; f < 12; f++) {
      const req = ctrl.nextRequest(true);
      const zf = zoomed ? (process.env.PHOTO_ZOOM === 'all' ? 2 : chooseZoom({ state: ctrl.currentState, holding: ctrl.holding, acquiring: acq, lastZoom, tick: f, extent: zExt, offCentre: zOff })) : 1;
      const z = zf === 2 ? zoomed : null;
      const o = proc.process({ image: z ? z.image : image, chroma: z ? z.chroma : chroma, K: z ? z.K : it.K, pose: req.pose, global: req.global, region: ctrl.currentState !== 'TRACKING_GOOD',
                               globalOptions: { target: T, distanceMm: 265 }, focus: taps ? taps[String(it.n)] : null });
      const u = ctrl.update(o.result, f * 150);
      acq = u.state === 'NOT_TRACKED' ? u.goodStreak : 0; lastZoom = zf;
      zExt = o.result.extent !== undefined ? o.result.extent / zf : null; zOff = o.result.offCentre !== undefined ? o.result.offCentre / zf : null;
      const r = o.result;
      lastRaw = r.pose;
      info = `inl ${r.inlierRatio.toFixed(2)} rms ${r.rmsMm?.toFixed(2)} mm sil ${r.silIoU?.toFixed(2)} ext ${r.extent?.toFixed(2)} clutter ${!!r.clutter}`;
      if (u.state === 'TRACKING_GOOD') { if (first < 0) { first = f; lockInfo = info + ` peak ${r.peak?.toFixed(2)} region ${r.region?.toFixed(2)} cov ${r.coverage.toFixed(2)} init ${o.init?.method}`; } last = u.pose; }
    }
    const ms = (performance.now() - t0) / 12;
    if (first >= 0) locked++;
    out.push({ n: it.n, first, pose: last ?? lastRaw, info, ms });
    console.log(`photo ${it.n}: lock at frame ${first} (${ms.toFixed(0)} ms/frame) ${first >= 0 ? 'AT LOCK ' + lockInfo : info}`);
  }
  writeFileSync(`${D}/photo_lock.json`, JSON.stringify(out));
  expect(locked).toBeGreaterThan(0);
}, 1_800_000);
