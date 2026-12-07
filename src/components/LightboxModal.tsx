import React, { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { useApp } from '../store/AppContext';

export const LightboxModal: React.FC = () => {
  const { lightbox, setLightbox } = useApp();
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });

  useEffect(() => {
    setScale(1);
    setPos({ x: 0, y: 0 });
  }, [lightbox]);

  if (!lightbox) return null;

  const resetView = () => {
    setScale(1);
    setPos({ x: 0, y: 0 });
  };

  const close = () => {
    resetView();
    setLightbox(null);
  };

  const zoomTo = (next: number) => {
    const clamped = Math.max(0.5, Math.min(5, next));
    setScale(clamped);
    if (clamped <= 1) setPos({ x: 0, y: 0 });
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-md flex flex-col select-none"
      onClick={close}
    >
      <div
        className="flex items-center justify-between px-4 md:px-5 py-3 border-b border-white/10 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 pr-3">
          <div className="text-sm font-medium text-white truncate max-w-[48vw]">
            {lightbox.title || 'Media Preview'}
          </div>
          {lightbox.kind === 'image' && (
            <div className="text-[11px] text-zinc-400">
              {scale > 1
                ? 'ลากภาพเพื่อเลื่อนดูได้ • ดับเบิลคลิกเพื่อรีเซ็ต'
                : 'เลื่อนลูกกลิ้งหรือดับเบิลคลิกเพื่อซูม'}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {lightbox.kind === 'image' && (
            <>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => zoomTo(scale - 0.35)}
                title="ซูมออก"
              >
                <ZoomOut size={14} />
              </button>
              <span className="text-xs font-mono-code text-zinc-300 w-11 text-center">
                {Math.round(scale * 100)}%
              </span>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => zoomTo(scale + 0.35)}
                title="ซูมเข้า"
              >
                <ZoomIn size={14} />
              </button>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={resetView}
                title="รีเซ็ตขนาดและตำแหน่ง"
              >
                <RotateCcw size={14} />
              </button>
            </>
          )}
          <button
            className="studio-btn !py-1.5 !px-3 text-xs !bg-red-500/20 !border-red-500/40 !text-red-300"
            onClick={close}
          >
            <X size={14} /> ปิด
          </button>
        </div>
      </div>

      <div
        className="flex-1 flex items-center justify-center p-4 overflow-hidden"
        style={{ touchAction: 'none' }}
        onWheel={(e) => {
          if (lightbox.kind !== 'image') return;
          zoomTo(scale + (e.deltaY < 0 ? 0.25 : -0.25));
        }}
        onPointerDown={(e) => {
          if (lightbox.kind !== 'image' || scale <= 1) return;
          e.stopPropagation();
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          setDragging(true);
          dragStartRef.current = {
            x: e.clientX,
            y: e.clientY,
            origX: pos.x,
            origY: pos.y,
          };
        }}
        onPointerMove={(e) => {
          if (!dragging) return;
          e.stopPropagation();
          setPos({
            x: dragStartRef.current.origX + (e.clientX - dragStartRef.current.x),
            y: dragStartRef.current.origY + (e.clientY - dragStartRef.current.y),
          });
        }}
        onPointerUp={(e) => {
          if (!dragging) return;
          e.stopPropagation();
          setDragging(false);
        }}
        onPointerCancel={() => setDragging(false)}
      >
        {lightbox.kind === 'image' && (
          <img
            src={lightbox.url}
            alt={lightbox.title || ''}
            referrerPolicy="no-referrer"
            draggable={false}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (scale > 1) resetView();
              else zoomTo(2.2);
            }}
            style={{
              transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`,
              cursor: scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
            }}
            className="max-w-[90vw] max-h-[82vh] rounded-lg shadow-2xl transition-transform duration-75"
          />
        )}
        {lightbox.kind === 'video' && (
          <video
            src={lightbox.url}
            controls
            autoPlay
            onClick={(e) => e.stopPropagation()}
            className="max-w-[88vw] max-h-[80vh] rounded-lg shadow-2xl"
          />
        )}
        {lightbox.kind === 'audio' && (
          <audio
            src={lightbox.url}
            controls
            autoPlay
            onClick={(e) => e.stopPropagation()}
            className="w-96"
          />
        )}
      </div>
    </div>
  );
};
