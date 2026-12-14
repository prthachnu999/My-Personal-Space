import React, { useEffect, useRef, useState } from 'react';
import { PptxSlideVisual } from '../utils/officeDoc';

export const PptxSlideView: React.FC<{
  slide: PptxSlideVisual;
  onZoom?: (slide: PptxSlideVisual) => void;
}> = ({ slide, onZoom }) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0 && slide.widthPx > 0) {
        setScale(w / slide.widthPx);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [slide.widthPx]);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-mono-code text-purple-300/90 px-1">
        <span>สไลด์ {slide.index}</span>
        {onZoom && (
          <button
            type="button"
            onClick={() => onZoom(slide)}
            className="text-[10px] text-cyan-300 hover:underline cursor-pointer"
          >
            แตะเพื่อซูมเต็มจอ
          </button>
        )}
      </div>
      <div
        ref={wrapRef}
        onClick={() => onZoom?.(slide)}
        className={`relative w-full overflow-hidden rounded-xl border border-white/15 shadow-lg bg-white ${
          onZoom ? 'cursor-zoom-in' : ''
        }`}
        style={{ aspectRatio: `${slide.widthPx} / ${slide.heightPx}` }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: `${slide.widthPx}px`,
            height: `${slide.heightPx}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            backgroundColor: slide.bg || '#ffffff',
            backgroundImage: slide.bgImgUrl ? `url("${slide.bgImgUrl}")` : undefined,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            overflow: 'hidden',
            fontFamily: '"IBM Plex Sans Thai", "Segoe UI", system-ui, sans-serif',
          }}
        >
          {slide.elements.map((el, idx) => {
            const left = `${el.x}%`;
            const top = `${el.y}%`;
            const width = `${el.w}%`;
            const height = `${el.h}%`;

            if (el.kind === 'image' && el.imgUrl) {
              return (
                <img
                  key={idx}
                  src={el.imgUrl}
                  alt=""
                  style={{
                    position: 'absolute',
                    left,
                    top,
                    width,
                    height,
                    objectFit: 'contain',
                  }}
                />
              );
            }

            return (
              <div
                key={idx}
                style={{
                  position: 'absolute',
                  left,
                  top,
                  width,
                  height,
                  backgroundColor: el.bg || 'transparent',
                  border: el.border ? `${el.borderW || 1}px solid ${el.border}` : undefined,
                  borderRadius: el.isEllipse ? '9999px' : el.radius ? '12px' : undefined,
                  overflow: 'hidden',
                  padding: el.paragraphs?.length ? '4px 8px' : undefined,
                  boxSizing: 'border-box',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'flex-start',
                }}
              >
                {el.paragraphs?.map((p, pIdx) => (
                  <div
                    key={pIdx}
                    style={{
                      textAlign: p.align || 'left',
                      lineHeight: 1.32,
                      marginBottom: '2px',
                      wordBreak: 'break-word',
                    }}
                  >
                    {p.runs.map((r, rIdx) => (
                      <span
                        key={rIdx}
                        style={{
                          color: r.color || (slide.bg === '#ffffff' ? '#111827' : '#f4f4f5'),
                          fontSize: `${Math.round((r.sizePt || 16) * 1.333)}px`,
                          fontWeight: r.bold ? 700 : 400,
                          fontStyle: r.italic ? 'italic' : 'normal',
                          whiteSpace: 'pre-wrap',
                        }}
                      >
                        {r.text}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export const DocxVisualView: React.FC<{ file: File }> = ({ file }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        if (cancelled || !hostRef.current) return;
        hostRef.current.innerHTML = '';
        await renderAsync(file, hostRef.current, undefined, {
          className: 'krt-docx',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          breakPages: true,
          useBase64URL: true,
        });
        if (!cancelled) setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setErr((e as Error).message || 'ไม่สามารถเรนเดอร์หน้าเอกสาร Word ได้');
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [file]);

  return (
    <div className="space-y-2">
      {loading && (
        <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
          กำลังเรนเดอร์หน้าเอกสาร Word...
        </div>
      )}
      {err && <div className="py-6 text-center text-xs text-red-300">{err}</div>}
      <div
        ref={hostRef}
        className="w-full overflow-x-auto rounded-xl bg-zinc-200/95 text-black [&_.krt-docx-wrapper]:!bg-transparent [&_.krt-docx-wrapper]:!p-2 [&_section.krt-docx]:!max-w-full [&_section.krt-docx]:!shadow-md [&_section.krt-docx]:!mx-auto"
      />
    </div>
  );
};
