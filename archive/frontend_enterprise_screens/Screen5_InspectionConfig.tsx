import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { Sliders, Plus, Save, ShieldAlert, Camera, Gauge } from 'lucide-react';

export const Screen5_InspectionConfig: React.FC = () => {
  const [targetDefectSize, setTargetDefectSize] = useState(0.5);
  const [minPixelsPerDefect, setMinPixelsPerDefect] = useState(5);
  const [guardBandSigma, setGuardBandSigma] = useState(2.0); // k=2 for 95%

  const [features, setFeatures] = useState([
    {
      name: 'Hub_Bore_Diameter',
      type: 'DIAMETER',
      nominal: 50.0,
      upperTol: 0.02,
      lowerTol: -0.02,
      datum: 'Datum [A]',
      critical: true
    },
    {
      name: 'Flange_Length_Overall',
      type: 'LINEAR',
      nominal: 120.0,
      upperTol: 0.05,
      lowerTol: -0.05,
      datum: 'Datum [B]',
      critical: false
    },
    {
      name: 'Mounting_Face_Flatness',
      type: 'FLATNESS',
      nominal: 0.0,
      upperTol: 0.015,
      lowerTol: 0.0,
      datum: 'Datum [A]',
      critical: true
    },
    {
      name: 'Bore_Perpendicularity_to_Datum_A',
      type: 'PERPENDICULARITY',
      nominal: 0.0,
      upperTol: 0.02,
      lowerTol: 0.0,
      datum: 'Datum [A]',
      critical: true
    }
  ]);

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-mono text-industrial-textPrimary tracking-wide flex items-center gap-2">
            <Sliders className="w-5 h-5 text-industrial-accent" />
            PRODUCT INSPECTION & METROLOGY CONFIGURATION
          </h1>
          <p className="text-xs text-industrial-textSecondary mt-0.5">
            Configure nominal dimensions, GD&T datums, guard-band tolerances, and optical limits
          </p>
        </div>

        <button className="px-4 py-2 rounded-lg bg-industrial-accent text-white font-mono text-xs font-semibold flex items-center gap-2 hover:bg-industrial-accent/90 shadow-glow transition-all">
          <Save className="w-4 h-4" />
          <span>Save Configuration Profile</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Optical & Physical Metrology Safeguards (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <GlassCard className="p-4 space-y-4">
            <div className="flex items-center gap-2 text-industrial-accent font-mono text-xs font-bold">
              <Camera className="w-4 h-4" />
              <span>OPTICAL RESOLUTION THRESHOLDS</span>
            </div>

            <div>
              <label className="block text-xs font-mono text-industrial-textSecondary mb-1">
                TARGET DEFECT CRITICAL SIZE (MM)
              </label>
              <input
                type="number"
                step="0.1"
                value={targetDefectSize}
                onChange={(e) => setTargetDefectSize(parseFloat(e.target.value) || 0.5)}
                className="w-full glass-input px-3 py-2 rounded-lg text-xs font-mono font-bold text-industrial-accent"
              />
              <p className="text-[10px] text-industrial-textSecondary mt-1">
                Inspection fails with "INSUFFICIENT RESOLUTION" if optical sampling cannot resolve this.
              </p>
            </div>

            <div>
              <label className="block text-xs font-mono text-industrial-textSecondary mb-1">
                NYQUIST MINIMUM SPATIAL SAMPLING (PX)
              </label>
              <input
                type="number"
                value={minPixelsPerDefect}
                onChange={(e) => setMinPixelsPerDefect(parseInt(e.target.value) || 5)}
                className="w-full glass-input px-3 py-2 rounded-lg text-xs font-mono font-bold text-industrial-accent"
              />
              <p className="text-[10px] text-industrial-textSecondary mt-1">
                Minimum contiguous pixel diameter across target defect for MTF discernibility.
              </p>
            </div>

            <div>
              <label className="block text-xs font-mono text-industrial-textSecondary mb-1">
                GUARD-BAND COVERAGE FACTOR (k)
              </label>
              <input
                type="number"
                step="0.5"
                value={guardBandSigma}
                onChange={(e) => setGuardBandSigma(parseFloat(e.target.value) || 2.0)}
                className="w-full glass-input px-3 py-2 rounded-lg text-xs font-mono font-bold text-industrial-accent"
              />
              <p className="text-[10px] text-industrial-textSecondary mt-1">
                ISO 14253-1: k=2.0 provides 95.45% expanded uncertainty guard band.
              </p>
            </div>
          </GlassCard>

          <GlassCard className="p-4 bg-industrial-bg/60 border-industrial-glassBorder">
            <div className="flex items-center gap-2 text-industrial-cyan font-mono text-xs font-bold mb-2">
              <Gauge className="w-4 h-4" />
              <span>TRACEABLE CALIBRATION STATUS</span>
            </div>
            <p className="text-xs text-industrial-textSecondary font-mono leading-relaxed">
              Camera intrinsics verified via 9x6 ChArUco target. Extrinsic marker offset registered to CAD origin [0, 0, 0].
            </p>
          </GlassCard>
        </div>

        {/* Features & Tolerances Table (8 cols) */}
        <div className="lg:col-span-8">
          <GlassCard className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold font-mono text-industrial-textPrimary">
                  INSPECTION FEATURES & GD&T DATUMS
                </h3>
                <p className="text-xs text-industrial-textSecondary">
                  Defines nominal dimensions and allowable bilateral tolerances
                </p>
              </div>

              <button className="px-3 py-1.5 rounded bg-industrial-surface border border-industrial-glassBorder text-xs font-mono text-industrial-accent hover:border-industrial-accent flex items-center gap-1.5 transition-colors">
                <Plus className="w-3.5 h-3.5" />
                <span>Add Feature</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono">
                <thead>
                  <tr className="border-b border-industrial-glassBorder text-industrial-textSecondary text-[10px] uppercase">
                    <th className="pb-2">Feature Name</th>
                    <th className="pb-2">Type</th>
                    <th className="pb-2">Nominal (mm)</th>
                    <th className="pb-2">Upper Tol</th>
                    <th className="pb-2">Lower Tol</th>
                    <th className="pb-2">Datum</th>
                    <th className="pb-2 text-center">Critical</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-industrial-glassBorder/40">
                  {features.map((f, i) => (
                    <tr key={i} className="hover:bg-industrial-surface/50">
                      <td className="py-2.5 font-semibold text-industrial-textPrimary">{f.name}</td>
                      <td className="py-2.5 text-industrial-accent">{f.type}</td>
                      <td className="py-2.5 font-bold text-industrial-textPrimary">{f.nominal.toFixed(3)}</td>
                      <td className="py-2.5 text-industrial-success">+{f.upperTol.toFixed(3)}</td>
                      <td className="py-2.5 text-industrial-failure">{f.lowerTol.toFixed(3)}</td>
                      <td className="py-2.5 text-industrial-textSecondary">{f.datum}</td>
                      <td className="py-2.5 text-center">
                        {f.critical ? (
                          <span className="px-2 py-0.5 rounded bg-industrial-failure/20 text-industrial-failure text-[10px] font-bold">
                            CRITICAL
                          </span>
                        ) : (
                          <span className="text-[10px] text-industrial-textSecondary">STANDARD</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );
};
