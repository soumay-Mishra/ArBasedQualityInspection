/**
 * Automatic lighting compensation for the tracking image (any lighting, like the phone camera's own auto-levels):
 * dim, flat or over-exposed frames are stretched to the full grey range (2nd..98th percentile) and very dark frames
 * get a brightening gamma, so edges and the part's outline keep their contrast for the tracker and the segmentation.
 * Works in place on 0..255 grey values; returns the scene brightness for the low-light assistant (auto flashlight).
 */
export interface LightingInfo { mean: number; p2: number; p98: number; stretched: boolean; dark: boolean }

export function normalizeLighting(gray: Float32Array): LightingInfo {
  const hist = new Uint32Array(256);
  let sum = 0, n = 0;
  for (let i = 0; i < gray.length; i += 3) {
    const v = gray[i] | 0;
    hist[v < 0 ? 0 : v > 255 ? 255 : v]++;
    sum += gray[i]; n++;
  }
  const mean = n ? sum / n : 0;
  const pct = (q: number) => {
    const target = q * n;
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
    return 255;
  };
  const p2 = pct(0.02), p98 = pct(0.98);
  const range = p98 - p2;
  const dark = mean < 55;
  // well exposed, full-contrast frames are left untouched (no change on normal scenes)
  if (range >= 150 && !dark && p98 < 250) return { mean, p2, p98, stretched: false, dark };
  if (range < 12) return { mean, p2, p98, stretched: false, dark };   // blank frame (covered lens): nothing to recover
  const s = 255 / range;
  const gamma = dark ? 0.7 : 1;                                       // lift the shadows in very dark scenes
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const x = Math.min(1, Math.max(0, (v - p2) * s / 255));
    lut[v] = 255 * (gamma === 1 ? x : Math.pow(x, gamma));
  }
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i] | 0;
    gray[i] = lut[v < 0 ? 0 : v > 255 ? 255 : v];
  }
  return { mean, p2, p98, stretched: true, dark };
}
