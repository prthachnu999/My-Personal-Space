import React, { useEffect, useState } from 'react';
import {
  Workflow,
  Play,
  Download,
  FolderOutput,
  Trash2,
  ArrowRight,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { StudioSelect } from '../../components/StudioSelect';
import { formatBytes, getBaseName, loadImageFromBlob, todayStamp } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';
import { DEFAULT_WM_SETTINGS, renderWatermarkCanvas } from '../watermark/watermarkEngine';

interface PipeConfig {
  resizeEnabled: boolean;
  maxWidth: number;
  wmEnabled: boolean;
  wmText: string;
  wmTiled: boolean;
  compressFormat: 'image/webp' | 'image/jpeg';
  quality: number;
  renamePrefix: string;
  useDate: boolean;
}

const PRESETS: { id: string; name: string; desc: string; cfg: PipeConfig }[] = [
  {
    id: 'social',
    name: 'ลงงานเพจ Social (แนะนำ)',
    desc: 'ย่อ 1920px → ใส่ลายน้ำ → WebP 82% → เปลี่ยนชื่อตามวันที่',
    cfg: {
      resizeEnabled: true,
      maxWidth: 1920,
      wmEnabled: true,
      wmText: '© Porathat_012',
      wmTiled: false,
      compressFormat: 'image/webp',
      quality: 82,
      renamePrefix: 'post_',
      useDate: true,
    },
  },
  {
    id: 'anti_ai',
    name: 'ปกป้องงานอาร์ต (Anti-AI)',
    desc: 'คงขนาดเดิม → ลายน้ำตาราง Anti-AI → JPG 88% → รันเลขลำดับ',
    cfg: {
      resizeEnabled: false,
      maxWidth: 1920,
      wmEnabled: true,
      wmText: 'DO NOT TRAIN AI • {{date}}',
      wmTiled: true,
      compressFormat: 'image/jpeg',
      quality: 88,
      renamePrefix: 'art_',
      useDate: false,
    },
  },
  {
    id: 'web_fast',
    name: 'Web Optimize ไวสุด',
    desc: 'ย่อ 1280px → ไม่ใส่ลายน้ำ → WebP 72% → ชื่อสั้นสะอาด',
    cfg: {
      resizeEnabled: true,
      maxWidth: 1280,
      wmEnabled: false,
      wmText: '',
      wmTiled: false,
      compressFormat: 'image/webp',
      quality: 72,
      renamePrefix: 'web_',
      useDate: false,
    },
  },
];

export const PipelineModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask } = useApp();
  const [files, setFiles] = useState<File[]>([]);
  const [cfg, setCfg] = useState<PipeConfig>(PRESETS[0].cfg);
  const [results, setResults] = useState<{ name: string; blob: Blob; origSize: number }[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const incoming = consumeHandoff('pipeline');
    if (incoming?.length) {
      const valid = incoming.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name));
      const dropped = incoming.length - valid.length;
      if (valid.length) setFiles((prev) => [...prev, ...valid]);
      if (dropped > 0) {
        notify(`Pipeline รองรับเฉพาะไฟล์รูปภาพ — ข้ามไฟล์อื่น ${dropped} รายการ`, 'warning');
      }
    }
  }, [consumeHandoff, notify]);

  const runPipeline = async () => {
    if (!files.length) return;
    setBusy(true);
    const taskId = startTask('กำลังรัน Workflow Pipeline', 'pipeline');
    const out: { name: string; blob: Blob; origSize: number }[] = [];
    let failedCount = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        updateTask(taskId, {
          progress: Math.round((i / files.length) * 100),
          detail: `${i + 1}/${files.length}: ${f.name}`,
        });

        try {
          const img = await loadImageFromBlob(f);
          let w = img.naturalWidth;
          let h = img.naturalHeight;
          const maxEdge = Math.max(64, Math.min(8192, Number(cfg.maxWidth) || 1920));
          const longEdge = Math.max(w, h);
          if (cfg.resizeEnabled && longEdge > maxEdge) {
            const scale = maxEdge / longEdge;
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
          }

          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          const ctx = c.getContext('2d')!;
          if (cfg.compressFormat === 'image/jpeg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
          }
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);

          if (cfg.wmEnabled) {
            const tmpPng = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'));
            if (!tmpPng) throw new Error('Canvas encode failed');
            const resizedImg = await loadImageFromBlob(tmpPng);
            renderWatermarkCanvas(c, resizedImg, f.name, {
              ...DEFAULT_WM_SETTINGS,
              text: cfg.wmText,
              position: cfg.wmTiled ? 'tiled' : 'br',
              rotation: cfg.wmTiled ? 330 : 0,
              opacity: cfg.wmTiled ? 32 : 60,
            });
          }

          const blob = await new Promise<Blob | null>((res) =>
            c.toBlob(res, cfg.compressFormat, cfg.quality / 100)
          );
          c.width = 0;
          c.height = 0;
          if (!blob) throw new Error('Canvas output null');
          const ext = cfg.compressFormat === 'image/webp' ? 'webp' : 'jpg';
          const num = String(i + 1).padStart(3, '0');
          const datePart = cfg.useDate ? `${todayStamp()}_` : '';
          const name = `${cfg.renamePrefix}${datePart}${num}_${getBaseName(f.name).slice(0, 20)}.${ext}`;
          out.push({ name, blob, origSize: f.size });
        } catch {
          failedCount++;
        }
      }

      setResults(out);
      if (out.length === 0) {
        finishTask(taskId, 'error', 'ไม่สามารถประมวลผลไฟล์ที่เลือกได้');
        notify('รัน Pipeline ไม่สำเร็จ (ไฟล์รูปอาจเสียหรือไม่รองรับ)', 'error');
      } else {
        const suffix = failedCount > 0 ? ` (ข้าม ${failedCount} ไฟล์เสีย)` : '';
        finishTask(taskId, 'done', `รันสูตรสำเร็จ ${out.length} ไฟล์${suffix}`);
        notify(`Workflow Pipeline เสร็จสมบูรณ์ ${out.length} ไฟล์${suffix}`, failedCount > 0 ? 'warning' : 'success');
      }
    } finally {
      setBusy(false);
    }
  };

  const totalOrig = results.reduce((a, b) => a + b.origSize, 0);
  const totalOut = results.reduce((a, b) => a + b.blob.size, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <Workflow size={20} className="text-amber-400" />
            Workflow Pipeline
            <span className="text-xs font-normal text-[var(--text-muted)]">
              Multi-Step Automation Studio
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            ต่อขั้นตอน ย่อขนาด → ใส่ลายน้ำ → บีบอัด → เปลี่ยนชื่อ รวดเดียวจบในคลิกเดียว
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {supportsDirectoryPicker() && results.length > 0 && (
            <button
              onClick={() =>
                exportToFolder(results.map((r) => ({ name: r.name, blob: r.blob })))
                  .then((ok) => {
                    if (ok) notify('บันทึกลงโฟลเดอร์แล้ว', 'success');
                  })
                  .catch((err) => {
                    if ((err as { name?: string })?.name !== 'AbortError') {
                      notify('ไม่สามารถบันทึกลงโฟลเดอร์ได้', 'error');
                    }
                  })
              }
              className="studio-btn text-xs"
            >
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          {results.length > 0 && (
            <button
              onClick={() =>
                exportAsZip(
                  results.map((r) => ({ name: r.name, blob: r.blob })),
                  `Pipeline_${todayStamp()}.zip`,
                  6
                ).catch(() => notify('ไม่สามารถสร้างไฟล์ ZIP ได้', 'error'))
              }
              className="studio-btn studio-btn-primary text-xs"
            >
              <Download size={14} /> ดาวน์โหลด ZIP ({results.length})
            </button>
          )}
        </div>
      </div>

      {/* Recipe Presets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => {
              setCfg(p.cfg);
              notify(`เลือกสูตร "${p.name}" แล้ว`, 'info');
            }}
            className="studio-panel p-4 text-left hover:border-amber-400/60 transition"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-400 mb-1">
              <Sparkles size={13} /> {p.name}
            </div>
            <p className="text-xs text-[var(--text-secondary)]">{p.desc}</p>
          </button>
        ))}
      </div>

      {/* Visual Step Chain */}
      <div className="studio-panel p-5 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-stretch">
          {/* Step 1: Resize */}
          <div className="studio-elevated p-3.5 space-y-2">
            <label className="flex items-center justify-between text-xs font-semibold">
              <span>1. ย่อขนาด (Resize)</span>
              <input
                type="checkbox"
                checked={cfg.resizeEnabled}
                onChange={(e) => setCfg({ ...cfg, resizeEnabled: e.target.checked })}
              />
            </label>
            <input
              type="number"
              disabled={!cfg.resizeEnabled}
              value={cfg.maxWidth}
              onChange={(e) => setCfg({ ...cfg, maxWidth: Number(e.target.value) || 1920 })}
              className="studio-input text-xs font-mono-code"
              placeholder="Max Width px"
            />
          </div>

          {/* Step 2: Watermark */}
          <div className="studio-elevated p-3.5 space-y-2">
            <label className="flex items-center justify-between text-xs font-semibold">
              <span>2. ลายน้ำ (Watermark)</span>
              <input
                type="checkbox"
                checked={cfg.wmEnabled}
                onChange={(e) => setCfg({ ...cfg, wmEnabled: e.target.checked })}
              />
            </label>
            <input
              type="text"
              disabled={!cfg.wmEnabled}
              value={cfg.wmText}
              onChange={(e) => setCfg({ ...cfg, wmText: e.target.value })}
              className="studio-input text-xs"
              placeholder="ข้อความลายน้ำ"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <input
                type="checkbox"
                disabled={!cfg.wmEnabled}
                checked={cfg.wmTiled}
                onChange={(e) => setCfg({ ...cfg, wmTiled: e.target.checked })}
              />
              โหมดตาราง Anti-AI
            </label>
          </div>

          {/* Step 3: Compress */}
          <div className="studio-elevated p-3.5 space-y-2">
            <div className="text-xs font-semibold">3. บีบอัด (Compress)</div>
            <StudioSelect
              value={cfg.compressFormat}
              onChange={(v) =>
                setCfg({ ...cfg, compressFormat: v as PipeConfig['compressFormat'] })
              }
              compact
              options={[
                { value: 'image/webp', label: 'WebP (แนะนำ)' },
                { value: 'image/jpeg', label: 'JPEG' },
              ]}
            />
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>คุณภาพ {cfg.quality}%</span>
              <input
                type="range"
                min={30}
                max={95}
                value={cfg.quality}
                onChange={(e) => setCfg({ ...cfg, quality: Number(e.target.value) })}
                className="!w-24"
              />
            </div>
          </div>

          {/* Step 4: Rename */}
          <div className="studio-elevated p-3.5 space-y-2">
            <div className="text-xs font-semibold">4. ตั้งชื่อ (Rename)</div>
            <input
              type="text"
              value={cfg.renamePrefix}
              onChange={(e) => setCfg({ ...cfg, renamePrefix: e.target.value })}
              className="studio-input text-xs"
              placeholder="Prefix เช่น post_"
            />
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <input
                type="checkbox"
                checked={cfg.useDate}
                onChange={(e) => setCfg({ ...cfg, useDate: e.target.checked })}
              />
              แทรกวันที่ ({todayStamp()})
            </label>
          </div>
        </div>

        <DropZone
          onFiles={(list) => {
            const imgs = list.filter((f) => f.type.startsWith('image/'));
            setFiles((prev) => [...prev, ...imgs]);
            setResults([]);
          }}
          accept="image/*"
          compact
          accentColor="#eab308"
          title={`ลากรูปภาพเข้า Pipeline (ถืออยู่ ${files.length} รูป)`}
          subtitle="ระบบจะรันทั้ง 4 ขั้นตอนต่อเนื่องให้ทันที"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[var(--text-secondary)] flex items-center gap-2">
            <span>ขั้นตอน:</span>
            <span className="font-mono-code text-amber-400 flex items-center gap-1">
              {cfg.resizeEnabled ? `Resize(${cfg.maxWidth}px)` : 'Original'} <ArrowRight size={12} />
              {cfg.wmEnabled ? 'Watermark' : 'No WM'} <ArrowRight size={12} />
              {cfg.compressFormat === 'image/webp' ? 'WebP' : 'JPG'}({cfg.quality}%) <ArrowRight size={12} />
              Rename
            </span>
          </div>

          <div className="flex gap-2">
            {files.length > 0 && (
              <button
                onClick={() => {
                  setFiles([]);
                  setResults([]);
                }}
                className="studio-btn text-xs hover:!text-red-400"
              >
                <Trash2 size={13} /> ล้าง
              </button>
            )}
            <button
              onClick={runPipeline}
              disabled={!files.length || busy}
              className="studio-btn studio-btn-primary text-xs"
            >
              <Play size={14} /> {busy ? 'กำลังรันสูตร...' : `รัน Pipeline (${files.length} รูป)`}
            </button>
          </div>
        </div>

        {results.length > 0 && (
          <div className="studio-elevated p-4 border-l-4 border-l-emerald-400 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 size={20} className="text-emerald-400" />
              <div className="text-xs">
                <div className="font-semibold">
                  เสร็จสมบูรณ์ {results.length} ไฟล์ ({formatBytes(totalOrig)} → {formatBytes(totalOut)})
                </div>
                <div className="text-[var(--text-muted)]">
                  พร้อมดาวน์โหลดเป็น ZIP หรือบันทึกลงโฟลเดอร์ด้านบนขวา
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
