/**
 * Native AR bridge (iPhone app with ARKit, ios/VisionInspectAR): the same contract as XrCameraSession, so the session
 * screen runs AR mode identically on iPhone (ARKit, in our native shell) and Android (WebXR / ARCore in Chrome).
 *
 * The native shell shows the ARKit camera (aspect-fill) under this transparent web page and answers:
 *   window.webkit.messageHandlers.visionAR.postMessage({ cmd: 'start' | 'stop' | 'frame', id?, width? })
 * with calls into window.__visionAR:
 *   pose({ T, K, W, H })            every display frame: ARKit camera.transform (column-major, metres, GL camera),
 *                                   sensor intrinsics K (pixels of the landscape sensor image W x H)
 *   frame({ id, jpeg, T, K, W, H }) the camera image rotated upright (portrait) and scaled to the requested width
 *   ended(reason)
 */
import type { Mat4 } from './modelTracker';
import { XrGrab, XrIntrinsics, cvWorldFromGl } from './xrSession';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Native = { T: number[]; K: { fx: number; fy: number; cx: number; cy: number }; W: number; H: number; rot?: number };
type NativeDepth = { w: number; h: number; mm: string };

/**
 * ARCore depth grid of the sensor (landscape) image, uint16 mm little-endian in base64, rotated upright like the
 * frame: sensor (x, y) -> portrait (h - 1 - y, x).
 */
/** Clockwise rotation of the sensor image for the display (0 / 90 / 180 / 270; Android sends it, iOS: 90). */
const b64 = (a: ArrayBufferView): string => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let out = '';
  for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(out);
};
const rotOf = (r?: number) => (r === 0 || r === 180 || r === 270 ? r : 90);

export function portraitDepth(d: NativeDepth, rot?: number): { data: Float32Array; width: number; height: number } {
  const bin = atob(d.mm), r = rotOf(rot);
  const swap = r === 90 || r === 270;
  const pw = swap ? d.h : d.w, ph = swap ? d.w : d.h, out = new Float32Array(pw * ph);
  for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
    const i = 2 * (y * d.w + x);
    const v = bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8);
    const q = r === 90 ? x * pw + (d.h - 1 - y) : r === 270 ? (d.w - 1 - x) * pw + y
      : r === 180 ? (d.h - 1 - y) * pw + (d.w - 1 - x) : y * pw + x;
    out[q] = v;
  }
  return { data: out, width: pw, height: ph };
}

/**
 * ARKit's captured image is the landscape sensor image; the app shows it rotated 90 deg clockwise (portrait).
 * Pixel (u, v) of the sensor image is (H - v, u) of the portrait image: intrinsics and the OpenCV camera frame
 * are rotated accordingly (x' = -y_sensor, y' = x_sensor, z' = z).
 */
export function portraitFromSensor(n: Native): { worldFromCam: Mat4; K: XrIntrinsics } {
  const Ws = cvWorldFromGl(n.T);                       // OpenCV camera of the sensor image, mm
  const r = rotOf(n.rot);
  // upright image axes in sensor-camera axes: 90: (u,v) -> (H-v, u); 180: (W-u, H-v); 270: (v, W-u)
  const sx = r === 90 ? [0, -1] : r === 180 ? [-1, 0] : r === 270 ? [0, 1] : [1, 0];   // new x = sx[0]*x + sx[1]*y
  const sy = r === 90 ? [1, 0] : r === 180 ? [0, -1] : r === 270 ? [-1, 0] : [0, 1];
  const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) {
    out[i][0] = sx[0] * Ws[i][0] + sx[1] * Ws[i][1];
    out[i][1] = sy[0] * Ws[i][0] + sy[1] * Ws[i][1];
    out[i][2] = Ws[i][2];
    out[i][3] = Ws[i][3];
  }
  const { fx, fy, cx, cy } = n.K;
  const K = r === 90 ? { fx: fy, fy: fx, cx: n.H - cy, cy: cx, width: n.H, height: n.W }
    : r === 270 ? { fx: fy, fy: fx, cx: cy, cy: n.W - cx, width: n.H, height: n.W }
    : r === 180 ? { fx, fy, cx: n.W - cx, cy: n.H - cy, width: n.W, height: n.H }
    : { fx, fy, cx, cy, width: n.W, height: n.H };
  return { worldFromCam: out, K };
}

