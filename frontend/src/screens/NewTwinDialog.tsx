import React, { useRef, useState } from 'react';
import { Upload, Box as BoxIcon, X } from 'lucide-react';
import { api, TwinCreated } from '../services/api';

interface Props { onClose: () => void; onCreated: (r: TwinCreated) => void }

const EXTS = ['.step', '.stp', '.iges', '.igs', '.stl', '.obj', '.glb', '.gltf', '.ply', '.off', '.dxf'];
const extOf = (n: string) => (n.match(/\.[^.]+$/)?.[0] || '').toLowerCase();

/**
 * Create a digital twin for any product: upload its CAD (3D, or a 2D DXF profile that is extruded or revolved),
 * or type the size of a box-shaped object (book, carton). The backend builds the twin and a published inspection
 * project, so a session can start straight away.
 */
export const NewTwinDialog: React.FC<Props> = ({ onClose, onCreated }) => {
  const [tab, setTab] = useState<'file' | 'box'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [units, setUnits] = useState('mm');
  const [dxfMode, setDxfMode] = useState<'extrude' | 'revolve'>('extrude');
  const [thickness, setThickness] = useState(10);
  const [box, setBox] = useState({ l: 210, h: 30, d: 148 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDxf = !!file && file.name.toLowerCase().endsWith('.dxf');
  const fileRef = useRef<HTMLInputElement | null>(null);
  // No `accept` filter on the input: Android's file picker greys out every file whose extension it has no MIME type
  // for (.step, .stl, .dxf ...), so nothing could be selected on the phone. The extension is checked here instead.
  const pick = (f: File | null) => {
    setError(null);
    if (!f) { setFile(null); return; }
    const ext = extOf(f.name);
    if (ext === '.pdf') {
      setFile(null);
      setError('PDF drawings cannot be turned into 3D automatically. Export the part from the CAD software as STEP (3D) or DXF (2D profile) and upload that file.');
      return;
    }
    if (!EXTS.includes(ext)) {
      setFile(null);
      setError(`"${f.name}" is not a supported CAD file. Use ${EXTS.join(', ')}.`);
      return;
    }
    setFile(f);
    if (!name) setName(f.name.replace(/\.[^.]+$/, ''));
  };

  const submit = async () => {
    setError(null); setBusy(true);
    try {
      const r = tab === 'file'
        ? await api.uploadCad(file!, { name: name || file!.name.replace(/\.[^.]+$/, ''), units, dxfMode, thicknessMm: thickness })
        : await api.createBox(name || 'Book', box.l, box.h, box.d);
      onCreated(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Twin could not be built');
    } finally {
      setBusy(false);
    }
  };
  const canSubmit = !busy && (tab === 'box' ? box.l > 0 && box.h > 0 && box.d > 0 : !!file);
  const input = 'w-full mt-1 px-3 py-2 rounded-md bg-[#232831] border border-slate-700';

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50">
      <div className="w-[460px] max-w-[94vw] rounded-xl bg-[#1b1f25] p-5 text-sm space-y-3" role="dialog" aria-label="New digital twin">
        <div className="flex items-center justify-between">
          <div className="font-semibold text-base">New Digital Twin</div>
          <button aria-label="Close" onClick={onClose}><X className="w-5 h-5" /></button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setTab('file')} className={`py-2 rounded-md flex items-center justify-center gap-2 ${tab === 'file' ? 'bg-teal-700' : 'bg-[#2a2f37]'}`}><Upload className="w-4 h-4" />CAD file</button>
          <button onClick={() => setTab('box')} className={`py-2 rounded-md flex items-center justify-center gap-2 ${tab === 'box' ? 'bg-teal-700' : 'bg-[#2a2f37]'}`}><BoxIcon className="w-4 h-4" />Box / book</button>
        </div>
        <label className="block"><span className="text-xs text-slate-400">Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tab === 'box' ? 'Book' : 'Part name'} className={input} /></label>
        {tab === 'file' ? (
          <>
            <div className="block"><span className="text-xs text-slate-400">CAD file: 3D (STEP, IGES, STL, OBJ, GLB, PLY) or 2D DXF profile</span>
              <input ref={fileRef} type="file" aria-label="CAD file" className="hidden"
                     onChange={(e) => { pick(e.target.files?.[0] || null); e.target.value = ''; }} />
              <button type="button" onClick={() => fileRef.current?.click()} data-testid="choose-cad"
                      className="w-full mt-1 px-3 py-3 rounded-md bg-[#232831] border border-dashed border-teal-500 flex items-center justify-center gap-2">
                <Upload className="w-4 h-4" />{file ? `${file.name} (${(file.size / 1024).toFixed(0)} kB) · change` : 'Choose CAD file'}
              </button></div>
            <label className="block"><span className="text-xs text-slate-400">Units of the file (STEP and DXF with units declared are converted automatically)</span>
              <select value={units} onChange={(e) => setUnits(e.target.value)} className={input}>
                {['mm', 'cm', 'm', 'in'].map((u) => <option key={u} value={u}>{u}</option>)}
              </select></label>
            {isDxf && (
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className="text-xs text-slate-400">2D to 3D</span>
                  <select value={dxfMode} onChange={(e) => setDxfMode(e.target.value as 'extrude' | 'revolve')} className={input}>
                    <option value="extrude">Extrude (flat part)</option><option value="revolve">Revolve (round part)</option>
                  </select></label>
                {dxfMode === 'extrude' && (
                  <label className="block"><span className="text-xs text-slate-400">Thickness (mm)</span>
                    <input type="number" min={0.1} step={0.1} value={thickness} onChange={(e) => setThickness(Number(e.target.value))} className={input} /></label>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {([['l', 'Length (mm)'], ['h', 'Height / thickness (mm)'], ['d', 'Depth (mm)']] as const).map(([k, label]) => (
              <label key={k} className="block"><span className="text-xs text-slate-400">{label}</span>
                <input type="number" min={1} step={0.5} aria-label={label} value={box[k]} onChange={(e) => setBox((b) => ({ ...b, [k]: Number(e.target.value) }))} className={input} /></label>
            ))}
            <div className="col-span-3 text-xs text-slate-400">Measure the real object with a ruler: the twin must match its true size to lock.</div>
          </div>
        )}
        {error && <div className="p-2 rounded bg-red-900/70 text-xs">{error}</div>}
        <div className="grid grid-cols-2 gap-2 pt-2">
          <button onClick={onClose} className="py-2.5 rounded-md bg-[#2a2f37]">Cancel</button>
          <button onClick={() => void submit()} disabled={!canSubmit} className="py-2.5 rounded-md bg-teal-600 font-semibold disabled:opacity-50">
            {busy ? 'Building twin…' : 'Build twin'}
          </button>
        </div>
      </div>
    </div>
  );
};
