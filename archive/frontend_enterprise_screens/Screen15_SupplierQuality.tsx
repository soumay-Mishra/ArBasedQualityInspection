import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { Building2, PackageCheck, AlertCircle, ArrowUpRight, Award } from 'lucide-react';

interface Supplier {
  code: string;
  name: string;
  category: string;
  tier: string;
  ppm: number;
  otd: number;
  audit: number;
  score: number;
  rating: 'PREFERRED_A' | 'APPROVED_B' | 'CONDITIONAL_C';
}

export const Screen15_SupplierQuality: React.FC = () => {
  const [suppliers] = useState<Supplier[]>([
    {
      code: 'SUP-TITAN-01',
      name: 'Titanium Forgings Global',
      category: 'Turbine Billets & Castings',
      tier: 'Tier 1 Strategic',
      ppm: 320,
      otd: 98.5,
      audit: 96.0,
      score: 94.2,
      rating: 'PREFERRED_A'
    },
    {
      code: 'SUP-PREC-02',
      name: 'Precision Fasteners & Bushings Ltd',
      category: 'AN/MS Aerospace Hardware',
      tier: 'Tier 2 Approved',
      ppm: 1450,
      otd: 94.0,
      audit: 88.0,
      score: 86.8,
      rating: 'APPROVED_B'
    },
    {
      code: 'SUP-COAT-03',
      name: 'Thermal Spray & Plating LLC',
      category: 'Plasma Surface Treatments',
      tier: 'Tier 2 Probation',
      ppm: 6800,
      otd: 82.0,
      audit: 74.0,
      score: 72.1,
      rating: 'CONDITIONAL_C'
    }
  ]);

  const [incomingLots] = useState([
    {
      lot: 'LOT-2026-TITAN-88',
      supplier: 'SUP-TITAN-01',
      part: 'PRD-TURB-01 (Forging)',
      size: 500,
      sample: 50,
      defects: 0,
      decision: 'ACCEPTED',
      status: 'PASS'
    },
    {
      lot: 'LOT-2026-COAT-14',
      supplier: 'SUP-COAT-03',
      part: 'PRD-FLANGE-X (Hard Chrome)',
      size: 300,
      sample: 32,
      defects: 3,
      decision: 'QUARANTINED',
      status: 'FAIL'
    }
  ]);

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 13
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-mono">
              SQM • IATF 16949 / AS9100
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
            Supplier Quality Management (SQM)
          </h1>
          <p className="text-xs text-industrial-textSecondary">
            Supplier scorecards, incoming lot AQL inspection records, and Supplier Corrective Action Requests (SCAR).
          </p>
        </div>
      </div>

      {/* Supplier Scorecards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {suppliers.map((s) => (
          <GlassCard key={s.code}>
            <div className="space-y-3">
              <div className="flex justify-between items-start">
                <div>
                  <span className="text-[10px] font-mono text-industrial-accent font-semibold">{s.code}</span>
                  <h3 className="text-base font-bold text-white mt-0.5">{s.name}</h3>
                  <span className="text-xs text-industrial-textSecondary">{s.category}</span>
                </div>
                <span className={`text-[10px] font-mono px-2 py-1 rounded font-bold ${
                  s.rating === 'PREFERRED_A'
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                    : s.rating === 'APPROVED_B'
                    ? 'bg-blue-500/20 text-blue-400 border border-blue-500/40'
                    : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                }`}>
                  {s.rating.replace('_', ' ')}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-industrial-glassBorder/40 text-center font-mono">
                <div className="p-2 bg-industrial-bg/60 rounded border border-industrial-glassBorder">
                  <span className="text-[9px] text-industrial-textSecondary block">PPM DEFECT</span>
                  <span className={`text-sm font-bold ${s.ppm <= 1000 ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {s.ppm}
                  </span>
                </div>
                <div className="p-2 bg-industrial-bg/60 rounded border border-industrial-glassBorder">
                  <span className="text-[9px] text-industrial-textSecondary block">OTD (%)</span>
                  <span className="text-sm font-bold text-white">{s.otd}%</span>
                </div>
                <div className="p-2 bg-industrial-bg/60 rounded border border-industrial-glassBorder">
                  <span className="text-[9px] text-industrial-textSecondary block">AUDIT</span>
                  <span className="text-sm font-bold text-industrial-accent">{s.audit}</span>
                </div>
              </div>

              <div className="flex justify-between items-center text-xs pt-1 font-mono">
                <span className="text-industrial-textSecondary">Composite Index:</span>
                <span className="text-white font-bold">{s.score} / 100</span>
              </div>
            </div>
          </GlassCard>
        ))}
      </div>

      {/* Incoming Lot Receiving & Inspection */}
      <GlassCard title="Incoming Lot Quality Inspections (ISO 2859-1 Gate)">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead>
              <tr className="border-b border-industrial-glassBorder text-industrial-textSecondary uppercase">
                <th className="py-2.5 px-3">Lot Number</th>
                <th className="py-2.5 px-3">Supplier</th>
                <th className="py-2.5 px-3">Part Component</th>
                <th className="py-2.5 px-3">Lot Qty</th>
                <th className="py-2.5 px-3">Sample (n)</th>
                <th className="py-2.5 px-3">Defects</th>
                <th className="py-2.5 px-3">Disposition</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-industrial-glassBorder/30">
              {incomingLots.map((l) => (
                <tr key={l.lot} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-3 text-industrial-accent font-bold">{l.lot}</td>
                  <td className="py-3 px-3 text-white">{l.supplier}</td>
                  <td className="py-3 px-3 text-gray-300">{l.part}</td>
                  <td className="py-3 px-3 text-white font-bold">{l.size}</td>
                  <td className="py-3 px-3 text-blue-300">{l.sample}</td>
                  <td className="py-3 px-3">
                    <span className={`font-bold ${l.defects === 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                      {l.defects} defects
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <StatusPill status={l.status as any} label={l.decision} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>
    </div>
  );
};
