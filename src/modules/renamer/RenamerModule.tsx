import React, { useEffect, useMemo, useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  Zap,
  Trash2,
  Download,
  FolderOutput,
  AlertTriangle,
  ArrowUp,
  ArrowDown,
  Save,
  RotateCcw,
  Film,
  Music,
  FileIcon,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SendToMenu } from '../../components/SendToMenu';
import { StudioSelect } from '../../components/StudioSelect';
import { formatBytes, getBaseName, getExtension, todayStamp, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';

interface RenameItem {
  id: string;
  file: File;
}

interface RenameConfig {
  baseName: string;
  find: string;
  replace: string;
  useRegex: boolean;
  prefix: string;
  suffix: string;
  caseMode: 'none' | 'lower' | 'upper' | 'title' | 'kebab' | 'snake';
  extMode: 'keep' | 'lower' | 'upper' | 'change';
  extNew: string;
  numEnabled: boolean;
  numStart: number;
  numDigits: number;
  numPos: 'end' | 'start';
  numSep: string;
}

const DEFAULT_CFG: RenameConfig = {
  baseName: '',
  find: '',
  replace: '',
  useRegex: false,
  prefix: '',
  suffix: '',
  caseMode: 'none',
  extMode: 'keep',
  extNew: '',
  numEnabled: true,
  numStart: 1,
  numDigits: 3,
  numPos: 'end',
  numSep: '_',
};

function applyCase(str: string, mode: RenameConfig['caseMode']): string {
  if (mode === 'lower') return str.toLowerCase();
  if (mode === 'upper') return str.toUpperCase();
  if (mode === 'title') {
    return str.replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
  }
  if (mode === 'kebab') return str.trim().replace(/[\s_]+/g, '-').toLowerCase();
  if (mode === 'snake') return str.trim().replace(/[\s-]+/g, '_').toLowerCase();
  return str;
}

function expandTokens(text: string, origName: string, index: number, cfg: RenameConfig): string {
  const numStr = String(cfg.numStart + index).padStart(Math.max(1, cfg.numDigits), '0');
  return text
    .replace(/\{name\}/g, origName)
    .replace(/\{date\}/g, todayStamp())
    .replace(/\{num\}/g, numStr);
}

export const RenamerModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask, setLightbox } = useApp();
  const [items, setItems] = useState<RenameItem[]>([]);
  const [sortBy, setSortBy] = useState('custom');

  const previewUrls = useMemo(() => {
    const map = new Map<string, { url: string; kind: 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'office' }>();
    for (const item of items) {
      const t = item.file.type;
      const n = item.file.name.toLowerCase();
      if (t.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif|svg|ico)$/i.test(n)) {
        map.set(item.id, { url: URL.createObjectURL(item.file), kind: 'image' });
      } else if (t.startsWith('video/') || /\.(mp4|webm|mov|m4v|mkv)$/i.test(n)) {
        map.set(item.id, { url: URL.createObjectURL(item.file), kind: 'video' });
      } else if (t.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(n)) {
        map.set(item.id, { url: URL.createObjectURL(item.file), kind: 'audio' });
      } else if (t === 'application/pdf' || /\.pdf$/i.test(n)) {
        map.set(item.id, { url: URL.createObjectURL(item.file), kind: 'pdf' });
      } else if (/\.(pptx|docx|xlsx)$/i.test(n)) {
        map.set(item.id, { url: URL.createObjectURL(item.file), kind: 'office' });
      } else if (t.startsWith('text/') || t === 'application/json' || /\.(txt|md|json|csv|xml|log)$/i.test(n)) {
        map.set(item.id, { url: URL.createObjectURL(item.file), kind: 'text' });
      }
    }
    return map;
  }, [items]);

  const [docThumbs, setDocThumbs] = useState<Record<string, string>>({});
  const docThumbBlobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      docThumbBlobsRef.current.forEach((u) => URL.revokeObjectURL(u));
      docThumbBlobsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      for (const item of items) {
        if (cancelled) return;
        const meta = previewUrls.get(item.id);
        if (!meta || (meta.kind !== 'office' && meta.kind !== 'pdf')) continue;
        if (docThumbs[item.id]) continue;

        try {
          if (meta.kind === 'office') {
            const { inspectOfficeFile } = await import('../../utils/officeDoc');
            const info = await inspectOfficeFile(item.file);
            if (!cancelled && info.thumbUrl) {
              docThumbBlobsRef.current.add(info.thumbUrl);
              setDocThumbs((prev) => ({ ...prev, [item.id]: info.thumbUrl! }));
            } else if (cancelled && info.thumbUrl) {
              URL.revokeObjectURL(info.thumbUrl);
            }
          } else if (meta.kind === 'pdf') {
            const pdfjs = await import('pdfjs-dist');
            pdfjs.GlobalWorkerOptions.workerSrc = new URL(
              'pdfjs-dist/build/pdf.worker.min.mjs',
              import.meta.url
            ).toString();
            const buf = await item.file.arrayBuffer();
            const pdf = await pdfjs.getDocument({ data: buf }).promise;
            try {
              const page = await pdf.getPage(1);
              const vp = page.getViewport({ scale: 0.45 });
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(vp.width));
              canvas.height = Math.max(1, Math.round(vp.height));
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: ctx, viewport: vp }).promise;
                const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
                if (!cancelled) {
                  setDocThumbs((prev) => ({ ...prev, [item.id]: dataUrl }));
                }
              }
            } finally {
              void pdf.destroy();
            }
          }
        } catch {
          // Fallback to file icon
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, previewUrls]);

  useEffect(() => {
    return () => {
      previewUrls.forEach((v) => URL.revokeObjectURL(v.url));
    };
  }, [previewUrls]);

  const openRenamerLightbox = (targetId: string) => {
    const playable = previews
      .map((p) => {
        const meta = previewUrls.get(p.id);
        if (!meta) return null;
        return {
          id: p.id,
          url: meta.url,
          title: `${p.item.file.name} → ${p.finalName}`,
          kind: meta.kind,
          file: meta.kind === 'office' ? p.item.file : undefined,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    const idx = playable.findIndex((x) => x.id === targetId);
    if (idx < 0) return;
    const slides = playable.map(({ url, title, kind, file }) => ({ url, title, kind, file }));
    setLightbox({ ...slides[idx], items: slides, index: idx });
  };
  const [cfg, setCfg] = useState<RenameConfig>(() => {
    try {
      const saved = localStorage.getItem('mps_renamer_cfg');
      return saved ? { ...DEFAULT_CFG, ...JSON.parse(saved) } : DEFAULT_CFG;
    } catch {
      return DEFAULT_CFG;
    }
  });

  useEffect(() => {
    localStorage.setItem('mps_renamer_cfg', JSON.stringify(cfg));
  }, [cfg]);

  useEffect(() => {
    const incoming = consumeHandoff('renamer');
    if (incoming?.length) {
      setItems((prev) => [...prev, ...incoming.map((file) => ({ id: uid('rn'), file }))]);
    }
  }, [consumeHandoff]);

  const addFiles = (files: File[]) => {
    setItems((prev) => [...prev, ...files.map((file) => ({ id: uid('rn'), file }))]);
    notify(`เพิ่ม ${files.length} ไฟล์เข้า Dark Repulser`, 'info');
  };

  const applySort = (mode: string) => {
    setSortBy(mode);
    setItems((prev) => {
      const copy = [...prev];
      if (mode === 'name_asc')
        copy.sort((a, b) =>
          a.file.name.localeCompare(b.file.name, 'th', { numeric: true, sensitivity: 'base' })
        );
      if (mode === 'name_desc')
        copy.sort((a, b) =>
          b.file.name.localeCompare(a.file.name, 'th', { numeric: true, sensitivity: 'base' })
        );
      if (mode === 'date_old') copy.sort((a, b) => a.file.lastModified - b.file.lastModified);
      if (mode === 'date_new') copy.sort((a, b) => b.file.lastModified - a.file.lastModified);
      if (mode === 'size_small') copy.sort((a, b) => a.file.size - b.file.size);
      if (mode === 'size_large') copy.sort((a, b) => b.file.size - a.file.size);
      return copy;
    });
  };

  const moveItem = (idx: number, dir: -1 | 1) => {
    setSortBy('custom');
    setItems((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      [copy[idx], copy[target]] = [copy[target], copy[idx]];
      return copy;
    });
  };

  const previews = useMemo(() => {
    const names = items.map((item, idx) => {
      const origBase = getBaseName(item.file.name);
      const origExt = getExtension(item.file.name);

      let name = cfg.baseName.trim()
        ? expandTokens(cfg.baseName.trim(), origBase, idx, cfg)
        : origBase;

      if (cfg.find) {
        try {
          if (cfg.useRegex) {
            name = name.replace(new RegExp(cfg.find, 'g'), cfg.replace);
          } else {
            name = name.split(cfg.find).join(cfg.replace);
          }
        } catch {
          // Invalid regex while typing
        }
      }

      if (cfg.prefix) name = expandTokens(cfg.prefix, origBase, idx, cfg) + name;
      if (cfg.suffix) name = name + expandTokens(cfg.suffix, origBase, idx, cfg);

      name = applyCase(name, cfg.caseMode);

      if (cfg.numEnabled) {
        const digits = Math.max(1, Math.min(12, Math.floor(Number(cfg.numDigits) || 1)));
        const num = String(cfg.numStart + idx).padStart(digits, '0');
        name = cfg.numPos === 'start' ? `${num}${cfg.numSep}${name}` : `${name}${cfg.numSep}${num}`;
      }

      name = name.replace(/[\\/:*?"<>|]/g, '_');

      let ext = origExt;
      if (cfg.extMode === 'lower') ext = origExt.toLowerCase();
      if (cfg.extMode === 'upper') ext = origExt.toUpperCase();
      if (cfg.extMode === 'change' && cfg.extNew.trim()) {
        ext = cfg.extNew.trim().replace(/^\./, '');
      }

      const finalName = ext ? `${name}.${ext}` : name;
      return { id: item.id, item, finalName, changed: finalName !== item.file.name };
    });

    const counts = new Map<string, number>();
    names.forEach((n) => counts.set(n.finalName.toLowerCase(), (counts.get(n.finalName.toLowerCase()) || 0) + 1));

    return names.map((n) => ({
      ...n,
      conflict: (counts.get(n.finalName.toLowerCase()) || 0) > 1,
    }));
  }, [items, cfg]);

  const conflictCount = previews.filter((p) => p.conflict).length;

  const buildRenamedFiles = (): File[] =>
    previews.map(
      (p) => new File([p.item.file], p.finalName, { type: p.item.file.type, lastModified: p.item.file.lastModified })
    );

  const handleExportZip = async () => {
    if (!previews.length) return;
    const taskId = startTask('กำลังแพ็คไฟล์ที่เปลี่ยนชื่อ (ZIP)', 'renamer');
    try {
      await exportAsZip(
        previews.map((p) => ({ name: p.finalName, blob: p.item.file })),
        `DarkRepulser_${todayStamp()}.zip`,
        1,
        (pct) => updateTask(taskId, { progress: pct })
      );
      finishTask(taskId, 'done', `สำเร็จ ${previews.length} ไฟล์`);
      notify('ดาวน์โหลดไฟล์ ZIP เรียบร้อย', 'success');
    } catch {
      finishTask(taskId, 'error', 'เกิดข้อผิดพลาดในการสร้าง ZIP');
      notify('สร้าง ZIP ไม่สำเร็จ', 'error');
    }
  };

  const handleExportFolder = async () => {
    if (!previews.length) return;
    const taskId = startTask('กำลังบันทึกลงโฟลเดอร์', 'renamer');
    try {
      await exportToFolder(
        previews.map((p) => ({ name: p.finalName, blob: p.item.file })),
        (pct) => updateTask(taskId, { progress: pct })
      );
      finishTask(taskId, 'done', `บันทึก ${previews.length} ไฟล์แล้ว`);
      notify('บันทึกไฟล์ลงโฟลเดอร์เรียบร้อย', 'success');
    } catch {
      finishTask(taskId, 'error', 'ยกเลิกหรือไม่ได้รับสิทธิ์โฟลเดอร์');
    }
  };

  const insertToken = (token: string) => {
    setCfg((c) => ({ ...c, baseName: (c.baseName || '{name}') + token }));
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <Zap size={20} className="text-sky-400" />
            Dark Repulser
            <span className="text-xs font-normal text-[var(--text-muted)]">
              Batch Renamer Studio
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            ต่อกฎเปลี่ยนชื่อไฟล์หลายชั้น ตรวจชื่อซ้ำอัตโนมัติ และส่งออกเป็น ZIP หรือลงโฟลเดอร์ได้ทันที
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SendToMenu currentModule="renamer" getFiles={buildRenamedFiles} disabled={!items.length} />
          {supportsDirectoryPicker() && (
            <button onClick={handleExportFolder} disabled={!items.length} className="studio-btn text-xs">
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          <button
            onClick={handleExportZip}
            disabled={!items.length}
            className="studio-btn studio-btn-primary text-xs"
          >
            <Download size={14} /> ดาวน์โหลด ZIP ({items.length})
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Rule Stack */}
        <div className="lg:col-span-4 space-y-4">
          <div className="studio-panel p-4 space-y-4">
            <DropZone
              onFiles={addFiles}
              compact
              accentColor="#38bdf8"
              title="เพิ่มไฟล์สำหรับเปลี่ยนชื่อ"
              subtitle="รองรับทุกสกุลไฟล์"
            />

            {/* Base Name & Token Chips */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">
                  1. ชื่อหลักใหม่ (ปล่อยว่าง = ใช้ชื่อเดิม)
                </label>
                <button
                  onClick={() => setCfg(DEFAULT_CFG)}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center gap-1"
                >
                  <RotateCcw size={11} /> รีเซ็ต
                </button>
              </div>
              <input
                type="text"
                value={cfg.baseName}
                onChange={(e) => setCfg({ ...cfg, baseName: e.target.value })}
                placeholder="เช่น photo_{date} หรือปล่อยว่าง"
                className="studio-input"
              />
              <div className="flex flex-wrap gap-1.5">
                {['{name}', '{date}', '{num}'].map((tk) => (
                  <button
                    key={tk}
                    type="button"
                    onClick={() => insertToken(tk)}
                    className="text-[11px] font-mono-code px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[var(--accent)] transition"
                  >
                    + {tk}
                  </button>
                ))}
              </div>
            </div>

            {/* Find & Replace */}
            <div className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">
                  2. ค้นหาและแทนที่ (Find & Replace)
                </label>
                <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.useRegex}
                    onChange={(e) => setCfg({ ...cfg, useRegex: e.target.checked })}
                  />
                  Regex
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={cfg.find}
                  onChange={(e) => setCfg({ ...cfg, find: e.target.value })}
                  placeholder="ค้นหาคำ..."
                  className="studio-input"
                />
                <input
                  type="text"
                  value={cfg.replace}
                  onChange={(e) => setCfg({ ...cfg, replace: e.target.value })}
                  placeholder="แทนที่ด้วย..."
                  className="studio-input"
                />
              </div>
            </div>

            {/* Prefix & Suffix */}
            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[var(--border-subtle)]">
              <div>
                <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                  3. เติมหน้า (Prefix)
                </label>
                <input
                  type="text"
                  value={cfg.prefix}
                  onChange={(e) => setCfg({ ...cfg, prefix: e.target.value })}
                  placeholder="เช่น IMG_"
                  className="studio-input"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                  เติมหลัง (Suffix)
                </label>
                <input
                  type="text"
                  value={cfg.suffix}
                  onChange={(e) => setCfg({ ...cfg, suffix: e.target.value })}
                  placeholder="เช่น _final"
                  className="studio-input"
                />
              </div>
            </div>

            {/* Case & Extension */}
            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[var(--border-subtle)]">
              <div>
                <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                  4. รูปแบบตัวอักษร
                </label>
                <StudioSelect
                  value={cfg.caseMode}
                  onChange={(v) => setCfg({ ...cfg, caseMode: v as RenameConfig['caseMode'] })}
                  options={[
                    { value: 'none', label: 'คงเดิม' },
                    { value: 'lower', label: 'ตัวเล็ก (abc)' },
                    { value: 'upper', label: 'ตัวใหญ่ (ABC)' },
                    { value: 'title', label: 'Title Case' },
                    { value: 'kebab', label: 'kebab-case' },
                    { value: 'snake', label: 'snake_case' },
                  ]}
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                  นามสกุลไฟล์
                </label>
                <div className="flex gap-1.5">
                  <StudioSelect
                    value={cfg.extMode}
                    onChange={(v) => setCfg({ ...cfg, extMode: v as RenameConfig['extMode'] })}
                    className="flex-1"
                    options={[
                      { value: 'keep', label: 'คงเดิม' },
                      { value: 'lower', label: 'ตัวเล็ก' },
                      { value: 'upper', label: 'ตัวใหญ่' },
                      { value: 'change', label: 'เปลี่ยน' },
                    ]}
                  />
                  {cfg.extMode === 'change' && (
                    <input
                      type="text"
                      value={cfg.extNew}
                      onChange={(e) => setCfg({ ...cfg, extNew: e.target.value })}
                      placeholder="jpg"
                      className="studio-input !w-20"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Numbering */}
            <div className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
              <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.numEnabled}
                  onChange={(e) => setCfg({ ...cfg, numEnabled: e.target.checked })}
                />
                5. รันลำดับตัวเลขอัตโนมัติ
              </label>
              {cfg.numEnabled && (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="text-[11px] text-[var(--text-muted)]">เริ่มที่</span>
                    <input
                      type="number"
                      value={cfg.numStart}
                      onChange={(e) => setCfg({ ...cfg, numStart: Number(e.target.value) || 0 })}
                      className="studio-input mt-0.5"
                    />
                  </div>
                  <div>
                    <span className="text-[11px] text-[var(--text-muted)]">จำนวนหลัก</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={cfg.numDigits}
                      onChange={(e) => setCfg({ ...cfg, numDigits: Number(e.target.value) || 1 })}
                      className="studio-input mt-0.5"
                    />
                  </div>
                  <div>
                    <span className="text-[11px] text-[var(--text-muted)]">ตำแหน่ง</span>
                    <StudioSelect
                      value={cfg.numPos}
                      onChange={(v) => setCfg({ ...cfg, numPos: v as 'start' | 'end' })}
                      className="mt-0.5"
                      options={[
                        { value: 'end', label: 'ต่อท้าย' },
                        { value: 'start', label: 'นำหน้า' },
                      ]}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 pt-1">
              <Save size={12} /> การตั้งค่าถูกบันทึกอัตโนมัติในเบราว์เซอร์
            </div>
          </div>
        </div>

        {/* Right: Live Diff Table */}
        <div className="lg:col-span-8 studio-panel overflow-hidden flex flex-col min-h-[520px]">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold">รายการไฟล์ ({items.length})</span>
              {conflictCount > 0 && (
                <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  <AlertTriangle size={12} /> พบชื่อซ้ำ {conflictCount} รายการ
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <StudioSelect
                value={sortBy}
                onChange={applySort}
                compact
                className="w-44"
                options={[
                  { value: 'custom', label: 'เรียงตามที่จัดเอง' },
                  { value: 'name_asc', label: 'ชื่อ A → Z' },
                  { value: 'name_desc', label: 'ชื่อ Z → A' },
                  { value: 'date_old', label: 'วันที่ เก่า → ใหม่' },
                  { value: 'date_new', label: 'วันที่ ใหม่ → เก่า' },
                  { value: 'size_small', label: 'ขนาด เล็ก → ใหญ่' },
                  { value: 'size_large', label: 'ขนาด ใหญ่ → เล็ก' },
                ]}
              />

              {items.length > 0 && (
                <button
                  onClick={() => setItems([])}
                  className="studio-btn !py-1.5 !px-2.5 text-xs hover:!text-red-400"
                >
                  <Trash2 size={13} /> ล้าง
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-auto">
            {previews.length === 0 ? (
              <div className="h-[420px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center px-6">
                <Zap size={38} className="mb-3 opacity-30" />
                <p className="text-sm font-medium text-[var(--text-secondary)]">
                  ยังไม่มีไฟล์ในรายการ
                </p>
                <p className="text-xs mt-1">ลากไฟล์เข้ามาทางด้านซ้ายเพื่อดูตัวอย่างชื่อใหม่แบบเรียลไทม์</p>
              </div>
            ) : (
              <table className="w-full min-w-[460px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] bg-[var(--bg-surface)]">
                    <th className="py-2.5 px-3 w-12">#</th>
                    <th className="py-2.5 px-3">ชื่อเดิม</th>
                    <th className="py-2.5 px-3">ชื่อใหม่ที่จะได้</th>
                    <th className="py-2.5 px-3 w-24 text-right">จัดลำดับ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-xs font-mono-code">
                  {previews.map((p, idx) => (
                    <tr key={p.id} className="hover:bg-[var(--bg-hover)] transition">
                      <td className="py-2.5 px-3 text-[var(--text-muted)]">{idx + 1}</td>
                      <td className="py-2.5 px-3 max-w-[260px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {(() => {
                            const meta = previewUrls.get(p.id);
                            if (meta?.kind === 'image') {
                              return (
                                <button
                                  type="button"
                                  onClick={() => openRenamerLightbox(p.id)}
                                  title="คลิกเพื่อดูภาพเต็มจอ"
                                  className="w-10 h-10 rounded-lg overflow-hidden border border-[var(--border-subtle)] hover:border-cyan-400 shrink-0 cursor-zoom-in"
                                >
                                  <img src={meta.url} alt="" className="w-full h-full object-cover" />
                                </button>
                              );
                            }
                            if (meta?.kind === 'video') {
                              return (
                                <button
                                  type="button"
                                  onClick={() => openRenamerLightbox(p.id)}
                                  title="คลิกเพื่อเล่นวิดีโอ"
                                  className="relative w-10 h-10 rounded-lg overflow-hidden bg-black border border-[var(--border-subtle)] hover:border-red-400 shrink-0 cursor-pointer flex items-center justify-center"
                                >
                                  <video src={`${meta.url}#t=0.2`} muted playsInline preload="metadata" className="w-full h-full object-cover" />
                                  <span className="absolute bottom-0.5 right-0.5 bg-black/75 rounded p-0.5 text-red-300">
                                    <Film size={9} />
                                  </span>
                                </button>
                              );
                            }
                            if (meta?.kind === 'audio') {
                              return (
                                <button
                                  type="button"
                                  onClick={() => openRenamerLightbox(p.id)}
                                  title="คลิกเพื่อฟังเสียง"
                                  className="w-10 h-10 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 shrink-0 cursor-pointer flex items-center justify-center"
                                >
                                  <Music size={15} />
                                </button>
                              );
                            }
                            if (meta?.kind === 'office' || meta?.kind === 'pdf') {
                              const thumb = docThumbs[p.id];
                              const extTag = p.item.file.name.split('.').pop()?.toUpperCase() || 'DOC';
                              return (
                                <button
                                  type="button"
                                  onClick={() => openRenamerLightbox(p.id)}
                                  title={`คลิกเพื่อเปิดดูพรีวิว ${extTag}`}
                                  className="relative w-10 h-10 rounded-lg overflow-hidden bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-purple-400 shrink-0 cursor-pointer flex items-center justify-center"
                                >
                                  {thumb ? (
                                    <img src={thumb} alt="" className="w-full h-full object-cover" />
                                  ) : (
                                    <FileIcon size={15} className="text-purple-400" />
                                  )}
                                  <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[8px] font-bold text-center text-purple-200 leading-tight py-0.5">
                                    {extTag}
                                  </span>
                                </button>
                              );
                            }
                            return (
                              <div className="w-10 h-10 rounded-lg bg-[var(--bg-elevated)] text-[var(--text-muted)] shrink-0 flex items-center justify-center">
                                <FileIcon size={15} />
                              </div>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => previewUrls.has(p.id) && openRenamerLightbox(p.id)}
                            className={`min-w-0 text-left ${previewUrls.has(p.id) ? 'cursor-pointer hover:text-cyan-300 transition' : 'cursor-default'}`}
                          >
                            <div className="truncate text-[var(--text-secondary)]">{p.item.file.name}</div>
                            <div className="text-[10px] text-[var(--text-muted)]">
                              {formatBytes(p.item.file.size)}
                            </div>
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 max-w-[280px]">
                        <div
                          className={`truncate font-medium ${
                            p.conflict
                              ? 'text-amber-400'
                              : p.changed
                              ? 'text-emerald-400'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {p.finalName}
                        </div>
                        {p.conflict && (
                          <div className="text-[10px] text-amber-400">
                            ชื่อซ้ำ (ตอน Export จะเติม _1 อัตโนมัติ)
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => saveAs(p.item.file, p.finalName)}
                            title="ดาวน์โหลดไฟล์นี้"
                            className="p-1 rounded hover:text-sky-400"
                          >
                            <Download size={13} />
                          </button>
                          <button
                            onClick={() => moveItem(idx, -1)}
                            disabled={idx === 0}
                            className="p-1 rounded hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                          >
                            <ArrowUp size={13} />
                          </button>
                          <button
                            onClick={() => moveItem(idx, 1)}
                            disabled={idx === previews.length - 1}
                            className="p-1 rounded hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                          >
                            <ArrowDown size={13} />
                          </button>
                          <button
                            onClick={() => setItems((prev) => prev.filter((x) => x.id !== p.id))}
                            className="p-1 rounded hover:text-red-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
