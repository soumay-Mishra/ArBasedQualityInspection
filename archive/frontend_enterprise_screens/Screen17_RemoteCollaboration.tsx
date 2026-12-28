import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { StatusPill } from '../components/StatusPill';
import { Users, Video, Mic, Share2, Pin, MessageSquare, ShieldCheck, Eye } from 'lucide-react';

export const Screen17_RemoteCollaboration: React.FC = () => {
  const [isMicOn, setIsMicOn] = useState(true);
  const [isVideoOn, setIsVideoOn] = useState(true);
  const [isSessionLocked, setIsSessionLocked] = useState(false);

  const [participants] = useState([
    { name: 'Dr. Eleanor Vance', role: 'Lead Metrologist (Munich Remote)', status: 'HOST', active: true },
    { name: 'Marcus Brody', role: 'AR Field Operator (Austin Plant Cell 4)', status: 'PRESENTER', active: true },
    { name: 'Hans Gruber', role: 'Auditor (TUV Rheinland)', status: 'OBSERVER', active: true }
  ]);

  const [annotations] = useState([
    { id: 1, author: 'Dr. Vance', text: 'Inspect fillet root at 45° angle to check for micro-cracks.', x: 42, y: 55 },
    { id: 2, author: 'Dr. Vance', text: 'Bore internal chamfer requires 100% CMM verify.', x: 68, y: 35 }
  ]);

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 15
            </span>
            <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-mono">
              <Users className="w-3.5 h-3.5" />
              LIVE MULTI-USER AR COLLABORATION
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1">
            Remote AR Metrology Collaboration Studio
          </h1>
          <p className="text-xs text-industrial-textSecondary">
            Synchronized spatial 3D annotations, live 6DoF camera feeds, and distributed engineering sign-off.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <StatusPill status="PASS" label="SESSION: LIVE STREAMING (3 PARTICIPANTS)" />
          <button
            onClick={() => setIsSessionLocked(!isSessionLocked)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-mono transition-all ${
              isSessionLocked ? 'bg-amber-500 text-black font-bold' : 'bg-industrial-surface border border-industrial-glassBorder text-white'
            }`}
          >
            {isSessionLocked ? 'INSPECTION FRAME FROZEN' : 'FREEZE FRAME'}
          </button>
        </div>
      </div>

      {/* Main Workspace Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Live AR Video Feed with 3D Spatial Pins */}
        <div className="lg:col-span-2 space-y-4">
          <div className="relative aspect-video bg-black/80 rounded-xl border border-industrial-glassBorder overflow-hidden shadow-2xl flex items-center justify-center">
            {/* Background Simulated AR Feed */}
            <div className="absolute inset-0 bg-gradient-to-tr from-industrial-bg via-[#0d1525] to-[#121c2d] opacity-90 flex items-center justify-center">
              {/* Technical Reticle Overlay */}
              <div className="w-72 h-72 border border-industrial-accent/40 rounded-full flex items-center justify-center relative animate-pulse">
                <div className="w-56 h-56 border border-dashed border-emerald-400/40 rounded-full flex items-center justify-center">
                  <div className="w-2 h-2 bg-emerald-400 rounded-full"></div>
                </div>
                <div className="absolute top-2 text-[10px] font-mono text-emerald-400 bg-black/60 px-2 py-0.5 rounded">
                  CAD ALIGNED: 98.4%
                </div>
              </div>
            </div>

            {/* Spatial 3D Annotations pinned onto the stream */}
            {annotations.map((ann) => (
              <div
                key={ann.id}
                style={{ top: `${ann.y}%`, left: `${ann.x}%` }}
                className="absolute z-20 transform -translate-x-1/2 -translate-y-1/2 flex items-start gap-1 group cursor-pointer"
              >
                <div className="w-6 h-6 rounded-full bg-industrial-accent text-white flex items-center justify-center shadow-glow font-mono text-xs font-bold shrink-0">
                  <Pin className="w-3.5 h-3.5" />
                </div>
                <div className="p-2 rounded bg-black/80 border border-industrial-accent text-[11px] text-white shadow-xl max-w-xs font-mono">
                  <span className="text-industrial-accent font-semibold block">{ann.author}:</span>
                  {ann.text}
                </div>
              </div>
            ))}

            {/* Top Bar HUD */}
            <div className="absolute top-4 left-4 right-4 flex justify-between items-center pointer-events-none z-10 text-xs font-mono">
              <div className="bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-lg border border-industrial-glassBorder flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 animate-ping"></span>
                <span className="text-white font-bold">LIVE • CELL 04 • OPERATOR BROADCAST</span>
              </div>
              <div className="bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-lg border border-industrial-glassBorder text-industrial-accent">
                LATENCY: 24 ms • 1080p 60fps
              </div>
            </div>

            {/* Bottom Stream Controls */}
            <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2 flex items-center gap-3 bg-black/70 backdrop-blur-md px-4 py-2 rounded-xl border border-industrial-glassBorder z-20">
              <button
                onClick={() => setIsMicOn(!isMicOn)}
                className={`p-2 rounded-lg text-xs font-mono flex items-center gap-1.5 transition-all ${
                  isMicOn ? 'bg-industrial-surface text-white' : 'bg-red-500/20 text-red-400 border border-red-500'
                }`}
              >
                <Mic className="w-4 h-4" />
                {isMicOn ? 'Mute' : 'Unmute'}
              </button>
              <button
                onClick={() => setIsVideoOn(!isVideoOn)}
                className="p-2 rounded-lg bg-industrial-surface text-white hover:bg-industrial-surfaceHover transition-all"
              >
                <Video className="w-4 h-4" />
              </button>
              <button className="p-2 rounded-lg bg-industrial-accent text-white font-semibold text-xs shadow-glow flex items-center gap-1.5">
                <Pin className="w-4 h-4" />
                Pin 3D Marker
              </button>
            </div>
          </div>
        </div>

        {/* Collaboration Sidebar */}
        <div className="space-y-4">
          <GlassCard title="Active Session Participants">
            <div className="space-y-3">
              {participants.map((p, i) => (
                <div
                  key={i}
                  className="p-3 bg-industrial-bg/60 border border-industrial-glassBorder rounded-lg flex justify-between items-center"
                >
                  <div>
                    <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                      {p.name}
                    </h4>
                    <span className="text-[10px] text-industrial-textSecondary font-mono block mt-0.5">
                      {p.role}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-400 border border-blue-500/30">
                    {p.status}
                  </span>
                </div>
              ))}
            </div>
          </GlassCard>

          <GlassCard title="Peer Review Sign-off">
            <div className="space-y-3 text-xs font-mono">
              <p className="text-gray-300 font-sans">
                Both remote metrologist and on-site operator must electronically verify CAD registration and defect status.
              </p>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span>CAD Model Rev 1.2.0 Locked</span>
                </div>
                <div className="flex items-center gap-2 text-emerald-400">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Optical 0.5 mm Resolvability Verified</span>
                </div>
              </div>
              <button className="w-full mt-2 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white font-semibold rounded-lg text-xs shadow-lg transition-all">
                Submit Co-Signed Inspection Certificate
              </button>
            </div>
          </GlassCard>
        </div>
      </div>
    </div>
  );
};
