// Lock follows the OBJECT: the part is turned in the hand (10 deg per processed frame, about 30-50 deg/s at phone
// frame rates) while drifting sideways. The tracker must stay locked and keep the twin on the part, through the
// app's per-frame path (FrameProcessor + RegistrationController with motion prediction and lock hysteresis).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Intrinsics, Mat4, TrackingModel, poseError, poseFromViewpoint, poseMul, se3Exp } from './modelTracker';
import { FrameProcessor } from './frameProcessor';
import { RegistrationController } from './registration';
import { renderTwin } from './testing/renderTwin';

const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
const model = new TrackingModel(twin.vertices, twin.faces);
const T: [number, number, number] = [54.6, 34, -7];
const K: Intrinsics = { fx: 1000, fy: 1000, cx: 640, cy: 360, width: 1280, height: 720 };

/** Turn the part about its own centre by `rad` around `axis` (model frame), as a hand turning it. */
function turn(P: Mat4, axis: number[], rad: number): Mat4 {
  const toC: Mat4 = [[1, 0, 0, -T[0]], [0, 1, 0, -T[1]], [0, 0, 1, -T[2]], [0, 0, 0, 1]];
  const back: Mat4 = [[1, 0, 0, T[0]], [0, 1, 0, T[1]], [0, 0, 1, T[2]], [0, 0, 0, 1]];
  return poseMul(P, poseMul(back, poseMul(se3Exp([0, 0, 0, axis[0] * rad, axis[1] * rad, axis[2] * rad]), toC)));
}

describe('lock follows the moving object', () => {
  it('stays locked and on the part while the part is turned 10 deg per frame', () => {
    const proc = new FrameProcessor(model);
    let truth = poseFromViewpoint(40, 40, 280, T);
    const ctrl = new RegistrationController(truth, { guideTarget: T, globalInit: false });
    const states: string[] = [];
    let maxRot = 0, maxTr = 0;
    for (let f = 0; f < 34; f++) {
      if (f >= 6) {                                              // locked on frames 0-5, then the hand turns the part
        truth = turn(truth, [0.2, 1, 0.3].map((v) => v / Math.hypot(0.2, 1, 0.3)), (10 * Math.PI) / 180);
        truth[0][3] += 3;                                        // and drifts sideways 3 mm per frame
      }
      const img = renderTwin(twin, model, K, truth, 50 + f);
      const req = ctrl.nextRequest(true);
      const out = proc.process({ image: img, chroma: null, K, pose: req.pose, global: false, region: ctrl.currentState !== 'TRACKING_GOOD' });
      const upd = ctrl.update(out.result, f * 120);
      states.push(upd.state);
      if (f >= 6) {
        const e = poseError(upd.pose, truth);
        maxRot = Math.max(maxRot, e.rotDeg); maxTr = Math.max(maxTr, e.transMm);
      }
    }
    const lost = states.slice(6).filter((s) => s === 'NOT_TRACKED').length;
    console.log(`object turned 280 deg: not-tracked frames ${lost}/28, max error while moving ${maxRot.toFixed(2)} deg / ${maxTr.toFixed(2)} mm; states ${states.map((s) => s[0]).join('')}`);
    expect(states[5]).toBe('TRACKING_GOOD');
    expect(lost).toBe(0);
    expect(maxRot).toBeLessThan(2.0);
    expect(maxTr).toBeLessThan(3.0);
  }, 600_000);

  it('once superimposed, stays in place through occlusion and re-locks at once', () => {
    const proc = new FrameProcessor(model);
    const truth = poseFromViewpoint(40, 40, 280, T);
    const ctrl = new RegistrationController(truth, { guideTarget: T, globalInit: false });
    const log: string[] = [];
    let t = 0, lastGood: Mat4 | null = null, maxHeldErr = 0, relockFrames = -1;
    const step = (img: ReturnType<typeof renderTwin>) => {
      const req = ctrl.nextRequest(true);
      const out = proc.process({ image: img, chroma: null, K, pose: req.pose, global: false, region: ctrl.currentState !== 'TRACKING_GOOD' });
      t += 120;
      return ctrl.update(out.result, t);
    };
    for (let f = 0; f < 6; f++) { const u = step(renderTwin(twin, model, K, truth, f)); if (u.state === 'TRACKING_GOOD') lastGood = u.pose; }
    expect(ctrl.currentState).toBe('TRACKING_GOOD');
    // 1. partial occlusion: a hand covers about half of the part for 8 frames
    for (let f = 0; f < 8; f++) {
      const img = renderTwin(twin, model, K, truth, 20 + f);
      for (let y = 0; y < K.height; y++) for (let x = 0; x < 640; x++) img.data[y * K.width + x] = 150;
      const u = step(img);
      log.push(u.state[0]);
      if (u.state === 'NOT_TRACKED') expect(ctrl.holding).toBe(true);
    }
    // 2. part completely hidden for 20 frames (2.4 s): the twin must stay where it was, never jump to the guide
    const empty = renderTwin({ vertices: twin.vertices, faces: [] }, model, K, truth, 99);
    for (let f = 0; f < 20; f++) {
      const u = step(empty);
      log.push(u.state[0]);
      maxHeldErr = Math.max(maxHeldErr, poseError(u.pose, truth).transMm);
    }
    expect(ctrl.holding).toBe(true);
    // 3. part visible again where it was: re-locked without a new initialisation sequence
    for (let f = 0; f < 4 && relockFrames < 0; f++) {
      const u = step(renderTwin(twin, model, K, truth, 40 + f));
      log.push(u.state[0]);
      if (u.state === 'TRACKING_GOOD') relockFrames = f + 1;
    }
    console.log(`occlusion: states ${log.join('')}, twin moved at most ${maxHeldErr.toFixed(2)} mm while hidden, re-locked after ${relockFrames} frame(s)`);
    expect(maxHeldErr).toBeLessThan(2);
    expect(relockFrames).toBe(1);
    void lastGood;
  }, 600_000);
});
