/**
 * Part detection from measured depth (ARCore depth / ToF), independent of the background's look: the supporting
 * surface (table, floor) is fitted as a plane (RANSAC on the depth grid's 3-D points) and whatever rises above it
 * forms the candidate blobs. A busy, patterned or same-coloured background does not matter: only geometry does.
 */
import type { Intrinsics } from './modelTracker';
import type { SegmentResult } from './silhouetteInit';

export type DepthGrid = { data: Float32Array; width: number; height: number };

/**
 * Blobs above the dominant plane, best first (largest near the image centre, or the one under `focus`), as masks
 * at the segmentation resolution (K.width / scale x K.height / scale).
 */
export function depthSegments(depth: DepthGrid, K: Intrinsics, focus?: [number, number] | null, scale = 4, max = 3): SegmentResult[] {
  const { width: w, height: h, data: D } = depth;
  const sx = w / K.width, sy = h / K.height;
  const fx = K.fx * sx, fy = K.fy * sy, cx = K.cx * sx, cy = K.cy * sy;
  const n = w * h;
  const X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
  const valid: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, z = D[i];
    if (!(z > 0)) continue;
    X[i] = ((x + 0.5 - cx) * z) / fx; Y[i] = ((y + 0.5 - cy) * z) / fy; Z[i] = z;
    valid.push(i);
  }
  if (valid.length < 50) return [];
  // RANSAC plane (deterministic sampling): the plane with most points within the depth noise
  let seed = 12345;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let best: [number, number, number, number] | null = null, bestCount = -1;
  for (let it = 0; it < 120; it++) {
    const a = valid[(rnd() * valid.length) | 0], b = valid[(rnd() * valid.length) | 0], c = valid[(rnd() * valid.length) | 0];
    const ux = X[b] - X[a], uy = Y[b] - Y[a], uz = Z[b] - Z[a], vx = X[c] - X[a], vy = Y[c] - Y[a], vz = Z[c] - Z[a];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-6) continue;
    nx /= l; ny /= l; nz /= l;
    if (nz > 0) { nx = -nx; ny = -ny; nz = -nz; }                // normal towards the camera
    const d = -(nx * X[a] + ny * Y[a] + nz * Z[a]);
    let cnt = 0;
    for (let k = 0; k < valid.length; k += 3) {
      const i = valid[k];
      if (Math.abs(nx * X[i] + ny * Y[i] + nz * Z[i] + d) < 6 + 0.02 * Z[i]) cnt++;
    }
    if (cnt > bestCount) { bestCount = cnt; best = [nx, ny, nz, d]; }
  }
  if (!best || bestCount * 3 < 0.3 * valid.length) return [];  // no dominant support surface
  const [nx, ny, nz, d] = best;
  // above the plane (towards the camera) by more than the noise
  const above = new Uint8Array(n);
  for (const i of valid) if (nx * X[i] + ny * Y[i] + nz * Z[i] + d > 8 + 0.03 * Z[i]) above[i] = 1;
  // connected components (8-neighbour)
  const lab = new Int32Array(n).fill(-1);
  const comps: { cells: number[]; cx: number; cy: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (!above[i] || lab[i] >= 0) continue;
    const id = comps.length, cells: number[] = [], st = [i];
    lab[i] = id;
    let mx = 0, my = 0;
    while (st.length) {
      const q = st.pop()!, qx = q % w, qy = (q / w) | 0;
      cells.push(q); mx += qx; my += qy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = qx + dx, yy = qy + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const r = yy * w + xx;
        // a depth jump separates objects that touch in the image (clip in front of a bag / box standing behind it)
        if (above[r] && lab[r] < 0 && Math.abs(Z[r] - Z[q]) < 20 + 0.05 * Z[q]) { lab[r] = id; st.push(r); }
      }
    }
    comps.push({ cells, cx: (mx / cells.length + 0.5) / w, cy: (my / cells.length + 0.5) / h });
  }
  const minCells = Math.max(6, 0.002 * n), maxCells = 0.6 * n;
  const fu = focus ? focus[0] / K.width : 0.5, fv = focus ? focus[1] / K.height : 0.5;
  const scored = comps.filter((c) => c.cells.length >= minCells && c.cells.length <= maxCells)
    .map((c) => {
      const dist = Math.hypot(c.cx - fu, c.cy - fv);
      const hit = focus ? c.cells.some((q) => Math.abs((q % w + 0.5) / w - fu) < 1.5 / w && Math.abs((((q / w) | 0) + 0.5) / h - fv) < 1.5 / h) : false;
      return { c, s: (hit ? 1e6 : 0) + Math.sqrt(c.cells.length) * (1 - Math.min(0.9, 1.6 * dist)) };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, max);
  const W = Math.floor(K.width / scale), H = Math.floor(K.height / scale);
  return scored.map(({ c }) => {
    const m = new Uint8Array(w * h);
    for (const q of c.cells) m[q] = 1;
    const mask = new Uint8Array(W * H);
    let area = 0, ax = 0, ay = 0;
    for (let y = 0; y < H; y++) {
      const gy = Math.min(h - 1, Math.floor(((y + 0.5) / H) * h));
      for (let x = 0; x < W; x++) {
        const gx = Math.min(w - 1, Math.floor(((x + 0.5) / W) * w));
        if (m[gy * w + gx]) { mask[y * W + x] = 1; area++; ax += x + 0.5; ay += y + 0.5; }
      }
    }
    return { mask, width: W, height: H, area, cx: ax / Math.max(1, area), cy: ay / Math.max(1, area) };
  });
}

