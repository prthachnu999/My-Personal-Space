import React, { useEffect, useRef, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, AlertCircle, ChevronLeft, ChevronRight, ExternalLink, Copy, Check } from 'lucide-react';
import { useApp } from '../store/AppContext';
import type { OfficePreviewData } from '../utils/officeDoc';
import { DocxVisualView, PptxSlideView } from './OfficeVisualPreview';

const HlsLightboxVideo: React.FC<{
  src: string;
  fallbackUrl?: string;
  onFatalError: () => void;
}> = ({ src, fallbackUrl, onFatalError }) => {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let cancelled = false;
    let hlsInst: { destroy: () => void } | null = null;
    let triedFallback = false;

    const attach = async (targetUrl: string) => {
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = targetUrl;
        return;
      }
      try {
        const mod = await import('hls.js');
        const Hls = mod.default;
        if (cancelled) return;
        if (!Hls.isSupported()) {
          video.src = targetUrl;
          return;
        }
        const hls = new Hls({ enableWorker: true });
        hlsInst = hls;
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal && !cancelled) {
            hls.destroy();
            hlsInst = null;
            if (!triedFallback && fallbackUrl) {
              triedFallback = true;
              void attach(fallbackUrl);
            } else {
              onFatalError();
            }
          }
        });
        hls.attachMedia(video);
        hls.on(Hls.Events.MEDIA_ATTACHED, () => {
          if (!cancelled) hls.loadSource(targetUrl);
        });
      } catch {
        if (!cancelled) onFatalError();
      }
    };

    void attach(src);

    return () => {
      cancelled = true;
      if (hlsInst) {
        try {
          hlsInst.destroy();
        } catch {
          // ignore
        }
      }
      video.removeAttribute('src');
      video.load();
    };
  }, [src, fallbackUrl, onFatalError]);

  return (
    <video
      ref={ref}
      controls
      autoPlay
      playsInline
      onClick={(e) => e.stopPropagation()}
      className="max-w-[88vw] max-h-[80vh] rounded-lg shadow-2xl"
    />
  );
};

