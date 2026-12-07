import React, { useEffect, useState } from 'react';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import PptxGenJS from 'pptxgenjs';
import { Document, ImageRun, Packer, Paragraph } from 'docx';
import {
  Layers,
  Play,
  Download,
  FolderOutput,
  Trash2,
  ShieldCheck,
  ArrowUp,
  ArrowDown,
  ZoomIn,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SendToMenu } from '../../components/SendToMenu';
import { formatBytes, getBaseName, loadImageFromBlob, todayStamp, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';

interface EluItem {
  id: string;
  name: string;
  sourceTag: string;
  file: File;
  thumbUrl: string;
  width: number;
  height: number;
}

interface OutEntry {
  name: string;
  blob: Blob;
}

export const ConverterModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask, setLightbox } = useApp();

  const [items, setItems] = useState<EluItem[]>([]);
  const [sortBy, setSortBy] = useState('import');
  const [outputs, setOutputs] = useState<OutEntry[]>([]);
  const [prefix, setPrefix] = useState('');
  const [format, setFormat] = useState<
    'jpeg' | 'png' | 'webp' | 'avif' | 'favicon' | 'pdf' | 'docx' | 'pptx' | 'base64'
  >('webp');
  const [bgColor, setBgColor] = useState('#ffffff');
  const [quality, setQuality] = useState(90);
  const [resize, setResize] = useState<'none' | 'hd' | 'fhd' | 'scale50'>('none');
  const [filter, setFilter] = useState<'none' | 'grayscale' | 'sepia' | 'invert' | 'contrast'>('none');
  const [mergePdf, setMergePdf] = useState(true);
  const [busy, setBusy] = useState(false);

  const pushImageFile = async (file: File, sourceTag: string): Promise<EluItem | null> => {
    try {
      const img = await loadImageFromBlob(file);
      return {
        id: uid('elu'),
        name: file.name,
        sourceTag,
        file,
        thumbUrl: URL.createObjectURL(file),
        width: img.naturalWidth,
        height: img.naturalHeight,
      };
    } catch {
      return null;
    }
  };

  const handleFiles = async (files: File[]) => {
    const taskId = startTask('กำลังนำเข้าและแยกไฟล์', 'converter');
    const added: EluItem[] = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const lower = f.name.toLowerCase();
      updateTask(taskId, {
        progress: Math.round((i / files.length) * 100),
        detail: f.name,
      });

      if (lower.endsWith('.zip') || lower.endsWith('.docx') || lower.endsWith('.pptx') || lower.endsWith('.xlsx')) {
        try {
          const zip = await JSZip.loadAsync(f);
          const tag = lower.endsWith('.zip') ? 'ZIP' : 'OFFICE';
          for (const [path, entry] of Object.entries(zip.files)) {
            if (entry.dir) continue;
            if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(path)) {
              const blob = await entry.async('blob');
              const base = path.split('/').pop() || 'extracted.png';
              const item = await pushImageFile(new File([blob], base, { type: blob.type || 'image/png' }), tag);
              if (item) added.push(item);
            }
          }
        } catch {
          notify(`แตกไฟล์ ${f.name} ไม่สำเร็จ`, 'warning');
        }
      } else if (lower.endsWith('.heic') || lower.endsWith('.heif')) {
        try {
          const heic2any = (await import('heic2any')).default;
          const converted = await heic2any({ blob: f, toType: 'image/jpeg', quality: 0.92 });
          const blob = Array.isArray(converted) ? converted[0] : converted;
          const item = await pushImageFile(
            new File([blob], f.name.replace(/\.heic$/i, '.jpg'), { type: 'image/jpeg' }),
            'HEIC'
          );
          if (item) added.push(item);
        } catch {
          notify(`แปลงไฟล์ HEIC ${f.name} ไม่สำเร็จ`, 'warning');
        }
      } else if (lower.endsWith('.pdf')) {
        try {
          const pdfjs = await import('pdfjs-dist');
          pdfjs.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
          const pdf = await pdfjs.getDocument({ data: await f.arrayBuffer() }).promise;
          for (let p = 1; p <= pdf.numPages; p++) {
            const page = await pdf.getPage(p);
            const vp = page.getViewport({ scale: 1.8 });
            const c = document.createElement('canvas');
            c.width = vp.width;
            c.height = vp.height;
            const ctx = c.getContext('2d')!;
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.92));
            if (blob) {
              const item = await pushImageFile(
                new File([blob], `${getBaseName(f.name)}_p${String(p).padStart(2, '0')}.jpg`, {
                  type: 'image/jpeg',
                }),
                'PDF'
              );
              if (item) added.push(item);
            }
          }
        } catch {
          notify(`แยกหน้า PDF ${f.name} ไม่สำเร็จ`, 'warning');
        }
      } else if (f.type.startsWith('image/')) {
        const item = await pushImageFile(f, 'IMG');
        if (item) added.push(item);
      }
    }

    if (added.length) {
      setItems((prev) => [...prev, ...added]);
      setOutputs([]);
      finishTask(taskId, 'done', `นำเข้า ${added.length} รายการ`);
      notify(`นำเข้าและแยกได้ ${added.length} รูปภาพ (ลบ EXIF อัตโนมัติตอนแปลง)`, 'success');
    } else {
      finishTask(taskId, 'error', 'ไม่พบภาพที่รองรับ');
    }
  };

  useEffect(() => {
    const incoming = consumeHandoff('converter');
    if (incoming?.length) handleFiles(incoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeHandoff]);

  const renderProcessedCanvas = async (item: EluItem): Promise<HTMLCanvasElement> => {
    const img = await loadImageFromBlob(item.file);
    let w = img.naturalWidth;
    let h = img.naturalHeight;

    if (resize === 'hd' && w > 1280) {
      h = Math.round((h * 1280) / w);
      w = 1280;
    } else if (resize === 'fhd' && w > 1920) {
      h = Math.round((h * 1920) / w);
      w = 1920;
    } else if (resize === 'scale50') {
      w = Math.max(1, Math.round(w * 0.5));
      h = Math.max(1, Math.round(h * 0.5));
    }

    if (format === 'favicon') {
      w = 64;
      h = 64;
    }

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;

    if (format === 'jpeg' || format === 'pdf') {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, w, h);
    }

    if (filter === 'grayscale') ctx.filter = 'grayscale(100%)';
    else if (filter === 'sepia') ctx.filter = 'sepia(100%)';
    else if (filter === 'invert') ctx.filter = 'invert(100%)';
    else if (filter === 'contrast') ctx.filter = 'contrast(130%) saturate(115%)';

    ctx.drawImage(img, 0, 0, w, h);
    return c;
  };

  const processAll = async () => {
    if (!items.length) return;
    setBusy(true);
    const taskId = startTask(`กำลังแปลงไฟล์เป็น ${format.toUpperCase()}`, 'converter');
    const results: OutEntry[] = [];
    const q = quality / 100;

    try {
      if (format === 'pdf' && mergePdf) {
        const pdf = new jsPDF({ unit: 'px', compress: true });
        for (let i = 0; i < items.length; i++) {
          const c = await renderProcessedCanvas(items[i]);
          const dataUrl = c.toDataURL('image/jpeg', q);
          if (i > 0) pdf.addPage([c.width, c.height], c.width > c.height ? 'l' : 'p');
          else {
            pdf.deletePage(1);
            pdf.addPage([c.width, c.height], c.width > c.height ? 'l' : 'p');
          }
          pdf.addImage(dataUrl, 'JPEG', 0, 0, c.width, c.height);
          updateTask(taskId, { progress: Math.round(((i + 1) / items.length) * 95) });
        }
        results.push({ name: `${prefix || 'Elucidator_'}${todayStamp()}.pdf`, blob: pdf.output('blob') });
      } else if (format === 'pptx') {
        const pptx = new PptxGenJS();
        pptx.layout = 'LAYOUT_16x9';
        for (let i = 0; i < items.length; i++) {
          const c = await renderProcessedCanvas(items[i]);
          const slide = pptx.addSlide();
          slide.addImage({ data: c.toDataURL('image/jpeg', q), x: 0.2, y: 0.2, w: 9.6, h: 5.2, sizing: { type: 'contain', w: 9.6, h: 5.2 } });
          updateTask(taskId, { progress: Math.round(((i + 1) / items.length) * 90) });
        }
        const blob = (await pptx.write({ outputType: 'blob' })) as Blob;
        results.push({ name: `${prefix || 'Slides_'}${todayStamp()}.pptx`, blob });
      } else if (format === 'docx') {
        const children: Paragraph[] = [];
        for (let i = 0; i < items.length; i++) {
          const c = await renderProcessedCanvas(items[i]);
          const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', q));
          const buf = new Uint8Array(await blob.arrayBuffer());
          const maxW = 560;
          const ratio = c.height / (c.width || 1);
          children.push(
            new Paragraph({
              children: [
                new ImageRun({
                  data: buf,
                  transformation: { width: maxW, height: Math.round(maxW * ratio) },
                }),
              ],
            })
          );
          updateTask(taskId, { progress: Math.round(((i + 1) / items.length) * 90) });
        }
        const doc = new Document({ sections: [{ children }] });
        const blob = await Packer.toBlob(doc);
        results.push({ name: `${prefix || 'Document_'}${todayStamp()}.docx`, blob });
      } else {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const c = await renderProcessedCanvas(item);
          const base = `${prefix}${getBaseName(item.name)}`;

          if (format === 'base64') {
            const txt = c.toDataURL('image/webp', q);
            results.push({ name: `${base}.txt`, blob: new Blob([txt], { type: 'text/plain' }) });
          } else if (format === 'pdf') {
            const pdf = new jsPDF({ unit: 'px', format: [c.width, c.height], orientation: c.width > c.height ? 'l' : 'p' });
            pdf.addImage(c.toDataURL('image/jpeg', q), 'JPEG', 0, 0, c.width, c.height);
            results.push({ name: `${base}.pdf`, blob: pdf.output('blob') });
          } else {
            const mime =
              format === 'jpeg'
                ? 'image/jpeg'
                : format === 'png' || format === 'favicon'
                ? 'image/png'
                : format === 'avif'
                ? 'image/avif'
                : 'image/webp';
            const ext = format === 'jpeg' ? 'jpg' : format === 'favicon' ? 'ico' : format;
            let blob = await new Promise<Blob | null>((res) => c.toBlob(res, mime, q));
            if (!blob) blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/webp', q));
            results.push({ name: `${base}.${ext}`, blob });
          }
          updateTask(taskId, { progress: Math.round(((i + 1) / items.length) * 100) });
        }
      }

      setOutputs(results);
      finishTask(taskId, 'done', `แปลงเสร็จ ${results.length} ไฟล์`);
      notify(`แปลงไฟล์เสร็จสิ้น ${results.length} ไฟล์`, 'success');
    } catch (e) {
      finishTask(taskId, 'error', (e as Error).message);
      notify('เกิดข้อผิดพลาดในการแปลงไฟล์', 'error');
    } finally {
      setBusy(false);
    }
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

  const applySort = (mode: string) => {
    setSortBy(mode);
    setItems((prev) => {
      const copy = [...prev];
      if (mode === 'name_asc')
        copy.sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true, sensitivity: 'base' }));
      else if (mode === 'name_desc')
        copy.sort((a, b) => b.name.localeCompare(a.name, 'th', { numeric: true, sensitivity: 'base' }));
      else if (mode === 'size_asc') copy.sort((a, b) => a.file.size - b.file.size);
      else if (mode === 'size_desc') copy.sort((a, b) => b.file.size - a.file.size);
      else if (mode === 'reverse') copy.reverse();
      return copy;
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <Layers size={20} className="text-purple-400" />
            Elucidator
            <span className="text-xs font-normal text-[var(--text-muted)]">
              Universal Converter & Extractor
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            แตกภาพจาก ZIP / PDF / HEIC / Office และแปลงเป็น JPG, PNG, WebP, AVIF, ICO, PDF, DOCX, PPTX พร้อมลบ EXIF
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SendToMenu
            currentModule="converter"
            getFiles={() =>
              outputs.map((o) => new File([o.blob], o.name, { type: o.blob.type }))
            }
            disabled={!outputs.length}
          />
          {supportsDirectoryPicker() && outputs.length > 0 && (
            <button
              onClick={() => exportToFolder(outputs).then(() => notify('บันทึกลงโฟลเดอร์แล้ว', 'success'))}
              className="studio-btn text-xs"
            >
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          {outputs.length > 0 && (
            <button
              onClick={() => exportAsZip(outputs, `Elucidator_${todayStamp()}.zip`)}
              className="studio-btn studio-btn-primary text-xs"
            >
              <Download size={14} /> ดาวน์โหลดผลลัพธ์ ({outputs.length})
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Controls */}
        <div className="lg:col-span-4 studio-panel p-4 space-y-4">
          <DropZone
            onFiles={handleFiles}
            accept="image/*,.zip,.heic,.heif,.pdf,.docx,.pptx,.xlsx"
            compact
            accentColor="#a855f7"
            title="ลากไฟล์มาวางเพื่อแปลงหรือแตกไฟล์"
            subtitle="IMG, HEIC, PDF, ZIP, DOCX, PPTX, XLSX"
          />

          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                สกุลไฟล์เป้าหมาย (Output Format)
              </label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as typeof format)}
                className="studio-input"
              >
                <option value="webp">WebP (แนะนำ — เล็กและชัด)</option>
                <option value="jpeg">JPG / JPEG</option>
                <option value="png">PNG (โปร่งใส)</option>
                <option value="avif">AVIF (Next-Gen ขนาดเล็กสุด)</option>
                <option value="favicon">Favicon (.ico 64×64)</option>
                <option value="pdf">PDF Document</option>
                <option value="docx">Word Document (.docx)</option>
                <option value="pptx">PowerPoint (.pptx)</option>
                <option value="base64">Base64 Text (.txt)</option>
              </select>
            </div>

            {format === 'pdf' && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={mergePdf}
                  onChange={(e) => setMergePdf(e.target.checked)}
                />
                รวมทุกรูปเป็นไฟล์ PDF เดียวกัน
              </label>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                  คำนำหน้าชื่อ (Prefix)
                </label>
                <input
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="เช่น out_"
                  className="studio-input"
                />
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                  พื้นหลัง (JPG/PDF)
                </label>
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  className="w-full h-9 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] p-1"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                  คุณภาพ ({quality}%)
                </label>
                <input
                  type="range"
                  min={15}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                  ปรับขนาด (Resize)
                </label>
                <select
                  value={resize}
                  onChange={(e) => setResize(e.target.value as typeof resize)}
                  className="studio-input"
                >
                  <option value="none">ขนาดเดิม</option>
                  <option value="fhd">Full HD (1920px)</option>
                  <option value="hd">HD (1280px)</option>
                  <option value="scale50">ย่อลง 50%</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                ฟิลเตอร์ภาพ (Visual FX)
              </label>
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as typeof filter)}
                className="studio-input"
              >
                <option value="none">ปกติ</option>
                <option value="grayscale">ขาวดำ (Noir)</option>
                <option value="sepia">ย้อนยุค (Sepia)</option>
                <option value="invert">กลับสี (Invert)</option>
                <option value="contrast">เร่งความสดใส (Vivid)</option>
              </select>
            </div>

            <button
              onClick={processAll}
              disabled={!items.length || busy}
              className="studio-btn studio-btn-primary w-full py-2.5 text-xs"
            >
              <Play size={14} /> {busy ? 'กำลังแปลงไฟล์...' : `เริ่มแปลงไฟล์ทั้งหมด (${items.length})`}
            </button>
          </div>
        </div>

        {/* Right Queue */}
        <div className="lg:col-span-8 studio-panel overflow-hidden min-h-[500px] flex flex-col">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold">Workspace ({items.length} รายการ)</span>
              <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400">
                <ShieldCheck size={12} /> Auto EXIF Strip
              </span>
            </div>
            <div className="flex items-center gap-2">
              {items.length > 1 && (
                <select
                  value={sortBy}
                  onChange={(e) => applySort(e.target.value)}
                  className="studio-input !w-auto !py-1 text-xs"
                  title="เรียงลำดับรายการ"
                >
                  <option value="import">เรียงตามที่นำเข้า</option>
                  <option value="name_asc">ชื่อ A → Z (1, 2, 10)</option>
                  <option value="name_desc">ชื่อ Z → A</option>
                  <option value="size_asc">ขนาด เล็ก → ใหญ่</option>
                  <option value="size_desc">ขนาด ใหญ่ → เล็ก</option>
                  <option value="reverse">กลับลำดับ (Reverse)</option>
                </select>
              )}
              {items.length > 0 && (
                <button
                  onClick={() => {
                    setItems([]);
                    setOutputs([]);
                  }}
                  className="studio-btn !py-1 !px-2.5 text-xs hover:!text-red-400"
                >
                  <Trash2 size={13} /> ล้าง
                </button>
              )}
            </div>
          </div>

          <div className="p-4 space-y-2 flex-1 overflow-y-auto">
            {items.length === 0 ? (
              <div className="h-[380px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center">
                <Layers size={38} className="mb-3 opacity-30" />
                <p className="text-sm font-medium text-[var(--text-secondary)]">รอไฟล์สำหรับแปลงหรือแยก</p>
                <p className="text-xs mt-1">รองรับการแตกภาพจาก ZIP, PDF, HEIC และเอกสาร Office อัตโนมัติ</p>
              </div>
            ) : (
              items.map((item, idx) => (
                <div
                  key={item.id}
                  className="studio-elevated p-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({ url: item.thumbUrl, title: item.name, kind: 'image' })
                      }
                      title="คลิกเพื่อขยายดูภาพเต็มจอ"
                      className="relative group w-12 h-12 rounded-lg overflow-hidden border border-[var(--border-subtle)] hover:border-purple-400 shrink-0 cursor-zoom-in"
                    >
                      <img src={item.thumbUrl} alt="" className="w-full h-full object-cover" />
                      <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
                        <ZoomIn size={15} />
                      </span>
                    </button>
                    <div className="min-w-0">
                      <div className="text-xs font-medium truncate flex items-center gap-2">
                        <span className="truncate">{item.name}</span>
                        <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 shrink-0">
                          {item.sourceTag}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono-code text-[var(--text-muted)] mt-0.5">
                        {item.width} × {item.height} • {formatBytes(item.file.size)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => moveItem(idx, -1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      onClick={() => moveItem(idx, 1)}
                      disabled={idx === items.length - 1}
                      className="p-1.5 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                      className="p-1.5 rounded hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
