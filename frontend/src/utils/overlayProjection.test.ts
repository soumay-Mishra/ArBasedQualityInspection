// Engineering guide V2, section 02 "known-point comparison": f = 1000 px, principal point (320, 240), clip 500 mm
// forward with no rotation; the clip point (10, 5, 0) mm must land on raw pixel (340, 250). The overlay renderer
// (three.js camera from applyCalibratedProjection) must reproduce it, also through the preview crop of a viewport
// with another aspect ratio (object-cover).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { applyCalibratedProjection, coverWindow, projectToViewport } from './cameraCalibration';
import type { CalibratedIntrinsics } from '../types';

const K = { fx: 1000, fy: 1000, cx: 320, cy: 240, width: 640, height: 480, metrologyGrade: 'SCREENING', source: 'AUTO_REFINED' } as unknown as CalibratedIntrinsics;
// part -> camera (OpenCV: x right, y down, z forward), mm
const camPoint = (p: [number, number, number]) => [p[0], p[1], p[2] + 500];

describe('overlay projection reference (guide V2 section 02)', () => {
  it('raw image: (10, 5, 0) at 500 mm projects to (340, 250)', () => {
    const [x, y, z] = camPoint([10, 5, 0]);
    expect(K.fx * x / z + K.cx).toBeCloseTo(340, 6);
    expect(K.fy * y / z + K.cy).toBeCloseTo(250, 6);
  });
  for (const [vw, vh] of [[640, 480], [480, 480], [360, 800]]) {
    it(`renderer matches through the preview crop (${vw}x${vh} viewport)`, () => {
      const cam = new THREE.PerspectiveCamera();
      applyCalibratedProjection(cam, K, vw, vh, 1, 100000);
      const [x, y, z] = camPoint([10, 5, 0]);
      // OpenCV -> three.js camera axes (y up, looking down -z), as the overlay's pose conversion does
      const px = projectToViewport(cam, new THREE.Vector3(x, -y, -z), vw, vh);
      const win = coverWindow(K.width, K.height, vw, vh);
      expect(px.x).toBeCloseTo((340 - win.x) * win.scale, 3);
      expect(px.y).toBeCloseTo((250 - win.y) * win.scale, 3);
    });
  }
});
