/**
 * Edge-based 3D model tracker (plan.md Phases 5-6): the registration principle used by Twyn/VisionLib.
 *
 * Pose convention: OpenCV camera_from_model, 4x4 row-major [[R t],[0 1]], camera X right, Y down,
 * Z forward, millimetres. Intrinsics are the calibrated K of the frame that is tracked.
 *
 * Per iteration:
 *  1. classify mesh edges at the current pose: silhouette (one adjacent face front-facing, one back),
 *     crease (dihedral > CREASE_DEG, visible), boundary;
 *  2. sample control points every `stepPx` along their projections;
 *  3. 1-D search along the image normal (+-searchPx) for the strongest image gradient aligned with the
 *     normal (sub-pixel by parabolic fit);
 *  4. solve the 6-DoF update with IRLS (Tukey) Gauss-Newton on the normal residuals; left-multiplied
 *     se(3) increment.
 * Coarse-to-fine over an image pyramid. Quality = inlier ratio, RMS residual and edge coverage.
 */

export type Mat4 = number[][];

export interface Intrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

export interface GrayImage {
  whiteBase?: boolean;
  data: Float32Array; // luminance 0..255, row-major
  width: number;
  height: number;
}

export interface TrackerOptions {
  searchPx: number;      // 1-D search half length at full resolution
  stepPx: number;        // control point spacing along projected edges
  iterations: number;    // Gauss-Newton iterations per pyramid level
  levels: number;        // pyramid levels (1 = full only)
  minGradient: number;   // minimum gradient magnitude accepted as an edge (upper bound when adaptive)
  adaptiveGradient: boolean; // lower minGradient for low-contrast scenes (dark / rusty clip on a dark table)
  inlierMm: number;      // match tolerance on the part (mm), converted to px at the part's depth (>= inlierPx)
  searchMm: number;      // search half-length on the part (mm), converted to px (>= searchPx)
  polarity: boolean;     // outline points accept only edges of the clip's dominant light/dark polarity
  inlierPx: number;      // residual threshold counted as matched
}

export const DEFAULT_TRACKER_OPTIONS: TrackerOptions = {
  searchPx: 14,
  stepPx: 4,
  iterations: 6,
  levels: 2,
  minGradient: 8,     // Sobel normalised to 1/8: a 45-level contrast step blurred over ~3 px gives ~15
  adaptiveGradient: true,
  inlierMm: 2.0,      // a forged clip deviates 1-2 mm from the drawing's nominal (undimensioned) curves
  searchMm: 4.0,
  polarity: true,
  inlierPx: 2.5
};

export interface EdgeSample {
  u: number;
  v: number;
  nu: number;
  nv: number;
  found: boolean;
  residualPx: number;
  kind: 0 | 1 | 2; // 0 silhouette, 1 crease, 2 boundary
  edgeId: number;
  /** the twin point of this sample in the camera frame (mm) */
  X?: number; Y?: number; Z?: number;
}

export interface TrackResult {
  pose: Mat4;
  inlierRatio: number;   // matched control points / all control points
  rmsPx: number;         // RMS residual of matched points (full resolution px)
  rmsMm?: number;        // the same on the part (mm), at the part's depth
  pxPerMm?: number;      // image scale at the part's depth (full resolution)
  region?: number;       // region consistency (regionScore), when computed
  silIoU?: number;       // overlap of the twin's silhouette with the segmented clip, when a segmentation exists
  coverage: number;      // matched silhouette points / silhouette points
  depthScore?: number;  // agreement of the twin's depth with the measured depth map (ARCore / ToF), 0..1
  offCentre?: number;    // projected part centre's distance from the image centre (max of |du|/W, |dv|/H; 0..0.5+)
  inView?: number;
  partMin?: number;      // lowest edge agreement over the part's thirds (both ends and the middle must match)       // share of the twin's outline inside the image (1 = whole part visible)
  extent?: number;       // projected part size / image size (max of width, height); > 1: twin larger than the frame
  peak?: number;         // clutter: edge agreement at the pose minus the mean at poses shifted a few mm (sharp = real)
  clutter?: boolean;     // busy scene (e.g. a pile of parts): no separable silhouette, lock by CAD edges near the guide
  samples: EdgeSample[]; // final iteration at full resolution (for deviation detection)
  converged: boolean;
}

const CREASE_DEG = 35;

