import React, { useRef, useState } from 'react';
import { MoveHorizontal, ZoomIn } from 'lucide-react';

interface SplitCompareProps {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
  /** Optional controlled divider position (0-100) for synchronized multi-page compare */
  pos?: number;
  onPosChange?: (pct: number) => void;
  heightClass?: string;
}

export const SplitCompare: React.FC<SplitCompareProps> = ({
  beforeUrl,
  afterUrl,
  beforeLabel = 'ต้นฉบับ (Before)',
  afterLabel = 'ผลลัพธ์ (After)',
  pos: controlledPos,
  onPosChange,
  heightClass = 'h-[360px]',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [internalPos, setInternalPos] = useState(50);
  const [zoom, setZoom] = useState<1 | 2 | 3>(1);

  const pos = controlledPos !== undefined ? controlledPos : internalPos;

  const setPos = (next: number) => {
    const clamped = Math.max(2, Math.min(98, next));
    if (onPosChange) onPosChange(clamped);
    else setInternalPos(clamped);
  };

  const updatePos = (clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPos(pct);
  };

  return (
    <div
      ref={containerRef}
      style={{ touchAction: 'none' }}
      className={`relative w-full ${heightClass} rounded-xl overflow-hidden select-none bg-checkerboard border border-[var(--border-subtle)] cursor-ew-resize`}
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
        style={{
          transform: `scale(${zoom})`,
          transformOrigin: 'center center',
          transition: 'transform 200ms ease',
        }}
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
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: 'transform 200ms ease',
          }}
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
      <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md text-xs font-medium bg-black/75 text-white backdrop-blur-sm pointer-events-none">
        {beforeLabel}
      </span>
      <span className="absolute top-3 right-3 px-2.5 py-1 rounded-md text-xs font-medium bg-black/75 text-cyan-300 backdrop-blur-sm pointer-events-none">
        {afterLabel}
      </span>

      {/* Quick inline zoom controls (1x / 2x / 3x) */}
      <div
        className="absolute bottom-3 right-3 flex items-center gap-1 bg-black/75 backdrop-blur-sm rounded-lg p-1 border border-white/15"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <ZoomIn size={12} className="text-zinc-400 ml-1" />
        {([1, 2, 3] as const).map((z) => (
          <button
            key={z}
            type="button"
            onClick={() => setZoom(z)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono-code font-semibold transition cursor-pointer ${
              zoom === z
                ? 'bg-cyan-500 text-black'
                : 'text-zinc-300 hover:text-white hover:bg-white/10'
            }`}
          >
            {z}x
          </button>
        ))}
      </div>
    </div>
  );
};
