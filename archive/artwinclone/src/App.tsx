import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  VideoOff,
  Crosshair,
  Sliders,
  Eye,
  Activity,
  FileCheck2,
  RefreshCw,
  Upload,
  CheckCircle2,
  Maximize2
} from 'lucide-react';
import { BaseConfig } from './core/base';
import { CADModelFactory } from './models/cadModels';
import { TwynFastSnapTracker } from './core/tracker';
import { TwynMetrologyEngine } from './core/metrology';
import { TwynAuditReportGenerator, GeneratedAuditReport } from './core/report';
import { TwynCADViewer } from './components/TwynCADViewer';
import { TwynSplitSlider } from './components/TwynSplitSlider';
import { TwynInspectionReportModal } from './components/TwynInspectionReportModal';

export const App: React.FC = () => {
  // 1. Core OOP Engines
  const configRef = useRef(new BaseConfig());
  const trackerRef = useRef(new TwynFastSnapTracker(configRef.current));
  const metrologyEngineRef = useRef(new TwynMetrologyEngine(configRef.current));
  const reportGeneratorRef = useRef(new TwynAuditReportGenerator());

  // 2. Active Model State
  const [selectedProductCode, setSelectedProductCode] = useState<string>('PRD-RAIL-CLIP-01');
  const activeModel = CADModelFactory.createModel(selectedProductCode);
  const availableModels = CADModelFactory.getAvailableModels();

  // 3. Camera & Video Stream State
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 4. Twyn AR Inspection Modes
  const [viewMode, setViewMode] = useState<'TWYN_SPLIT' | 'CAD_SUPERIMPOSE' | 'DEVIATION_HEATMAP'>('TWYN_SPLIT');
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [isRearView, setIsRearView] = useState<boolean>(true);

  // 5. Fast-Snap Tracking & Superimposition State
  const [fastSnapEnabled, setFastSnapEnabled] = useState<boolean>(true);
  const [isLocked, setIsLocked] = useState<boolean>(false);
  const [lockConfidence, setLockConfidence] = useState<number>(0);
  const [lockFeature, setLockFeature] = useState<string>('SEARCHING');
  const [targetCenter, setTargetCenter] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [targetScale, setTargetScale] = useState<number>(1.0);
  const [rotationAngle, setRotationAngle] = useState<number>(0);
  const [manualOffset, setManualOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [manualRotationZ, setManualRotationZ] = useState<number>(0);

  // 6. Checkpoints & Metrology State
  const [checkpoints, setCheckpoints] = useState(activeModel.checkpoints);
  const [selectedCheckpointId, setSelectedCheckpointId] = useState<string | null>(null);
  const [opticalResolutionMmPx, setOpticalResolutionMmPx] = useState<number>(0.285);
  const [workingDistanceMm, setWorkingDistanceMm] = useState<number>(116);
  const [inspectionReport, setInspectionReport] = useState<GeneratedAuditReport | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Initialize Tracker
  useEffect(() => {
    trackerRef.current.initialize();
  }, []);

  // Update checkpoints when model changes
  useEffect(() => {
    setCheckpoints(activeModel.checkpoints);
    trackerRef.current.resetTracking();
    setManualOffset({ x: 0, y: 0 });
    setManualRotationZ(0);
    setTargetCenter({ x: 50, y: 50 });
  }, [selectedProductCode]);

  // Start Camera Stream
  const startCamera = async () => {
    setCameraError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setIsCameraActive(true);
      setUploadedPhotoUrl(null);
    } catch (err: any) {
      console.warn('Camera stream error:', err);
      setCameraError(err.message || 'Camera permission required. Use "Take Photo" fallback.');
      setIsCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  };

  // Real-Time 60 FPS Fast-Snap Tracking Loop
  useEffect(() => {
    if (!fastSnapEnabled || !isCameraActive) return;

    let isRunning = true;
    let lastTime = 0;

    const loop = (timestamp: number) => {
      if (!isRunning) return;

      // Throttle to ~22 FPS to ensure zero dropped frames on mobile
      if (timestamp - lastTime >= 45) {
        lastTime = timestamp;
        const video = videoRef.current;
        if (video && video.readyState >= 2) {
          const result = trackerRef.current.trackFrame(video, null as any, activeModel);
          if (result.detected) {
            setTargetCenter({ x: result.centroid.x, y: result.centroid.y });
            setTargetScale(result.perspectiveScale);
            setRotationAngle(result.rotationAngle);
            setLockConfidence(result.confidence);
            setLockFeature(result.featureLocked);
            setIsLocked(true);
            setOpticalResolutionMmPx(result.opticalResolutionMmPx);
            setWorkingDistanceMm(result.estimatedDistanceMm);

            // Update live checkpoints
            const evaluated = metrologyEngineRef.current.evaluateCheckpoints(activeModel, result);
            setCheckpoints(evaluated);
          } else {
            setIsLocked(false);
            setLockFeature('SEARCHING');
          }
        }
      }

      requestAnimationFrame(loop);
    };

    const animId = requestAnimationFrame(loop);
    return () => {
      isRunning = false;
      cancelAnimationFrame(animId);
    };
  }, [fastSnapEnabled, isCameraActive, activeModel]);

  // Viewport 1-Tap Instant Pin/Anchor Handler
  const handleViewportClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, select, input, [title*="Drag"]')) return;
    if (!viewportRef.current) return;

    const rect = viewportRef.current.getBoundingClientRect();
    const clickX = ((e.clientX - rect.left) / rect.width) * 100;
    const clickY = ((e.clientY - rect.top) / rect.height) * 100;

    trackerRef.current.setManualAnchor({ x: clickX, y: clickY });
    setTargetCenter({ x: clickX, y: clickY });
    setManualOffset({ x: 0, y: 0 });
    setIsLocked(true);
    setLockConfidence(99.8);
    setLockFeature('1_TAP_MANUAL_PIN');
    showToast(`⚡ CAD Locked on Object at (${clickX.toFixed(0)}%, ${clickY.toFixed(0)}%)`);
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  // Inspect Frame & Generate Metrology Audit Report
  const handleInspectAndReport = () => {
    // Capture snapshot from video or uploaded photo
    let snapshotUrl: string | undefined = uploadedPhotoUrl || undefined;
    if (videoRef.current && isCameraActive) {
      const snapCanvas = document.createElement('canvas');
      snapCanvas.width = videoRef.current.videoWidth || 640;
      snapCanvas.height = videoRef.current.videoHeight || 480;
      const ctx = snapCanvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(videoRef.current, 0, 0);
        snapshotUrl = snapCanvas.toDataURL('image/jpeg', 0.85);
      }
    }

    const report = reportGeneratorRef.current.generateReport(activeModel, checkpoints, snapshotUrl);
    setInspectionReport(report);
  };

  // Photo Upload Fallback (for mobile browsers without active WebRTC)
  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const url = URL.createObjectURL(file);
      setUploadedPhotoUrl(url);
      stopCamera();
      showToast('✓ Photo loaded for AR Metrology Inspection');
    }
  };

  const finalCenterX = Math.max(5, Math.min(95, targetCenter.x + manualOffset.x));
  const finalCenterY = Math.max(5, Math.min(95, targetCenter.y + manualOffset.y));
  const finalRotationZ = rotationAngle + manualRotationZ;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans select-none">
      {/* 1. Header Toolbar */}
      <header className="p-3 md:px-5 bg-slate-900/90 border-b border-slate-800 backdrop-blur-md flex flex-wrap items-center justify-between gap-3 z-40">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-500 to-emerald-400 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Crosshair className="w-5 h-5 text-slate-950 font-bold" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-black text-cyan-400 tracking-wider">VISOMETRY TWYN</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-cyan-950 text-cyan-300 font-mono border border-cyan-800">
                v2.4-CLONE
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-mono">AR Quality Inspection & Markerless CAD Overlay</p>
          </div>
        </div>

        {/* Workpiece Selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs font-mono text-slate-400">Target CAD:</span>
          <select
            value={selectedProductCode}
            onChange={(e) => setSelectedProductCode(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
          >
            {availableModels.map((m) => (
              <option key={m.modelId} value={m.modelId}>
                {m.modelName}
              </option>
            ))}
          </select>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2">
          {isCameraActive ? (
            <button
              onClick={stopCamera}
              className="px-3 py-1.5 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/30 hover:bg-rose-500/30 text-xs font-mono font-bold flex items-center gap-1.5 transition-colors"
            >
              <VideoOff className="w-3.5 h-3.5" />
              <span>Stop Camera</span>
            </button>
          ) : (
            <button
              onClick={startCamera}
              className="px-3.5 py-1.5 rounded-xl bg-cyan-500 text-slate-950 hover:bg-cyan-400 text-xs font-mono font-bold flex items-center gap-1.5 shadow-lg shadow-cyan-500/20 transition-all active:scale-95"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Activate Camera</span>
            </button>
          )}

          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono font-bold flex items-center gap-1.5 border border-slate-700 transition-colors"
            title="Upload photo from mobile gallery or take photo with native camera"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Photo</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handlePhotoUpload}
            className="hidden"
          />

          <button
            onClick={handleInspectAndReport}
            className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-mono font-black flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 transition-all active:scale-95"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Inspect & Report</span>
          </button>
        </div>
      </header>

      {/* 2. Sub-Header Modes & Tracking Status Bar */}
      <div className="px-3 md:px-5 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
        {/* Mode Selector Tabs */}
        <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
          <button
            onClick={() => setViewMode('TWYN_SPLIT')}
            className={`px-3 py-1 rounded-lg flex items-center gap-1.5 transition-all ${
              viewMode === 'TWYN_SPLIT'
                ? 'bg-cyan-500 text-slate-950 font-bold shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Twyn Split Slider</span>
          </button>
          <button
            onClick={() => setViewMode('CAD_SUPERIMPOSE')}
            className={`px-3 py-1 rounded-lg flex items-center gap-1.5 transition-all ${
              viewMode === 'CAD_SUPERIMPOSE'
                ? 'bg-cyan-500 text-slate-950 font-bold shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>3D CAD Overlay</span>
          </button>
          <button
            onClick={() => setViewMode('DEVIATION_HEATMAP')}
            className={`px-3 py-1 rounded-lg flex items-center gap-1.5 transition-all ${
              viewMode === 'DEVIATION_HEATMAP'
                ? 'bg-cyan-500 text-slate-950 font-bold shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Deviation Heatmap</span>
          </button>
        </div>

        {/* Tracking & Calibration Status Badges */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setFastSnapEnabled(!fastSnapEnabled)}
            className={`px-2.5 py-1 rounded-lg border flex items-center gap-1.5 font-bold transition-all ${
              fastSnapEnabled
                ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                : 'bg-slate-800 text-slate-500 border-slate-700'
            }`}
          >
            <Crosshair className={`w-3.5 h-3.5 ${fastSnapEnabled ? 'animate-spin' : ''}`} />
            <span>{fastSnapEnabled ? 'FAST-SNAP: ON' : 'FAST-SNAP: OFF'}</span>
          </button>

          {isLocked && (
            <span className="px-2.5 py-1 rounded-lg bg-cyan-950 text-cyan-400 border border-cyan-800 font-bold flex items-center gap-1">
              <span>🎯</span>
              <span>LOCKED ({lockConfidence.toFixed(1)}%)</span>
            </span>
          )}

          <span className="text-slate-400 text-[11px] hidden md:inline">
            Working Dist: <b className="text-white">{workingDistanceMm} mm</b> | Res:{' '}
            <b className="text-white">{opticalResolutionMmPx} mm/px</b>
          </span>
        </div>
      </div>

      {/* 3. Main AR Viewport */}
      <main className="flex-1 relative overflow-hidden bg-black flex items-center justify-center">
        <div
          ref={viewportRef}
          onClick={handleViewportClick}
          className="relative w-full h-full flex items-center justify-center overflow-hidden cursor-crosshair"
        >
          {/* Real Camera Stream */}
          {isCameraActive ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-contain pointer-events-none"
            />
          ) : uploadedPhotoUrl ? (
            <img
              src={uploadedPhotoUrl}
              alt="Uploaded Workpiece"
              className="w-full h-full object-contain pointer-events-none"
            />
          ) : (
            <div className="flex flex-col items-center text-center p-6 space-y-4 max-w-md z-10 bg-slate-900/90 rounded-2xl border border-slate-800 shadow-2xl">
              <div className="w-16 h-16 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center text-cyan-400">
                <Camera className="w-8 h-8" />
              </div>
              <div>
                <h3 className="text-sm font-mono font-bold text-white uppercase tracking-wider">
                  No Active Camera Feed
                </h3>
                <p className="text-xs text-slate-400 font-mono mt-1">
                  Point your camera at your manufactured part, or upload a photo to start instant AR inspection.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={startCamera}
                  className="px-4 py-2 rounded-xl bg-cyan-500 text-slate-950 font-mono text-xs font-bold hover:bg-cyan-400 shadow-lg shadow-cyan-500/20"
                >
                  Turn On Camera
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-xs font-bold border border-slate-700"
                >
                  Take Mobile Photo
                </button>
              </div>
            </div>
          )}

          {/* Three.js 3D CAD Superimposition Viewport */}
          <div className="absolute inset-0 pointer-events-none z-20">
            <TwynCADViewer
              model={activeModel}
              targetCenterX={finalCenterX}
              targetCenterY={finalCenterY}
              rotationZ={finalRotationZ}
              scale={targetScale}
              viewMode={viewMode}
              splitPercent={splitPercent}
              checkpoints={checkpoints}
              onSelectCheckpoint={(cp) => setSelectedCheckpointId(cp.id)}
              selectedCheckpointId={selectedCheckpointId}
              isRearView={isRearView}
            />
          </div>

          {/* Twyn Split Slider Divider */}
          {viewMode === 'TWYN_SPLIT' && (
            <TwynSplitSlider
              splitPercent={splitPercent}
              onSplitChange={setSplitPercent}
              viewportRef={viewportRef}
            />
          )}

          {/* Toast Notification */}
          {toastMessage && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-full bg-cyan-500/95 text-slate-950 font-mono text-xs font-black shadow-2xl flex items-center gap-2 animate-bounce">
              <span>{toastMessage}</span>
            </div>
          )}
        </div>
      </main>

      {/* 4. Bottom Controls Toolbar */}
      <footer className="p-2 md:p-3 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs font-mono z-40">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              trackerRef.current.setManualAnchor(null);
              setManualOffset({ x: 0, y: 0 });
              setManualRotationZ(0);
              setTargetCenter({ x: 50, y: 50 });
              showToast('CAD Centered');
            }}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold border border-slate-700"
          >
            Center CAD
          </button>

          {/* Nudge Arrows */}
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              onClick={() => setManualOffset((o) => ({ ...o, x: o.x - 2 }))}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              ←
            </button>
            <button
              onClick={() => setManualOffset((o) => ({ ...o, y: o.y - 2 }))}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              ↑
            </button>
            <button
              onClick={() => setManualOffset((o) => ({ ...o, y: o.y + 2 }))}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              ↓
            </button>
            <button
              onClick={() => setManualOffset((o) => ({ ...o, x: o.x + 2 }))}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              →
            </button>
          </div>

          {/* In-Plane Z-Axis Rotation */}
          <div className="flex items-center gap-1 text-slate-400 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <span className="px-1 text-[11px]">Rot:</span>
            <button
              onClick={() => setManualRotationZ((r) => r - 90)}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              -90°
            </button>
            <button
              onClick={() => setManualRotationZ((r) => r - 15)}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              -15°
            </button>
            <span className="text-cyan-400 font-bold px-1">{finalRotationZ}°</span>
            <button
              onClick={() => setManualRotationZ((r) => r + 15)}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              +15°
            </button>
            <button
              onClick={() => setManualRotationZ((r) => r + 90)}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-white"
            >
              +90°
            </button>
          </div>
        </div>

        {/* View Switcher for Smartphone */}
        {selectedProductCode.includes('PHONE') && (
          <button
            onClick={() => setIsRearView(!isRearView)}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-400 border border-slate-700 flex items-center gap-1.5 font-bold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{isRearView ? 'View: Rear Dial Island' : 'View: Front Display'}</span>
          </button>
        )}

        {/* Legend */}
        <div className="flex items-center gap-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            <span>Nominal &lt;0.15mm</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
            <span>0.15-0.40mm</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            <span>Defect &gt;0.40mm</span>
          </div>
        </div>
      </footer>

      {/* 5. Inspection Report Modal */}
      {inspectionReport && (
        <TwynInspectionReportModal
          report={inspectionReport}
          onClose={() => setInspectionReport(null)}
        />
      )}
    </div>
  );
};

export default App;
