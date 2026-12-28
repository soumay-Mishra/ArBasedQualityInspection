import React from 'react';
import { InspectionDecision, VerificationStatus } from '../types';

interface StatusPillProps {
  status: InspectionDecision | VerificationStatus | string;
  size?: 'sm' | 'md';
  label?: string;
}

export const StatusPill: React.FC<StatusPillProps> = ({ status, size = 'md', label }) => {
  const sizeClasses = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-3 py-1 text-xs';

  let bgClass = 'bg-slate-100 text-slate-700 border-slate-300';
  let dotClass = 'bg-slate-400';

  if (status === 'PASS' || status === 'VERIFIED') {
    bgClass = 'bg-emerald-50 text-emerald-700 border-emerald-300';
    dotClass = 'bg-emerald-500 animate-pulse';
  } else if (status === 'FAIL') {
    bgClass = 'bg-rose-50 text-rose-700 border-rose-300';
    dotClass = 'bg-rose-500 animate-ping';
  } else if (status === 'UNCERTAIN' || status === 'ENGINEER_CORRECTED') {
    bgClass = 'bg-amber-50 text-amber-800 border-amber-300';
    dotClass = 'bg-amber-500';
  } else if (status === 'UNVERIFIED') {
    bgClass = 'bg-slate-100 text-slate-600 border-slate-300';
    dotClass = 'bg-slate-400';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 font-mono uppercase tracking-wider font-semibold border rounded-full ${bgClass} ${sizeClasses}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
      {label || status}
    </span>
  );
};
