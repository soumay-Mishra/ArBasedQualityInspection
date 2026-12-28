import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardList, FileText, Info, Play, Plus, Search, Settings, Target, Box, Trash2 } from 'lucide-react';
import { NewTwinDialog } from './NewTwinDialog';
import { arApi } from '../services/arApi';
import { ARProject, ARSessionRec } from '../types';
import { cachedCalibration, getDeviceFingerprint } from '../utils/cameraCalibration';
import { AR_STREAM_HEIGHT, AR_STREAM_WIDTH } from '../utils/cameraStream';

interface HomeScreenProps {
  onStartSession: (sessionUid: string) => void;
  onOpenReport: (sessionUid: string) => void;
  onOpenStudio: (projectUid: string) => void;
  onOpenCalibration: () => void;
  onOpenTwin: () => void;
}

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : '');
const hms = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Twyn View style home: projects, project details, inspection sessions, Start Session (plan Phase 10b). */
export const HomeScreen: React.FC<HomeScreenProps> = ({ onStartSession, onOpenReport, onOpenStudio, onOpenCalibration, onOpenTwin }) => {
  const [projects, setProjects] = useState<ARProject[]>([]);
  const [selected, setSelected] = useState<ARProject | null>(null);
  const [sessions, setSessions] = useState<ARSessionRec[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [startOpen, setStartOpen] = useState(false);
  const [form, setForm] = useState({ name: '', author: '', inspector: '' });
  const [newTwinOpen, setNewTwinOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const reloadSessions = (uid: string) => arApi.listSessions(uid).then(setSessions).catch((e: Error) => setError(e.message));
  const removeSession = async (s: ARSessionRec) => {
    if (!window.confirm(`Delete inspection "${s.name}" with its points, photos and report data? This cannot be undone.`)) return;
    try { await arApi.deleteSession(s.uid); } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); }
    if (selected) void reloadSessions(selected.uid);
  };
  const removeFinished = async () => {
    if (!selected) return;
    const n = sessions.filter((s) => s.status === 'FINISHED').length;
    if (!n || !window.confirm(`Delete all ${n} finished inspections of "${selected.name}"? This cannot be undone.`)) return;
    try { await arApi.deleteSessions(selected.uid, 'FINISHED'); } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); }
    void reloadSessions(selected.uid);
  };

  useEffect(() => {
    arApi.listProjects().then((p) => { setProjects(p); setSelected(p[0] || null); }).catch((e: Error) => setError(e.message));
    // products added on the backend (another device / the PC) appear here automatically
    const t = window.setInterval(() => {
      if (document.hidden) return;
      arApi.listProjects().then((p) => {
        setProjects((old) => (JSON.stringify(old.map((x) => [x.uid, x.name, x.description])) === JSON.stringify(p.map((x) => [x.uid, x.name, x.description])) ? old : p));
        setSelected((sel) => (sel ? p.find((x) => x.uid === sel.uid) || sel : p[0] || null));
      }).catch(() => undefined);
    }, 8000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (selected) arApi.listSessions(selected.uid).then(setSessions).catch((e: Error) => setError(e.message));
  }, [selected]);

  const shown = useMemo(() => projects.filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(query.toLowerCase())), [projects, query]);

  // calibration state of this device (AR stream resolution), for the session metrology grade
  const calKey = useMemo(() => {
    const cached = Object.keys(localStorage).find((k) => k.startsWith('visioninspect.calibration.') && k.endsWith(`_${AR_STREAM_WIDTH}x${AR_STREAM_HEIGHT}`));
    return cached ? cached.replace('visioninspect.calibration.', '') : getDeviceFingerprint({ width: AR_STREAM_WIDTH, height: AR_STREAM_HEIGHT });
  }, []);
  const cal = cachedCalibration(calKey);

  const start = async () => {
    if (!selected) return;
    try {
      const s = await arApi.startSession(selected.uid, {
        name: form.name || undefined, author: form.author || undefined, inspector: form.inspector || undefined,
        calibration_key: cal ? calKey : null, metrology_grade: cal?.metrologyGrade === 'CALIBRATED' ? 'CALIBRATED' : 'SCREENING'
      });
      onStartSession(s.uid);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to start session');
    }
  };

  return (
    <div className="min-h-screen bg-[#0f1216] text-white flex flex-col">
      <header className="flex items-center justify-between px-5 py-3 border-b border-slate-800">
        <div className="flex items-center gap-2 font-semibold"><Box className="w-5 h-5 text-teal-400" /> VisionInspect View</div>
        <div className="flex items-center gap-4 text-slate-300">
          <button onClick={() => setNewTwinOpen(true)} className="flex items-center gap-1 text-xs px-2 py-1 rounded bg-teal-700 text-white">
            <Plus className="w-4 h-4" />New Digital Twin
          </button>
          <button title="Camera calibration" aria-label="Camera calibration" onClick={onOpenCalibration} className="flex items-center gap-1 text-xs">
            <Target className="w-4 h-4" />{cal ? `Calibrated (${cal.rmsErrorPx?.toFixed(2)} px)` : 'Calibrate camera'}
          </button>
          <button title="Digital twin" aria-label="Digital twin" onClick={onOpenTwin}><Info className="w-5 h-5" /></button>
          {selected && <button title="Twin Studio" aria-label="Twin Studio" onClick={() => onOpenStudio(selected.uid)}><Settings className="w-5 h-5" /></button>}
        </div>
      </header>
      <button className="mx-4 mt-3 rounded-lg border border-teal-600 bg-teal-950 px-4 py-3 text-left text-sm text-teal-100"
              onClick={() => onStartSession('erc-photo-preview')}>ERC photo preview · Visual tracking only</button>
      <a className="mx-4 py-2 text-sm text-teal-200 underline" href="/erc-fit-v2/approved.html">Review ERC photo outlines</a>
      {error && <div className="m-4 p-3 rounded-lg bg-red-900/70 text-sm">{error}</div>}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <main className="flex-1 p-4">
          <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#181c22] mb-3">
            <Search className="w-4 h-4 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="bg-transparent flex-1 outline-none text-sm" />
          </div>
          <table className="w-full text-sm">
            <thead className="text-slate-400 text-xs"><tr><th className="text-left py-2 px-2">Status</th><th className="text-left">Preview</th><th className="text-left">Last used</th><th className="text-left">Name</th><th className="text-left">Type</th></tr></thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.uid} onClick={() => setSelected(p)} className={`cursor-pointer border-t border-slate-800 ${selected?.uid === p.uid ? 'bg-[#1d232b]' : 'hover:bg-[#161a20]'}`}>
                  <td className="px-2 py-2"><span className={`inline-block w-3 h-3 rounded-full border ${p.published ? 'bg-teal-500 border-teal-500' : 'border-amber-400'}`} title={p.published ? 'Published' : 'Unpublished changes'} /></td>
                  <td><img src={`/api/v1/twin/preview.png?product_code=${encodeURIComponent(p.product_code)}`} alt="" className="w-16 h-11 object-cover rounded bg-white" /></td>
                  <td className="text-slate-300">{fmt(p.updated_at)}</td>
                  <td>{p.name}</td>
                  <td className="text-slate-400">Inspection</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-xs text-slate-500 mt-3">Items: {shown.length}</div>
        </main>
        {selected && (
          <aside className="w-full lg:w-[360px] bg-[#14181d] flex flex-col">
            <button onClick={() => setStartOpen(true)} disabled={!selected.published} data-testid="start-session"
                    className="py-4 text-left px-5 bg-teal-600 font-semibold disabled:opacity-50 flex items-center gap-2" title={selected.published ? '' : 'Publish the project in Twin Studio first'}>
              <Play className="w-4 h-4" />Start Session
            </button>
            <div className="p-5 flex-1 overflow-y-auto">
              <div className="font-semibold mb-3">Project Details</div>
              <div className="text-xs text-slate-400">Name</div><div className="mb-2">{selected.name}</div>
              <div className="text-xs text-slate-400">Description</div><div className="mb-2 text-sm">{selected.description || 'No Description Available.'}</div>
              <div className="text-xs text-slate-400">Part class</div><div className="mb-2 text-sm">{selected.part_class || 'Not set'}</div>
              <div className="text-xs text-slate-400">Created On</div><div className="mb-2 text-sm">{fmt(selected.created_at)}</div>
              <div className="text-xs text-slate-400">Project Information</div><div className="mb-4 text-sm">rev {selected.revision} · {selected.steps.length} steps · threshold {Math.round(selected.matching_threshold * 100)} %{selected.published ? '' : ' · UNPUBLISHED'}</div>
              <div className="flex items-center justify-between font-semibold mb-2"><span className="flex items-center gap-2"><ClipboardList className="w-4 h-4" />Inspection Sessions</span><span className="flex items-center gap-3">{sessions.length}
                {sessions.some((s) => s.status === 'FINISHED') && (
                  <button onClick={() => void removeFinished()} className="text-xs font-normal text-red-400 flex items-center gap-1" data-testid="delete-finished"><Trash2 className="w-3 h-3" />Delete finished</button>
                )}</span></div>
              {(showAll ? sessions : sessions.slice(0, 5)).map((s) => (
                <div key={s.uid} className="py-2 border-t border-slate-800 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="truncate">{s.name}</span>
                    <span className={`text-[10px] px-1.5 rounded ${s.status === 'FINISHED' ? 'bg-slate-700' : s.status === 'PAUSED' ? 'bg-amber-800' : 'bg-teal-800'}`}>{s.status}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">{fmt(s.started_at)} · {hms(s.duration_s)} · NOK {s.counts.NOK} / OK {s.counts.OK} / Neutral {s.counts.NEUTRAL}</div>
                  <div className="flex gap-3 mt-1 text-xs">
                    {s.status !== 'FINISHED' && <button onClick={() => onStartSession(s.uid)} className="text-teal-400 flex items-center gap-1"><Play className="w-3 h-3" />Resume</button>}
                    <button onClick={() => onOpenReport(s.uid)} className="text-teal-400 flex items-center gap-1"><FileText className="w-3 h-3" />Report</button>
                    <button onClick={() => void removeSession(s)} className="text-red-400 flex items-center gap-1 ml-auto" aria-label={`Delete ${s.name}`}><Trash2 className="w-3 h-3" />Delete</button>
                  </div>
                </div>
              ))}
              {sessions.length > 5 && (
                <button onClick={() => setShowAll((v) => !v)} className="mt-2 text-xs text-teal-400">{showAll ? 'Show fewer' : `Show all ${sessions.length}`}</button>
              )}
            </div>
          </aside>
        )}
      </div>
      {newTwinOpen && (
        <NewTwinDialog onClose={() => setNewTwinOpen(false)} onCreated={async (r) => {
          setNewTwinOpen(false);
          const list = await arApi.listProjects();
          setProjects(list);
          setSelected(list.find((p) => p.uid === r.project.uid) || list[0] || null);
        }} />
      )}
      {startOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
          <div className="w-[420px] max-w-[92vw] rounded-xl bg-[#1b1f25] p-5 text-sm space-y-3">
            <div className="font-semibold text-base">Start Session</div>
            {(['name', 'author', 'inspector'] as const).map((k) => (
              <label key={k} className="block"><span className="text-xs text-slate-400">{k === 'name' ? 'Session name (optional)' : k[0].toUpperCase() + k.slice(1)}</span>
                <input value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className="w-full mt-1 px-3 py-2 rounded-md bg-[#232831] border border-slate-700" /></label>
            ))}
            <div className={`text-xs ${cal?.metrologyGrade === 'CALIBRATED' ? 'text-emerald-300' : 'text-amber-300'}`}>
              {cal?.metrologyGrade === 'CALIBRATED' ? 'Camera calibrated: dimensional results are decided.' : 'Camera not calibrated: dimensional results are screening only. Calibrate from the header.'}
            </div>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <button onClick={() => setStartOpen(false)} className="py-2.5 rounded-md bg-[#2a2f37]">Cancel</button>
              <button onClick={() => void start()} className="py-2.5 rounded-md bg-teal-600 font-semibold">Start</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
