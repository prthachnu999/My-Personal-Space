import React, { useRef, useState } from 'react';
import { MoveHorizontal } from 'lucide-react';

interface SplitCompareProps {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
}

export const SplitCompare: React.FC<SplitCompareProps> = ({
  beforeUrl,
  afterUrl,
  beforeLabel = 'ต้นฉบับ (Before)',
  afterLabel = 'ผลลัพธ์ (After)',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(50);

  const updatePos = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPos(Math.max(2, Math.min(98, pct)));
  };

  return (
    <div
      ref={containerRef}
      style={{ touchAction: 'none' }}
      className="relative w-full h-[360px] rounded-xl overflow-hidden select-none bg-checkerboard border border-[var(--border-subtle)] cursor-ew-resize"
      onPointerDown={(e) => {
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        updatePos(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.buttons === 1) updatePos(e.clientX);
      }}
    >
      {/* After image (full) */}
      <img
        src={afterUrl}
        alt="After"
        draggable={false}
        className="absolute inset-0 w-full h-full object-contain pointer-events-none"
      />
      {/* Before image (clipped) */}
      <div
        className="absolute inset-0 overflow-hidden pointer-events-none"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
      >
        <img
          src={beforeUrl}
          alt="Before"
          draggable={false}
          className="w-full h-full object-contain"
        />
      </div>

      {/* Divider line */}
      <div
        className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_10px_rgba(0,0,0,0.8)] pointer-events-none"
        style={{ left: `${pos}%` }}
      >
        <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white text-zinc-900 shadow-lg flex items-center justify-center">
          <MoveHorizontal size={16} />
        </div>
      </div>

      {/* Labels */}
      <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md text-xs font-medium bg-black/75 text-white backdrop-blur-sm">
        {beforeLabel}
      </span>
      <span className="absolute top-3 right-3 px-2.5 py-1 rounded-md text-xs font-medium bg-black/75 text-cyan-300 backdrop-blur-sm">
        {afterLabel}
      </span>
    </div>
  );
};
