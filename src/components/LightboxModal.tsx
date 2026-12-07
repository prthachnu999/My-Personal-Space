import React, { useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { useApp } from '../store/AppContext';

export const LightboxModal: React.FC = () => {
  const { lightbox, setLightbox } = useApp();
  const [scale, setScale] = useState(1);

  if (!lightbox) return null;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/88 backdrop-blur-md flex flex-col"
      onClick={() => {
        setScale(1);
        setLightbox(null);
      }}
    >
      <div
        className="flex items-center justify-between px-5 py-3 border-b border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-sm font-medium text-white truncate max-w-[60vw]">
          {lightbox.title || 'Media Preview'}
        </div>
        <div className="flex items-center gap-2">
          {lightbox.kind === 'image' && (
            <>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => setScale((s) => Math.max(0.5, s - 0.25))}
              >
                <ZoomOut size={14} />
              </button>
              <span className="text-xs font-mono-code text-zinc-300 w-12 text-center">
                {Math.round(scale * 100)}%
              </span>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => setScale((s) => Math.min(4, s + 0.25))}
              >
                <ZoomIn size={14} />
              </button>
              <button
                className="studio-btn !py-1.5 !px-2.5 text-xs"
                onClick={() => setScale(1)}
              >
                <RotateCcw size={14} />
              </button>
            </>
          )}
          <button
            className="studio-btn !py-1.5 !px-3 text-xs !bg-red-500/20 !border-red-500/40 !text-red-300"
            onClick={() => {
              setScale(1);
              setLightbox(null);
            }}
          >
            <X size={14} /> ปิด [ESC]
          </button>
        </div>
      </div>

      <div
        className="flex-1 flex items-center justify-center p-6 overflow-hidden"
        onWheel={(e) => {
          if (lightbox.kind !== 'image') return;
          setScale((s) => Math.max(0.4, Math.min(5, s + (e.deltaY < 0 ? 0.15 : -0.15))));
        }}
      >
        {lightbox.kind === 'image' && (
          <img
            src={lightbox.url}
            alt={lightbox.title || ''}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            style={{ transform: `scale(${scale})` }}
            className="max-w-[90vw] max-h-[82vh] rounded-lg shadow-2xl transition-transform duration-100"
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
