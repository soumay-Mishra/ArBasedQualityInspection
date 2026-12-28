import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Plus, Save, Trash2, Upload } from 'lucide-react';
import { api } from '../services/api';
import { arApi } from '../services/arApi';
import { ARProject, ARStep, ARViewpoint, TwinFeatureSet, TwinManifest } from '../types';
import { TwinOverlay } from '../components/TwinOverlay';
import { assumedIntrinsics } from '../utils/cameraCalibration';
import { poseFromViewpoint } from '../tracking/modelTracker';

interface StudioScreenProps {
  projectUid: string;
  onBack: () => void;
}

const PREVIEW_K = assumedIntrinsics(1280, 720);

/** Twin Studio (plan Phase 4b): initial viewpoint, matching threshold, overlay colour, steps, publish. */
export const StudioScreen: React.FC<StudioScreenProps> = ({ projectUid, onBack }) => {
  const [project, setProject] = useState<ARProject | null>(null);
  const [manifest, setManifest] = useState<TwinManifest | null>(null);
  const [features, setFeatures] = useState<TwinFeatureSet | null>(null);
  const [vp, setVp] = useState<ARViewpoint | null>(null);
  const [threshold, setThreshold] = useState(0.45);
  const [color, setColor] = useState('#2f6fe0');
  const [partClass, setPartClass] = useState('');
  const [description, setDescription] = useState('');
  const [steps, setSteps] = useState<ARStep[]>([]);
  const [tab, setTab] = useState<'MODELS' | 'STEPS'>('STEPS');
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    arApi.getProject(projectUid).then((p) => Promise.all([p, api.getTwinManifest(p.product_code), api.getTwinFeatures(p.product_code)])).then(([p, m, f]) => {
      setProject(p); setManifest(m); setFeatures(f);
      setVp(p.initial_viewpoint); setThreshold(p.matching_threshold); setColor(p.overlay_color);
      setPartClass(p.part_class || ''); setDescription(p.description || ''); setSteps(p.steps);
    }).catch((e: Error) => setMsg(e.message));
  }, [projectUid]);

  const pose = useMemo(() => (vp ? poseFromViewpoint(vp.azimuth_deg, vp.elevation_deg, vp.distance_mm, vp.target_mm, vp.roll_deg) : null), [vp]);
  const touch = () => setDirty(true);
  const setV = (k: keyof ARViewpoint, v: number) => { setVp((o) => (o ? { ...o, [k]: v } : o)); touch(); };

  const save = async (): Promise<ARProject | null> => {
    if (!project || !vp) return null;
    try {
      await arApi.updateProject(project.uid, { initial_viewpoint: vp, matching_threshold: threshold, overlay_color: color, part_class: partClass, description });
      const p = await arApi.replaceSteps(project.uid, steps);
      setProject(p); setSteps(p.steps); setDirty(false);
      setMsg('Saved (unpublished).');
      return p;
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Save failed');
      return null;
    }
  };

  const publish = async () => {
    if (!project) return;
    if (dirty && !(await save())) return;
    try {
      const p = await arApi.publish(project.uid);
      setProject(p);
      setMsg(`Published revision ${p.revision}.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Publish failed');
    }
  };

  if (!project || !manifest || !features || !vp) return <div className="p-6 text-sm text-slate-400 bg-[#0f1216] min-h-screen">{msg || 'Loading Twin Studio…'}</div>;
  const [ex, ey, ez] = manifest.bbox_mm.extents;
  const slider = (label: string, k: keyof ARViewpoint, min: number, max: number, step: number, unit: string) => (
    <label className="block text-xs">{label} <span className="font-mono">{(vp[k] as number).toFixed(0)} {unit}</span>
      <input aria-label={label} type="range" min={min} max={max} step={step} value={vp[k] as number} onChange={(e) => setV(k, Number(e.target.value))} className="w-full" /></label>
  );

  return (
    <div className="min-h-screen bg-[#0f1216] text-white flex flex-col">
      <header className="flex items-center justify-between px-4 py-2 border-b border-slate-800">
        <button onClick={onBack} className="flex items-center gap-1 text-sm"><ArrowLeft className="w-4 h-4" />Home</button>
        <div className="text-sm">Twin Studio | {project.name} {dirty || !project.published ? <span className="text-amber-300">(unpublished)</span> : <span className="text-teal-300">rev {project.revision}</span>}</div>
        <div className="flex gap-2">
          <button onClick={() => void save()} className="px-3 py-1.5 rounded-md bg-[#2a2f37] text-xs flex items-center gap-1"><Save className="w-3 h-3" />Save</button>
          <button onClick={() => void publish()} className="px-3 py-1.5 rounded-md bg-teal-600 text-xs flex items-center gap-1"><Upload className="w-3 h-3" />Publish Project</button>
        </div>
      </header>
      {msg && <div className="px-4 py-2 text-xs bg-slate-800">{msg}</div>}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-[300px_1fr_300px] min-h-0">
        <aside className="bg-[#14181d] p-3 text-sm overflow-y-auto">
          <div className="grid grid-cols-2 rounded-md overflow-hidden border border-slate-700 mb-3 text-xs">
            <button onClick={() => setTab('MODELS')} className={`py-1.5 ${tab === 'MODELS' ? 'bg-white text-black' : ''}`}>Models</button>
            <button onClick={() => setTab('STEPS')} className={`py-1.5 ${tab === 'STEPS' ? 'bg-white text-black' : ''}`}>Steps</button>
          </div>
          {tab === 'MODELS' ? (
            <div className="text-xs space-y-1"><div>{manifest.name}</div><div className="text-slate-500">{manifest.drawing}</div><div className="text-slate-500">twin rev {manifest.revision} · {manifest.status}</div></div>
          ) : (
            <div className="space-y-3">
              {steps.map((s, i) => (
                <div key={i} className="p-2 rounded-lg bg-[#1b2027] space-y-1">
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-slate-400 w-5">{i + 1}</span>
                    <input aria-label={`step ${i + 1} name`} value={s.name} onChange={(e) => { setSteps((st) => st.map((x, j) => (j === i ? { ...x, name: e.target.value } : x))); touch(); }} className="flex-1 bg-[#232831] rounded px-2 py-1 text-xs" />
                    <button aria-label="move up" disabled={i === 0} onClick={() => { setSteps((st) => { const a = [...st]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; return a; }); touch(); }}><ArrowUp className="w-3 h-3" /></button>
                    <button aria-label="move down" disabled={i === steps.length - 1} onClick={() => { setSteps((st) => { const a = [...st]; [a[i + 1], a[i]] = [a[i], a[i + 1]]; return a; }); touch(); }}><ArrowDown className="w-3 h-3" /></button>
                    <button aria-label="delete step" onClick={() => { setSteps((st) => st.filter((_, j) => j !== i)); touch(); }}><Trash2 className="w-3 h-3 text-red-400" /></button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {features.features.map((f) => {
                      const on = s.feature_refs.includes(f.id);
                      return <button key={f.id} title={f.name} onClick={() => { setSteps((st) => st.map((x, j) => (j === i ? { ...x, feature_refs: on ? x.feature_refs.filter((r) => r !== f.id) : [...x.feature_refs, f.id] } : x))); touch(); }}
                                     className={`px-1.5 py-0.5 rounded text-[10px] ${on ? 'bg-teal-700' : 'bg-[#232831] text-slate-400'}`}>{f.id}</button>;
                    })}
                  </div>
                </div>
              ))}
              <button onClick={() => { setSteps((st) => [...st, { name: `Step ${st.length + 1}`, feature_refs: [] }]); touch(); }} className="text-xs flex items-center gap-1 text-teal-300"><Plus className="w-3 h-3" />Add step</button>
            </div>
          )}
        </aside>

        <main className="relative bg-[#3b4250] min-h-[420px]" data-testid="studio-preview">
          <div className="absolute top-2 left-2 z-10 text-xs bg-black/50 px-2 py-1 rounded">Dimens.: {ex.toFixed(1)} × {ey.toFixed(1)} × {ez.toFixed(1)} mm • Dist.: {vp.distance_mm.toFixed(0)} mm</div>
          <div className="absolute inset-0" style={{ aspectRatio: '16 / 9', maxHeight: '100%', margin: 'auto' }}>
            <TwinOverlay glbUrl={manifest.urls.glb} K={PREVIEW_K} pose={pose} dim color={color} />
          </div>
          <div className="absolute bottom-2 left-2 z-10 text-[11px] bg-black/50 px-2 py-1 rounded">Init guide preview: the operator aligns the real clip with this outline.</div>
        </main>

        <aside className="bg-[#14181d] p-4 space-y-4 text-sm overflow-y-auto">
          <div className="font-semibold">Project Settings</div>
          <label className="block text-xs">Part class<input value={partClass} onChange={(e) => { setPartClass(e.target.value); touch(); }} className="w-full mt-1 bg-[#232831] rounded px-2 py-1.5" /></label>
          <label className="block text-xs">Description<textarea value={description} onChange={(e) => { setDescription(e.target.value); touch(); }} className="w-full mt-1 bg-[#232831] rounded px-2 py-1.5 h-16" /></label>
          <label className="block text-xs">Overlay colour <input type="color" value={color} onChange={(e) => { setColor(e.target.value); touch(); }} className="ml-2 align-middle" /></label>
          <div className="font-semibold pt-2 flex items-center gap-2">Tracking Settings {!project.initial_viewpoint && <AlertTriangle className="w-4 h-4 text-amber-400" />}</div>
          <div className="text-xs text-slate-400">Initial Viewpoint</div>
          {slider('Azimuth', 'azimuth_deg', -180, 180, 1, '°')}
          {slider('Elevation', 'elevation_deg', -10, 85, 1, '°')}
          {slider('Distance', 'distance_mm', 150, 700, 5, 'mm')}
          {slider('Roll', 'roll_deg', -45, 45, 1, '°')}
          <label className="block text-xs">Global Matching Threshold <span className="font-mono">{Math.round(threshold * 100)}</span>
            <input aria-label="matching threshold" type="range" min={0.4} max={0.8} step={0.01} value={threshold} onChange={(e) => { setThreshold(Number(e.target.value)); touch(); }} className="w-full" />
            <span className="flex justify-between text-[10px] text-slate-500"><span>40 %</span><span>80 %</span></span></label>
        </aside>
      </div>
    </div>
  );
};
