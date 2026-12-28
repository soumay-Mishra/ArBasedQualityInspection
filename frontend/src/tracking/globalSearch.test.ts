import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GrayImage, Intrinsics, Mat4, TrackingModel, poseError, poseFromViewpoint } from './modelTracker';
import { GlobalSearcher } from './globalSearch';
import { RegistrationController } from './registration';
import { trackFrame } from './modelTracker';
import { renderTwin } from './testing/renderTwin';

const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
const model = new TrackingModel(twin.vertices, twin.faces);
const K: Intrinsics = { fx: 506, fy: 506, cx: 326, cy: 174.5, width: 640, height: 360 };
const TARGET: [number, number, number] = [54.6, 34, -7];
const searcher = new GlobalSearcher(model, { target: TARGET, distanceMm: 300 });

function shifted(az: number, el: number, d: number, roll: number, dx: number, dy: number): Mat4 {
  const p = poseFromViewpoint(az, el, d, TARGET, roll);
  p[0][3] += dx; p[1][3] += dy;
  return p;
}

/** Straight strong lines (cables, table edges, other parts) drawn over the frame, some across the part. */
function clutter(img: GrayImage, rnd: () => number, n: number): void {
  for (let l = 0; l < n; l++) {
    const x0 = rnd() * img.width, y0 = rnd() * img.height, a = rnd() * Math.PI, len = 60 + rnd() * 250, val = rnd() < 0.5 ? 10 : 200;
    for (let t = 0; t < len; t += 0.5) {
      const x = Math.round(x0 + t * Math.cos(a)), y = Math.round(y0 + t * Math.sin(a));
      for (let w = 0; w < 2; w++) if (x >= 0 && y + w >= 0 && x < img.width && y + w < img.height) img.data[(y + w) * img.width + x] = val;
    }
  }
}

/** Concrete-like blob texture as a background image (grain 8 px, std ~9 grey levels around `base`). */
function textureImage(base: number, seed: number): Float32Array {
  const img: GrayImage = { data: new Float32Array(K.width * K.height).fill(0), width: K.width, height: K.height };
  texture(img, seed, true);
  for (let i = 0; i < img.data.length; i++) img.data[i] += base;
  return img.data;
}

const hit = (r: ReturnType<GlobalSearcher['search']>, truth: Mat4) => {
  const e = r ? poseError(r.pose, truth) : { rotDeg: 999, transMm: 999 };
  return { ok: !!r && e.rotDeg < 1.5 && e.transMm < 4 && r.rmsPx <= 1.2 && r.inlierRatio >= 0.55, txt: `rot ${e.rotDeg.toFixed(2)} trans ${e.transMm.toFixed(1)} inl ${r ? (r.inlierRatio * 100).toFixed(0) : '-'}% rms ${r ? r.rmsPx.toFixed(2) : '-'}` };
};

/** Concrete-like blob texture (8 px grain, std ~9 grey levels around 60) on background pixels only. */
function texture(img: GrayImage, seed: number, partToo = false): void {
  let sd = seed;
  const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const gw = Math.ceil(img.width / 8) + 2, gh = Math.ceil(img.height / 8) + 2;
  const grid = Array.from({ length: gw * gh }, () => (rnd() + rnd() + rnd() - 1.5) * 18);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = y * img.width + x;
      if (!partToo && img.data[i] > 70) continue;           // part pixels (Lambert 90..230) keep their shading
      const fx = x / 8, fy = y / 8, x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0;
      const g = (a: number, b: number) => grid[b * gw + a];
      const v = (g(x0, y0) * (1 - ax) + g(x0 + 1, y0) * ax) * (1 - ay) + (g(x0, y0 + 1) * (1 - ax) + g(x0 + 1, y0 + 1) * ax) * ay;
      img.data[i] = (partToo ? img.data[i] : 60) + v;
    }
  }
}

