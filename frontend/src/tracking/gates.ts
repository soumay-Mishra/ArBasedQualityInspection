/**
 * Live Capture Eligibility Gate, Startup Bank Selector & Reference Projection
 * (VisionInspect_Engineering_Guide_v2.pdf, Sections 02 & 03).
 */

export type GateAction = 'IGNORE' | 'BLOCK' | 'VERIFY' | 'READY';

export interface GateSample {
  epoch: number;
  seq: number;
  t: number;
  valid: boolean;
}

export interface CaptureGate {
  push(sample: GateSample, nowMs: number): GateAction;
  ready(nowMs: number): boolean;
}

export function createCaptureGate(epoch: number, ageMs: number, requiredFrames: number): CaptureGate {
  if (!(Number.isFinite(ageMs) && ageMs > 0 && Number.isSafeInteger(requiredFrames) && requiredFrames > 0)) {
    throw new Error('Invalid capture gate configuration');
  }
  let lastSeq = -1;
  let lastValidT = -Infinity;
  let streak = 0;

  function ready(nowMs: number): boolean {
    if (!Number.isFinite(nowMs) || nowMs < lastValidT || nowMs - lastValidT > ageMs) {
      streak = 0;
    }
    return streak >= requiredFrames;
  }

  return {
    push(sample: GateSample, nowMs: number): GateAction {
      if (sample.epoch !== epoch || !Number.isSafeInteger(sample.seq) || sample.seq <= lastSeq) {
        return 'IGNORE';
      }
      lastSeq = sample.seq;
      ready(nowMs);
      if (
        sample.valid !== true ||
        !Number.isFinite(nowMs) ||
        !Number.isFinite(sample.t) ||
        sample.t > nowMs ||
        nowMs - sample.t > ageMs ||
        sample.t <= lastValidT
      ) {
        streak = 0;
        return 'BLOCK';
      }
      if (sample.t - lastValidT > ageMs) {
        streak = 0;
      }
      lastValidT = sample.t;
      streak = Math.min(requiredFrames, streak + 1);
      return ready(nowMs) ? 'READY' : 'VERIFY';
    },
    ready,
  };
}

/**
 * Non-blocking bank selection (Update 3 T03):
 * Uses Promise.race + Promise.any so an unresponsive loader cannot hang past timeoutMs,
 * and validates both loader results and the fallback buildLocal output.
 */
export async function firstBank<T>(
  loaders: Array<(signal: AbortSignal) => Promise<T | null>>,
  matchesManifest: (bank: T) => boolean,
  timeoutMs: number,
  buildLocal: (signal?: AbortSignal) => Promise<T>
): Promise<T> {
  async function bounded(list: Array<(signal: AbortSignal) => Promise<T | null>>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const deadline = new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error('Bank load timeout')), timeoutMs);
      });
      const tasks = list.map(async (load) => {
        const bank = await load(controller.signal);
        if (bank == null || !matchesManifest(bank)) {
          throw new Error('Invalid bank');
        }
        return bank;
      });
      if (tasks.length === 0) {
        throw new Error('No loaders provided');
      }
      const anyFulfilled = new Promise<T>((resolve, reject) => {
        let pending = tasks.length;
        for (const p of tasks) {
          p.then(resolve, () => {
            pending -= 1;
            if (pending === 0) reject(new Error('All loaders failed'));
          });
        }
      });
      return await Promise.race([anyFulfilled, deadline]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      controller.abort();
    }
  }

  try {
    return await bounded(loaders);
  } catch {
    return await bounded([(sig) => buildLocal(sig)]);
  }
}

export function projectPoints(
  K: { fx: number; fy: number; cx: number; cy: number },
  T: number[][],
  pointsMm: Array<[number, number, number]>
): Array<[number, number]> {
  return pointsMm.map(([x, y, z]) => {
    const xc = T[0][0] * x + T[0][1] * y + T[0][2] * z + T[0][3];
    const yc = T[1][0] * x + T[1][1] * y + T[1][2] * z + T[1][3];
    const zc = T[2][0] * x + T[2][1] * y + T[2][2] * z + T[2][3];
    if (!Number.isFinite(zc) || zc <= 0) {
      throw new Error('Non-positive depth during projection.');
    }
    return [(K.fx * xc) / zc + K.cx, (K.fy * yc) / zc + K.cy];
  });
}
