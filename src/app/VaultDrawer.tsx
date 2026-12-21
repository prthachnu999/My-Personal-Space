import React, { useEffect, useMemo, useState } from 'react';
import { X, Trash2, Send, Share2, FolderArchive, Download, FileIcon, Eye, CheckSquare, Square } from 'lucide-react';
import { saveAs } from 'file-saver';
import { useApp } from '../store/AppContext';
import { formatBytes } from '../utils/format';
import { shareFilesNative } from '../utils/webShare';
import { ModuleId, PreviewKind } from '../types';

function detectVaultPreviewKind(type: string, name: string): PreviewKind | null {
  const t = (type || '').toLowerCase();
  const n = (name || '').toLowerCase();
  if (t.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|svg|ico)$/i.test(n)) return 'image';
  if (t.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv)$/i.test(n)) return 'video';
  if (t.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(n)) return 'audio';
  if (t === 'application/pdf' || /\.pdf$/i.test(n)) return 'pdf';
  if (/\.(pptx|docx|xlsx)$/i.test(n) || t.includes('officedocument')) return 'office';
  if (t.startsWith('text/') || t === 'application/json' || /\.(txt|md|json|csv|xml|log|js|ts|css|html)$/i.test(n)) return 'text';
  return null;
}

async function renderOfficeCoverThumb(blob: Blob, name: string): Promise<string | null> {
  try {
    const { inspectOfficeFile } = await import('../utils/officeDoc');
    const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    const info = await inspectOfficeFile(file);
    return info?.thumbUrl || null;
  } catch {
    return null;
  }
}

async function renderPdfCoverThumb(blob: Blob): Promise<string | null> {
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
    const data = new Uint8Array(await blob.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data }).promise;
    try {
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(1, 120 / Math.max(1, Math.max(base.width, base.height)));
      const viewport = page.getViewport({ scale: Math.max(0.15, scale) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const webp = canvas.toDataURL('image/webp', 0.78);
      return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.8);
    } finally {
      void pdf.destroy();
    }
  } catch {
    return null;
  }
}

const MODULE_THAI: Record<string, string> = {
  media: 'แปลง&บีบอัด',
  upscaler: 'อัปคุณภาพ HD',
  watermark: 'ลายน้ำ',
  renamer: 'เปลี่ยนชื่อ',
  pipeline: 'สูตรงานอัตโนมัติ',
  downloader: 'ดูดสื่อ',
  upload: 'อัปโหลด',
};

function formatVaultClock(ts: number): string {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function getVaultDateKey(ts: number): string {
  if (!ts) return 'unknown';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatVaultDateGroup(ts: number): string {
  if (!ts) return 'ไม่ระบุวันที่';
  const d = new Date(ts);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const itemStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - itemStart) / 86_400_000);
  const datePart = d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
  if (diffDays === 0) return `วันนี้ • ${datePart}`;
  if (diffDays === 1) return `เมื่อวาน • ${datePart}`;
  return datePart;
}

function formatVaultFullTime(ts: number): string {
  if (!ts) return '';
  return new Date(ts).toLocaleString('th-TH', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  });
}

