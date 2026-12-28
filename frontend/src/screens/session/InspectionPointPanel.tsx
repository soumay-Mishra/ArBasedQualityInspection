import React, { useEffect, useState } from 'react';
import { Camera, ChevronDown, ThumbsDown, ThumbsUp, Trash2, X } from 'lucide-react';
import { ARPointRec, Classification } from '../../types';
import { PointInput } from '../../services/arApi';

const CHARACTERISTICS = ['Missing part', 'Wrong position', 'Wrong dimension', 'Deformation', 'Surface defect', 'Other'];

interface InspectionPointPanelProps {
  point: ARPointRec | null;          // null = new point (not yet saved)
  draft: PointInput;
  onSave: (input: PointInput) => Promise<void>;
  onDiscard: () => void;
  onDelete?: () => void;
  onAddCapture: (current: PointInput) => void;   // receives the unsaved edits so they are persisted first
  onDeleteCapture: (uid: string) => void;
  readOnly?: boolean;
}

/** Twyn-style Inspection Point panel (Information / Observation / Captures / Deviation). */
export const InspectionPointPanel: React.FC<InspectionPointPanelProps> = ({
  point, draft, onSave, onDiscard, onDelete, onAddCapture, onDeleteCapture, readOnly
}) => {
  const [title, setTitle] = useState(draft.title || point?.title || '');
  const [partRef, setPartRef] = useState(point?.part_reference ?? draft.part_reference ?? '');
  const [notes, setNotes] = useState(point?.notes ?? draft.notes ?? '');
  const [cls, setCls] = useState<Classification>(point?.classification ?? draft.classification ?? 'NEUTRAL');
  const [devChar, setDevChar] = useState(point?.deviation_characteristic ?? draft.deviation_characteristic ?? '');
  const [xyz, setXyz] = useState<string[]>(
    (point?.deviation_xyz_mm ?? draft.deviation_xyz_mm ?? [null, null, null]).map((v) => (v === null || v === undefined ? '' : String(v)))
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (draft.deviation_xyz_mm) setXyz(draft.deviation_xyz_mm.map((v) => (v === null || v === undefined ? '' : String(v))));
  }, [draft.deviation_xyz_mm]);

  const current = (): PointInput => {
    const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s));
    return {
      title: title.trim() || undefined, part_reference: partRef || null, notes: notes || null, classification: cls,
      deviation_characteristic: devChar || null,
      deviation_xyz_mm: xyz.some((s) => s.trim() !== '') ? xyz.map(num) : null,
      anchor_mm: point?.anchor_mm ?? draft.anchor_mm ?? null, normal: point?.normal ?? draft.normal ?? null
    };
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(current());
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full px-3 py-2 rounded-md bg-[#232831] border border-slate-700 text-sm text-white placeholder-slate-500';
  const label = 'text-[11px] text-slate-400 mb-1 mt-3';
  const seg = (c: Classification) =>
    `flex-1 py-1.5 text-xs flex items-center justify-center gap-1 ${cls === c ? (c === 'NOK' ? 'bg-red-500/80 text-white' : c === 'OK' ? 'bg-emerald-500/80 text-white' : 'bg-slate-500 text-white') : 'text-slate-300'}`;
  const m = point?.measurement;

  return (
    <div className="absolute top-0 right-0 bottom-0 z-[60] w-[340px] max-w-full bg-[#181c22]/97 text-white flex flex-col shadow-2xl" role="dialog" aria-label="Inspection point">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <div className="font-semibold text-sm truncate">{point ? point.title : 'New Inspection Point'}</div>
        <button onClick={onDiscard} aria-label="close"><X className="w-4 h-4" /></button>
      </div>
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        <div className="text-xs font-semibold mt-3 flex items-center gap-1"><ChevronDown className="w-3 h-3" /> Information</div>
        <div className={label}>Title</div>
        <input disabled={readOnly} className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New Inspection Point" />
        <div className={label}>Part Reference</div>
        <input disabled={readOnly} className={field} value={partRef} onChange={(e) => setPartRef(e.target.value)} placeholder="Not set" />
        <div className={label}>Notes</div>
        <textarea disabled={readOnly} className={field + ' h-16'} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Not set" />

        <div className="text-xs font-semibold mt-4 flex items-center gap-1"><ChevronDown className="w-3 h-3" /> Observation</div>
        <div className={label}>Classification</div>
        <div className="flex rounded-md overflow-hidden border border-slate-700">
          <button disabled={readOnly} className={seg('NEUTRAL')} onClick={() => setCls('NEUTRAL')}>Neutral</button>
          <button disabled={readOnly} className={seg('NOK')} onClick={() => setCls('NOK')}>NOK <ThumbsDown className="w-3 h-3" /></button>
          <button disabled={readOnly} className={seg('OK')} onClick={() => setCls('OK')}>OK <ThumbsUp className="w-3 h-3" /></button>
        </div>
        {m && (
          <div className={`mt-3 p-2 rounded-md text-[11px] font-mono ${m.decision === 'FAIL' ? 'bg-red-950/60' : m.decision === 'PASS' ? 'bg-emerald-950/60' : 'bg-slate-800'}`}>
            {m.actual_mm !== null
              ? `${m.actual_mm.toFixed(3)} ± ${m.expanded_uncertainty_u_mm?.toFixed(3)} mm · nominal ${m.nominal_mm.toFixed(2)} +${m.tol_upper_mm.toFixed(2)}/${m.tol_lower_mm.toFixed(2)} · ${m.decision}`
              : `Not measured: ${m.reason || ''}`}
          </div>
        )}

        <div className={label + ' flex items-center justify-between'}>
          <span>Captures {point ? point.captures.length : 0}</span>
          <button disabled={readOnly} onClick={() => onAddCapture(current())} aria-label="add capture" className="p-1 rounded border border-slate-600"><Camera className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {point?.captures.map((c) => (
            <div key={c.uid} className="relative">
              <a href={c.url} target="_blank" rel="noreferrer"><img src={c.url} alt="capture" className="w-full h-16 object-cover rounded" /></a>
              {!readOnly && <button onClick={() => onDeleteCapture(c.uid)} aria-label="delete capture" className="absolute top-0.5 right-0.5 bg-black/60 rounded p-0.5"><Trash2 className="w-3 h-3" /></button>}
            </div>
          ))}
        </div>

        <div className="text-xs font-semibold mt-4 flex items-center gap-1"><ChevronDown className="w-3 h-3" /> Deviation</div>
        <div className={label}>Deviation Characteristic</div>
        <select disabled={readOnly} className={field} value={devChar} onChange={(e) => setDevChar(e.target.value)}>
          <option value="">Not set</option>
          {CHARACTERISTICS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className={label}>Position Deviation Note (mm)</div>
        <div className="grid grid-cols-3 gap-2">
          {['X', 'Y', 'Z'].map((a, i) => (
            <input key={a} disabled={readOnly} aria-label={`deviation ${a}`} className={field} placeholder={a} value={xyz[i]}
                   onChange={(e) => setXyz((v) => v.map((x, j) => (j === i ? e.target.value : x)))} />
          ))}
        </div>
        {point?.anchor_mm && <div className="text-[10px] text-slate-500 mt-2 font-mono">Anchored on twin at [{point.anchor_mm.map((v) => v.toFixed(1)).join(', ')}] mm</div>}
        {point && onDelete && !readOnly && <button onClick={onDelete} className="mt-4 text-xs text-red-400 flex items-center gap-1"><Trash2 className="w-3 h-3" /> Delete inspection point</button>}
      </div>
      {!readOnly && (
        <div className="grid grid-cols-2">
          <button onClick={onDiscard} className="py-4 bg-[#2a2f37] text-sm">Discard</button>
          <button onClick={() => void save()} disabled={saving} className="py-4 bg-teal-600 text-sm font-semibold disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      )}
    </div>
  );
};
