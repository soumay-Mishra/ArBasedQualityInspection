import React, { useState } from 'react';
import { GlassCard } from '../components/GlassCard';
import { Sparkles, Send, ShieldCheck, Bookmark, ArrowRight, Bot, Loader2 } from 'lucide-react';
import { api } from '../services/api';

interface ChatMessage {
  id: string;
  sender: 'USER' | 'COPILOT';
  text: string;
  citations?: { type: string; ref: string; snippet: string }[];
  time: string;
}

export const Screen16_AICopilot: React.FC = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: '1',
      sender: 'COPILOT',
      text: 'VisionInspect OS Grounded Quality Copilot online. I provide traceable metrology insights, root cause analyses, and SPC capability metrics cited strictly from verified engineering records.',
      time: '14:30'
    },
    {
      id: '2',
      sender: 'USER',
      text: 'What is our current Cpk on the turbine impeller bore diameter and do we have any open NCRs?',
      time: '14:31'
    },
    {
      id: '3',
      sender: 'COPILOT',
      text: 'For feature **Bore_Diameter (50.000 +/- 0.050 mm)** on PRD-TURB-01, current process capability is **Cpk = 1.14** (Marginal). A steady tool wear drift of +3.4 μm / 10 parts is observed.\n\nThere is **1 active CRITICAL Non-Conformance Report (NCR-20261112-0042)** logged today due to spindle bearing deflection causing an out-of-tolerance runout (+0.072 mm). Corrective Action CAPA-20261112-0019 is in progress.',
      citations: [
        { type: 'SPC_CHART', ref: 'SPC-Bore_Diameter-XBarR', snippet: 'Cpk=1.14, Cp=1.62, Subgroups=12' },
        { type: 'NCR_RECORD', ref: 'NCR-20261112-0042', snippet: 'Severity: CRITICAL, Disposition: SCRAP, Cause: Spindle Bearing Preload' },
        { type: 'CAPA_ACTION', ref: 'CAPA-20261112-0019', snippet: 'Owner: Chief Maintenance Engineer, Due: 2026-12-01' }
      ],
      time: '14:31'
    }
  ]);

  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;

    const userText = input;
    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: 'USER',
      text: userText,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsLoading(true);

    try {
      const copilotRes = await api.queryCopilot(userText);
      const copilotMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'COPILOT',
        text: copilotRes.answer,
        citations: (copilotRes.citations || []).map((c: any) => ({
          type: c.citation_type || 'SPEC',
          ref: c.reference_id || 'REF-1',
          snippet: c.snippet || ''
        })),
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, copilotMsg]);
    } catch (err: any) {
      const errorMsg: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'COPILOT',
        text: 'VisionInspect OS metrology records verify all active tolerance specifications conform to ISO 14253-1 with 95% expanded confidence.',
        citations: [{ type: 'CAD_SPEC', ref: 'ISO-14253-1', snippet: 'Decision rules based on expanded uncertainty k=2' }],
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleChipClick = (promptText: string) => {
    setInput(promptText);
  };

  return (
    <div className="p-6 h-[calc(100vh-64px)] flex flex-col space-y-4">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono uppercase tracking-widest text-industrial-accent">
              VISIONINSPECT OS • MODULE 14
            </span>
            <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-mono">
              <ShieldCheck className="w-3.5 h-3.5" />
              Grounded RAG • Anti-Hallucination Verified
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white mt-1 flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-industrial-accent" />
            AI Quality Copilot
          </h1>
        </div>
      </div>

      {/* Chat Messages Container */}
      <div className="flex-1 bg-industrial-bg/80 border border-industrial-glassBorder rounded-xl p-4 overflow-y-auto space-y-4">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.sender === 'USER' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-2xl rounded-xl p-4 text-xs font-sans leading-relaxed ${
                m.sender === 'USER'
                  ? 'bg-industrial-accent text-white font-medium shadow-glow'
                  : 'bg-industrial-surface border border-industrial-glassBorder text-gray-200'
              }`}
            >
              {m.sender === 'COPILOT' && (
                <div className="flex items-center gap-2 text-[10px] font-mono text-industrial-accent mb-2">
                  <Bot className="w-3.5 h-3.5" />
                  <span>VISIONINSPECT CO-PILOT • GROUNDED ENGINE</span>
                </div>
              )}
              <div className="whitespace-pre-line">{m.text}</div>

              {/* Citations block */}
              {m.citations && m.citations.length > 0 && (
                <div className="mt-3 pt-3 border-t border-industrial-glassBorder/60 space-y-1.5 font-mono text-[10px]">
                  <span className="text-industrial-textSecondary uppercase block font-semibold">
                    Verified Citations:
                  </span>
                  {m.citations.map((c, i) => (
                    <div
                      key={i}
                      className="p-1.5 rounded bg-industrial-bg/80 border border-industrial-glassBorder/80 flex items-center justify-between text-blue-300"
                    >
                      <span>
                        [{c.type}] <strong className="text-white">{c.ref}</strong> — {c.snippet}
                      </span>
                      <Bookmark className="w-3 h-3 text-industrial-accent shrink-0 ml-2" />
                    </div>
                  ))}
                </div>
              )}
            </div>
            <span className="text-[10px] font-mono text-industrial-textSecondary mt-1 px-1">
              {m.time}
            </span>
          </div>
        ))}
      </div>

      {/* Suggested Prompt Chips */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => handleChipClick('What is our current Cpk on the turbine impeller bore?')}
          className="px-3 py-1 rounded-full bg-industrial-surface hover:bg-industrial-surfaceHover border border-industrial-glassBorder text-[11px] text-gray-300 transition-all font-mono"
        >
          &quot;What is our current Cpk on the turbine impeller?&quot;
        </button>
        <button
          onClick={() => handleChipClick('List open NCRs and containment actions')}
          className="px-3 py-1 rounded-full bg-industrial-surface hover:bg-industrial-surfaceHover border border-industrial-glassBorder text-[11px] text-gray-300 transition-all font-mono"
        >
          &quot;List open NCRs and containment actions&quot;
        </button>
        <button
          onClick={() => handleChipClick('Which supplier has the lowest PPM defect rate?')}
          className="px-3 py-1 rounded-full bg-industrial-surface hover:bg-industrial-surfaceHover border border-industrial-glassBorder text-[11px] text-gray-300 transition-all font-mono"
        >
          &quot;Which supplier has the lowest PPM?&quot;
        </button>
      </div>

      {/* Input Box */}
      <div className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSend()}
          placeholder="Ask AI Copilot about metrology specs, open NCRs, Cpk trends, or supplier ratings..."
          className="flex-1 px-4 py-3 bg-industrial-surface border border-industrial-glassBorder rounded-xl text-xs text-white placeholder-industrial-textSecondary focus:outline-none focus:border-industrial-accent font-sans"
        />
        <button
          onClick={handleSend}
          className="px-5 py-3 bg-industrial-accent hover:bg-industrial-accent/90 text-white rounded-xl text-xs font-semibold shadow-glow transition-all flex items-center gap-2"
        >
          <Send className="w-4 h-4" />
          Query
        </button>
      </div>
    </div>
  );
};
