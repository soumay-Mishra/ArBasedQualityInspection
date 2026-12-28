import { describe, expect, it } from 'vitest';
import { Mat4, poseError, poseFromViewpoint } from './modelTracker';
import { PoseFilter, modePose } from './poseFilter';

const T: [number, number, number] = [54.6, 34, -7];

// deterministic Gaussian noise
let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

function truthAt(k: number): Mat4 {
  // slow hand-held orbit: 10 deg/s azimuth, small elevation sway, 300 mm
  return poseFromViewpoint(35 + 0.33 * k, 45 + 3 * Math.sin(k / 20), 300, T);
}

function noisy(P: Mat4, degSigma: number, mmSigma: number): Mat4 {
  const ax = [gauss(), gauss(), gauss()];
  const n = Math.hypot(...ax) || 1;
  const th = (degSigma * Math.PI / 180) * gauss();
  const [x, y, z] = ax.map((a) => a / n);
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  const R = [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
  const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out[i][j] = R[i][0] * P[0][j] + R[i][1] * P[1][j] + R[i][2] * P[2][j];
    out[i][3] = P[i][3] + mmSigma * gauss();
  }
  return out;
}

describe('6-DoF pose filter (error-state EKF)', () => {
  it('reduces jitter on a moving pose without lagging behind it', () => {
    const f = new PoseFilter();
    let rawRot = 0, filtRot = 0, rawT = 0, filtT = 0, n = 0;
    for (let k = 0; k < 300; k++) {
      const truth = truthAt(k);
      const meas = noisy(truth, 0.4, 0.8);
      const est = f.update(meas, k * 33, 1);
      if (k > 30) {
        const er = poseError(meas, truth), ef = poseError(est, truth);
        rawRot += er.rotDeg; filtRot += ef.rotDeg; rawT += er.transMm; filtT += ef.transMm; n++;
      }
    }
    console.log(`FILTER mean rot error raw ${(rawRot / n).toFixed(3)} -> ${(filtRot / n).toFixed(3)} deg, trans raw ${(rawT / n).toFixed(3)} -> ${(filtT / n).toFixed(3)} mm`);
    expect(filtRot / n).toBeLessThan(0.75 * rawRot / n);
    expect(filtT / n).toBeLessThan(0.75 * rawT / n);
  });

  it('rejects a single implausible jump and re-initialises on sustained motion', () => {
    const f = new PoseFilter();
    for (let k = 0; k < 20; k++) f.update(truthAt(k), k * 33);
    const jump = poseFromViewpoint(200, 10, 300, T);
    const afterOne = f.update(jump, 20 * 33);
    expect(poseError(afterOne, truthAt(20)).rotDeg).toBeLessThan(2);       // outlier ignored
    f.update(jump, 21 * 33);
    const afterThree = f.update(jump, 22 * 33);
    expect(poseError(afterThree, jump).rotDeg).toBeLessThan(1e-6);          // accepted as real motion
  });

  it('angle lock keeps the orientation and follows translation; freeze keeps everything', () => {
    const a = truthAt(0), b = truthAt(60);
    const locked = modePose('ANGLE_LOCK', b, a);
    expect(poseError(locked, a).rotDeg).toBeLessThan(1e-9);
    expect([0, 1, 2].map((i) => locked[i][3])).toEqual([0, 1, 2].map((i) => b[i][3]));
    expect(modePose('FREEZE', b, a)).toBe(a);
    expect(modePose('FREE', b, a)).toBe(b);
  });
});