export const LightboxModal: React.FC = () => {
  const { lightbox, setLightbox } = useApp();
  const [activeIdx, setActiveIdx] = useState(0);
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [useVideoFallback, setUseVideoFallback] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [useAudioFallback, setUseAudioFallback] = useState(false);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [textLoading, setTextLoading] = useState(false);
  const [textCopied, setTextCopied] = useState(false);
  const [officePreview, setOfficePreview] = useState<OfficePreviewData | null>(null);
  const [officeLoading, setOfficeLoading] = useState(false);
  const [officeError, setOfficeError] = useState<string | null>(null);
  const dragStartRef = useRef({ x: 0, y: 0, origX: 0, origY: 0 });
  const didDragRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const officeScrollRef = useRef<HTMLDivElement>(null);
  const officeDragRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  useEffect(() => {
    setActiveIdx(lightbox?.index ?? 0);
    setScale(1);
    setPos({ x: 0, y: 0 });
    setVideoError(false);
    setUseVideoFallback(false);
    setAudioError(false);
    setUseAudioFallback(false);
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
    setUseAudioFallback(false);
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

  useEffect(() => {
    if (!lightbox || !current || current.kind !== 'text') {
      setTextContent(null);
      setTextLoading(false);
      return;
    }
    let cancelled = false;
    setTextLoading(true);
    setTextCopied(false);
    fetch(current.url)
      .then((r) => r.text())
      .then((txt) => {
        if (cancelled) return;
        const limit = 200_000;
        setTextContent(txt.length > limit ? `${txt.slice(0, limit)}\n\n... (ตัดแสดงเฉพาะ 200,000 ตัวอักษรแรก)` : txt);
      })
      .catch(() => {
        if (!cancelled) setTextContent('ไม่สามารถอ่านเนื้อหาไฟล์ข้อความนี้ได้');
      })
      .finally(() => {
        if (!cancelled) setTextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lightbox, current?.url, current?.kind]);

  useEffect(() => {
    if (!lightbox || !current || current.kind !== 'office' || !current.file) {
      setOfficePreview(null);
      setOfficeLoading(false);
      setOfficeError(null);
      return;
    }
    let cancelled = false;
    let created: OfficePreviewData | null = null;
    setOfficeLoading(true);
    setOfficeError(null);
    import('../utils/officeDoc')
      .then(({ previewOfficeFile }) => previewOfficeFile(current.file!))
      .then((data) => {
        if (cancelled) return;
        created = data;
        setOfficePreview(data);
      })
      .catch((err) => {
        if (!cancelled) setOfficeError((err as Error)?.message || 'ไม่สามารถอ่านเอกสาร Office นี้ได้');
      })
      .finally(() => {
        if (!cancelled) setOfficeLoading(false);
      });
    return () => {
      cancelled = true;
      if (created?.thumbUrl) URL.revokeObjectURL(created.thumbUrl);
      created?.images.forEach((im) => URL.revokeObjectURL(im.url));
      created?.slides?.forEach((s) => {
        if (s.bgImgUrl) URL.revokeObjectURL(s.bgImgUrl);
        s.elements.forEach((el) => el.imgUrl && URL.revokeObjectURL(el.imgUrl));
      });
    };
  }, [lightbox, current?.file, current?.kind]);

  if (!lightbox || !current) return null;

  const resetView = () => {
    setScale(1);
    setPos({ x: 0, y: 0 });
    if (officeScrollRef.current) {
      officeScrollRef.current.scrollLeft = 0;
      officeScrollRef.current.scrollTop = 0;
    }
  };

  const close = () => {
    resetView();
    setLightbox(null);
  };

  const zoomTo = (next: number) => {
    const clamped = Math.max(0.5, Math.min(5, Math.round(next * 100) / 100));
    const el = current.kind === 'office' ? officeScrollRef.current : null;
    if (el && clamped !== scale) {
      const cxRatio = el.scrollWidth > 0 ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0.5;
      const cyRatio = el.scrollHeight > 0 ? (el.scrollTop + el.clientHeight / 2) / el.scrollHeight : 0.5;
      setScale(clamped);
      window.requestAnimationFrame(() => {
        if (!officeScrollRef.current) return;
        const target = officeScrollRef.current;
        target.scrollLeft = Math.max(0, cxRatio * target.scrollWidth - target.clientWidth / 2);
        target.scrollTop = Math.max(0, cyRatio * target.scrollHeight - target.clientHeight / 2);
      });
      return;
    }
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
          {current.kind === 'office' && (
            <div className="text-[11px] text-zinc-400">
              เลื่อนลูกกลิ้งหรือถ่าง 2 นิ้วเพื่อซูม • ลากเพื่อเลื่อนอ่านสไลด์
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(current.kind === 'image' || current.kind === 'office') && (
            <>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => zoomTo(scale - 0.25)}
                title="ซูมออก"
              >
                <ZoomOut size={14} />
              </button>
              <span className="text-xs font-mono-code text-zinc-300 w-11 text-center">
                {Math.round(scale * 100)}%
              </span>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => zoomTo(scale + 0.25)}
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
          if (current.kind === 'image' && e.touches.length === 2) {
            touchStartRef.current = null;
            const dist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            pinchStartRef.current = { dist, scale };
            return;
          }
          if (!hasNav || scale > 1 || e.touches.length !== 1) return;
          touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }}
        onTouchMove={(e) => {
          if (current.kind === 'image' && e.touches.length === 2 && pinchStartRef.current) {
            const dist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            );
            if (pinchStartRef.current.dist > 0) {
              zoomTo(pinchStartRef.current.scale * (dist / pinchStartRef.current.dist));
            }
          }
        }}
        onTouchEnd={(e) => {
          if (e.touches.length < 2) pinchStartRef.current = null;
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
            current.youtubeId ? (
              <div
                onClick={(e) => e.stopPropagation()}
                className={
                  current.isYouTubeShorts
                    ? 'h-[76vh] max-h-[760px] aspect-[9/16] max-w-[90vw] rounded-xl overflow-hidden border border-white/15 shadow-2xl bg-black'
                    : 'w-[90vw] max-w-4xl aspect-video rounded-xl overflow-hidden border border-white/15 shadow-2xl bg-black'
                }
              >
                <iframe
                  src={`https://www.youtube.com/embed/${current.youtubeId}?autoplay=1`}
                  title={current.title || 'YouTube preview'}
                  className="w-full h-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : (
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-w-md rounded-xl border border-red-500/30 bg-zinc-900/90 p-5 text-center space-y-2"
              >
                <AlertCircle size={28} className="text-red-400 mx-auto" />
                <div className="text-sm font-semibold text-white">
                  เบราว์เซอร์ไม่รองรับการเล่นตัวอย่างวิดีโอนี้
                </div>
                {current.url.startsWith('blob:') ? (
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    ไฟล์ต้นฉบับอาจใช้โคเดกที่เบราว์เซอร์ไม่รองรับโดยตรง (เช่น H.265/HEVC หรือ MKV)
                    แต่สามารถกด <span className="text-teal-400 font-medium">เริ่มบีบอัดทั้งหมด</span> เพื่อให้ระบบแปลงเป็น MP4 (H.264) ได้
                  </p>
                ) : (
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    เบราว์เซอร์นี้ไม่รองรับโคเดกวิดีโอหรือปลายทางจำกัดการสตรีมตัวอย่างโดยตรง แต่ยังสามารถกดปุ่ม <span className="text-cyan-400 font-medium">โหลด</span> เพื่อดาวน์โหลดไฟล์ได้ครับ
                  </p>
                )}
              </div>
            )
          ) : /\.m3u8(\?|$)/i.test(current.url) ? (
            <HlsLightboxVideo
              key={current.url}
              src={current.url}
              fallbackUrl={current.fallbackUrl}
              onFatalError={() => setVideoError(true)}
            />
          ) : (
            <video
              key={`${current.url}:${useVideoFallback ? 'fallback' : 'primary'}`}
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
              {current.url.startsWith('blob:') ? (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  สามารถกด <span className="text-teal-400 font-medium">เริ่มแปลงไฟล์</span> เพื่อแปลงเป็น MP3/WAV/M4A ได้ครับ
                </p>
              ) : (
                <p className="text-xs text-zinc-400 leading-relaxed">
                  เบราว์เซอร์นี้ไม่รองรับโคเดกเสียงหรือปลายทางจำกัดการสตรีมตัวอย่างโดยตรง แต่ยังสามารถกดปุ่ม <span className="text-cyan-400 font-medium">โหลด</span> เพื่อดาวน์โหลดไฟล์ได้ครับ
                </p>
              )}
            </div>
          ) : (
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-[calc(100vw-6rem)] sm:w-full max-w-lg rounded-2xl border border-white/10 bg-zinc-900/90 p-5 sm:p-6 space-y-3"
            >
              <div className="text-sm font-medium text-white truncate">{current.title || 'Audio'}</div>
              <audio
                key={`${current.url}:${useAudioFallback ? 'fallback' : 'primary'}`}
                src={useAudioFallback && current.fallbackUrl ? current.fallbackUrl : current.url}
                controls
                autoPlay
                onError={() => {
                  if (!useAudioFallback && current.fallbackUrl) {
                    setUseAudioFallback(true);
                  } else {
                    setAudioError(true);
                  }
                }}
                className="w-full"
              />
            </div>
          ))}
        {current.kind === 'pdf' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[92vw] max-w-5xl h-[82vh] flex flex-col rounded-xl overflow-hidden border border-white/15 bg-zinc-900 shadow-2xl"
          >
            <div className="flex items-center justify-between px-3 py-2 bg-zinc-950/90 border-b border-white/10 text-xs text-zinc-300">
              <span className="truncate">พรีวิวเอกสาร PDF</span>
              <a
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white transition shrink-0"
              >
                <ExternalLink size={12} /> เปิดแท็บใหม่
              </a>
            </div>
            <iframe
              key={current.url}
              src={current.url}
              title={current.title || 'PDF Preview'}
              className="w-full flex-1 bg-white"
            />
          </div>
        )}
        {current.kind === 'text' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[92vw] max-w-4xl max-h-[82vh] flex flex-col rounded-xl overflow-hidden border border-white/15 bg-zinc-950 shadow-2xl select-text"
          >
            <div className="px-4 py-2 bg-zinc-900 border-b border-white/10 text-xs text-zinc-400 font-mono-code flex items-center justify-between gap-2 select-none">
              <span className="truncate">{current.title || 'Text Preview'}</span>
              <button
                type="button"
                disabled={textLoading || !textContent}
                onClick={async () => {
                  if (!textContent) return;
                  try {
                    await navigator.clipboard.writeText(textContent);
                    setTextCopied(true);
                    window.setTimeout(() => setTextCopied(false), 1800);
                  } catch {
                    // fallback ignored
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white transition shrink-0 disabled:opacity-40 cursor-pointer"
              >
                {textCopied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                {textCopied ? 'คัดลอกเนื้อหาแล้ว' : 'คัดลอกทั้งหมด'}
              </button>
            </div>
            <pre className="p-4 overflow-auto text-xs font-mono-code text-zinc-200 whitespace-pre-wrap break-words leading-relaxed select-text cursor-text">
              {textLoading ? 'กำลังโหลดข้อความ...' : textContent ?? ''}
            </pre>
          </div>
        )}
        {current.kind === 'office' && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[92vw] max-w-5xl h-[84vh] flex flex-col rounded-xl overflow-hidden border border-white/15 bg-zinc-950 shadow-2xl"
          >
            <div className="px-4 py-2.5 bg-zinc-900 border-b border-white/10 text-xs text-zinc-300 flex items-center justify-between shrink-0">
              <span className="truncate font-medium">{current.title || 'Office Preview'}</span>
              {officePreview?.type && (
                <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 font-mono-code uppercase text-[10px]">
                  {officePreview.type}
                </span>
              )}
            </div>
            {!officeLoading &&
              !officeError &&
              officePreview?.type === 'pptx' &&
              (!officePreview.slides || officePreview.slides.length === 0) &&
              officePreview.images.length > 0 && (
                <div className="px-4 py-1.5 bg-zinc-900/70 border-b border-white/10 text-[11px] text-zinc-400 shrink-0">
                  ไม่พบข้อมูลโครงสร้างสไลด์ แสดงรูปภาพภายในไฟล์ ({officePreview.images.length} รูป)
                </div>
              )}
            <div
              ref={officeScrollRef}
              className="flex-1 min-h-0 p-4 overflow-auto cursor-grab active:cursor-grabbing"
              style={{ touchAction: 'pan-x pan-y' }}
              onWheel={(e) => {
                e.stopPropagation();
                zoomTo(scale + (e.deltaY < 0 ? 0.2 : -0.2));
              }}
              onMouseDown={(e) => {
                if (e.button !== 0 || !officeScrollRef.current) return;
                officeDragRef.current = {
                  x: e.clientX,
                  y: e.clientY,
                  scrollLeft: officeScrollRef.current.scrollLeft,
                  scrollTop: officeScrollRef.current.scrollTop,
                };
              }}
              onMouseMove={(e) => {
                if (!officeDragRef.current || !officeScrollRef.current) return;
                officeScrollRef.current.scrollLeft =
                  officeDragRef.current.scrollLeft - (e.clientX - officeDragRef.current.x);
                officeScrollRef.current.scrollTop =
                  officeDragRef.current.scrollTop - (e.clientY - officeDragRef.current.y);
              }}
              onMouseUp={() => {
                officeDragRef.current = null;
              }}
              onMouseLeave={() => {
                officeDragRef.current = null;
              }}
              onTouchStart={(e) => {
                if (e.touches.length === 2) {
                  const dist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                  );
                  pinchStartRef.current = { dist, scale };
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && pinchStartRef.current) {
                  const dist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                  );
                  if (pinchStartRef.current.dist > 0) {
                    zoomTo(pinchStartRef.current.scale * (dist / pinchStartRef.current.dist));
                  }
                }
              }}
              onTouchEnd={() => {
                pinchStartRef.current = null;
              }}
            >
              {officeLoading && (
                <div className="py-12 text-center text-xs text-zinc-400">กำลังโหลดตัวอย่างเอกสาร...</div>
              )}
              {officeError && (
                <div className="py-10 text-center text-xs text-red-400">{officeError}</div>
              )}
              {!officeLoading && !officeError && officePreview?.type === 'pptx' && (
                officePreview.slides && officePreview.slides.length > 0 ? (
                  <div
                    style={{
                      width: `${Math.round(scale * 100)}%`,
                      margin: scale <= 1 ? '0 auto' : undefined,
                    }}
                    className="space-y-5 transition-[width] duration-150 ease-out"
                  >
                    {officePreview.slides.map((slide, idx) => (
                      <PptxSlideView key={idx} slide={slide} />
                    ))}
                  </div>
                ) : officePreview.images.length > 0 ? (
                  <div
                    style={{
                      width: `${Math.round(scale * 100)}%`,
                      margin: scale <= 1 ? '0 auto' : undefined,
                    }}
                    className="transition-[width] duration-150 ease-out"
                  >
                    <div
                      className={`grid gap-3 ${
                        officePreview.images.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {officePreview.images.map((im, idx) => (
                        <div
                          key={idx}
                          className="rounded-lg border border-white/10 bg-zinc-900 p-2 space-y-1.5 flex flex-col items-center"
                        >
                          <img
                            src={im.url}
                            alt={im.name}
                            draggable={false}
                            className="w-full h-auto object-contain rounded"
                            style={{ maxHeight: scale <= 1 ? '68vh' : 'none' }}
                          />
                          <div className="text-[11px] font-mono-code text-zinc-400 truncate max-w-full">
                            {im.name}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="py-10 text-center text-xs text-zinc-400">
                    ไม่พบหน้าสไลด์หรือรูปภาพภายในไฟล์ PPTX นี้
                  </div>
                )
              )}
              {!officeLoading && !officeError && officePreview?.type === 'docx' && current.file && (
                <div style={{ zoom: scale } as React.CSSProperties}>
                  <DocxVisualView file={current.file} />
                </div>
              )}
              {!officeLoading && !officeError && officePreview && officePreview.type === 'xlsx' && (
                <div style={{ zoom: scale } as React.CSSProperties} className="space-y-3">
                  {officePreview.sections.map((sec, idx) => (
                    <div key={idx} className="rounded-lg border border-white/10 bg-zinc-900/70 p-3 space-y-2 overflow-x-auto">
                      <div className="text-xs font-semibold text-emerald-300">{sec.title}</div>
                      {sec.rows && sec.rows.length > 0 ? (
                        <table className="w-full border-collapse text-xs font-mono-code text-zinc-200">
                          <tbody>
                            {sec.rows.map((row, ri) => (
                              <tr key={ri} className={ri === 0 ? 'bg-white/10 font-semibold' : 'even:bg-white/[0.03]'}>
                                {row.map((cell, ci) => (
                                  <td key={ci} className="border border-white/10 px-2 py-1 align-top whitespace-pre-wrap">
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        sec.lines.map((line, li) => (
                          <div key={li} className="text-xs text-zinc-200 font-mono-code whitespace-pre-wrap">
                            {line}
                          </div>
                        ))
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
