import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { History, Search, FileText, Download, Filter, ChevronRight } from 'lucide-react';

export const Screen9_InspectionHistory: React.FC = () => {
  const [search, setSearch] = useState('');
  const [filterDecision, setFilterDecision] = useState('ALL');

  const historyRecords = [
    {
      session_uid: 'SESS-20261112-9842',
      product_code: 'PRD-TURB-01',
      product_name: 'HP Turbine Impeller Blade',
      operator_name: 'Elena Rostova',
      decision: 'PASS',
      date: '2026-11-12 11:30',
      defects: 0,
      measurements: 6,
      device: 'Galaxy Tab S9'
    },
    {
      session_uid: 'SESS-20261112-9841',
      product_code: 'PRD-AERO-701',
      product_name: 'Cryogenic Valve Housing',
      operator_name: 'Marcus Vance',
      decision: 'FAIL',
      date: '2026-11-12 10:15',
      defects: 2,
      measurements: 8,
      device: 'Pixel 8 Pro'
    },
    {
      session_uid: 'SESS-20261112-9840',
      product_code: 'PRD-DRV-405',
      product_name: 'Hypoid Pinion Gear Shaft',
      operator_name: 'Elena Rostova',
      decision: 'UNCERTAIN',
      date: '2026-11-11 16:45',
      defects: 0,
      measurements: 4,
      device: 'Galaxy Tab S9'
    },
    {
      session_uid: 'SESS-20261111-9839',
      product_code: 'PRD-TURB-01',
      product_name: 'HP Turbine Impeller Blade',
      operator_name: 'David Kim',
      decision: 'PASS',
      date: '2026-11-11 14:00',
      defects: 0,
      measurements: 6,
      device: 'Standard AR Terminal'
    }
  ];

  const filtered = historyRecords.filter((rec) => {
    const matchesSearch =
      rec.session_uid.toLowerCase().includes(search.toLowerCase()) ||
      rec.product_code.toLowerCase().includes(search.toLowerCase()) ||
      rec.operator_name.toLowerCase().includes(search.toLowerCase());
    const matchesDecision = filterDecision === 'ALL' || rec.decision === filterDecision;
    return matchesSearch && matchesDecision;
  });

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold font-mono text-industrial-textPrimary tracking-wide flex items-center gap-2">
            <History className="w-5 h-5 text-industrial-accent" />
            INSPECTION AUDIT & RUN HISTORY
          </h1>
          <p className="text-xs text-industrial-textSecondary mt-0.5">
            Traceable historical records with cryptographic evidence certificates
          </p>
        </div>
      </div>

      {/* Search & Filter */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-industrial-accent" />
          <input
            type="text"
            placeholder="Search by Session UID, Product Code, or Operator..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full glass-input pl-10 pr-4 py-2.5 rounded-lg text-xs font-mono"
          />
        </div>

        <select
          value={filterDecision}
          onChange={(e) => setFilterDecision(e.target.value)}
          className="glass-input px-4 py-2.5 rounded-lg text-xs font-mono"
        >
          <option value="ALL">All Outcomes</option>
          <option value="PASS">PASS (Conforming)</option>
          <option value="FAIL">FAIL (Non-Conforming)</option>
          <option value="UNCERTAIN">UNCERTAIN (Under Guard-Band)</option>
        </select>
      </div>

      {/* History Table */}
      <GlassCard className="p-4 space-y-3">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead>
              <tr className="border-b border-industrial-glassBorder text-industrial-textSecondary text-[10px] uppercase">
                <th className="pb-2">Session UID</th>
                <th className="pb-2">Product</th>
                <th className="pb-2">Operator</th>
                <th className="pb-2">Date (UTC)</th>
                <th className="pb-2 text-center">Features</th>
                <th className="pb-2 text-center">Defects</th>
                <th className="pb-2 text-center">Outcome</th>
                <th className="pb-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-industrial-glassBorder/40">
              {filtered.map((r) => (
                <tr key={r.session_uid} className="hover:bg-industrial-surface/50">
                  <td className="py-3 font-semibold text-industrial-accent">{r.session_uid}</td>
                  <td className="py-3">
                    <p className="font-bold text-industrial-textPrimary">{r.product_code}</p>
                    <p className="text-[10px] text-industrial-textSecondary">{r.product_name}</p>
                  </td>
                  <td className="py-3 text-industrial-textSecondary">{r.operator_name}</td>
                  <td className="py-3 text-industrial-textSecondary">{r.date}</td>
                  <td className="py-3 text-center text-industrial-textPrimary font-semibold">{r.measurements}</td>
                  <td className="py-3 text-center">
                    <span className={r.defects > 0 ? 'text-industrial-failure font-bold' : 'text-industrial-success'}>
                      {r.defects}
                    </span>
                  </td>
                  <td className="py-3 text-center">
                    <StatusPill status={r.decision} size="sm" />
                  </td>
                  <td className="py-3 text-right">
                    <a
                      href={`/api/v1/inspection/session/${r.session_uid}/report.pdf`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded bg-industrial-accent/20 text-industrial-accent hover:bg-industrial-accent/30 inline-flex items-center gap-1 transition-colors text-[11px]"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </a>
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
