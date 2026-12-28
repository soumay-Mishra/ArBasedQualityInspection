import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { Shield, Lock, User, Mail, ArrowRight, CheckCircle2 } from 'lucide-react';

interface AuthScreenProps {
  onLoginSuccess: (role: string) => void;
}

export const Screen1_Auth: React.FC<AuthScreenProps> = ({ onLoginSuccess }) => {
  const [isRegister, setIsRegister] = useState(false);
  const [username, setUsername] = useState('metrologist_lead');
  const [password, setPassword] = useState('pass1234');
  const [role, setRole] = useState('QUALITY_ENGINEER');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onLoginSuccess(role);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-6">
      <div className="w-full max-w-md">
        <GlassCard elevated={true} className="border-industrial-accent/30 shadow-glow">
          <div className="text-center mb-6">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-industrial-accent to-industrial-accentViolet mx-auto flex items-center justify-center mb-3 shadow-glow">
              <Shield className="w-6 h-6 text-white" />
            </div>
            <h2 className="text-xl font-bold font-mono tracking-wide text-industrial-textPrimary">
              {isRegister ? 'OPERATOR ENROLLMENT' : 'TERMINAL AUTHENTICATION'}
            </h2>
            <p className="text-xs text-industrial-textSecondary mt-1">
              AR VisionInspect AI Industrial Secure Gateway
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-mono text-industrial-textSecondary mb-1.5">
                OPERATOR IDENTIFIER / USERNAME
              </label>
              <div className="relative">
                <User className="w-4 h-4 absolute left-3 top-3 text-industrial-accent" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full glass-input pl-10 pr-4 py-2.5 rounded-lg text-xs font-mono"
                  placeholder="e.g. inspector_01"
                  required
                />
              </div>
            </div>

            {isRegister && (
              <div>
                <label className="block text-xs font-mono text-industrial-textSecondary mb-1.5">
                  ENTERPRISE EMAIL
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3 top-3 text-industrial-accent" />
                  <input
                    type="email"
                    className="w-full glass-input pl-10 pr-4 py-2.5 rounded-lg text-xs font-mono"
                    placeholder="user@precision-aero.com"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-mono text-industrial-textSecondary mb-1.5">
                SECURITY CREDENTIAL / PASSWORD
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3 top-3 text-industrial-accent" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full glass-input pl-10 pr-4 py-2.5 rounded-lg text-xs font-mono"
                  placeholder="••••••••"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-mono text-industrial-textSecondary mb-1.5">
                OPERATIONAL ROLE
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="w-full glass-input px-3 py-2.5 rounded-lg text-xs font-mono"
              >
                <option value="QUALITY_ENGINEER">Quality Engineer (Full Verification & CAD Authority)</option>
                <option value="METROLOGIST">Metrologist (CMM / Calibration Specialist)</option>
                <option value="OPERATOR">Shop-floor Operator (AR Mobile Inspection)</option>
                <option value="ADMIN">System Administrator</option>
              </select>
            </div>

            <button
              type="submit"
              className="w-full py-3 rounded-lg bg-gradient-to-r from-industrial-accent to-industrial-accentViolet text-white font-mono text-xs font-semibold uppercase tracking-wider flex items-center justify-center gap-2 hover:opacity-90 shadow-glow transition-all"
            >
              <span>{isRegister ? 'Register Credentials' : 'Authenticate Session'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-5 text-center">
            <button
              type="button"
              onClick={() => setIsRegister(!isRegister)}
              className="text-xs text-industrial-accent hover:underline font-mono"
            >
              {isRegister ? 'Already registered? Log in here' : 'Enroll new operator device'}
            </button>
          </div>

          <div className="mt-4 p-2.5 rounded bg-industrial-bg/70 border border-industrial-glassBorder flex items-center gap-2 text-[11px] font-mono text-industrial-textSecondary">
            <CheckCircle2 className="w-4 h-4 text-industrial-success shrink-0" />
            <span>Traceable Audit Hash: SHA-256 session logging active</span>
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
