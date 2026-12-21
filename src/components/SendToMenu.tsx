import React, { useState } from 'react';
import { Send, ChevronDown, Share2 } from 'lucide-react';
import { MODULES, ModuleId } from '../types';
import { useApp } from '../store/AppContext';
import { shareFilesNative } from '../utils/webShare';

interface SendToMenuProps {
  currentModule: ModuleId;
  getFiles: () => Promise<File[]> | File[];
  disabled?: boolean;
  label?: string;
}

const TARGETS: ModuleId[] = ['media', 'upscaler', 'watermark', 'renamer', 'pipeline'];

export const SendToMenu: React.FC<SendToMenuProps> = ({
  currentModule,
  getFiles,
  disabled,
  label = 'ส่งต่อไปเครื่องมืออื่น',
}) => {
  const { sendFilesToModule, sendFilesToPinora, notify } = useApp();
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

  const handleSendPinora = async () => {
    setOpen(false);
    try {
      const files = await getFiles();
      if (!files.length) {
        notify('ยังไม่มีไฟล์สำหรับส่งไป Pinora', 'warning');
        return;
      }
      await sendFilesToPinora(files, {
        title: files.length === 1 ? files[0].name : `${files.length} ไฟล์จาก Studio OS`,
      });
    } catch {
      notify('ไม่สามารถเตรียมไฟล์สำหรับส่งไป Pinora ได้', 'error');
    }
  };

  const handleShareNative = async () => {
    setOpen(false);
    try {
      const files = await getFiles();
      if (!files.length) {
        notify('ยังไม่มีไฟล์สำหรับแชร์', 'warning');
        return;
      }
      const res = await shareFilesNative(files);
      if (res.status === 'shared') {
        notify(`แชร์ ${res.count} ไฟล์เรียบร้อย`, 'success');
      } else if (res.status === 'unsupported') {
        notify(res.reason, 'warning');
      }
    } catch {
      notify('ไม่สามารถเตรียมไฟล์สำหรับแชร์ได้', 'error');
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
            <div className="my-1 border-t border-[var(--border-subtle)]" />
            <button
              type="button"
              onClick={() => void handleSendPinora()}
              className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-emerald-500/15 flex items-center justify-between transition"
            >
              <span className="font-semibold text-emerald-300">ส่งเก็บใน Pinora</span>
              <span className="text-[10px] font-mono-code text-emerald-400">PINORA</span>
            </button>
            <button
              type="button"
              onClick={() => void handleShareNative()}
              className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-cyan-500/15 flex items-center justify-between transition"
            >
              <span className="font-medium text-cyan-300 flex items-center gap-1.5">
                <Share2 size={13} /> แชร์ออกแอปอื่น
              </span>
              <span className="text-[10px] font-mono-code text-cyan-400">SHARE</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
};