export class NativeArSession {
  /** The native camera is shown aspect-fill (cropped like a <video> with object-cover), not stretched to the view. */
  readonly stretchToView = false;
  /** Set once the Android shell delivers ARCore depth with its frames. */
  depthAvailable = false;
  session: object | null = null;
  onPose: ((worldFromCam: Mat4, K: XrIntrinsics) => void) | null = null;
  onIntrinsics?: (K: XrIntrinsics) => void;
  wantTrack: (() => number) | null = null;
  onTrackFrame: ((g: XrGrab) => void) | null = null;
  onEnd: (() => void) | null = null;
  /** ARCore initialising (no pose, RGB still flows) or a native error ('ERROR:stage:Class') */
  onStatus: ((s: string) => void) | null = null;
  timeouts = 0;
  private firstFrame: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private nextId = 1;
  private trackPending = false;
  private pending = new Map<number, { resolve: (g: XrGrab) => void; reject: (e: Error) => void; track: boolean; timer: number }>();

  /** iPhone shell: WKWebView message handler; Android shell: a JavascriptInterface (JSON string). */
  static available(): boolean {
    return !!(window as any).webkit?.messageHandlers?.visionAR || !!(window as any).VisionARAndroid;
  }
  static async supported(): Promise<boolean> { return NativeArSession.available(); }

  private post(msg: object) {
    const w = window as any;
    if (w.webkit?.messageHandlers?.visionAR) w.webkit.messageHandlers.visionAR.postMessage(msg);
    else w.VisionARAndroid.postMessage(JSON.stringify(msg));
  }

  async start(_root: HTMLElement): Promise<void> {
    if (!NativeArSession.available()) throw new Error('Native AR shell not present.');
    (window as any).__visionAR = {
      pose: (n: Native) => {
        const p = portraitFromSensor(n);
        this.onPose?.(p.worldFromCam, p.K);
        const w = !this.trackPending ? this.wantTrack?.() || 0 : 0;
        if (w) this.request(w, true);
      },
      frame: (m: Native & { id: number; jpeg: string; width?: number; sensorOriented?: boolean; depth?: NativeDepth }) => { void this.onFrame(m); },
      ended: (reason?: string) => { this.firstFrame?.reject(new Error(reason || 'AR ended')); this.finish(); },
      // guide FIX 01/04: first real camera draw, ARCore initialising (RGB still flows), native errors
      status: (st: string) => {
        if (st === 'FIRST_FRAME_READY') this.firstFrame?.resolve();
        else if (st.startsWith('ERROR')) this.onStatus?.(st);
        else this.onStatus?.(st);
        const w = !this.trackPending ? this.wantTrack?.() || 0 : 0;   // frames keep flowing without an ARCore pose
        if (w && this.session) this.request(w, true);
      },
    };
    this.session = {};
    // guide FIX 01: listeners first, then start; resolve only on the first real camera frame (bounded)
    const ready = new Promise<void>((resolve, reject) => { this.firstFrame = { resolve, reject }; });
    this.post({ cmd: 'start' });
    let timer = 0;
    try {
      await Promise.race([ready, new Promise<void>((_, rej) => { timer = window.setTimeout(() => rej(new Error('no camera frame from AR within 10 s')), 10000); })]);
    } catch (e) {
      this.post({ cmd: 'stop' });
      this.finish();
      throw e;
    } finally {
      window.clearTimeout(timer);
      this.firstFrame = null;
    }
  }

  async end(): Promise<void> {
    if (!this.session) return;
    this.post({ cmd: 'stop' });
    this.finish();
  }

  /**
   * Display background blur (Android shell): camera pixels deeper than `farMm` (the far side of the tracked part plus
   * a margin) are blurred on screen; the part and everything in front of it stay sharp. 0 = the shell picks the
   * nearest surface at the image centre (before the lock).
   */
  setFocusFar(farMm: number) {
    if (this.session && (window as any).VisionARAndroid) this.post({ cmd: 'focus', farMm: Math.round(farMm) });
  }

  /**
   * Android shell: hand the twin mesh (mm) to the native AR view, which then draws it in the same GPU frame as the
   * camera image (no overlay lag: the twin cannot trail the part when the phone moves). Returns false elsewhere.
   */
  sendTwin(vertices: ArrayLike<number>, faces: ArrayLike<number>, creases: ArrayLike<number>, color: string): boolean {
    if (!this.session || !(window as any).VisionARAndroid || vertices.length / 3 >= 65535) return false;   // 16-bit indices
    this.post({ cmd: 'twin', v: b64(new Float32Array(vertices)), f: b64(new Uint32Array(faces)), e: b64(new Float32Array(creases)), color });
    return true;
  }

