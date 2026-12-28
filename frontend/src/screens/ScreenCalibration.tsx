import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Download, Loader2, RotateCcw, Target, XCircle } from 'lucide-react';
import { api } from '../services/api';
import { CalibrationFrameResult, CalibrationRecord } from '../types';
import { grabFrame, openArCameraStream, streamSettings } from '../utils/cameraStream';
import { cacheCalibration, fromServerRecord, getDeviceFingerprint } from '../utils/cameraCalibration';

interface ScreenCalibrationProps {
  onDone?: () => void;
}

/**
 * Camera calibration (plan.md Phase 4): ChArUco views captured at the AR stream resolution are solved on
 * the server (cv2.calibrateCamera). Result is stored per device key and cached for the AR screen.
 */
export const ScreenCalibration: React.FC<ScreenCalibrationProps> = ({ onDone }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [deviceKey, setDeviceKey] = useState<string>('');
  const [resolution, setResolution] = useState<{ w: number; h: number } | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [last, setLast] = useState<CalibrationFrameResult | null>(null);
  const [result, setResult] = useState<CalibrationRecord | null>(null);
  const [existing, setExisting] = useState<CalibrationRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startSession = useCallback(async (key: string, w: number, h: number) => {
    const s = await api.createCalibrationSession(key, w, h);
    setSessionId(s.session_id);
    setLast(null);
    setResult(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stream = await openArCameraStream();
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const v = videoRef.current!;
        v.srcObject = stream;
        v.muted = true;
        v.playsInline = true;
        await v.play().catch(() => undefined);
        await new Promise<void>((r) => (v.videoWidth ? r() : v.addEventListener('loadedmetadata', () => r(), { once: true })));
        const key = getDeviceFingerprint(streamSettings(stream));
        setDeviceKey(key);
        setResolution({ w: v.videoWidth, h: v.videoHeight });
        setExisting(await api.getCalibration(key));
        await startSession(key, v.videoWidth, v.videoHeight);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Camera unavailable.');
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [startSession]);

  const capture = useCallback(async () => {
    if (!sessionId || !videoRef.current || busy) return;
    setBusy(true);
    setError(null);
    try {
      const png = await grabFrame(videoRef.current, 'image/png');
      setLast(await api.addCalibrationFrame(sessionId, png));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Capture failed.');
    } finally {
      setBusy(false);
    }
  }, [sessionId, busy]);

  useEffect(() => {
    if (!auto) return;
    const id = window.setInterval(() => void capture(), 1500);
    return () => window.clearInterval(id);
  }, [auto, capture]);

  const solve = async () => {
    if (!sessionId) return;
    setBusy(true);
    setAuto(false);
    try {
      const rec = await api.solveCalibration(sessionId);
      setResult(rec);
      cacheCalibration(rec.device_key, fromServerRecord(rec));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Solve failed.');
    } finally {
      setBusy(false);
    }
  };

  const views = last?.views || 0;
  const minViews = last?.min_views || 12;
  const cov = last?.coverage_3x3 || [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="p-5 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold font-mono flex items-center gap-2"><Target className="w-5 h-5 text-industrial-accent" /> Camera calibration</h1>
          <p className="text-xs text-industrial-textSecondary mt-1">
            Needed once per device and camera. Without it, dimensional results are not decided (screening only).
          </p>
          <p className="text-[11px] text-slate-500 mt-1 font-mono">Device key: {deviceKey || '…'} · stream {resolution ? `${resolution.w}×${resolution.h}` : '…'}</p>
        </div>
        <a href="/api/v1/calibration/board.pdf" target="_blank" rel="noreferrer"
           className="px-4 py-2.5 rounded-xl border border-industrial-accent text-industrial-accent font-mono text-xs font-bold flex items-center gap-2 shrink-0">
          <Download className="w-4 h-4" /> Print board (A4, 100 %)
        </a>
      </div>

      {existing && !result && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          This device is already calibrated: RMS {existing.rms_error_px.toFixed(3)} px, {existing.num_views} views ({existing.metrology_grade}).
          Recalibrate only if the camera or resolution changed.
        </div>
      )}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl overflow-hidden bg-black relative">
          <video ref={videoRef} className="w-full h-auto block" playsInline muted />
          {last && (
            <div className={`absolute top-3 left-3 px-3 py-1.5 rounded-lg text-xs font-mono font-bold ${last.accepted ? 'bg-emerald-600 text-white' : 'bg-amber-500 text-black'}`}>
              {last.accepted ? `✓ view accepted (${last.corners} corners)` : last.hint}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white border border-industrial-glassBorder shadow-sm p-4 space-y-4 text-sm">
          <ol className="text-xs text-slate-600 list-decimal pl-4 space-y-1">
            <li>Print the board at 100 % and check the 100 mm bar with a ruler. Tape it flat.</li>
            <li>Capture {minViews}+ views: tilt up to ~40°, vary the distance (20–60 cm), and move the board into every corner of the frame.</li>
            <li>Keep the board sharp and free of glare. Then press <b>Compute</b>.</li>
          </ol>

          <div>
            <div className="text-xs font-mono font-bold mb-1">Views {views}/{minViews}</div>
            <div className="h-2 rounded bg-slate-200 overflow-hidden"><div className="h-full bg-industrial-accent" style={{ width: `${Math.min(100, (views / minViews) * 100)}%` }} /></div>
          </div>

          <div>
            <div className="text-xs font-mono font-bold mb-1">Frame coverage (corners per region)</div>
            <div className="grid grid-cols-3 gap-1 w-40">
              {cov.flat().map((n, i) => (
                <div key={i} className={`h-9 rounded text-[10px] font-mono flex items-center justify-center ${n >= 30 ? 'bg-emerald-500 text-white' : n > 0 ? 'bg-amber-300' : 'bg-slate-200 text-slate-500'}`}>{n}</div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button onClick={() => void capture()} disabled={!sessionId || busy}
                    className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-mono font-bold flex items-center gap-1 disabled:opacity-50">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />} Capture view
            </button>
            <button onClick={() => setAuto((a) => !a)} disabled={!sessionId}
                    className={`px-3 py-2 rounded-lg text-xs font-mono font-bold border ${auto ? 'bg-amber-100 border-amber-400' : 'border-slate-300'}`}>
              {auto ? 'Stop auto-capture' : 'Auto-capture (1.5 s)'}
            </button>
            <button onClick={() => resolution && void startSession(deviceKey, resolution.w, resolution.h)} disabled={!resolution}
                    className="px-3 py-2 rounded-lg text-xs font-mono font-bold border border-slate-300 flex items-center gap-1">
              <RotateCcw className="w-4 h-4" /> Restart
            </button>
            <button onClick={() => void solve()} disabled={views < minViews || busy}
                    className="px-3 py-2 rounded-lg bg-industrial-accent text-white text-xs font-mono font-bold disabled:opacity-50">
              Compute
            </button>
          </div>

          {result && (
            <div className={`p-3 rounded-xl text-xs font-mono border ${result.accepted ? 'bg-emerald-50 border-emerald-300' : 'bg-amber-50 border-amber-300'}`}>
              <div className="font-bold flex items-center gap-1 mb-1">
                {result.accepted ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <XCircle className="w-4 h-4 text-amber-600" />}
                {result.metrology_grade} · RMS {result.rms_error_px.toFixed(3)} px ({result.num_views} views)
              </div>
              <div>fx {result.fx.toFixed(1)} · fy {result.fy.toFixed(1)} px</div>
              <div>cx {result.cx.toFixed(1)} · cy {result.cy.toFixed(1)} px</div>
              <div>k1 {result.dist_coeffs[0]?.toFixed(4)} · k2 {result.dist_coeffs[1]?.toFixed(4)}</div>
              {!result.accepted && <div className="mt-1 text-amber-700">RMS ≥ 0.5 px: recapture sharper views with better coverage for metrology grade.</div>}
              {onDone && <button onClick={onDone} className="mt-2 px-3 py-1.5 rounded-lg bg-slate-900 text-white">Use for AR inspection</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
