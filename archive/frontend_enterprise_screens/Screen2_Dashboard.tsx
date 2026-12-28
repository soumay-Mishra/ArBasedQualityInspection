import React, { useEffect, useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { api } from '../services/api';
import { DashboardKPIs } from '../types';
import {
  ShieldCheck,
  XCircle,
  AlertTriangle,
  Layers,
  TrendingUp,
  Activity,
  ArrowRight,
  Glasses
} from 'lucide-react';

interface DashboardProps {
  onNavigate: (screenId: any) => void;
}

export const Screen2_Dashboard: React.FC<DashboardProps> = ({ onNavigate }) => {
  const [kpis, setKpis] = useState<DashboardKPIs | null>(null);

  useEffect(() => {
    api.getDashboardKPIs().then(setKpis);
  }, []);

  if (!kpis) return <div className="p-6 text-industrial-accent font-mono text-xs">Loading telemetry...</div>;

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto w-full">
      {/* Title & Quick Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm">
        <div>
          <h1 className="text-xl font-bold font-mono text-industrial-textPrimary tracking-wide flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-industrial-accent" />
            PLANT QUALITY & METROLOGY DASHBOARD
          </h1>
          <p className="text-xs text-industrial-textSecondary mt-0.5">
            Live telemetry, markerless CAD registration fidelity, and dimensional tolerance monitoring
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => onNavigate('ar_workspace')}
            className="px-4 py-2.5 rounded-xl bg-industrial-accent text-white font-mono text-xs font-bold flex items-center gap-2 hover:bg-industrial-accentHover shadow-md transition-all"
          >
            <Glasses className="w-4 h-4" />
            <span>Launch Live AR Inspection</span>
          </button>
          <button
            onClick={() => onNavigate('cad_reconstruction')}
            className="px-4 py-2.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-800 font-mono text-xs font-bold hover:bg-slate-200 transition-all shadow-sm"
          >
            <span>Import 2D Drawing</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm space-y-1">
          <div className="flex items-center justify-between text-industrial-textSecondary mb-1">
            <span className="text-[11px] font-mono font-bold uppercase">TOTAL PRODUCTS</span>
            <Layers className="w-4 h-4 text-industrial-accent" />
          </div>
          <p className="text-2xl font-bold font-mono text-industrial-textPrimary">{kpis.total_products}</p>
          <span className="text-[10px] text-emerald-700 font-bold font-mono">100% CAD Models Active</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm space-y-1">
          <div className="flex items-center justify-between text-industrial-textSecondary mb-1">
            <span className="text-[11px] font-mono font-bold uppercase">PASSED INSPECTIONS</span>
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-bold font-mono text-emerald-700">{kpis.passed_inspections}</p>
          <span className="text-[10px] text-industrial-textSecondary font-mono">{kpis.pass_rate_percentage}% Yield</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm space-y-1">
          <div className="flex items-center justify-between text-industrial-textSecondary mb-1">
            <span className="text-[11px] font-mono font-bold uppercase">FAILED INSPECTIONS</span>
            <XCircle className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-bold font-mono text-rose-700">{kpis.failed_inspections}</p>
          <span className="text-[10px] text-rose-600 font-mono font-semibold">Requires MRB Review</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm space-y-1">
          <div className="flex items-center justify-between text-industrial-textSecondary mb-1">
            <span className="text-[11px] font-mono font-bold uppercase">UNCERTAIN DECISIONS</span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-bold font-mono text-amber-700">{kpis.uncertain_inspections}</p>
          <span className="text-[10px] text-industrial-textSecondary font-mono">Boundary Overlaps</span>
        </div>

        <div className="p-4 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm space-y-1">
          <div className="flex items-center justify-between text-industrial-textSecondary mb-1">
            <span className="text-[11px] font-mono font-bold uppercase">FIRST PASS YIELD</span>
            <TrendingUp className="w-4 h-4 text-industrial-accent" />
          </div>
          <p className="text-2xl font-bold font-mono text-teal-800">{kpis.pass_rate_percentage}%</p>
          <span className="text-[10px] text-emerald-700 font-mono font-bold">Target: &gt; 85%</span>
        </div>
      </div>

      {/* Mid Section: Defect Distribution + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Defect Distribution */}
        <div className="lg:col-span-7">
          <div className="p-5 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm h-full space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold font-mono text-industrial-textPrimary">
                  SURFACE DEFECT DISTRIBUTION (9 CLASSES)
                </h3>
                <p className="text-xs text-industrial-textSecondary">
                  Evaluated with 0.5 mm Physical Resolution & AI Segmentation
                </p>
              </div>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                YOLOv8 + PatchCore
              </span>
            </div>

            <div className="space-y-3">
              {Object.entries(kpis.defect_distribution).map(([cls, count]) => {
                const maxVal = Math.max(...Object.values(kpis.defect_distribution), 1);
                const pct = (count / maxVal) * 100;
                const isCritical = ['CRACK', 'MISSING_MATERIAL', 'CHIPPING'].includes(cls);

                return (
                  <div key={cls} className="space-y-1">
                    <div className="flex justify-between text-xs font-mono">
                      <span className={isCritical ? 'text-rose-700 font-bold' : 'text-slate-700 font-semibold'}>
                        {cls}
                      </span>
                      <span className="text-industrial-textPrimary font-bold">{count} detected</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden border border-slate-200">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isCritical ? 'bg-rose-500' : 'bg-industrial-accent'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Recent Inspection Activity Feed */}
        <div className="lg:col-span-5">
          <div className="p-5 rounded-2xl bg-white border border-industrial-glassBorder shadow-sm h-full space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold font-mono text-industrial-textPrimary">
                  RECENT AR INSPECTIONS
                </h3>
                <p className="text-xs text-industrial-textSecondary">Real-time shop-floor sessions</p>
              </div>
              <button
                onClick={() => onNavigate('inspection_history')}
                className="text-xs text-industrial-accent hover:underline font-mono font-bold flex items-center gap-1"
              >
                <span>View All</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2.5">
              {kpis.recent_activity.map((sess) => (
                <div
                  key={sess.session_uid}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 hover:border-slate-300 transition-all flex items-center justify-between"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-industrial-textPrimary">
                        {sess.product_code}
                      </span>
                      <StatusPill status={sess.decision} size="sm" />
                    </div>
                    <p className="text-[11px] text-industrial-textSecondary font-mono">
                      {sess.session_uid} • {sess.operator_name}
                    </p>
                  </div>

                  <div className="text-right text-[11px] font-mono text-industrial-textSecondary">
                    <p>{sess.measurements_count} feats</p>
                    <p className={sess.defects_count > 0 ? 'text-rose-600 font-bold' : 'text-emerald-700 font-bold'}>
                      {sess.defects_count} defects
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