export const VaultDrawer: React.FC = () => {
  const {
    vaultDrawerOpen,
    setVaultDrawerOpen,
    vault,
    removeFromVault,
    clearVault,
    sendFilesToModule,
    sendFilesToPinora,
    setLightbox,
    notify,
  } = useApp();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pdfThumbs, setPdfThumbs] = useState<Record<string, string>>({});
  const [officeThumbs, setOfficeThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    setSelectedIds((prev) => {
      const next = new Set<string>();
      for (const item of vault) {
        if (prev.size === 0 || prev.has(item.id)) next.add(item.id);
      }
      return next;
    });
  }, [vault]);

  const previewMeta = useMemo(() => {
    const map = new Map<string, { url: string; kind: PreviewKind }>();
    if (!vaultDrawerOpen) return map;
    for (const item of vault) {
      const kind = detectVaultPreviewKind(item.type, item.name);
      if (kind) {
        map.set(item.id, { url: URL.createObjectURL(item.blob), kind });
      }
    }
    return map;
  }, [vault, vaultDrawerOpen]);

  useEffect(() => {
    return () => {
      previewMeta.forEach((m) => URL.revokeObjectURL(m.url));
    };
  }, [previewMeta]);

  useEffect(() => {
    if (!vaultDrawerOpen) return;
    const missingPdfs = vault.filter(
      (item) => previewMeta.get(item.id)?.kind === 'pdf' && !pdfThumbs[item.id]
    );
    if (missingPdfs.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const item of missingPdfs) {
        if (cancelled) break;
        const thumb = await renderPdfCoverThumb(item.blob);
        if (!cancelled && thumb) {
          setPdfThumbs((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: thumb }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [vaultDrawerOpen, vault, previewMeta, pdfThumbs]);

  useEffect(() => {
    if (!vaultDrawerOpen) return;
    const missingOffice = vault.filter(
      (item) => previewMeta.get(item.id)?.kind === 'office' && !officeThumbs[item.id]
    );
    if (missingOffice.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const item of missingOffice) {
        if (cancelled) break;
        const thumb = await renderOfficeCoverThumb(item.blob, item.name);
        if (!cancelled && thumb) {
          setOfficeThumbs((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: thumb }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [vaultDrawerOpen, vault, previewMeta, officeThumbs]);

  const openVaultLightbox = (targetId: string) => {
    const playable = vault
      .map((item) => {
        const m = previewMeta.get(item.id);
        if (!m) return null;
        const file =
          m.kind === 'office'
            ? new File([item.blob], item.name, { type: item.type, lastModified: item.lastModified })
            : undefined;
        return { id: item.id, url: m.url, title: item.name, kind: m.kind, file };
      })
      .filter((x): x is { id: string; url: string; title: string; kind: PreviewKind; file: File | undefined } => x !== null);
    const idx = playable.findIndex((x) => x.id === targetId);
    if (idx < 0) return;
    const slides = playable.map(({ url, title, kind, file }) => ({ url, title, kind, file }));
    setLightbox({ ...slides[idx], items: slides, index: idx });
  };

  const groupedVault = useMemo(() => {
    const groups: { key: string; label: string; items: typeof vault }[] = [];
    const byKey = new Map<string, { key: string; label: string; items: typeof vault }>();
    for (const item of vault) {
      const key = getVaultDateKey(item.createdAt);
      let g = byKey.get(key);
      if (!g) {
        g = { key, label: formatVaultDateGroup(item.createdAt), items: [] };
        byKey.set(key, g);
        groups.push(g);
      }
      g.items.push(item);
    }
    return groups;
  }, [vault]);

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

  const sendSelectedToPinora = async () => {
    const targets = selectedVault.length > 0 ? selectedVault : vault;
    if (!targets.length) return;
    const files = targets.map((v) => new File([v.blob], v.name, { type: v.type, lastModified: v.lastModified }));
    setVaultDrawerOpen(false);
    await sendFilesToPinora(files, {
      title: files.length === 1 ? files[0].name : `${files.length} ไฟล์จาก Studio OS`,
    });
  };

  const shareSelectedNative = async () => {
    const targets = selectedVault.length > 0 ? selectedVault : vault;
    if (!targets.length) return;
    const files = targets.map(
      (i) => new File([i.blob], i.name, { type: i.type, lastModified: i.lastModified })
    );
    const res = await shareFilesNative(files);
    if (res.status === 'shared') {
      notify(`แชร์ ${res.count} ไฟล์เรียบร้อย`, 'success');
    } else if (res.status === 'unsupported') {
      notify(res.reason, 'warning');
    }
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
              {(['media', 'upscaler', 'watermark', 'renamer', 'pipeline'] as ModuleId[]).map((m) => (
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
              <button
                onClick={() => void sendSelectedToPinora()}
                disabled={selectedVault.length === 0}
                className="studio-btn !py-1 !px-2.5 text-[11px] !border-emerald-500/40 !text-emerald-300 hover:!bg-emerald-500/15 disabled:opacity-40"
                title={`ส่ง ${selectedVault.length} ไฟล์ที่เลือกกลับไปเก็บใน Pinora`}
              >
                <Send size={11} /> ส่งไป Pinora
              </button>
              <button
                onClick={() => void shareSelectedNative()}
                disabled={selectedVault.length === 0}
                className="studio-btn !py-1 !px-2.5 text-[11px] !border-cyan-500/40 !text-cyan-300 hover:!bg-cyan-500/15 disabled:opacity-40"
                title={`แชร์ ${selectedVault.length} ไฟล์ที่เลือกออกไปแอปอื่น`}
              >
                <Share2 size={11} /> แชร์
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {vault.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-[var(--text-muted)] px-6">
              <FolderArchive size={36} className="mb-3 opacity-40" />
              <p className="text-sm font-medium text-[var(--text-secondary)]">คลังไฟล์ยังว่างอยู่</p>
              <p className="text-xs mt-1">
                เมื่อส่งต่อไฟล์ระหว่างเครื่องมือ หรือกดเก็บลง Vault ไฟล์จะมาแสดงที่นี่เพื่อให้เรียกใช้ซ้ำได้ทันที
              </p>
            </div>
          ) : (
            groupedVault.map((group) => (
              <div key={group.key} className="space-y-2">
                <div className="flex items-center gap-2 px-1 pt-0.5">
                  <span className="text-[11px] font-semibold text-[var(--text-secondary)] shrink-0">
                    {group.label}
                  </span>
                  <span className="flex-1 h-px bg-[var(--border-subtle)]" />
                  <span className="text-[10px] font-mono-code text-[var(--text-muted)] shrink-0">
                    {group.items.length} ไฟล์
                  </span>
                </div>
                {group.items.map((item) => {
                  const checked = selectedIds.has(item.id);
                  return (
                  <div
                    key={item.id}
                    className={`studio-elevated p-3 flex items-center justify-between gap-2.5 border transition ${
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
                  {(() => {
                    const meta = previewMeta.get(item.id);
                    if (meta?.kind === 'image') {
                      return (
                        <img
                          src={meta.url}
                          alt={item.name}
                          onClick={() => openVaultLightbox(item.id)}
                          className="w-10 h-10 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0 cursor-zoom-in"
                        />
                      );
                    }
                    if (meta?.kind === 'pdf' && pdfThumbs[item.id]) {
                      return (
                        <button
                          type="button"
                          onClick={() => openVaultLightbox(item.id)}
                          className="relative w-10 h-10 rounded-lg overflow-hidden border border-[var(--border-subtle)] shrink-0 cursor-zoom-in bg-white"
                          title="คลิกเพื่อดูตัวอย่าง PDF"
                        >
                          <img
                            src={pdfThumbs[item.id]}
                            alt={item.name}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute bottom-0 right-0 px-1 py-[1px] text-[8px] font-bold bg-red-600/90 text-white leading-none rounded-tl">
                            PDF
                          </span>
                        </button>
                      );
                    }
                    if (meta?.kind === 'office' && officeThumbs[item.id]) {
                      const badge = item.name.split('.').pop()?.toUpperCase() || 'DOC';
                      return (
                        <button
                          type="button"
                          onClick={() => openVaultLightbox(item.id)}
                          className="relative w-10 h-10 rounded-lg overflow-hidden border border-[var(--border-subtle)] shrink-0 cursor-zoom-in bg-white"
                          title={`คลิกเพื่อดูตัวอย่าง ${badge}`}
                        >
                          <img
                            src={officeThumbs[item.id]}
                            alt={item.name}
                            className="w-full h-full object-contain bg-white"
                          />
                          <span className="absolute bottom-0 right-0 px-1 py-[1px] text-[8px] font-bold bg-purple-600/90 text-white leading-none rounded-tl">
                            {badge}
                          </span>
                        </button>
                      );
                    }
                    const extBadge = (item.name.split('.').pop() || '').toUpperCase().slice(0, 4);
                    const badgeColor =
                      meta?.kind === 'video'
                        ? 'bg-rose-600/90'
                        : meta?.kind === 'audio'
                        ? 'bg-amber-600/90'
                        : meta?.kind === 'text'
                        ? 'bg-sky-600/90'
                        : meta?.kind === 'office'
                        ? 'bg-purple-600/90'
                        : meta?.kind === 'pdf'
                        ? 'bg-red-600/90'
                        : 'bg-zinc-700/90';
                    return (
                      <button
                        type="button"
                        onClick={() => meta && openVaultLightbox(item.id)}
                        disabled={!meta}
                        className={`relative w-10 h-10 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0 overflow-hidden ${
                          meta ? 'cursor-pointer hover:brightness-110' : 'cursor-default'
                        }`}
                        title={meta ? 'คลิกเพื่อดูตัวอย่างไฟล์' : undefined}
                      >
                        <FileIcon size={16} className="mb-1.5" />
                        {extBadge && (
                          <span
                            className={`absolute bottom-0 inset-x-0 py-[1px] text-[8px] font-bold ${badgeColor} text-white leading-tight text-center tracking-wide`}
                          >
                            {extBadge}
                          </span>
                        )}
                      </button>
                    );
                  })()}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate text-[var(--text-primary)]" title={item.name}>
                      {item.name}
                    </div>
                    <div
                      className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-mono-code min-w-0"
                      title={item.createdAt ? `เก็บเมื่อ ${formatVaultFullTime(item.createdAt)}` : undefined}
                    >
                      <span className="truncate">
                        {formatBytes(item.size)} • {MODULE_THAI[item.sourceModule] || item.sourceModule}
                      </span>
                      {item.createdAt ? (
                        <span className="shrink-0 opacity-85">• {formatVaultClock(item.createdAt)}</span>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {previewMeta.has(item.id) && (
                    <button
                      className="studio-btn !p-1.5"
                      title="ดูตัวอย่างไฟล์"
                      onClick={() => openVaultLightbox(item.id)}
                    >
                      <Eye size={13} />
                    </button>
                  )}
                  <button
                    className="studio-btn !p-1.5 !text-emerald-300 hover:!border-emerald-500/40"
                    title="ส่งไฟล์นี้ไป Pinora"
                    onClick={() => {
                      const file = new File([item.blob], item.name, {
                        type: item.type,
                        lastModified: item.lastModified,
                      });
                      void sendFilesToPinora([file], { title: item.name });
                    }}
                  >
                    <Send size={13} />
                  </button>
                  <button
                    className="studio-btn !p-1.5 !text-cyan-300 hover:!border-cyan-500/40"
                    title="แชร์ไฟล์นี้ออกไปแอปอื่น (LINE / AirDrop / อื่นๆ)"
                    onClick={async () => {
                      const file = new File([item.blob], item.name, {
                        type: item.type,
                        lastModified: item.lastModified,
                      });
                      const res = await shareFilesNative([file], item.name);
                      if (res.status === 'shared') {
                        notify('แชร์ไฟล์เรียบร้อย', 'success');
                      } else if (res.status === 'unsupported') {
                        notify(res.reason, 'warning');
                      }
                    }}
                  >
                    <Share2 size={13} />
                  </button>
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
                })}
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};
