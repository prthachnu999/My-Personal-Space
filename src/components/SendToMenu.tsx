import React, { useState } from 'react';
import { Send, ChevronDown } from 'lucide-react';
import { MODULES, ModuleId } from '../types';
import { useApp } from '../store/AppContext';

interface SendToMenuProps {
  currentModule: ModuleId;
  getFiles: () => Promise<File[]> | File[];
  disabled?: boolean;
  label?: string;
}

const TARGETS: ModuleId[] = ['renamer', 'watermark', 'converter', 'compressor', 'pipeline'];

export const SendToMenu: React.FC<SendToMenuProps> = ({
  currentModule,
  getFiles,
  disabled,
  label = 'ส่งต่อไปเครื่องมืออื่น',
}) => {
  const { sendFilesToModule, notify } = useApp();
  const [open, setOpen] = useState(false);

  const handleSend = async (target: ModuleId) => {
    setOpen(false);
    try {
      const files = await getFiles();
      if (!files.length) {
        notify('ยังไม่มีไฟล์สำหรับส่งต่อ', 'warning');
        return;
      }
      await sendFilesToModule(target, files, true);
    } catch {
      notify('ไม่สามารถเตรียมไฟล์สำหรับส่งต่อได้', 'error');
    }
  };

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="studio-btn text-xs"
      >
        <Send size={14} />
        <span>{label}</span>
        <ChevronDown size={13} />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-1.5 w-56 studio-panel p-1.5 z-40">
            <div className="px-2.5 py-1 text-[11px] text-[var(--text-muted)] font-medium">
              ส่งไฟล์เข้าโมดูล
            </div>
            {TARGETS.filter((id) => id !== currentModule).map((id) => {
              const mod = MODULES.find((m) => m.id === id)!;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSend(id)}
                  className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-[var(--bg-hover)] flex items-center justify-between transition"
                >
                  <span className="font-medium text-[var(--text-primary)]">{mod.thaiName}</span>
                  <span className="text-[10px] font-mono-code" style={{ color: mod.accent }}>
                    {mod.codeName}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
