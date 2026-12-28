import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { TrendingUp, AlertTriangle, CheckCircle2, Sliders, Activity } from 'lucide-react';

export const Screen14_SPC_Analytics: React.FC = () => {
  const [selectedFeature, setSelectedFeature] = useState('Bore_Diameter');
  const [usl] = useState(50.050);
  const [lsl] = useState(49.950);
  const [target] = useState(50.000);

  // Simulated subgroup means and ranges for 12 historical production runs
  const [subgroups] = useState([
    { id: 1, mean: 50.008, range: 0.012, status: 'OK' },
    { id: 2, mean: 50.012, range: 0.015, status: 'OK' },
    { id: 3, mean: 50.009, range: 0.011, status: 'OK' },
    { id: 4, mean: 50.015, range: 0.014, status: 'OK' },
    { id: 5, mean: 50.018, range: 0.016, status: 'DRIFT_WARN' },
    { id: 6, mean: 50.022, range: 0.013, status: 'DRIFT_WARN' },
    { id: 7, mean: 50.026, range: 0.018, status: 'DRIFT_WARN' },
    { id: 8, mean: 50.029, range: 0.015, status: 'DRIFT_WARN' },
    { id: 9, mean: 50.033, range: 0.020, status: 'ALARM' },
    { id: 10, mean: 50.036, range: 0.019, status: 'ALARM' },
    { id: 11, mean: 50.040, range: 0.022, status: 'ALARM' },
    { id: 12, mean: 50.043, range: 0.024, status: 'ALARM' }
  ]);

  // Derived metrics
  const ucl = 50.045;
  const lcl = 49.955;
  const cl = 50.000;
  const cpk = 1.14; // Marginal due to drift
  const cp = 1.62;

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 11 & 12
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30 font-mono">
              SPC • ISO 22514 / AIAG 2ND ED.
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
            Statistical Process Control & Predictive Quality
          </h1>
          <p className="text-xs text-industrial-textSecondary">
            Continuous variable control charts, process capability indices (Cpk / Ppk), and linear drift forecasting.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={selectedFeature}
            onChange={(e) => setSelectedFeature(e.target.value)}
            className="px-3 py-2 bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg text-xs font-mono text-white focus:outline-none focus:border-industrial-accent"
          >
            <option value="Bore_Diameter">Bore_Diameter (50.000 +/- 0.050 mm)</option>
            <option value="Flange_Thickness">Flange_Thickness (12.500 +/- 0.080 mm)</option>
            <option value="Bore_Circularity">Bore_Circularity (Max 0.020 mm)</option>
          </select>
        </div>
      </div>

      {/* Capability & Predictive Alert Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <GlassCard>
          <span className="text-xs font-mono text-industrial-textSecondary uppercase">Process Capability (Cpk)</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-3xl font-bold font-mono text-amber-400">{cpk.toFixed(2)}</span>
            <span className="text-xs font-mono text-industrial-textSecondary">/ 1.33 min</span>
          </div>
          <p className="text-[11px] text-amber-300/80 mt-1 font-sans">
            Marginal capability. Mean is shifting upwards toward USL.
          </p>
        </GlassCard>

        <GlassCard>
          <span className="text-xs font-mono text-industrial-textSecondary uppercase">Potential Capability (Cp)</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-3xl font-bold font-mono text-emerald-400">{cp.toFixed(2)}</span>
            <span className="text-xs font-mono text-emerald-500/80 font-bold">&gt; 1.67 Target</span>
          </div>
          <p className="text-[11px] text-industrial-textSecondary mt-1 font-sans">
            Inherent process spread is capable if center offset is corrected.
          </p>
        </GlassCard>

        <GlassCard>
          <span className="text-xs font-mono text-industrial-textSecondary uppercase">Predictive Tool Wear Drift</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-3xl font-bold font-mono text-red-400">+3.4</span>
            <span className="text-xs font-mono text-red-300">&mu;m / 10 parts</span>
          </div>
          <p className="text-[11px] text-red-300/90 mt-1 font-sans font-semibold">
            USL violation predicted in ~21 machining cycles.
          </p>
        </GlassCard>

        <GlassCard>
          <span className="text-xs font-mono text-industrial-textSecondary uppercase">Western Electric Alarms</span>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="text-3xl font-bold font-mono text-red-400">Rule 2 & 3</span>
          </div>
          <p className="text-[11px] text-gray-300 mt-1 font-sans">
            8 consecutive points increasing; 7 points on upper side of CL.
          </p>
        </GlassCard>
      </div>

      {/* Interactive Control Chart Visualization */}
      <GlassCard title={`X-bar Control Chart — ${selectedFeature}`}>
        <div className="space-y-4">
          <div className="flex justify-between items-center text-xs font-mono">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5 text-red-400">
                <span className="w-2.5 h-0.5 bg-red-400 inline-block"></span> UCL: {ucl.toFixed(3)} mm
              </span>
              <span className="flex items-center gap-1.5 text-blue-400">
                <span className="w-2.5 h-0.5 bg-blue-400 inline-block"></span> CL: {cl.toFixed(3)} mm
              </span>
              <span className="flex items-center gap-1.5 text-red-400">
                <span className="w-2.5 h-0.5 bg-red-400 inline-block"></span> LCL: {lcl.toFixed(3)} mm
              </span>
            </div>
            <span className="text-industrial-textSecondary">Sample Size n=5 • Subgroups 1 to 12</span>
          </div>

          {/* SVG-based High-Precision Chart */}
          <div className="h-64 w-full bg-industrial-bg/90 rounded-lg border border-industrial-glassBorder p-4 flex flex-col justify-between relative overflow-hidden">
            {/* Chart Grid Lines */}
            <div className="absolute inset-0 flex flex-col justify-between p-6 pointer-events-none opacity-20">
              <div className="border-b border-red-500 w-full"></div>
              <div className="border-b border-blue-400 border-dashed w-full"></div>
              <div className="border-b border-red-500 w-full"></div>
            </div>

            {/* Subgroup data points plotted horizontally */}
            <div className="relative z-10 flex justify-between items-end h-44 px-4">
              {subgroups.map((sg, idx) => {
                // map mean (49.950 to 50.050) to percentage height (0% to 100%)
                const heightPct = Math.min(Math.max(((sg.mean - 49.970) / (50.050 - 49.970)) * 100, 5), 95);
                const isAlarm = sg.status === 'ALARM';
                const isWarn = sg.status === 'DRIFT_WARN';

                return (
                  <div key={sg.id} className="flex flex-col items-center gap-1 group relative">
                    {/* Tooltip */}
                    <div className="absolute -top-10 opacity-0 group-hover:opacity-100 transition-opacity bg-black/90 border border-industrial-glassBorder text-[10px] font-mono p-1.5 rounded pointer-events-none z-20 whitespace-nowrap">
                      Run #{sg.id}: {sg.mean.toFixed(3)} mm
                    </div>

                    <div
                      style={{ height: `${heightPct}%` }}
                      className="w-1 bg-gradient-to-t from-industrial-accent/20 to-industrial-accent/60 rounded-full transition-all flex items-start justify-center"
                    >
                      <div
                        className={`w-3.5 h-3.5 -mt-1.5 rounded-full border-2 transition-all ${
                          isAlarm
                            ? 'bg-red-500 border-white shadow-[0_0_10px_#ef4444]'
                            : isWarn
                            ? 'bg-amber-400 border-black shadow-[0_0_8px_#f59e0b]'
                            : 'bg-industrial-accent border-white shadow-glow'
                        }`}
                      />
                    </div>
                    <span className="text-[9px] font-mono text-industrial-textSecondary">#{sg.id}</span>
                  </div>
                );
              })}
            </div>

            {/* Bottom Bar Legend */}
            <div className="flex justify-between items-center text-[11px] font-mono text-industrial-textSecondary pt-2 border-t border-industrial-glassBorder/40">
              <span>Shift 1 (Runs 1-4: Baseline)</span>
              <span className="text-amber-400">Shift 2 (Runs 5-8: Wear Drift Observed)</span>
              <span className="text-red-400 font-bold">Shift 3 (Runs 9-12: Tool Compensate Mandatory)</span>
            </div>
          </div>
        </div>
      </GlassCard>
    </div>
  );
};