/** Mesh prepared for tracking: unique edges with their adjacent faces. */
export class TrackingModel {
  readonly vertices: Float64Array;
  readonly faceNormals: Float64Array;
  readonly faceCenters: Float64Array;
  readonly edgeV: Int32Array;     // 2 per edge
  readonly edgeF: Int32Array;     // 2 per edge (-1 if boundary)
  readonly edgeCrease: Uint8Array;
  readonly faceVerts: Int32Array;   // 3 per face
  readonly centre: [number, number, number];   // vertex centroid (for the part's depth)

  constructor(vertices: number[][], faces: number[][]) {
    this.vertices = new Float64Array(vertices.length * 3);
    vertices.forEach((v, i) => this.vertices.set(v, i * 3));
    const nF = faces.length;
    this.faceNormals = new Float64Array(nF * 3);
    this.faceCenters = new Float64Array(nF * 3);
    this.faceVerts = new Int32Array(nF * 3);
    const cen = [0, 0, 0];
    for (const v of vertices) { cen[0] += v[0]; cen[1] += v[1]; cen[2] += v[2]; }
    this.centre = [cen[0] / vertices.length, cen[1] / vertices.length, cen[2] / vertices.length];
    const map = new Map<number, number>();
    const ev: number[] = [];
    const ef: number[] = [];
    const nV = vertices.length;
    for (let f = 0; f < nF; f++) {
      const [a, b, c] = faces[f];
      this.faceVerts[f * 3] = a; this.faceVerts[f * 3 + 1] = b; this.faceVerts[f * 3 + 2] = c;
      const A = vertices[a], B = vertices[b], C = vertices[c];
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      this.faceNormals.set([nx, ny, nz], f * 3);
      this.faceCenters.set([(A[0] + B[0] + C[0]) / 3, (A[1] + B[1] + C[1]) / 3, (A[2] + B[2] + C[2]) / 3], f * 3);
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const i0 = Math.min(p, q), i1 = Math.max(p, q);
        const key = i0 * nV + i1;
        const e = map.get(key);
        if (e === undefined) {
          map.set(key, ev.length / 2);
          ev.push(i0, i1);
          ef.push(f, -1);
        } else if (ef[e * 2 + 1] === -1) {
          ef[e * 2 + 1] = f;
        }
      }
    }
    this.edgeV = Int32Array.from(ev);
    this.edgeF = Int32Array.from(ef);
    const nE = ev.length / 2;
    this.edgeCrease = new Uint8Array(nE);
    const cosT = Math.cos((CREASE_DEG * Math.PI) / 180);
    for (let e = 0; e < nE; e++) {
      const f0 = this.edgeF[e * 2], f1 = this.edgeF[e * 2 + 1];
      if (f1 < 0) continue;
      const d = this.faceNormals[f0 * 3] * this.faceNormals[f1 * 3] + this.faceNormals[f0 * 3 + 1] * this.faceNormals[f1 * 3 + 1] + this.faceNormals[f0 * 3 + 2] * this.faceNormals[f1 * 3 + 2];
      this.edgeCrease[e] = d < cosT ? 1 : 0;
    }
  }

  get edgeCount(): number {
    return this.edgeV.length / 2;
  }
}

// ------------------------------------------------------------------ image helpers

export function toGray(rgba: Uint8ClampedArray, width: number, height: number): GrayImage {
  const data = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i++, p += 4) data[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return { data, width, height };
}

export function downsample(img: GrayImage): GrayImage {
  const w = img.width >> 1, h = img.height >> 1;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * y * img.width + 2 * x;
      out[y * w + x] = 0.25 * (img.data[i] + img.data[i + 1] + img.data[i + img.width] + img.data[i + img.width + 1]);
    }
  }
  return { data: out, width: w, height: h };
}

export interface Gradient {
  gx: Float32Array;
  gy: Float32Array;
  width: number;
  height: number;
}

export function sobel(img: GrayImage): Gradient {
  const { width: w, height: h, data: d } = img;
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = d[i - w - 1], b = d[i - w], c = d[i - w + 1];
      const dd = d[i - 1], f = d[i + 1];
      const g = d[i + w - 1], hh = d[i + w], k = d[i + w + 1];
      gx[i] = (c + 2 * f + k - a - 2 * dd - g) / 8;
      gy[i] = (g + 2 * hh + k - a - 2 * b - c) / 8;
    }
  }
  return { gx, gy, width: w, height: h };
}

function bilinear(arr: Float32Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return 0;
  const x0 = x | 0, y0 = y | 0, ax = x - x0, ay = y - y0;
  const i = y0 * w + x0;
  return (arr[i] * (1 - ax) + arr[i + 1] * ax) * (1 - ay) + (arr[i + w] * (1 - ax) + arr[i + w + 1] * ax) * ay;
}

