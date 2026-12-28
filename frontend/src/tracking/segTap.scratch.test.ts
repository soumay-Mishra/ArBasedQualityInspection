// SCRATCH (delete): does segmentAtTap isolate the clip from the bag on phone frames?
import { it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { segmentAtTap, segmentClip } from './silhouetteInit';
import { normalizeLighting } from '../utils/lighting';

const D = process.env.DIAG_DIR || '';
it.skipIf(!D || !existsSync(`${D}/meta.json`))('seg tap', () => {
  const meta = JSON.parse(readFileSync(`${D}/meta.json`, 'utf-8'));
  const taps: Record<string, [number, number]> = JSON.parse(process.env.TAPS || '{}');
  const out: Record<string, unknown> = {};
  for (const f of meta.frames) {
    if (!(f.n in taps)) continue;
    const g = new Float32Array(readFileSync(`${D}/g${f.n}.f32`).buffer.slice(0));
    normalizeLighting(g);
    const chroma = new Uint8Array(readFileSync(`${D}/c${f.n}.u8`));
    const img = { data: g, width: f.W, height: f.H };
    const t = taps[f.n];
    const a = segmentAtTap(img, t);
    const b = segmentClip(img, chroma, 4, 45, null, 0);
    console.log(f.n, 'tap', a?.area, 'auto', b?.area);
    out[f.n] = { tap: a ? Array.from(a.mask) : null, auto: b ? Array.from(b.mask) : null, w: (a ?? b)?.width, h: (a ?? b)?.height };
  }
  writeFileSync(`${D}/segtap.json`, JSON.stringify(out));
});
