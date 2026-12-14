import React, { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, AlertCircle } from 'lucide-react';
import { useApp } from '../store/AppContext';

export const LightboxModal: React.FC = () => {
  const { lightbox, setLightbox } = useApp();
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [useVideoFallback, setUseVideoFallback] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });

  useEffect(() => {
    setScale(1);
    setPos({ x: 0, y: 0 });
    setVideoError(false);
    setUseVideoFallback(false);
    setAudioError(false);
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
          <div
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
            className="relative inline-flex items-center justify-center transition-transform duration-75"
          >
            <img
              src={lightbox.url}
              alt={lightbox.title || ''}
              referrerPolicy="no-referrer"
              draggable={false}
              className="max-w-[90vw] max-h-[82vh] rounded-lg shadow-2xl block"
            />
            {lightbox.overlayUrl && (
              <img
                src={lightbox.overlayUrl}
                alt=""
                referrerPolicy="no-referrer"
                draggable={false}
                className="absolute inset-0 w-full h-full object-contain pointer-events-none rounded-lg"
              />
            )}
          </div>
        )}
        {lightbox.kind === 'video' &&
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
              src={useVideoFallback && lightbox.fallbackUrl ? lightbox.fallbackUrl : lightbox.url}
              controls
              autoPlay
              onError={() => {
                if (!useVideoFallback && lightbox.fallbackUrl) {
                  setUseVideoFallback(true);
                } else {
                  setVideoError(true);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              className="max-w-[88vw] max-h-[80vh] rounded-lg shadow-2xl"
            />
          ))}
        {lightbox.kind === 'audio' &&
          (audioError ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="max-w-md rounded-xl border border-amber-500/30 bg-zinc-900/90 p-5 text-center space-y-2"
            >
              <AlertCircle size={28} className="text-amber-400 mx-auto" />
              <div className="text-sm font-semibold text-white">
                เบราว์เซอร์ไม่รองรับการเล่นตัวอย่างไฟล์เสียงนี้
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                สามารถกดแปลงเป็น <span className="text-amber-400 font-medium">MP3 / M4A / WAV</span> ใน Media Forge เพื่อเปิดฟังได้ทุกอุปกรณ์ครับ
              </p>
            </div>
          ) : (
            <audio
              src={lightbox.url}
              controls
              autoPlay
              onError={() => setAudioError(true)}
              onClick={(e) => e.stopPropagation()}
              className="w-96"
            />
          ))}
      </div>
    </div>
  );
};
