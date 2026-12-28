/**
 * Chrome-on-Android AR mode (WebXR immersive-ar on ARCore).
 *
 * ARCore tracks the phone in the room (6-DoF world tracking with its factory camera calibration), so once our tracker
 * has registered the part, the twin is placed in the room and stays on the part every display frame while the phone
 * moves or turns - also through fast motion, blur or when the part leaves the view. Our model tracker keeps running on
 * the camera image (WebXR camera-access) and corrects the part's room pose when the part itself is moved.
 *
 * Conventions: poses are OpenCV style (x right, y down, z forward), millimetres; world = WebXR 'local' space.
 */
import type { Mat4 } from './modelTracker';

export interface XrIntrinsics { fx: number; fy: number; cx: number; cy: number; width: number; height: number }

export interface XrGrab {
  rgba: Uint8ClampedArray<ArrayBuffer>;   // top row first
  width: number;
  height: number;
  K: XrIntrinsics;           // intrinsics of this image
  worldFromCam: Mat4;        // camera pose at the instant of this image
  /** false: ARCore had no valid pose for this image (initialising): image-only tracking, no room anchoring */
  poseValid?: boolean;
  /** ARCore depth (ToF sensor where the phone has one), mm, aligned with the image (0 = no value). */
  depth?: { data: Float32Array; width: number; height: number };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyXR = any;

/** WebXR view matrix (column-major, metres, GL camera looking down -Z) -> OpenCV world_from_camera (mm). */
export function cvWorldFromGl(m: ArrayLike<number>): Mat4 {
  const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) {
    out[i][0] = m[i];
    out[i][1] = -m[4 + i];
    out[i][2] = -m[8 + i];
    out[i][3] = m[12 + i] * 1000;
  }
  return out;
}

/** Pinhole intrinsics of a WebXR view's projection matrix for an image of width x height (top-left origin). */
export function intrinsicsFromProjection(p: ArrayLike<number>, width: number, height: number): XrIntrinsics {
  return { fx: (p[0] * width) / 2, fy: (p[5] * height) / 2, cx: ((1 - p[8]) * width) / 2, cy: ((1 + p[9]) * height) / 2, width, height };
}

/** Inverse of a rigid 4x4 pose. */
export function rigidInverse(T: Mat4): Mat4 {
  const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i][j] = T[j][i];
  for (let i = 0; i < 3; i++) out[i][3] = -(out[i][0] * T[0][3] + out[i][1] * T[1][3] + out[i][2] * T[2][3]);
  return out;
}

const VS = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const FS = `#version 300 es
precision mediump float;
in vec2 uv;
uniform sampler2D cam;
out vec4 o;
void main() { o = texture(cam, uv); }`;

export class XrCameraSession {
  /** WebXR aligns the camera image with the view: it covers exactly the screen's field of view (stretched). */
  readonly stretchToView = true;
  session: AnyXR = null;
  /** Called every display frame with the camera pose and the display intrinsics (camera image size). */
  onPose: ((worldFromCam: Mat4, K: XrIntrinsics) => void) | null = null;
  /** Return the width of the tracking image wanted now, or 0 (tracker busy). */
  wantTrack: (() => number) | null = null;
  onTrackFrame: ((g: XrGrab) => void) | null = null;
  onEnd: (() => void) | null = null;

  private gl!: WebGL2RenderingContext;
  private binding: AnyXR;
  private refSpace: AnyXR;
  private prog!: WebGLProgram;
  private vao!: WebGLVertexArrayObject;
  private fbo!: WebGLFramebuffer;
  private target: { tex: WebGLTexture; w: number; h: number } | null = null;
  private pending: { width: number; resolve: (g: XrGrab) => void; reject: (e: Error) => void }[] = [];

  static async supported(): Promise<boolean> {
    const xr = (navigator as AnyXR).xr;
    if (!xr?.isSessionSupported) return false;
    try { return !!(await xr.isSessionSupported('immersive-ar')); } catch { return false; }
  }

