import { describe, expect, it } from 'vitest';
import { portraitFromSensor } from './nativeAr';
import { cvWorldFromGl, rigidInverse } from './xrSession';
import { Mat4, poseMul, se3Exp } from './modelTracker';

const project = (T: Mat4, K: { fx: number; fy: number; cx: number; cy: number }, X: number[]) => {
  const c = [0, 1, 2].map((i) => T[i][0] * X[0] + T[i][1] * X[1] + T[i][2] * X[2] + T[i][3]);
  return [K.fx * c[0] / c[2] + K.cx, K.fy * c[1] / c[2] + K.cy];
};

describe('iPhone ARKit bridge geometry', () => {
  it('maps the landscape sensor camera to the upright portrait image exactly', () => {
    const G = se3Exp([0.12, -0.05, 0.3, 0.2, -0.4, 0.1]);     // some ARKit camera.transform (metres)
    const T = [0, 1, 2, 3].flatMap((j) => [0, 1, 2, 3].map((i) => G[i][j]));   // column-major
    const n = { T, K: { fx: 1450, fy: 1452, cx: 955, cy: 722 }, W: 1920, H: 1440 };
    const sensorCamFromWorld = rigidInverse(cvWorldFromGl(T));
    const p = portraitFromSensor(n);
    const portCamFromWorld = rigidInverse(p.worldFromCam);
    // world point 300 mm in front of the camera
    const X = poseMul(cvWorldFromGl(T), [[1, 0, 0, 20], [0, 1, 0, -15], [0, 0, 1, 300], [0, 0, 0, 1]]).map((r) => r[3]);
    const [u, v] = project(sensorCamFromWorld, n.K, X);
    const [u2, v2] = project(portCamFromWorld, p.K, X);
    expect(u2).toBeCloseTo(n.H - v, 6);
    expect(v2).toBeCloseTo(u, 6);
    expect(p.K.width).toBe(1440); expect(p.K.height).toBe(1920);
  });
});

describe('portraitDepth', () => {
  it('rotates the sensor depth grid upright like the camera frame', async () => {
    const { portraitDepth } = await import('./nativeAr');
    // sensor grid 3 x 2: values = 100 * (y * 3 + x + 1)
    const vals = [100, 200, 300, 400, 500, 600];
    const b = new Uint8Array(12);
    vals.forEach((v, i) => { b[2 * i] = v & 255; b[2 * i + 1] = v >> 8; });
    const d = portraitDepth({ w: 3, h: 2, mm: btoa(String.fromCharCode(...b)) });
    expect([d.width, d.height]).toEqual([2, 3]);
    // sensor (x, y) -> portrait (h - 1 - y, x): sensor (0,0)=100 -> (1,0); sensor (0,1)=400 -> (0,0); sensor (2,1)=600 -> (0,2)
    expect(d.data[0 * 2 + 1]).toBe(100);
    expect(d.data[0 * 2 + 0]).toBe(400);
    expect(d.data[2 * 2 + 0]).toBe(600);
  });
});

import { portraitFromSensor as upright } from './nativeAr';
import { cvWorldFromGl } from './xrSession';
describe('any display rotation (Android auto-rotate)', () => {
  it('rotated pose + intrinsics project a point to the rotated pixel (0/90/180/270)', () => {
    const T = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.01, 0.02, 0.3, 1];   // GL camera, column-major, metres
    const n = { T, K: { fx: 900, fy: 905, cx: 650, cy: 355 }, W: 1280, H: 720 };
    const P = [40, -25, -320];                                            // world point (mm) in front of the camera
    const Ws = cvWorldFromGl(T);
    const proj = (W: number[][], K: { fx: number; fy: number; cx: number; cy: number }) => {
      // camera point = R^T (P - t)
      const d = [P[0] - W[0][3], P[1] - W[1][3], P[2] - W[2][3]];
      const c = [0, 1, 2].map((j) => W[0][j] * d[0] + W[1][j] * d[1] + W[2][j] * d[2]);
      return [K.fx * c[0] / c[2] + K.cx, K.fy * c[1] / c[2] + K.cy];
    };
    const [u, v] = proj(Ws, n.K);
    const expect4: Record<number, number[]> = { 0: [u, v], 90: [n.H - v, u], 180: [n.W - u, n.H - v], 270: [v, n.W - u] };
    for (const rot of [0, 90, 180, 270]) {
      const { worldFromCam, K } = upright({ ...n, rot });
      const [a, b] = proj(worldFromCam, K);
      expect(Math.abs(a - expect4[rot][0])).toBeLessThan(1e-6);
      expect(Math.abs(b - expect4[rot][1])).toBeLessThan(1e-6);
    }
  });
});