// ------------------------------------------------------------------ se(3) helpers

export function poseMul(A: Mat4, B: Mat4): Mat4 {
  const C: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += A[i][k] * B[k][j];
    C[i][j] = s;
  }
  return C;
}

/** exp of a twist [vx vy vz wx wy wz] (translation first) as a 4x4 transform. */
export function se3Exp(xi: number[]): Mat4 {
  const [vx, vy, vz, wx, wy, wz] = xi;
  const th = Math.hypot(wx, wy, wz);
  const K = [[0, -wz, wy], [wz, 0, -wx], [-wy, wx, 0]];
  const K2 = [0, 1, 2].map((i) => [0, 1, 2].map((j) => K[i][0] * K[0][j] + K[i][1] * K[1][j] + K[i][2] * K[2][j]));
  const A = th < 1e-9 ? 1 : Math.sin(th) / th;
  const B = th < 1e-9 ? 0.5 : (1 - Math.cos(th)) / (th * th);
  const Cc = th < 1e-9 ? 1 / 6 : (1 - A) / (th * th);
  const R = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + A * K[i][j] + B * K2[i][j]));
  const V = [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + B * K[i][j] + Cc * K2[i][j]));
  const t = [0, 1, 2].map((i) => V[i][0] * vx + V[i][1] * vy + V[i][2] * vz);
  return [[...R[0], t[0]], [...R[1], t[1]], [...R[2], t[2]], [0, 0, 0, 1]];
}

