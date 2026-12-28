import { describe, expect, it } from 'vitest';
import { cvWorldFromGl, intrinsicsFromProjection, rigidInverse } from './xrSession';
import { Mat4, poseMul, se3Exp } from './modelTracker';
import { RegistrationController } from './registration';

const close = (A: Mat4, B: Mat4, tol = 1e-6) => {
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) expect(Math.abs(A[i][j] - B[i][j])).toBeLessThan(tol);
};

describe('WebXR AR mode geometry', () => {
  it('converts the GL view matrix to an OpenCV camera pose in mm', () => {
    // identity GL camera at (0.1, 0.2, 0.3) m: OpenCV camera looks down -Z of the world, y down
    const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0.2, 0.3, 1];
    const W = cvWorldFromGl(m);
    close(W, [[1, 0, 0, 100], [0, -1, 0, 200], [0, 0, -1, 300], [0, 0, 0, 1]]);
  });

  it('recovers pinhole intrinsics from the projection matrix (top-left origin)', () => {
    const w = 1080, h = 1920, fx = 1400, fy = 1405, cx = 530, cy = 975;
    const p = new Array(16).fill(0);
    p[0] = (2 * fx) / w; p[5] = (2 * fy) / h; p[8] = 1 - (2 * cx) / w; p[9] = (2 * cy) / h - 1; p[11] = -1;
    const K = intrinsicsFromProjection(p, w, h);
    expect(K.fx).toBeCloseTo(fx, 6); expect(K.fy).toBeCloseTo(fy, 6);
    expect(K.cx).toBeCloseTo(cx, 6); expect(K.cy).toBeCloseTo(cy, 6);
  });

  it('a part registered once stays on the part while the phone moves (room anchoring)', () => {
    const Wobj = se3Exp([0.3, -0.2, 0.5, 20, -10, 5]);                  // part in the room
    const Wc1 = se3Exp([0.1, 0.2, -0.1, 0, 0, -300]);                  // phone pose when the lock happened
    const Wc2 = se3Exp([-0.4, 0.5, 0.2, 150, 80, -260]);               // phone moved and turned
    const P1 = poseMul(rigidInverse(Wc1), Wobj);                       // tracker result at the lock
    const world = poseMul(Wc1, P1);
    close(poseMul(rigidInverse(Wc2), world), poseMul(rigidInverse(Wc2), Wobj), 1e-6);
    close(poseMul(rigidInverse(Wc1), Wc1), [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], 1e-9);
  });

  it('the controller moves a held twin with the full camera motion', () => {
    const Wobj = se3Exp([0.2, 0.1, -0.3, 0, 0, 0]);
    const Wc1 = se3Exp([0, 0, 0, 0, 0, -250]);
    const Wc2 = se3Exp([0.3, -0.2, 0.1, 60, -40, -220]);
    const P1 = poseMul(rigidInverse(Wc1), Wobj);
    const ctrl = new RegistrationController(P1);
    const anyCtrl = ctrl as unknown as { held: Mat4 | null };
    anyCtrl.held = P1;
    ctrl.applyCameraMotion(poseMul(rigidInverse(Wc2), Wc1));
    close(anyCtrl.held!, poseMul(rigidInverse(Wc2), Wobj), 1e-6);
  });
});
