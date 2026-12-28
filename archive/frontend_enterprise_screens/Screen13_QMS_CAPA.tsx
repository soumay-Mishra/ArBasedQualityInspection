import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { AlertOctagon, CheckCircle2, ShieldAlert, ArrowRight, GitBranch } from 'lucide-react';

interface NCRItem {
  ncr_number: string;
  product_code: string;
  title: string;
  severity: 'CRITICAL' | 'MAJOR' | 'MINOR';
  disposition: 'SCRAP' | 'REWORK' | 'USE_AS_IS' | 'DEVIATION_PERMIT';
  status: 'OPEN' | 'CONTAINMENT_ACTIVE' | 'CLOSED';
  containment: string;
  assigned_to: string;
  date: string;
}

export const Screen13_QMS_CAPA: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'NCRS' | 'FISHBONE' | 'CAPAS'>('NCRS');

  const [ncrs] = useState<NCRItem[]>([
    {
      ncr_number: 'NCR-20261112-0042',
      product_code: 'PRD-TURB-01',
      title: 'Bore Diameter Runout Spike (+0.072 mm over USL)',
      severity: 'CRITICAL',
      disposition: 'SCRAP',
      status: 'OPEN',
      containment: 'Quarantine part to Red Staging; segregate Batch LOT-X88 for 100% CMM check.',
      assigned_to: 'Dr. Eleanor Vance',
      date: '2026-11-12'
    },
    {
      ncr_number: 'NCR-20261110-0038',
      product_code: 'PRD-FLANGE-X',
      title: 'Flange Face Parallelism Deviation (0.065 mm vs 0.050 mm limit)',
      severity: 'MAJOR',
      disposition: 'REWORK',
      status: 'CONTAINMENT_ACTIVE',
      containment: 'Route to surface grinder Cell 2 for skim-pass rework.',
      assigned_to: 'Dave Miller (Quality Tech)',
      date: '2026-11-10'
    }
  ]);

  const [fishbone] = useState({
    machine: ['Spindle bearing thermal expansion', 'Chamber vibration at 8200 RPM'],
    method: ['Roughing pass feed rate set 15% high', 'Tool path plunge angle aggressive'],
    material: ['Raw forging hardness variation (+4 HRC)', 'Residual billet stress'],
    man: ['Operator shift change handover incomplete', 'New setup operator in training'],
    measurement: ['Laser micrometer calibrated 14 days ago', 'AR reticle alignment verified'],
    environment: ['Shop ambient temp reached 33.8°C at 14:00', 'Coolant temp elevated 6°C']
  });

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 09 & 10
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-red-500/20 text-red-400 border border-red-500/30 font-mono">
              QMS • AS9100 / ISO 9001
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
            Non-Conformance & CAPA Management
          </h1>
          <p className="text-xs text-industrial-textSecondary">
            Closed-loop quality investigation, automated NCR triggers, 5-Why root cause analysis, and corrective actions.
          </p>
        </div>

        {/* Tab Switcher */}
        <div className="flex bg-industrial-bg/80 border border-industrial-glassBorder rounded-lg p-1">
          <button
            onClick={() => setActiveTab('NCRS')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
              activeTab === 'NCRS' ? 'bg-industrial-accent text-white shadow-glow' : 'text-industrial-textSecondary hover:text-white'
            }`}
          >
            Active NCRs ({ncrs.length})
          </button>
          <button
            onClick={() => setActiveTab('FISHBONE')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
              activeTab === 'FISHBONE' ? 'bg-industrial-accent text-white shadow-glow' : 'text-industrial-textSecondary hover:text-white'
            }`}
          >
            5-Why & Fishbone Analysis
          </button>
          <button
            onClick={() => setActiveTab('CAPAS')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-all ${
              activeTab === 'CAPAS' ? 'bg-industrial-accent text-white shadow-glow' : 'text-industrial-textSecondary hover:text-white'
            }`}
          >
            CAPA Workflows (1 Active)
          </button>
        </div>
      </div>

      {/* Tab 1: NCR Logs */}
      {activeTab === 'NCRS' && (
        <div className="space-y-4">
          {ncrs.map((ncr) => (
            <GlassCard key={ncr.ncr_number}>
              <div className="flex flex-col md:flex-row justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold font-mono text-industrial-accent">{ncr.ncr_number}</span>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold ${
                      ncr.severity === 'CRITICAL' ? 'bg-red-500/20 text-red-400 border border-red-500/40' : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                    }`}>
                      {ncr.severity}
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/40">
                      DISPOSITION: {ncr.disposition}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-white">{ncr.title}</h3>
                  <p className="text-xs text-industrial-textSecondary">
                    <span className="font-semibold text-gray-300">Containment Action: </span>
                    {ncr.containment}
                  </p>
                  <div className="flex items-center gap-4 text-[11px] font-mono text-industrial-textSecondary pt-1">
                    <span>Part: <strong className="text-white">{ncr.product_code}</strong></span>
                    <span>Assigned: <strong className="text-white">{ncr.assigned_to}</strong></span>
                    <span>Logged: <strong className="text-white">{ncr.date}</strong></span>
                  </div>
                </div>

                <div className="flex flex-col justify-between items-end gap-2">
                  <StatusPill status={ncr.status === 'CLOSED' ? 'PASS' : 'FAIL'} label={ncr.status} />
                  <button
                    onClick={() => setActiveTab('FISHBONE')}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-industrial-surface hover:bg-industrial-surfaceHover border border-industrial-glassBorder rounded-lg text-xs font-semibold text-industrial-accent transition-all"
                  >
                    Investigate Root Cause
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      {/* Tab 2: 5-Whys & Fishbone Diagram */}
      {activeTab === 'FISHBONE' && (
        <div className="space-y-6">
          {/* 5-Whys Ladder */}
          <GlassCard title="5-Why Root Cause Cascade (NCR-20261112-0042)">
            <div className="space-y-3 font-mono text-xs">
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg">
                <span className="text-red-400 font-bold block mb-1">1. WHY did the bore diameter deviate +0.072 mm beyond USL?</span>
                <span className="text-white font-sans text-xs">Excess tool chatter and spindle deflection occurred during the finish boring cycle.</span>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg ml-4">
                <span className="text-industrial-accent font-bold block mb-1">2. WHY was there excess spindle deflection?</span>
                <span className="text-white font-sans text-xs">The spindle front bearing preload degraded below tolerance specifications.</span>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg ml-8">
                <span className="text-industrial-accent font-bold block mb-1">3. WHY did bearing preload degrade prematurely?</span>
                <span className="text-white font-sans text-xs">Coolant contamination penetrated the labyrinth seal due to coolant line back-pressure.</span>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg ml-12">
                <span className="text-industrial-accent font-bold block mb-1">4. WHY was there coolant line back-pressure?</span>
                <span className="text-white font-sans text-xs">The 50-micron return filter was clogged and bypassed the maintenance alert threshold.</span>
              </div>
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-lg ml-16">
                <span className="text-emerald-400 font-bold block mb-1">5. ROOT CAUSE: WHY was the filter not serviced?</span>
                <span className="text-white font-sans text-xs font-semibold">
                  Preventive maintenance cycle was calendar-based (90 days) rather than machine-spindle hour-based.
                </span>
              </div>
            </div>
          </GlassCard>

          {/* Fishbone 6M Matrix */}
          <GlassCard title="Ishikawa (Fishbone) 6M Analysis Matrix">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs font-mono">
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg">
                <span className="text-industrial-accent font-bold block uppercase border-b border-industrial-glassBorder pb-1 mb-2">
                  ⚙️ Machine
                </span>
                <ul className="list-disc list-inside space-y-1 text-gray-300 font-sans">
                  {fishbone.machine.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg">
                <span className="text-industrial-accent font-bold block uppercase border-b border-industrial-glassBorder pb-1 mb-2">
                  📋 Method
                </span>
                <ul className="list-disc list-inside space-y-1 text-gray-300 font-sans">
                  {fishbone.method.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg">
                <span className="text-industrial-accent font-bold block uppercase border-b border-industrial-glassBorder pb-1 mb-2">
                  🔩 Material
                </span>
                <ul className="list-disc list-inside space-y-1 text-gray-300 font-sans">
                  {fishbone.material.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg">
                <span className="text-industrial-accent font-bold block uppercase border-b border-industrial-glassBorder pb-1 mb-2">
                  👷 Man (Human Factors)
                </span>
                <ul className="list-disc list-inside space-y-1 text-gray-300 font-sans">
                  {fishbone.man.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg">
                <span className="text-industrial-accent font-bold block uppercase border-b border-industrial-glassBorder pb-1 mb-2">
                  📐 Measurement
                </span>
                <ul className="list-disc list-inside space-y-1 text-gray-300 font-sans">
                  {fishbone.measurement.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
              <div className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg">
                <span className="text-industrial-accent font-bold block uppercase border-b border-industrial-glassBorder pb-1 mb-2">
                  🌡️ Environment
                </span>
                <ul className="list-disc list-inside space-y-1 text-gray-300 font-sans">
                  {fishbone.environment.map((m, i) => <li key={i}>{m}</li>)}
                </ul>
              </div>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Tab 3: CAPA Actions */}
      {activeTab === 'CAPAS' && (
        <GlassCard title="Corrective & Preventive Actions (CAPA-20261112-0019)">
          <div className="space-y-4">
            <div className="p-4 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg space-y-3">
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-xs font-mono text-industrial-accent font-bold">CAPA-20261112-0019 • CORRECTIVE</span>
                  <h3 className="text-base font-bold text-white mt-0.5">
                    CNC Spindle Bearing Overhaul & Telemetric Filter Pressure Interlock
                  </h3>
                </div>
                <StatusPill status="UNCERTAIN" label="STATUS: IN_PROGRESS" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
                <div>
                  <span className="text-industrial-textSecondary block">Assigned Action Owner:</span>
                  <span className="text-white font-semibold">Chief Maintenance Engineer (Dave Miller)</span>
                </div>
                <div>
                  <span className="text-industrial-textSecondary block">Mandatory Completion Due Date:</span>
                  <span className="text-amber-400 font-semibold">2026-12-01 (18 days remaining)</span>
                </div>
              </div>

              <div className="p-3 bg-industrial-surface/80 rounded border border-industrial-glassBorder text-xs text-gray-300 space-y-1">
                <span className="font-semibold text-white block">Action Plan:</span>
                <p>1. Replace front precision spindle bearing cartridge on CNC Machine 04.</p>
                <p>2. Install IoT differential pressure transducer on coolant loop with auto-shutdown threshold at 1.8 bar.</p>
                <p>3. Transition PM schedule to automated spindle-hour counters (service every 450 operating hours).</p>
                <p>4. Execute 30-part validation capability study to verify Cpk &ge; 1.67 prior to production release.</p>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-lg text-xs font-semibold shadow-lg transition-all">
                  Sign Off Effectiveness Verification
                </button>
              </div>
            </div>
          </div>
        </GlassCard>
      )}
    </div>
  );
};
