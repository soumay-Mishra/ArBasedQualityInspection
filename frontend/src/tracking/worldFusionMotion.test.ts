import { describe, it, expect } from 'vitest';
import { WorldPoseFuser } from './worldFusion';
type M = number[][];
const rotZ = (deg: number, t: number[]): M => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[c, -s, 0, t[0]], [s, c, 0, t[1]], [0, 0, 1, t[2]], [0, 0, 0, 1]]; };
const cam: M = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
const ang = (A: M, B: M) => Math.acos(Math.min(1, ((A[0][0] * B[0][0] + A[1][0] * B[1][0] + A[0][1] * B[0][1] + A[1][1] * B[1][1] + 1) - 1) / 2)) * 180 / Math.PI;
const o = { sigmaAcrossMm: 1, sigmaAlongMm: 10 };
describe('world fusion follows a moved part', () => {
  it('rotated part (revolution): fused pose follows within 2 views', () => {
    const f = new WorldPoseFuser();
    for (let i = 0; i < 10; i++) f.add(rotZ(0, [0, 0, 300]) as never, cam as never, o);
    let out: M = [];
    for (let i = 0; i < 3; i++) out = f.add(rotZ(40, [0, 0, 300]) as never, cam as never, o) as unknown as M;
    expect(ang(out, rotZ(40, [0, 0, 300]))).toBeLessThan(2);
  });
  it('moved part (to and fro): fused position follows within 3 views', () => {
    const f = new WorldPoseFuser();
    for (let i = 0; i < 10; i++) f.add(rotZ(0, [0, 0, 300]) as never, cam as never, o);
    let out: M = [];
    for (let i = 0; i < 3; i++) out = f.add(rotZ(0, [60, 0, 300]) as never, cam as never, o) as unknown as M;
    expect(Math.abs(out[0][3] - 60)).toBeLessThan(3);
  });
  it('static part with small noise stays fused (no reset)', () => {
    const f = new WorldPoseFuser();
    let out: M = [];
    for (let i = 0; i < 20; i++) out = f.add(rotZ(i % 2 ? 2 : -2, [i % 2 ? 0.5 : -0.5, 0, 300]) as never, cam as never, o) as unknown as M;
    expect(Math.abs(out[0][3])).toBeLessThan(0.5);
  });
});

import { vioJump } from './worldFusion';
describe('vioJump', () => {
  const I = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] as Mat4;
  const at = (x: number, deg: number) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return [[c, -s, 0, x], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] as Mat4; };
  it('normal hand motion between display frames is not a jump', () => { expect(vioJump(I, at(15, 3), 33)).toBe(false); });
  it('field relocalisation jump (303 mm, 49 deg in 0.3 s) is a jump', () => { expect(vioJump(I, at(303, 49), 300)).toBe(true); });
  it('a 120 mm snap within one display frame is a jump', () => { expect(vioJump(I, at(120, 0), 33)).toBe(true); });
});