/** The depth blob overlapping the given silhouette prior most (null if none overlaps). */
export function depthSegmentAt(segs: SegmentResult[], prior: Uint8Array): SegmentResult | null {
  let best: SegmentResult | null = null, bestO = 0;
  for (const s of segs) {
    if (s.mask.length !== prior.length) continue;
    let o = 0;
    for (let i = 0; i < prior.length; i++) o += s.mask[i] & prior[i];
    if (o > bestO) { bestO = o; best = s; }
  }
  return best;
}

/**
 * Tracking image with everything clearly BEHIND the part blurred away (depth > partFarMm + margin): busy
 * backgrounds (chairs, shelves, people) lose their edges, the part and its support stay untouched. Soft 40 mm
 * transition, no hard cut edge. Only for the tracker: the screen keeps the sharp camera image.
 */
export function blurBehind(img: { data: Float32Array; width: number; height: number }, depth: DepthGrid, partFarMm: number, marginMm = 120) {
  const { width: W, height: H, data } = img;
  const t0 = partFarMm + marginMm;
  // separable box blur, radius 8 px, twice (close to Gaussian)
  const r = 8;
  let a: Float32Array = Float32Array.from(data), b = new Float32Array(W * H);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) {
      let acc = 0; const o = y * W;
      for (let x = -r; x <= r; x++) acc += a[o + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) {
        b[o + x] = acc / (2 * r + 1);
        acc += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += b[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) {
        a[y * W + x] = acc / (2 * r + 1);
        acc += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
      }
    }
  }
  const out = new Float32Array(W * H);
  const sx = depth.width / W, sy = depth.height / H;
  let changed = 0;
  for (let y = 0; y < H; y++) {
    const gy = Math.min(depth.height - 1, Math.floor(y * sy)) * depth.width;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, z = depth.data[gy + Math.min(depth.width - 1, Math.floor(x * sx))];
      const w = z > 0 ? Math.min(1, Math.max(0, (z - t0) / 40)) : 0;
      if (w > 0) changed++;
      out[i] = data[i] + w * (a[i] - data[i]);
    }
  }
  return { image: { data: out, width: W, height: H }, blurredFraction: changed / (W * H) };
}

/** Far side of a depth blob (90th percentile of its measured depth, mm). */
export function blobFarMm(seg: SegmentResult, depth: DepthGrid): number | undefined {
  const v: number[] = [];
  for (let y = 0; y < seg.height; y++) for (let x = 0; x < seg.width; x++) {
    if (!seg.mask[y * seg.width + x]) continue;
    const gx = Math.min(depth.width - 1, Math.floor(((x + 0.5) / seg.width) * depth.width));
    const gy = Math.min(depth.height - 1, Math.floor(((y + 0.5) / seg.height) * depth.height));
    const z = depth.data[gy * depth.width + gx];
    if (z > 0) v.push(z);
  }
  if (v.length < 5) return undefined;
  v.sort((a, b) => a - b);
  return v[Math.floor(0.9 * (v.length - 1))];
}
