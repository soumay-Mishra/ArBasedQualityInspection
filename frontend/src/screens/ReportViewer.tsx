import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X, ZoomIn, ZoomOut, Bookmark } from 'lucide-react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { arApi } from '../services/arApi';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface ReportViewerProps {
  sessionUid: string;
  onClose: () => void;
}

interface OutlineItem { title: string; page: number; }

/** Inspection Session Report viewer (plan Phase 11): pages, zoom, search, bookmarks, filters, exports. */
export const ReportViewer: React.FC<ReportViewerProps> = ({ sessionUid, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [doc, setDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1.25);
  const [detailed, setDetailed] = useState(true);
  const [nokOnly, setNokOnly] = useState(false);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const task = pdfjs.getDocument(arApi.reportUrl(sessionUid, 'pdf', detailed, nokOnly));
    task.promise.then(async (d) => {
      if (cancelled) return;
      const items: OutlineItem[] = [];
      for (const o of (await d.getOutline()) || []) {
        try {
          const dest = typeof o.dest === 'string' ? await d.getDestination(o.dest) : o.dest;
          if (dest) items.push({ title: o.title, page: (await d.getPageIndex(dest[0] as never)) + 1 });
        } catch (_) { /* unresolved destination */ }
      }
      if (cancelled) return;
      setDoc(d);
      setPage(1);
      setOutline(items);
      setLoading(false);
    }).catch((e: Error) => {
      // a superseded load (filter toggled / StrictMode remount) rejects with "Worker was destroyed"
      if (cancelled) return;
      setError(e.message);
      setLoading(false);
    });
    return () => { cancelled = true; void task.destroy(); };
  }, [sessionUid, detailed, nokOnly]);

  useEffect(() => {
    if (!doc || !canvasRef.current) return;
    let task: pdfjs.RenderTask | null = null;
    doc.getPage(page).then((p) => {
      const vp = p.getViewport({ scale: zoom * (window.devicePixelRatio || 1) });
      const c = canvasRef.current!;
      c.width = vp.width;
      c.height = vp.height;
      c.style.width = `${vp.width / (window.devicePixelRatio || 1)}px`;
      task = p.render({ canvasContext: c.getContext('2d')!, viewport: vp });
      task.promise.catch(() => undefined);
    });
    return () => task?.cancel();
  }, [doc, page, zoom]);

  const search = useCallback(async () => {
    if (!doc || !query.trim()) { setHits([]); return; }
    const found: number[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const text = (await (await doc.getPage(i)).getTextContent()).items.map((it) => ('str' in it ? it.str : '')).join(' ');
      if (text.toLowerCase().includes(query.toLowerCase())) found.push(i);
    }
    setHits(found);
    if (found.length) setPage(found[0]);
  }, [doc, query]);

  const n = doc?.numPages || 0;
  const tbtn = 'w-10 h-10 rounded-md border border-slate-600 flex items-center justify-center disabled:opacity-30';
  const toggle = (on: boolean, set: (v: boolean) => void, label: string) => (
    <button onClick={() => set(!on)} className="flex flex-col items-start text-[11px]" aria-pressed={on}>
      <span className="text-slate-300">{label}</span>
      <span className="flex items-center gap-1 mt-0.5"><span className={`w-7 h-3.5 rounded-full ${on ? 'bg-teal-500' : 'bg-slate-600'} relative`}><span className={`absolute top-0.5 w-2.5 h-2.5 rounded-full bg-white ${on ? 'right-0.5' : 'left-0.5'}`} /></span>{on ? 'On' : 'Off'}</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 bg-[#111418] text-white flex flex-col">
      <div className="flex items-center justify-between px-5 py-3">
        <div className="text-lg">Inspection Session Report</div>
        <button aria-label="close report" onClick={onClose}><X className="w-5 h-5" /></button>
      </div>
      <div className="flex flex-wrap items-center gap-3 px-5 pb-3">
        <button aria-label="previous page" className={tbtn} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronUp className="w-4 h-4" /></button>
        <button aria-label="next page" className={tbtn} disabled={page >= n} onClick={() => setPage((p) => p + 1)}><ChevronDown className="w-4 h-4" /></button>
        <span className="text-sm" data-testid="page-indicator">Page {n ? page : 0} / {n}</span>
        <button aria-label="zoom out" className={tbtn} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><ZoomOut className="w-4 h-4" /></button>
        <button aria-label="zoom in" className={tbtn} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}><ZoomIn className="w-4 h-4" /></button>
        <span className="text-sm">({Math.round(zoom * 100)}%)</span>
        <div className="flex items-center gap-1 border border-slate-600 rounded-md px-2">
          <Search className="w-4 h-4" />
          <input aria-label="search report" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} className="bg-transparent outline-none text-sm py-2 w-32" placeholder="Search" />
          {hits.length > 0 && <span className="text-[11px] text-slate-400">{hits.length} page(s)</span>}
        </div>
        {toggle(detailed, setDetailed, 'Detailed Report')}
        {toggle(nokOnly, setNokOnly, 'NOK Obs. Only')}
        <div className="flex-1" />
        {(['xlsx', 'csv', 'pdf'] as const).map((f) => (
          <a key={f} href={arApi.reportUrl(sessionUid, f, detailed, nokOnly)} target="_blank" rel="noreferrer" className={tbtn + ' w-12 text-xs font-semibold'}>{f === 'xlsx' ? 'XLS' : f.toUpperCase()}</a>
        ))}
      </div>
      <div className="flex-1 flex min-h-0">
        <aside className="w-56 shrink-0 bg-[#181c22] p-3 overflow-y-auto hidden md:block">
          <div className="text-sm border-b-2 border-teal-500 inline-block mb-3">Bookmarks</div>
          {outline.map((o) => (
            <button key={o.title} onClick={() => setPage(o.page)} className={`w-full text-left text-sm py-1.5 flex gap-2 ${page === o.page ? 'text-teal-300' : ''}`}>
              <Bookmark className="w-4 h-4 shrink-0" />{o.title}
            </button>
          ))}
        </aside>
        <main className="flex-1 overflow-auto flex justify-center p-4 bg-[#22272e]">
          {error && <div className="text-red-300 text-sm">{error}</div>}
          {loading && !error && <div className="text-sm text-slate-400">Generating report…</div>}
          <canvas ref={canvasRef} className="shadow-xl bg-white" style={{ display: loading || error ? 'none' : 'block' }} />
        </main>
      </div>
    </div>
  );
};
