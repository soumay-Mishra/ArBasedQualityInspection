import { canMeasure, displayCamera, plausible } from '../../tracking/inspectionGuard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture, Camera, ChevronLeft, ChevronRight, Crosshair, Flag, Flashlight, GitBranch, Home, Layers, Loader2, MapPin,
  Box, Ruler, ScanLine, Scissors, Settings2, SlidersHorizontal, Sparkles, Wrench, X, CheckCircle2, AlertCircle, RefreshCw
} from 'lucide-react';
import { api } from '../../services/api';
import { arApi, EdgeDeviation, PointInput } from '../../services/arApi';
import { ARPointRec, ARProject, FeatureMeasurement, ARSessionRec, TwinFeatureSet, TwinManifest } from '../../types';
import { TwinOverlay, ClipMode, OverlayStyle, TwinTap } from '../../components/TwinOverlay';
import { lockCameraFocusAndExposure, focusAt, openArCameraStream, streamSettings } from '../../utils/cameraStream';
import {
  CalibratedIntrinsics, assumedIntrinsics, cacheCalibration, cachedCalibration, coverWindow, fromServerRecord,
  getDeviceFingerprint, scaleIntrinsics
} from '../../utils/cameraCalibration';
import { Mat4, poseFromViewpoint, poseMul, se3Exp } from '../../tracking/modelTracker';
import { InspectionMode, PoseFilter, modePose } from '../../tracking/poseFilter';
import { bankKey, loadBank, saveBank } from '../../utils/bankCache';
import { fetchServerBank } from '../../tracking/serverBank';
import { ImuPredictor } from '../../tracking/imuPredictor';
import { normalizeLighting } from '../../utils/lighting';
import { XrCameraSession, XrIntrinsics, rigidInverse } from '../../tracking/xrSession';
import { NativeArSession } from '../../tracking/nativeAr';
import { WorldPoseFuser } from '../../tracking/worldFusion';
import { chooseZoom } from '../../tracking/zoomPolicy';
import { AutoCalibrationState, CalibrationSource, CameraAutoCalibrator, FocalRefiner } from '../../utils/autoCalibration';
import { RegistrationController, RegistrationState } from '../../tracking/registration';
import { InspectionPointPanel } from './InspectionPointPanel';
import { ObservationCapture } from './ObservationCapture';

interface SessionScreenProps {
  sessionUid: string;
  onHome: () => void;
  onOpenReport: (sessionUid: string) => void;
}

type Tool = 'DEVIATION' | 'CLIPPING' | 'MEASURE' | 'ADVANCED' | 'LENS';
const TRACK_W = 640;
const INIT_W = 640;   // tested 512: fewer locks on the demo photos (2 of 11 vs 5), not faster -> keep full size

/** Camera rotation D (3x3, camera(then) -> camera(now)) applied to a pose (camera <- part). */
function rotatePose(D: number[][], P: Mat4): Mat4 {
  const out: Mat4 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 1]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) out[i][j] = D[i][0] * P[0][j] + D[i][1] * P[1][j] + D[i][2] * P[2][j];
  return out;
}
const CLASS_COLOR: Record<string, string> = { NOK: '#ef4444', OK: '#22c55e', NEUTRAL: '#e5e7eb' };

/**
 * AR inspection session (Twyn View parity, plan.md Phases 5-7, 9, 10): init guide -> automatic lock ->
 * tracking, Twyn-style overlay, tools, steps, inspection points, observation captures, measurement, leave.
 */
