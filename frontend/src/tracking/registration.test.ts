import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GrayImage, Intrinsics, Mat4, TrackingModel, poseError, poseFromViewpoint, poseMul, se3Exp, trackFrame } from './modelTracker';
import { RegistrationController } from './registration';
import { GlobalSearcher } from './globalSearch';
import { renderTwin } from './testing/renderTwin';

const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
const model = new TrackingModel(twin.vertices, twin.faces);
const K: Intrinsics = { fx: 506, fy: 506, cx: 326, cy: 174.5, width: 640, height: 360 };
const TARGET: [number, number, number] = [54.6, 34, -7];
const truth = poseFromViewpoint(35, 48, 330, TARGET);
const scene = renderTwin(twin, model, K, truth);
const empty: GrayImage = { data: new Float32Array(K.width * K.height).fill(60), width: K.width, height: K.height };

function offset(pose: Mat4, rot: number[], trans: number[]): Mat4 {
  const c = [0, 1, 2].map((i) => pose[i][0] * TARGET[0] + pose[i][1] * TARGET[1] + pose[i][2] * TARGET[2] + pose[i][3]);
  const toC: Mat4 = [[1, 0, 0, -c[0]], [0, 1, 0, -c[1]], [0, 0, 1, -c[2]], [0, 0, 0, 1]];
  const back: Mat4 = [[1, 0, 0, c[0] + trans[0]], [0, 1, 0, c[1] + trans[1]], [0, 0, 1, c[2] + trans[2]], [0, 0, 0, 1]];
  return poseMul(back, poseMul(se3Exp([0, 0, 0, ...rot]), poseMul(toC, pose)));
}

function run(ctrl: RegistrationController, img: GrayImage, frames: number, t0 = 0, dt = 66) {
  let last = null as ReturnType<RegistrationController['update']> | null;
  let lockedAt = -1;
  for (let f = 0; f < frames; f++) {
    const r = trackFrame(model, img, K, ctrl.nextStartPose());
    last = ctrl.update(r, t0 + f * dt);
    if (last.justLocked && lockedAt < 0) lockedAt = f;
  }
  return { last: last!, lockedAt };
}

describe('registration state machine', () => {
  it('locks onto the part from a roughly aligned guide (6 deg, 10 mm off) and reports the true pose', () => {
    const guide = offset(truth, [0.06, -0.07, 0.05], [8, -6, 0]);
    const ctrl = new RegistrationController(guide, { guideTarget: TARGET });
    const { last, lockedAt } = run(ctrl, scene, 12);
    expect(last.state).toBe('TRACKING_GOOD');
    expect(lockedAt).toBeGreaterThanOrEqual(2);   // needs >= 3 consecutive consistent frames (guide-aligned lock)
    expect(lockedAt).toBeLessThanOrEqual(10);
    const e = poseError(last.pose, truth);
    expect(e.rotDeg).toBeLessThan(0.6);
    expect(e.transMm).toBeLessThan(2.0);
  });

  it('never locks on an empty scene and keeps showing the guide pose', () => {
    const ctrl = new RegistrationController(truth, { guideTarget: TARGET });
    const { last } = run(ctrl, empty, 15);
    expect(last.state).toBe('NOT_TRACKED');
    expect(poseError(last.pose, truth).rotDeg).toBeLessThan(1e-4);
  });

  it('degrades and falls back to the guide when the part leaves the view', () => {
    const ctrl = new RegistrationController(offset(truth, [0.03, 0.02, 0], [3, 2, 0]), { guideTarget: TARGET });
    run(ctrl, scene, 10);
    expect(ctrl.currentState).toBe('TRACKING_GOOD');
    const r1 = run(ctrl, empty, 2, 10_000);
    expect(r1.last.state).toBe('DEGRADED');
    // lock hysteresis: a lock is held through brief trouble (< 1.2 s and 6 bad frames), then dropped
    const r2 = run(ctrl, empty, 12, 10_200);
    expect(r2.last.state).toBe('DEGRADED');
    const r3 = run(ctrl, empty, 6, 11_100);
    expect(r3.last.state).toBe('NOT_TRACKED');
  });

  it('respects the matching threshold', () => {
    const ctrl = new RegistrationController(truth, { guideTarget: TARGET, matchingThreshold: 0.8 });
    ctrl.setThreshold(0.95);   // clamped to the Twyn range 0.40..0.80
    expect(ctrl.config.matchingThreshold).toBe(0.8);
  });

  it('locks without matching the guide: global auto-initialization from an unrelated viewpoint', () => {
    const far = poseFromViewpoint(215, 70, 290, TARGET, 15);
    far[0][3] += 30; far[1][3] -= 15;
    const img = renderTwin(twin, model, K, far, 4);
    const ctrl = new RegistrationController(truth, { guideTarget: TARGET });   // guide is ~150 deg away
    const searcher = new GlobalSearcher(model, { target: TARGET, distanceMm: 330 });
    let lockedAt = -1, globals = 0;
    let last = null as ReturnType<RegistrationController['update']> | null;
    for (let f = 0; f < 30 && lockedAt < 0; f++) {
      const req = ctrl.nextRequest();
      if (req.global) globals++;
      const r = (req.global ? searcher.search(img, K) : null) ?? trackFrame(model, img, K, req.pose);
      last = ctrl.update(r, f * 66);
      if (last.justLocked) lockedAt = f;
    }
    console.log(`GLOBAL LOCK at frame ${lockedAt} after ${globals} global search(es)`);
    expect(last!.state).toBe('TRACKING_GOOD');
    expect(lockedAt).toBeLessThanOrEqual(20);
    const e = poseError(last!.pose, far);
    expect(e.rotDeg).toBeLessThan(1.0);
    expect(e.transMm).toBeLessThan(3.0);
  }, 120000);

  it('with global init disabled, a far guide never locks', () => {
    const far = poseFromViewpoint(215, 70, 290, TARGET, 15);
    const img = renderTwin(twin, model, K, far, 4);
    const ctrl = new RegistrationController(truth, { guideTarget: TARGET, globalInit: false });
    for (let f = 0; f < 15; f++) {
      const req = ctrl.nextRequest();
      expect(req.global).toBe(false);
      ctrl.update(trackFrame(model, img, K, req.pose), f * 66);
    }
    expect(ctrl.currentState).toBe('NOT_TRACKED');
  }, 120000);
});
