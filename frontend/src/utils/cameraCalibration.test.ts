import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  CalibratedIntrinsics,
  applyCalibratedProjection,
  assumedIntrinsics,
  coverWindow,
  projectToViewport,
  scaleIntrinsics
} from './cameraCalibration';

const K: CalibratedIntrinsics = {
  fx: 1012, fy: 1000, cx: 652, cy: 349, width: 1280, height: 720,
  metrologyGrade: 'CALIBRATED', source: 'CHARUCO'
};

/** Ground truth: OpenCV pinhole (X right, Y down, Z forward) + CSS object-cover display. */
function truthPixel(Kc: CalibratedIntrinsics, P: [number, number, number], vpW: number, vpH: number) {
  const u = Kc.cx + (Kc.fx * P[0]) / P[2];
  const v = Kc.cy + (Kc.fy * P[1]) / P[2];
  const win = coverWindow(Kc.width, Kc.height, vpW, vpH);
  return { x: (u - win.x) * win.scale, y: (v - win.y) * win.scale };
}

describe('applyCalibratedProjection', () => {
  const points: [number, number, number][] = [
    [0, 0, 300], [40, -25, 280], [-60, 30, 350], [12.5, 18, 250], [-30, -40, 420]
  ];
  const viewports: [number, number][] = [[390, 844], [1280, 800], [2048, 1536], [800, 450]];

  for (const [vpW, vpH] of viewports) {
    it(`matches the real camera + cover crop on a ${vpW}x${vpH} viewport`, () => {
      const cam = new THREE.PerspectiveCamera();
      applyCalibratedProjection(cam, K, vpW, vpH);
      for (const P of points) {
        const truth = truthPixel(K, P, vpW, vpH);
        // OpenCV camera point -> three.js camera point (Y up, looking down -Z)
        const got = projectToViewport(cam, new THREE.Vector3(P[0], -P[1], -P[2]), vpW, vpH);
        expect(got.x).toBeCloseTo(truth.x, 6);
        expect(got.y).toBeCloseTo(truth.y, 6);
      }
    });
  }
});

describe('intrinsics helpers', () => {
  it('scales intrinsics with the stream resolution', () => {
    const half = scaleIntrinsics(K, 640, 360);
    expect(half.fx).toBeCloseTo(506);
    expect(half.cy).toBeCloseTo(174.5);
  });

  it('marks assumed intrinsics as screening only', () => {
    const a = assumedIntrinsics(1280, 720);
    expect(a.metrologyGrade).toBe('SCREENING');
    expect(a.source).toBe('ASSUMED_FOV');
    expect(a.cx).toBe(640);
  });
});