export const SessionScreen: React.FC<SessionScreenProps> = ({ sessionUid, onHome, onOpenReport }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const devCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const bankWorkerRef = useRef<Worker | null>(null);
  const ctrlRef = useRef<RegistrationController | null>(null);
  const busyRef = useRef(false);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackCanvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const edgeStatsRef = useRef<Map<number, { hit: number; n: number; u: number; v: number; X: number; Y: number; Z: number }>>(new Map());
  // confirmed defects (twin frame, mm): latched once seen on a stable lock, drawn as small red circles stuck to the twin
  const [defects, setDefects] = useState<{ id: string; p: [number, number, number] }[]>([]);
  const defectCandRef = useRef<Map<string, { p: [number, number, number]; hits: number; seen: number; views: [number, number, number][] }>>(new Map());
  const lastTrackSizeRef = useRef({ w: TRACK_W, h: 360 });
  // measurement: the keyframe image must be tracked itself, so pose and image belong to the same instant
  const measureReqRef = useRef<{ frame: HTMLCanvasElement; world?: Mat4; id?: number; reject: (e: Error) => void; resolve: (r: { pose: Mat4; inlierRatio: number; rmsPx: number; rmsMm?: number; coverage: number }) => void } | null>(null);
  const trackLogRef = useRef<{ t: number; state: string; inl: number; rms: number; rmsMm?: number; cov: number; region?: number; sil?: number; bank?: boolean; init?: string; ms: number }[]>([]);

  const [session, setSession] = useState<ARSessionRec | null>(null);
  const [project, setProject] = useState<ARProject | null>(null);
  const projectRef = useRef<ARProject | null>(null);
  projectRef.current = project;
  const [manifest, setManifest] = useState<TwinManifest | null>(null);
  const [features, setFeatures] = useState<TwinFeatureSet | null>(null);
  const [K, setK] = useState<CalibratedIntrinsics | null>(null);
  const lastFocusRef = useRef(0);
  const KRef = useRef<CalibratedIntrinsics | null>(null);           // read by the tracking loop (no restart on refinement)
  KRef.current = K;
  const hasK = K !== null;
  const autoCalRef = useRef<AutoCalibrationState | null>(null);
  const refinerRef = useRef<FocalRefiner>(new FocalRefiner());
  const imuRef = useRef<ImuPredictor>(new ImuPredictor());
  const imuByIdRef = useRef<Map<number, number[][] | null>>(new Map());          // sensor rotation per tracked frame
  const capRwcRef = useRef<Map<number, number[][] | null>>(new Map());            // phone orientation at each frame capture
  const dispRef = useRef<{ pose: Mat4; Rcap: number[][] | null; tracked: boolean } | null>(null);   // last shown result
  const lastGoodRef = useRef<{ id: number; pose: Mat4 } | null>(null);              // previous locked result (sensor check)   // phone motion sensor: keeps the twin anchored in the room
  const [holding, setHolding] = useState(false);   // lock lost: twin held at its last pose while re-acquiring
  const [calSource, setCalSource] = useState<CalibrationSource>('FOV_PRIOR');
  const frameNoRef = useRef(0);
  const [loading, setLoading] = useState({ twin: false, tracker: false, camera: false });
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [regState, setRegState] = useState<RegistrationState>('NOT_TRACKED');
  const [pose, setPose] = useState<Mat4 | null>(null);
  // overlay pose pipeline: tracker -> 6-DoF filter -> inspection mode (free / angle lock / freeze).
  // Measurements always use the tracker's raw, frame-exact pose.
  const filterRef = useRef(new PoseFilter());
  const [inspMode, setInspMode] = useState<InspectionMode>('FREE');
  const inspModeRef = useRef<InspectionMode>('FREE');
  const lockedPoseRef = useRef<Mat4 | null>(null);
  const shownPoseRef = useRef<Mat4 | null>(null);
  const [acquiring, setAcquiring] = useState(0);
  const [clutter, setClutter] = useState(false);   // busy scene (heap of parts): lock only under the guide
  const [quality, setQuality] = useState<{ inlierRatio: number; rmsPx: number; coverage: number; ms: number; rmsMm?: number; sil?: number; depth?: number; fps?: number; latency?: number }>({ inlierRatio: 0, rmsPx: 0, coverage: 0, ms: 0 });
  const fpsRef = useRef<number[]>([]);
  const sentAtRef = useRef(new Map<number, number>());
  const [statsOn, setStatsOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<{ rec: MediaRecorder; timer: number; chunks: Blob[] } | null>(null);

  const [style, setStyle] = useState<OverlayStyle>('TWYN');
  const [opacity, setOpacity] = useState(0.22);
  const opacityRef = useRef(0.22);
  opacityRef.current = opacity;
  const [outlineMm, setOutlineMm] = useState(0.5);
  const [visible, setVisible] = useState(true);
  const [tool, setTool] = useState<Tool | null>(null);
  const [toolsMenu, setToolsMenu] = useState(false);
  const [modelTree, setModelTree] = useState(false);
  const [deviationOn, setDeviationOn] = useState(false);
  const [listOpen, setListOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 900);   // phones: collapsed
  const [clip, setClip] = useState<{ mode: ClipMode; pos: number; flip: boolean }>({ mode: 'NONE', pos: 0.5, flip: false });
  const [torch, setTorch] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  // low-light assistant: tracking image auto-levels every frame; in a dark scene the flashlight turns on by itself
  const torchRef = useRef(false), torchSupRef = useRef(false), torchUserOffRef = useRef(false), darkSinceRef = useRef(0);
  torchRef.current = torch; torchSupRef.current = torchSupported;
  const [lowLight, setLowLight] = useState(false);
  const [lenses, setLenses] = useState<MediaDeviceInfo[]>([]);
  const [measureTaps, setMeasureTaps] = useState<[number, number, number][]>([]);
  const [measuring, setMeasuring] = useState(false);
  // automatic inspection: while the twin is steadily locked, the step's features are measured every few seconds and
  // each result becomes an OK / NOK inspection point (in the report next to the manual ones)
  const [autoInspect, setAutoInspect] = useState(true);
  const [lotMode, setLotMode] = useState(false);
  // Chrome AR mode (WebXR on ARCore): the phone is tracked in the room, the part's room pose is held and refined by
  // the model tracker, so the twin stays on the part while the phone moves (reference-video behaviour)
  // tap-to-select: the operator taps the part to inspect (heap of parts, busy table); init searches there
  const focusRef = useRef<[number, number] | null>(null);
  const [focusPt, setFocusPt] = useState<{ x: number; y: number } | null>(null);
  const [xrOn, setXrOn] = useState(false);
  const [xrSupported, setXrSupported] = useState(false);
  const [arDismissed, setArDismissed] = useState(false);
  const xrRef = useRef<XrCameraSession | NativeArSession | null>(null);
  // Android WebViews can composite the opaque page over the GL camera. Present the
  // decoded tracker frame and matching pose together. ?nativeGl=1 retains GPU mode.
  const preview = useRef<HTMLCanvasElement>(null);
  const direct = useRef(false);
  const generation = useRef(0);
  const lastValid = useRef(-Infinity);
  const lastCamera = useRef(0);
  const [xrNative, setXrNative] = useState(false);
  const xrOnRef = useRef(false);
  const xrCanvasRef = useRef<HTMLCanvasElement>(document.createElement('canvas'));   // last camera image (track size)
  const xrWorldCamRef = useRef<Mat4 | null>(null);       // camera pose of the image in xrCanvas
  const xrWorldNowRef = useRef<Mat4 | null>(null);       // camera pose of the current display frame
  const xrLastSentRef = useRef<Mat4 | null>(null);       // camera pose of the last image sent to the tracker
  const capWorldRef = useRef(new Map<number, Mat4>());
  const worldObjRef = useRef<Mat4 | null>(null);         // part pose in the room
  const fuserRef = useRef(new WorldPoseFuser());          // multi-view fusion of that pose (no gap from other angles)
  const livePoseRef = useRef<Mat4 | null>(null);         // camera_from_part for the current display frame
  const overlayRenderRef = useRef<(() => void) | null>(null);
  const focusSentRef = useRef(0);
  const arInitShownRef = useRef(false);
  const arHintRef = useRef(0);
  // native twin rendering (Android AR): mesh sent once per AR session, anchor whenever the fused part pose changes
  const twinMeshRef = useRef<{ vertices: number[]; faces: number[]; crease_segments?: number[][][] } | null>(null);
  const nativeTwinRef = useRef(false);
  const hideBodyRef = useRef(false);
  const anchorSentRef = useRef<Mat4 | null | undefined>(undefined);
  const diagRef = useRef({ t: 0, n: 0, burst: 0 });
  const partDiagRef = useRef(150);              // part bounding-box diagonal (mm), from the twin overlay
  const xrSubmitRef = useRef<(() => void) | null>(null);
  const xrDepthRef = useRef<{ data: Float32Array; width: number; height: number } | null>(null);   // ARCore / ToF depth
  const [depthOn, setDepthOn] = useState(false);
  // device check (recommended setup: a phone / tablet with depth): AR running 4 s without depth = image-only device
  const [noDepth, setNoDepth] = useState(false);   // parts in a heap: lock on CAD edges under the guide
  const lockedSinceRef = useRef(0);
  const lotModeRef = useRef(false);
  lotModeRef.current = lotMode;
  const lastAutoRef = useRef(0);
  const measureStepRef = useRef<(() => Promise<void>) | null>(null);
  const [measureMode, setMeasureMode] = useState<'TWIN' | 'EDGE'>('TWIN');
  const [edgeResult, setEdgeResult] = useState<(EdgeDeviation & { hit: TwinTap }) | null>(null);

  const [verdict, setVerdict] = useState<FeatureMeasurement[] | null>(null);
  // features whose last measured deviation is outside the drawing tolerance: red ring on the twin at the feature
  const [dimDefects, setDimDefects] = useState<Record<string, { anchor: [number, number, number]; dev: number }>>({});   // last dimensional check (defect card)
  const [panel, setPanel] = useState<{ point: ARPointRec | null; draft: PointInput } | null>(null);
  const [anchoring, setAnchoring] = useState(false);
  const [capture, setCapture] = useState<{ canvas: HTMLCanvasElement; pointUid: string | null } | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveLater, setLeaveLater] = useState(false);
  const [leaveName, setLeaveName] = useState('');

  /** Current camera image: the video stream, or in AR mode the last WebXR camera image. */
  const frameSrc = (): { el: CanvasImageSource; w: number; h: number } | null => {
    if (xrOnRef.current) {
      const c = xrCanvasRef.current;
      return c.width ? { el: c, w: c.width, h: c.height } : null;
    }
    const v = videoRef.current;
    return v && v.readyState >= 2 && v.videoWidth ? { el: v, w: v.videoWidth, h: v.videoHeight } : null;
  };
  /** Tracking image width: full size once locked (accuracy), smaller while searching (speed). */
  const trackW = () => {
    const st = ctrlRef.current?.currentState;
    return measureReqRef.current || st === 'TRACKING_GOOD' || st === 'DEGRADED' || ctrlRef.current?.holding ? TRACK_W : INIT_W;
  };
  const lowLightRef = useRef(false);
  const setTorchOnRef = useRef<((on: boolean, auto?: boolean) => Promise<void>) | null>(null);
  // zoomed search: while searching, every 2nd frame uses the image centre at full resolution (2x digital zoom) so a
  // part seen from far away still has enough pixels; the camera model is cropped to match (exact geometry)
  const zoomTickRef = useRef(0);
  const zoomForFrameRef = useRef(1);
  const xrFrameKRef = useRef<XrIntrinsics | null>(null);
  const zoomStatRef = useRef<{ acquiring: number; lastZoom: number; extent: number | null; offCentre: number | null }>({ acquiring: 0, lastZoom: 1, extent: null, offCentre: null });
  const zoomByIdRef = useRef(new Map<number, number>());
  const nextZoom = (): number => {
    const c = ctrlRef.current;
    if (!c || measureReqRef.current) return 1;
    const z = zoomStatRef.current;
    // AR mode, searching, part near (measured depth < 50 cm in the image centre): the part is large enough unzoomed,
    // and a 2x crop would cut it off and carry no depth. Search every frame at full view (twice the search rate).
    const d = xrOnRef.current ? xrDepthRef.current : null;
    if (d && c.currentState === 'NOT_TRACKED') {
      const v: number[] = [];
      for (let y = Math.floor(d.height * 0.3); y < d.height * 0.7; y += 2) for (let x = Math.floor(d.width * 0.3); x < d.width * 0.7; x += 2) {
        const q = d.data[y * d.width + x]; if (q > 0) v.push(q);
      }
      if (v.length > 8) { v.sort((a, b) => a - b); if (v[v.length >> 1] < 500) return 1; }
    }
    return chooseZoom({ state: c.currentState, holding: c.holding, acquiring: z.acquiring, lastZoom: z.lastZoom, tick: zoomTickRef.current,
                        extent: z.extent, offCentre: focusRef.current ? null : z.offCentre });
  };
  const flash = (msg: string, ms = 3000) => { setToast(msg); window.setTimeout(() => setToast((t) => (t === msg ? null : t)), ms); };
  const photoPreview = sessionUid === 'erc-photo-preview';
  const readOnly = photoPreview || session?.status === 'FINISHED';

  // ------------------------------------------------------------------ load session, project, twin, tracker
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let s = photoPreview ? null : await arApi.getSession(sessionUid);
        if (s?.status === 'PAUSED') s = await arApi.resume(sessionUid);
        const p: ARProject = s ? await arApi.getProject(s.project_uid) : {
          uid: sessionUid, name: 'ERC photo preview', product_code: 'ERC-PHOTO-V2', description: null, part_class: null,
          initial_viewpoint: {target_mm: [54.6,34,-7], azimuth_deg: 35, elevation_deg: 35, distance_mm: 265, roll_deg: 0},
          matching_threshold: 0.45, overlay_color: '#2f6fe0', steps: [], revision: 1, published: false,
          created_at: null, updated_at: null, session_count: 0
        };
        const [m, f]: [TwinManifest, TwinFeatureSet | null] = photoPreview ?
          [await fetch('/erc-fit-v2/manifest.json').then(res => {
            if (!res.ok) throw new Error('Photo reference unavailable');
            return res.json();
          }), null] : await Promise.all([api.getTwinManifest(p.product_code), api.getTwinFeatures(p.product_code)]);
        if (cancelled) return;
        setSession(s); setProject(p); setManifest(m); setFeatures(f); setLeaveName(s?.name ?? p.name);
        // tracking model and silhouette bank download in parallel (the bank is the largest file)
        const vp0 = p.initial_viewpoint!;
        const bankP = fetchServerBank(m.urls.tracking_model.replace(/\/[^/]+$/, ''), vp0.target_mm);
        const tm = await (await fetch(m.urls.tracking_model)).json();
        twinMeshRef.current = tm;
        const w = new Worker(new URL('../../tracking/tracker.worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (ev) => {
          if (ev.data.type === 'ready') setLoading((l) => ({ ...l, tracker: true }));
        };
        const vp = p.initial_viewpoint!;
        w.postMessage({ type: 'init', vertices: tm.vertices, faces: tm.faces, silhouette: tm.silhouette, target: vp.target_mm, externalBank: true });
        workerRef.current = w;
        // silhouette view bank for any-angle initialisation: from the device cache when this product was opened
        // before, otherwise built on another core and cached, then handed to the tracker
        type Bank = { views: { desc: Float32Array; re: Float32Array; im: Float32Array }[] };
        const sendBank = (bank: Bank) => {
          const transfer: ArrayBuffer[] = [];
          for (const v of bank.views) transfer.push(v.desc.buffer as ArrayBuffer, v.re.buffer as ArrayBuffer, v.im.buffer as ArrayBuffer);
          w.postMessage({ type: 'bank', bank }, transfer);
          if (import.meta.env.DEV) (window as unknown as { __marks?: Record<string, number> }).__marks = { ...((window as unknown as { __marks?: Record<string, number> }).__marks || {}), bank: performance.now() };
        };
        const bKey = bankKey(p.product_code, m.urls.tracking_model, vp.target_mm);
        // 1. built on the server with the twin (no compute on the phone); 2. device cache; 3. build here
        const fromServer = await bankP;
        const cached = fromServer ? null : await loadBank<Bank>(bKey);
        if (fromServer) {
          sendBank(fromServer as unknown as Bank);
        } else if (cached && cached.views?.length) {
          sendBank(cached);
        } else {
          const bw = new Worker(new URL('../../tracking/silhouetteBank.worker.ts', import.meta.url), { type: 'module' });
          bankWorkerRef.current = bw;
          bw.onmessage = async (ev) => {
            if (ev.data.type !== 'bank') return;
            const bank = ev.data.bank as Bank;
            await saveBank(bKey, bank);          // clone stored before the buffers are transferred
            sendBank(bank);
            bw.terminate(); bankWorkerRef.current = null;
          };
          const sm = tm.silhouette || tm;
          bw.postMessage({ type: 'build', vertices: sm.vertices, faces: sm.faces, target: vp.target_mm });
        }
        const guide = poseFromViewpoint(vp.azimuth_deg, vp.elevation_deg, vp.distance_mm, vp.target_mm, vp.roll_deg);
        ctrlRef.current = new RegistrationController(guide, { matchingThreshold: p.matching_threshold, guideTarget: vp.target_mm });
        setPose(guide);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Session could not be loaded.');
      }
    })();
    return () => {
      cancelled = true;
      workerRef.current?.terminate();
      bankWorkerRef.current?.terminate();
      workerRef.current = null;
    };
  }, [sessionUid]);

  // ------------------------------------------------------------------ camera + intrinsics
  const startCamera = useCallback(async (deviceId?: string) => {
    try {
      invalidate();
      KRef.current = null;
      setK(null);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      // after AR mode the native AR session may still hold the camera for a moment: retry before reporting an error
      let stream: MediaStream | null = null;
      for (let attempt = 0; ; attempt++) {
        try { stream = await openArCameraStream(deviceId); break; } catch (err) {
          if (attempt >= 5) throw err;
          await new Promise((r) => window.setTimeout(r, 400 + 300 * attempt));
        }
      }
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      v.muted = true;
      v.playsInline = true;
      await v.play().catch(() => undefined);
      void lockCameraFocusAndExposure(stream);   // continuous autofocus + exposure from the start (sharp edges)
      const settings = streamSettings(stream);
      const w = settings?.width || 1280, h = settings?.height || 720;
      // automatic calibration every time the camera opens: board calibration, else this device's self-refined
      // focal length, else the field-of-view prior; refined further while the twin is locked (FocalRefiner)
      const cal = await new CameraAutoCalibrator().resolve(settings ? { ...settings, width: w, height: h } : undefined);
      autoCalRef.current = cal;
      refinerRef.current = new FocalRefiner();
      if (cal.source === 'BOARD') refinerRef.current.done = true;
      setCalSource(cal.source);
      setK(cal.K);
      const caps = (stream.getVideoTracks()[0].getCapabilities?.() || {}) as MediaTrackCapabilities & { torch?: boolean };
      setTorchSupported(!!caps.torch);
      setTorch(false);
      const devs = await navigator.mediaDevices.enumerateDevices();
      setLenses(devs.filter((d) => d.kind === 'videoinput'));
      setLoading((l) => ({ ...l, camera: true }));
      ctrlRef.current?.reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Camera unavailable.');
    }
  }, []);

  useEffect(() => {
    void startCamera();
    const imu = imuRef.current;
    void imu.start();
    // iOS asks for motion-sensor permission only from a tap
    const ask = () => { void imu.start(); };
    window.addEventListener('pointerdown', ask, { once: true });
    return () => { streamRef.current?.getTracks().forEach((t) => t.stop()); imu.stop(); window.removeEventListener('pointerdown', ask); };
  }, [startCamera]);

  // ------------------------------------------------------------------ Chrome AR mode (WebXR + ARCore)
  useEffect(() => { if (NativeArSession.available()) setXrSupported(true); else void XrCameraSession.supported().then(setXrSupported); }, []);

  const invalidate = () => {
    generation.current++;
    lastValid.current = -Infinity;
    lockedSinceRef.current = 0;
    dispRef.current = null;
    livePoseRef.current = worldObjRef.current = null;
    filterRef.current.reset();
    fuserRef.current.reset();
    ctrlRef.current?.reset();
    setHolding(false);
    setRegState('NOT_TRACKED');
    setPose(ctrlRef.current?.guidePose ?? null);
    setVerdict(null);
    setEdgeResult(null);
    setDimDefects({});
    setDefects([]);
    defectCandRef.current.clear();
    defectsLatchedRef.current.clear();
    edgeStatsRef.current.clear();
    inspModeRef.current = 'FREE';
    lockedPoseRef.current = null;
    setInspMode('FREE');
    const c = devCanvasRef.current;
    c?.getContext('2d')?.clearRect(0,0,c.width,c.height);
    if (xrRef.current instanceof NativeArSession) xrRef.current.setAnchor(null,0);
    anchorSentRef.current = null;
  };
  const stopXr = () => { void xrRef.current?.end(); };
  const startXr = async () => {
    const root = viewportRef.current;
    if (!root || xrRef.current) return;
    // iPhone: our native ARKit shell; Android: WebXR on ARCore in Chrome
    const xr = NativeArSession.available() ? new NativeArSession() : new XrCameraSession();
    setXrNative(xr instanceof NativeArSession);
    nativeTwinRef.current = false; anchorSentRef.current = undefined;
    invalidate();
    // Android app: the native AR view shows the live camera (full frame rate) and draws the twin in the same frame,
    // anchored in the room. The tracker-frame preview ('direct', black until the first result, few fps) only on
    // request (?direct) for diagnosis.
    direct.current = !!(window as any).VisionARAndroid && new URLSearchParams(location.search).has('direct');
    if (!direct.current && xr instanceof NativeArSession && twinMeshRef.current) {
      const tm = twinMeshRef.current;
      const cr = (tm.crease_segments || []).flat(2);
      nativeTwinRef.current = xr.sendTwin(tm.vertices, tm.faces, cr, project?.overlay_color || '#2f6fe0');
    }
    // ARCore needs the camera: release the browser stream first
    const hadStream = !!streamRef.current;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (hadStream) await new Promise((r) => window.setTimeout(r, 300));   // let the OS release the camera for ARCore
    try {
      await xr.start(root);
    } catch (e) {
      flash(`AR mode not available: ${e instanceof Error ? e.message : 'unknown error'} (camera mode kept)`, 6000);
      void startCamera();
      return;
    }
    xrRef.current = xr;
    invalidate();
    xrOnRef.current = true;
    lastCamera.current = performance.now();
    xrCanvasRef.current.width = 0;
    xrFrameKRef.current = null;
    worldObjRef.current = null; livePoseRef.current = null; xrLastSentRef.current = null; xrWorldCamRef.current = null;
    fuserRef.current.reset();
    capWorldRef.current.clear();
    filterRef.current.reset();
    refinerRef.current.done = true;          // ARCore's factory camera calibration is used as is
    const ctrl = ctrlRef.current;
    if (ctrl) { ctrl.reset(); ctrl.config.anchoredHoldMs = 750; ctrl.anchored = true; }
    setRegState('NOT_TRACKED');
    setXrOn(true);
    let lastK: XrIntrinsics | null = null;
    const depthOnRef = { current: false };
    // the AR camera is alive while ARCore initialises (status) and on every pose: not only when the tracker asks
    if (xr instanceof NativeArSession) xr.onStatus = () => {
      if (xrRef.current !== xr) return;
      lastCamera.current = performance.now();
      if (!arInitShownRef.current) { arInitShownRef.current = true; flash('Starting AR: move the phone slowly for a moment', 2500); }
    };
    arInitShownRef.current = false;
    xr.onPose = (W, Kc) => {
      if (xrRef.current !== xr) return;
      lastCamera.current = performance.now();
      xrWorldNowRef.current = W;
      if (direct.current) return;
      if (!lastK || lastK.width !== Kc.width || lastK.height !== Kc.height || Math.abs(lastK.fy-Kc.fy)>0.005*Kc.fy || Math.abs(lastK.cy-Kc.cy)>2 || Math.abs(lastK.fx - Kc.fx) > 0.005 * Kc.fx || Math.abs(lastK.cx - Kc.cx) > 2) {
        lastK = Kc;
        const k: CalibratedIntrinsics = { ...Kc, metrologyGrade: 'SCREENING', source: 'AUTO_REFINED' };
        KRef.current = k;
        setK(k);
        setCalSource('AUTO_REFINED');
      }
      const wo = worldObjRef.current;
      livePoseRef.current = wo ? poseMul(rigidInverse(W), wo) : null;
      if (livePoseRef.current) shownPoseRef.current = livePoseRef.current;
      // Android: the AR view draws the twin itself at the anchored world pose, frame-locked to the camera image
      if (nativeTwinRef.current && xr instanceof NativeArSession) {
        if (wo !== anchorSentRef.current) { xr.setAnchor(wo, Math.max(0.25, opacityRef.current)); anchorSentRef.current = wo; }
        hideBodyRef.current = !!wo;
      }
      overlayRenderRef.current?.();
      // display blur behind the part (Android shell): far side of the part + margin, 4x a second
      const nowB = performance.now();
      if (xr instanceof NativeArSession && nowB - focusSentRef.current > 250) {
        focusSentRef.current = nowB;
        const lp = livePoseRef.current, dg = partDiagRef.current;
        xr.setFocusFar(lp && lp[2][3] > 0 ? lp[2][3] + 0.5 * dg + 60 : 0);
      }
    };
    xr.wantTrack = () => {
      if (busyRef.current || !xrSubmitRef.current) return 0;
      zoomForFrameRef.current = nextZoom();
      return trackW() * zoomForFrameRef.current;
    };
    xr.onTrackFrame = (g) => {
      if (xrRef.current !== xr || busyRef.current) return;
      lastCamera.current = performance.now();
      if (direct.current) {
        const k: CalibratedIntrinsics = { ...g.K, metrologyGrade: 'SCREENING', source: 'AUTO_REFINED' };
        KRef.current = k;
        setK(k);
        setCalSource('AUTO_REFINED');
      }
      const c = xrCanvasRef.current;
      if (c.width !== g.width || c.height !== g.height) { c.width = g.width; c.height = g.height; }
      c.getContext('2d')!.putImageData(new ImageData(g.rgba, g.width, g.height), 0, 0);
      xrWorldCamRef.current = g.worldFromCam;
      xrFrameKRef.current = g.K;
      xrDepthRef.current = g.depth ?? null;
      if (!!g.depth !== depthOnRef.current) { depthOnRef.current = !!g.depth; setDepthOn(!!g.depth); }
      // field diagnostics: while searching, bursts of 5 consecutive raw tracker frames every 4 s go to the PC
      // (max 150 per session) so a failed acquisition on this phone can be replayed offline, lock timing included
      const nowD = performance.now(), dg = diagRef.current;
      if (!photoPreview && ctrlRef.current?.currentState !== 'TRACKING_GOOD' && dg.n < 150 && (dg.burst > 0 || nowD - dg.t > 4000)) {
        if (dg.burst === 0) { dg.burst = 5; dg.t = nowD; }
        dg.burst--; dg.n++;
        const d = g.depth;
        const u16 = d ? Uint16Array.from(d.data, (v) => (v > 0 && v < 65535 ? Math.round(v) : 0)) : null;
        const meta = { K: g.K, worldFromCam: g.worldFromCam, width: g.width, height: g.height, depthW: d?.width ?? 0, depthH: d?.height ?? 0,
                       state: ctrlRef.current?.currentState ?? null, focus: focusRef.current, t: Date.now() };
        c.toBlob((b) => { if (b) void arApi.addDiagFrame(sessionUid, b, meta, u16).catch(() => undefined); }, 'image/png');
      }
      xrSubmitRef.current?.();
    };
    xr.onEnd = () => {
      if (xrRef.current !== xr) return;
      invalidate();
      direct.current = false;
      xrCanvasRef.current.width = 0;
      nativeTwinRef.current = false; hideBodyRef.current = false; anchorSentRef.current = undefined;
      xrRef.current = null;
      xrOnRef.current = false;
      xrDepthRef.current = null;
      setDepthOn(false);
      worldObjRef.current = null; livePoseRef.current = null;
      const c = ctrlRef.current;
      if (c) { c.config.anchoredHoldMs = 8000; c.reset(); }
      setXrOn(false);
      setRegState('NOT_TRACKED');
      refinerRef.current.done = false;
      void startCamera();
    };
    flash('AR mode: point at the part. Once locked, the twin stays on it while you move.', 4500);
  };
  useEffect(() => () => {
    const xr = xrRef.current;
    xrRef.current = null;
    void xr?.end();
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now();
      // the operator chose AR: never leave it silently while ARCore starts (it needs a little motion first). Hint every
      // 5 s; only a camera that delivers nothing at all for 25 s falls back to the normal camera.
      const quiet = now - lastCamera.current;
      if (xrOnRef.current && quiet > 25000) {
        stopXr();
        flash('AR camera did not start. Using the normal camera.');
      } else if (xrOnRef.current && quiet > 5000 && Math.floor(quiet / 5000) !== arHintRef.current) {
        arHintRef.current = Math.floor(quiet / 5000);
        flash('AR is starting: move the phone slowly over the table', 3000);
      } else if (Number.isFinite(lastValid.current) && now-lastValid.current > 1500) {
        invalidate();
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, []);

  // ------------------------------------------------------------------ tracking loop (worker)
  useEffect(() => {
    if (!loading.tracker || !loading.camera || !hasK) return;
    busyRef.current = false;
    const w = workerRef.current!;
    let stop = false;
    let id = generation.current * 1000000;
    let submittedGeneration = -1;
    let lastVideoTime = -1;
    const onResult = (ev: MessageEvent) => {
      if (ev.data.type !== 'result' || ev.data.id !== id) return;
      busyRef.current = false;
      const req = measureReqRef.current;
      const stale = submittedGeneration !== generation.current ||
        performance.now() - (sentAtRef.current.get(ev.data.id) ?? -Infinity) > 1500;
      if (req && req.id === ev.data.id) {
        lastViewRef.current = { inView: ev.data.displayInView, extent: ev.data.displayExtent, t: performance.now() };
        if (stale || !plausible({ ...ev.data, extent: ev.data.displayExtent, inView: ev.data.displayInView }, true)) {
          req.reject(new Error('Frame expired or part outside the view. Retry.'));
          measureReqRef.current = null;
          return;
        }
        measureReqRef.current = null;
        req.resolve({ pose: ev.data.pose, inlierRatio: ev.data.inlierRatio, rmsPx: ev.data.rmsPx, rmsMm: ev.data.rmsMm, coverage: ev.data.coverage });
        return;
      }
      if (stale) return;
      if (direct.current && xrOnRef.current && preview.current) {
        const src = xrCanvasRef.current, dst = preview.current;
        if (src.width && src.height) {
          if (dst.width !== src.width || dst.height !== src.height) {
            dst.width = src.width;
            dst.height = src.height;
          }
          dst.getContext('2d')!.drawImage(src, 0, 0);
        }
      }
      const ctrl = ctrlRef.current;
      if (!ctrl) return;
      if (!xrOnRef.current && ev.data.focalProbe && autoCalRef.current) {
        const corr = refinerRef.current.add(ev.data.focalProbe);
        if (corr) {
          const cal = autoCalRef.current;
          cal.focalScale *= corr;
          cal.K = CameraAutoCalibrator.withScale(cal.K, corr, 'AUTO_REFINED');
          cal.source = 'AUTO_REFINED';
          KRef.current = cal.K;
          ctrl.rescaleDepth(corr);
          filterRef.current.reset();
          CameraAutoCalibrator.saveScale(cal.deviceKey, cal.focalScale);
          setCalSource('AUTO_REFINED');
          setK(cal.K);
        }
      }
      // sensor self-check: compare the phone rotation with the rotation the tracker saw between two locked frames
      if (!xrOnRef.current && ctrl.currentState === 'TRACKING_GOOD' && ev.data.inlierRatio >= 0.5) {
        const lg = lastGoodRef.current, Dm = imuByIdRef.current.get(ev.data.id);
        const R = (P: Mat4) => [0, 1, 2].map((i) => [P[i][0], P[i][1], P[i][2]]);
        if (lg && lg.id === ev.data.id - 1 && Dm) imuRef.current.vote(R(lg.pose), R(ev.data.pose), Dm);
        lastGoodRef.current = { id: ev.data.id, pose: ev.data.pose };
      } else {
        lastGoodRef.current = null;
      }
      ctrl.config.requireSilhouette = !!ev.data.bankReady;
      ctrl.config.heapMode = lotModeRef.current;
      // a zoomed frame is a centred crop: size on screen and distance from the centre are zf x larger in it than in
      // the full view the operator sees; the lock gates (centred part, fits on screen) are about the full view
      const zf0 = zoomByIdRef.current.get(ev.data.id) ?? 1;
      const upd = ctrl.update({ pose: ev.data.pose, inlierRatio: ev.data.inlierRatio, rmsPx: ev.data.rmsPx, rmsMm: ev.data.rmsMm, region: ev.data.region, silIoU: ev.data.silIoU, clutter: ev.data.clutter,
                                extent: ev.data.displayExtent,
                                offCentre: typeof ev.data.offCentre === 'number' ? ev.data.offCentre / zf0 : ev.data.offCentre,
                                inView: ev.data.displayInView, partMin: ev.data.partMin, depthScore: ev.data.depthScore, peak: ev.data.peak, coverage: ev.data.coverage, samples: [], converged: true }, performance.now());
      setRegState(upd.state);
      if (upd.state === 'TRACKING_GOOD') lastValid.current = sentAtRef.current.get(ev.data.id) ?? -Infinity;
      else {
        if (Number.isFinite(lastValid.current)) {
          generation.current++;
          lastValid.current = -Infinity;
        }
        setVerdict(null);
        setEdgeResult(null);
        setDimDefects({});
        setDefects([]);
        defectCandRef.current.clear();
        defectsLatchedRef.current.clear();
      }
      {
        const zf = zoomByIdRef.current.get(ev.data.id) ?? 1;
        zoomByIdRef.current.delete(ev.data.id);
        zoomStatRef.current = { acquiring: upd.state === 'NOT_TRACKED' ? upd.goodStreak : 0, lastZoom: zf,
          extent: typeof ev.data.extent === 'number' ? ev.data.extent / zf : null,
          offCentre: typeof ev.data.offCentre === 'number' ? ev.data.offCentre / zf : null };
      }
      if (upd.state !== 'TRACKING_GOOD') lockedSinceRef.current = 0;
      else if (!lockedSinceRef.current) lockedSinceRef.current = performance.now();
      let shown = upd.state === 'TRACKING_GOOD' ? upd.pose : ctrl.guidePose;
      const tracked = upd.state === 'TRACKING_GOOD';
      if (xrOnRef.current) {
        // AR mode: the part's pose in the room = camera pose at capture x tracked pose; filtered in the room, so phone
        // motion never shows up as twin motion; drawn every display frame from the live camera pose
        const Wc = capWorldRef.current.get(ev.data.id);
        capWorldRef.current.delete(ev.data.id);
        if (direct.current) {
          livePoseRef.current = worldObjRef.current = null;
          shown = tracked ? modePose(inspModeRef.current, upd.pose, lockedPoseRef.current) : ctrl.guidePose;
        } else if (!tracked) {
          worldObjRef.current = null;
          fuserRef.current.reset();
        } else if (Wc && !(inspModeRef.current === 'FREEZE' && worldObjRef.current)) {
          // every registered view refines the room pose: precise across the image, loose along the viewing ray;
          // views from other angles remove the depth error (no gap when walking around the part)
          const good = upd.state === 'TRACKING_GOOD';
          const degraded = upd.state === 'DEGRADED' && ev.data.inlierRatio >= 0.35;
          if (good || degraded || !worldObjRef.current) {
            if (ev.data.init || upd.justLocked) fuserRef.current.reset();
            const z = Math.max(50, upd.pose[2][3]);
            worldObjRef.current = fuserRef.current.add(poseMul(Wc, upd.pose), Wc, {
              sigmaAcrossMm: Math.max(0.5, Math.min(3, ev.data.rmsMm ?? 1)),
              sigmaAlongMm: Math.max(4, 0.03 * z),
              weight: good ? 1 : 0.3,
            });
          }
        }
        const Wn = xrWorldNowRef.current;
        if (worldObjRef.current && Wn) shown = poseMul(rigidInverse(Wn), worldObjRef.current);
        livePoseRef.current = worldObjRef.current && Wn ? shown : null;
        dispRef.current = null;
      } else {
      // a new global initialisation is a deliberate jump: restart the filter on it instead of rejecting it as an outlier
      if (!tracked || upd.justLocked || ev.data.init) filterRef.current.reset();
      else shown = filterRef.current.update(upd.pose, performance.now(), ev.data.rmsPx);
      if (tracked) shown = modePose(inspModeRef.current, shown, lockedPoseRef.current);
      // latency compensation: the result is for a frame captured earlier; the live picture has moved on with the phone
      const Rcap = capRwcRef.current.get(ev.data.id) ?? null;
      capRwcRef.current.delete(ev.data.id);
      dispRef.current = { pose: shown, Rcap, tracked };
      const Dl = tracked && inspModeRef.current === 'FREE' ? imuRef.current.since(Rcap) : null;
      if (Dl) shown = rotatePose(Dl, shown);
      }
      shownPoseRef.current = shown;
      setPose(shown);
      setAcquiring(upd.state === 'NOT_TRACKED' ? upd.goodStreak : 0);
      setHolding(ctrl.holding);
      setClutter(!!ev.data.clutter);
      {
        // live stats: tracker results per second and end-to-end latency (capture -> result)
        const now = performance.now(), fr = fpsRef.current;
        fr.push(now); while (fr.length && now - fr[0] > 2000) fr.shift();
        const sent = sentAtRef.current.get(ev.data.id); sentAtRef.current.delete(ev.data.id);
        setQuality({ inlierRatio: ev.data.inlierRatio, rmsPx: ev.data.rmsPx, coverage: ev.data.coverage, ms: ev.data.ms,
                     rmsMm: ev.data.rmsMm, sil: ev.data.silIoU, depth: ev.data.depthScore, fps: fr.length / 2, latency: sent ? now - sent : 0 });
      }
      const log = trackLogRef.current;
      log.push({ t: performance.now(), state: upd.state, inl: ev.data.inlierRatio, rms: ev.data.rmsPx, rmsMm: ev.data.rmsMm, cov: ev.data.coverage, region: ev.data.region, sil: ev.data.silIoU, bank: ev.data.bankReady, init: ev.data.init?.method, ms: ev.data.ms });
      if (log.length > 600) log.shift();
      if (import.meta.env.DEV) (window as unknown as { __trackLog?: unknown }).__trackLog = log;
      if (upd.justLocked) {
        focusRef.current = null;
        setFocusPt(null);
        setToast(null);
        void lockCameraFocusAndExposure(videoRef.current?.srcObject as MediaStream | null, true);
      } else if (upd.state === 'NOT_TRACKED' && ev.data.init) {
        void lockCameraFocusAndExposure(videoRef.current?.srcObject as MediaStream | null, false);
      }
      // camera mode: keep the focus point on the locked part (sharp edges at any distance)
      const Kc = KRef.current, nowF = performance.now();
      if (upd.state === 'TRACKING_GOOD' && !xrOnRef.current && Kc && nowF - lastFocusRef.current > 1500) {
        lastFocusRef.current = nowF;
        const P = upd.pose, T = project?.initial_viewpoint?.target_mm ?? [0, 0, 0];
        const c = [0, 1, 2].map((i) => P[i][0] * T[0] + P[i][1] * T[1] + P[i][2] * T[2] + P[i][3]);
        if (c[2] > 1) void focusAt(videoRef.current?.srcObject as MediaStream | null, (Kc.fx * c[0] / c[2] + Kc.cx) / Kc.width, (Kc.fy * c[1] / c[2] + Kc.cy) / Kc.height);
      }
      // deviation statistics per CAD edge (green found / red not found), short memory
      const s = new Float32Array(ev.data.samples);
      const stats = edgeStatsRef.current;
      if (upd.state === 'TRACKING_GOOD') {
        stats.forEach((v) => { v.hit *= 0.85; v.n *= 0.85; });
        for (let i = 0; i < s.length; i += 8) {
          const e = s[i + 4];
          const st = stats.get(e) || { hit: 0, n: 0, u: 0, v: 0, X: s[i + 5], Y: s[i + 6], Z: s[i + 7] };
          st.X = s[i + 5]; st.Y = s[i + 6]; st.Z = s[i + 7];
          // zoomed frames: the crop is centred, so full-view coords = centre + (zoomed - centre) / zoom
          const zf = zoomStatRef.current.lastZoom, tw2 = lastTrackSizeRef.current.w / 2, th2 = lastTrackSizeRef.current.h / 2;
          st.hit += s[i + 2]; st.n += 1; st.u = tw2 + (s[i] - tw2) / zf; st.v = th2 + (s[i + 1] - th2) / zf;
          stats.set(e, st);
        }
      } else {
        stats.clear();
      }
      drawDeviation();
    };
    w.addEventListener('message', onResult);
    const submit = () => {
      if (stop || !KRef.current) return;
      const src = frameSrc();
      const ctrl = ctrlRef.current;
      if (import.meta.env.DEV) { const g = window as unknown as { __marks?: Record<string, number> }; g.__marks = g.__marks || {}; if (!g.__marks.loop) g.__marks.loop = performance.now(); if (src && ctrl && !g.__marks.src) g.__marks.src = performance.now(); }
      if (src && ctrl && !busyRef.current) {
        if (!xrOnRef.current && videoRef.current && !measureReqRef.current) {
          if (lastVideoTime === videoRef.current.currentTime) return;
          lastVideoTime = videoRef.current.currentTime;
        }
        const tw = trackW(), th = Math.round((tw * src.h) / src.w);
        lastTrackSizeRef.current = { w: tw, h: th };
        const c = trackCanvasRef.current;
        c.width = tw; c.height = th;
        const ctx = c.getContext('2d', { willReadFrequently: true })!;
        const req = measureReqRef.current;
        const measuring = !!(req && req.id === undefined);
        const zoom = measuring ? 1 : xrOnRef.current ? zoomForFrameRef.current : nextZoom();
        zoomTickRef.current++;
        const sw = src.w / zoom, sh = src.h / zoom, sx = (src.w - sw) / 2, sy = (src.h - sh) / 2;
        if (measuring) ctx.drawImage(req!.frame, 0, 0, tw, th);
        else ctx.drawImage(src.el, sx, sy, sw, sh, 0, 0, tw, th);
        const rgba = ctx.getImageData(0, 0, tw, th).data;
        const gray = new Float32Array(tw * th);
        // colourfulness (max - min of RGB): steel is grey, skin / coloured backgrounds are not (silhouette init)
        const chroma = new Uint8Array(tw * th);
        for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
          const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
          gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
          chroma[i] = Math.max(r, g, b) - Math.min(r, g, b);
        }
        const lum = normalizeLighting(gray);
        const nowT = performance.now();
        if (lum.dark) {
          if (!darkSinceRef.current) darkSinceRef.current = nowT;
          if (nowT - darkSinceRef.current > 1500 && !xrOnRef.current && torchSupRef.current && !torchRef.current && !torchUserOffRef.current) {
            torchRef.current = true;
            void setTorchOnRef.current?.(true, true);
          }
        } else darkSinceRef.current = 0;
        if (lum.dark !== lowLightRef.current) { lowLightRef.current = lum.dark; setLowLight(lum.dark); }
        // intrinsics of exactly this image: the source camera (AR mode: this frame's own), cropped by the zoom
        const Ks = measuring ? scaleIntrinsics(KRef.current!, req!.frame.width, req!.frame.height)
          : xrOnRef.current && xrFrameKRef.current ? scaleIntrinsics({ ...KRef.current!, ...xrFrameKRef.current }, src.w, src.h)
          : scaleIntrinsics(KRef.current!, src.w, src.h);
        const Kt = measuring ? scaleIntrinsics(Ks, tw, th)
          : scaleIntrinsics({ ...Ks, cx: Ks.cx - sx, cy: Ks.cy - sy, width: sw, height: sh }, tw, th);
        const fz = focusRef.current;
        const focusT: [number, number] | null = fz ? [(fz[0] * src.w - sx) / sw, (fz[1] * src.h - sy) / sh] : null;
        // measured depth of this camera image (AR mode, full view only: not for keyframes or zoomed frames)
        const dm = xrOnRef.current && !measuring && zoom === 1 ? xrDepthRef.current : null;
        const depthMsg = dm ? { data: dm.data.slice(), width: dm.width, height: dm.height } : null;
        busyRef.current = true;
        if (req && req.id === undefined) req.id = id + 1;
        // a measurement frame is always tracked from the locked pose; otherwise the controller decides
        // between guide hypotheses and the global auto-initialization (any viewpoint)
        // phone rotation since the last frame (gyro): move every stored pose with it, so the twin stays on the part
        const imu = imuRef.current;
        if (xrOnRef.current) {
          // exact camera motion from ARCore since the last image sent: move every stored pose of the part with it
          const Wc = req?.world ?? xrWorldCamRef.current;
          if (Wc) {
            capWorldRef.current.set(id + 1, Wc);
            if (capWorldRef.current.size > 20) capWorldRef.current.delete(capWorldRef.current.keys().next().value as number);
            if (xrLastSentRef.current) ctrl.applyCameraMotion(poseMul(rigidInverse(Wc), xrLastSentRef.current));
            xrLastSentRef.current = Wc;
          }
          ctrl.anchored = true;
        } else {
        const Draw = imu.delta();
        imuByIdRef.current.set(id + 1, Draw);
        capRwcRef.current.set(id + 1, imu.current());
        if (capRwcRef.current.size > 20) capRwcRef.current.delete(capRwcRef.current.keys().next().value as number);
        if (imuByIdRef.current.size > 20) imuByIdRef.current.delete(imuByIdRef.current.keys().next().value as number);
        const D = imu.usable(Draw);          // applied only once validated against the tracker (self-check)
        ctrl.anchored = imu.live && !!D;
        if (D && !req) ctrl.applyCameraRotation(D);
        }
        const next = req ? { pose: ctrl.nextStartPose(), global: false } : ctrl.nextRequest(true);
        const vp = projectRef.current?.initial_viewpoint;
        // automatic focal refinement: probe every 2nd locked frame until the refiner has converged
        const probe = !req && ctrl.currentState === 'TRACKING_GOOD' && !refinerRef.current.done && (++frameNoRef.current % 2 === 0);
        sentAtRef.current.set(id + 1, performance.now());
        zoomByIdRef.current.set(id + 1, zoom);
        if (zoomByIdRef.current.size > 30) zoomByIdRef.current.delete(zoomByIdRef.current.keys().next().value as number);
        if (sentAtRef.current.size > 30) sentAtRef.current.delete(sentAtRef.current.keys().next().value as number);
        submittedGeneration = generation.current;
        const view = viewportRef.current;
        const displayK = displayCamera(Ks, view?.clientWidth || Ks.width, view?.clientHeight || Ks.height);
        w.postMessage({ type: 'track', whiteBase: photoPreview, displayK, id: ++id, gray: gray.buffer, width: tw, height: th,
                        focalScales: probe ? refinerRef.current.scales : undefined,
                        K: { fx: Kt.fx, fy: Kt.fy, cx: Kt.cx, cy: Kt.cy, width: tw, height: th }, pose: next.pose,
                        global: next.global, region: ctrl.currentState !== 'TRACKING_GOOD',
                        globalOptions: vp ? { target: vp.target_mm, distanceMm: vp.distance_mm } : undefined,
                        focus: focusT, depth: depthMsg, chroma: chroma.buffer },
                      depthMsg ? [gray.buffer, chroma.buffer, depthMsg.data.buffer] : [gray.buffer, chroma.buffer]);   // segmentation runs on every frame
      }
    };
    xrSubmitRef.current = submit;
    const tick = () => {
      if (stop) return;
      if (!xrOnRef.current) submit();     // AR mode: frames are sent from the XR frame loop
      window.setTimeout(tick, 50);
    };
    tick();
    return () => { stop = true; xrSubmitRef.current = null; w.removeEventListener('message', onResult); };
  }, [loading.tracker, loading.camera, hasK]);

  // ------------------------------------------------------------------ overlay follows the phone between results
  // The tracker delivers a pose every ~0.2-0.3 s; in between the twin is turned with the phone (validated gyro), ~30 Hz,
  // so it sticks to the part while the phone rotates instead of lagging and jumping.
  useEffect(() => {
    let raf = 0, last = 0;
    const step = (t: number) => {
      raf = requestAnimationFrame(step);
      if (t - last < 33) return;
      last = t;
      const d = dispRef.current;
      if (xrOnRef.current || !d || !d.tracked || inspModeRef.current !== 'FREE') return;
      const D = imuRef.current.since(d.Rcap);
      if (!D) return;
      const next = rotatePose(D, d.pose);
      const prev = shownPoseRef.current;
      if (prev && Math.abs(prev[0][3] - next[0][3]) + Math.abs(prev[1][3] - next[1][3]) + Math.abs(prev[0][0] - next[0][0]) + Math.abs(prev[1][2] - next[1][2]) < 0.05) return;
      shownPoseRef.current = next;
      setPose(next);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ------------------------------------------------------------------ guide gestures (Not Tracked)
  // The operator can turn the dimmed twin to the clip's orientation: 1 finger rotates about the clip centre,
  // 2 fingers pinch (distance) / twist (roll) / pan, double tap flips it upside down. The tracker locks as soon as
  // the guide is close; the automatic search keeps running in the background.
  const gestureRef = useRef<{ pts: Map<number, { x: number; y: number }>; lastTap: number; down?: { x: number; y: number; t: number; moved: boolean } }>({ pts: new Map(), lastTap: 0 });
  const moveGuide = (w: number[], dz = 1, pan: [number, number] = [0, 0]) => {
    const ctrl = ctrlRef.current, vp = project?.initial_viewpoint;
    if (!ctrl || !vp || !K) return;
    const g = ctrl.guidePose, T = vp.target_mm;
    const c = [0, 1, 2].map((i) => g[i][0] * T[0] + g[i][1] * T[1] + g[i][2] * T[2] + g[i][3]);
    const toC: Mat4 = [[1, 0, 0, -c[0]], [0, 1, 0, -c[1]], [0, 0, 1, -c[2]], [0, 0, 0, 1]];
    const nz = Math.min(2000, Math.max(60, c[2] * dz));
    const back: Mat4 = [[1, 0, 0, c[0] * (nz / c[2]) + pan[0] * nz / K.fx], [0, 1, 0, c[1] * (nz / c[2]) + pan[1] * nz / K.fy], [0, 0, 1, nz], [0, 0, 0, 1]];
    const next = poseMul(back, poseMul(se3Exp([0, 0, 0, ...w]), poseMul(toC, g)));
    ctrl.reset();
    ctrl.setGuide(next);
    setPose(next);
  };
  const gDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const st = gestureRef.current;
    st.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    st.down = st.pts.size === 1 ? { x: e.clientX, y: e.clientY, t: performance.now(), moved: false } : undefined;
    if (st.pts.size === 1) {
      const now = performance.now();
      if (now - st.lastTap < 300) moveGuide([Math.PI, 0, 0]);        // double tap: flip upside down
      st.lastTap = now;
    }
  };
  const gMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = gestureRef.current;
    const prev = st.pts.get(e.pointerId);
    if (!prev) return;
    if (st.down && Math.hypot(e.clientX - st.down.x, e.clientY - st.down.y) > 10) st.down.moved = true;
    if (st.down && !st.down.moved) return;      // a tap, not (yet) a drag
    const vp = viewportRef.current, fs = frameSrc();
    const scale = vp && fs && K ? K.width / (coverWindow(fs.w, fs.h, vp.clientWidth, vp.clientHeight).scale * fs.w) : 1;
    if (st.pts.size === 1) {
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      moveGuide([dy * 0.008, -dx * 0.008, 0]);                         // ~0.45 deg per screen px
    } else if (st.pts.size === 2) {
      const [idA, idB] = [...st.pts.keys()];
      const a0 = st.pts.get(idA)!, b0 = st.pts.get(idB)!;
      const a1 = e.pointerId === idA ? { x: e.clientX, y: e.clientY } : a0;
      const b1 = e.pointerId === idB ? { x: e.clientX, y: e.clientY } : b0;
      const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y), d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
      const r0 = Math.atan2(b0.y - a0.y, b0.x - a0.x), r1 = Math.atan2(b1.y - a1.y, b1.x - a1.x);
      const mx = ((a1.x + b1.x) - (a0.x + b0.x)) / 2, my = ((a1.y + b1.y) - (a0.y + b0.y)) / 2;
      moveGuide([0, 0, r1 - r0], d1 > 10 && d0 > 10 ? d0 / d1 : 1, [mx * scale, my * scale]);
    }
    st.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const gUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = gestureRef.current;
    st.pts.delete(e.pointerId);
    const d = st.down;
    st.down = undefined;
    if (d && !d.moved && performance.now() - d.t < 350) selectAt(e.clientX, e.clientY);
  };
  /** Tap on the part to inspect: the search looks there first, a lock must be there, and the guide moves there. */
  const selectAt = (clientX: number, clientY: number) => {
    const vp = viewportRef.current, fs = frameSrc(), ctrl = ctrlRef.current, ip = project?.initial_viewpoint;
    if (!vp || !fs || !K || !ctrl || !ip) return;
    const rect = vp.getBoundingClientRect();
    const sx = clientX - rect.left, sy = clientY - rect.top;
    const win = coverWindow(fs.w, fs.h, vp.clientWidth, vp.clientHeight);
    // AR mode: the camera image is aligned with the screen (same field of view), so screen fractions = image fractions
    const stretch = xrOnRef.current && !!xrRef.current?.stretchToView;
    const u = stretch ? sx / vp.clientWidth : (sx / win.scale + win.x) / fs.w;
    const v = stretch ? sy / vp.clientHeight : (sy / win.scale + win.y) / fs.h;
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    focusRef.current = [u, v];
    setFocusPt({ x: sx, y: sy });
    if (!xrOnRef.current) void focusAt(videoRef.current?.srcObject as MediaStream | null, u, v);   // sharp on the tapped part
    const g = ctrl.guidePose, T = ip.target_mm;
    const c = [0, 1, 2].map((i) => g[i][0] * T[0] + g[i][1] * T[1] + g[i][2] * T[2] + g[i][3]);
    if (c[2] > 1) moveGuide([0, 0, 0], 1, [u * K.width - (K.fx * c[0] / c[2] + K.cx), v * K.height - (K.fy * c[1] / c[2] + K.cy)]);
    flash('Part selected: hold still for a moment', 2000);
  };

  // ------------------------------------------------------------------ assisted deviation detection overlay
  const drawDeviation = () => {
    const c = devCanvasRef.current, vp = viewportRef.current, fs = frameSrc();
    if (!c || !vp || !fs) return;
    const W = vp.clientWidth, H = vp.clientHeight;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    if (ctrlRef.current?.currentState !== 'TRACKING_GOOD') return;
    const win = coverWindow(fs.w, fs.h, W, H);
    const s = fs.w / lastTrackSizeRef.current.w;
    const dots = deviationOnRef.current;
    // defects: CAD edges persistently NOT found in the image while the rest of the twin fits well, grouped on the
    // twin (6 mm cells). Only on a stable lock (>= 2 s); a group confirmed on 3 evaluations is latched in place.
    let found = 0, total = 0;
    const cells = new Map<string, { n: number; x: number; y: number; z: number }>();
    const seenPts: [number, number, number][] = [];
    edgeStatsRef.current.forEach((st) => {
      if (st.n < 2) return;
      const ratio = st.hit / st.n;
      total++; if (ratio > 0.5) found++;
      if (dots) {
        ctx.fillStyle = ratio > 0.6 ? '#22c55e' : ratio < 0.3 ? '#ef4444' : '#f59e0b';
        ctx.fillRect((st.u * s - win.x) * win.scale - 1.5, (st.v * s - win.y) * win.scale - 1.5, 3, 3);
      }
      if (ratio > 0.6 && Number.isFinite(st.X)) seenPts.push([st.X!, st.Y!, st.Z!]);
      if (st.n >= 3.5 && ratio < 0.2 && Number.isFinite(st.X)) {
        const k = `${Math.round(st.X / 6)},${Math.round(st.Y / 6)},${Math.round(st.Z / 6)}`;
        const c = cells.get(k) || { n: 0, x: 0, y: 0, z: 0 };
        c.n++; c.x += st.X; c.y += st.Y; c.z += st.Z;
        cells.set(k, c);
      }
    });
    const stable = lockedSinceRef.current && performance.now() - lockedSinceRef.current > 2000;
    if (!stable || total < 40 || found / total < 0.75) return;
    // viewing direction (twin frame) of this evaluation: a defect must be confirmed from 2 clearly different views
    const P = shownPoseRef.current;
    const vd: [number, number, number] | null = P ? (() => {
      const cx = -(P[0][0] * P[0][3] + P[1][0] * P[1][3] + P[2][0] * P[2][3]);
      const cy = -(P[0][1] * P[0][3] + P[1][1] * P[1][3] + P[2][1] * P[2][3]);
      const cz = -(P[0][2] * P[0][3] + P[1][2] * P[1][3] + P[2][2] * P[2][3]);
      const n = Math.hypot(cx, cy, cz) || 1;
      return [cx / n, cy / n, cz / n];
    })() : null;
    const cand = defectCandRef.current;
    cand.forEach((c) => { c.seen++; });
    for (const [k, c] of cells) {
      if (c.n < 3) continue;
      const p: [number, number, number] = [c.x / c.n, c.y / c.n, c.z / c.n];
      // only where the camera clearly SEES this region: edges around it (within 20 mm) are found. A region where
      // nothing is found (dark part on dark shadow, glare) is poor visibility, not a dimensional defect.
      let near = 0;
      for (const q of seenPts) if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 20 && ++near >= 4) break;
      if (near < 4) continue;
      const e = cand.get(k) || { p, hits: 0, seen: 0, views: [] };
      e.p = p; e.hits++; cand.set(k, e);
      if (vd && !e.views.some((w) => w[0] * vd[0] + w[1] * vd[1] + w[2] * vd[2] > 0.978)) e.views.push(vd);   // > 12 deg apart
      if (!photoPreview && (e.views.length >= 2 ? e.hits >= 3 : e.hits >= 6) && !defectsLatchedRef.current.has(k)) {
        defectsLatchedRef.current.add(k);
        setDefects((d) => d.some((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < 6) ? d : [...d, { id: `DEF-${k}`, p }]);
      }
    }
    cand.forEach((c, k) => { if (c.seen - c.hits > 6) cand.delete(k); });   // not persistent: forget
  };
  const deviationOnRef = useRef(false);
  const defectsLatchedRef = useRef(new Set<string>());
  deviationOnRef.current = deviationOn;

  // dev/e2e only: viewport position of a twin point (mm) at the current pose
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __projectTwin?: unknown }).__projectTwin = (p: number[]) => {
      const v = videoRef.current, vp = viewportRef.current;
      if (!pose || !K || !v || !vp || !v.videoWidth) return null;
      const X = pose[0][0] * p[0] + pose[0][1] * p[1] + pose[0][2] * p[2] + pose[0][3];
      const Y = pose[1][0] * p[0] + pose[1][1] * p[1] + pose[1][2] * p[2] + pose[1][3];
      const Z = pose[2][0] * p[0] + pose[2][1] * p[1] + pose[2][2] * p[2] + pose[2][3];
      const s = v.videoWidth / K.width;
      const u = (K.fx * X / Z + K.cx) * s, w = (K.fy * Y / Z + K.cy) * s;
      const win = coverWindow(v.videoWidth, v.videoHeight, vp.clientWidth, vp.clientHeight);
      return { x: (u - win.x) * win.scale, y: (w - win.y) * win.scale };
    };
  }, [pose, K]);

  // ------------------------------------------------------------------ composite (snapshot / capture)
  const composite = (): HTMLCanvasElement | null => {
    const fs = frameSrc(), vp = viewportRef.current;
    if (!fs || !vp) return null;
    const W = vp.clientWidth, H = vp.clientHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    const c = document.createElement('canvas');
    c.width = Math.round(W * pr); c.height = Math.round(H * pr);
    const ctx = c.getContext('2d')!;
    const win = coverWindow(fs.w, fs.h, W, H);
    ctx.drawImage(fs.el, win.x, win.y, win.w, win.h, 0, 0, c.width, c.height);
    // AR mode: the image is the last camera frame, the live overlay is the current display pose. Draw the twin at
    // the pose of THAT frame (same instant as the image) so the capture shows the true alignment.
    const wo = worldObjRef.current, wc = xrWorldCamRef.current;
    const live = livePoseRef.current;
    const hid = hideBodyRef.current;
    if (xrOnRef.current && wo && wc && overlayRenderRef.current) {
      hideBodyRef.current = false;                       // the capture needs the twin drawn into the image
      livePoseRef.current = poseMul(rigidInverse(wc), wo);
      overlayRenderRef.current();
    }
    if (overlayCanvasRef.current) ctx.drawImage(overlayCanvasRef.current, 0, 0, c.width, c.height);
    if (xrOnRef.current && wo && wc && overlayRenderRef.current) { livePoseRef.current = live; hideBodyRef.current = hid; overlayRenderRef.current(); }
    if (devCanvasRef.current) ctx.drawImage(devCanvasRef.current, 0, 0, c.width, c.height);
    return c;
  };

  // ------------------------------------------------------------------ session recording (camera + twin overlay)
  const toggleRecording = () => {
    const cur = recRef.current;
    if (cur) { window.clearInterval(cur.timer); cur.rec.stop(); recRef.current = null; setRecording(false); return; }
    const first = composite();
    if (!first || typeof MediaRecorder === 'undefined') { flash('Recording is not supported on this device'); return; }
    const out = document.createElement('canvas');
    out.width = first.width; out.height = first.height;
    const octx = out.getContext('2d')!;
    const stream = out.captureStream(15);
    const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `inspection_${new Date().toISOString().replace(/[:.]/g, '-')}.${(rec.mimeType || '').includes('mp4') ? 'mp4' : 'webm'}`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      flash('Recording saved');
    };
    const timer = window.setInterval(() => { const c = composite(); if (c) octx.drawImage(c, 0, 0, out.width, out.height); }, 66);
    rec.start(1000);
    recRef.current = { rec, timer, chunks };
    setRecording(true);
    flash('Recording session…');
  };
  useEffect(() => () => { const r = recRef.current; if (r) { window.clearInterval(r.timer); r.rec.stop(); } }, []);

  const snapshot = () => {
    const c = composite();
    if (!c) return;
    c.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `snapshot_${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
    flash('Snapshot saved');
  };

  // ------------------------------------------------------------------ inspection points
  const refresh = async () => setSession(await arApi.getSession(sessionUid));
  const points = session?.points || [];
  const stepIdx = session?.current_step ?? 0;
  const steps = project?.steps || [];
  const stepPoints = points.filter((p) => p.step_index === stepIdx);

  const openNewPoint = () => {
    if (readOnly) return;
    setAnchoring(true);
    flash('Tap the twin to anchor the inspection point (or tap the empty view for an unanchored point).', 4500);
  };

  const onTap = (hit: TwinTap) => {
    if (tool === 'MEASURE') {
      if (measureMode === 'EDGE') { if (!measuring) void measureEdge(hit); return; }
      setMeasureTaps((t) => (t.length >= 2 ? [hit.local] : [...t, hit.local]));
      return;
    }
    if (anchoring) {
      setAnchoring(false);
      setPanel({ point: null, draft: { anchor_mm: hit.local, normal: hit.normal, classification: 'NEUTRAL' } });
    }
  };

  const savePoint = async (input: PointInput) => {
    try {
      if (panel?.point) await arApi.updatePoint(panel.point.uid, input);
      else {
        await arApi.createPoint(sessionUid, { ...input, step_index: stepIdx });
        flash('Success - New Inspection Point created');
      }
      await refresh();
      setPanel(null);
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Saving failed');
    }
  };

  const startCapture = async (current?: PointInput) => {
    const c = composite();
    if (!c) { flash('Camera frame not available'); return; }
    try {
      // persist the panel's unsaved edits first: the panel reloads from the server after the capture
      const p = panel?.point
        ? (current ? await arApi.updatePoint(panel.point.uid, current) : panel.point)
        : await arApi.createPoint(sessionUid, { ...(current || panel?.draft || {}), step_index: stepIdx });
      await refresh();
      setPanel({ point: p, draft: {} });
      setCapture({ canvas: c, pointUid: p.uid });
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Saving failed');
    }
  };

  const saveCapture = async (merged: Blob, sketch: Blob, notes: string) => {
    if (!capture?.pointUid) return;
    const p = await arApi.addCapture(capture.pointUid, merged, sketch, null, notes, pose || undefined);
    setCapture(null);
    await refresh();
    setPanel({ point: p, draft: {} });
    flash('Capture saved');
  };

  // ------------------------------------------------------------------ measurement (Phase 8)
  /** Freeze the full-resolution frame and register exactly this frame (image and pose from the same instant). */
  const registerFrozenFrame = async () => {
    if (photoPreview || !canMeasure(K?.metrologyGrade, ctrlRef.current?.currentState, performance.now()-lastValid.current) || xrOnRef.current) {
      flash('Measurement needs a calibrated camera and a current lock in image mode.');
      return null;
    }
    if (measureReqRef.current || inspModeRef.current !== 'FREE') {
      flash('Use free tracking and wait for any current measurement to finish.');
      return null;
    }
    const epoch = generation.current;
    if (!K || !pose || regState !== 'TRACKING_GOOD' || (!videoRef.current && !xrOnRef.current)) {
      flash('Lock the twin on the part first (Tracking Quality Good).');
      return null;
    }
    const frame = document.createElement('canvas');
    const v = videoRef.current!;
    if (v.readyState < 2 || v.videoWidth !== K.width || v.videoHeight !== K.height) {
      flash('Camera resolution changed. Recalibrate before measuring.');
      return null;
    }
    frame.width = v.videoWidth; frame.height = v.videoHeight;
    frame.getContext('2d')!.drawImage(v, 0, 0);
    const Kf = scaleIntrinsics(K, frame.width, frame.height);
    try {
      const reg = await new Promise<{ pose: Mat4; inlierRatio: number; rmsPx: number; rmsMm?: number; coverage: number }>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('Measurement timed out. Retry.')), 3500);
        measureReqRef.current = { frame, resolve: r => { clearTimeout(timer); resolve(r); },
          reject: e => { clearTimeout(timer); reject(e); } };
      });
      const thr = ctrlRef.current?.config.matchingThreshold ?? 0.45;
      if (reg.inlierRatio < thr || (reg.rmsPx > 2 && !(reg.rmsMm !== undefined && reg.rmsMm <= 1.5))) {
        flash('Keyframe not registered well enough (hold the device still and retry).');
        return null;
      }
      const blob = await new Promise<Blob>((res, rej) => frame.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/png'));
      if (epoch !== generation.current || !canMeasure(KRef.current?.metrologyGrade, ctrlRef.current?.currentState, performance.now()-lastValid.current)) return null;
      return {
        epoch, blob, pose: reg.pose,
        K: { fx: Kf.fx, fy: Kf.fy, cx: Kf.cx, cy: Kf.cy, width: Kf.width, height: Kf.height },
        quality: { inlierRatio: reg.inlierRatio, rmsPx: reg.rmsPx * (Kf.width / lastTrackSizeRef.current.w), coverage: reg.coverage }
      };
    } finally {
      measureReqRef.current = null;
    }
  };

  useEffect(() => {
    if (!autoInspect || readOnly || K?.metrologyGrade !== 'CALIBRATED' || xrOn) return;
    const t = window.setInterval(() => {
      const now = performance.now();
      if (!lockedSinceRef.current || now - lockedSinceRef.current < 1500 || now - lastAutoRef.current < 6000) return;
      if (measuring || panel || inspModeRef.current !== 'FREE') return;
      lastAutoRef.current = now;
      void measureStepRef.current?.();
    }, 500);
    return () => window.clearInterval(t);
  }, [autoInspect, readOnly, measuring, panel, K?.metrologyGrade, xrOn]);

  const measureStep = async () => {
    setMeasuring(true);
    try {
      const f = await registerFrozenFrame();
      if (!f) return;
      const r = await arApi.addKeyframe(sessionUid, f.blob, f.pose, f.K, f.quality);
      if (generation.current !== f.epoch || !canMeasure(KRef.current?.metrologyGrade, ctrlRef.current?.currentState, performance.now()-lastValid.current)) return;
      setSession(r.session);
      setVerdict(r.fused);
      setDimDefects((cur) => {
        const next = { ...cur };
        for (const m of r.fused) {
          const f = features?.features.find((x) => x.id === m.feature_id);
          if (!f || m.deviation_mm === null) continue;
          if (m.decision === 'FAIL') next[m.feature_id] = { anchor: f.anchor_mm, dev: m.deviation_mm };
          else delete next[m.feature_id];
        }
        return next;
      });
      const ok = r.fused.filter((x) => x.actual_mm !== null).length;
      flash(`Measured ${ok}/${r.fused.length} features of this step${K?.metrologyGrade !== 'CALIBRATED' ? ' (screening: camera not calibrated)' : ''}`, 4500);
    } catch (e) {
      flash(e instanceof Error ? `Measurement failed: ${e.message}` : 'Measurement failed');
    } finally {
      setMeasuring(false);
    }
  };

  measureStepRef.current = measureStep;

  /** Measurement Tool, real-edge mode: deviation of the real edge from the twin edge at the tapped point. */
  const measureEdge = async (hit: TwinTap) => {
    setMeasuring(true);
    setEdgeResult(null);
    try {
      const f = await registerFrozenFrame();
      if (!f) return;
      const r = await arApi.edgeDeviation(sessionUid, f.blob, f.pose, f.K, hit.local, hit.normal, f.quality);
      if (generation.current !== f.epoch || !canMeasure(KRef.current?.metrologyGrade, ctrlRef.current?.currentState, performance.now()-lastValid.current)) return;
      setEdgeResult({ ...r, hit });
      if (r.actual_mm === null) flash(r.reason || 'No clear real edge next to the twin outline here.', 4500);
    } catch (e) {
      flash(e instanceof Error ? `Measurement failed: ${e.message}` : 'Measurement failed');
    } finally {
      setMeasuring(false);
    }
  };

  const saveEdgeAsPoint = () => {
    if (!edgeResult || edgeResult.actual_mm === null) return;
    const u = edgeResult.expanded_uncertainty_u_mm ?? 0;
    const a = edgeResult.actual_mm;
    setPanel({ point: null, draft: {
      anchor_mm: edgeResult.hit.local, normal: edgeResult.hit.normal, classification: 'NEUTRAL',
      deviation_characteristic: Math.abs(a) > u ? 'Wrong dimension' : null,
      notes: `Edge deviation ${a >= 0 ? '+' : ''}${a.toFixed(2)} ± ${u.toFixed(2)} mm (k=2) at [${edgeResult.hit.local.map((x) => x.toFixed(1)).join(', ')}] mm${K?.metrologyGrade !== 'CALIBRATED' ? ', screening' : ''}`
    } });
  };

  const measureDistance = useMemo(() => {
    if (measureTaps.length !== 2) return null;
    const [a, b] = measureTaps;
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  }, [measureTaps]);

  // ------------------------------------------------------------------ steps & leave
  const goStep = async (i: number, markDone?: number) => {
    if (!steps.length) return;
    const n = Math.max(0, Math.min(steps.length - 1, i));
    setSession(await arApi.step(sessionUid, n, markDone));
  };

  const leave = async () => {
    try {
      const s = await arApi.leave(sessionUid, leaveLater, leaveName);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (s.status === 'FINISHED') onOpenReport(sessionUid); else onHome();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'Leaving failed');
    }
  };

  const setTorchOn = async (on: boolean, auto = false) => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!auto) torchUserOffRef.current = !on;          // the operator switched it off: no automatic re-enable
    try {
      await track?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch(on);
      if (auto) flash('Low light: flashlight switched on automatically');
    } catch (_) {
      flash('Flashlight not supported by this camera');
    }
  };

  // ------------------------------------------------------------------ render
  const pill = regState === 'TRACKING_GOOD'
    ? { text: 'Tracking Quality Good', cls: 'text-white', icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" /> }
    : regState === 'DEGRADED'
    ? { text: 'Tracking Degraded', cls: 'text-amber-300', icon: <AlertCircle className="w-4 h-4 text-amber-400" /> }
    : holding
    ? { text: 'Tracking Lost · Re-localizing (last position, dimmed)', cls: 'text-sky-300', icon: <AlertCircle className="w-4 h-4 text-sky-400" /> }
    : { text: 'Not Tracked', cls: 'text-slate-300', icon: <span className="w-3 h-3 rounded-full bg-red-500 inline-block" /> };
  const setMode = (m: InspectionMode) => {
    const next = inspModeRef.current === m ? 'FREE' : m;      // pressing the active mode again resumes tracking
    lockedPoseRef.current = next === 'FREE' ? null : shownPoseRef.current;
    inspModeRef.current = next;
    setInspMode(next);
    flash(next === 'ANGLE_LOCK' ? 'Angle locked: orientation held, position still follows the part'
      : next === 'FREEZE' ? 'Overlay frozen' : 'Free 6-DoF tracking resumed');
  };
  // sub-state (spec tracking states) shown next to the Twyn-style pill text
  const subState = regState === 'TRACKING_GOOD' ? (inspMode === 'FREEZE' ? 'FREEZE' : inspMode === 'ANGLE_LOCK' ? 'LOCKED (angle)' : 'TRACKING')
    : regState === 'DEGRADED' ? 'TRACKING DEGRADED' : holding ? 'RE-LOCALIZING'
    : acquiring > 1 ? `REGISTERING ${acquiring}/3` : acquiring === 1 ? 'OBJECT DETECTED' : clutter ? 'SEARCHING · BUSY SCENE' : 'SEARCHING';
  setTorchOnRef.current = setTorchOn;
  useEffect(() => {
    if (!xrOn) { setNoDepth(false); return; }
    const t = window.setTimeout(() => { if (!xrDepthRef.current) { setNoDepth(true); flash('This phone gives no depth: on busy backgrounds TAP the part to start. Recommended: a depth-capable device.', 6000); } }, 4000);
    return () => window.clearTimeout(t);
  }, [xrOn]);
  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle('ar-see-through', xrOn);
    return () => el.classList.remove('ar-see-through');
  }, [xrOn]);
  // live coaching while searching: what the operator should change, from the phone's own sensors (tilt, motion,
  // measured distance) and the time spent searching. The operator needs no prior instructions.
  const [coach, setCoach] = useState<string | null>(null);
  // live setup guide while searching: camera angle, distance and whether the part is seen (each green when right)
  const [setup, setSetup] = useState<{ tilt: number | null; dist: number | null; part: string } | null>(null);
  const tiltRef = useRef<number | null>(null);
  const lastViewRef = useRef<{ inView?: number; extent?: number; t: number }>({ t: 0 });   // last fit on screen                 // degrees the camera looks below the horizon
  useEffect(() => {
    const onOri = (e: DeviceOrientationEvent) => { if (e.beta !== null) tiltRef.current = 90 - Math.abs(e.beta); };
    window.addEventListener('deviceorientation', onOri);
    return () => window.removeEventListener('deviceorientation', onOri);
  }, []);
  useEffect(() => {
    if (regState !== 'NOT_TRACKED') { setCoach(null); setSetup(null); return; }
    const since = performance.now();
    let lastW: Mat4 | null = null;
    const t = window.setInterval(() => {
      const W = xrWorldNowRef.current;
      let tilt = tiltRef.current, moving = false;
      if (xrOnRef.current && W) {
        // ARCore world: +Y up; camera (OpenCV) looks along its +Z column
        tilt = (Math.asin(Math.max(-1, Math.min(1, -W[1][2]))) * 180) / Math.PI;
        if (lastW) {
          const dt = Math.hypot(W[0][3] - lastW[0][3], W[1][3] - lastW[1][3], W[2][3] - lastW[2][3]);
          const dot = W[0][2] * lastW[0][2] + W[1][2] * lastW[1][2] + W[2][2] * lastW[2][2];
          moving = dt > 40 || dot < Math.cos((8 * Math.PI) / 180);       // > 8 cm/s or > 16 deg/s
        }
        lastW = W.map((r) => r.slice()) as Mat4;
      }
      let near: number | null = null;
      const d = xrDepthRef.current;
      if (d) {
        const v: number[] = [];
        for (let y = Math.floor(d.height * 0.35); y < d.height * 0.65; y++) for (let x = Math.floor(d.width * 0.3); x < d.width * 0.7; x++) {
          const z = d.data[y * d.width + x]; if (z > 0) v.push(z);
        }
        if (v.length > 10) { v.sort((a, b) => a - b); near = v[Math.floor(v.length * 0.2)]; }
      }
      const secs = (performance.now() - since) / 1000;
      const lv = lastViewRef.current;
      const cropped = performance.now() - lv.t < 1500 && ((lv.inView !== undefined && lv.inView < 0.95) || (lv.extent !== undefined && lv.extent > 0.85));
      const msg = moving ? 'Hold the phone still for a moment'
        : cropped ? 'Step back: keep the WHOLE part on the screen with space around it'
        : tilt !== null && tilt < 20 ? 'Hold the phone higher and look DOWN at the part (about 45°)'
        : near !== null && near < 150 ? 'Move back: the WHOLE part must be on the screen'
        : near !== null && near > 750 ? 'Move closer to the part'
        : secs > 3 ? 'Still searching? TAP the part on the screen'
        : null;
      setCoach(msg);
      setSetup({ tilt, dist: near, part: cropped ? 'cut off' : lv.t && performance.now() - lv.t < 1500 && lv.inView !== undefined ? 'seen' : 'searching' });
    }, 500);
    return () => window.clearInterval(t);
  }, [regState]);
  const calibrated = !photoPreview && !xrOn && K?.metrologyGrade === 'CALIBRATED';
  const chips = [!calibrated && 'Visual only · measurements off',!xrOn && loading.twin && loading.tracker && loading.camera && 'Image-only mode', xrOn && noDepth && !depthOn && 'No depth: tap the part on busy backgrounds', lowLight && (torch ? 'Low Light · Flashlight On' : 'Low Light: more light helps'), xrOn && (xrNative ? ((window as unknown as { VisionARAndroid?: unknown }).VisionARAndroid ? 'AR Mode (ARCore · autofocus)' : 'AR Mode (ARKit)') : 'AR Mode (ARCore)'), depthOn && 'Depth Sensor Active', deviationOn && 'Assisted Deviation Detection Active', clip.mode !== 'NONE' && 'Clipping Active', tool === 'MEASURE' && 'Measurement Tool Active', (defects.length + Object.keys(dimDefects).length) > 0 && `${defects.length + Object.keys(dimDefects).length} defect(s) marked`].filter(Boolean) as string[];
  const loaded = loading.twin && loading.tracker && loading.camera;
  // AR mode: the camera image covers exactly the screen's field of view (WebXR aligns it with the view), even when
  // its aspect differs from the screen; the overlay must stretch it the same way instead of cropping it
  const vpEl = viewportRef.current;
  const overlayK = xrOn && !xrNative && K && vpEl && vpEl.clientWidth ? scaleIntrinsics(K, vpEl.clientWidth, vpEl.clientHeight) : K;
  const rb = (active?: boolean) => `w-11 h-11 flex items-center justify-center border-b border-slate-800 ${active ? 'bg-teal-600 text-white' : 'text-slate-200 hover:bg-slate-800'}`;
  const pins = points.filter((p) => p.anchor_mm).map((p) => ({ id: p.uid, anchor: p.anchor_mm!, color: CLASS_COLOR[p.classification], selected: panel?.point?.uid === p.uid, ring: p.classification === 'NOK' }));
  const defectPins = defects.map((d) => ({ id: d.id, anchor: d.p, color: '#ff2d2d', ring: true, ringOnly: true }));
  const dimPins = Object.entries(dimDefects).map(([id, d]) => ({ id: `DIM-${id}`, anchor: d.anchor, color: '#ff2d2d', ring: true, ringOnly: true }));

  return (
    <div className={`fixed inset-0 ${xrOn ? 'bg-transparent' : 'bg-black'} text-white select-none overflow-hidden`} ref={viewportRef}>
      <video ref={videoRef} className={`absolute inset-0 w-full h-full object-cover ${xrOn ? 'invisible' : ''}`} playsInline muted />
      {xrOn && direct.current && <canvas ref={preview} aria-label="AR camera" className="absolute inset-0 w-full h-full object-cover bg-black pointer-events-none" />}
      {manifest && (
        <TwinOverlay
          ercGuides={photoPreview && regState === 'TRACKING_GOOD' && !holding && !xrOn}
          glbUrl={manifest.urls.glb} K={overlayK} pose={pose} poseRef={livePoseRef} renderRef={overlayRenderRef} hideBodyRef={hideBodyRef} dim={regState === 'NOT_TRACKED'} style={style} edgeColor={regState === 'NOT_TRACKED' ? '#ffffff' : undefined}
          color={project?.overlay_color} opacity={opacity} outlineMm={outlineMm} clip={clip} pins={regState === 'TRACKING_GOOD' ? [...pins, ...defectPins, ...dimPins] : []} visible={visible && regState !== 'DEGRADED' && !holding}
          onTap={readOnly ? undefined : onTap}
          onReady={({ canvas, bounds }) => { overlayCanvasRef.current = canvas; partDiagRef.current = bounds.max.distanceTo(bounds.min) || 150; setLoading((l) => ({ ...l, twin: true })); }}
          onError={(m) => setError(m)}
        />
      )}
      <canvas ref={devCanvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />
      {regState === 'NOT_TRACKED' && !holding && !tool && !anchoring && !panel && (
        <div className="absolute inset-0 z-10 touch-none" data-testid="guide-gestures"
             onPointerDown={gDown} onPointerMove={gMove} onPointerUp={gUp} onPointerCancel={gUp} />
      )}

      {focusPt && regState === 'NOT_TRACKED' && (
        <div className="absolute z-10 pointer-events-none w-10 h-10 -ml-5 -mt-5 rounded-full border-2 border-teal-300 animate-pulse"
             style={{ left: focusPt.x, top: focusPt.y }} data-testid="focus-marker" />
      )}
      {/* clipping handle */}
      {(clip.mode === 'V2D' || clip.mode === 'H2D') && (
        <div className="absolute pointer-events-none" style={clip.mode === 'V2D'
          ? { left: `${clip.pos * 100}%`, top: 0, bottom: 0, width: 2, background: 'rgba(250,204,21,.7)' }
          : { top: `${clip.pos * 100}%`, left: 0, right: 0, height: 2, background: 'rgba(250,204,21,.7)' }}>
          <div className="absolute w-5 h-5 rounded-full bg-yellow-400 border-2 border-white" style={clip.mode === 'V2D' ? { top: '50%', left: -9 } : { left: '50%', top: -9 }} />
        </div>
      )}

      {statsOn && (() => {
        const P = shownPoseRef.current || pose;
        const deg = (x: number) => (x * 180) / Math.PI;
        const rpy = P ? [deg(Math.atan2(P[2][1], P[2][2])), deg(Math.asin(-Math.max(-1, Math.min(1, P[2][0])))), deg(Math.atan2(P[1][0], P[0][0]))] : null;
        const f = (v: number | undefined, d = 1) => (v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(d));
        return (
          <div className="absolute top-14 left-3 z-20 px-3 py-2 rounded-lg bg-black/70 font-mono text-[10px] leading-4" data-testid="stats-panel">
            <div>state {regState}{holding ? ' (held)' : ''}</div>
            <div>tracking {f(quality.fps)} fps · latency {f(quality.latency, 0)} ms · compute {f(quality.ms, 0)} ms</div>
            <div>confidence: edges {f(quality.inlierRatio * 100, 0)} % · coverage {f(quality.coverage * 100, 0)} % · silhouette {f(quality.sil !== undefined ? quality.sil * 100 : undefined, 0)} % · depth {f(quality.depth !== undefined ? quality.depth * 100 : undefined, 0)} %</div>
            <div>registration error {f(quality.rmsPx, 2)} px · {f(quality.rmsMm, 2)} mm</div>
            {P && <div>pose t [{f(P[0][3])}, {f(P[1][3])}, {f(P[2][3])}] mm · r/p/y [{rpy!.map((x) => f(x)).join(', ')}] deg</div>}
            <div>camera {calSource}{K ? ` · f ${Math.round(K.fx)} px · ${K.width}x${K.height}` : ''}{xrOn ? ' · ARCore' : ''}</div>
          </div>
        );
      })()}
      {/* top status pill + chips */}
      <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-3 px-4 py-2 rounded-xl bg-[#14181d]/90 text-xs z-20" data-testid="status-pill">
        {pill.icon}<span className={pill.cls}>{pill.text}</span>
        <span className="pl-3 border-l border-slate-700 text-slate-400 font-mono text-[10px]" data-testid="tracking-substate">{subState}</span>
        {chips.map((c) => <span key={c} className="pl-3 border-l border-slate-700 text-slate-300">{c}</span>)}
        {regState !== 'NOT_TRACKED' && <span className="pl-3 border-l border-slate-700 text-slate-500 font-mono">{Math.round(quality.inlierRatio * 100)} % · {quality.rmsPx.toFixed(2)} px</span>}
      </div>
      {K && (
        <div className={`hidden sm:block absolute top-16 right-3 z-20 px-2 py-1 rounded-lg text-[10px] font-mono ${K.metrologyGrade === 'CALIBRATED' ? 'bg-emerald-900/70 text-emerald-200' : 'bg-amber-900/70 text-amber-200'}`}>
          {K.source === 'CHARUCO' ? `K ✓ ${K.rmsErrorPx?.toFixed(2)} px`
            : calSource === 'AUTO_REFINED' ? `Auto-calibrated · f ${Math.round(K.fx)} px`
            : refinerRef.current.done ? 'Auto-calibration: FOV prior kept' : 'Auto-calibrating…'}
        </div>
      )}

      {/* left rail */}
      <div className="absolute top-3 left-3 z-20 flex flex-col gap-2">
        <button aria-label="Home" onClick={() => photoPreview ? onHome() : setLeaveOpen(true)} className="w-11 h-11 rounded-lg bg-[#14181d]/90 flex items-center justify-center"><Home className="w-5 h-5" /></button>
        <button aria-label="Lock angle" title="Lock angle: hold the orientation, keep following position" disabled={regState === 'NOT_TRACKED' && inspMode === 'FREE'}
                onClick={() => setMode('ANGLE_LOCK')} className={`w-11 h-11 rounded-lg text-[9px] font-bold leading-tight ${inspMode === 'ANGLE_LOCK' ? 'bg-teal-600' : 'bg-[#14181d]/90'} disabled:opacity-40`}>LOCK<br />ANGLE</button>
        <button aria-label="Freeze overlay" title="Freeze the overlay pose" disabled={regState === 'NOT_TRACKED' && inspMode === 'FREE'}
                onClick={() => setMode('FREEZE')} className={`w-11 h-11 rounded-lg text-[9px] font-bold leading-tight ${inspMode === 'FREEZE' ? 'bg-sky-600' : 'bg-[#14181d]/90'} disabled:opacity-40`}>FREEZE</button>
      </div>
      <div className="absolute top-1/2 -translate-y-1/2 left-3 z-20">
        <button aria-label="Model tree" onClick={() => setModelTree((m) => !m)} className="w-11 h-11 rounded-lg bg-[#14181d]/90 flex items-center justify-center"><GitBranch className="w-5 h-5" /></button>
        {modelTree && manifest && (
          <div className="absolute left-14 top-0 w-64 p-3 rounded-xl bg-[#14181d]/95 text-xs">
            <div className="font-semibold mb-2">Model</div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />{manifest.name}</label>
            <div className="mt-2 text-[10px] text-slate-500">{manifest.drawing}</div>
          </div>
        )}
      </div>

      {/* right toolbar */}
      <div className="absolute top-1/2 -translate-y-1/2 right-3 z-20 rounded-lg bg-[#14181d]/90 overflow-hidden flex flex-col">
        <button aria-label="Snapshot" title="Snapshot" onClick={snapshot} className={rb()}><Aperture className="w-5 h-5" /></button>
        <button aria-label="Settings" title="Advanced configuration" onClick={() => setTool((t) => (t === 'ADVANCED' ? null : 'ADVANCED'))} className={rb(tool === 'ADVANCED')}><Settings2 className="w-5 h-5" /></button>
        <button aria-label="Capture" title="Observation capture" disabled={readOnly} onClick={() => void startCapture()} className={rb()}><Camera className="w-5 h-5" /></button>
        <button aria-label="Inspection point" title="New inspection point" disabled={readOnly} onClick={openNewPoint} className={rb(anchoring)}><MapPin className="w-5 h-5" /></button>
        <button aria-label="Flag step done" title="Mark step done" disabled={readOnly} onClick={() => void goStep(stepIdx + 1, stepIdx)} className={rb()}><Flag className="w-5 h-5" /></button>
        {xrSupported && (
          <button aria-label="AR mode" title={xrOn ? 'Leave AR mode' : 'AR mode (ARCore): twin stays on the part while you move'}
                  onClick={() => (xrOn ? stopXr() : void startXr())} className={rb(xrOn)} data-testid="ar-mode"><Box className="w-5 h-5" /></button>
        )}
        <button aria-label="Record session" title={recording ? 'Stop recording' : 'Record session'} onClick={toggleRecording} className={rb(recording)} data-testid="record">
          <span className={`w-3.5 h-3.5 rounded-full ${recording ? 'bg-red-500 animate-pulse' : 'border-2 border-red-400'}`} /></button>
        <button aria-label="Tracking stats" title="Live tracking stats" onClick={() => setStatsOn((v) => !v)} className={rb(statsOn)} data-testid="stats-toggle"><span className="text-[10px] font-mono">FPS</span></button>
        <button aria-label="Re-initialize tracking" title="Re-initialize tracking" onClick={() => { invalidate(); focusRef.current = null; setFocusPt(null); flash('Tracking re-initialized: align the outline with the clip'); }} className={rb()}><RefreshCw className="w-5 h-5" /></button>
        <button aria-label="Tools" title="Tools" onClick={() => setToolsMenu((m) => !m)} className={rb(toolsMenu)}><Wrench className="w-5 h-5" /></button>
      </div>

      {toolsMenu && (
        <div className="absolute right-16 bottom-28 z-30 w-60 rounded-xl bg-[#1b1f25]/97 text-sm py-1" role="menu">
          {[
            ['Assisted Deviation Detection', <Sparkles key="a" className="w-4 h-4" />, () => setDeviationOn((d) => !d), deviationOn],
            ['Advanced Configuration', <SlidersHorizontal key="b" className="w-4 h-4" />, () => setTool('ADVANCED'), tool === 'ADVANCED'],
            ['Flashlight', <Flashlight key="c" className="w-4 h-4" />, () => (torchSupported ? void setTorchOn(!torch) : flash('Flashlight not supported by this camera')), torch],
            ['Lens', <Crosshair key="d" className="w-4 h-4" />, () => setTool('LENS'), tool === 'LENS'],
            ['Measurement Tool', <Ruler key="e" className="w-4 h-4" />, () => { setTool((t) => (t === 'MEASURE' ? null : 'MEASURE')); setMeasureTaps([]); }, tool === 'MEASURE'],
            ['Clipping Tool', <Scissors key="f" className="w-4 h-4" />, () => { setTool('CLIPPING'); setClip((c) => (c.mode === 'NONE' ? { ...c, mode: 'V2D' } : c)); }, clip.mode !== 'NONE']
          ].map(([label, icon, fn, active]) => (
            <button key={label as string} role="menuitem" onClick={() => { (fn as () => void)(); setToolsMenu(false); }}
                    className={`w-full px-4 py-2.5 flex items-center gap-3 text-left hover:bg-slate-800 ${active ? 'text-teal-300' : ''}`}>
              {icon as React.ReactNode}{label as string}
            </button>
          ))}
        </div>
      )}

      {/* tool panels (bottom-right) */}
      {tool === 'CLIPPING' && (
        <div className="absolute right-16 bottom-4 z-30 w-72 rounded-xl bg-[#1b1f25]/97 p-3 text-xs">
          <div className="flex justify-between items-center mb-2"><span>Clipping - {clip.mode === 'V2D' ? '2D Vertical' : clip.mode === 'H2D' ? '2D Horizontal' : clip.mode === 'PLANE3D' ? '3D Plane' : 'Off'}</span>
            <button aria-label="close clipping" onClick={() => { setTool(null); setClip({ mode: 'NONE', pos: 0.5, flip: false }); }}><X className="w-4 h-4" /></button></div>
          <div className="grid grid-cols-3 rounded-md overflow-hidden border border-slate-700 mb-2">
            {(['V2D', 'H2D', 'PLANE3D'] as ClipMode[]).map((m) => (
              <button key={m} onClick={() => setClip((c) => ({ ...c, mode: m }))} className={`py-1.5 ${clip.mode === m ? 'bg-white text-black' : ''}`}>{m === 'V2D' ? 'Vertical' : m === 'H2D' ? 'Horizontal' : '3D plane'}</button>
            ))}
          </div>
          <input aria-label="clipping position" type="range" min={0} max={1} step={0.005} value={clip.pos} onChange={(e) => setClip((c) => ({ ...c, pos: Number(e.target.value) }))} className="w-full" />
          <div className="flex justify-between mt-1"><button onClick={() => setClip((c) => ({ ...c, flip: !c.flip }))}>⇋ Flip</button><button onClick={() => setClip((c) => ({ ...c, pos: 0.5, flip: false }))}>↺ Reset</button></div>
        </div>
      )}
      {tool === 'ADVANCED' && (
        <div className="absolute right-16 bottom-4 z-30 w-72 rounded-xl bg-[#1b1f25]/97 p-3 text-xs space-y-2">
          <div className="flex justify-between"><span className="font-semibold">Advanced Configuration</span><button aria-label="close settings" onClick={() => setTool(null)}><X className="w-4 h-4" /></button></div>
          <div>Overlay style</div>
          <div className="grid grid-cols-4 rounded-md overflow-hidden border border-slate-700">
            {(['GRID', 'TWYN', 'EDGES', 'XRAY'] as OverlayStyle[]).map((s) => <button key={s} onClick={() => setStyle(s)} className={`py-1 ${style === s ? 'bg-white text-black' : ''}`}>{s === 'TWYN' ? 'Twin' : s[0] + s.slice(1).toLowerCase()}</button>)}
          </div>
          <label className="block">Opacity {Math.round(opacity * 100)} %<input type="range" min={0.1} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} className="w-full" /></label>
          <label className="block">Edge thickness {outlineMm.toFixed(1)} mm<input type="range" min={0} max={2} step={0.1} value={outlineMm} onChange={(e) => setOutlineMm(Number(e.target.value))} className="w-full" /></label>
          <label className="block">Matching threshold {Math.round((ctrlRef.current?.config.matchingThreshold ?? 0.45) * 100)} % (session)
            <input type="range" min={0.4} max={0.8} step={0.01} defaultValue={project?.matching_threshold ?? 0.45} onChange={(e) => ctrlRef.current?.setThreshold(Number(e.target.value))} className="w-full" /></label>
          <div className="text-[10px] text-slate-500 font-mono">tracking {quality.ms.toFixed(0)} ms/frame · coverage {Math.round(quality.coverage * 100)} %</div>
        </div>
      )}
      {tool === 'LENS' && (
        <div className="absolute right-16 bottom-4 z-30 w-72 rounded-xl bg-[#1b1f25]/97 p-3 text-xs">
          <div className="flex justify-between mb-2"><span className="font-semibold">Lens</span><button aria-label="close lens" onClick={() => setTool(null)}><X className="w-4 h-4" /></button></div>
          {lenses.map((l, i) => <button key={l.deviceId || i} onClick={() => { void startCamera(l.deviceId); setTool(null); }} className="block w-full text-left py-1.5 hover:text-teal-300">{l.label || `Camera ${i + 1}`}</button>)}
          <div className="text-[10px] text-slate-500 mt-2">Each lens needs its own calibration.</div>
        </div>
      )}
      {tool === 'MEASURE' && (
        <div className="absolute right-16 bottom-4 z-30 w-72 rounded-xl bg-[#1b1f25]/97 p-3 text-xs space-y-2">
          <div className="flex justify-between"><span className="font-semibold">Measurement Tool</span><button aria-label="close measure" onClick={() => setTool(null)}><X className="w-4 h-4" /></button></div>
          <div className="flex rounded-md overflow-hidden border border-slate-700">
            <button onClick={() => { setMeasureMode('TWIN'); setEdgeResult(null); }} className={`flex-1 py-1 ${measureMode === 'TWIN' ? 'bg-slate-200 text-black' : ''}`}>Twin ↔ Twin</button>
            <button onClick={() => { setMeasureMode('EDGE'); setMeasureTaps([]); }} className={`flex-1 py-1 ${measureMode === 'EDGE' ? 'bg-slate-200 text-black' : ''}`}>Twin → Real edge</button>
          </div>
          {measureMode === 'TWIN' ? (
            <>
              <div>Tap two points on the twin: CAD distance.</div>
              <div className="font-mono text-base">{measureDistance !== null ? `${measureDistance.toFixed(2)} mm` : `${measureTaps.length}/2 points`}</div>
            </>
          ) : (
            <>
              <div>Tap the twin near its outline: deviation of the real part's edge from the CAD edge there (+ = material outside the CAD).</div>
              <div className="font-mono text-base" data-testid="edge-deviation">
                {measuring ? 'Measuring…' : edgeResult
                  ? (edgeResult.actual_mm !== null
                    ? `${edgeResult.actual_mm >= 0 ? '+' : ''}${edgeResult.actual_mm.toFixed(2)} ± ${(edgeResult.expanded_uncertainty_u_mm ?? 0).toFixed(2)} mm`
                    : 'No edge found')
                  : 'Tap the twin'}
              </div>
              {edgeResult?.actual_mm !== null && edgeResult && !readOnly && (
                <button onClick={saveEdgeAsPoint} className="w-full py-1.5 rounded-md border border-teal-500 text-teal-300">Save as inspection point</button>
              )}
            </>
          )}
          <button disabled={measuring || readOnly || !calibrated || regState !== 'TRACKING_GOOD'} onClick={() => void measureStep()} className="w-full py-2 rounded-md bg-teal-600 disabled:opacity-40 flex items-center justify-center gap-2">
            {measuring ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />} Measure step features on this view
          </button>
          <div className="text-[10px] text-slate-500">Uses the registered pose and calibrated camera; results become inspection points of this step.</div>
        </div>
      )}

      {/* dimensional verdict: DEFECT FOUND / ALL OK, one row per checked dimension */}
      {verdict && verdict.length > 0 && (() => {
        const fail = verdict.filter((x) => x.decision === 'FAIL').length;
        const measured = verdict.filter((x) => x.actual_mm !== null).length;
        const head = fail ? { t: `DEFECT FOUND (${fail})`, c: 'bg-red-600' }
          : measured === 0 ? { t: 'NOT MEASURED', c: 'bg-slate-600' }
          : verdict.some((x) => x.decision === 'UNCERTAIN') ? { t: 'CHECK: UNCERTAIN', c: 'bg-amber-600' }
          : { t: 'ALL OK', c: 'bg-green-600' };
        const col = { PASS: 'text-green-400', FAIL: 'text-red-400', UNCERTAIN: 'text-amber-300', UNMEASURED: 'text-slate-400' } as const;
        return (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 w-[min(92vw,420px)] rounded-xl bg-[#14181d]/95 text-xs shadow-xl" data-testid="verdict-card">
            <div className={`flex items-center justify-between px-3 py-2 rounded-t-xl font-semibold text-sm ${head.c}`}>
              <span data-testid="verdict-head">{head.t}</span>
              <button aria-label="close verdict" onClick={() => setVerdict(null)}><X className="w-4 h-4" /></button>
            </div>
            <table className="w-full">
              <thead className="text-slate-400"><tr><th className="text-left px-3 py-1">Dimension</th><th className="text-right">Nominal</th><th className="text-right">Actual</th><th className="text-right">Dev.</th><th className="text-right pr-3">Result</th></tr></thead>
              <tbody>
                {verdict.map((x) => (
                  <tr key={x.feature_id} className="border-t border-slate-800">
                    <td className="px-3 py-1">{x.feature_name}</td>
                    <td className="text-right font-mono">{x.nominal_mm.toFixed(2)}<span className="text-slate-500"> +{x.tol_upper_mm.toFixed(2)}/{x.tol_lower_mm.toFixed(2)}</span></td>
                    <td className="text-right font-mono">{x.actual_mm !== null ? x.actual_mm.toFixed(2) : '-'}</td>
                    <td className="text-right font-mono">{x.deviation_mm !== null ? `${x.deviation_mm >= 0 ? '+' : ''}${x.deviation_mm.toFixed(2)}` : '-'}</td>
                    <td className={`text-right pr-3 font-semibold ${col[x.decision]}`}>{x.decision === 'PASS' ? 'OK' : x.decision === 'FAIL' ? 'NOK' : x.decision === 'UNCERTAIN' ? '?' : 'n/a'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {verdict.some((x) => x.note) && <div className="px-3 py-1 text-[10px] text-slate-500">{verdict.find((x) => x.note)!.note}</div>}
          </div>
        );
      })()}

      {/* step bar */}
      {photoPreview ? <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 rounded-lg bg-slate-950/90 px-3 py-2 text-xs text-amber-200 whitespace-nowrap">{regState === 'TRACKING_GOOD' ? 'ERC · Visual only' : 'Centre the full clip · Leave a white margin'}</div> : <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-3 py-2 rounded-xl bg-[#14181d]/90 text-xs" data-testid="step-bar">
        <button aria-label="previous step" onClick={() => void goStep(stepIdx - 1)}><ChevronLeft className="w-4 h-4" /></button>
        <span className="min-w-[160px] text-center">{steps[stepIdx] ? `Step ${stepIdx + 1} - ${steps[stepIdx].name}` : 'Step 1'}</span>
        <span className="text-slate-400 flex items-center gap-1"><Layers className="w-3 h-3" />{stepPoints.length}</span>
        <span className="text-slate-400">{steps.length ? `${stepIdx + 1}/${steps.length}` : ''}</span>
        <button aria-label="next step" onClick={() => void goStep(stepIdx + 1)}><ChevronRight className="w-4 h-4" /></button>
        <button onClick={() => setLotMode((m) => !m)} data-testid="lot-mode"
                className={`ml-2 px-2 py-1 rounded-md ${lotMode ? 'bg-amber-600/90' : 'bg-slate-700/80'}`}
                title="Lot mode: parts lying in a heap; hold the outline over ONE part to lock it">
          Lot {lotMode ? 'ON' : 'OFF'}
        </button>
        <button disabled={!calibrated} onClick={() => setAutoInspect((a) => !a)} data-testid="auto-inspect"
                className={`ml-2 px-2 py-1 rounded-md ${calibrated && autoInspect ? 'bg-emerald-700/90' : 'bg-slate-700/80'}`}
                title="Automatic inspection: measure the step's features while the twin is locked">
          Auto {calibrated && autoInspect ? 'ON' : 'OFF'}
        </button>
        <button disabled={measuring || readOnly || !calibrated || regState !== 'TRACKING_GOOD'} onClick={() => void measureStep()} className="px-2 py-1 rounded-md bg-teal-700/80 disabled:opacity-40 flex items-center gap-1">
          {measuring ? <Loader2 className="w-3 h-3 animate-spin" /> : <Ruler className="w-3 h-3" />}Measure step
        </button>
      </div>}

      {/* step point list (tap to open) */}
      {stepPoints.length > 0 && !panel && !capture && !(verdict && verdict.length) && (
        <div className="absolute bottom-16 left-3 z-20 w-60 max-h-56 overflow-y-auto rounded-xl bg-[#14181d]/90 text-xs">
          <button onClick={() => setListOpen((o) => !o)} className="w-full px-3 py-1.5 flex items-center justify-between text-slate-300" data-testid="points-toggle">
            <span>Inspection points ({stepPoints.length}){stepPoints.some((p) => p.classification === 'NOK') ? <span className="ml-1 text-red-400">· {stepPoints.filter((p) => p.classification === 'NOK').length} NOK</span> : null}</span>
            <span>{listOpen ? '▾' : '▸'}</span>
          </button>
          {listOpen && stepPoints.map((p) => (
            <button key={p.uid} onClick={() => setPanel({ point: p, draft: {} })} className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-slate-800">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: CLASS_COLOR[p.classification] }} />
              <span className="truncate">{p.title}</span>
            </button>
          ))}
        </div>
      )}

      {panel && (
        <InspectionPointPanel
          key={panel.point?.uid || 'new'}
          point={panel.point} draft={panel.draft} readOnly={readOnly}
          onSave={savePoint} onDiscard={() => setPanel(null)}
          onDelete={panel.point ? async () => { await arApi.deletePoint(panel.point!.uid); await refresh(); setPanel(null); } : undefined}
          onAddCapture={(cur) => void startCapture(cur)}
          onDeleteCapture={async (uid) => { await arApi.deleteCapture(uid); const s = await arApi.getSession(sessionUid); setSession(s); setPanel({ point: s.points?.find((x) => x.uid === panel.point?.uid) || null, draft: {} }); }}
        />
      )}

      {capture && (
        <ObservationCapture image={capture.canvas} onCancel={() => setCapture(null)} onSave={saveCapture} />
      )}

      {leaveOpen && session && (
        <div className="absolute inset-0 z-[80] bg-black/60 flex items-center justify-center">
          <div className="w-[420px] max-w-[92vw] rounded-xl bg-[#1b1f25] p-5 text-sm">
            <div className="flex justify-between mb-3"><span className="font-semibold text-base">Leave Inspection</span><button aria-label="close leave" onClick={() => setLeaveOpen(false)}><X className="w-4 h-4" /></button></div>
            <p className="text-slate-300">You completed {session.completed_steps.length} out of {session.step_count} steps.
              {session.completed_steps.length >= session.step_count ? ' The inspection session is now complete and can be ended.' : ''}</p>
            {readOnly ? <p className="mt-2 text-slate-400">This session is finished (read-only).</p> : (
              <>
                <label className="flex items-center gap-2 mt-4"><input type="checkbox" checked={leaveLater} onChange={(e) => setLeaveLater(e.target.checked)} />Continue session later</label>
                <div className="text-[11px] text-slate-400 mt-3 mb-1">Session Name</div>
                <input value={leaveName} onChange={(e) => setLeaveName(e.target.value)} className="w-full px-3 py-2 rounded-md bg-[#232831] border border-slate-700" />
              </>
            )}
            <div className="grid grid-cols-2 gap-2 mt-5">
              <button onClick={() => setLeaveOpen(false)} className="py-2.5 rounded-md bg-[#2a2f37]">Continue session</button>
              <button onClick={() => (readOnly ? onHome() : void leave())} className="py-2.5 rounded-md bg-teal-600 font-semibold">Leave</button>
            </div>
          </div>
        </div>
      )}

      {!loaded && !error && (
        <div className="absolute inset-0 z-[90] bg-black/70 flex items-center justify-center">
          <div className="w-80 rounded-xl bg-[#1b1f25] p-5">
            <div className="text-lg mb-3">Loading Progress</div>
            <div className="text-sm text-slate-300 mb-2">{!loading.twin ? 'Loading models…' : !loading.tracker ? 'Preparing tracking model…' : 'Starting camera…'}</div>
            <div className="h-1.5 rounded bg-slate-700 overflow-hidden"><div className="h-full bg-teal-500 transition-all" style={{ width: `${(Number(loading.twin) + Number(loading.tracker) + Number(loading.camera)) * 33.3}%` }} /></div>
          </div>
        </div>
      )}
      {xrSupported && !xrOn && loaded && !arDismissed && (
        <div className="absolute inset-x-0 top-1/3 z-30 flex flex-col items-center gap-2" data-testid="ar-start">
          {!xrNative && /Android/i.test(navigator.userAgent) && !NativeArSession.available() ? (
            <>
              {/* Chrome's AR mode gives the page no focus control (blurred part up close): the app has autofocus */}
              <a href="/VisionInspectAR.apk" download className="px-6 py-4 rounded-2xl bg-teal-600 text-white text-lg font-semibold shadow-xl flex items-center gap-2">
                <Box className="w-6 h-6" /> Get the app: sharp AR (autofocus)
              </a>
              <div className="text-xs bg-black/60 px-3 py-1 rounded max-w-[85vw] text-center">Install it once, open VisionInspect AR and tap Start AR there</div>
              <button onClick={() => { setArDismissed(true); void startXr(); }} className="px-4 py-2 rounded-xl bg-slate-700 text-sm">Start AR in Chrome (no autofocus: keep 30 cm+ away)</button>
            </>
          ) : (
            <>
              <button onClick={() => { setArDismissed(true); void startXr(); }}
                      className="px-6 py-4 rounded-2xl bg-teal-600 text-white text-lg font-semibold shadow-xl flex items-center gap-2">
                <Box className="w-6 h-6" /> Start AR (recommended)
              </button>
              <div className="text-xs bg-black/60 px-3 py-1 rounded">The twin stays on the part while you move the phone</div>
            </>
          )}
          <button onClick={() => setArDismissed(true)} className="text-xs underline text-slate-300">Continue without AR</button>
        </div>
      )}
      {regState === 'NOT_TRACKED' && !holding && loaded && setup && !panel && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 z-20 flex gap-2 text-[11px] font-semibold" data-testid="setup-guide">
          {[
            { k: 'Angle', v: setup.tilt === null ? '—' : `${Math.round(setup.tilt)}°`, ok: setup.tilt !== null && setup.tilt >= 30 && setup.tilt <= 70, aim: '30–70° down' },
            { k: 'Distance', v: setup.dist === null ? '—' : `${Math.round(setup.dist / 10)} cm`, ok: setup.dist !== null && setup.dist >= 200 && setup.dist <= 650, aim: '20–65 cm' },
            { k: 'Part', v: setup.part, ok: setup.part === 'seen', aim: 'whole part on screen' },
          ].map((x) => (
            <div key={x.k} className={`px-2.5 py-1.5 rounded-lg text-center ${x.ok ? 'bg-emerald-700/85' : 'bg-amber-700/85'}`}>
              <div>{x.k}: {x.v}</div><div className="font-normal opacity-80">{x.aim}</div>
            </div>
          ))}
        </div>
      )}
      {regState === 'NOT_TRACKED' && !holding && loaded && !toast && !anchoring && !panel && !(verdict && verdict.length) && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 max-w-[80vw] px-3 py-1.5 rounded-lg bg-black/60 text-xs text-center" data-testid="guide-hint">{coach && !(clutter && lotMode)
          ? <span className="text-sm font-semibold text-amber-200" data-testid="coach">{coach}</span>
          : clutter
          ? (lotMode ? 'Lot mode: TAP the part to inspect (or move the phone so the outline sits over ONE part) and hold still. Turn the outline with one finger to match that part (two fingers: size / twist).'
                     : 'Busy scene: TAP the part to inspect and hold still. For parts lying in a heap, switch Lot mode ON and hold the outline over one part.')
          : <>Point the camera at the part and hold still: it is found automatically. Other objects around? TAP the part.</>}</div>
      )}
      {anchoring && <button onClick={() => { setAnchoring(false); setPanel({ point: null, draft: { classification: 'NEUTRAL' } }); }} className="absolute top-16 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-lg bg-teal-700 text-xs">Create without anchor</button>}
      {toast && !panel && <div className={`absolute ${verdict && verdict.length ? 'bottom-20' : 'top-16'} left-1/2 -translate-x-1/2 z-[85] max-w-[90vw] px-4 py-2 rounded-lg bg-emerald-700/90 text-sm text-center`} role="status">{toast}</div>}
      {error && <div className="absolute inset-x-0 top-24 mx-auto w-[480px] max-w-[92vw] z-[95] p-3 rounded-lg bg-red-900/90 text-sm">{error} <button className="underline ml-2" onClick={onHome}>Home</button></div>}
    </div>
  );
};
