// Automatic focal-length refinement (no calibration target): the tracker starts with a focal length 10 % wrong,
// FocalRefiner + FrameProcessor.probeFocal must bring it back to within a few percent, for the ERC clip and for a
// generic box twin (a book).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Intrinsics, Mat4, TrackingModel, poseFromViewpoint, trackFrame } from '../tracking/modelTracker';
import { FrameProcessor } from '../tracking/frameProcessor';
import { renderTwin } from '../tracking/testing/renderTwin';
import { FocalRefiner } from './autoCalibration';

const TRUE_F = 900;
const Ktrue: Intrinsics = { fx: TRUE_F, fy: TRUE_F, cx: 640, cy: 360, width: 1280, height: 720 };

function boxTwin(l: number, h: number, d: number) {
  const v: number[][] = [];
  for (const x of [-l / 2, l / 2]) for (const y of [0, h]) for (const z of [-d / 2, d / 2]) v.push([x, y, z]);
  const q = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
  const f: number[][] = [];
  for (const [a, b, c, e] of q) f.push([a, b, c], [a, c, e]);
  return { vertices: v, faces: f };
}

function refine(twin: { vertices: number[][]; faces: number[][] }, target: [number, number, number], dist: number): number {
  const model = new TrackingModel(twin.vertices, twin.faces);
  const proc = new FrameProcessor(model);
  const refiner = new FocalRefiner();
  let f = TRUE_F * 1.1;                                     // FOV prior 10 % off
  for (let k = 0; k < 40 && !refiner.done; k++) {
    const truth = poseFromViewpoint((k * 47) % 360, 20 + ((k * 13) % 45), dist * (0.8 + 0.1 * (k % 4)), target);
    const img = renderTwin(twin as never, model, Ktrue, truth, 7 + k);
    const K: Intrinsics = { ...Ktrue, fx: f, fy: f };
    const start = truth.map((r) => r.slice()) as Mat4;
    for (let i = 0; i < 3; i++) start[i][3] *= f / TRUE_F;   // where the tracker settles with the wrong focal length
    const r = trackFrame(model, img, K, start);
    const p = proc.probeFocal(img, K, r, refiner.scales);
    const corr = refiner.add(p);
    if (corr) f *= corr;
  }
  return f / TRUE_F;
}

describe('automatic focal refinement', () => {
  it('recovers a 10 % focal error on the ERC clip', () => {
    const twin = JSON.parse(readFileSync(resolve(__dirname, '../../../backend/storage/twins/ERC-SOLIDWORKS-ECLIP/tracking_model.json'), 'utf-8'));
    const ratio = refine(twin, [54.6, 34, -7], 260);
    console.log(`ERC: final focal / true = ${ratio.toFixed(3)}`);
    expect(Math.abs(ratio - 1)).toBeLessThan(0.04);
  }, 600_000);

  it('recovers a 10 % focal error on a generic box twin (book 210 x 30 x 148 mm)', () => {
    const ratio = refine(boxTwin(210, 30, 148), [0, 15, 0], 420);
    console.log(`Box: final focal / true = ${ratio.toFixed(3)}`);
    expect(Math.abs(ratio - 1)).toBeLessThan(0.04);
  }, 600_000);
});
