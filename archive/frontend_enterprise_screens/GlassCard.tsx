import React from 'react';

interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  elevated?: boolean;
  technicalCorners?: boolean;
  glow?: 'teal' | 'green' | 'red' | 'bronze' | 'none';
  title?: string;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  className = '',
  elevated = false,
  technicalCorners = true,
  glow = 'none',
  title
}) => {
  const glowClasses = {
    teal: 'shadow-glow border-industrial-accent/50',
    green: 'shadow-successGlow border-industrial-success/50',
    red: 'shadow-dangerGlow border-industrial-failure/50',
    bronze: 'border-industrial-bronze/50 shadow-md',
    none: ''
  };

  return (
    <div
      className={`
        ${elevated ? 'glass-panel-elevated' : 'glass-panel'}
        ${technicalCorners ? 'technical-border' : ''}
        ${glowClasses[glow]}
        rounded-2xl p-5 relative transition-all duration-300
        ${className}
      `}
    >
      {title && (
        <h3 className="text-sm font-bold font-mono text-industrial-textPrimary mb-3 flex items-center gap-2 tracking-wide">
          {title}
        </h3>
      )}
      {children}
    </div>
  );
};
