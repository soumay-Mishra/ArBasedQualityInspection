import { describe, expect, it } from 'vitest';
import { WorldPoseFuser } from './worldFusion';
import { Mat4, poseMul, se3Exp } from './modelTracker';
import { rigidInverse } from './xrSession';

// camera looking at the origin from azimuth a (rad), 250 mm away (OpenCV camera: z towards the part)
function camAt(a: number): Mat4 {
  const c = [250 * Math.sin(a), 0, -250 * Math.cos(a)];
  const z = [-c[0] / 250, 0, -c[2] / 250], y = [0, 1, 0], x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
  return [[x[0], y[0], z[0], c[0]], [x[1], y[1], z[1], c[1]], [x[2], y[2], z[2], c[2]], [0, 0, 0, 1]];
}
const trueObj = se3Exp([0, 0, 0, 0.1, 0.2, -0.05]);
// monocular estimate: precise across the image, 4 % too far along the viewing ray
function observe(cam: Mat4): Mat4 {
  const P = poseMul(rigidInverse(cam), trueObj);
  P[2][3] *= 1.04;
  return poseMul(cam, P);
}
const err = (A: Mat4) => Math.hypot(A[0][3] - trueObj[0][3], A[1][3] - trueObj[1][3], A[2][3] - trueObj[2][3]);

describe('multi-view fusion of the part pose in the room', () => {
  it('a single view keeps its depth error; views from other angles remove it (no gap from the side)', () => {
    const f = new WorldPoseFuser();
    const o = { sigmaAcrossMm: 0.8, sigmaAlongMm: 8 };
    const one = f.add(observe(camAt(0)), camAt(0), o);
    expect(err(one)).toBeGreaterThan(8);                       // 4 % of 250 mm
    let fused = one;
    for (const a of [0.3, 0.6, 0.9, 1.2]) fused = f.add(observe(camAt(a)), camAt(a), o);
    expect(err(fused)).toBeLessThan(3);
  });

  it('restarts at the new place when the part is moved', () => {
    const f = new WorldPoseFuser();
    const o = { sigmaAcrossMm: 0.8, sigmaAlongMm: 8 };
    for (const a of [0, 0.4, 0.8]) f.add(observe(camAt(a)), camAt(a), o);
    const moved = poseMul(se3Exp([60, 0, 20, 0, 0, 0]), trueObj);
    let p: Mat4 = moved;
    for (let k = 0; k < 3; k++) { const P = poseMul(rigidInverse(camAt(0.8)), moved); p = f.add(poseMul(camAt(0.8), P), camAt(0.8), o); }
    expect(Math.hypot(p[0][3] - moved[0][3], p[1][3] - moved[1][3], p[2][3] - moved[2][3])).toBeLessThan(2);
  });
});
