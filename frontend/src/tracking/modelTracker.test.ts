import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  GrayImage, Intrinsics, Mat4, TrackingModel, poseError, poseFromViewpoint, poseMul, se3Exp, trackFrame
} from './modelTracker';
import { renderTwin } from './testing/renderTwin';

const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
const model = new TrackingModel(twin.vertices, twin.faces);
const K: Intrinsics = { fx: 506, fy: 506, cx: 326, cy: 174.5, width: 640, height: 360 };
const TARGET: [number, number, number] = [54.6, 34, -7];

const render = (pose: Mat4, seed = 1): GrayImage => renderTwin(twin, model, K, pose, seed);

const truth = poseFromViewpoint(35, 48, 330, TARGET);

/** Misalign the twin the way an operator would: rotate about the part centre, then translate (camera frame). */
function perturb(pose: Mat4, rotXYZ: [number, number, number], transMm: [number, number, number]): Mat4 {
  const c = [0, 1, 2].map((i) => pose[i][0] * TARGET[0] + pose[i][1] * TARGET[1] + pose[i][2] * TARGET[2] + pose[i][3]);
  const toC: Mat4 = [[1, 0, 0, -c[0]], [0, 1, 0, -c[1]], [0, 0, 1, -c[2]], [0, 0, 0, 1]];
  const back: Mat4 = [[1, 0, 0, c[0] + transMm[0]], [0, 1, 0, c[1] + transMm[1]], [0, 0, 1, c[2] + transMm[2]], [0, 0, 0, 1]];
  return poseMul(back, poseMul(se3Exp([0, 0, 0, ...rotXYZ]), poseMul(toC, pose)));
}

describe('model tracker (ground truth)', () => {
  const img = render(truth);

  it('reports high quality at the true pose', () => {
    const r = trackFrame(model, img, K, truth, { iterations: 0 });
    expect(r.inlierRatio).toBeGreaterThan(0.75);
    expect(r.rmsPx).toBeLessThan(0.8);
  });

  const perturbations: [string, [number, number, number], [number, number, number]][] = [
    ['translation 6/-5/15 mm', [0, 0, 0], [6, -5, 15]],
    ['rotation ~4 deg about the part', [0.04, -0.05, 0.03], [0, 0, 0]],
    ['rotation ~8 deg about the part', [-0.08, 0.09, -0.06], [0, 0, 0]],
    ['combined 5 deg + 8 mm', [-0.05, 0.05, -0.04], [-5, 4, -12]]
  ];
  for (const [name, rot, trans] of perturbations) {
    it(`converges to the true pose from ${name}`, () => {
      let pose = perturb(truth, rot, trans);
      const t0 = performance.now();
      for (let frame = 0; frame < 3; frame++) pose = trackFrame(model, img, K, pose).pose;   // 3 frames
      console.log(`TIMING ${name}: ${((performance.now() - t0) / 3).toFixed(0)} ms/frame`);
      const r = trackFrame(model, img, K, pose, { iterations: 0 });
      const e = poseError(r.pose, truth);
      console.log(`RESULT ${name}: rot ${e.rotDeg.toFixed(3)} deg, trans ${e.transMm.toFixed(2)} mm, inliers ${(r.inlierRatio * 100).toFixed(1)} %, rms ${r.rmsPx.toFixed(2)} px`);
      expect(e.rotDeg).toBeLessThan(0.5);
      expect(e.transMm).toBeLessThan(2.0);
      expect(r.inlierRatio).toBeGreaterThan(0.75);
    });
  }

  it('does not report a good fit on an empty scene', () => {
    const blank: GrayImage = { data: new Float32Array(K.width * K.height).fill(60), width: K.width, height: K.height };
    const r = trackFrame(model, blank, K, truth);
    expect(r.inlierRatio).toBeLessThan(0.05);
  });
});
