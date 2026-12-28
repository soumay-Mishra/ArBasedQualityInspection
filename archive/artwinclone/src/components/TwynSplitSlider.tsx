import React, { useRef, useState } from 'react';
import { Sliders } from 'lucide-react';

interface TwynSplitSliderProps {
  splitPercent: number;
  onSplitChange: (percent: number) => void;
  viewportRef: React.RefObject<HTMLDivElement>;
}

export const TwynSplitSlider: React.FC<TwynSplitSliderProps> = ({
  splitPercent,
  onSplitChange,
  viewportRef
}) => {
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const handleRef = useRef<HTMLDivElement>(null);

  const handlePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    setIsDragging(true);
    if (handleRef.current) {
      handleRef.current.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const newPercent = Math.max(2, Math.min(98, ((e.clientX - rect.left) / rect.width) * 100));
    onSplitChange(newPercent);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (isDragging) {
      setIsDragging(false);
      try {
        if (handleRef.current) {
          handleRef.current.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    }
  };

  return (
    <div
      className="absolute inset-y-0 z-35 pointer-events-none"
      style={{ left: `${splitPercent}%` }}
    >
      {/* Glowing Neon Divider Line */}
      <div className="absolute inset-y-0 -translate-x-1/2 w-0.5 bg-gradient-to-b from-cyan-400 via-amber-400 to-emerald-400 shadow-[0_0_12px_rgba(0,243,255,0.9)]" />

      {/* Draggable Center Touch Handle */}
      <div
        ref={handleRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-slate-900 border-2 border-cyan-400 text-cyan-300 flex items-center justify-center font-bold text-xs shadow-2xl cursor-ew-resize pointer-events-auto active:scale-115 transition-transform select-none"
        title="Drag horizontally to compare Real Part vs 3D CAD Twin"
      >
        <Sliders className="w-5 h-5 text-cyan-400" />
      </div>

      {/* Floating Section Labels */}
      <div className="absolute top-3 right-3 translate-x-full ml-2 pointer-events-none">
        <span className="px-2 py-0.5 rounded bg-black/70 backdrop-blur-md text-[10px] font-mono text-cyan-400 border border-cyan-500/40 uppercase font-bold tracking-wider">
          CAD Twin
        </span>
      </div>
      <div className="absolute top-3 left-3 -translate-x-full mr-2 pointer-events-none">
        <span className="px-2 py-0.5 rounded bg-black/70 backdrop-blur-md text-[10px] font-mono text-amber-400 border border-amber-500/40 uppercase font-bold tracking-wider">
          Real Object
        </span>
      </div>
    </div>
  );
};
