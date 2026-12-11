import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import PptxGenJS from 'pptxgenjs';
import { Document, ImageRun, Packer, Paragraph } from 'docx';
import { saveAs } from 'file-saver';
import {
  Layers,
  Minimize2,
  Play,
  Square,
  Download,
  FolderOutput,
  Trash2,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  ZoomIn,
  Film,
  Music,
  FileIcon,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SplitCompare } from '../../components/SplitCompare';
import { SendToMenu } from '../../components/SendToMenu';
import { StudioSelect } from '../../components/StudioSelect';
import { SlidingTabs } from '../../components/SlidingTabs';
import { formatBytes, getBaseName, loadImageFromBlob, todayStamp, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';
import {
  AudioConvertFormat,
  compressAudioBlob,
  compressVideoBlob,
  convertMediaWithFfmpeg,
  isAudioFile,
  isVideoFile,
  VideoConvertFormat,
} from '../../utils/videoCompress';

interface MediaQueueItem {
  id: string;
  name: string;
  file: File;
  kind: 'image' | 'video' | 'audio' | 'other';
  sourceTag: string;
  origUrl?: string;
  width?: number;
  height?: number;
  duration?: number;
  durationLoading?: boolean;
  // Compress output per item
  outBlob?: Blob;
  outName?: string;
  outUrl?: string;
  status: 'idle' | 'working' | 'done' | 'error';
  progress?: number;
  statusMsg?: string;
}

interface OutEntry {
  name: string;
  blob: Blob;
}

type ForgeTab = 'convert' | 'compress';
type PresetId = 'max' | 'balanced' | 'high' | 'target';

function readMediaDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const media = document.createElement(isVideoFile(file) ? 'video' : 'audio');
    const url = URL.createObjectURL(file);
    let settled = false;
    const finish = (duration: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      media.removeAttribute('src');
      media.load();
      URL.revokeObjectURL(url);
      resolve(duration);
    };
    const timeout = window.setTimeout(() => finish(null), 10000);
    media.preload = 'metadata';
    media.onloadedmetadata = () =>
      finish(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : null);
    media.onerror = () => finish(null);
    media.src = url;
  });
}

