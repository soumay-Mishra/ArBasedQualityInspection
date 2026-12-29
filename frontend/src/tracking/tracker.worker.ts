/// <reference lib="webworker" />
/**
 * Tracking worker: keeps the twin tracking model and runs the per-frame logic (frameProcessor.ts) off the UI thread.
 * Messages:  {type:'init', vertices, faces, silhouette?:{vertices, faces}, target?, externalBank?}  ->  {type:'ready', edges}
 *            {type:'bank', bank}: silhouette view bank built by silhouetteBank.worker.ts (with externalBank the
 *              tracker never builds it itself; without, it builds it in idle slices between frames)
 *            {type:'track', id, gray(Float32Array buffer), chroma?(Uint8Array buffer), width, height, K, pose, options,
 *             global?, region?, globalOptions?}
 *              -> {type:'result', id, pose, inlierRatio, rmsPx, rmsMm, region, coverage, ms, init, bankReady,
 *                  samples(Float32Array: u,v,found,kind,edgeId,Xm,Ym,Zm)}
 */
import { TrackingModel, poseFromViewpoint, regionScore, trackFrame } from './modelTracker';
import { FrameProcessor } from './frameProcessor';

let proc: FrameProcessor | null = null;
let framesSeen = 0;
let bankTarget: [number, number, number] = [0, 0, 0];   // set from the project's viewpoint target (or the model centre) at init
let externalBank = false;

/** Build the silhouette bank in short slices, yielding to queued 'track' messages between slices. */
function pumpBank() {
  if (!proc || proc.bankReady) return;
  proc.stepBank(bankTarget, 30);
  setTimeout(pumpBank, 0);
}

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type === 'init') {
    const model = new TrackingModel(msg.vertices, msg.faces);
    const sil = msg.silhouette ? new TrackingModel(msg.silhouette.vertices, msg.silhouette.faces) : model;
    proc = new FrameProcessor(model, sil);
    bankTarget = msg.target || model.centre;
    externalBank = !!msg.externalBank;
    (self as unknown as Worker).postMessage({ type: 'ready', edges: model.edgeCount });
    if (!externalBank) setTimeout(pumpBank, 0);
    // warm-up while the bank / camera are still loading: the browser compiles the hot tracking code on the first
    // calls (the first real frame took ~1.5 s cold, ~0.3 s warm)
    setTimeout(() => {
      const W = 640, H = 480, img = new Float32Array(W * H).fill(90);
      for (let y = 140; y < 340; y++) for (let x = 220; x < 420; x++) img[y * W + x] = 30;
      const K = { fx: 600, fy: 600, cx: W / 2, cy: H / 2, width: W, height: H };
      const P = poseFromViewpoint(35, 35, 300, bankTarget);
      const g = { data: img, width: W, height: H };
      for (let i = 0; i < 2; i++) { trackFrame(sil, g, K, P, { levels: 3, searchPx: 24, iterations: 6 }); trackFrame(model, g, K, P, { iterations: 6 }); }
      regionScore(model, g, K, P);
    }, 0);
    return;
  }
  if (msg.type === 'bank' && proc) { proc.setBank(msg.bank); return; }
  if (msg.type === 'track' && proc) {
    framesSeen++;
    const t0 = performance.now();
    let out: ReturnType<FrameProcessor['process']>;
    try {
    out = proc.process({
      image: { data: new Float32Array(msg.gray), width: msg.width, height: msg.height },
      chroma: msg.chroma ? new Uint8Array(msg.chroma) : null,
      K: msg.K, pose: msg.pose, global: !!msg.global, region: !!msg.region,
      options: msg.options, globalOptions: msg.globalOptions, bankBudgetMs: externalBank ? 0 : undefined,
      focalScales: msg.focalScales, focus: msg.focus,
      depth: msg.depth ? { data: new Float32Array(msg.depth.data), width: msg.depth.width, height: msg.depth.height } : null
    });
    } catch (e) {
      // never leave the page waiting for a reply (it would stop requesting frames): answer "nothing found"
      (self as unknown as Worker).postMessage({ type: 'result', id: msg.id, pose: msg.pose, inlierRatio: 0, rmsPx: 99, coverage: 0, ms: performance.now() - t0,
        global: !!msg.global, init: null, error: e instanceof Error ? `${e.message} ${e.stack?.split('\n')[1] ?? ''}` : String(e), samples: new Float32Array(0).buffer });
      return;
    }
    const r = out.result;
    // per sample: image u, v, found, kind, edgeId and the twin point (mm, twin frame) it belongs to
    const s = new Float32Array(r.samples.length * 8);
    const P = r.pose;
    r.samples.forEach((x, i) => {
      const o = i * 8;
      s[o] = x.u; s[o + 1] = x.v; s[o + 2] = x.found ? 1 : 0; s[o + 3] = x.kind; s[o + 4] = x.edgeId;
      if (x.X !== undefined) {
        const dx = x.X - P[0][3], dy = x.Y! - P[1][3], dz = x.Z! - P[2][3];
        for (let k = 0; k < 3; k++) s[o + 5 + k] = P[0][k] * dx + P[1][k] * dy + P[2][k] * dz;
      }
    });
    (self as unknown as Worker).postMessage(
      { type: 'result', id: msg.id, pose: r.pose, inlierRatio: r.inlierRatio, rmsPx: r.rmsPx, rmsMm: r.rmsMm, region: r.region, silIoU: r.silIoU, clutter: r.clutter, extent: r.extent, inView: r.inView, offCentre: r.offCentre, depthScore: r.depthScore, peak: r.peak,
        coverage: r.coverage, ms: performance.now() - t0, global: !!msg.global, init: out.init, bankReady: out.bankReady, focalProbe: out.focalProbe, samples: s.buffer },
      [s.buffer]
    );
  }
};