  /** Part pose in the AR world (mm, row-major 4x4 object -> world), or null to hide the native twin. */
  setAnchor(worldFromObj: Mat4 | null, alpha: number) {
    if (!this.session || !(window as any).VisionARAndroid) return;
    this.post({ cmd: 'anchor', T: worldFromObj ? worldFromObj.flat() : null, alpha });
  }

  grab(width: number, timeoutMs = 5000): Promise<XrGrab> {
    return new Promise((resolve, reject) => {
      if (!this.session) { reject(new Error('AR session not running')); return; }
      const id = this.nextId++;
      const timer = window.setTimeout(() => {
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        this.timeouts++;
        reject(new Error('Native capture timed out'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, track: false, timer });
      try {
        this.post({ cmd: 'frame', id, width: Math.round(width) });
      } catch (e) {
        const p = this.pending.get(id);
        if (p) {
          this.pending.delete(id);
          window.clearTimeout(p.timer);
          reject(e instanceof Error ? e : new Error('Native frame request failed'));
        }
      }
    });
  }

  private request(width: number, track: boolean): number {
    const id = this.nextId++;
    if (track) {
      this.trackPending = true;
      const timer = window.setTimeout(() => {
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        this.trackPending = false;
        this.timeouts++;
      }, 1500);
      this.pending.set(id, { resolve: (g) => this.onTrackFrame?.(g), reject: () => undefined, track: true, timer });
    }
    this.post({ cmd: 'frame', id, width: Math.round(width) });
    return id;
  }

  private async onFrame(m: Native & { id: number; jpeg: string; width?: number; sensorOriented?: boolean; depth?: NativeDepth }) {
    const p = this.pending.get(m.id);
    if (!p) return;
    this.pending.delete(m.id);
    window.clearTimeout(p.timer);
    if (p.track) this.trackPending = false;
    let bmp: ImageBitmap | null = null;
    try {
      const bytes = Uint8Array.from(atob(m.jpeg), (c) => c.charCodeAt(0));
      bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      if (m.sensorOriented) {
        // Android: the JPEG is the sensor (landscape) image: rotate 90 deg clockwise to upright and scale to the
        // requested width in one draw ((x, y) -> s * (H - y, x))
        const r = rotOf(m.rot), swap = r === 90 || r === 270;
        const s = (m.width || (swap ? bmp.height : bmp.width)) / (swap ? bmp.height : bmp.width);
        c.width = Math.round((swap ? bmp.height : bmp.width) * s); c.height = Math.round((swap ? bmp.width : bmp.height) * s);
        if (r === 90) ctx.setTransform(0, s, -s, 0, s * bmp.height, 0);
        else if (r === 270) ctx.setTransform(0, -s, s, 0, 0, s * bmp.width);
        else if (r === 180) ctx.setTransform(-s, 0, 0, -s, s * bmp.width, s * bmp.height);
        else ctx.setTransform(s, 0, 0, s, 0, 0);
        ctx.drawImage(bmp, 0, 0);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      } else {
        c.width = bmp.width; c.height = bmp.height;
        ctx.drawImage(bmp, 0, 0);
      }
      const rgba = ctx.getImageData(0, 0, c.width, c.height).data as Uint8ClampedArray<ArrayBuffer>;
      const { worldFromCam, K } = portraitFromSensor(m);
      this.onIntrinsics?.(K);   // full-res camera intrinsics, also before ARCore tracks (no pose callbacks yet)
      const s = c.width / K.width;
      const depth = undefined;   // RGB-only: depth / ToF not used
      this.depthAvailable = !!depth;
      p.resolve({ poseValid: (m as { poseValid?: boolean }).poseValid !== false,  rgba, width: c.width, height: c.height, worldFromCam, depth,
                  K: { fx: K.fx * s, fy: K.fy * s, cx: K.cx * s, cy: K.cy * s, width: c.width, height: c.height } });
    } catch (e) {
      p.reject(e instanceof Error ? e : new Error('frame decode failed'));
    } finally {
      bmp?.close?.();
    }
  }

  private finish() {
    if (!this.session) return;
    this.session = null;
    this.trackPending = false;
    for (const p of this.pending.values()) {
      window.clearTimeout(p.timer);
      p.reject(new Error('AR session ended'));
    }
    this.pending.clear();
    this.onEnd?.();
  }
}
