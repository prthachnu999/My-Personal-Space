import React, { useRef, useState } from 'react';
import { UploadCloud, Image as ImageIcon, Film, FolderOpen } from 'lucide-react';

interface DropZoneProps {
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  title?: string;
  subtitle?: string;
  compact?: boolean;
  accentColor?: string;
}

export const DropZone: React.FC<DropZoneProps> = ({
  onFiles,
  accept,
  multiple = true,
  title = 'ลากไฟล์มาวางที่นี่ หรือคลิกเพื่อเลือกไฟล์',
  subtitle = 'รองรับการเลือกหลายไฟล์พร้อมกัน ประมวลผลในเครื่อง 100%',
  compact = false,
  accentColor,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const vidInputRef = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);

  // Only show mobile split pickers on multi-type DropZones (not image-only ones like Watermark)
  const isImageOnly =
    typeof accept === 'string' &&
    /^image\/\*(\s*,\s*\.[a-z0-9]+)*$/i.test(accept.trim());

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsOver(false);
    const list = Array.from(e.dataTransfer.files || []);
    if (list.length) onFiles(list);
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          const list = Array.from(e.target.files || []);
          if (list.length) onFiles(list);
          e.target.value = '';
        }}
      />
      {!isImageOnly && (
        <>
          <input
            ref={imgInputRef}
            type="file"
            accept="image/*"
            multiple={multiple}
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files || []);
              if (list.length) onFiles(list);
              e.target.value = '';
            }}
          />
          <input
            ref={vidInputRef}
            type="file"
            accept="video/*"
            multiple={multiple}
            className="hidden"
            onChange={(e) => {
              const list = Array.from(e.target.files || []);
              if (list.length) onFiles(list);
              e.target.value = '';
            }}
          />
        </>
      )}
      <div
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsOver(true);
        }}
        onDragLeave={() => setIsOver(false)}
        onDrop={handleDrop}
        className={`studio-dropzone cursor-pointer text-center flex flex-col items-center justify-center ${
          compact ? 'px-4 py-4' : 'px-6 py-8'
        } ${isOver ? 'drag-over scale-[1.01]' : ''}`}
        style={isOver && accentColor ? { borderColor: accentColor } : undefined}
      >
        <div
          className={`rounded-xl flex items-center justify-center mb-2.5 ${
            compact ? 'w-9 h-9' : 'w-12 h-12'
          }`}
          style={{
            background: accentColor ? `${accentColor}22` : 'var(--accent-soft)',
            color: accentColor || 'var(--accent)',
          }}
        >
          <UploadCloud size={compact ? 18 : 24} />
        </div>
        <p className={`font-medium text-[var(--text-primary)] ${compact ? 'text-xs' : 'text-sm'}`}>
          {title}
        </p>
        <p className="text-xs text-[var(--text-muted)] mt-1">{subtitle}</p>
        {/* Mobile-only split pickers (hidden on Desktop) so Android Chrome opens Photo Picker directly */}
        {!isImageOnly && (
          <div
            className="flex md:hidden flex-wrap items-center justify-center gap-1.5 mt-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => imgInputRef.current?.click()}
              className="studio-btn !py-1.5 !px-2.5 text-[11px] !border-emerald-500/40 !bg-emerald-500/10 !text-emerald-300"
            >
              <ImageIcon size={12} /> เลือกรูป
            </button>
            <button
              type="button"
              onClick={() => vidInputRef.current?.click()}
              className="studio-btn !py-1.5 !px-2.5 text-[11px] !border-cyan-500/40 !bg-cyan-500/10 !text-cyan-300"
            >
              <Film size={12} /> เลือกวิดีโอ
            </button>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="studio-btn !py-1.5 !px-2.5 text-[11px]"
            >
              <FolderOpen size={12} /> ไฟล์อื่น
            </button>
          </div>
        )}
      </div>
    </>
  );
};