async function compressImageBlob(
  file: File,
  qualityPct: number,
  resizeMode: string,
  outMime: string,
  targetKb?: number
): Promise<{ blob: Blob; ext: string }> {
  const img = await loadImageFromBlob(file);
  let w = img.naturalWidth;
  let h = img.naturalHeight;

  if (resizeMode === '0.75') {
    w = Math.round(w * 0.75);
    h = Math.round(h * 0.75);
  } else if (resizeMode === '0.5') {
    w = Math.round(w * 0.5);
    h = Math.round(h * 0.5);
  } else if (resizeMode === 'fhd' && w > 1920) {
    h = Math.round((h * 1920) / w);
    w = 1920;
  } else if (resizeMode === 'hd' && w > 1280) {
    h = Math.round((h * 1280) / w);
    w = 1280;
  } else if (resizeMode === 'web' && w > 800) {
    h = Math.round((h * 800) / w);
    w = 800;
  }

  const c = document.createElement('canvas');
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);

  const mime =
    outMime === 'original'
      ? file.type || 'image/jpeg'
      : outMime === 'auto'
      ? 'image/webp'
      : outMime === 'pdf' || outMime === 'docx' || outMime === 'pptx'
      ? 'image/jpeg'
      : outMime;
  const ext = mime.includes('webp')
    ? 'webp'
    : mime.includes('png')
    ? 'png'
    : mime.includes('avif')
    ? 'avif'
    : 'jpg';

  const encode = (q: number) =>
    new Promise<Blob>((res) => c.toBlob((b) => res(b || file), mime, q));

  if (targetKb && targetKb > 0) {
    let lo = 0.1;
    let hi = 0.95;
    let best = await encode(0.1);
    for (let step = 0; step < 6; step++) {
      const mid = (lo + hi) / 2;
      const candidate = await encode(mid);
      if (candidate.size <= targetKb * 1024) {
        best = candidate;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return { blob: best, ext };
  }

  return { blob: await encode(qualityPct / 100), ext };
}

export const MediaForgeModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask, setLightbox } = useApp();

  const [tab, setTab] = useState<ForgeTab>('convert');
  const [items, setItems] = useState<MediaQueueItem[]>([]);
  const [imageEstimates, setImageEstimates] = useState<Record<string, { size?: number; loading: boolean; error?: boolean }>>({});
  const [sortBy, setSortBy] = useState('import');
  const [busyMode, setBusyMode] = useState<'idle' | 'convert' | 'compress'>('idle');
  const busy = busyMode !== 'idle';

  // Convert settings
  const [convOutputs, setConvOutputs] = useState<OutEntry[]>([]);
  const [convFormat, setConvFormat] = useState<
    'webp' | 'jpeg' | 'png' | 'avif' | 'favicon' | 'pdf' | 'docx' | 'pptx' | 'base64'
  >('webp');
  const [convBg, setConvBg] = useState('#ffffff');
  const [convQuality, setConvQuality] = useState(90);
  const [convResize, setConvResize] = useState<'none' | 'hd' | 'fhd' | 'scale50'>('none');
  const [convFilter, setConvFilter] = useState<'none' | 'grayscale' | 'sepia' | 'invert' | 'contrast'>('none');
  const [mergePdf, setMergePdf] = useState(true);
  const [prefix, setPrefix] = useState('');
  const [vidConvFormat, setVidConvFormat] = useState<VideoConvertFormat>('mp4');
  const [vidConvHeight, setVidConvHeight] = useState(0);
  const [vidConvBitrate, setVidConvBitrate] = useState(1800000);
  const [audConvFormat, setAudConvFormat] = useState<AudioConvertFormat>('mp3');

  // Compress settings
  const [preset, setPreset] = useState<PresetId>('balanced');
  const [cmpQuality, setCmpQuality] = useState(75);
  const [cmpResize, setCmpResize] = useState('1');
  const [cmpFormat, setCmpFormat] = useState('auto');
  const [cmpBundleOutput, setCmpBundleOutput] = useState<OutEntry | null>(null);
  const [targetKb, setTargetKb] = useState(500);
  const [vidHeight, setVidHeight] = useState(720);
  const [vidBitrate, setVidBitrate] = useState(1200000);
  const [audCmpFormat, setAudCmpFormat] = useState<'mp3' | 'm4a' | 'ogg'>('mp3');
  const [audCmpBitrate, setAudCmpBitrate] = useState(128);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<'single' | 'all'>('single');
  const [syncPos, setSyncPos] = useState(50);
  const abortRef = useRef<AbortController | null>(null);

  const pushImageFile = async (file: File, sourceTag: string): Promise<MediaQueueItem | null> => {
    try {
      const img = await loadImageFromBlob(file);
      return {
        id: uid('mf'),
        name: file.name,
        file,
        kind: 'image',
        sourceTag,
        origUrl: URL.createObjectURL(file),
        width: img.naturalWidth,
        height: img.naturalHeight,
        status: 'idle',
      };
    } catch {
      return null;
    }
  };

  const handleFiles = async (files: File[]) => {
    const taskId = startTask('กำลังนำเข้าไฟล์เข้า Media Forge', 'media');
    const added: MediaQueueItem[] = [];
    let sawVideo = false;

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const lower = f.name.toLowerCase();
      updateTask(taskId, { progress: Math.round((i / files.length) * 100), detail: f.name });

      if (lower.endsWith('.zip') || lower.endsWith('.docx') || lower.endsWith('.pptx') || lower.endsWith('.xlsx')) {
        try {
          const zip = await JSZip.loadAsync(f);
          const tag = lower.endsWith('.zip') ? 'ZIP' : 'OFFICE';
          for (const [path, entry] of Object.entries(zip.files)) {
            if (entry.dir) continue;
            if (/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(path)) {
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
            new File([blob], f.name.replace(/\.(heic|heif)$/i, '.jpg'), { type: 'image/jpeg' }),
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
            await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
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
      } else if (isVideoFile(f)) {
        sawVideo = true;
        added.push({
          id: uid('mf'),
          name: f.name,
          file: f,
          kind: 'video',
          sourceTag: 'VIDEO',
          origUrl: URL.createObjectURL(f),
          durationLoading: true,
          status: 'idle',
        });
      } else if (isAudioFile(f)) {
        added.push({
          id: uid('mf'),
          name: f.name,
          file: f,
          kind: 'audio',
          sourceTag: 'AUDIO',
          origUrl: URL.createObjectURL(f),
          durationLoading: true,
          status: 'idle',
        });
      } else {
        added.push({
          id: uid('mf'),
          name: f.name,
          file: f,
          kind: 'other',
          sourceTag: 'FILE',
          status: 'idle',
        });
      }
    }

    if (added.length) {
      if (items.length === 0 && preset === 'target') {
        const firstMedia = added.find((item) => item.kind === 'audio' || item.kind === 'video');
        if (firstMedia) setTargetKb(Math.max(30, Math.round((firstMedia.file.size * 0.8) / 1024)));
      }
      setItems((prev) => [...prev, ...added]);
      added.filter((item) => item.kind === 'audio' || item.kind === 'video').forEach((item) => {
        void readMediaDuration(item.file).then((duration) => {
          setItems((prev) =>
            prev.map((current) =>
              current.id === item.id ? { ...current, duration: duration ?? undefined, durationLoading: false } : current
            )
          );
        });
      });
      setConvOutputs([]);
      if (sawVideo && tab !== 'convert') setTab('compress');
      finishTask(taskId, 'done', `นำเข้า ${added.length} รายการ`);
      notify(`นำเข้า ${added.length} รายการเข้า Media Forge แล้ว`, 'success');
    } else {
      finishTask(taskId, 'error', 'ไม่พบไฟล์ที่รองรับ');
    }
  };

  useEffect(() => {
    const incoming = consumeHandoff('media');
    if (incoming?.length) handleFiles(incoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeHandoff]);

  const applySort = (mode: string) => {
    setSortBy(mode);
    setItems((prev) => {
      const copy = [...prev];
      if (mode === 'name_asc')
        copy.sort((a, b) =>
          a.name.localeCompare(b.name, 'th', { numeric: true, sensitivity: 'base' })
        );
      else if (mode === 'name_desc')
        copy.sort((a, b) =>
          b.name.localeCompare(a.name, 'th', { numeric: true, sensitivity: 'base' })
        );
      else if (mode === 'size_asc') copy.sort((a, b) => a.file.size - b.file.size);
      else if (mode === 'size_desc') copy.sort((a, b) => b.file.size - a.file.size);
      else if (mode === 'reverse') copy.reverse();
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

  // --- CONVERT ENGINE ---
  const imageItems = items.filter((i) => i.kind === 'image');
  const imageEstimateItems = imageItems.filter((item) => item.status === 'idle' || item.status === 'error');
  const videoItems = items.filter((i) => i.kind === 'video');
  const audioItems = items.filter((i) => i.kind === 'audio');
  const convertibleCount = imageItems.length + videoItems.length + audioItems.length;
  const imageEstimateKey = imageEstimateItems.map((item) => item.id).join('|');

  useEffect(() => {
    if (tab !== 'compress' || busyMode !== 'idle' || imageEstimateItems.length === 0) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setImageEstimates((prev) => {
        const next = { ...prev };
        imageEstimateItems.forEach((item) => (next[item.id] = { loading: true }));
        return next;
      });
      for (const item of imageEstimateItems) {
        if (!active) break;
        try {
          const estimate = await compressImageBlob(
            item.file,
            cmpQuality,
            cmpResize,
            cmpFormat,
            preset === 'target' ? targetKb : undefined
          );
          if (!active) break;
          if (active) {
            setImageEstimates((prev) => ({ ...prev, [item.id]: { size: estimate.blob.size, loading: false } }));
          }
        } catch {
          if (active) setImageEstimates((prev) => ({ ...prev, [item.id]: { loading: false, error: true } }));
        }
      }
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // imageEstimateKey is a stable summary; settings changes rerun estimates without restarting on progress updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, busyMode, imageEstimateKey, cmpQuality, cmpResize, cmpFormat, preset, targetKb]);

  const renderConvertCanvas = async (item: MediaQueueItem): Promise<HTMLCanvasElement> => {
    const img = await loadImageFromBlob(item.file);
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (convResize === 'hd' && w > 1280) {
      h = Math.round((h * 1280) / w);
      w = 1280;
    } else if (convResize === 'fhd' && w > 1920) {
      h = Math.round((h * 1920) / w);
      w = 1920;
    } else if (convResize === 'scale50') {
      w = Math.max(1, Math.round(w * 0.5));
      h = Math.max(1, Math.round(h * 0.5));
    }
    if (convFormat === 'favicon') {
      w = 64;
      h = 64;
    }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    if (convFormat === 'jpeg' || convFormat === 'pdf') {
      ctx.fillStyle = convBg;
      ctx.fillRect(0, 0, w, h);
    }
    if (convFilter === 'grayscale') ctx.filter = 'grayscale(100%)';
    else if (convFilter === 'sepia') ctx.filter = 'sepia(100%)';
    else if (convFilter === 'invert') ctx.filter = 'invert(100%)';
    else if (convFilter === 'contrast') ctx.filter = 'contrast(130%) saturate(115%)';
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  };

  const runConvert = async () => {
    if (!convertibleCount) {
      notify('โหมดแปลงไฟล์ต้องการไฟล์รูปภาพ วิดีโอ เสียง หรือแตกจาก PDF/ZIP/HEIC', 'warning');
      return;
    }
    setBusyMode('convert');
    const controller = new AbortController();
    abortRef.current = controller;
    const taskId = startTask('กำลังแปลงไฟล์ในคิว', 'media');
    const results: OutEntry[] = [];
    const q = convQuality / 100;

    try {
      if (imageItems.length > 0) {
        if (convFormat === 'pdf' && mergePdf) {
          const pdf = new jsPDF({ unit: 'px', compress: true });
          for (let i = 0; i < imageItems.length; i++) {
            const c = await renderConvertCanvas(imageItems[i]);
            if (i === 0) pdf.deletePage(1);
            pdf.addPage([c.width, c.height], c.width > c.height ? 'l' : 'p');
            pdf.addImage(c.toDataURL('image/jpeg', q), 'JPEG', 0, 0, c.width, c.height);
            updateTask(taskId, { progress: Math.round(((i + 1) / convertibleCount) * 90) });
          }
          results.push({ name: `${prefix || 'MediaForge_'}${todayStamp()}.pdf`, blob: pdf.output('blob') });
        } else if (convFormat === 'pptx') {
          const pptx = new PptxGenJS();
          pptx.layout = 'LAYOUT_16x9';
          for (let i = 0; i < imageItems.length; i++) {
            const c = await renderConvertCanvas(imageItems[i]);
            pptx.addSlide().addImage({
              data: c.toDataURL('image/jpeg', q),
              x: 0.2,
              y: 0.2,
              w: 9.6,
              h: 5.2,
              sizing: { type: 'contain', w: 9.6, h: 5.2 },
            });
            updateTask(taskId, { progress: Math.round(((i + 1) / convertibleCount) * 90) });
          }
          results.push({
            name: `${prefix || 'Slides_'}${todayStamp()}.pptx`,
            blob: (await pptx.write({ outputType: 'blob' })) as Blob,
          });
        } else if (convFormat === 'docx') {
          const children: Paragraph[] = [];
          for (let i = 0; i < imageItems.length; i++) {
            const c = await renderConvertCanvas(imageItems[i]);
            const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', q));
            const buf = new Uint8Array(await blob.arrayBuffer());
            const maxW = 560;
            children.push(
              new Paragraph({
                children: [
                  new ImageRun({
                    data: buf,
                    transformation: { width: maxW, height: Math.round(maxW * (c.height / (c.width || 1))) },
                  }),
                ],
              })
            );
            updateTask(taskId, { progress: Math.round(((i + 1) / convertibleCount) * 90) });
          }
          results.push({
            name: `${prefix || 'Document_'}${todayStamp()}.docx`,
            blob: await Packer.toBlob(new Document({ sections: [{ children }] })),
          });
        } else {
          for (let i = 0; i < imageItems.length; i++) {
            const item = imageItems[i];
            const c = await renderConvertCanvas(item);
            const base = `${prefix}${getBaseName(item.name)}`;
            if (convFormat === 'base64') {
              results.push({ name: `${base}.txt`, blob: new Blob([c.toDataURL('image/webp', q)], { type: 'text/plain' }) });
            } else if (convFormat === 'pdf') {
              const pdf = new jsPDF({
                unit: 'px',
                format: [c.width, c.height],
                orientation: c.width > c.height ? 'l' : 'p',
              });
              pdf.addImage(c.toDataURL('image/jpeg', q), 'JPEG', 0, 0, c.width, c.height);
              results.push({ name: `${base}.pdf`, blob: pdf.output('blob') });
            } else {
              const mime =
                convFormat === 'jpeg'
                  ? 'image/jpeg'
                  : convFormat === 'png' || convFormat === 'favicon'
                  ? 'image/png'
                  : convFormat === 'avif'
                  ? 'image/avif'
                  : 'image/webp';
              let ext = convFormat === 'jpeg' ? 'jpg' : convFormat === 'favicon' ? 'ico' : convFormat;
              let blob = await new Promise<Blob | null>((res) => c.toBlob(res, mime, q));
              if (!blob) {
                blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/webp', q));
                ext = 'webp';
              }
              results.push({ name: `${base}.${ext}`, blob });
            }
            updateTask(taskId, { progress: Math.round(((i + 1) / convertibleCount) * 90) });
          }
        }
      }

      const mediaItems = [...videoItems, ...audioItems];
      for (let i = 0; i < mediaItems.length; i++) {
        if (controller.signal.aborted) break;
        const item = mediaItems[i];
        const targetFmt = item.kind === 'video' ? vidConvFormat : audConvFormat;
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, status: 'working', progress: 0, statusMsg: `กำลังแปลงเป็น ${targetFmt.toUpperCase()}...` }
              : x
          )
        );
        try {
          const res = await convertMediaWithFfmpeg(
            item.file,
            targetFmt,
            vidConvHeight,
            vidConvBitrate,
            controller.signal,
            (pct, msg) => {
              setItems((prev) =>
                prev.map((x) => (x.id === item.id ? { ...x, progress: pct, statusMsg: msg } : x))
              );
              updateTask(taskId, {
                progress: Math.round(((imageItems.length + i + pct / 100) / convertibleCount) * 95),
                detail: `${item.name}: ${msg}`,
              });
            }
          );
          const outName = `${prefix}${getBaseName(item.name)}.${res.ext}`;
          results.push({ name: outName, blob: res.blob });
          setItems((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: 'done',
                    progress: 100,
                    statusMsg: `แปลงเป็น ${res.ext.toUpperCase()} สำเร็จ`,
                    outBlob: res.blob,
                    outName,
                    outUrl: URL.createObjectURL(res.blob),
                  }
                : x
            )
          );
        } catch (err) {
          setItems((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? { ...x, status: 'error', statusMsg: (err as Error).message || 'แปลงไฟล์ไม่สำเร็จ' }
                : x
            )
          );
        }
      }

      setConvOutputs(results);
      if (controller.signal.aborted) {
        finishTask(taskId, 'error', 'ยกเลิกโดยผู้ใช้');
      } else if (results.length > 0) {
        finishTask(taskId, 'done', `แปลงเสร็จ ${results.length} ไฟล์`);
        notify(`แปลงไฟล์เสร็จสิ้น ${results.length} ไฟล์`, 'success');
      } else {
        finishTask(taskId, 'error', 'แปลงไฟล์ไม่สำเร็จ');
        notify('แปลงไฟล์ไม่สำเร็จ — ดูรายละเอียดในรายการ', 'error');
      }
    } catch (e) {
      finishTask(taskId, 'error', (e as Error).message);
      notify('เกิดข้อผิดพลาดในการแปลงไฟล์', 'error');
    } finally {
      abortRef.current = null;
      setBusyMode('idle');
    }
  };

  // --- COMPRESS ENGINE ---
  const applyPreset = (p: PresetId) => {
    setPreset(p);
    if (p === 'target') {
      const mediaItem = items.find((item) => item.kind === 'audio' || item.kind === 'video');
      if (mediaItem) {
        const bitrate = mediaItem.kind === 'audio' ? audCmpBitrate * 1000 : vidBitrate + 128000;
        const estimate = mediaItem.duration ? (mediaItem.duration * bitrate) / 8 : mediaItem.file.size * 0.8;
        setTargetKb(Math.max(30, Math.round(Math.min(estimate, mediaItem.file.size * 0.8) / 1024)));
      }
    }
    if (p === 'max') {
      setCmpQuality(50);
      setCmpResize('hd');
      setCmpFormat('image/webp');
      setVidHeight(480);
      setVidBitrate(600000);
      setAudCmpBitrate(64);
    } else if (p === 'balanced') {
      setCmpQuality(75);
      setCmpResize('1');
      setCmpFormat('auto');
      setVidHeight(720);
      setVidBitrate(1200000);
      setAudCmpBitrate(128);
    } else if (p === 'high') {
      setCmpQuality(90);
      setCmpResize('1');
      setCmpFormat('original');
      setVidHeight(1080);
      setVidBitrate(2500000);
      setAudCmpBitrate(192);
    }
  };

  const getAudioBitrateKbps = (item: MediaQueueItem) => {
    if (preset !== 'target' || !item.duration) return audCmpBitrate;
    const targetKbps = (targetKb * 8.192) / item.duration;
    return Math.max(32, Math.min(320, Math.round(targetKbps)));
  };

  const getVideoBitrateBps = (item: MediaQueueItem) => {
    if (preset !== 'target' || !item.duration) return vidBitrate;
    const totalBps = (targetKb * 1024 * 8) / item.duration;
    return Math.max(100000, Math.min(25000000, Math.round(totalBps - 128000)));
  };

  const runCompress = async () => {
    if (!items.length) return;
    if (preset === 'target' && targetBelowMinimum) {
      notify(`ไฟล์นี้ต้องตั้งเป้าอย่างน้อย ${(minTargetSizeKb / 1024).toFixed(2)} MB`, 'warning');
      return;
    }
    setBusyMode('compress');
    setCmpBundleOutput(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const taskId = startTask('กำลังบีบอัดไฟล์ทั้งหมด', 'media');
    let okCount = 0;
    let errCount = 0;
    const compressedImgBlobs: { blob: Blob; name: string }[] = [];

    for (let i = 0; i < items.length; i++) {
      if (controller.signal.aborted) break;
      const item = items[i];
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? {
                ...x,
                status: 'working',
                progress: 0,
                statusMsg: item.kind === 'video' ? 'กำลังโหลดวิดีโอ...' : 'กำลังบีบอัด...',
              }
            : x
        )
      );
      updateTask(taskId, {
        progress: Math.round((i / items.length) * 90),
        detail: `${i + 1}/${items.length}: ${item.name}`,
      });

      try {
        let outBlob: Blob = item.file;
        let outName = `${prefix || 'min_'}${item.name}`;
        let doneNote = '';

        if (item.kind === 'image') {
          const res = await compressImageBlob(
            item.file,
            cmpQuality,
            cmpResize,
            cmpFormat,
            preset === 'target' ? targetKb : undefined
          );
          outBlob = res.blob;
          outName = `${prefix || 'min_'}${getBaseName(item.name)}.${res.ext}`;
          compressedImgBlobs.push({ blob: outBlob, name: outName });
        } else if (item.kind === 'video') {
          const vidRes = await compressVideoBlob(
            item.file,
            vidHeight,
            getVideoBitrateBps(item),
            controller.signal,
            (pct, msg) => {
              setItems((prev) =>
                prev.map((x) => (x.id === item.id ? { ...x, progress: pct, statusMsg: msg } : x))
              );
              updateTask(taskId, {
                progress: Math.round(((i + pct / 100) / items.length) * 90),
                detail: `${item.name}: ${msg}`,
              });
            }
          );
          outBlob = vidRes.blob;
          outName = `${prefix || 'min_'}${getBaseName(item.name)}.${vidRes.ext}`;
        } else if (item.kind === 'audio') {
          const audRes = await compressAudioBlob(
            item.file,
            audCmpFormat,
            getAudioBitrateKbps(item),
            controller.signal,
            (pct, msg) => {
              setItems((prev) =>
                prev.map((x) => (x.id === item.id ? { ...x, progress: pct, statusMsg: msg } : x))
              );
              updateTask(taskId, {
                progress: Math.round(((i + pct / 100) / items.length) * 90),
                detail: `${item.name}: ${msg}`,
              });
            },
            preset === 'target'
          );
          outBlob = audRes.blob;
          outName = `${prefix || 'min_'}${getBaseName(item.name)}.${audRes.ext}`;
        } else {
          doneNote = 'พร้อมบีบอัดด้วย ZIP DEFLATE Level 9 ตอนดาวน์โหลด';
        }

        const outUrl =
          item.kind === 'image' || item.kind === 'video' || item.kind === 'audio'
            ? URL.createObjectURL(outBlob)
            : undefined;
        okCount++;
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, status: 'done', progress: 100, statusMsg: doneNote, outBlob, outName, outUrl }
              : x
          )
        );
      } catch (err) {
        errCount++;
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, status: 'error', statusMsg: (err as Error).message || 'บีบอัดไม่สำเร็จ' }
              : x
          )
        );
      }
    }

    // If user chose PDF / DOCX / PPTX — OR chose "original" when all images came from PDF — bundle back into 1 file
    const allFromPdf =
      compressedImgBlobs.length > 0 &&
      items.filter((x) => x.kind === 'image').every((x) => x.sourceTag === 'PDF');
    const effectiveBundle =
      cmpFormat === 'pdf' || (cmpFormat === 'original' && allFromPdf)
        ? 'pdf'
        : cmpFormat === 'docx' || cmpFormat === 'pptx'
        ? cmpFormat
        : null;

    if (!controller.signal.aborted && compressedImgBlobs.length > 0 && effectiveBundle) {
      try {
        const firstPdfBase =
          items[0]?.name.replace(/_p\d+\.[^.]+$/i, '') || todayStamp();
        if (effectiveBundle === 'pdf') {
          updateTask(taskId, { progress: 94, detail: 'กำลังรวมหน้าเป็นไฟล์ PDF ที่บีบอัดแล้ว...' });
          const pdf = new jsPDF({ unit: 'px', compress: true });
          for (let i = 0; i < compressedImgBlobs.length; i++) {
            const img = await loadImageFromBlob(compressedImgBlobs[i].blob);
            const dataUrl = await new Promise<string>((res) => {
              const r = new FileReader();
              r.onload = () => res(String(r.result));
              r.readAsDataURL(compressedImgBlobs[i].blob);
            });
            if (i === 0) pdf.deletePage(1);
            pdf.addPage([img.naturalWidth, img.naturalHeight], img.naturalWidth > img.naturalHeight ? 'l' : 'p');
            pdf.addImage(dataUrl, 'JPEG', 0, 0, img.naturalWidth, img.naturalHeight);
          }
          setCmpBundleOutput({
            name: `${prefix || 'min_'}${firstPdfBase}.pdf`,
            blob: pdf.output('blob'),
          });
        } else if (effectiveBundle === 'pptx') {
          updateTask(taskId, { progress: 94, detail: 'กำลังรวมเป็นไฟล์ PPTX ที่บีบอัดแล้ว...' });
          const pptx = new PptxGenJS();
          pptx.layout = 'LAYOUT_16x9';
          for (const entry of compressedImgBlobs) {
            const dataUrl = await new Promise<string>((res) => {
              const r = new FileReader();
              r.onload = () => res(String(r.result));
              r.readAsDataURL(entry.blob);
            });
            pptx.addSlide().addImage({
              data: dataUrl,
              x: 0.2,
              y: 0.2,
              w: 9.6,
              h: 5.2,
              sizing: { type: 'contain', w: 9.6, h: 5.2 },
            });
          }
          setCmpBundleOutput({
            name: `${prefix || 'min_'}${firstPdfBase}.pptx`,
            blob: (await pptx.write({ outputType: 'blob' })) as Blob,
          });
        } else if (effectiveBundle === 'docx') {
          updateTask(taskId, { progress: 94, detail: 'กำลังรวมเป็นไฟล์ DOCX ที่บีบอัดแล้ว...' });
          const children: Paragraph[] = [];
          for (const entry of compressedImgBlobs) {
            const img = await loadImageFromBlob(entry.blob);
            const buf = new Uint8Array(await entry.blob.arrayBuffer());
            const maxW = 560;
            children.push(
              new Paragraph({
                children: [
                  new ImageRun({
                    data: buf,
                    transformation: {
                      width: maxW,
                      height: Math.round(maxW * (img.naturalHeight / (img.naturalWidth || 1))),
                    },
                  }),
                ],
              })
            );
          }
          setCmpBundleOutput({
            name: `${prefix || 'min_'}${firstPdfBase}.docx`,
            blob: await Packer.toBlob(new Document({ sections: [{ children }] })),
          });
        }
      } catch {
        notify('รวมไฟล์เอกสารไม่สำเร็จ (ยังดาวน์โหลดไฟล์แยกรายการได้)', 'warning');
      }
    }

    abortRef.current = null;
    if (controller.signal.aborted) {
      finishTask(taskId, 'error', 'ยกเลิกโดยผู้ใช้');
    } else if (errCount > 0 && okCount === 0) {
      finishTask(taskId, 'error', `ไม่สำเร็จ ${errCount} ไฟล์`);
      notify('บีบอัดไม่สำเร็จ — ดูรายละเอียดในรายการ', 'error');
    } else {
      finishTask(taskId, 'done', `บีบอัดเสร็จ ${okCount} ไฟล์`);
      notify(`บีบอัดเสร็จ ${okCount} ไฟล์`, 'success');
    }
    setBusyMode('idle');
  };

  const doneCompressed = items.filter((i) => i.status === 'done' && i.outBlob && i.outName);
  const activeOutputs: OutEntry[] =
    tab === 'convert'
      ? convOutputs
      : cmpBundleOutput
      ? [
          cmpBundleOutput,
          ...doneCompressed
            .filter((i) => i.kind !== 'image')
            .map((i) => ({ name: i.outName!, blob: i.outBlob! })),
        ]
      : doneCompressed.map((i) => ({ name: i.outName!, blob: i.outBlob! }));

  const cmpStats = useMemo(() => {
    const orig = doneCompressed.reduce((a, b) => a + b.file.size, 0);
    const out = doneCompressed.reduce((a, b) => a + (b.outBlob?.size || 0), 0);
    const saved = Math.max(0, orig - out);
    const pct = orig > 0 ? Math.round((saved / orig) * 100) : 0;
    return { orig, out, saved, pct };
  }, [doneCompressed]);

  const doneImageItems = doneCompressed.filter((i) => i.kind === 'image' && i.origUrl && i.outUrl);
  const compareIdx = Math.max(
    0,
    doneImageItems.findIndex((i) => i.id === compareId)
  );
  const compareItem = doneImageItems[compareIdx] || doneImageItems[0] || null;
  const hasVideo = items.some((i) => i.kind === 'video');
  const hasAudio = items.some((i) => i.kind === 'audio');
  const estimateByBitrate = (duration: number, bitrateBps: number) =>
    Math.ceil((duration * bitrateBps) / 8 + 16 * 1024);
  const targetMediaItems = items.filter((item) => item.kind === 'audio' || item.kind === 'video');
  const minTargetSizeKb = targetMediaItems.reduce((minimum, item) => {
    if (!item.duration) return Math.max(minimum, 30);
    const minimumBitrate = item.kind === 'audio' ? 32000 : 228000;
    return Math.max(minimum, Math.ceil(estimateByBitrate(item.duration, minimumBitrate) / 1024));
  }, 30);
  const maxTargetSizeKb = items.reduce(
    (maximum, item) => Math.max(maximum, Math.ceil(item.file.size / 1024)),
    Math.max(10 * 1024, minTargetSizeKb)
  );
  const targetDurationPending = targetMediaItems.some((item) => item.durationLoading);
  const targetDurationUnavailable = targetMediaItems.some((item) => !item.durationLoading && !item.duration);
  const targetBelowMinimum = preset === 'target' && targetKb < minTargetSizeKb;

  useEffect(() => {
    if (preset === 'target') setTargetKb((current) => Math.max(current, minTargetSizeKb));
  }, [preset, minTargetSizeKb]);
  const showImageCompress = imageItems.length > 0 || (!hasVideo && !hasAudio);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            {tab === 'convert' ? (
              <Layers size={20} className="text-purple-400" />
            ) : (
              <Minimize2 size={20} className="text-teal-400" />
            )}
            Media Forge
            <span className="text-xs font-normal text-[var(--text-muted)]">
              แปลง แยกไฟล์ & บีบอัด (Shared Queue)
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            แตก PDF/ZIP/HEIC/Office, แปลงสกุลภาพ/เอกสาร และบีบอัดรูป/วิดีโอพร้อมเทียบชัด Before/After ในคิวเดียว
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SendToMenu
            currentModule="media"
            getFiles={() => {
              if (activeOutputs.length) {
                return activeOutputs.map((o) => new File([o.blob], o.name, { type: o.blob.type }));
              }
              return items.map((i) => i.file);
            }}
            disabled={!items.length}
          />
          {supportsDirectoryPicker() && activeOutputs.length > 0 && (
            <button
              onClick={() =>
                exportToFolder(activeOutputs).then(() => notify('บันทึกลงโฟลเดอร์แล้ว', 'success'))
              }
              className="studio-btn text-xs"
            >
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          {activeOutputs.length > 0 && (
            <button
              onClick={() => {
                if (activeOutputs.length === 1) {
                  saveAs(activeOutputs[0].blob, activeOutputs[0].name);
                  notify(`ดาวน์โหลด ${activeOutputs[0].name} แล้ว`, 'success');
                } else {
                  exportAsZip(
                    activeOutputs,
                    `MediaForge_${tab}_${todayStamp()}.zip`,
                    tab === 'compress' ? 9 : 4
                  );
                }
              }}
              className="studio-btn studio-btn-primary text-xs"
            >
              <Download size={14} />{' '}
              {activeOutputs.length === 1
                ? `ดาวน์โหลด ${activeOutputs[0].name.split('.').pop()?.toUpperCase()}`
                : `ดาวน์โหลด ZIP (${activeOutputs.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher — Smooth Sliding Pill */}
      <SlidingTabs
        value={tab}
        onChange={setTab}
        options={[
          {
            id: 'convert',
            label: 'แปลง & แยกไฟล์ (Convert)',
            icon: <Layers size={14} />,
            accent: '#a855f7',
          },
          {
            id: 'compress',
            label: 'บีบอัด & เทียบชัด (Compress)',
            icon: <Minimize2 size={14} />,
            accent: '#14b8a6',
          },
        ]}
      />

      {/* Savings Banner in Compress mode */}
      {tab === 'compress' && doneCompressed.length > 0 && (
        <div className="studio-panel p-4 flex items-center gap-3 border-l-4 border-l-teal-400">
          <CheckCircle2 size={22} className="text-teal-400 shrink-0" />
          <div>
            <div className="text-sm font-semibold">
              ประหยัดพื้นที่ไปได้ {formatBytes(cmpStats.saved)} ({cmpStats.pct}%)
            </div>
            <div className="text-xs font-mono-code text-[var(--text-muted)]">
              {formatBytes(cmpStats.orig)} → {formatBytes(cmpStats.out)} ({doneCompressed.length} ไฟล์)
            </div>
          </div>
        </div>
      )}

      {/* Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Controls */}
        <div className="lg:col-span-4 studio-panel p-4 space-y-4">
          <DropZone
            onFiles={handleFiles}
            accept="image/*,video/*,audio/*,.mp4,.m4v,.mov,.webm,.mkv,.avi,.mp3,.wav,.m4a,.ogg,.zip,.heic,.heif,.pdf,.docx,.pptx,.xlsx"
            compact
            accentColor={tab === 'convert' ? '#a855f7' : '#14b8a6'}
            title="ลากไฟล์มาวาง (แชร์คิวทั้ง 2 โหมด)"
            subtitle="IMG, HEIC, PDF, ZIP, Office, วิดีโอ (MP4/MKV/MOV/WebM), เสียง (MP3/WAV)"
          />

          {tab === 'convert' ? (
            <div className="space-y-3">
              {videoItems.length > 0 && (
                <div className="studio-elevated p-3 space-y-2.5 border-l-2 border-l-red-400">
                  <div className="text-xs font-semibold text-red-400">
                    แปลงไฟล์วิดีโอ ({videoItems.length} ไฟล์)
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                      สกุลไฟล์เป้าหมาย (Video / Audio)
                    </label>
                    <StudioSelect
                      value={vidConvFormat}
                      onChange={(v) => setVidConvFormat(v as VideoConvertFormat)}
                      options={[
                        { value: 'mp4', label: 'MP4 (H.264 — เล่นได้ทุกอุปกรณ์)' },
                        { value: 'webm', label: 'WebM (VP8 — สำหรับเว็บ)' },
                        { value: 'mov', label: 'MOV (QuickTime / iOS)' },
                        { value: 'mkv', label: 'MKV (Matroska)' },
                        { value: 'gif', label: 'GIF (ภาพเคลื่อนไหว)' },
                        { value: 'mp3', label: 'MP3 (แยกเฉพาะเสียง)' },
                        { value: 'wav', label: 'WAV (แยกเสียงคุณภาพเต็ม)' },
                      ]}
                    />
                  </div>
                  {vidConvFormat !== 'mp3' && vidConvFormat !== 'wav' && (
                    <div className="grid grid-cols-2 gap-2">
                      <StudioSelect
                        value={String(vidConvHeight)}
                        onChange={(v) => setVidConvHeight(Number(v))}
                        compact
                        options={[
                          { value: '0', label: 'ความละเอียดเดิม' },
                          { value: '1080', label: '1080p' },
                          { value: '720', label: '720p' },
                          { value: '480', label: '480p' },
                        ]}
                      />
                      <StudioSelect
                        value={String(vidConvBitrate)}
                        onChange={(v) => setVidConvBitrate(Number(v))}
                        compact
                        options={[
                          { value: '800000', label: '800 Kbps (เล็ก)' },
                          { value: '1800000', label: '1.8 Mbps (สมดุล)' },
                          { value: '3500000', label: '3.5 Mbps (คมชัด)' },
                        ]}
                      />
                    </div>
                  )}
                </div>
              )}

              {audioItems.length > 0 && (
                <div className="studio-elevated p-3 space-y-2 border-l-2 border-l-amber-400">
                  <div className="text-xs font-semibold text-amber-400">
                    แปลงไฟล์เสียง ({audioItems.length} ไฟล์)
                  </div>
                  <StudioSelect
                    value={audConvFormat}
                    onChange={(v) => setAudConvFormat(v as AudioConvertFormat)}
                    options={[
                      { value: 'mp3', label: 'MP3 (ยอดนิยม 192kbps)' },
                      { value: 'wav', label: 'WAV (ไม่บีบอัด PCM)' },
                      { value: 'm4a', label: 'M4A (AAC คุณภาพสูง)' },
                      { value: 'ogg', label: 'OGG (Vorbis)' },
                    ]}
                  />
                </div>
              )}

              {(imageItems.length > 0 || (videoItems.length === 0 && audioItems.length === 0)) && (
                <>
                  <div>
                    <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                      สกุลไฟล์เป้าหมาย (รูปภาพ / เอกสาร)
                    </label>
                    <StudioSelect
                      value={convFormat}
                      onChange={(v) => setConvFormat(v as typeof convFormat)}
                      options={[
                        { value: 'webp', label: 'WebP (แนะนำ — เล็กและชัด)' },
                        { value: 'jpeg', label: 'JPG / JPEG' },
                        { value: 'png', label: 'PNG (โปร่งใส)' },
                        { value: 'avif', label: 'AVIF (Next-Gen ขนาดเล็กสุด)' },
                        { value: 'favicon', label: 'Favicon (.ico 64×64)' },
                        { value: 'pdf', label: 'PDF Document' },
                        { value: 'docx', label: 'Word Document (.docx)' },
                        { value: 'pptx', label: 'PowerPoint (.pptx)' },
                        { value: 'base64', label: 'Base64 Text (.txt)' },
                      ]}
                    />
                  </div>

                  {convFormat === 'pdf' && (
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
                        value={convBg}
                        onChange={(e) => setConvBg(e.target.value)}
                        className="w-full h-9 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] p-1"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                        คุณภาพ ({convQuality}%)
                      </label>
                      <input
                        type="range"
                        min={15}
                        max={100}
                        value={convQuality}
                        onChange={(e) => setConvQuality(Number(e.target.value))}
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                        ปรับขนาด (Resize)
                      </label>
                      <StudioSelect
                        value={convResize}
                        onChange={(v) => setConvResize(v as typeof convResize)}
                        options={[
                          { value: 'none', label: 'ขนาดเดิม' },
                          { value: 'fhd', label: 'Full HD (1920px)' },
                          { value: 'hd', label: 'HD (1280px)' },
                          { value: 'scale50', label: 'ย่อลง 50%' },
                        ]}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                      ฟิลเตอร์ภาพ (Visual FX)
                    </label>
                    <StudioSelect
                      value={convFilter}
                      onChange={(v) => setConvFilter(v as typeof convFilter)}
                      options={[
                        { value: 'none', label: 'ปกติ' },
                        { value: 'grayscale', label: 'ขาวดำ (Noir)' },
                        { value: 'sepia', label: 'ย้อนยุค (Sepia)' },
                        { value: 'invert', label: 'กลับสี (Invert)' },
                        { value: 'contrast', label: 'เร่งความสดใส (Vivid)' },
                      ]}
                    />
                  </div>
                </>
              )}

              {imageItems.length === 0 && (videoItems.length > 0 || audioItems.length > 0) && (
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
              )}

              <div className="flex gap-2">
                <button
                  onClick={runConvert}
                  disabled={!convertibleCount || busy}
                  className="studio-btn studio-btn-primary flex-1 py-2.5 text-xs"
                >
                  <Play size={14} />{' '}
                  {busyMode === 'convert'
                    ? 'กำลังแปลงไฟล์...'
                    : busyMode === 'compress'
                    ? 'กำลังบีบอัดคิวอยู่...'
                    : `เริ่มแปลงไฟล์ (${convertibleCount})`}
                </button>
                {busyMode === 'convert' && (
                  <button
                    onClick={() => {
                      abortRef.current?.abort();
                      notify('กำลังยกเลิก...', 'warning');
                    }}
                    className="studio-btn !border-red-500/50 !text-red-400 py-2.5 px-3 text-xs"
                  >
                    <Square size={13} /> หยุด
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['max', 'บีบอัดสูงสุด', 'ประหยัด 70-90%'],
                    ['balanced', 'สมดุล (แนะนำ)', 'ชัด + เล็ก 50-80%'],
                    ['high', 'เน้นคุณภาพ', 'คมชัดสูง'],
                    ['target', 'กำหนดขนาด KB', 'ระบุขนาดเป้าหมาย'],
                  ] as [PresetId, string, string][]
                ).map(([id, title, sub]) => (
                  <button
                    key={id}
                    onClick={() => applyPreset(id)}
                    className={`p-2.5 rounded-xl border text-left transition ${
                      preset === id
                        ? 'border-teal-400 bg-teal-500/12'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{sub}</div>
                  </button>
                ))}
              </div>

              {preset === 'target' && (showImageCompress || hasAudio || hasVideo) && (
                <div className="studio-elevated p-3 space-y-1.5">
                  <label className="text-xs font-semibold text-teal-400">
                    ขนาดเป้าหมายต่อไฟล์ (MB)
                  </label>
                  <input
                    type="number"
                    min={(minTargetSizeKb / 1024).toFixed(2)}
                    max={(maxTargetSizeKb / 1024).toFixed(2)}
                    step={0.01}
                    value={(targetKb / 1024).toFixed(2)}
                    onChange={(e) => {
                      const valueMb = Number(e.target.value) || minTargetSizeKb / 1024;
                      setTargetKb(Math.max(minTargetSizeKb, Math.min(maxTargetSizeKb, Math.round(valueMb * 1024))));
                    }}
                    className="studio-input font-mono-code"
                  />
                  {(hasAudio || hasVideo) && (
                    <p className="text-[10px] text-[var(--text-muted)]">
                      {targetDurationPending
                        ? 'กำลังอ่านความยาวไฟล์เพื่อคำนวณ bitrate...'
                        : targetDurationUnavailable
                        ? 'อ่านความยาวไฟล์ไม่ได้ จึงใช้ขนาดเป้าหมายกับเสียง/วิดีโอไม่ได้'
                        : `เสียงและวิดีโอปรับ bitrate อัตโนมัติ; ขนาดต่ำสุดจาก bitrate คือ ${(minTargetSizeKb / 1024).toFixed(2)} MB`}
                    </p>
                  )}
                </div>
              )}

              {showImageCompress && preset !== 'target' && (
                  <>
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span>คุณภาพรูปภาพ</span>
                        <span className="font-mono-code text-teal-400">{cmpQuality}%</span>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={cmpQuality}
                        onChange={(e) => setCmpQuality(Number(e.target.value))}
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <StudioSelect
                        value={cmpResize}
                        onChange={setCmpResize}
                        compact
                        options={[
                          { value: '1', label: '100% (เดิม)' },
                          { value: '0.75', label: '75%' },
                          { value: '0.5', label: '50%' },
                          { value: 'fhd', label: 'Full HD (1920px)' },
                          { value: 'hd', label: 'HD (1280px)' },
                          { value: 'web', label: 'Web (800px)' },
                        ]}
                      />
                      <StudioSelect
                        value={cmpFormat}
                        onChange={(v) => {
                          setCmpFormat(v);
                          setCmpBundleOutput(null);
                        }}
                        compact
                        options={[
                          { value: 'auto', label: 'Auto (WebP เล็กสุด)' },
                          { value: 'pdf', label: 'PDF (รวมเป็น PDF บีบอัดแล้ว)' },
                          { value: 'image/webp', label: 'WebP' },
                          { value: 'image/jpeg', label: 'JPEG / JPG' },
                          { value: 'image/png', label: 'PNG' },
                          { value: 'image/avif', label: 'AVIF' },
                          { value: 'docx', label: 'Word (.docx บีบอัดภาพ)' },
                          { value: 'pptx', label: 'PowerPoint (.pptx บีบอัดภาพ)' },
                          { value: 'original', label: 'คงสกุลเดิม' },
                        ]}
                      />
                    </div>
                  </>
              )}

              {hasAudio && (
                <div className="studio-elevated p-3 space-y-2 border-l-2 border-l-amber-400">
                  <div className="text-xs font-semibold text-amber-400">ตั้งค่าบีบอัดเสียง</div>
                  <div className="grid grid-cols-2 gap-2">
                    <StudioSelect
                      value={audCmpFormat}
                      onChange={(v) => setAudCmpFormat(v as 'mp3' | 'm4a' | 'ogg')}
                      compact
                      options={[
                        { value: 'mp3', label: 'MP3 (มาตรฐาน)' },
                        { value: 'm4a', label: 'M4A (AAC เล็ก+ชัด)' },
                        { value: 'ogg', label: 'OGG (Vorbis)' },
                      ]}
                    />
                    {preset === 'target' ? (
                      <div className="text-[10px] text-[var(--text-muted)] flex items-center">
                        ปรับ bitrate ตามขนาดเป้าหมาย
                      </div>
                    ) : (
                      <StudioSelect
                        value={String(audCmpBitrate)}
                        onChange={(v) => setAudCmpBitrate(Number(v))}
                        compact
                        options={[
                          { value: '64', label: '64 Kbps (เล็กสุด)' },
                          { value: '96', label: '96 Kbps (เสียงพูด)' },
                          { value: '128', label: '128 Kbps (แนะนำ)' },
                          { value: '192', label: '192 Kbps (คมชัด)' },
                        ]}
                      />
                    )}
                  </div>
                </div>
              )}

              {hasVideo && (
                <div className="studio-elevated p-3 space-y-2 border-l-2 border-l-red-400">
                  <div className="text-xs font-semibold text-red-400">ตั้งค่าบีบอัดวิดีโอ</div>
                  <div className="grid grid-cols-2 gap-2">
                    <StudioSelect
                      value={String(vidHeight)}
                      onChange={(v) => setVidHeight(Number(v))}
                      compact
                      options={[
                        { value: '0', label: 'ความละเอียดเดิม' },
                        { value: '1080', label: '1080p' },
                        { value: '720', label: '720p (แนะนำ)' },
                        { value: '480', label: '480p' },
                      ]}
                    />
                    {preset === 'target' ? (
                      <div className="text-[10px] text-[var(--text-muted)] flex items-center">
                        ปรับ bitrate ตามขนาดเป้าหมาย
                      </div>
                    ) : (
                      <StudioSelect
                        value={String(vidBitrate)}
                        onChange={(v) => setVidBitrate(Number(v))}
                        compact
                        options={[
                          { value: '600000', label: '600 Kbps' },
                          { value: '1200000', label: '1.2 Mbps' },
                          { value: '2500000', label: '2.5 Mbps' },
                        ]}
                      />
                    )}
                  </div>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={runCompress}
                  disabled={!items.length || busy || (preset === 'target' && (targetDurationPending || targetDurationUnavailable || targetBelowMinimum))}
                  className="studio-btn studio-btn-primary flex-1 py-2.5 text-xs"
                >
                  <Play size={14} />{' '}
                  {busyMode === 'compress'
                    ? 'กำลังบีบอัด...'
                    : busyMode === 'convert'
                    ? 'กำลังแปลงคิวอยู่...'
                    : `เริ่มบีบอัดทั้งหมด (${items.length})`}
                </button>
                {busyMode === 'compress' && (
                  <button
                    onClick={() => {
                      abortRef.current?.abort();
                      notify('กำลังยกเลิก...', 'warning');
                    }}
                    className="studio-btn !border-red-500/50 !text-red-400 py-2.5 px-3 text-xs"
                  >
                    <Square size={13} /> หยุด
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Split-Compare + Shared Queue */}
        <div className="lg:col-span-8 space-y-4">
          {tab === 'compress' && compareItem && (
            <div className="studio-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold flex items-center gap-1.5 min-w-0">
                  <Eye size={14} className="text-teal-400 shrink-0" />
                  <span className="truncate">
                    {compareMode === 'all'
                      ? `เทียบความคมชัดทั้งไฟล์ (${doneImageItems.length} หน้า)`
                      : compareItem.name}
                  </span>
                </span>

                <div className="flex flex-wrap items-center gap-1.5">
                  {doneImageItems.length > 1 && (
                    <>
                      <SlidingTabs
                        value={compareMode}
                        onChange={setCompareMode}
                        compact
                        options={[
                          { id: 'single', label: 'ทีละหน้า', accent: '#14b8a6' },
                          {
                            id: 'all',
                            label: `ทั้งไฟล์ (${doneImageItems.length})`,
                            accent: '#14b8a6',
                          },
                        ]}
                      />

                      {compareMode === 'single' && (
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => {
                              const prevIdx =
                                (compareIdx - 1 + doneImageItems.length) % doneImageItems.length;
                              setCompareId(doneImageItems[prevIdx].id);
                            }}
                            className="studio-btn !p-1"
                            title="หน้าก่อนหน้า"
                          >
                            <ChevronLeft size={14} />
                          </button>
                          <span className="font-mono-code text-[11px] text-[var(--text-secondary)] px-1">
                            {compareIdx + 1}/{doneImageItems.length}
                          </span>
                          <button
                            onClick={() => {
                              const nextIdx = (compareIdx + 1) % doneImageItems.length;
                              setCompareId(doneImageItems[nextIdx].id);
                            }}
                            className="studio-btn !p-1"
                            title="หน้าถัดไป"
                          >
                            <ChevronRight size={14} />
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {compareMode === 'single' ? (
                <SplitCompare
                  beforeUrl={compareItem.origUrl!}
                  afterUrl={compareItem.outUrl!}
                  beforeLabel={`ต้นฉบับ (${formatBytes(compareItem.file.size)})`}
                  afterLabel={`บีบอัดแล้ว (${formatBytes(compareItem.outBlob?.size || 0)})`}
                  pos={syncPos}
                  onPosChange={setSyncPos}
                />
              ) : (
                <div className="space-y-3">
                  <div className="studio-elevated px-3 py-2 flex items-center gap-3 text-xs">
                    <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                      เลื่อนเทียบทุกหน้าพร้อมกัน:
                    </span>
                    <input
                      type="range"
                      min={2}
                      max={98}
                      value={Math.round(syncPos)}
                      onChange={(e) => setSyncPos(Number(e.target.value))}
                    />
                    <span className="font-mono-code text-[11px] text-teal-400 w-9 text-right">
                      {Math.round(syncPos)}%
                    </span>
                  </div>
                  <div className="max-h-[540px] overflow-y-auto space-y-3 pr-1">
                    {doneImageItems.map((page, pIdx) => (
                      <div key={page.id} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] px-1">
                          <span className="truncate">
                            หน้า {pIdx + 1}: {page.name}
                          </span>
                          <span className="font-mono-code text-teal-400 shrink-0">
                            {formatBytes(page.file.size)} → {formatBytes(page.outBlob?.size || 0)}
                          </span>
                        </div>
                        <SplitCompare
                          beforeUrl={page.origUrl!}
                          afterUrl={page.outUrl!}
                          beforeLabel={`หน้า ${pIdx + 1} ต้นฉบับ`}
                          afterLabel={`บีบอัดแล้ว (${formatBytes(page.outBlob?.size || 0)})`}
                          pos={syncPos}
                          onPosChange={setSyncPos}
                          heightClass="h-[280px]"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="studio-panel overflow-hidden min-h-[460px] flex flex-col">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">คิวไฟล์ร่วม ({items.length} รายการ)</span>
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400">
                  <ShieldCheck size={12} /> Auto EXIF Strip
                </span>
              </div>
              <div className="flex items-center gap-2">
                {items.length > 1 && (
                  <StudioSelect
                    value={sortBy}
                    onChange={applySort}
                    compact
                    className="w-44"
                    options={[
                      { value: 'import', label: 'เรียงตามที่นำเข้า' },
                      { value: 'name_asc', label: 'ชื่อ A → Z (1, 2, 10)' },
                      { value: 'name_desc', label: 'ชื่อ Z → A' },
                      { value: 'size_asc', label: 'ขนาด เล็ก → ใหญ่' },
                      { value: 'size_desc', label: 'ขนาด ใหญ่ → เล็ก' },
                      { value: 'reverse', label: 'กลับลำดับ (Reverse)' },
                    ]}
                  />
                )}
                {items.length > 0 && (
                  <button
                    onClick={() => {
                      items.forEach((it) => {
                        if (it.origUrl) URL.revokeObjectURL(it.origUrl);
                        if (it.outUrl) URL.revokeObjectURL(it.outUrl);
                      });
                      setItems([]);
                      setConvOutputs([]);
                      setCmpBundleOutput(null);
                      setCompareId(null);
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
                <div className="h-[340px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center">
                  <Layers size={38} className="mb-3 opacity-30" />
                  <p className="text-sm font-medium text-[var(--text-secondary)]">
                    ยังไม่มีไฟล์ในคิว
                  </p>
                  <p className="text-xs mt-1">
                    ลากรูปภาพ, PDF, ZIP, HEIC, Office หรือวิดีโอเข้ามา แล้วสลับใช้โหมดแปลงหรือบีบอัดได้ทันที
                  </p>
                </div>
              ) : (
                items.map((item, idx) => {
                  const pct =
                    item.outBlob && item.file.size > 0
                      ? Math.round(((item.file.size - item.outBlob.size) / item.file.size) * 100)
                      : 0;
                  const imageEstimate = imageEstimates[item.id];
                  const estimatedSize =
                    tab !== 'compress' || item.status === 'done'
                      ? undefined
                      : item.kind === 'image'
                      ? imageEstimate?.size
                      : item.kind === 'audio' && item.duration
                      ? estimateByBitrate(item.duration, getAudioBitrateKbps(item) * 1000)
                      : item.kind === 'video' && item.duration
                      ? estimateByBitrate(item.duration, getVideoBitrateBps(item) + 128000)
                      : undefined;
                  const estimateLoading =
                    tab === 'compress' && item.status !== 'done' &&
                    (item.kind === 'image' ? !imageEstimate || imageEstimate.loading : item.durationLoading);
                  const estimateUnavailable =
                    tab === 'compress' && item.status !== 'done' &&
                    ((item.kind === 'image' && imageEstimate?.error) ||
                      ((item.kind === 'audio' || item.kind === 'video') && !item.durationLoading && !item.duration));
                  const estimatePct = estimatedSize && item.file.size
                    ? Math.round(((item.file.size - estimatedSize) / item.file.size) * 100)
                    : 0;
                  const imageTargetMissed =
                    preset === 'target' && item.kind === 'image' && estimatedSize !== undefined && estimatedSize > targetKb * 1024;
                  return (
                    <div key={item.id} className="studio-elevated p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {item.kind === 'image' && item.origUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  url: item.outUrl || item.origUrl!,
                                  title: item.name,
                                  kind: 'image',
                                })
                              }
                              title="คลิกเพื่อขยายดูภาพเต็มจอ"
                              className="relative group w-12 h-12 rounded-lg overflow-hidden border border-[var(--border-subtle)] hover:border-purple-400 shrink-0 cursor-zoom-in"
                            >
                              <img src={item.origUrl} alt="" className="w-full h-full object-cover" />
                              <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
                                <ZoomIn size={15} />
                              </span>
                            </button>
                          ) : item.kind === 'video' && item.origUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  url: item.outUrl || item.origUrl!,
                                  title: item.name,
                                  kind: 'video',
                                })
                              }
                              title="คลิกเพื่อเปิดดูวิดีโอ"
                              className="relative group w-12 h-12 rounded-lg overflow-hidden bg-red-500/15 text-red-400 border border-[var(--border-subtle)] hover:border-red-400 flex items-center justify-center shrink-0"
                            >
                              <video
                                src={`${item.outUrl || item.origUrl}#t=0.3`}
                                muted
                                playsInline
                                preload="metadata"
                                onError={(e) => {
                                  (e.currentTarget as HTMLVideoElement).style.display = 'none';
                                }}
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 p-0.5 text-red-300 pointer-events-none">
                                <Film size={10} />
                              </span>
                            </button>
                          ) : item.kind === 'audio' && item.origUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  url: item.outUrl || item.origUrl!,
                                  title: item.name,
                                  kind: 'audio',
                                })
                              }
                              className="w-12 h-12 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 flex items-center justify-center shrink-0"
                            >
                              <Music size={18} />
                            </button>
                          ) : (
                            <div className="w-12 h-12 rounded-lg bg-[var(--bg-hover)] flex items-center justify-center shrink-0">
                              <FileIcon size={18} />
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate flex items-center gap-2">
                              <span className="truncate">{item.name}</span>
                              <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 shrink-0">
                                {item.sourceTag}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono-code text-[var(--text-muted)] mt-0.5">
                              {item.width && item.height ? `${item.width} × ${item.height} • ` : ''}
                              {formatBytes(item.file.size)}
                              {item.outBlob && item.status === 'done' && (
                                <>
                                  {' → '}
                                  <span className="text-teal-400 font-semibold">
                                    {formatBytes(item.outBlob.size)} ({pct >= 0 ? `-${pct}%` : `+${Math.abs(pct)}%`})
                                  </span>
                                </>
                              )}
                              {estimatedSize && item.status !== 'done' && (
                                <span
                                  className="text-teal-400 font-semibold"
                                  title="ขนาดโดยประมาณหลังบีบอัด อาจต่างจากผลจริง"
                                >
                                  {' → ~'}{formatBytes(estimatedSize)} ({estimatePct >= 0 ? `−${estimatePct}%` : `+${Math.abs(estimatePct)}%`})
                                </span>
                              )}
                              {estimateLoading && <span className="text-[var(--text-muted)]">{' → กำลังคำนวณ...'}</span>}
                              {estimateUnavailable && <span className="text-[var(--text-muted)]">{' → ประเมินไม่ได้'}</span>}
                              {imageTargetMissed && (
                                <span className="text-amber-400" title="ถึงคุณภาพขั้นต่ำแล้ว แต่ยังใหญ่กว่าเป้าหมาย">
                                  {' • ต่ำสุดที่บีบได้'}
                                </span>
                              )}
                            </div>
                            {item.status === 'error' && item.statusMsg && (
                              <div className="text-[11px] text-red-400 flex items-center gap-1 mt-0.5">
                                <AlertCircle size={12} className="shrink-0" />
                                <span className="truncate">{item.statusMsg}</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {item.kind === 'image' && item.outUrl && (
                            <button
                              onClick={() => {
                                setTab('compress');
                                setCompareId(item.id);
                              }}
                              className="studio-btn !py-1 !px-2 text-[11px]"
                            >
                              <Eye size={12} /> เทียบชัด
                            </button>
                          )}
                          {item.outBlob && item.outName && (
                            <button
                              onClick={() => saveAs(item.outBlob!, item.outName!)}
                              className="studio-btn !py-1 !px-2 text-[11px]"
                            >
                              <Download size={12} />
                            </button>
                          )}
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
                            onClick={() => {
                              if (item.origUrl) URL.revokeObjectURL(item.origUrl);
                              if (item.outUrl) URL.revokeObjectURL(item.outUrl);
                              setItems((prev) => prev.filter((x) => x.id !== item.id));
                            }}
                            className="p-1.5 rounded hover:text-red-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {item.status === 'working' && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-teal-400 font-mono-code">
                            <span>{item.statusMsg || 'กำลังประมวลผล...'}</span>
                            <span>{item.progress ?? 0}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[var(--bg-input)] overflow-hidden">
                            <div
                              className="h-full bg-teal-400 transition-all duration-150"
                              style={{ width: `${item.progress ?? 0}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
