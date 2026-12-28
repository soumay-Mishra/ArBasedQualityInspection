/** Test-only synthetic camera: z-buffered Lambert rendering of the twin at a known pose (OpenCV pixel centres). */
import { GrayImage, Intrinsics, Mat4, TrackingModel } from '../modelTracker';

export interface RenderOptions {
  background: number;     // grey level of the table
  shadeMin: number;       // part grey level facing away from the light
  shadeRange: number;     // added for faces facing the light (Lambert)
  specular: number;       // glare: peak added grey level of a Phong highlight (0 = matt)
  extraPoses: Mat4[];     // further clips in view (shared z-buffer)
  backgroundImage: Float32Array | null; // textured table (overrides `background`)
}

const DEFAULT_RENDER: RenderOptions = { background: 45, shadeMin: 90, shadeRange: 140, specular: 0, extraPoses: [], backgroundImage: null };

/** z-buffered Lambert rendering of the twin (default: background 45, part 90..230) + mild blur and noise. */
export function renderTwin(twin: { vertices: number[][]; faces: number[][] }, model: TrackingModel, K: Intrinsics, pose: Mat4, seed = 1,
                           options: Partial<RenderOptions> = {}): GrayImage {
  const o = { ...DEFAULT_RENDER, ...options };
  const { width: W, height: H } = K;
  const img = o.backgroundImage ? Float32Array.from(o.backgroundImage) : new Float32Array(W * H).fill(o.background);
  const zb = new Float32Array(W * H).fill(Infinity);
  for (const ps of [pose, ...o.extraPoses]) rasterise(twin, model, K, ps, o, img, zb);
  return finish(img, W, H, seed);
}

function rasterise(twin: { vertices: number[][]; faces: number[][] }, model: TrackingModel, K: Intrinsics, pose: Mat4,
                   o: RenderOptions, img: Float32Array, zb: Float32Array): void {
  const { width: W, height: H } = K;
  const V: number[][] = twin.vertices;
  const P = V.map((v) => {
    const X = pose[0][0] * v[0] + pose[0][1] * v[1] + pose[0][2] * v[2] + pose[0][3];
    const Y = pose[1][0] * v[0] + pose[1][1] * v[1] + pose[1][2] * v[2] + pose[1][3];
    const Z = pose[2][0] * v[0] + pose[2][1] * v[1] + pose[2][2] * v[2] + pose[2][3];
    return [K.cx + (K.fx * X) / Z, K.cy + (K.fy * Y) / Z, Z];
  });
  const light = [0.3, -0.8, -0.5];
  for (let f = 0; f < twin.faces.length; f++) {
    const [a, b, c] = twin.faces[f];
    const A = P[a], B = P[b], C = P[c];
    const n = [model.faceNormals[f * 3], model.faceNormals[f * 3 + 1], model.faceNormals[f * 3 + 2]];
    const nc = [0, 1, 2].map((i) => pose[i][0] * n[0] + pose[i][1] * n[1] + pose[i][2] * n[2]);
    const ndl = -(nc[0] * light[0] + nc[1] * light[1] + nc[2] * light[2]);
    let shade = o.shadeMin + o.shadeRange * Math.max(0, ndl);
    if (o.specular > 0) {
      // Phong highlight for a viewer on the optical axis: reflect the light about the normal, compare with -z
      // R = d - 2(n.d)n with d = light/|light| and n.d = -ndl/|light|; the highlight faces the camera when R_z -> -1
      const rz = light[2] / Math.hypot(...light) + 2 * ndl / Math.hypot(...light) * nc[2];
      shade += o.specular * Math.pow(Math.max(0, -rz), 24);
      shade = Math.min(255, shade);
    }
    const x0 = Math.max(0, Math.floor(Math.min(A[0], B[0], C[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(A[0], B[0], C[0])));
    const y0 = Math.max(0, Math.floor(Math.min(A[1], B[1], C[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(A[1], B[1], C[1])));
    const den = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    if (Math.abs(den) < 1e-9) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x, py = y;   // OpenCV convention: pixel centres at integer coordinates
      const w0 = ((B[1] - C[1]) * (px - C[0]) + (C[0] - B[0]) * (py - C[1])) / den;
      const w1 = ((C[1] - A[1]) * (px - C[0]) + (A[0] - C[0]) * (py - C[1])) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * A[2] + w1 * B[2] + w2 * C[2];
      const i = y * W + x;
      if (z < zb[i]) { zb[i] = z; img[i] = shade; }
    }
  }
}

function finish(img: Float32Array, W: number, H: number, seed: number): GrayImage {
  // 3x3 box blur (optics) + deterministic noise (sensor)
  const out = new Float32Array(W * H);
  let s = seed;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    let acc = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) acc += img[(y + dy) * W + x + dx];
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[y * W + x] = acc / 9 + ((s / 0x7fffffff) - 0.5) * 6;
  }
  return { data: out, width: W, height: H };
}