function solve6(H: number[][], g: number[]): number[] | null {
  // Gaussian elimination with partial pivoting on the 6x6 normal equations
  const n = 6;
  const M = H.map((r, i) => [...r, g[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

// ------------------------------------------------------------------ tracker

export interface Control {
  X: number; Y: number; Z: number;   // camera frame
  u: number; v: number;              // projection (level px)
  nu: number; nv: number;            // unit image normal
  kind: 0 | 1 | 2;
  edgeId: number;
}

/** Occlusion test resolution (px of the given level per depth cell) and margin: a control point is hidden when
 *  twin geometry covers its whole 3x3 cell neighbourhood more than OCC_TOL_MM in front of it (e.g. the centre leg covering the heel arch when the
 *  clip is seen from below). */
const OCC_CELL_PX = 3;
const OCC_TOL_MM = 8;   // bars are 20-23 mm thick: a real occluder is >= ~10 mm in front

export function controlPoints(model: TrackingModel, pose: Mat4, K: Intrinsics, stepPx: number, maxPoints = 1600, occlusion = true): Control[] {
  const R = pose, V = model.vertices, FN = model.faceNormals, FC = model.faceCenters;
  // camera centre in model frame: c = -R^T t
  const cxm = -(R[0][0] * R[0][3] + R[1][0] * R[1][3] + R[2][0] * R[2][3]);
  const cym = -(R[0][1] * R[0][3] + R[1][1] * R[1][3] + R[2][1] * R[2][3]);
  const czm = -(R[0][2] * R[0][3] + R[1][2] * R[1][3] + R[2][2] * R[2][3]);
  const nF = FN.length / 3;
  const front = new Uint8Array(nF);
  for (let f = 0; f < nF; f++) {
    const d = FN[f * 3] * (cxm - FC[f * 3]) + FN[f * 3 + 1] * (cym - FC[f * 3 + 1]) + FN[f * 3 + 2] * (czm - FC[f * 3 + 2]);
    front[f] = d > 0 ? 1 : 0;
  }
  // transform every vertex once (camera frame + projection) instead of twice per edge
  const nV = V.length / 3;
  const PC = new Float64Array(nV * 5); // X Y Z u v
  for (let i = 0; i < nV; i++) {
    const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
    const X = R[0][0] * x + R[0][1] * y + R[0][2] * z + R[0][3];
    const Y = R[1][0] * x + R[1][1] * y + R[1][2] * z + R[1][3];
    const Z = R[2][0] * x + R[2][1] * y + R[2][2] * z + R[2][3];
    PC[i * 5] = X; PC[i * 5 + 1] = Y; PC[i * 5 + 2] = Z;
    PC[i * 5 + 3] = K.cx + (K.fx * X) / Z;
    PC[i * 5 + 4] = K.cy + (K.fy * Y) / Z;
  }
  // coarse z-buffer of the front faces for the occlusion test
  let zb: Float32Array | null = null;
  const cw = Math.ceil(K.width / OCC_CELL_PX), ch = Math.ceil(K.height / OCC_CELL_PX);
  if (occlusion) {
    zb = new Float32Array(cw * ch).fill(Infinity);
    const F = model.faceVerts;
    for (let f = 0; f < nF; f++) {
      if (!front[f]) continue;
      const a = F[f * 3] * 5, b = F[f * 3 + 1] * 5, c = F[f * 3 + 2] * 5;
      const za = PC[a + 2], zb_ = PC[b + 2], zc = PC[c + 2];
      if (za < 10 || zb_ < 10 || zc < 10) continue;
      const ua = PC[a + 3] / OCC_CELL_PX, va = PC[a + 4] / OCC_CELL_PX, ub = PC[b + 3] / OCC_CELL_PX, vb = PC[b + 4] / OCC_CELL_PX;
      const uc = PC[c + 3] / OCC_CELL_PX, vc = PC[c + 4] / OCC_CELL_PX;
      const x0 = Math.max(0, Math.floor(Math.min(ua, ub, uc))), x1 = Math.min(cw - 1, Math.floor(Math.max(ua, ub, uc)));
      const y0 = Math.max(0, Math.floor(Math.min(va, vb, vc))), y1 = Math.min(ch - 1, Math.floor(Math.max(va, vb, vc)));
      if (x0 > x1 || y0 > y1) continue;
      const zmin = Math.min(za, zb_, zc);
      if (x0 === x1 && y0 === y1) {          // face smaller than a cell
        const k = y0 * cw + x0;
        if (zmin < zb[k]) zb[k] = zmin;
        continue;
      }
      const den = (vb - vc) * (ua - uc) + (uc - ub) * (va - vc);
      if (Math.abs(den) < 1e-12) continue;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((vb - vc) * (px - uc) + (uc - ub) * (py - vc)) / den;
          const w1 = ((vc - va) * (px - uc) + (ua - uc) * (py - vc)) / den;
          const w2 = 1 - w0 - w1;
          if (w0 < -0.01 || w1 < -0.01 || w2 < -0.01) continue;
          const z = w0 * za + w1 * zb_ + w2 * zc;
          const k = y * cw + x;
          if (z < zb[k]) zb[k] = z;
        }
      }
    }
  }
  const out: Control[] = [];
  const nE = model.edgeCount;
  for (let e = 0; e < nE; e++) {
    const f0 = model.edgeF[e * 2], f1 = model.edgeF[e * 2 + 1];
    let kind: 0 | 1 | 2;
    if (f1 < 0) {
      if (!front[f0]) continue;
      kind = 2;
    } else if (front[f0] !== front[f1]) {
      kind = 0;
    } else if (front[f0] && model.edgeCrease[e]) {
      kind = 1;
    } else {
      continue;
    }
    const a = model.edgeV[e * 2] * 5, b = model.edgeV[e * 2 + 1] * 5;
    const ax = PC[a], ay = PC[a + 1], az = PC[a + 2];
    const bx = PC[b], by = PC[b + 1], bz = PC[b + 2];
    if (az < 10 || bz < 10) continue;
    const ua = PC[a + 3], va = PC[a + 4];
    const ub = PC[b + 3], vb = PC[b + 4];
    const du = ub - ua, dv = vb - va;
    const L = Math.sqrt(du * du + dv * dv);
    if (L < 1e-6) continue;
    let nu = -dv / L, nv = du / L;
    if (kind === 0) {
      // orient outline normals outwards: away from the projection of the adjacent front face
      const ff = front[f0] ? f0 : f1;
      const X = FC[ff * 3], Yf = FC[ff * 3 + 1], Zf = FC[ff * 3 + 2];
      const Xc = R[0][0] * X + R[0][1] * Yf + R[0][2] * Zf + R[0][3];
      const Yc = R[1][0] * X + R[1][1] * Yf + R[1][2] * Zf + R[1][3];
      const Zc = R[2][0] * X + R[2][1] * Yf + R[2][2] * Zf + R[2][3];
      const uc = K.cx + (K.fx * Xc) / Zc, vc = K.cy + (K.fy * Yc) / Zc;
      if ((uc - 0.5 * (ua + ub)) * nu + (vc - 0.5 * (va + vb)) * nv > 0) { nu = -nu; nv = -nv; }
    }
    // fine meshes give many sub-pixel silhouette edges: one point per edge, thinned per cell below
    const n = L < stepPx ? 1 : Math.floor(L / stepPx);
    for (let s = 0; s < n; s++) {
      const tt = (s + 0.5) / n;
      const X = ax + tt * (bx - ax), Y = ay + tt * (by - ay), Z = az + tt * (bz - az);
      const u = K.cx + (K.fx * X) / Z, v = K.cy + (K.fy * Y) / Z;
      if (u < 2 || v < 2 || u > K.width - 3 || v > K.height - 3) continue;
      if (zb) {
        // hidden only if the whole 3x3 cell neighbourhood is clearly in front (conservative at outlines,
        // where a coarse cell mixes the occluder with what lies next to it)
        const cx0 = Math.floor(u / OCC_CELL_PX), cy0 = Math.floor(v / OCC_CELL_PX);
        let far = -Infinity;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const x = Math.min(cw - 1, Math.max(0, cx0 + dx)), y = Math.min(ch - 1, Math.max(0, cy0 + dy));
          const zz = zb[y * cw + x];
          if (zz > far) far = zz;
        }
        if (far < Z - OCC_TOL_MM) continue;     // hidden behind another part of the clip
      }
      out.push({ X, Y, Z, u, v, nu, nv, kind, edgeId: e });
    }
  }
  // thin to roughly one control point per stepPx cell (fine meshes produce clusters of tiny edges)
  const cell = Math.max(1, stepPx);
  const seen = new Set<number>();
  const thin: Control[] = [];
  for (const c of out) {
    const key = ((c.v / cell) | 0) * 100000 + ((c.u / cell) | 0);
    if (seen.has(key)) continue;
    seen.add(key);
    thin.push(c);
  }
  if (thin.length <= maxPoints) return thin;
  const stride = thin.length / maxPoints;
  return Array.from({ length: maxPoints }, (_, i) => thin[Math.floor(i * stride)]);
}

function searchEdge(G: Gradient, c: Control, searchPx: number, minGrad: number, polarity = 0): number | null {
  let best = -1, bestT = 0;
  const sigma = searchPx * 0.6;
  const scores: number[] = [];
  const pol = c.kind === 0 ? polarity : 0;                     // outlines only (normals point outwards)
  for (let t = -searchPx; t <= searchPx; t++) {
    const x = c.u + t * c.nu, y = c.v + t * c.nv;
    const gx = bilinear(G.gx, G.width, G.height, x, y), gy = bilinear(G.gy, G.width, G.height, x, y);
    const signed = gx * c.nu + gy * c.nv;                      // gradient component along the edge normal
    // Prefer dominant clip-vs-background polarity, but retain opposite-polarity edges at 0.45x
    // so mixed/changing backgrounds (e.g. light desk -> dark shadow/backpack) never zero out outline tracking.
    const along = pol === 0 || signed * pol > 0 ? Math.abs(signed) : Math.abs(signed) * 0.45;
    scores.push(along);
    const w = along * Math.exp(-(t * t) / (2 * sigma * sigma)); // prefer the nearest strong edge
    if (along >= minGrad && w > best) { best = w; bestT = t; }
  }
  if (best < 0) return null;
  const i = bestT + searchPx;
  if (i > 0 && i < scores.length - 1) {
    const a = scores[i - 1], b = scores[i], d = scores[i + 1];
    const den = a - 2 * b + d;
    if (Math.abs(den) > 1e-6) return bestT + Math.max(-0.5, Math.min(0.5, (0.5 * (a - d)) / den));
  }
  return bestT;
}

function levelIntrinsics(K: Intrinsics, s: number): Intrinsics {
  // pixel centres: u_s = (u + 0.5) * s - 0.5
  return { fx: K.fx * s, fy: K.fy * s, cx: (K.cx + 0.5) * s - 0.5, cy: (K.cy + 0.5) * s - 0.5, width: K.width * s, height: K.height * s };
}

/** Per-frame cache (the most recent image only: frames are processed one at a time). */
let lastFrame: { image: GrayImage; pyramid: GrayImage[]; grads: Gradient[]; p98?: number } | null = null;
function frameCache(image: GrayImage) {
  if (!lastFrame || lastFrame.image !== image) lastFrame = { image, pyramid: [image], grads: [] };
  return lastFrame;
}

export function trackFrame(
  model: TrackingModel,
  image: GrayImage,
  K: Intrinsics,
  initialPose: Mat4,
  options: Partial<TrackerOptions> = {}
): TrackResult {
  const opt = { ...DEFAULT_TRACKER_OPTIONS, ...options };
  // image pyramid, gradients and the gradient percentile are computed once per camera frame and shared by every
  // trackFrame call on it (initialisation makes 10-20 calls on the same frame: this was most of its time)
  const fc = frameCache(image);
  while (fc.pyramid.length < opt.levels) fc.pyramid.push(downsample(fc.pyramid[fc.pyramid.length - 1]));
  const pyramid = fc.pyramid;
  const grad = (l: number): Gradient => (fc.grads[l] ??= sobel(pyramid[l]));
  let pose = initialPose.map((r) => [...r]);
  let converged = false;
  const G0 = grad(0);
  // Adaptive edge threshold: 0.75 x the image's 98th-percentile gradient, within [4, minGradient]. Normal
  // scenes keep minGradient; a dark clip on a dark table (98th pct ~5) drops to ~4 so its weak outline still
  // counts; plain texture without the part stays at ~0 % inliers (tested).
  // image scale at the part's depth: tolerances are specified on the part (mm)
  const C = model.centre;
  const zc0 = initialPose[2][0] * C[0] + initialPose[2][1] * C[1] + initialPose[2][2] * C[2] + initialPose[2][3];
  const pxPerMm = zc0 > 10 ? K.fx / zc0 : 1;
  const inlierPx = Math.max(opt.inlierPx, opt.inlierMm * pxPerMm);
  const searchFull = Math.max(opt.searchPx, Math.round(opt.searchMm * pxPerMm));
  let minGrad = opt.minGradient;
  if (opt.adaptiveGradient) {
    if (fc.p98 === undefined) {
      const m: number[] = [];
      for (let i = 0; i < G0.gx.length; i += 7) m.push(Math.hypot(G0.gx[i], G0.gy[i]));
      m.sort((a, b) => a - b);
      fc.p98 = m[Math.floor(m.length * 0.98)] || 0;
    }
    const p98 = fc.p98 || opt.minGradient;
    minGrad = Math.min(opt.minGradient, Math.max(4, 0.75 * p98));
  }
  // Dominant outline polarity (clip darker or brighter than its surroundings), voted along the outline at the
  // start pose: the strongest signed edge within the search window of each outline point. Specular stripes on
  // the bar and background clutter of the other polarity are then ignored at outline points.
  let polarity = 0;
  if (opt.polarity) {
    let pos = 0, neg = 0;
    for (const c of controlPoints(model, pose, K, Math.max(opt.stepPx, 6), 400)) {
      if (c.kind !== 0) continue;
      let bestA = 0, bestS = 0;
      for (let t = -searchFull; t <= searchFull; t++) {
        const x = c.u + t * c.nu, y = c.v + t * c.nv;
        const sgn = bilinear(G0.gx, G0.width, G0.height, x, y) * c.nu + bilinear(G0.gy, G0.width, G0.height, x, y) * c.nv;
        if (Math.abs(sgn) > bestA) { bestA = Math.abs(sgn); bestS = sgn; }
      }
      if (bestA >= minGrad) { if (bestS > 0) pos++; else neg++; }
    }
    if (pos + neg >= 12 && Math.max(pos, neg) >= 2 * Math.min(pos, neg)) polarity = pos > neg ? 1 : -1;
  }

  for (let l = opt.levels - 1; l >= 0; l--) {
    const s = 1 / (1 << l);
    const Kl = levelIntrinsics(K, s);
    const G = grad(l);
    const searchPx = Math.max(3, Math.round(searchFull * s));
    // visibility (front faces, outline, occlusion) is recomputed every 3rd iteration; in between, the visible control
    // points are moved with the small pose update (their visibility does not change within one frame's refinement)
    let moved: Control[] | null = null;
    for (let it = 0; it < opt.iterations; it++) {
      const ctrl: Control[] = it % 3 === 0 || !moved ? controlPoints(model, pose, Kl, Math.max(2, opt.stepPx * s), 700) : moved;   // 700 points fix 6 DoF well
      if (ctrl.length < 12) break;
      const res: number[] = [];
      const rows: number[][] = [];
      for (const c of ctrl) {
        const d = searchEdge(G, c, searchPx, minGrad, polarity);
        if (d === null) continue;
        const { X, Y, Z } = c;
        const iz = 1 / Z;
        // n^T * du/dPc
        const a0 = c.nu * Kl.fx * iz;
        const a1 = c.nv * Kl.fy * iz;
        const a2 = -(c.nu * Kl.fx * X + c.nv * Kl.fy * Y) * iz * iz;
        // left perturbation P' = P + v + w x P  ->  dP/dv = I, dP/dw = -[P]x (rows [0 Z -Y], [-Z 0 X], [Y -X 0])
        // J = a^T [I | -[P]x] = [a0, a1, a2, a2*Y - a1*Z, a0*Z - a2*X, a1*X - a0*Y]
        rows.push([a0, a1, a2, a2 * Y - a1 * Z, a0 * Z - a2 * X, a1 * X - a0 * Y]);
        res.push(d);
      }
      if (res.length < 12) break;
      // robust scale (MAD) and Tukey weights
      const absr = res.map(Math.abs).sort((a, b) => a - b);
      const mad = Math.max(0.75, 1.4826 * absr[absr.length >> 1]);
      const cT = 4.685 * mad;
      const H = Array.from({ length: 6 }, () => new Array(6).fill(0));
      const g = new Array(6).fill(0);
      for (let i = 0; i < res.length; i++) {
        const r = res[i];
        if (Math.abs(r) >= cT) continue;
        const q = 1 - (r / cT) ** 2;
        const w = q * q;
        const J = rows[i];
        for (let a = 0; a < 6; a++) {
          g[a] += w * J[a] * r;
          for (let b = a; b < 6; b++) H[a][b] += w * J[a] * J[b];
        }
      }
      for (let a = 0; a < 6; a++) {
        for (let b = 0; b < a; b++) H[a][b] = H[b][a];
        H[a][a] *= 1.0001;
        H[a][a] += 1e-6;
      }
      const dx = solve6(H, g);
      if (!dx) break;
      const D = se3Exp(dx);
      pose = poseMul(D, pose);
      moved = ctrl.map((c) => {
        const X = D[0][0] * c.X + D[0][1] * c.Y + D[0][2] * c.Z + D[0][3];
        const Y = D[1][0] * c.X + D[1][1] * c.Y + D[1][2] * c.Z + D[1][3];
        const Z = D[2][0] * c.X + D[2][1] * c.Y + D[2][2] * c.Z + D[2][3];
        return { ...c, X, Y, Z, u: Kl.cx + (Kl.fx * X) / Z, v: Kl.cy + (Kl.fy * Y) / Z };
      });
      const stepNorm = Math.hypot(dx[0], dx[1], dx[2]) + 50 * Math.hypot(dx[3], dx[4], dx[5]);
      if (stepNorm < 0.02) { converged = true; break; }
    }
  }

  // quality at full resolution, final pose
  const G = G0;
  const ctrl = controlPoints(model, pose, K, opt.stepPx);
  const samples: EdgeSample[] = [];
  let matched = 0, sil = 0, silMatched = 0, ss = 0;
  for (const c of ctrl) {
    const d = searchEdge(G, c, Math.max(4, Math.round(inlierPx * 2)), minGrad, polarity);
    const found = d !== null && Math.abs(d) <= inlierPx;
    if (c.kind === 0) sil++;
    if (found) {
      matched++;
      ss += d! * d!;
      if (c.kind === 0) silMatched++;
    }
    samples.push({ u: c.u, v: c.v, nu: c.nu, nv: c.nv, found, residualPx: d ?? NaN, kind: c.kind, edgeId: c.edgeId, X: c.X, Y: c.Y, Z: c.Z });
  }
  return {
    pose,
    inlierRatio: ctrl.length ? matched / ctrl.length : 0,
    rmsPx: matched ? Math.sqrt(ss / matched) : Infinity,
    rmsMm: matched ? Math.sqrt(ss / matched) / pxPerMm : Infinity,
    pxPerMm,
    coverage: sil ? silMatched / sil : 0,
    samples,
    converged
  };
}

/** Camera pose looking at `target` (model mm) from azimuth/elevation/distance, image up = model +Y. */
export function poseFromViewpoint(azimuthDeg: number, elevationDeg: number, distanceMm: number, target: [number, number, number], rollDeg = 0): Mat4 {
  const az = (azimuthDeg * Math.PI) / 180, el = (elevationDeg * Math.PI) / 180;
  const eye = [
    target[0] + distanceMm * Math.cos(el) * Math.sin(az),
    target[1] + distanceMm * Math.sin(el),
    target[2] + distanceMm * Math.cos(el) * Math.cos(az)
  ];
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0], f[1], f[2]);
  const fw = f.map((x) => x / fl);
  const up = [0, 1, 0];
  let r = [fw[1] * up[2] - fw[2] * up[1], fw[2] * up[0] - fw[0] * up[2], fw[0] * up[1] - fw[1] * up[0]];
  const rl = Math.hypot(r[0], r[1], r[2]) || 1;
  r = r.map((x) => x / rl);
  const dn = [fw[1] * r[2] - fw[2] * r[1], fw[2] * r[0] - fw[0] * r[2], fw[0] * r[1] - fw[1] * r[0]];
  let R = [r, dn, fw];
  if (rollDeg) {
    const c = Math.cos((rollDeg * Math.PI) / 180), s = Math.sin((rollDeg * Math.PI) / 180);
    R = [
      [c * r[0] - s * dn[0], c * r[1] - s * dn[1], c * r[2] - s * dn[2]],
      [s * r[0] + c * dn[0], s * r[1] + c * dn[1], s * r[2] + c * dn[2]],
      fw
    ];
  }
  const t = R.map((row) => -(row[0] * eye[0] + row[1] * eye[1] + row[2] * eye[2]));
  return [[...R[0], t[0]], [...R[1], t[1]], [...R[2], t[2]], [0, 0, 0, 1]];
}

