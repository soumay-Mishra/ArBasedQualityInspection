import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { Settings, Camera, Shield, Cpu, Save, RefreshCw, CheckCircle2 } from 'lucide-react';

export const Screen11_Settings: React.FC = () => {
  const [fx, setFx] = useState(1054.2);
  const [fy, setFy] = useState(1053.8);
  const [cx, setCx] = useState(320.0);
  const [cy, setCy] = useState(240.0);
  const [minFitness, setMinFitness] = useState(0.80);
  const [defectConfidenceCutoff, setDefectConfidenceCutoff] = useState(0.85);

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-mono text-industrial-textPrimary tracking-wide flex items-center gap-2">
            <Settings className="w-5 h-5 text-industrial-accent" />
            SYSTEM CALIBRATION & HARDWARE PARAMETERS
          </h1>
          <p className="text-xs text-industrial-textSecondary mt-0.5">
            Configure camera intrinsics, PnP tolerances, AI confidence gates, and audit policies
          </p>
        </div>

        <button className="px-4 py-2 rounded-lg bg-industrial-accent text-white font-mono text-xs font-semibold flex items-center gap-2 hover:bg-industrial-accent/90 shadow-glow transition-all">
          <Save className="w-4 h-4" />
          <span>Save Calibrated Parameters</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Camera Intrinsics Matrix */}
        <GlassCard className="p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-industrial-accent">
            <Camera className="w-4 h-4" />
            <span>PINHOLE CAMERA INTRINSICS MATRIX (K)</span>
          </div>

          <p className="text-xs text-industrial-textSecondary font-mono">
            Calibrated using 9x6 ChArUco planar pattern for sub-pixel accuracy.
          </p>

          <div className="grid grid-cols-2 gap-3 text-xs font-mono">
            <div>
              <label className="text-industrial-textSecondary block mb-1">FOCAL LENGTH FX (PX)</label>
              <input
                type="number"
                step="0.1"
                value={fx}
                onChange={(e) => setFx(parseFloat(e.target.value) || 0)}
                className="w-full glass-input px-3 py-2 rounded-lg font-bold text-industrial-accent"
              />
            </div>
            <div>
              <label className="text-industrial-textSecondary block mb-1">FOCAL LENGTH FY (PX)</label>
              <input
                type="number"
                step="0.1"
                value={fy}
                onChange={(e) => setFy(parseFloat(e.target.value) || 0)}
                className="w-full glass-input px-3 py-2 rounded-lg font-bold text-industrial-accent"
              />
            </div>
            <div>
              <label className="text-industrial-textSecondary block mb-1">PRINCIPAL POINT CX (PX)</label>
              <input
                type="number"
                step="0.1"
                value={cx}
                onChange={(e) => setCx(parseFloat(e.target.value) || 0)}
                className="w-full glass-input px-3 py-2 rounded-lg font-bold text-industrial-accent"
              />
            </div>
            <div>
              <label className="text-industrial-textSecondary block mb-1">PRINCIPAL POINT CY (PX)</label>
              <input
                type="number"
                step="0.1"
                value={cy}
                onChange={(e) => setCy(parseFloat(e.target.value) || 0)}
                className="w-full glass-input px-3 py-2 rounded-lg font-bold text-industrial-accent"
              />
            </div>
          </div>
        </GlassCard>

        {/* Metrology & Quality Gates */}
        <GlassCard className="p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-mono font-bold text-industrial-cyan">
            <Shield className="w-4 h-4" />
            <span>AR REGISTRATION & METROLOGY QUALITY GATES</span>
          </div>

          <div className="space-y-3 text-xs font-mono">
            <div>
              <label className="text-industrial-textSecondary block mb-1">
                MINIMUM ICP REGISTRATION FITNESS (0.0 - 1.0)
              </label>
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="1.0"
                value={minFitness}
                onChange={(e) => setMinFitness(parseFloat(e.target.value) || 0.8)}
                className="w-full glass-input px-3 py-2 rounded-lg font-bold text-industrial-accent"
              />
              <p className="text-[10px] text-industrial-textSecondary mt-1">
                Alignments below this fitness are flagged as UNRELIABLE and marked UNCERTAIN.
              </p>
            </div>

            <div>
              <label className="text-industrial-textSecondary block mb-1">
                AI DEFECT DETECTION CONFIDENCE CUTOFF
              </label>
              <input
                type="number"
                step="0.05"
                min="0.5"
                max="1.0"
                value={defectConfidenceCutoff}
                onChange={(e) => setDefectConfidenceCutoff(parseFloat(e.target.value) || 0.85)}
                className="w-full glass-input px-3 py-2 rounded-lg font-bold text-industrial-accent"
              />
              <p className="text-[10px] text-industrial-textSecondary mt-1">
                YOLOv8 & PatchCore minimum certainty to trigger physical 3D defect flag.
              </p>
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
