import React, { useEffect, useState } from 'react';
import { Box, CheckCircle2, XCircle, FileText, Glasses, AlertTriangle } from 'lucide-react';
import { api } from '../services/api';
import { TwinFeatureSet, TwinManifest, TwinValidation } from '../types';
import { TwinPreview } from '../components/TwinPreview';

interface DigitalTwinScreenProps {
  onStartInspection: () => void;
}

const CHECK_LABELS: Record<string, string> = {
  D01_overall_length_110: 'Overall length (D face → heel)',
  D03_rearmost_surface_x: 'Rear of outer arch (42.5 − 41.8)',
  D05_overall_height_68: 'Overall height',
  D06_heel_arch_top_50_5: 'Heel arch top',
  D07_toe_flat_21_2: 'Flat toe height',
  D08_end_A_underside_4_9: 'End-A underside',
  D09_toe_axis_z: 'Toe axis offset (side elev.)',
  D09_end_A_axis_z: 'End-A axis offset (side elev.)',
  D10_D_to_B_90: 'D → B',
  D11_D_to_C_82: 'D → C',
  D12_taper_length_8: 'Taper C–B length',
  D14_dia_at_C: 'Ø at C (taper start)',
  D13_dia_AB_23: 'Bar Ø A–B',
  D15_dia_CD_20_64: 'Centre leg Ø C–D',
  D16_flat_toe_length_35: 'Flat toe length',
  D17_flat_toe_width_12: 'Flat toe width'
};

/**
 * Digital twin of the single supported part, built from the 2D drawing RDSO/T-5919 (erc_cad.pdf).
 * Shows the twin, its drawing-conformance report and the inspection features (all from the backend).
 */
export const Screen3_CADLibrary: React.FC<DigitalTwinScreenProps> = ({ onStartInspection }) => {
  const [manifest, setManifest] = useState<TwinManifest | null>(null);
  const [features, setFeatures] = useState<TwinFeatureSet | null>(null);
  const [validation, setValidation] = useState<TwinValidation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.getTwinManifest(), api.getTwinFeatures(), api.getTwinValidation()])
      .then(([m, f, v]) => {
        setManifest(m);
        setFeatures(f);
        setValidation(v);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) {
    return (
      <div className="p-6">
        <div className="p-4 rounded-xl border border-red-300 bg-red-50 text-red-700 text-sm flex gap-2">
          <AlertTriangle className="w-5 h-5 shrink-0" /> {error}
        </div>
      </div>
    );
  }
  if (!manifest || !features || !validation) {
    return <div className="p-6 text-sm text-industrial-textSecondary">Loading digital twin…</div>;
  }

  const [ex, ey, ez] = manifest.bbox_mm.extents;

  return (
    <div className="p-4 md:p-6 space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm">
        <div>
          <h1 className="text-xl font-bold font-mono text-industrial-textPrimary flex items-center gap-2">
            <Box className="w-5 h-5 text-industrial-accent" /> {manifest.name}
          </h1>
          <p className="text-xs text-industrial-textSecondary mt-1">{manifest.drawing}</p>
          <p className="text-xs text-industrial-textSecondary mt-0.5">
            Twin rev {manifest.revision} · status <b>{manifest.status}</b> · extents {ex.toFixed(2)} × {ey.toFixed(2)} × {ez.toFixed(2)} mm ({manifest.bbox_mm.source})
          </p>
        </div>
        <button
          onClick={onStartInspection}
          className="px-4 py-2.5 rounded-xl bg-industrial-accent text-white font-mono text-xs font-bold flex items-center gap-2 hover:bg-industrial-accentHover shadow-md shrink-0"
        >
          <Glasses className="w-4 h-4" /> Start AR inspection
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-white border border-industrial-glassBorder shadow-sm overflow-hidden">
          <div className="px-4 py-2 border-b text-xs font-mono font-bold">3D twin (canonical frame: X red, Y green, Z blue; grid 10 mm on the rail seat)</div>
          <TwinPreview glbUrl={manifest.urls.glb} className="h-[420px]" />
        </div>

        <div className="rounded-2xl bg-white border border-industrial-glassBorder shadow-sm overflow-hidden">
          <div className="px-4 py-2 border-b text-xs font-mono font-bold flex items-center gap-2">
            {validation.all_pass ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <XCircle className="w-4 h-4 text-red-600" />}
            Drawing conformance: every T-5919 dimension re-measured on the built solid
          </div>
          <table className="w-full text-xs font-mono">
            <thead className="bg-slate-50 text-slate-500">
              <tr><th className="text-left px-3 py-1.5">Dimension</th><th className="text-right px-3">Drawing</th><th className="text-right px-3">Twin</th><th className="text-right px-3">Δ</th><th className="px-3">OK</th></tr>
            </thead>
            <tbody>
              {Object.entries(validation.checks).map(([k, c]) => (
                <tr key={k} className="border-t">
                  <td className="px-3 py-1">{CHECK_LABELS[k] || k}</td>
                  <td className="text-right px-3">{c.expected.toFixed(2)}</td>
                  <td className="text-right px-3">{c.measured.toFixed(3)}</td>
                  <td className="text-right px-3">{c.deviation >= 0 ? '+' : ''}{c.deviation.toFixed(3)}</td>
                  <td className="text-center px-3">{c.pass ? '✓' : '✗'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3 py-2 text-[11px] text-slate-500 border-t">
            Mesh {validation.mesh.faces.toLocaleString()} faces, watertight {validation.mesh.watertight ? 'yes' : 'no'} ·
            min bend radius {validation.feasibility.min_axis_bend_radius_mm?.measured} mm
          </div>
        </div>
      </div>

      {validation.overlay_url && (
        <div className="rounded-2xl bg-white border border-industrial-glassBorder shadow-sm overflow-hidden">
          <div className="px-4 py-2 border-b text-xs font-mono font-bold flex items-center gap-2">
            <FileText className="w-4 h-4" /> Twin silhouette (red) over the scanned drawing views: Elevation · Side elevation · Plan
          </div>
          <img src={validation.overlay_url} alt="Twin overlaid on RDSO/T-5919 views" className="w-full" />
          <div className="px-4 py-2 text-[11px] text-slate-500">
            The sheet is marked NOT TO SCALE; each view is scaled from its own dimension lines. Dimensioned values are verified exactly in the table above.
          </div>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-industrial-glassBorder shadow-sm overflow-hidden">
        <div className="px-4 py-2 border-b text-xs font-mono font-bold">Inspection features ({features.features.length}) · {features.tolerance_policy}</div>
        <table className="w-full text-xs font-mono">
          <thead className="bg-slate-50 text-slate-500">
            <tr><th className="text-left px-3 py-1.5">ID</th><th className="text-left px-3">Feature</th><th className="text-right px-3">Nominal</th><th className="text-right px-3">Tolerance</th><th className="text-left px-3">Source</th><th className="text-left px-3">View</th></tr>
          </thead>
          <tbody>
            {features.features.map((f) => (
              <tr key={f.id} className="border-t">
                <td className="px-3 py-1">{f.id}</td>
                <td className="px-3">{f.name}{f.critical ? ' ★' : ''}</td>
                <td className="text-right px-3">{f.nominal_mm.toFixed(2)}</td>
                <td className="text-right px-3">+{f.tol_upper_mm.toFixed(2)} / {f.tol_lower_mm.toFixed(2)}</td>
                <td className={`px-3 ${f.tol_source === 'PROVISIONAL' ? 'text-amber-600' : 'text-emerald-700'}`}>{f.tol_source}</td>
                <td className="px-3">{f.drawing_view}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
