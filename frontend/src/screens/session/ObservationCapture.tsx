import React, { useEffect, useRef, useState } from 'react';
import { Eraser, Highlighter, Pencil, Redo2, Trash2, Undo2 } from 'lucide-react';

interface Stroke {
  tool: 'pen' | 'marker' | 'eraser';
  color: string;
  size: number;
  pts: { x: number; y: number }[];
}

interface ObservationCaptureProps {
  image: HTMLCanvasElement;   // frozen AR composite (video + twin + active tool colours)
  initialNotes?: string;
  onCancel: () => void;
  onSave: (merged: Blob, sketch: Blob, notes: string) => Promise<void> | void;
}

const COLORS = ['#ef4444', '#22c55e', '#eab308', '#ffffff'];
const SIZES = [3, 6, 11];

/** Twyn-style "Observation Capture": freehand sketch over the frozen AR screenshot. */
export const ObservationCapture: React.FC<ObservationCaptureProps> = ({ image, initialNotes = '', onCancel, onSave }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [redo, setRedo] = useState<Stroke[]>([]);
  const [tool, setTool] = useState<Stroke['tool']>('pen');
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [notes, setNotes] = useState(initialNotes);
  const [saving, setSaving] = useState(false);
  const drawing = useRef<Stroke | null>(null);

  const paint = (ctx: CanvasRenderingContext2D, list: Stroke[]) => {
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    for (const s of list) {
      if (s.pts.length < 1) continue;
      ctx.save();
      ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over';
      ctx.globalAlpha = s.tool === 'marker' ? 0.35 : 1;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.tool === 'marker' ? s.size * 3 : s.tool === 'eraser' ? s.size * 3 : s.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(s.pts[0].x, s.pts[0].y);
      for (const p of s.pts.slice(1)) ctx.lineTo(p.x, p.y);
      if (s.pts.length === 1) ctx.lineTo(s.pts[0].x + 0.1, s.pts[0].y);
      ctx.stroke();
      ctx.restore();
    }
  };

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    c.width = image.width;
    c.height = image.height;
    paint(c.getContext('2d')!, strokes);
  }, [image, strokes]);

  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * image.width, y: ((e.clientY - r.top) / r.height) * image.height };
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = { tool, color, size: size * (image.width / 1000), pts: [toCanvas(e)] };
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    drawing.current.pts.push(toCanvas(e));
    paint(canvasRef.current!.getContext('2d')!, [...strokes, drawing.current]);
  };
  const up = () => {
    if (!drawing.current) return;
    setStrokes((s) => [...s, drawing.current!]);
    setRedo([]);
    drawing.current = null;
  };

  const save = async () => {
    setSaving(true);
    try {
      const sketch = canvasRef.current!;
      const merged = document.createElement('canvas');
      merged.width = image.width;
      merged.height = image.height;
      const m = merged.getContext('2d')!;
      m.drawImage(image, 0, 0);
      m.drawImage(sketch, 0, 0);
      const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/png'));
      await onSave(await toBlob(merged), await toBlob(sketch), notes);
    } finally {
      setSaving(false);
    }
  };

  const btn = (active: boolean) => `w-9 h-9 rounded-lg flex items-center justify-center border ${active ? 'bg-white text-black border-white' : 'border-slate-600 text-white'}`;

  return (
    <div className="fixed inset-0 z-[70] bg-[#111418] text-white flex flex-col">
      <div className="flex items-center justify-between px-5 py-3">
        <button onClick={onCancel} aria-label="Cancel capture" className="text-teal-400 text-sm">Cancel</button>
        <div className="font-semibold">Observation Capture</div>
        <button onClick={() => void save()} disabled={saving} aria-label="Save capture" className="text-teal-400 text-sm font-bold disabled:opacity-40">{saving ? 'Saving…' : 'Save'}</button>
      </div>
      <div className="flex-1 flex items-center justify-center p-4 min-h-0">
        <div className="relative max-h-full max-w-full" style={{ aspectRatio: `${image.width} / ${image.height}`, height: '100%' }}>
          <img src={image.toDataURL('image/png')} alt="AR capture" className="absolute inset-0 w-full h-full object-contain select-none" draggable={false} />
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full touch-none cursor-crosshair"
                  onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-6 px-6 py-4 bg-[#181c22] text-[11px]">
        <div><div className="mb-1 text-slate-400">Color</div><div className="flex gap-1">
          {COLORS.map((c) => <button key={c} aria-label={`color ${c}`} onClick={() => setColor(c)} className={btn(color === c)}><span className="w-4 h-4 rounded-full" style={{ background: c }} /></button>)}
        </div></div>
        <div><div className="mb-1 text-slate-400">Tool</div><div className="flex gap-1">
          <button aria-label="pen" onClick={() => setTool('pen')} className={btn(tool === 'pen')}><Pencil className="w-4 h-4" /></button>
          <button aria-label="marker" onClick={() => setTool('marker')} className={btn(tool === 'marker')}><Highlighter className="w-4 h-4" /></button>
          <button aria-label="eraser" onClick={() => setTool('eraser')} className={btn(tool === 'eraser')}><Eraser className="w-4 h-4" /></button>
        </div></div>
        <div><div className="mb-1 text-slate-400">Pen Size</div><div className="flex gap-1">
          {SIZES.map((s) => <button key={s} aria-label={`size ${s}`} onClick={() => setSize(s)} className={btn(size === s)}><span className="rounded-full bg-current" style={{ width: s + 2, height: s + 2 }} /></button>)}
        </div></div>
        <div><div className="mb-1 text-slate-400">Actions</div><div className="flex gap-1">
          <button aria-label="undo" disabled={!strokes.length} onClick={() => { setRedo((r) => [strokes[strokes.length - 1], ...r]); setStrokes((s) => s.slice(0, -1)); }} className={btn(false) + ' disabled:opacity-30'}><Undo2 className="w-4 h-4" /></button>
          <button aria-label="redo" disabled={!redo.length} onClick={() => { setStrokes((s) => [...s, redo[0]]); setRedo((r) => r.slice(1)); }} className={btn(false) + ' disabled:opacity-30'}><Redo2 className="w-4 h-4" /></button>
          <button aria-label="clear" disabled={!strokes.length} onClick={() => { setStrokes([]); setRedo([]); }} className={btn(false) + ' disabled:opacity-30'}><Trash2 className="w-4 h-4" /></button>
        </div></div>
        <div className="flex-1 min-w-[200px]"><div className="mb-1 text-slate-400">Notes</div>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Neutral" className="w-full px-3 py-2 rounded-lg bg-[#232831] border border-slate-700 text-sm" />
        </div>
      </div>
    </div>
  );
};
