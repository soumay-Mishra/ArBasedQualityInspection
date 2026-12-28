import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { ClipboardList, CheckCircle2, ShieldCheck, Cpu, Download } from 'lucide-react';

interface ChecklistItem {
  step: number;
  feature: string;
  type: string;
  nominal: number;
  tol: string;
  tool: string;
  mandatory: boolean;
  instruction: string;
}

export const Screen12_InspectionPlanning: React.FC = () => {
  const [productCode, setProductCode] = useState('PRD-TURB-01');
  const [lotSize, setLotSize] = useState(250);
  const [samplingStandard, setSamplingStandard] = useState('ISO_2859_1_NORMAL');
  const [aqlLevel, setAqlLevel] = useState('1.0');
  const [planStatus, setPlanStatus] = useState<'DRAFT' | 'APPROVED'>('DRAFT');

  // Derived sampling logic
  const sampleSize = samplingStandard === 'ZERO_ACCEPTANCE_C0' ? 29 : 32;
  const ac = samplingStandard === 'ZERO_ACCEPTANCE_C0' ? 0 : 1;
  const re = ac + 1;

  const [items] = useState<ChecklistItem[]>([
    {
      step: 1,
      feature: 'SURFACE_INTEGRITY_SCAN',
      type: 'AI_VISUAL_DEFECT',
      nominal: 0.0,
      tol: 'Max 0.5 mm',
      tool: 'AR VisionInspect Segmentation',
      mandatory: true,
      instruction: '360-degree AR scan of impeller blades. Detect scratches, cracks, or pitting >= 0.5 mm.'
    },
    {
      step: 2,
      feature: 'Bore_Diameter_A',
      type: 'DIAMETER',
      nominal: 50.000,
      tol: '+/- 0.020 mm',
      tool: 'High-Precision Laser Micrometer',
      mandatory: true,
      instruction: 'Measure bore internal diameter along 3 perpendicular radial axes.'
    },
    {
      step: 3,
      feature: 'Flange_Thickness_B',
      type: 'LINEAR',
      nominal: 12.500,
      tol: '+/- 0.050 mm',
      tool: 'AR Calibrated Point Cloud Metrology',
      mandatory: true,
      instruction: 'Position AR reticle over flange top surface and capture 6DoF point cloud.'
    },
    {
      step: 4,
      feature: 'Blade_Root_Fillet_Radius',
      type: 'RADIUS',
      nominal: 3.200,
      tol: '+/- 0.080 mm',
      tool: 'Optical Contour Tracer',
      mandatory: true,
      instruction: 'Verify fillet transition geometry to mitigate fatigue stress concentration.'
    }
  ]);

  const handleApprove = () => {
    setPlanStatus('APPROVED');
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 08
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30 font-mono">
              ISO 2859-1 / C=0 COMPLIANT
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
            Intelligent Inspection Planning Studio
          </h1>
          <p className="text-xs text-industrial-textSecondary">
            Automated CAD-to-plan feature extraction, statistical sampling rules, and quality gate workflows.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <StatusPill status={planStatus === 'APPROVED' ? 'PASS' : 'UNCERTAIN'} label={`STATUS: ${planStatus}`} />
          <button
            onClick={handleApprove}
            disabled={planStatus === 'APPROVED'}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-lg transition-all"
          >
            <ShieldCheck className="w-4 h-4" />
            {planStatus === 'APPROVED' ? 'Engineering Approved' : 'Sign & Approve Plan'}
          </button>
        </div>
      </div>

      {/* Plan Parameters & Sampling Calculator */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <GlassCard title="Inspection Plan Parameters">
          <div className="space-y-4">
            <div>
              <label className="text-xs font-medium text-industrial-textSecondary">Target Product</label>
              <select
                value={productCode}
                onChange={(e) => setProductCode(e.target.value)}
                className="w-full mt-1.5 px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
              >
                <option value="PRD-TURB-01">PRD-TURB-01 (Turbine Impeller)</option>
                <option value="PRD-FLANGE-X">PRD-FLANGE-X (Precision Flange)</option>
                <option value="PRD-VALVE-02">PRD-VALVE-02 (Hydraulic Valve Body)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-industrial-textSecondary">Production Lot Size</label>
                <input
                  type="number"
                  value={lotSize}
                  onChange={(e) => setLotSize(parseInt(e.target.value) || 1)}
                  className="w-full mt-1.5 px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-industrial-textSecondary">AQL Threshold (%)</label>
                <select
                  value={aqlLevel}
                  onChange={(e) => setAqlLevel(e.target.value)}
                  className="w-full mt-1.5 px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
                >
                  <option value="0.65">0.65% (Critical Aerospace)</option>
                  <option value="1.0">1.0% (Standard Precision)</option>
                  <option value="2.5">2.5% (Commercial Grade)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-industrial-textSecondary">Sampling Standard</label>
              <select
                value={samplingStandard}
                onChange={(e) => setSamplingStandard(e.target.value)}
                className="w-full mt-1.5 px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
              >
                <option value="ISO_2859_1_NORMAL">ISO 2859-1 Level II (Normal Single)</option>
                <option value="ZERO_ACCEPTANCE_C0">Squeglia C=0 Zero-Acceptance Sampling</option>
                <option value="FULL_100_PERCENT">100% Full Comprehensive Inspection</option>
              </select>
            </div>
          </div>
        </GlassCard>

        {/* Statistical Sampling Verdict */}
        <GlassCard title="Statistical Sampling Mandate">
          <div className="flex flex-col justify-between h-full space-y-4">
            <div className="grid grid-cols-3 gap-2">
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg text-center">
                <span className="text-[10px] text-industrial-textSecondary uppercase font-mono block">Sample Size (n)</span>
                <span className="text-2xl font-bold font-mono text-industrial-accent">{sampleSize}</span>
                <span className="text-[10px] text-gray-400 block">units / lot</span>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg text-center">
                <span className="text-[10px] text-industrial-textSecondary uppercase font-mono block">Accept (Ac)</span>
                <span className="text-2xl font-bold font-mono text-emerald-400">{ac}</span>
                <span className="text-[10px] text-gray-400 block">max defects</span>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg text-center">
                <span className="text-[10px] text-industrial-textSecondary uppercase font-mono block">Reject (Re)</span>
                <span className="text-2xl font-bold font-mono text-red-400">{re}</span>
                <span className="text-[10px] text-gray-400 block">lot rejected</span>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-blue-500/10 border border-blue-500/20 text-xs text-blue-300">
              <span className="font-semibold block mb-1">Standard Reference:</span>
              Lot inspection requires evaluating exactly {sampleSize} randomly sampled parts from {lotSize} received.
              If defects &le; {ac}, the lot is accepted; if defects &ge; {re}, the lot is quarantined for 100% screening.
            </div>

            <div className="flex items-center gap-2 text-xs text-industrial-textSecondary font-mono">
              <Cpu className="w-4 h-4 text-industrial-accent" />
              <span>Synced with CAD Rev 1.2.0 GD&T Callouts</span>
            </div>
          </div>
        </GlassCard>

        {/* Plan Header Info */}
        <GlassCard title="Plan Governance & Traceability">
          <div className="space-y-2 text-xs font-mono">
            <div className="flex justify-between py-1 border-b border-industrial-glassBorder/40">
              <span className="text-industrial-textSecondary">Plan Document ID:</span>
              <span className="text-white font-semibold">PLAN-{productCode}-REV-B</span>
            </div>
            <div className="flex justify-between py-1 border-b border-industrial-glassBorder/40">
              <span className="text-industrial-textSecondary">Created By:</span>
              <span className="text-white">Dr. Eleanor Vance (Lead Metrologist)</span>
            </div>
            <div className="flex justify-between py-1 border-b border-industrial-glassBorder/40">
              <span className="text-industrial-textSecondary">Effective Date:</span>
              <span className="text-white">2026-11-12</span>
            </div>
            <div className="flex justify-between py-1 border-b border-industrial-glassBorder/40">
              <span className="text-industrial-textSecondary">Compliance Standard:</span>
              <span className="text-white">AS9100D / ISO 17025</span>
            </div>
            <div className="pt-2">
              <button className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-industrial-surface hover:bg-industrial-surfaceHover border border-industrial-glassBorder rounded-lg text-xs text-industrial-textPrimary font-semibold transition-all">
                <Download className="w-3.5 h-3.5 text-industrial-accent" />
                Export QIF Inspection Plan (ISO 23952)
              </button>
            </div>
          </div>
        </GlassCard>
      </div>

      {/* Step-by-Step Checklist */}
      <GlassCard title="Automated CAD-Derived Inspection Checklist">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead>
              <tr className="border-b border-industrial-glassBorder text-industrial-textSecondary uppercase">
                <th className="py-2.5 px-3">Step</th>
                <th className="py-2.5 px-3">Feature Name</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Nominal Spec</th>
                <th className="py-2.5 px-3">Tolerance Band</th>
                <th className="py-2.5 px-3">Mandatory Instrument</th>
                <th className="py-2.5 px-3">Execution Directive</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-industrial-glassBorder/30">
              {items.map((it) => (
                <tr key={it.step} className="hover:bg-white/[0.02] transition-colors">
                  <td className="py-3 px-3 text-industrial-accent font-bold">#{it.step}</td>
                  <td className="py-3 px-3 text-white font-semibold flex items-center gap-2">
                    <ClipboardList className="w-3.5 h-3.5 text-blue-400" />
                    {it.feature}
                  </td>
                  <td className="py-3 px-3 text-industrial-textSecondary">{it.type}</td>
                  <td className="py-3 px-3 text-white font-bold">{it.nominal.toFixed(3)} mm</td>
                  <td className="py-3 px-3 text-emerald-400 font-semibold">{it.tol}</td>
                  <td className="py-3 px-3 text-blue-300">
                    <span className="px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20 text-[11px]">
                      {it.tool}
                    </span>
                  </td>
                  <td className="py-3 px-3 text-gray-300 font-sans text-xs">{it.instruction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  );
};
