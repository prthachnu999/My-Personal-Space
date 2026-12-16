import React, { useEffect, useRef, useState } from 'react';
import { MoveHorizontal, RotateCcw, ZoomIn } from 'lucide-react';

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
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragModeRef = useRef<'divider' | 'pan' | null>(null);
  const panStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });
  const pinchRef = useRef<{ dist: number; zoom: number; midX: number; midY: number; origX: number; origY: number } | null>(null);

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

  const clampZoom = (z: number) => Math.max(1, Math.min(5, Math.round(z * 100) / 100));

  const setZoomSafe = (nextZoom: number) => {
    const z = clampZoom(nextZoom);
    setZoom(z);
    if (z <= 1) setPan({ x: 0, y: 0 });
  };

  // Non-passive wheel listener so mouse wheel zooms the compare canvas smoothly without scrolling the page
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom((prev) => {
        const next = clampZoom(prev + delta);
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const imgTransform = `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`;

  return (
    <div
      ref={containerRef}
      style={{ touchAction: 'none' }}
      className={`relative w-full ${heightClass} rounded-xl overflow-hidden select-none bg-checkerboard border border-[var(--border-subtle)] cursor-ew-resize`}
      onContextMenu={(e) => {
        if (zoom > 1) e.preventDefault();
      }}
      onDoubleClick={() => {
        if (zoom > 1) {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        } else {
          setZoom(2);
        }
      }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
        // Right-click or Shift+drag or middle-click pans when zoomed in; normal left-drag slides Before/After divider
        if (zoom > 1 && (e.button === 2 || e.button === 1 || e.shiftKey)) {
          dragModeRef.current = 'pan';
          panStartRef.current = { x: e.clientX, y: e.clientY, origX: pan.x, origY: pan.y };
        } else {
          dragModeRef.current = 'divider';
          updatePos(e.clientX);
        }
      }}
      onPointerMove={(e) => {
        if (dragModeRef.current === 'pan') {
          setPan({
            x: panStartRef.current.origX + (e.clientX - panStartRef.current.x),
            y: panStartRef.current.origY + (e.clientY - panStartRef.current.y),
          });
        } else if (dragModeRef.current === 'divider' && e.buttons === 1) {
          updatePos(e.clientX);
        }
      }}
      onPointerUp={() => {
        dragModeRef.current = null;
      }}
      onTouchStart={(e) => {
        if (e.touches.length === 2) {
          dragModeRef.current = null;
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          pinchRef.current = {
            dist: Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY),
            zoom,
            midX: (t0.clientX + t1.clientX) / 2,
            midY: (t0.clientY + t1.clientY) / 2,
            origX: pan.x,
            origY: pan.y,
          };
        }
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 2 && pinchRef.current) {
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const curDist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
          const curMidX = (t0.clientX + t1.clientX) / 2;
          const curMidY = (t0.clientY + t1.clientY) / 2;
          if (pinchRef.current.dist > 0) {
            const nextZ = clampZoom(pinchRef.current.zoom * (curDist / pinchRef.current.dist));
            setZoom(nextZ);
            if (nextZ <= 1) {
              setPan({ x: 0, y: 0 });
            } else {
              setPan({
                x: pinchRef.current.origX + (curMidX - pinchRef.current.midX),
                y: pinchRef.current.origY + (curMidY - pinchRef.current.midY),
              });
            }
          }
        }
      }}
      onTouchEnd={(e) => {
        if (e.touches.length < 2) pinchRef.current = null;
      }}
    >
      {/* After image (full) */}
      <img
        src={afterUrl}
        alt="After"
        draggable={false}
        style={{
          transform: imgTransform,
          transformOrigin: 'center center',
          transition: dragModeRef.current === 'pan' ? 'none' : 'transform 160ms ease',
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
            transform: imgTransform,
            transformOrigin: 'center center',
            transition: dragModeRef.current === 'pan' ? 'none' : 'transform 160ms ease',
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

      {/* Hint when zoomed */}
      {zoom > 1 && (
        <span className="hidden sm:inline-block absolute bottom-3 left-3 px-2 py-1 rounded-md text-[10px] bg-black/70 text-zinc-300 backdrop-blur-sm pointer-events-none">
          ลูกกลิ้งซูม • คลิกขวา/Shift+ลาก เพื่อเลื่อนภาพ • ดับเบิลคลิกรีเซ็ต
        </span>
      )}

      {/* Quick inline zoom controls (wheel + 1x / 2x / 3x + reset) */}
      <div
        className="absolute bottom-3 right-3 flex items-center gap-1 bg-black/75 backdrop-blur-sm rounded-lg p-1 border border-white/15"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <ZoomIn size={12} className="text-zinc-400 ml-1" />
        <span className="text-[10px] font-mono-code text-cyan-300 px-1">
          {Math.round(zoom * 100)}%
        </span>
        {([1, 2, 3] as const).map((z) => (
          <button
            key={z}
            type="button"
            onClick={() => setZoomSafe(z)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono-code font-semibold transition cursor-pointer ${
              Math.abs(zoom - z) < 0.05
                ? 'bg-cyan-500 text-black'
                : 'text-zinc-300 hover:text-white hover:bg-white/10'
            }`}
          >
            {z}x
          </button>
        ))}
        {zoom > 1 && (
          <button
            type="button"
            onClick={() => setZoomSafe(1)}
            title="รีเซ็ตซูมและตำแหน่ง"
            className="p-0.5 rounded text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>
    </div>
  );
};
