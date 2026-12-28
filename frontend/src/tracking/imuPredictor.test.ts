import { describe, expect, it } from 'vitest';
import { ImuPredictor, cameraRotation, deviceRotation, mat3Mul, mat3T } from './imuPredictor';
import { RegistrationController } from './registration';
import { Mat4 } from './modelTracker';

const project = (P: Mat4, x: number[]) => {
  const c = [0, 1, 2].map((i) => P[i][0] * x[0] + P[i][1] * x[1] + P[i][2] * x[2] + P[i][3]);
  return [c[0] / c[2], c[1] / c[2]];
};

describe('device-motion anchoring', () => {
  it('back camera looks along -z of a phone lying flat (portrait): optical axis points down', () => {
    const Rwc = cameraRotation(deviceRotation(0, 0, 0), 0);
    expect(Rwc[2][2]).toBeCloseTo(-1);          // camera z (forward) = world down
  });

  it('landscape: image right is the top of the phone turned left', () => {
    const Rwc = cameraRotation(deviceRotation(0, 0, 0), 90);
    // camera x expressed in device = -y_device (device top points left when turned CCW)
    expect(Rwc[1][0]).toBeCloseTo(-1);
  });

  it('a held pose stays on a static part while the phone turns', () => {
    const imu = new ImuPredictor();
    const R0 = cameraRotation(deviceRotation(10, 70, 5), 0);
    const R1 = cameraRotation(deviceRotation(25, 62, -4), 0);
    // part 300 mm in front of the camera at t0
    const P0: Mat4 = [[1, 0, 0, 10], [0, 1, 0, -5], [0, 0, 1, 300], [0, 0, 0, 1]];
    // ground truth at t1: X_c1 = R1^T R0 X_c0 (camera only rotated)
    const D = mat3Mul(mat3T(R1), R0);
    const truth: Mat4 = [0, 1, 2].map((i) => [0, 1, 2, 3].map((j) => D[i][0] * P0[0][j] + D[i][1] * P0[1][j] + D[i][2] * P0[2][j])) as Mat4;
    truth.push([0, 0, 0, 1]);
    imu.feed(R0); expect(imu.delta()).toBeNull();
    imu.feed(R1);
    const ctrl = new RegistrationController(P0);
    const good = { pose: P0, inlierRatio: 0.9, rmsPx: 0.5, rmsMm: 0.3, coverage: 0.9, region: 0.9, silIoU: 0.9, samples: [], converged: true };
    for (let k = 0; k < 6; k++) ctrl.update(good, k * 50);
    expect(ctrl.currentState).toBe('TRACKING_GOOD');
    ctrl.applyCameraRotation(imu.delta()!);
    const p = ctrl.predictedPose();
    const a = project(p, [0, 0, 0]), b = project(truth, [0, 0, 0]);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1]) * 1000).toBeLessThan(0.5);   // < 0.5 px at f = 1000
  });

  it('self-check: uses the sensor only when it agrees with the tracker (direct / inverted / off)', () => {
    const rot = (a: number, b: number, g: number) => cameraRotation(deviceRotation(a, b, g), 0);
    const P0 = mat3T(rot(0, 80, 0));                       // some part orientation (camera <- part)
    for (const [kind, expectMode] of [['direct', 'direct'], ['inverse', 'inverse'], ['junk', 'off']] as const) {
      const imu = new ImuPredictor();
      let Rc = rot(0, 80, 0), Rprev = P0;
      for (let k = 1; k <= 4; k++) {
        const Rn = rot(-6 * k, 80 + 2 * k, k);
        const D = mat3Mul(mat3T(Rn), Rc);                  // true camera delta
        const Rnow = mat3Mul(D, Rprev);                      // static part seen by the turning camera
        const reported = kind === 'direct' ? D : kind === 'inverse' ? mat3T(D) : rot(40 * k, 10, 70);
        imu.vote(Rprev, Rnow, reported);
        Rc = Rn; Rprev = Rnow;
      }
      expect(imu.mode).toBe(expectMode);
    }
  });

  it('latency compensation: since() gives the validated rotation from a captured orientation to now', () => {
    const imu = new ImuPredictor();
    const R0 = cameraRotation(deviceRotation(0, 80, 0), 0), R1 = cameraRotation(deviceRotation(-8, 82, 1), 0);
    imu.feed(R1);
    expect(imu.since(R0)).toBeNull();                       // not validated yet: never applied
    imu.mode = 'direct';
    const D = imu.since(R0)!, truth = mat3Mul(mat3T(R1), R0);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(D[i][j]).toBeCloseTo(truth[i][j], 9);
  });
});
