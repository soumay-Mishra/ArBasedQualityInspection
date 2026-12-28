import { describe, expect, it } from 'vitest';
import { createCaptureGate, firstBank, projectPoints } from './gates';

describe('VisionInspect Guide v2 gates & projection', () => {
  it('enforces epoch, monotonic seq, freshness, and required streak', () => {
    const g = createCaptureGate(1, 250, 2);
    expect(g.push({ epoch: 0, seq: 1, t: 100, valid: true }, 110)).toBe('IGNORE');
    expect(g.push({ epoch: 1, seq: 1, t: 100, valid: true }, 120)).toBe('VERIFY');
    expect(g.push({ epoch: 1, seq: 1, t: 100, valid: true }, 130)).toBe('IGNORE'); // repeated seq
    expect(g.push({ epoch: 1, seq: 2, t: 150, valid: true }, 180)).toBe('READY');
    expect(g.ready(200)).toBe(true);
    expect(g.ready(500)).toBe(false); // expired
    expect(g.push({ epoch: 1, seq: 3, t: 510, valid: false }, 520)).toBe('BLOCK');
  });

  it('firstBank returns valid local cache immediately even if server stalls', async () => {
    const winner = await firstBank(
      [
        async () => ({ id: 'local-cache', ok: true }),
        (signal) => new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve(null));
        })
      ],
      (b) => b.ok,
      500,
      async () => ({ id: 'fallback', ok: true })
    );
    expect(winner.id).toBe('local-cache');
  });

  it('matches Python project() known-point reference (10,5,0) -> (340,250)', () => {
    const K = { fx: 1000, fy: 1000, cx: 320, cy: 240 };
    const T = [
      [1, 0, 0, 0],
      [0, 1, 0, 0],
      [0, 0, 1, 500],
      [0, 0, 0, 1]
    ];
    const [uv] = projectPoints(K, T, [[10, 5, 0]]);
    expect(uv[0]).toBeCloseTo(340, 5);
    expect(uv[1]).toBeCloseTo(250, 5);
  });

  it('rejects stale gap, future timestamps, and non-advancing exposures (T01)', () => {
    const g = createCaptureGate(1, 100, 2);
    expect(g.push({ epoch: 1, seq: 1, t: 0, valid: true }, 50)).toBe('VERIFY');
    // 1000 ms gap resets streak -> VERIFY (not READY)
    expect(g.push({ epoch: 1, seq: 2, t: 1000, valid: true }, 1020)).toBe('VERIFY');
    // Future timestamps -> BLOCK
    expect(g.push({ epoch: 1, seq: 3, t: 1500, valid: true }, 1200)).toBe('BLOCK');
    // Non-advancing exposure timestamp -> BLOCK
    expect(g.push({ epoch: 1, seq: 4, t: 1600, valid: true }, 1610)).toBe('VERIFY');
    expect(g.push({ epoch: 1, seq: 5, t: 1600, valid: true }, 1620)).toBe('BLOCK');
  });

  it('firstBank times out unresponsive loader and rejects invalid fallback (T03)', async () => {
    const start = performance.now();
    const winner = await firstBank(
      [
        async () => null,
        () => new Promise<null>(() => { /* never settles or listens to abort */ }),
      ],
      (b: { id: string; ok: boolean }) => b.ok,
      30,
      async () => ({ id: 'local-build', ok: true })
    );
    expect(winner.id).toBe('local-build');
    expect(performance.now() - start).toBeLessThan(150);

    await expect(
      firstBank(
        [async () => null],
        (b: { id: string; ok: boolean }) => b.ok,
        30,
        async () => ({ id: 'broken', ok: false })
      )
    ).rejects.toThrow();
  });
});