// viewpoints far from the Studio guide (az 35, el 48, 300 mm), off-centre, not on the template grid
const CASES: [string, Mat4][] = [
  ['az 200 / el 65 / roll 12 / 270 mm, off-centre', shifted(200, 65, 270, 12, 35, -18)],
  ['az 117 / el 33 / roll -9 / 340 mm, off-centre', shifted(117, 33, 340, -9, -45, 15)],
  ['az 305 / el 52 / roll 27 / 300 mm, centred', shifted(305, 52, 300, 27, 0, 0)]
];

describe('global auto-initialization (no init guide)', () => {
  for (const [name, truth] of CASES) {
    it(`finds the clip at ${name}`, () => {
      const img = renderTwin(twin, model, K, truth, 3);
      const t0 = performance.now();
      const r = searcher.search(img, K, 0)!;
      const ms = performance.now() - t0;
      const e = poseError(r.pose, truth);
      console.log(`GLOBAL ${name}: ${ms.toFixed(0)} ms, rot ${e.rotDeg.toFixed(2)} deg, trans ${e.transMm.toFixed(2)} mm, inliers ${(r.inlierRatio * 100).toFixed(1)} %, templates ${searcher.templateCount}`);
      expect(e.rotDeg).toBeLessThan(1.0);
      expect(e.transMm).toBeLessThan(3.0);
      expect(r.inlierRatio).toBeGreaterThan(0.7);
    }, 60000);
  }

  it('finds the clip on a cluttered background from random viewpoints (>= 9 of 10)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let ok = 0;
    const log: string[] = [];
    for (let k = 0; k < 10; k++) {
      const truth = shifted(rnd() * 360, 25 + rnd() * 55, 260 + rnd() * 100, -30 + rnd() * 60, -40 + rnd() * 80, -20 + rnd() * 40);
      const img = renderTwin(twin, model, K, truth, 11 + k);
      clutter(img, rnd, 14);
      const r = searcher.search(img, K, 0);
      const e = r ? poseError(r.pose, truth) : { rotDeg: 999, transMm: 999 };
      const good = !!r && e.rotDeg < 1.5 && e.transMm < 4;
      if (good) ok++;
      log.push(`${good ? 'OK ' : 'MISS'} rot ${e.rotDeg.toFixed(2)} trans ${e.transMm.toFixed(1)} inl ${r ? (r.inlierRatio * 100).toFixed(0) : '-'}%`);
    }
    console.log(`CLUTTER ${ok}/10 | ` + log.join(' | '));
    expect(ok).toBeGreaterThanOrEqual(9);
  }, 120000);

  it('finds the clip on a textured (concrete-like) background', () => {
    let ok = 0;
    const log: string[] = [];
    const views: Mat4[] = [shifted(160, 62, 280, 0, 25, -12), shifted(20, 45, 310, -15, -30, 10), shifted(250, 70, 290, 20, 10, 20),
      shifted(95, 35, 330, 5, 0, -15), shifted(330, 55, 270, -25, 35, 0)];
    views.forEach((truth, k) => {
      const img = renderTwin(twin, model, K, truth, 21 + k);
      texture(img, 100 + k);
      const r = searcher.search(img, K, 0);
      const e = r ? poseError(r.pose, truth) : { rotDeg: 999, transMm: 999 };
      if (r && e.rotDeg < 1.5 && e.transMm < 4 && r.rmsPx <= 1.2) ok++;
      log.push(`rot ${e.rotDeg.toFixed(2)} trans ${e.transMm.toFixed(1)} inl ${r ? (r.inlierRatio * 100).toFixed(0) : '-'}% rms ${r ? r.rmsPx.toFixed(2) : '-'}`);
    });
    console.log(`TEXTURE ${ok}/5 | ` + log.join(' | '));
    expect(ok).toBeGreaterThanOrEqual(4);
  }, 120000);

  it('never locks on a textured background without the part (no false lock)', () => {
    const img: GrayImage = { data: new Float32Array(K.width * K.height).fill(40), width: K.width, height: K.height };
    texture(img, 77);
    const ctrl = new RegistrationController(poseFromViewpoint(35, 48, 300, TARGET), { guideTarget: TARGET });
    let maxInl = 0;
    for (let f = 0; f < 32; f++) {
      const req = ctrl.nextRequest();
      const r = (req.global ? searcher.search(img, K) : null) ?? trackFrame(model, img, K, req.pose);   // alternates both banks
      maxInl = Math.max(maxInl, r.inlierRatio);
      ctrl.update(r, f * 66);
      expect(ctrl.currentState).toBe('NOT_TRACKED');
    }
    console.log(`NO-PART TEXTURE: max inliers ${(maxInl * 100).toFixed(0)} %, never locked`);
  }, 120000);

  it('finds nothing that passes the quality gate on an empty scene', () => {
    const empty: GrayImage = { data: new Float32Array(K.width * K.height).fill(60), width: K.width, height: K.height };
    const r = searcher.search(empty, K, 0);
    expect(r === null || r.inlierRatio < 0.2).toBe(true);
  }, 60000);

  // ---------------------------------------------------------------- hard scenes
  it('finds a clip lying upside down (lower-hemisphere bank)', () => {
    const views = [shifted(40, -55, 290, 10, 20, -10), shifted(200, -35, 310, -15, -25, 12), shifted(300, -70, 280, 0, 0, 0)];
    const res = views.map((truth, k) => hit(searcher.search(renderTwin(twin, model, K, truth, 31 + k), K, 1), truth));
    console.log('UPSIDE-DOWN ' + res.filter((r) => r.ok).length + '/3 | ' + res.map((r) => r.txt).join(' | '));
    expect(res.filter((r) => r.ok).length).toBe(3);
  }, 120000);

  it('finds a dark (oiled / rusty) clip on a dark textured background', () => {
    const views = [shifted(160, 62, 280, 0, 25, -12), shifted(20, 45, 310, -15, -30, 10), shifted(250, 70, 290, 20, 10, 20), shifted(95, 35, 330, 5, 0, -15)];
    const res = views.map((truth, k) => hit(searcher.search(renderTwin(twin, model, K, truth, 41 + k,
      { shadeMin: 55, shadeRange: 45, backgroundImage: textureImage(32, 200 + k) }), K, 0), truth));
    console.log('DARK ' + res.filter((r) => r.ok).length + '/4 | ' + res.map((r) => r.txt).join(' | '));
    expect(res.filter((r) => r.ok).length).toBeGreaterThanOrEqual(3);
  }, 120000);

  it('finds the clip with strong glare (specular highlights)', () => {
    const views = [shifted(160, 62, 280, 0, 25, -12), shifted(20, 45, 310, -15, -30, 10), shifted(250, 70, 290, 20, 10, 20), shifted(95, 35, 330, 5, 0, -15)];
    const res = views.map((truth, k) => hit(searcher.search(renderTwin(twin, model, K, truth, 51 + k, { specular: 160 }), K, 0), truth));
    console.log('GLARE ' + res.filter((r) => r.ok).length + '/4 | ' + res.map((r) => r.txt).join(' | '));
    expect(res.filter((r) => r.ok).length).toBeGreaterThanOrEqual(3);
  }, 120000);

  it('locks onto one of several clips in view, never on a mix of them', () => {
    const a = shifted(60, 55, 300, 0, -70, 0), b = shifted(230, 45, 300, 15, 75, 10);
    const res: string[] = [];
    let ok = 0;
    for (let k = 0; k < 3; k++) {
      const r = searcher.search(renderTwin(twin, model, K, a, 61 + k, { extraPoses: [b] }), K, 0);
      const ha = hit(r, a), hb = hit(r, b);
      if (ha.ok || hb.ok) ok++;
      // whatever passes the lock gate must be one of the real clips
      if (r && r.rmsPx <= 1.2 && r.inlierRatio >= 0.55) expect(ha.ok || hb.ok).toBe(true);
      res.push(ha.ok ? 'A ' + ha.txt : hb.ok ? 'B ' + hb.txt : 'none ' + ha.txt);
    }
    console.log(`TWO CLIPS ${ok}/3 | ` + res.join(' | '));
    expect(ok).toBeGreaterThanOrEqual(2);
  }, 120000);
});
