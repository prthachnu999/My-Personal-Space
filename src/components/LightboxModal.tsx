import React, { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { useApp } from '../store/AppContext';

export const LightboxModal: React.FC = () => {
  const { lightbox, setLightbox } = useApp();
  const [activeIdx, setActiveIdx] = useState(0);
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [useVideoFallback, setUseVideoFallback] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });
  const didDragRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setActiveIdx(lightbox?.index ?? 0);
    setScale(1);
    setPos({ x: 0, y: 0 });
    setVideoError(false);
    setUseVideoFallback(false);
    setAudioError(false);
  }, [lightbox]);

  const list = lightbox?.items && lightbox.items.length > 0 ? lightbox.items : null;
  const total = list ? list.length : 1;
  const hasNav = total > 1;
  const current = list ? list[activeIdx] || list[0] : lightbox;

  const stepTo = (delta: number) => {
    if (!list || list.length <= 1) return;
    setActiveIdx((prev) => (prev + delta + list.length) % list.length);
    setScale(1);
    setPos({ x: 0, y: 0 });
    setVideoError(false);
    setUseVideoFallback(false);
    setAudioError(false);
  };

  useEffect(() => {
    if (!lightbox || !hasNav) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepTo(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepTo(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lightbox, hasNav]);

  if (!lightbox || !current) return null;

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
      onClick={() => {
        if (didDragRef.current) {
          didDragRef.current = false;
          return;
        }
        close();
      }}
    >
      <div
        className="flex items-center justify-between px-4 md:px-5 py-3 border-b border-white/10 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 pr-3">
          <div className="text-sm font-medium text-white truncate max-w-[48vw] flex items-center gap-2">
            {hasNav && (
              <span className="text-[11px] font-mono-code px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 shrink-0">
                {activeIdx + 1}/{total}
              </span>
            )}
            <span className="truncate">{current.title || 'Media Preview'}</span>
          </div>
          {current.kind === 'image' && (
            <div className="text-[11px] text-zinc-400">
              {scale > 1
                ? 'ลากภาพเพื่อเลื่อนดูได้ • ดับเบิลคลิกเพื่อรีเซ็ต'
                : hasNav
                ? 'ปัดซ้าย/ขวาหรือกดลูกศรเพื่อเปลี่ยน • ดับเบิลคลิกเพื่อซูม'
                : 'เลื่อนลูกกลิ้งหรือดับเบิลคลิกเพื่อซูม'}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {current.kind === 'image' && (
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
        className="relative flex-1 flex items-center justify-center p-4 overflow-hidden"
        style={{ touchAction: 'none' }}
        onWheel={(e) => {
          if (current.kind !== 'image') return;
          zoomTo(scale + (e.deltaY < 0 ? 0.25 : -0.25));
        }}
        onTouchStart={(e) => {
          if (!hasNav || scale > 1 || e.touches.length !== 1) return;
          touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }}
        onTouchEnd={(e) => {
          if (!touchStartRef.current || !hasNav || scale > 1) {
            touchStartRef.current = null;
            return;
          }
          const t = e.changedTouches[0];
          const dx = t.clientX - touchStartRef.current.x;
          const dy = t.clientY - touchStartRef.current.y;
          touchStartRef.current = null;
          if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.2) {
            stepTo(dx < 0 ? 1 : -1);
          }
        }}
        onPointerDown={(e) => {
          if (current.kind !== 'image' || scale <= 1) return;
          e.stopPropagation();
          didDragRef.current = false;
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
          const dx = e.clientX - dragStartRef.current.x;
          const dy = e.clientY - dragStartRef.current.y;
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) didDragRef.current = true;
          setPos({
            x: dragStartRef.current.origX + dx,
            y: dragStartRef.current.origY + dy,
          });
        }}
        onPointerUp={(e) => {
          if (!dragging) return;
          e.stopPropagation();
          setDragging(false);
        }}
        onPointerCancel={() => setDragging(false)}
      >
        {hasNav && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepTo(-1);
              }}
              aria-label="ก่อนหน้า"
              className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-14 rounded-xl bg-black/65 hover:bg-cyan-500/80 hover:text-slate-950 text-white border border-white/15 flex items-center justify-center transition cursor-pointer"
            >
              <ChevronLeft size={24} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                stepTo(1);
              }}
              aria-label="ถัดไป"
              className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-14 rounded-xl bg-black/65 hover:bg-cyan-500/80 hover:text-slate-950 text-white border border-white/15 flex items-center justify-center transition cursor-pointer"
            >
              <ChevronRight size={24} />
            </button>
          </>
        )}

        {current.kind === 'image' && (
          <div
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (scale > 1) resetView();
              else zoomTo(2.2);
            }}
            style={{
              transform: `translate3d(${pos.x}px, ${pos.y}px, 0) scale(${scale})`,
              willChange: 'transform',
              cursor: scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
            }}
            className={`relative inline-flex items-center justify-center ${
              dragging ? '' : 'transition-transform duration-150 ease-out'
            }`}
          >
            <img
              src={current.url}
              alt={current.title || ''}
              referrerPolicy="no-referrer"
              draggable={false}
              className="max-w-[90vw] max-h-[82vh] rounded-lg shadow-2xl block"
            />
            {current.overlayUrl && (
              <img
                src={current.overlayUrl}
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="absolute inset-0 w-full h-full object-contain pointer-events-none rounded-lg"
              />
            )}
          </div>
        )}
        {current.kind === 'video' &&
          (videoError ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-w-md rounded-xl border border-red-500/30 bg-zinc-900/90 p-5 text-center space-y-2"
            >
              <AlertCircle size={28} className="text-red-400 mx-auto" />
              <div className="text-sm font-semibold text-white">
                เบราว์เซอร์ไม่รองรับการเล่นตัวอย่างวิดีโอนี้
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                ไฟล์ต้นฉบับอาจใช้โคเดกที่เบราว์เซอร์ไม่รองรับโดยตรง (เช่น H.265/HEVC หรือ MKV)
                แต่สามารถกด <span className="text-teal-400 font-medium">เริ่มบีบอัดทั้งหมด</span> เพื่อให้ระบบแปลงเป็น MP4 (H.264) ได้
              </p>
            </div>
          ) : (
            <video
              key={current.url}
              src={useVideoFallback && current.fallbackUrl ? current.fallbackUrl : current.url}
              controls
              autoPlay
              onError={() => {
                if (!useVideoFallback && current.fallbackUrl) {
                  setUseVideoFallback(true);
                } else {
                  setVideoError(true);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="max-w-[88vw] max-h-[80vh] rounded-lg shadow-2xl"
            />
          ))}
        {current.kind === 'audio' &&
          (audioError ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-w-md rounded-xl border border-amber-500/30 bg-zinc-900/90 p-5 text-center space-y-2"
            >
              <AlertCircle size={28} className="text-amber-400 mx-auto" />
              <div className="text-sm font-semibold text-white">
                เบราว์เซอร์ไม่รองรับการเล่นไฟล์เสียงนี้โดยตรง
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                สามารถกด <span className="text-teal-400 font-medium">เริ่มแปลงไฟล์</span> เพื่อแปลงเป็น MP3/WAV/M4A ได้ครับ
              </p>
            </div>
          ) : (
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-2xl border border-white/10 bg-zinc-900/90 p-6 space-y-3"
            >
              <div className="text-sm font-medium text-white truncate">{current.title || 'Audio'}</div>
              <audio
                key={current.url}
                src={current.url}
                controls
                autoPlay
                onError={() => setAudioError(true)}
                className="w-full"
              />
            </div>
          ))}
      </div>
    </div>
  );
};
