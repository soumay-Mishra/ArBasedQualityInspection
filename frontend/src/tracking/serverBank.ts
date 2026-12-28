/**
 * Silhouette bank built on the server when the twin was built (backend/app/twin/silhouette_bank.py): download it
 * instead of building it on the phone. Each view gets its own buffers so they can be transferred to the worker.
 */
import { Mat4 } from './modelTracker';
import { SilhouetteBank } from './silhouetteInit';

interface ServerBankHeader {
  version: number; f0: number; d0: number; target: [number, number, number]; NR: number; NH: number; count: number;
  views: { az: number; el: number; pose: Mat4; area: number; offU: number; offV: number }[];
}

export function parseServerBank(h: ServerBankHeader, bin: ArrayBuffer): SilhouetteBank {
  const n = h.NR * h.NH;
  const all = new Float32Array(bin);
  if (all.length !== h.count * 3 * n) throw new Error('silhouette bank: size mismatch');
  const views = h.views.map((v, i) => ({
    ...v,
    desc: all.slice((i * 3) * n, (i * 3 + 1) * n),
    re: all.slice((i * 3 + 1) * n, (i * 3 + 2) * n),
    im: all.slice((i * 3 + 2) * n, (i * 3 + 3) * n)
  }));
  return { views, f0: h.f0, d0: h.d0, target: h.target };
}

/** Download the server bank of a twin; null when it is missing or was built for another target. */
export async function fetchServerBank(twinBaseUrl: string, target: number[]): Promise<SilhouetteBank | null> {
  try {
    const hr = await fetch(`${twinBaseUrl}/silhouette_bank.json`);
    if (!hr.ok) return null;
    const h = (await hr.json()) as ServerBankHeader;
    if (h.version !== 1 || h.target.some((v, i) => Math.abs(v - target[i]) > 1e-3)) return null;
    const br = await fetch(`${twinBaseUrl}/silhouette_bank.bin`);
    if (!br.ok) return null;
    return parseServerBank(h, await br.arrayBuffer());
  } catch (_) {
    return null;
  }
}