/** Rotation angle (deg) and translation distance (mm) between two poses. */
export function poseError(A: Mat4, B: Mat4): { rotDeg: number; transMm: number } {
  let tr = 0;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) tr += A[i][k] * B[i][k];
  const rot = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
  return { rotDeg: (rot * 180) / Math.PI, transMm: Math.hypot(A[0][3] - B[0][3], A[1][3] - B[1][3], A[2][3] - B[2][3]) };
}

/**
 * Region consistency of a pose (0..1): grey-level histograms inside the projected twin silhouette vs. a band
 * just outside it, compared by 1 - Bhattacharyya coefficient. At the true pose the inside is all clip and the
 * band all surroundings (well separated); a wrong pose that hugs other high-contrast edges (a phone, paper)
 * mixes both and scores low. Computed at 1/4 resolution.
 */
export function regionScore(model: TrackingModel, image: GrayImage, K: Intrinsics, pose: Mat4, bandPx = 6): number {
  const q = 4;
  const w = Math.max(1, Math.floor(image.width / q)), h = Math.max(1, Math.floor(image.height / q));
  const mask = new Uint8Array(w * h);
  const V = model.vertices, F = model.faceVerts, nV = V.length / 3;
  const uv = new Float32Array(nV * 2);
  for (let i = 0; i < nV; i++) {
    const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
    const Z = pose[2][0] * x + pose[2][1] * y + pose[2][2] * z + pose[2][3];
    if (Z < 10) return 0;
    uv[i * 2] = (K.cx + (K.fx * (pose[0][0] * x + pose[0][1] * y + pose[0][2] * z + pose[0][3])) / Z) / q;
    uv[i * 2 + 1] = (K.cy + (K.fy * (pose[1][0] * x + pose[1][1] * y + pose[1][2] * z + pose[1][3])) / Z) / q;
  }
  for (let f = 0; f < F.length / 3; f++) {
    const a = F[f * 3] * 2, b = F[f * 3 + 1] * 2, c = F[f * 3 + 2] * 2;
    const ax = uv[a], ay = uv[a + 1], bx = uv[b], by = uv[b + 1], cx = uv[c], cy = uv[c + 1];
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
    if (x0 > x1 || y0 > y1) continue;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) { mask[Math.round(ay) * w + Math.round(ax)] = 1; continue; }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const w0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
      const w1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
      if (w0 >= -0.02 && w1 >= -0.02 && 1 - w0 - w1 >= -0.02) mask[y * w + x] = 1;
    }
  }
  // band = dilate(mask, bandPx) minus mask (separable max filter)
  const r = Math.max(1, Math.round(bandPx));
  const tmp = new Uint8Array(w * h), dil = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r) && !m; k++) m = mask[y * w + k];
    tmp[y * w + x] = m;
  }
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
    let m = 0;
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r) && !m; k++) m = tmp[k * w + x];
    dil[y * w + x] = m;
  }
  const B = 16, hin = new Float64Array(B), hout = new Float64Array(B);
  let nin = 0, nout = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!dil[i]) continue;
    // average the q x q block of the full-resolution image
    let s = 0, n = 0;
    for (let yy = y * q; yy < Math.min(image.height, y * q + q); yy++) for (let xx = x * q; xx < Math.min(image.width, x * q + q); xx++) { s += image.data[yy * image.width + xx]; n++; }
    const bin = Math.min(B - 1, Math.max(0, Math.floor((s / n) / (256 / B))));
    if (mask[i]) { hin[bin]++; nin++; } else { hout[bin]++; nout++; }
  }
  if (nin < 30 || nout < 30) return 0;
  let bc = 0;
  for (let b = 0; b < B; b++) bc += Math.sqrt((hin[b] / nin) * (hout[b] / nout));
  return 1 - bc;
}
