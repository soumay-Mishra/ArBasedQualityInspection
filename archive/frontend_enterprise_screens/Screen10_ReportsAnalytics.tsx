import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { FileText, Download, TrendingUp, BarChart2, ShieldCheck, CheckCircle2, ChevronDown } from 'lucide-react';

export const Screen10_ReportsAnalytics: React.FC = () => {
  const [selectedSessionUid, setSelectedSessionUid] = useState<string>('SESS-20261112-EB3990');

  const sessions = [
    {
      uid: 'SESS-20261112-EB3990',
      product_code: 'ERC-MKV',
      product_name: 'RDSO Elastic Rail Clip MK-V (RDSO/T-5919)',
      cad_rev: 'v5.0.0 (RDSO/T-5919)',
      operator: 'Chief Metrologist',
      decision: 'PASS' as const,
      date: '2026-11-12 11:35 UTC',
      defects_count: 0,
      measurements: [
        { name: 'Section_AB_Bar_Diameter', nominal: '23.000 mm', actual: '23.014 mm', dev: '+0.014 mm', status: 'PASS' },
        { name: 'Section_CD_Bar_Diameter', nominal: '20.640 mm', actual: '20.652 mm', dev: '+0.012 mm', status: 'PASS' },
        { name: 'Side_Elevation_Arch_Height', nominal: '68.000 mm', actual: '68.085 mm', dev: '+0.085 mm', status: 'PASS' },
        { name: 'Overall_Elevation_Length', nominal: '110.000 mm', actual: '110.120 mm', dev: '+0.120 mm', status: 'PASS' }
      ]
    },
    {
      uid: 'SESS-20261112-9842',
      product_code: 'PRD-TURB-01',
      product_name: 'HP Turbine Impeller Blade',
      cad_rev: 'v2.4.0 (Verified)',
      operator: 'Elena Vance',
      decision: 'PASS' as const,
      date: '2026-11-12 10:15 UTC',
      defects_count: 0,
      measurements: [
        { name: 'Root_Width', nominal: '42.000 mm', actual: '42.012 mm', dev: '+0.012 mm', status: 'PASS' },
        { name: 'Cooling_Bore', nominal: '8.500 mm', actual: '8.508 mm', dev: '+0.008 mm', status: 'PASS' }
      ]
    }
  ];

  const currentSession = sessions.find((s) => s.uid === selectedSessionUid) || sessions[0];

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-mono text-industrial-textPrimary tracking-wide flex items-center gap-2">
            <FileText className="w-5 h-5 text-industrial-accent" />
            TRACEABLE QUALITY CERTIFICATES & METROLOGY ANALYTICS
          </h1>
          <p className="text-xs text-industrial-textSecondary mt-0.5">
            Automated PDF generation compliant with ISO 17025 calibration traceability standards
          </p>
        </div>

        {/* Session Selector */}
        <div className="flex items-center gap-3">
          <select
            value={selectedSessionUid}
            onChange={(e) => setSelectedSessionUid(e.target.value)}
            className="px-3 py-1.5 rounded-lg bg-industrial-surface border border-industrial-glassBorder text-industrial-accent font-mono text-xs font-semibold focus:outline-none"
          >
            {sessions.map((s) => (
              <option key={s.uid} value={s.uid}>
                {s.uid} — {s.product_code} ({s.decision})
              </option>
            ))}
          </select>

          <a
            href={`/api/v1/inspection/session/${currentSession.uid}/report.pdf`}
            target="_blank"
            rel="noreferrer"
            className="px-4 py-2 rounded-lg bg-industrial-accent text-white font-mono text-xs font-semibold flex items-center gap-2 hover:bg-industrial-accent/90 shadow-glow transition-all"
          >
            <Download className="w-4 h-4" />
            <span>Download PDF Report</span>
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Certificate Preview Card (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          <GlassCard elevated={true} className="p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-industrial-glassBorder">
              <div>
                <span className="text-xs font-mono font-bold text-industrial-textPrimary">
                  OFFICIAL METROLOGY CERTIFICATE PREVIEW
                </span>
                <p className="text-[11px] text-industrial-textSecondary font-mono">
                  REPORT UID: {currentSession.uid}
                </p>
              </div>

              <StatusPill status={currentSession.decision} />
            </div>

            {/* Document Mockup */}
            <div className="p-5 rounded-lg bg-industrial-bg/90 border border-industrial-glassBorder space-y-4 text-xs font-mono">
              <div className="flex justify-between items-start pb-3 border-b border-industrial-accent/30">
                <div>
                  <h4 className="font-bold text-sm text-industrial-textPrimary">VISIONINSPECT OS</h4>
                  <p className="text-[10px] text-industrial-textSecondary">OFFICIAL INSPECTION & METROLOGY CERTIFICATE</p>
                </div>
                <div className="text-right text-[10px] text-industrial-textSecondary">
                  <p>ISO 14253-1 / ASME Y14.5</p>
                  <p>Date: {currentSession.date}</p>
                </div>
              </div>

              {/* Provenance Block */}
              <div className="grid grid-cols-3 gap-2 p-2.5 rounded bg-industrial-surface/50 text-[11px]">
                <div>
                  <span className="text-industrial-textSecondary block">Product:</span>
                  <span className="text-industrial-textPrimary font-semibold">{currentSession.product_code}</span>
                </div>
                <div>
                  <span className="text-industrial-textSecondary block">CAD Rev:</span>
                  <span className="text-industrial-textPrimary font-semibold">{currentSession.cad_rev}</span>
                </div>
                <div>
                  <span className="text-industrial-textSecondary block">Operator:</span>
                  <span className="text-industrial-textPrimary font-semibold">{currentSession.operator}</span>
                </div>
              </div>

              {/* Dimensional Table Snippet */}
              <div className="space-y-1">
                <p className="text-[10px] font-bold text-industrial-accent">DIMENSIONAL CONFORMANCE TABLE</p>
                <div className="p-2 rounded bg-industrial-surface/40 text-[10px] space-y-1">
                  <div className="flex justify-between text-industrial-textSecondary border-b border-industrial-glassBorder pb-1">
                    <span>Feature</span>
                    <span>Nominal</span>
                    <span>Actual</span>
                    <span>Deviation</span>
                    <span>Status</span>
                  </div>
                  {currentSession.measurements.map((m, idx) => (
                    <div key={idx} className="flex justify-between text-industrial-textPrimary">
                      <span>{m.name}</span>
                      <span>{m.nominal}</span>
                      <span>{m.actual}</span>
                      <span className={m.status === 'PASS' ? 'text-industrial-success' : 'text-industrial-failure'}>
                        {m.dev}
                      </span>
                      <span className={m.status === 'PASS' ? 'text-industrial-success font-bold' : 'text-industrial-failure font-bold'}>
                        {m.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Defect Summary Snippet */}
              <div className="p-2 rounded bg-industrial-surface/30 text-[10px] flex justify-between">
                <span className="text-industrial-textSecondary">Surface Defects Detected:</span>
                <span className={currentSession.defects_count > 0 ? 'text-industrial-failure font-bold' : 'text-industrial-success font-bold'}>
                  {currentSession.defects_count} defects found
                </span>
              </div>

              {/* Signature block */}
              <div className="pt-3 border-t border-industrial-glassBorder/60 flex justify-between text-[10px] text-industrial-textSecondary">
                <div>
                  <span>Certified By: Chief Metrologist</span>
                  <p className="text-industrial-textPrimary font-mono mt-1">{currentSession.operator} (Verified)</p>
                </div>
                <div className="text-right">
                  <span>Cryptographic Proof:</span>
                  <p className="text-industrial-accent font-mono mt-1">SHA256:7a8b9c0d1e2f3a4b</p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-industrial-textSecondary font-mono flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-industrial-success" />
                <span>Digitally signed and archived in visioninspect.db</span>
              </span>

              <a
                href={`/api/v1/inspection/session/${currentSession.uid}/report.pdf`}
                target="_blank"
                rel="noreferrer"
                className="px-4 py-2 rounded-lg bg-industrial-accent text-white font-mono text-xs font-semibold flex items-center gap-2 shadow-glow hover:bg-industrial-accent/90"
              >
                <Download className="w-4 h-4" />
                <span>Download Official PDF Certificate</span>
              </a>
            </div>
          </GlassCard>
        </div>

        {/* Analytics & Process Capability Cp/Cpk (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <GlassCard className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono font-bold text-industrial-textPrimary">
                STATISTICAL PROCESS CONTROL (SPC)
              </span>
              <BarChart2 className="w-4 h-4 text-industrial-accent" />
            </div>

            <div className="space-y-3 pt-2">
              <div className="p-3 rounded-lg bg-industrial-bg/60 border border-industrial-glassBorder flex justify-between items-center text-xs font-mono">
                <div>
                  <p className="text-industrial-textSecondary">Process Capability (Cp):</p>
                  <p className="text-lg font-bold text-industrial-success font-mono">1.68</p>
                </div>
                <span className="text-[10px] text-industrial-success font-bold bg-industrial-success/20 px-2 py-0.5 rounded">
                  SIX SIGMA BENCHMARK
                </span>
              </div>

              <div className="p-3 rounded-lg bg-industrial-bg/60 border border-industrial-glassBorder flex justify-between items-center text-xs font-mono">
                <div>
                  <p className="text-industrial-textSecondary">Process Index (Cpk):</p>
                  <p className="text-lg font-bold text-industrial-success font-mono">1.54</p>
                </div>
                <span className="text-[10px] text-industrial-success font-bold bg-industrial-success/20 px-2 py-0.5 rounded">
                  CENTERED PROCESS
                </span>
              </div>

              <div className="p-3 rounded-lg bg-industrial-bg/60 border border-industrial-glassBorder space-y-1 text-xs font-mono">
                <span className="text-industrial-textSecondary">Tolerance Guard Band Margin:</span>
                <p className="text-industrial-textPrimary font-semibold">
                  0.007 mm expanded guard margin (U at 95% confidence, k=2)
                </p>
              </div>
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );
};
