import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { Calculator, Box, Code, ExternalLink, Check, Copy } from 'lucide-react';

export const Screen18_EngineeringHub: React.FC = () => {
  // Tolerance calculator state
  const [nominal, setNominal] = useState(50.0);
  const [fitClass, setFitClass] = useState('H7');

  const fits: Record<string, { u: number; l: number; desc: string }> = {
    H7: { u: 0.025, l: 0.000, desc: 'Standard Clearance Fit (Hole Basis)' },
    H8: { u: 0.039, l: 0.000, desc: 'Loose Clearance Fit' },
    h6: { u: 0.000, l: -0.016, desc: 'Precision Shaft Fit' },
    js6: { u: 0.008, l: -0.008, desc: 'Symmetrical Transition Fit' },
    k6: { u: 0.018, l: 0.002, desc: 'Light Press / Interference Fit' },
    g6: { u: -0.009, l: -0.025, desc: 'Sliding Spindle Fit' }
  };

  const selectedFit = fits[fitClass] || fits['H7'];
  const tolBand = (selectedFit.u - selectedFit.l);
  const upperLimit = nominal + selectedFit.u;
  const lowerLimit = nominal + selectedFit.l;

  const [copied, setCopied] = useState(false);

  const curlExample = `curl -X POST https://api.visioninspect.ai/v1/hub/tolerance-calculator \\
  -H "Content-Type: application/json" \\
  -d '{"nominal_mm": 50.0, "iso_fit_class": "H7"}'`;

  const handleCopy = () => {
    navigator.clipboard.writeText(curlExample);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 17
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30 font-mono">
              OPEN ENGINEERING HUB • FREEMIUM TOOLS
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
            Public Engineering Hub & Metrology Calculators
          </h1>
          <p className="text-xs text-industrial-textSecondary">
            Free developer tools: ISO 286 fits, AQL sample size derivation, CAD geometry validation, and open REST APIs.
          </p>
        </div>
      </div>

      {/* Grid of Tools */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Tool 1: ISO 286 Tolerance Calculator */}
        <GlassCard title="ISO 286 Tolerance & Fit Calculator">
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-industrial-textSecondary">Nominal Dimension (mm)</label>
                <input
                  type="number"
                  step="0.001"
                  value={nominal}
                  onChange={(e) => setNominal(parseFloat(e.target.value) || 0)}
                  className="w-full mt-1.5 px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-industrial-textSecondary">ISO Fit Class</label>
                <select
                  value={fitClass}
                  onChange={(e) => setFitClass(e.target.value)}
                  className="w-full mt-1.5 px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
                >
                  {Object.keys(fits).map((f) => (
                    <option key={f} value={f}>{f} — {fits[f].desc}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Results Output */}
            <div className="p-4 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg space-y-3 font-mono text-xs">
              <div className="flex justify-between items-center pb-2 border-b border-industrial-glassBorder/40">
                <span className="text-industrial-textSecondary">Upper Specification Limit (USL):</span>
                <span className="text-emerald-400 font-bold">{upperLimit.toFixed(3)} mm ({selectedFit.u >= 0 ? `+${selectedFit.u.toFixed(3)}` : selectedFit.u.toFixed(3)})</span>
              </div>
              <div className="flex justify-between items-center pb-2 border-b border-industrial-glassBorder/40">
                <span className="text-industrial-textSecondary">Lower Specification Limit (LSL):</span>
                <span className="text-red-400 font-bold">{lowerLimit.toFixed(3)} mm ({selectedFit.l >= 0 ? `+${selectedFit.l.toFixed(3)}` : selectedFit.l.toFixed(3)})</span>
              </div>
              <div className="flex justify-between items-center pb-2 border-b border-industrial-glassBorder/40">
                <span className="text-industrial-textSecondary">Total Tolerance Span:</span>
                <span className="text-industrial-accent font-bold">{(tolBand * 1000).toFixed(1)} &mu;m ({tolBand.toFixed(3)} mm)</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-industrial-textSecondary">Recommended Gage Capability:</span>
                <span className="text-white font-semibold">
                  {tolBand <= 0.02 ? 'Laser Interferometer (0.5 μm resolution)' : 'Calibrated AR Point Cloud Metrology'}
                </span>
              </div>
            </div>
          </div>
        </GlassCard>

        {/* Tool 2: Open Developer API & Integration */}
        <GlassCard title="Developer REST APIs & Webhooks">
          <div className="space-y-4">
            <p className="text-xs text-gray-300 font-sans">
              Integrate VisionInspect OS algorithms directly into your Python pipelines, MES, or automated test stations.
            </p>

            <div className="relative">
              <pre className="p-3 bg-industrial-bg/90 rounded-lg border border-industrial-glassBorder font-mono text-[11px] text-blue-300 overflow-x-auto">
                {curlExample}
              </pre>
              <button
                onClick={handleCopy}
                className="absolute top-2 right-2 p-1.5 rounded bg-industrial-surface hover:bg-industrial-surfaceHover border border-industrial-glassBorder text-xs text-gray-300 flex items-center gap-1"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs font-mono">
              <div className="p-3 bg-industrial-bg/60 rounded border border-industrial-glassBorder">
                <span className="text-white font-semibold block">QIF Export API</span>
                <span className="text-industrial-textSecondary text-[10px]">ISO 23952 standard metrology JSON schema.</span>
              </div>
              <div className="p-3 bg-industrial-bg/60 rounded border border-industrial-glassBorder">
                <span className="text-white font-semibold block">OPC UA Telemetry</span>
                <span className="text-industrial-textSecondary text-[10px]">Spindle RPM, feed, temperature stream.</span>
              </div>
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