  /** Must be called from a user gesture. `root` is shown on top of the camera (DOM overlay). */
  async start(root: HTMLElement): Promise<void> {
    const xr = (navigator as AnyXR).xr;
    if (!xr) throw new Error('WebXR not available in this browser.');
    const session = await xr.requestSession('immersive-ar', {
      requiredFeatures: ['local', 'camera-access'],
      optionalFeatures: ['dom-overlay'],
      domOverlay: { root }
    });
    this.session = session;
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2', { xrCompatible: true, alpha: true, antialias: false, depth: false } as WebGLContextAttributes) as WebGL2RenderingContext | null;
      if (!gl) throw new Error('WebGL2 not available.');
      this.gl = gl;
      const W = window as AnyXR;
      session.updateRenderState({ baseLayer: new W.XRWebGLLayer(session, gl) });
      this.binding = new W.XRWebGLBinding(session, gl);
      this.refSpace = await session.requestReferenceSpace('local');
      this.setupGl();
    } catch (e) {
      await session.end().catch(() => undefined);
      throw e;
    }
    session.addEventListener('end', () => {
      this.session = null;
      for (const p of this.pending.splice(0)) p.reject(new Error('AR session ended'));
      this.onEnd?.();
    });
    session.requestAnimationFrame(this.frame);
  }

  async end(): Promise<void> {
    if (this.session) await this.session.end().catch(() => undefined);
  }

  /** Camera image of the next frame at the given width (e.g. measurement keyframes, captures). */
  grab(width: number): Promise<XrGrab> {
    return new Promise((resolve, reject) => {
      if (!this.session) { reject(new Error('AR session not running')); return; }
      this.pending.push({ width, resolve, reject });
    });
  }

  private setupGl() {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'program');
    this.prog = prog;
    this.vao = gl.createVertexArray()!;
    this.fbo = gl.createFramebuffer()!;
  }

  private read(camTex: WebGLTexture, width: number, K: XrIntrinsics, worldFromCam: Mat4): XrGrab {
    const gl = this.gl;
    const w = Math.max(16, Math.min(Math.round(width), K.width));
    const h = Math.round((w * K.height) / K.width);
    if (!this.target || this.target.w !== w || this.target.h !== h) {
      if (this.target) gl.deleteTexture(this.target.tex);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      this.target = { tex, w, h };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.target.tex, 0);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, camTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'cam'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    // GL rows are bottom-up: flip so that row 0 is the top of the image
    const rgba = new Uint8ClampedArray(w * h * 4);
    const row = w * 4;
    for (let y = 0; y < h; y++) rgba.set(buf.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    const s = w / K.width;
    return { rgba, width: w, height: h, K: { fx: K.fx * s, fy: K.fy * s, cx: K.cx * s, cy: K.cy * s, width: w, height: h }, worldFromCam };
  }

  /** Depth map sampled on a coarse grid of the image (normalised view coords, top-left origin), in mm. */
  get depthAvailable(): boolean { return false; }   // RGB-only: depth sensing / ToF not used

  private sampleDepth(xrFrame: AnyXR, view: AnyXR, imgW: number, imgH: number): XrGrab['depth'] | undefined {
    if (!this.depthAvailable) return undefined;
    let info: AnyXR = null;
    try { info = xrFrame.getDepthInformation(view); } catch { return undefined; }
    if (!info) return undefined;
    const w = 96, h = Math.max(1, Math.round((w * imgH) / imgW));
    const data = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0;
      try { m = info.getDepthInMeters((x + 0.5) / w, (y + 0.5) / h); } catch { m = 0; }
      data[y * w + x] = m > 0 && Number.isFinite(m) ? m * 1000 : 0;
    }
    return { data, width: w, height: h };
  }

  private frame = (_t: number, xrFrame: AnyXR) => {
    const session = this.session;
    if (!session) return;
    session.requestAnimationFrame(this.frame);
    const gl = this.gl;
    const layer = session.renderState.baseLayer;
    // nothing is drawn into the XR layer (the twin is drawn in the DOM overlay): keep it transparent
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const vp = xrFrame.getViewerPose(this.refSpace);
    if (!vp || !vp.views.length) return;
    const view = vp.views[0];
    const cam = view.camera;
    if (!cam) return;
    const K = intrinsicsFromProjection(view.projectionMatrix, cam.width, cam.height);
    const W = cvWorldFromGl(view.transform.matrix);
    this.onPose?.(W, K);
    const tw = this.wantTrack?.() || 0;
    if (!tw && !this.pending.length) return;
    const camTex = this.binding.getCameraImage(cam);
    if (!camTex) return;
    if (tw) {
      const g = this.read(camTex, tw, K, W);
      g.depth = this.sampleDepth(xrFrame, view, K.width, K.height);
      this.onTrackFrame?.(g);
    }
    for (const p of this.pending.splice(0)) p.resolve(this.read(camTex, p.width, K, W));
  };
}
