import React, { useEffect, useMemo, useState } from 'react';
import { X, Trash2, Send, FolderArchive, Download, FileIcon, Eye, CheckSquare, Square } from 'lucide-react';
import { saveAs } from 'file-saver';
import { useApp } from '../store/AppContext';
import { formatBytes } from '../utils/format';
import { ModuleId } from '../types';

const MODULE_THAI: Record<string, string> = {
  media: 'แปลง&บีบอัด',
  watermark: 'ลายน้ำ',
  renamer: 'เปลี่ยนชื่อ',
  pipeline: 'สูตรงานอัตโนมัติ',
  downloader: 'ดูดสื่อ',
  upload: 'อัปโหลด',
};

export const VaultDrawer: React.FC = () => {
  const {
    vaultDrawerOpen,
    setVaultDrawerOpen,
    vault,
    removeFromVault,
    clearVault,
    sendFilesToModule,
    setLightbox,
  } = useApp();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const item of vault) {
        if (prev.size === 0 || prev.has(item.id)) next.add(item.id);
      }
      return next;
    });
  }, [vault]);

  const thumbUrls = useMemo(() => {
    const map = new Map<string, string>();
    if (!vaultDrawerOpen) return map;
    for (const item of vault) {
      if (item.type.startsWith('image/')) {
        map.set(item.id, URL.createObjectURL(item.blob));
      }
    }
    return map;
  }, [vault, vaultDrawerOpen]);

  useEffect(() => {
    return () => {
      thumbUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [thumbUrls]);

  if (!vaultDrawerOpen) return null;

  const totalSize = vault.reduce((acc, v) => acc + v.size, 0);
  const selectedVault = vault.filter((v) => selectedIds.has(v.id));
  const allSelected = vault.length > 0 && selectedVault.length === vault.length;

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(vault.map((v) => v.id)));
  };

  const sendSelectedTo = async (target: ModuleId) => {
    const targets = selectedVault.length > 0 ? selectedVault : vault;
    if (!targets.length) return;
    const files = targets.map((v) => new File([v.blob], v.name, { type: v.type, lastModified: v.lastModified }));
    setVaultDrawerOpen(false);
    await sendFilesToModule(target, files, false);
  };

  return (
    <div className="fixed inset-0 z-[80] bg-black/55 backdrop-blur-xs flex justify-end" onClick={() => setVaultDrawerOpen(false)}>
      <aside
        className="w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2.5">
            <FolderArchive size={18} className="text-[var(--accent)]" />
            <div>
              <h3 className="font-semibold text-sm">Shared File Vault</h3>
              <p className="text-xs text-[var(--text-muted)]">
                {vault.length} ไฟล์ • {formatBytes(totalSize)} (เก็บใน IndexedDB)
              </p>
            </div>
          </div>
          <button className="studio-btn !p-2" onClick={() => setVaultDrawerOpen(false)}>
            <X size={16} />
          </button>
        </div>

        {vault.length > 0 && (
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <button onClick={toggleAll} className="studio-btn !py-1 !px-2 text-[11px]">
                {allSelected ? <CheckSquare size={12} /> : <Square size={12} />}
                เลือก ({selectedVault.length}/{vault.length})
              </button>
              <button
                onClick={clearVault}
                className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 px-2 py-1"
              >
                <Trash2 size={13} /> ล้างคลัง
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['media', 'watermark', 'renamer', 'pipeline'] as ModuleId[]).map((m) => (
                <button
                  key={m}
                  onClick={() => sendSelectedTo(m)}
                  disabled={selectedVault.length === 0}
                  className="studio-btn !py-1 !px-2 text-[11px] disabled:opacity-40"
                  title={`ส่ง ${selectedVault.length} ไฟล์ที่เลือกไปหน้า ${MODULE_THAI[m] || m}`}
                >
                  <Send size={11} /> {MODULE_THAI[m] || m}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {vault.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-[var(--text-muted)] px-6">
              <FolderArchive size={36} className="mb-3 opacity-40" />
              <p className="text-sm font-medium text-[var(--text-secondary)]">คลังไฟล์ยังว่างอยู่</p>
              <p className="text-xs mt-1">
                เมื่อส่งต่อไฟล์ระหว่างเครื่องมือ หรือกดเก็บลง Vault ไฟล์จะมาแสดงที่นี่เพื่อให้เรียกใช้ซ้ำได้ทันที
              </p>
            </div>
          ) : (
            vault.map((item) => {
              const checked = selectedIds.has(item.id);
              return (
              <div
                key={item.id}
                className={`studio-elevated p-3 flex items-center justify-between gap-3 border transition ${
                  checked ? 'border-[var(--accent)]/60' : 'border-transparent opacity-60'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleItem(item.id)}
                    className="w-4 h-4 accent-cyan-400 cursor-pointer shrink-0"
                  />
                  {thumbUrls.get(item.id) ? (
                    <img
                      src={thumbUrls.get(item.id)}
                      alt={item.name}
                      onClick={() => setLightbox({ url: thumbUrls.get(item.id)!, title: item.name, kind: 'image' })}
                      className="w-10 h-10 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0 cursor-zoom-in"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center shrink-0">
                      <FileIcon size={16} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate text-[var(--text-primary)]">
                      {item.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] font-mono-code">
                      {formatBytes(item.size)} • จาก {MODULE_THAI[item.sourceModule] || item.sourceModule}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {(item.type.startsWith('image/') ||
                    item.type.startsWith('video/') ||
                    item.type.startsWith('audio/')) && (
                    <button
                      className="studio-btn !p-1.5"
                      title="ดูตัวอย่างไฟล์"
                      onClick={() => {
                        const url = URL.createObjectURL(item.blob);
                        const kind = item.type.startsWith('video/')
                          ? 'video'
                          : item.type.startsWith('audio/')
                          ? 'audio'
                          : 'image';
                        setLightbox({ url, title: item.name, kind });
                      }}
                    >
                      <Eye size={13} />
                    </button>
                  )}
                  <button
                    className="studio-btn !p-1.5"
                    title="ดาวน์โหลดไฟล์นี้"
                    onClick={() => saveAs(item.blob, item.name)}
                  >
                    <Download size={13} />
                  </button>
                  <button
                    className="studio-btn !p-1.5 hover:!text-red-400"
                    title="ลบออกจากคลัง"
                    onClick={() => removeFromVault(item.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
