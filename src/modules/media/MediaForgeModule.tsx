import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import {
  Layers,
  Minimize2,
  Play,
  Square,
  Download,
  FolderArchive,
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
  Copy,
  Film,
  Music,
  FileIcon,
  X,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SplitCompare } from '../../components/SplitCompare';
import { SendToMenu } from '../../components/SendToMenu';
import { StudioSelect } from '../../components/StudioSelect';
import { SlidingTabs } from '../../components/SlidingTabs';
import { DocxVisualView, PptxSlideView } from '../../components/OfficeVisualPreview';
import { formatBytes, getBaseName, getExtension, loadImageFromBlob, todayStamp, uid } from '../../utils/format';
import {
  CompanionOfficeState,
  OfficeInfo,
  OfficePreviewData,
  checkCompanionOffice,
  compressOfficeFile,
  computeResize,
  extractOfficeImages,
  getOfficeType,
  inspectOfficeFile,
  officeToPdfViaCompanion,
  previewOfficeFile,
  renderPptxSlideThumb,
} from '../../utils/officeDoc';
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
import {
  formatMediaBitrate,
  formatMediaDuration,
  formatSampleRate,
  getVideoQualityLabel,
  MediaMetadata,
  probeMediaFile,
} from '../../utils/mediaProbe';

interface CompareEntry {
  id: string;
  name: string;
  origUrl: string;
  outUrl: string;
  beforeSize: number;
  afterSize: number;
}

interface MediaQueueItem {
  id: string;
  name: string;
  file: File;
  kind: 'image' | 'video' | 'audio' | 'document' | 'other';
  docInfo?: OfficeInfo;
  meta?: MediaMetadata;
  /** Pictures replaced inside an Office file (for Before/After compare) */
  docChanges?: CompareEntry[];
  /** Which mode produced outBlob — percentages are only meaningful for 'compress' */
  outMode?: 'convert' | 'compress';
  /** Compression would have made the file bigger, so the original is passed through */
  keptOriginal?: boolean;
  outNote?: string;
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

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

/**
 * canvas.toBlob silently falls back to PNG when a type is not supported
 * (e.g. AVIF in Chrome), so the real blob.type decides the extension.
 */
async function encodeCanvas(
  c: HTMLCanvasElement,
  mime: string,
  q?: number
): Promise<{ blob: Blob; ext: string; mime: string; fellBack: boolean }> {
  const tryEncode = (m: string) => new Promise<Blob | null>((res) => c.toBlob(res, m, q));
  let blob = await tryEncode(mime);
  let fellBack = false;
  if (!blob || blob.type !== mime) {
    fellBack = true;
    const fallback = mime === 'image/webp' ? 'image/png' : 'image/webp';
    const alt = await tryEncode(fallback);
    if (alt) blob = alt;
  }
  if (!blob) throw new Error('เบราว์เซอร์เข้ารหัสรูปไม่สำเร็จ');
  const realMime = blob.type || 'image/png';
  return { blob, ext: EXT_BY_MIME[realMime] || 'png', mime: realMime, fellBack };
}

/** Real multi-size .ico (PNG-compressed entries, supported since Windows Vista). */
async function buildIco(source: HTMLCanvasElement | HTMLImageElement, bg?: string): Promise<Blob> {
  const sizes = [16, 32, 48, 64];
  const pngs: Uint8Array[] = [];
  for (const s of sizes) {
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, s, s);
    const b = await new Promise<Blob>((res) => c.toBlob((x) => res(x!), 'image/png'));
    pngs.push(new Uint8Array(await b.arrayBuffer()));
  }
  const headerSize = 6 + 16 * sizes.length;
  const total = headerSize + pngs.reduce((a, p) => a + p.length, 0);
  const buf = new Uint8Array(total);
  const dv = new DataView(buf.buffer);
  dv.setUint16(0, 0, true); // reserved
  dv.setUint16(2, 1, true); // type: icon
  dv.setUint16(4, sizes.length, true);
  let offset = headerSize;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    buf[e] = s >= 256 ? 0 : s;
    buf[e + 1] = s >= 256 ? 0 : s;
    buf[e + 2] = 0; // palette
    buf[e + 3] = 0; // reserved
    dv.setUint16(e + 4, 1, true); // planes
    dv.setUint16(e + 6, 32, true); // bpp
    dv.setUint32(e + 8, pngs[i].length, true);
    dv.setUint32(e + 12, offset, true);
    buf.set(pngs[i], offset);
    offset += pngs[i].length;
  });
  return new Blob([buf], { type: 'image/x-icon' });
}

async function renderPdfPages(
  data: ArrayBuffer,
  scale: number,
  onPage: (canvas: HTMLCanvasElement, pageNo: number, total: number) => Promise<void>,
  signal?: AbortSignal
) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const pdf = await pdfjs.getDocument({ data }).promise;
  const maxEdge = /Android|iPhone|iPad/i.test(navigator.userAgent) ? 1600 : 2000;
  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      if (signal?.aborted) throw new DOMException('ยกเลิกโดยผู้ใช้', 'AbortError');
      const page = await pdf.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const cappedScale = Math.min(scale, maxEdge / Math.max(baseVp.width || 1, baseVp.height || 1));
      const vp = page.getViewport({ scale: Math.max(0.5, cappedScale) });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      await onPage(c, p, pdf.numPages);
      c.width = 0;
      c.height = 0;
      page.cleanup();
    }
  } finally {
    void pdf.destroy();
  }
}

async function compressImageBlob(
  file: File,
  qualityPct: number,
  resizeMode: string,
  outMime: string,
  targetKb?: number
): Promise<{ blob: Blob; ext: string }> {
  const img = await loadImageFromBlob(file);
  const { w, h } = computeResize(img.naturalWidth, img.naturalHeight, resizeMode);
  const unchangedSize = w === img.naturalWidth && h === img.naturalHeight;
  const origExt = getExtension(file.name) || (file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg');

  const mime =
    outMime === 'original'
      ? file.type || 'image/jpeg'
      : outMime === 'auto'
      ? 'image/webp'
      : outMime === 'pdf'
      ? 'image/jpeg'
      : outMime;

  const canKeepOriginal = unchangedSize && (outMime === 'original' || outMime === 'auto' || mime === file.type);

  // If the original file already fits under the target KB and no format/resize change is forced, keep original directly
  if (canKeepOriginal && targetKb && targetKb > 0 && file.size <= targetKb * 1024) {
    return { blob: file, ext: origExt };
  }

  const c = document.createElement('canvas');
  const draw = (cw: number, ch: number) => {
    c.width = Math.max(1, cw);
    c.height = Math.max(1, ch);
    const ctx = c.getContext('2d')!;
    if (mime === 'image/jpeg') {
      // JPEG has no alpha: paint white first, otherwise transparent areas turn black
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(img, 0, 0, c.width, c.height);
  };
  draw(w, h);

  if (targetKb && targetKb > 0) {
    const limit = targetKb * 1024;
    if (mime === 'image/png') {
      // PNG ignores quality, so shrink the dimensions until it fits
      let scale = 1;
      let best = await encodeCanvas(c, mime);
      while (best.blob.size > limit && scale > 0.2) {
        scale *= 0.85;
        draw(Math.round(w * scale), Math.round(h * scale));
        best = await encodeCanvas(c, mime);
      }
      if (canKeepOriginal && best.blob.size >= file.size) {
        return { blob: file, ext: origExt };
      }
      return { blob: best.blob, ext: best.ext };
    }
    let lo = 0.1;
    let hi = 0.95;
    let best = await encodeCanvas(c, mime, 0.1);
    for (let step = 0; step < 6; step++) {
      const mid = (lo + hi) / 2;
      const candidate = await encodeCanvas(c, mime, mid);
      if (candidate.blob.size <= limit) {
        best = candidate;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    if (canKeepOriginal && best.blob.size >= file.size) {
      return { blob: file, ext: origExt };
    }
    return { blob: best.blob, ext: best.ext };
  }

  const res = await encodeCanvas(c, mime, qualityPct / 100);
  if (canKeepOriginal && res.blob.size >= file.size) {
    return { blob: file, ext: origExt };
  }
  return { blob: res.blob, ext: res.ext };
}

function revokeItemUrls(item: MediaQueueItem) {
  if (item.origUrl) URL.revokeObjectURL(item.origUrl);
  if (item.outUrl) URL.revokeObjectURL(item.outUrl);
  if (item.docInfo?.thumbUrl) URL.revokeObjectURL(item.docInfo.thumbUrl);
  item.docChanges?.forEach((d) => {
    URL.revokeObjectURL(d.origUrl);
    URL.revokeObjectURL(d.outUrl);
  });
}

const LOSSY_AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wma'];

export const MediaForgeModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask, setLightbox, companionUrl, addToVault } = useApp();

  const [tab, setTab] = useState<ForgeTab>('convert');
  const [items, setItems] = useState<MediaQueueItem[]>([]);
  const [imageEstimates, setImageEstimates] = useState<Record<string, { size?: number; loading: boolean; error?: boolean }>>({});
  const [convertImageEstimates, setConvertImageEstimates] = useState<Record<string, { size?: number; loading: boolean; error?: boolean }>>({});
  const [filePreview, setFilePreview] = useState<{
    name: string;
    size: number;
    mime: string;
    file: File;
    loading: boolean;
    office?: OfficePreviewData;
    text?: string;
    error?: string;
  } | null>(null);
  const [previewTab, setPreviewTab] = useState<'content' | 'images'>('content');

  const closeFilePreview = () => {
    setFilePreview((prev) => {
      if (prev?.office) {
        const urls = new Set<string>();
        if (prev.office.thumbUrl) urls.add(prev.office.thumbUrl);
        prev.office.images.forEach((im) => urls.add(im.url));
        prev.office.slides?.forEach((s) => {
          if (s.bgImgUrl) urls.add(s.bgImgUrl);
          s.elements.forEach((el) => el.imgUrl && urls.add(el.imgUrl));
        });
        urls.forEach((u) => URL.revokeObjectURL(u));
      }
      return null;
    });
  };

  useEffect(() => {
    if (!filePreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeFilePreview();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filePreview]);

  const openFilePreview = async (item: MediaQueueItem) => {
    if ((item.kind === 'image' || item.kind === 'video' || item.kind === 'audio') && item.origUrl) {
      const mediaQueue = items.filter(
        (x): x is MediaQueueItem & { kind: 'image' | 'video' | 'audio'; origUrl: string } =>
          (x.kind === 'image' || x.kind === 'video' || x.kind === 'audio') && Boolean(x.origUrl)
      );
      const slides = mediaQueue.map((x) => ({
        url: x.outUrl || x.origUrl,
        title: x.name,
        kind: x.kind,
      }));
      const startIdx = Math.max(0, mediaQueue.findIndex((x) => x.id === item.id));
      const active = slides[startIdx] || { url: item.outUrl || item.origUrl, title: item.name, kind: item.kind };
      setLightbox({ ...active, items: slides, index: startIdx });
      return;
    }
    closeFilePreview();
    setPreviewTab('content');
    setFilePreview({
      name: item.name,
      size: item.file.size,
      mime: item.file.type || getExtension(item.name).toUpperCase() || 'FILE',
      file: item.file,
      loading: true,
    });
    try {
      if (item.kind === 'document') {
        const office = await previewOfficeFile(item.file);
        setFilePreview({
          name: item.name,
          size: item.file.size,
          mime: item.file.type || office.type.toUpperCase(),
          file: item.file,
          loading: false,
          office,
        });
        return;
      }
      const isTextLike =
        item.file.type.startsWith('text/') ||
        /\.(txt|md|json|csv|xml|html?|css|js|ts|tsx|jsx|py|yml|yaml|ini|log|sql)$/i.test(item.name);
      if (isTextLike) {
        const raw = await item.file.slice(0, 120000).text();
        setFilePreview({
          name: item.name,
          size: item.file.size,
          mime: item.file.type || 'text/plain',
          file: item.file,
          loading: false,
          text: item.file.size > 120000 ? `${raw}\n\n... (แสดง 120 KB แรก)` : raw,
        });
        return;
      }
      setFilePreview({
        name: item.name,
        size: item.file.size,
        mime: item.file.type || 'application/octet-stream',
        file: item.file,
        loading: false,
      });
    } catch (err) {
      setFilePreview({
        name: item.name,
        size: item.file.size,
        mime: item.file.type || 'FILE',
        file: item.file,
        loading: false,
        error: (err as Error).message || 'ไม่สามารถอ่านเนื้อหาภายในไฟล์นี้ได้',
      });
    }
  };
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
  const [docConvMode, setDocConvMode] = useState<'pdf' | 'pages' | 'extract'>('pdf');
  const [docPageFormat, setDocPageFormat] = useState<'jpeg' | 'png' | 'webp'>('jpeg');
  const [companionState, setCompanionState] = useState<CompanionOfficeState>('checking');

  // Compress settings
  const [preset, setPreset] = useState<PresetId>('balanced');
  const [cmpQuality, setCmpQuality] = useState(75);
  const [cmpResize, setCmpResize] = useState('1');
  const [cmpFormat, setCmpFormat] = useState('auto');
  const [cmpBundleOutput, setCmpBundleOutput] = useState<OutEntry[]>([]);
  const [cmpBundledAllImages, setCmpBundledAllImages] = useState(false);
  const [targetKb, setTargetKb] = useState(500);
  const [vidHeight, setVidHeight] = useState(720);
  const [vidBitrate, setVidBitrate] = useState(1200000);
  const [audCmpFormat, setAudCmpFormat] = useState<'mp3' | 'm4a' | 'ogg'>('mp3');
  const [audCmpBitrate, setAudCmpBitrate] = useState(128);
  const [cmpPngToJpeg, setCmpPngToJpeg] = useState(true);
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
    const importCtrl = new AbortController();
    const taskId = startTask('กำลังนำเข้าไฟล์เข้า Media Forge', 'media', undefined, () => importCtrl.abort());
    const added: MediaQueueItem[] = [];
    let sawVideo = false;

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const lower = f.name.toLowerCase();
      updateTask(taskId, { progress: Math.round((i / files.length) * 100), detail: f.name });

      if (lower.endsWith('.docx') || lower.endsWith('.pptx') || lower.endsWith('.xlsx')) {
        // Keep the Office file whole — each mode decides what to do with it
        try {
          const docInfo = await inspectOfficeFile(f);
          added.push({
            id: uid('mf'),
            name: f.name,
            file: f,
            kind: 'document',
            sourceTag: docInfo.type.toUpperCase(),
            docInfo,
            status: 'idle',
          });
        } catch {
          notify(`เปิดไฟล์ ${f.name} ไม่สำเร็จ (ไฟล์อาจเสียหรือติดรหัสผ่าน)`, 'warning');
        }
      } else if (lower.endsWith('.zip')) {
        try {
          const zip = await JSZip.loadAsync(f);
          const tag = 'ZIP';
          const entries = Object.entries(zip.files)
            .filter(([p, e]) => !e.dir && !p.startsWith('__MACOSX/') && !p.split('/').pop()?.startsWith('._'))
            .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
          for (const [path, entry] of entries) {
            const base = path.split('/').pop() || 'extracted';
            const extLow = base.toLowerCase();
            if (/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(extLow)) {
              const blob = await entry.async('blob');
              const item = await pushImageFile(new File([blob], base, { type: blob.type || 'image/png' }), tag);
              if (item) added.push(item);
            } else if (getOfficeType(base)) {
              const blob = await entry.async('blob');
              const docFile = new File([blob], base, { type: blob.type || 'application/octet-stream' });
              const info = await inspectOfficeFile(docFile).catch(() => null);
              if (info) {
                added.push({
                  id: uid('mf'),
                  name: base,
                  file: docFile,
                  kind: 'document',
                  sourceTag: tag,
                  docInfo: info,
                  status: 'idle',
                });
              }
            } else if (isVideoFile(new File([], base))) {
              const blob = await entry.async('blob');
              const vf = new File([blob], base, { type: blob.type || 'video/mp4' });
              sawVideo = true;
              added.push({
                id: uid('mf'),
                name: base,
                file: vf,
                kind: 'video',
                sourceTag: tag,
                origUrl: URL.createObjectURL(vf),
                durationLoading: true,
                status: 'idle',
              });
            } else if (isAudioFile(new File([], base))) {
              const blob = await entry.async('blob');
              const af = new File([blob], base, { type: blob.type || 'audio/mpeg' });
              added.push({
                id: uid('mf'),
                name: base,
                file: af,
                kind: 'audio',
                sourceTag: tag,
                origUrl: URL.createObjectURL(af),
                durationLoading: true,
                status: 'idle',
              });
            } else if (extLow.endsWith('.pdf')) {
              const buf = await entry.async('arraybuffer');
              await renderPdfPages(buf, 1.8, async (c, p) => {
                const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.92));
                if (blob) {
                  const item = await pushImageFile(
                    new File([blob], `${getBaseName(base)}_p${String(p).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }),
                    'ZIP›PDF'
                  );
                  if (item) added.push(item);
                }
              }).catch(() => {});
            } else {
              const blob = await entry.async('blob');
              added.push({
                id: uid('mf'),
                name: base,
                file: new File([blob], base, { type: blob.type || 'application/octet-stream' }),
                kind: 'other',
                sourceTag: tag,
                status: 'idle',
              });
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
          await renderPdfPages(
            await f.arrayBuffer(),
            1.8,
            async (c, p, total) => {
              updateTask(taskId, {
                progress: Math.round(((i + p / Math.max(1, total)) / files.length) * 95),
                detail: `${f.name} (หน้า ${p}/${total})`,
              });
              const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.9));
              if (blob) {
                const item = await pushImageFile(
                  new File([blob], `${getBaseName(f.name)}_p${String(p).padStart(2, '0')}.jpg`, {
                    type: 'image/jpeg',
                  }),
                  'PDF'
                );
                if (item) added.push(item);
              }
            },
            importCtrl.signal
          );
        } catch (err) {
          if (importCtrl.signal.aborted) {
            notify('ยกเลิกการนำเข้า PDF แล้ว', 'warning');
            break;
          }
          notify(`แยกหน้า PDF ${f.name} ไม่สำเร็จ (${(err as Error).message || 'ไฟล์อาจเสียหาย'})`, 'warning');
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
      added.forEach((item) => {
        void probeMediaFile(item.file).then(async (meta) => {
          let duration = meta.durationSec;
          if (!duration && (item.kind === 'audio' || item.kind === 'video')) {
            duration = (await readMediaDuration(item.file)) ?? undefined;
          }
          setItems((prev) =>
            prev.map((current) =>
              current.id === item.id
                ? {
                    ...current,
                    meta,
                    width: current.width || meta.width,
                    height: current.height || meta.height,
                    duration: duration ?? current.duration,
                    durationLoading: false,
                  }
                : current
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
  const docItems = items.filter((i) => i.kind === 'document');
  const imageEstimateItems = imageItems.filter((item) => item.status === 'idle' || item.status === 'error');
  const videoItems = items.filter((i) => i.kind === 'video');
  const audioItems = items.filter((i) => i.kind === 'audio');
  const convertibleCount = imageItems.length + videoItems.length + audioItems.length + docItems.length;
  const imageEstimateKey = imageEstimateItems.map((item) => item.id).join('|');

  useEffect(() => {
    if (docItems.length === 0) return;
    let active = true;
    setCompanionState('checking');
    void checkCompanionOffice(companionUrl).then((s) => active && setCompanionState(s));
    return () => {
      active = false;
    };
  }, [docItems.length > 0, companionUrl, tab]);

  useEffect(() => {
    if (tab !== 'compress' || busyMode !== 'idle' || imageEstimateItems.length === 0) return;
    let active = true;
    const sampleItems = imageEstimateItems.slice(0, 12);
    const timer = window.setTimeout(async () => {
      setImageEstimates((prev) => {
        const next = { ...prev };
        sampleItems.forEach((item) => (next[item.id] = { loading: true }));
        return next;
      });
      for (const item of sampleItems) {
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
    }, 320);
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
    if (convFormat === 'jpeg' || convFormat === 'pdf' || convFormat === 'docx' || convFormat === 'pptx') {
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

  const convertImageEstimateKey = imageItems.map((item) => item.id).join('|');
  const convertBundleMode = convFormat === 'docx' || convFormat === 'pptx' || (convFormat === 'pdf' && mergePdf);
  useEffect(() => {
    if (tab !== 'convert' || busyMode !== 'idle' || imageItems.length === 0 || convertBundleMode) return;
    let active = true;
    const sampleItems = imageItems.slice(0, 12);
    const timer = window.setTimeout(async () => {
      setConvertImageEstimates((prev) => {
        const next = { ...prev };
        sampleItems.forEach((item) => (next[item.id] = { loading: true }));
        return next;
      });
      for (const item of sampleItems) {
        if (!active) break;
        try {
          const canvas = await renderConvertCanvas(item);
          const quality = convQuality / 100;
          let size: number;
          if (convFormat === 'base64') {
            size = new Blob([canvas.toDataURL('image/webp', quality)]).size;
          } else if (convFormat === 'pdf') {
            const { jsPDF } = await import('jspdf');
            const pdf = new jsPDF({
              unit: 'px',
              format: [canvas.width, canvas.height],
              orientation: canvas.width > canvas.height ? 'l' : 'p',
            });
            pdf.addImage(canvas.toDataURL('image/jpeg', quality), 'JPEG', 0, 0, canvas.width, canvas.height);
            size = pdf.output('blob').size;
          } else {
            const mime =
              convFormat === 'jpeg' ? 'image/jpeg' :
              convFormat === 'png' || convFormat === 'favicon' ? 'image/png' :
              convFormat === 'avif' ? 'image/avif' : 'image/webp';
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
            if (blob) {
              size = blob.size;
            } else {
              const fallback = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/webp', quality));
              size = fallback.size;
            }
          }
          if (!active) break;
          setConvertImageEstimates((prev) => ({ ...prev, [item.id]: { size, loading: false } }));
        } catch {
          if (active) setConvertImageEstimates((prev) => ({ ...prev, [item.id]: { loading: false, error: true } }));
        }
      }
    }, 320);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // Stable queue key prevents re-encoding image previews on unrelated state updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, busyMode, convertImageEstimateKey, convertBundleMode, convFormat, convQuality, convResize, convBg, convFilter]);

  const runConvert = async () => {
    if (!convertibleCount) {
      notify('โหมดแปลงไฟล์ต้องการไฟล์รูปภาพ วิดีโอ เสียง เอกสาร Office หรือแตกจาก PDF/ZIP/HEIC', 'warning');
      return;
    }
    // All Office types (.pptx, .docx, .xlsx) now have browser-side fallback when Companion is offline.
    setBusyMode('convert');
    const controller = new AbortController();
    abortRef.current = controller;
    const taskId = startTask('กำลังแปลงไฟล์ในคิว', 'media', undefined, () => controller.abort());
    const results: OutEntry[] = [];
    const q = convQuality / 100;

    try {
      if (imageItems.length > 0) {
        if (convFormat === 'pdf' && mergePdf) {
          const { jsPDF } = await import('jspdf');
          const pdf = new jsPDF({ unit: 'px', compress: true });
          for (let i = 0; i < imageItems.length; i++) {
            if (controller.signal.aborted) break;
            const c = await renderConvertCanvas(imageItems[i]);
            if (i === 0) pdf.deletePage(1);
            pdf.addPage([c.width, c.height], c.width > c.height ? 'l' : 'p');
            pdf.addImage(c.toDataURL('image/jpeg', q), 'JPEG', 0, 0, c.width, c.height);
            updateTask(taskId, { progress: Math.round(((i + 1) / convertibleCount) * 90) });
          }
          if (!controller.signal.aborted) {
            results.push({ name: `${prefix || 'MediaForge_'}${todayStamp()}.pdf`, blob: pdf.output('blob') });
          }
        } else if (convFormat === 'pptx') {
          const { default: PptxGenJS } = await import('pptxgenjs');
          const pptx = new PptxGenJS();
          pptx.layout = 'LAYOUT_16x9';
          for (let i = 0; i < imageItems.length; i++) {
            if (controller.signal.aborted) break;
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
          if (!controller.signal.aborted) {
            results.push({
              name: `${prefix || 'Slides_'}${todayStamp()}.pptx`,
              blob: (await pptx.write({ outputType: 'blob' })) as Blob,
            });
          }
        } else if (convFormat === 'docx') {
          const { Document, ImageRun, Packer, Paragraph } = await import('docx');
          const children: InstanceType<typeof Paragraph>[] = [];
          for (let i = 0; i < imageItems.length; i++) {
            if (controller.signal.aborted) break;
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
          if (!controller.signal.aborted) {
            results.push({
              name: `${prefix || 'Document_'}${todayStamp()}.docx`,
              blob: await Packer.toBlob(new Document({ sections: [{ children }] })),
            });
          }
        } else {
          // 4-way parallel image conversion (3x-4x faster on large batches!)
          const imgOut: (OutEntry | null)[] = new Array(imageItems.length).fill(null);
          let cursor = 0;
          let doneImgs = 0;
          let warnedFallback = false;
          const workers = Math.min(4, imageItems.length);
          await Promise.all(
            Array.from({ length: workers }, async () => {
              while (cursor < imageItems.length && !controller.signal.aborted) {
                const i = cursor++;
                const item = imageItems[i];
                const c = await renderConvertCanvas(item);
                const base = `${prefix}${getBaseName(item.name)}`;
                if (convFormat === 'base64') {
                  imgOut[i] = { name: `${base}.txt`, blob: new Blob([c.toDataURL('image/webp', q)], { type: 'text/plain' }) };
                } else if (convFormat === 'pdf') {
                  const { jsPDF } = await import('jspdf');
                  const pdf = new jsPDF({
                    unit: 'px',
                    format: [c.width, c.height],
                    orientation: c.width > c.height ? 'l' : 'p',
                  });
                  pdf.addImage(c.toDataURL('image/jpeg', q), 'JPEG', 0, 0, c.width, c.height);
                  imgOut[i] = { name: `${base}.pdf`, blob: pdf.output('blob') };
                } else if (convFormat === 'favicon') {
                  imgOut[i] = { name: `${base}.ico`, blob: await buildIco(c) };
                } else {
                  const mime =
                    convFormat === 'jpeg'
                      ? 'image/jpeg'
                      : convFormat === 'png'
                      ? 'image/png'
                      : convFormat === 'avif'
                      ? 'image/avif'
                      : 'image/webp';
                  const enc = await encodeCanvas(c, mime, q);
                  if (enc.fellBack && !warnedFallback) {
                    warnedFallback = true;
                    notify(`เบราว์เซอร์นี้เข้ารหัส ${convFormat.toUpperCase()} ไม่ได้ — บันทึกเป็น ${enc.ext.toUpperCase()} แทน`, 'warning');
                  }
                  imgOut[i] = { name: `${base}.${enc.ext}`, blob: enc.blob };
                }
                doneImgs++;
                updateTask(taskId, {
                  progress: Math.round((doneImgs / convertibleCount) * 90),
                  detail: `แปลงรูป ${doneImgs}/${imageItems.length} ไฟล์ (4 เธรด)`,
                });
              }
            })
          );
          for (const entry of imgOut) {
            if (entry) results.push(entry);
          }
        }
      }

      // --- Office documents (kept whole in the queue) ---
      for (let i = 0; i < docItems.length; i++) {
        if (controller.signal.aborted) break;
        const item = docItems[i];
        const setDoc = (patch: Partial<MediaQueueItem>) =>
          setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, ...patch } : x)));
        const docBase = `${prefix}${getBaseName(item.name)}`;
        const progressBase = imageItems.length + i;
        try {
          if (docConvMode === 'extract') {
            setDoc({ status: 'working', progress: 30, statusMsg: 'กำลังแตกรูปที่ฝังอยู่...' });
            const imgs = await extractOfficeImages(item.file);
            imgs.forEach((f) => results.push({ name: `${docBase}_${f.name}`, blob: f }));
            setDoc({ status: 'done', progress: 100, outMode: 'convert', statusMsg: '', outNote: `แตกได้ ${imgs.length} รูป` });
          } else if (companionState !== 'ready') {
            const officeKind = item.docInfo?.type || getOfficeType(item.name);
            const pageCanvases: HTMLCanvasElement[] = [];

            if (officeKind === 'pptx') {
              setDoc({ status: 'working', progress: 15, statusMsg: 'กำลังเรนเดอร์สไลด์ในเบราว์เซอร์...' });
              updateTask(taskId, { detail: `${item.name}: เรนเดอร์สไลด์ในเบราว์เซอร์` });
              const preview = await previewOfficeFile(item.file);
              const slides = preview.slides || [];
              if (!slides.length) throw new Error('ไม่พบสไลด์ในไฟล์ PPTX นี้');
              try {
                for (let s = 0; s < slides.length; s++) {
                  if (controller.signal.aborted) break;
                  const slideUrl = await renderPptxSlideThumb(slides[s], 1600);
                  if (!slideUrl) continue;
                  const blob = await (await fetch(slideUrl)).blob();
                  URL.revokeObjectURL(slideUrl);
                  const img = await loadImageFromBlob(blob);
                  const c = document.createElement('canvas');
                  c.width = img.naturalWidth;
                  c.height = img.naturalHeight;
                  const ctx = c.getContext('2d')!;
                  ctx.fillStyle = '#ffffff';
                  ctx.fillRect(0, 0, c.width, c.height);
                  ctx.drawImage(img, 0, 0);
                  pageCanvases.push(c);
                  setDoc({ progress: 15 + Math.round(((s + 1) / slides.length) * 55), statusMsg: `เรนเดอร์สไลด์ ${s + 1}/${slides.length}` });
                }
              } finally {
                if (preview.thumbUrl) URL.revokeObjectURL(preview.thumbUrl);
                preview.images.forEach((im) => URL.revokeObjectURL(im.url));
                slides.forEach((sl) => {
                  if (sl.bgImgUrl) URL.revokeObjectURL(sl.bgImgUrl);
                  sl.elements.forEach((el) => el.imgUrl && URL.revokeObjectURL(el.imgUrl));
                });
              }
            } else if (officeKind === 'docx') {
              setDoc({ status: 'working', progress: 15, statusMsg: 'กำลังเรนเดอร์เอกสาร Word ในเบราว์เซอร์...' });
              updateTask(taskId, { detail: `${item.name}: เรนเดอร์ Word ในเบราว์เซอร์` });
              const [{ renderAsync }, html2canvasMod] = await Promise.all([
                import('docx-preview'),
                import('html2canvas'),
              ]);
              const html2canvas = html2canvasMod.default;
              const host = document.createElement('div');
              host.style.cssText = 'position:fixed;left:-10000px;top:0;width:900px;background:#ffffff;color:#111827;z-index:-1;';
              document.body.appendChild(host);
              try {
                await renderAsync(await item.file.arrayBuffer(), host, undefined, {
                  inWrapper: true,
                  breakPages: true,
                  ignoreWidth: false,
                  ignoreHeight: false,
                });
                const sections = Array.from(host.querySelectorAll('section.docx')) as HTMLElement[];
                const targets = sections.length > 0 ? sections : [host];
                for (let p = 0; p < targets.length; p++) {
                  if (controller.signal.aborted) break;
                  const canvas = await html2canvas(targets[p], {
                    scale: 1.6,
                    backgroundColor: '#ffffff',
                    useCORS: true,
                    logging: false,
                  });
                  pageCanvases.push(canvas);
                  setDoc({ progress: 20 + Math.round(((p + 1) / targets.length) * 55), statusMsg: `เรนเดอร์หน้า ${p + 1}/${targets.length}` });
                }
              } finally {
                host.remove();
              }
            } else if (officeKind === 'xlsx') {
              setDoc({ status: 'working', progress: 15, statusMsg: 'กำลังเรนเดอร์ตาราง Excel ในเบราว์เซอร์...' });
              updateTask(taskId, { detail: `${item.name}: เรนเดอร์ Excel ในเบราว์เซอร์` });
              const [preview, html2canvasMod] = await Promise.all([
                previewOfficeFile(item.file),
                import('html2canvas'),
              ]);
              const html2canvas = html2canvasMod.default;
              const host = document.createElement('div');
              host.style.cssText = 'position:fixed;left:-10000px;top:0;width:1100px;background:#ffffff;color:#111827;padding:24px;font-family:"IBM Plex Sans Thai","Segoe UI",sans-serif;z-index:-1;';
              document.body.appendChild(host);
              try {
                const secs = preview.sections.length ? preview.sections : [{ title: item.name, lines: ['(ไม่พบข้อมูลในชีต)'] }];
                for (let s = 0; s < secs.length; s++) {
                  if (controller.signal.aborted) break;
                  const sec = secs[s];
                  host.innerHTML = '';
                  const h2 = document.createElement('h2');
                  h2.textContent = sec.title;
                  h2.style.cssText = 'font-size:18px;font-weight:700;margin:0 0 12px 0;color:#0f172a;';
                  host.appendChild(h2);
                  const table = document.createElement('table');
                  table.style.cssText = 'width:100%;border-collapse:collapse;font-size:12px;';
                  const tableRows =
                    sec.rows && sec.rows.length > 0
                      ? sec.rows.slice(0, 120)
                      : sec.lines.slice(0, 120).map((line) => line.split('\t'));
                  tableRows.forEach((cells, rowIdx) => {
                    const tr = document.createElement('tr');
                    if (rowIdx === 0) tr.style.background = '#f1f5f9';
                    cells.forEach((cell) => {
                      const td = document.createElement('td');
                      td.textContent = cell;
                      td.style.cssText = 'border:1px solid #cbd5e1;padding:5px 8px;text-align:left;vertical-align:top;';
                      tr.appendChild(td);
                    });
                    table.appendChild(tr);
                  });
                  host.appendChild(table);
                  const canvas = await html2canvas(host, {
                    scale: 1.5,
                    backgroundColor: '#ffffff',
                    logging: false,
                  });
                  pageCanvases.push(canvas);
                  setDoc({ progress: 20 + Math.round(((s + 1) / secs.length) * 55), statusMsg: `เรนเดอร์ชีต ${s + 1}/${secs.length}` });
                }
              } finally {
                host.remove();
                if (preview.thumbUrl) URL.revokeObjectURL(preview.thumbUrl);
                preview.images.forEach((im) => URL.revokeObjectURL(im.url));
              }
            } else {
              throw new Error('ไม่รองรับการแปลงเอกสารประเภทนี้ในเบราว์เซอร์');
            }

            if (!controller.signal.aborted && pageCanvases.length > 0) {
              if (docConvMode === 'pdf') {
                const { jsPDF } = await import('jspdf');
                const pdf = new jsPDF({ unit: 'px', compress: true });
                for (let p = 0; p < pageCanvases.length; p++) {
                  const c = pageCanvases[p];
                  if (p === 0) pdf.deletePage(1);
                  pdf.addPage([c.width, c.height], c.width > c.height ? 'l' : 'p');
                  pdf.addImage(c.toDataURL('image/jpeg', q), 'JPEG', 0, 0, c.width, c.height);
                }
                const pdfBlob = pdf.output('blob');
                results.push({ name: `${docBase}.pdf`, blob: pdfBlob });
                setDoc({ status: 'done', progress: 100, outMode: 'convert', statusMsg: '', outNote: `PDF (เบราว์เซอร์) • ${formatBytes(pdfBlob.size)}` });
              } else {
                const mime = docPageFormat === 'png' ? 'image/png' : docPageFormat === 'webp' ? 'image/webp' : 'image/jpeg';
                for (let p = 0; p < pageCanvases.length; p++) {
                  const enc = await encodeCanvas(pageCanvases[p], mime, q);
                  results.push({ name: `${docBase}_${String(p + 1).padStart(2, '0')}.${enc.ext}`, blob: enc.blob });
                }
                setDoc({ status: 'done', progress: 100, outMode: 'convert', statusMsg: '', outNote: `แยกได้ ${pageCanvases.length} หน้า (เบราว์เซอร์)` });
              }
            }
          } else {
            setDoc({ status: 'working', progress: 10, statusMsg: 'ส่งให้ Microsoft Office สร้าง PDF...' });
            updateTask(taskId, { detail: `${item.name}: กำลังสร้าง PDF ด้วย Office` });
            const pdfBlob = await officeToPdfViaCompanion(item.file, companionUrl, controller.signal);
            if (docConvMode === 'pdf') {
              results.push({ name: `${docBase}.pdf`, blob: pdfBlob });
              setDoc({ status: 'done', progress: 100, outMode: 'convert', statusMsg: '', outNote: `PDF • ${formatBytes(pdfBlob.size)}` });
            } else {
              const mime = docPageFormat === 'png' ? 'image/png' : docPageFormat === 'webp' ? 'image/webp' : 'image/jpeg';
              let pageCount = 0;
              await renderPdfPages(
                await pdfBlob.arrayBuffer(),
                2,
                async (canvas, p, total) => {
                  const enc = await encodeCanvas(canvas, mime, q);
                  results.push({ name: `${docBase}_${String(p).padStart(2, '0')}.${enc.ext}`, blob: enc.blob });
                  pageCount = total;
                  const pct = 40 + Math.round((p / total) * 60);
                  setDoc({ progress: pct, statusMsg: `แยกหน้า ${p}/${total}` });
                  updateTask(taskId, {
                    progress: Math.round(((progressBase + p / total) / convertibleCount) * 95),
                    detail: `${item.name}: หน้า ${p}/${total}`,
                  });
                },
                controller.signal
              );
              setDoc({ status: 'done', progress: 100, outMode: 'convert', statusMsg: '', outNote: `แยกได้ ${pageCount} หน้า` });
            }
          }
        } catch (err) {
          if (controller.signal.aborted) break;
          setDoc({ status: 'error', statusMsg: (err as Error).message || 'แปลงเอกสารไม่สำเร็จ' });
        }
        updateTask(taskId, { progress: Math.round(((progressBase + 1) / convertibleCount) * 95) });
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
                progress: Math.round(((imageItems.length + docItems.length + i + pct / 100) / convertibleCount) * 95),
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
                    outMode: 'convert',
                    keptOriginal: false,
                    outNote: undefined,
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
    setCmpBundleOutput([]); setCmpBundledAllImages(false);
    const controller = new AbortController();
    abortRef.current = controller;
    const taskId = startTask('กำลังบีบอัดไฟล์ทั้งหมด', 'media', undefined, () => controller.abort());
    let okCount = 0;
    let errCount = 0;
    const compressedImgBlobs: { blob: Blob; name: string; sourceTag: string; origName: string }[] = [];

    const imgQueue = items.filter((x) => x.kind === 'image');
    const nonImgQueue = items.filter((x) => x.kind !== 'image');
    const imgOutSlots: ({ blob: Blob; name: string; sourceTag: string; origName: string } | null)[] = new Array(
      imgQueue.length
    ).fill(null);
    let completedTotal = 0;

    // 1. 4-way parallel image compression (3x-4x faster on large batches!)
    if (imgQueue.length > 0) {
      let imgCursor = 0;
      const workers = Math.min(4, imgQueue.length);
      await Promise.all(
        Array.from({ length: workers }, async () => {
          while (imgCursor < imgQueue.length && !controller.signal.aborted) {
            const idx = imgCursor++;
            const item = imgQueue[idx];
            setItems((prev) =>
              prev.map((x) => (x.id === item.id ? { ...x, status: 'working', progress: 20, statusMsg: 'กำลังบีบอัด...' } : x))
            );
            try {
              const res = await compressImageBlob(
                item.file,
                cmpQuality,
                cmpResize,
                cmpFormat,
                preset === 'target' ? targetKb : undefined
              );
              let outBlob: Blob = res.blob;
              let outName = `${prefix || 'min_'}${getBaseName(item.name)}.${res.ext}`;
              imgOutSlots[idx] = { blob: outBlob, name: outName, sourceTag: item.sourceTag, origName: item.name };
              const allowKeepOriginal = cmpFormat === 'auto' || cmpFormat === 'original';
              let keptOriginal = false;
              let doneNote = '';
              if (allowKeepOriginal && outBlob.size >= item.file.size) {
                outBlob = item.file;
                outName = `${prefix || 'min_'}${item.name}`;
                keptOriginal = true;
                doneNote = 'ต้นฉบับเล็กกว่าแล้ว — ใช้ไฟล์เดิม';
              }
              const outUrl = URL.createObjectURL(outBlob);
              okCount++;
              setItems((prev) =>
                prev.map((x) => {
                  if (x.id !== item.id) return x;
                  if (x.outUrl) URL.revokeObjectURL(x.outUrl);
                  return {
                    ...x,
                    status: 'done',
                    progress: 100,
                    statusMsg: '',
                    outNote: doneNote,
                    outBlob,
                    outName,
                    outUrl,
                    outMode: 'compress',
                    keptOriginal,
                  };
                })
              );
            } catch (err) {
              errCount++;
              setItems((prev) =>
                prev.map((x) =>
                  x.id === item.id ? { ...x, status: 'error', statusMsg: (err as Error).message || 'บีบอัดไม่สำเร็จ' } : x
                )
              );
            }
            completedTotal++;
            updateTask(taskId, {
              progress: Math.round((completedTotal / items.length) * 90),
              detail: `บีบอัดรูป ${completedTotal}/${items.length} ไฟล์ (4 เธรด)`,
            });
          }
        })
      );
      for (const slot of imgOutSlots) {
        if (slot) compressedImgBlobs.push(slot);
      }
    }

    // 2. Sequential video / audio / office compression (safe for single FFmpeg WASM worker)
    for (let i = 0; i < nonImgQueue.length; i++) {
      if (controller.signal.aborted) break;
      const item = nonImgQueue[i];
      const baseIdx = imgQueue.length + i;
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
        progress: Math.round((baseIdx / items.length) * 90),
        detail: `${baseIdx + 1}/${items.length}: ${item.name}`,
      });

      try {
        let outBlob: Blob = item.file;
        let outName = `${prefix || 'min_'}${item.name}`;
        let doneNote = '';
        let docChanges: CompareEntry[] | undefined;
        let allowKeepOriginal = true;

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
          compressedImgBlobs.push({ blob: outBlob, name: outName, sourceTag: item.sourceTag, origName: item.name });
          // An explicitly chosen output format is respected even if it ends up larger
          allowKeepOriginal = cmpFormat === 'auto' || cmpFormat === 'original';
        } else if (item.kind === 'document') {
          const res = await compressOfficeFile(item.file, {
            quality: preset === 'target' ? 60 : cmpQuality,
            resizeMode: preset === 'target' ? 'fhd' : cmpResize,
            convertOpaquePng: cmpPngToJpeg,
            signal: controller.signal,
            onProgress: (pct, msg) => {
              setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, progress: pct, statusMsg: msg } : x)));
              updateTask(taskId, {
                progress: Math.round(((baseIdx + pct / 100) / items.length) * 90),
                detail: `${item.name}: ${msg}`,
              });
            },
          });
          outBlob = res.blob;
          outName = `${prefix || 'min_'}${item.name}`;
          docChanges = res.changes.map((c, idx) => ({
            id: `${item.id}_${idx}`,
            name: `${item.name} › ${c.path.split('/').pop()}`,
            origUrl: URL.createObjectURL(c.before),
            outUrl: URL.createObjectURL(c.after),
            beforeSize: c.before.size,
            afterSize: c.after.size,
          }));
          doneNote = `บีบอัดรูปในไฟล์ ${res.changes.length} รูป${res.skipped ? ` • คงเดิม ${res.skipped} รูป` : ''}`;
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
                progress: Math.round(((baseIdx + pct / 100) / items.length) * 90),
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
                progress: Math.round(((baseIdx + pct / 100) / items.length) * 90),
                detail: `${item.name}: ${msg}`,
              });
            },
            preset === 'target'
          );
          outBlob = audRes.blob;
          outName = `${prefix || 'min_'}${getBaseName(item.name)}.${audRes.ext}`;
          // Only fall back to the original when it is the same format the user asked for
          allowKeepOriginal = getExtension(item.name) === audRes.ext;
        } else {
          doneNote = 'พร้อมบีบอัดด้วย ZIP DEFLATE Level 9 ตอนดาวน์โหลด';
          allowKeepOriginal = false;
        }

        let keptOriginal = false;
        if (allowKeepOriginal && item.kind !== 'other' && outBlob.size >= item.file.size) {
          docChanges?.forEach((d) => {
            URL.revokeObjectURL(d.origUrl);
            URL.revokeObjectURL(d.outUrl);
          });
          docChanges = undefined;
          outBlob = item.file;
          outName = `${prefix || 'min_'}${item.name}`;
          keptOriginal = true;
          doneNote = 'ต้นฉบับเล็กกว่าแล้ว — ใช้ไฟล์เดิม';
        }

        const outUrl =
          item.kind === 'image' || item.kind === 'video' || item.kind === 'audio'
            ? URL.createObjectURL(outBlob)
            : undefined;
        okCount++;
        setItems((prev) =>
          prev.map((x) => {
            if (x.id !== item.id) return x;
            x.docChanges?.forEach((d) => {
              URL.revokeObjectURL(d.origUrl);
              URL.revokeObjectURL(d.outUrl);
            });
            if (x.outUrl) URL.revokeObjectURL(x.outUrl);
            return {
              ...x,
              status: 'done',
              progress: 100,
              statusMsg: '',
              outNote: doneNote,
              outBlob,
              outName,
              outUrl,
              outMode: 'compress',
              keptOriginal,
              docChanges,
            };
          })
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

    // Re-bundle PDF pages back into .pdf (even when mixed with normal photos/videos!),
    // or bundle ALL images into 1 PDF if user explicitly chose cmpFormat === 'pdf'.
    const shouldBundleAll = cmpFormat === 'pdf' && compressedImgBlobs.length > 0;
    const pdfOnlyBlobs = compressedImgBlobs.filter((x) => x.sourceTag === 'PDF' || x.sourceTag === 'ZIP›PDF');
    const shouldBundlePdfGroups =
      !shouldBundleAll && (cmpFormat === 'original' || cmpFormat === 'auto') && pdfOnlyBlobs.length > 0;

    if (!controller.signal.aborted && (shouldBundleAll || shouldBundlePdfGroups)) {
      try {
        updateTask(taskId, { progress: 94, detail: 'กำลังรวมหน้าเป็นไฟล์ PDF ที่บีบอัดแล้ว...' });
        const blobToJpegDataUrl = async (blob: Blob, img: HTMLImageElement): Promise<string> => {
          if (blob.type === 'image/jpeg') {
            return new Promise<string>((res) => {
              const r = new FileReader();
              r.onload = () => res(String(r.result));
              r.readAsDataURL(blob);
            });
          }
          const c = document.createElement('canvas');
          c.width = img.naturalWidth;
          c.height = img.naturalHeight;
          const ctx = c.getContext('2d')!;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0);
          const url = c.toDataURL('image/jpeg', Math.max(0.5, cmpQuality / 100));
          c.width = 0;
          c.height = 0;
          return url;
        };

        const groups = new Map<string, typeof compressedImgBlobs>();
        if (shouldBundleAll) {
          const firstPdf = compressedImgBlobs.find((x) => x.sourceTag === 'PDF' || x.sourceTag === 'ZIP›PDF');
          const baseName = firstPdf
            ? firstPdf.origName.replace(/_p\d+\.[^.]+$/i, '')
            : `MediaForge_${todayStamp()}`;
          groups.set(baseName, compressedImgBlobs);
        } else {
          for (const entry of pdfOnlyBlobs) {
            const baseName = entry.origName.replace(/_p\d+\.[^.]+$/i, '') || `MediaForge_${todayStamp()}`;
            const arr = groups.get(baseName) || [];
            arr.push(entry);
            groups.set(baseName, arr);
          }
        }

        const builtPdfs: OutEntry[] = [];
        const { jsPDF } = await import('jspdf');
        for (const [baseName, pages] of groups.entries()) {
          if (controller.signal.aborted) break;
          const pdf = new jsPDF({ unit: 'px', compress: true });
          for (let i = 0; i < pages.length; i++) {
            const img = await loadImageFromBlob(pages[i].blob);
            const dataUrl = await blobToJpegDataUrl(pages[i].blob, img);
            if (i === 0) pdf.deletePage(1);
            pdf.addPage([img.naturalWidth, img.naturalHeight], img.naturalWidth > img.naturalHeight ? 'l' : 'p');
            pdf.addImage(dataUrl, 'JPEG', 0, 0, img.naturalWidth, img.naturalHeight);
          }
          builtPdfs.push({
            name: `${prefix || 'min_'}${baseName}.pdf`,
            blob: pdf.output('blob'),
          });
        }
        if (!controller.signal.aborted && builtPdfs.length > 0) {
          setCmpBundleOutput(builtPdfs);
          setCmpBundledAllImages(shouldBundleAll);
        }
      } catch {
        notify('รวมไฟล์ PDF ไม่สำเร็จ (ยังดาวน์โหลดไฟล์แยกรายการได้)', 'warning');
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

  // Only results produced by the Compress mode count as "compressed" (convert results are format changes)
  const doneCompressed = items.filter(
    (i) => i.status === 'done' && i.outMode === 'compress' && i.outBlob && i.outName
  );
  const activeOutputs: OutEntry[] =
    tab === 'convert'
      ? convOutputs
      : cmpBundleOutput.length > 0
      ? [
          ...cmpBundleOutput,
          ...doneCompressed
            .filter((i) => {
              if (cmpBundledAllImages) return i.kind !== 'image';
              return !(i.kind === 'image' && (i.sourceTag === 'PDF' || i.sourceTag === 'ZIP›PDF'));
            })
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

  const doneImageItems: CompareEntry[] = doneCompressed.flatMap((i): CompareEntry[] =>
    i.kind === 'image' && i.origUrl && i.outUrl
      ? [
          {
            id: i.id,
            name: i.name,
            origUrl: i.origUrl,
            outUrl: i.outUrl,
            beforeSize: i.file.size,
            afterSize: i.outBlob?.size || 0,
          },
        ]
      : i.kind === 'document'
      ? i.docChanges || []
      : []
  );
  const compareIdx = Math.max(
    0,
    doneImageItems.findIndex((i) => i.id === compareId)
  );
  const compareItem = doneImageItems[compareIdx] || doneImageItems[0] || null;
  const hasVideo = items.some((i) => i.kind === 'video');
  const hasAudio = items.some((i) => i.kind === 'audio');
  const estimateByBitrate = (duration: number, bitrateBps: number) =>
    Math.ceil((duration * bitrateBps) / 8 + 16 * 1024);
  const estimateConvertMediaSize = (item: MediaQueueItem): number | undefined => {
    if (!item.duration) return undefined;
    if (item.kind === 'audio') {
      return estimateByBitrate(item.duration, audConvFormat === 'wav' ? 1411200 : 192000);
    }
    if (item.kind === 'video') {
      if (vidConvFormat === 'gif') return undefined;
      if (vidConvFormat === 'wav') return estimateByBitrate(item.duration, 1411200);
      if (vidConvFormat === 'mp3') return estimateByBitrate(item.duration, 192000);
      return estimateByBitrate(item.duration, vidConvBitrate + 128000);
    }
    return undefined;
  };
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
  const hasDocs = docItems.length > 0;
  const showImageCompress = imageItems.length > 0 || hasDocs || (!hasVideo && !hasAudio);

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
          {activeOutputs.length > 0 && (
            <button
              onClick={async () => {
                const outFiles = activeOutputs.map(
                  (o) => new File([o.blob], o.name, { type: o.blob.type || 'application/octet-stream' })
                );
                await addToVault(outFiles, 'media');
                notify(`เก็บ ${outFiles.length} ไฟล์ผลลัพธ์ลง Vault แล้ว`, 'success');
              }}
              className="studio-btn text-xs"
            >
              <FolderArchive size={14} /> เก็บลง Vault
            </button>
          )}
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
                  {(vidConvFormat === 'mp3' || vidConvFormat === 'wav') && (
                    <p className="text-[10px] text-[var(--text-muted)]">
                      ดึงเฉพาะเสียงออกมา (ตัดภาพทิ้ง) — ไม่ใช่การบีบอัดวิดีโอ ขนาดขึ้นกับความยาวเสียง
                      {vidConvFormat === 'mp3' ? ' (MP3 192 kbps ≈ 1.4 MB/นาที)' : ' (WAV ≈ 10 MB/นาที)'}
                    </p>
                  )}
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
                  {audConvFormat !== 'wav' &&
                    audioItems.some((a) => LOSSY_AUDIO_EXTS.includes(getExtension(a.name))) && (
                      <p className="text-[10px] text-amber-300/80">
                        ไฟล์เสียงที่บีบอัดมาแล้ว (MP3/M4A/OGG) ถ้าแปลงซ้ำคุณภาพจะลดลงเล็กน้อย และไฟล์มักไม่เล็กลง — แปลงเฉพาะตอนที่จำเป็นต้องใช้สกุลนั้น
                      </p>
                    )}
                </div>
              )}

              {docItems.length > 0 && (
                <div className="studio-elevated p-3 space-y-2 border-l-2 border-l-purple-400">
                  <div className="text-xs font-semibold text-purple-300">
                    แปลงเอกสาร Office ({docItems.length} ไฟล์)
                  </div>
                  <StudioSelect
                    value={docConvMode}
                    onChange={(v) => setDocConvMode(v as typeof docConvMode)}
                    options={[
                      { value: 'pdf', label: 'PDF ทั้งไฟล์ (หน้าตาตรงต้นฉบับ)' },
                      { value: 'pages', label: 'แยกเป็นรูปรายหน้า / รายสไลด์' },
                      { value: 'extract', label: 'แตกเฉพาะรูปที่ฝังอยู่ (ไฟล์ต้นฉบับ)' },
                    ]}
                  />
                  {docConvMode === 'pages' && (
                    <StudioSelect
                      value={docPageFormat}
                      onChange={(v) => setDocPageFormat(v as typeof docPageFormat)}
                      compact
                      options={[
                        { value: 'jpeg', label: 'JPG (คุณภาพตามสไลเดอร์)' },
                        { value: 'png', label: 'PNG (คมชัดสุด ไฟล์ใหญ่)' },
                        { value: 'webp', label: 'WebP (เล็กและชัด)' },
                      ]}
                    />
                  )}
                  {docConvMode !== 'extract' && (
                    <p
                      className={`text-[10px] ${
                        companionState === 'ready'
                          ? 'text-emerald-400'
                          : companionState === 'checking'
                          ? 'text-[var(--text-muted)]'
                          : 'text-amber-300'
                      }`}
                    >
                      {companionState === 'ready'
                        ? '✓ Local Companion + Microsoft Office พร้อม — เรนเดอร์ด้วย Office จริงในเครื่อง'
                        : companionState === 'checking'
                        ? 'กำลังตรวจ Local Companion...'
                        : companionState === 'no-office'
                        ? 'Companion เปิดอยู่ แต่ไม่พบ Microsoft Office ในเครื่อง'
                        : 'แปลงเอกสาร Office เป็น PDF/รูปในเบราว์เซอร์ได้ทันที (หรือเปิด เปิด_Local_Downloader.bat เพื่อให้ Microsoft Office เรนเดอร์ตรงต้นฉบับ 100%)'}
                      {companionState !== 'ready' && companionState !== 'checking' && (
                        <button
                          type="button"
                          onClick={() => {
                            setCompanionState('checking');
                            void checkCompanionOffice(companionUrl).then(setCompanionState);
                          }}
                          className="ml-1.5 underline hover:text-white"
                        >
                          ตรวจใหม่
                        </button>
                      )}
                    </p>
                  )}
                </div>
              )}

              {(imageItems.length > 0 || (videoItems.length === 0 && audioItems.length === 0 && docItems.length === 0)) && (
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

              {imageItems.length === 0 && (videoItems.length > 0 || audioItems.length > 0 || docItems.length > 0) && (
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
                  {hasDocs && (
                    <p className="text-[10px] text-[var(--text-muted)]">
                      ไฟล์ Office ไม่รองรับกำหนดขนาด — จะบีบรูปภายในที่คุณภาพ 60% และย่อไม่เกิน 1920px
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
                      {(imageItems.length > 0 || !hasDocs) && (
                      <StudioSelect
                        value={cmpFormat}
                        onChange={(v) => {
                          setCmpFormat(v);
                          setCmpBundleOutput([]); setCmpBundledAllImages(false);
                        }}
                        compact
                        options={[
                          { value: 'auto', label: 'Auto (WebP เล็กสุด)' },
                          { value: 'pdf', label: 'PDF (รวมเป็น PDF บีบอัดแล้ว)' },
                          { value: 'image/webp', label: 'WebP' },
                          { value: 'image/jpeg', label: 'JPEG / JPG' },
                          { value: 'image/png', label: 'PNG' },
                          { value: 'image/avif', label: 'AVIF' },
                          { value: 'original', label: 'คงสกุลเดิม' },
                        ]}
                      />
                      )}
                    </div>
                    {hasDocs && (
                      <div className="studio-elevated p-2.5 space-y-1.5 border-l-2 border-l-purple-400">
                        <div className="text-xs font-semibold text-purple-300">
                          ไฟล์ Office ({docItems.length}) — บีบรูปภายใน ได้ไฟล์เดิมกลับคืน
                        </div>
                        <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cmpPngToJpeg}
                            onChange={(e) => setCmpPngToJpeg(e.target.checked)}
                          />
                          แปลง PNG ที่ไม่โปร่งใสเป็น JPEG (เล็กลงมาก)
                        </label>
                        <p className="text-[10px] text-[var(--text-muted)]">
                          ใช้คุณภาพและการย่อด้านบน • ข้อความ/เลย์เอาต์/แอนิเมชันอยู่ครบ • รูปที่บีบแล้วไม่เล็กลงจะคงต้นฉบับไว้
                        </p>
                      </div>
                    )}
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
                  beforeLabel={`ต้นฉบับ (${formatBytes(compareItem.beforeSize)})`}
                  afterLabel={`บีบอัดแล้ว (${formatBytes(compareItem.afterSize)})`}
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
                            {formatBytes(page.beforeSize)} → {formatBytes(page.afterSize)}
                          </span>
                        </div>
                        <SplitCompare
                          beforeUrl={page.origUrl!}
                          afterUrl={page.outUrl!}
                          beforeLabel={`หน้า ${pIdx + 1} ต้นฉบับ`}
                          afterLabel={`บีบอัดแล้ว (${formatBytes(page.afterSize)})`}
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
                      items.forEach(revokeItemUrls);
                      setItems([]);
                      setConvOutputs([]);
                      setCmpBundleOutput([]); setCmpBundledAllImages(false);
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
                  const convertImageEstimate = convertImageEstimates[item.id];
                  const estimatedSize =
                    item.status === 'done'
                      ? undefined
                      : tab === 'compress' && item.kind === 'image'
                      ? imageEstimate?.size
                      : tab === 'compress' && item.kind === 'audio' && item.duration
                      ? estimateByBitrate(item.duration, getAudioBitrateKbps(item) * 1000)
                      : tab === 'compress' && item.kind === 'video' && item.duration
                      ? estimateByBitrate(item.duration, getVideoBitrateBps(item) + 128000)
                      : tab === 'convert' && item.kind === 'image'
                      ? convertImageEstimate?.size
                      : tab === 'convert' && (item.kind === 'audio' || item.kind === 'video')
                      ? estimateConvertMediaSize(item)
                      : undefined;
                  const estimateLoading =
                    item.status !== 'done' && (
                      (tab === 'compress' && item.kind === 'image' && (!imageEstimate || imageEstimate.loading)) ||
                      (tab === 'convert' && item.kind === 'image' && !convertBundleMode && (!convertImageEstimate || convertImageEstimate.loading)) ||
                      ((item.kind === 'audio' || item.kind === 'video') && item.durationLoading)
                    );
                  const estimateUnavailable =
                    item.status !== 'done' && (
                      (tab === 'compress' && item.kind === 'image' && imageEstimate?.error) ||
                      (tab === 'convert' && item.kind === 'image' && !convertBundleMode && convertImageEstimate?.error) ||
                      ((tab === 'compress' || tab === 'convert') && (item.kind === 'audio' || item.kind === 'video') && !item.durationLoading && !item.duration) ||
                      (tab === 'convert' && item.kind === 'video' && vidConvFormat === 'gif')
                    );
                  const convertBundleLabel =
                    tab === 'convert' && item.kind === 'image' && convertBundleMode
                      ? `รวมใน ${convFormat.toUpperCase()}`
                      : item.status !== 'done' && item.kind === 'document'
                      ? tab === 'compress'
                        ? `บีบรูปภายใน ${item.docInfo?.mediaCount ?? 0} รูป → ${getExtension(item.name).toUpperCase()} ไฟล์เดิม`
                        : docConvMode === 'pdf'
                        ? 'PDF'
                        : docConvMode === 'pages'
                        ? `รูปรายหน้า (${docPageFormat.toUpperCase()})`
                        : `แตกรูป ${item.docInfo?.mediaCount ?? 0} รูป`
                      : undefined;
                  const estimatePct = estimatedSize && item.file.size
                    ? Math.round(((item.file.size - estimatedSize) / item.file.size) * 100)
                    : 0;
                  const imageTargetMissed =
                    tab === 'compress' && preset === 'target' && item.kind === 'image' && estimatedSize !== undefined && estimatedSize > targetKb * 1024;
                  return (
                    <div key={item.id} className="studio-elevated p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {item.kind === 'image' && item.origUrl ? (
                            <button
                              type="button"
                              onClick={() => void openFilePreview(item)}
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
                              onClick={() => void openFilePreview(item)}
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
                              onClick={() => void openFilePreview(item)}
                              className="w-12 h-12 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 flex items-center justify-center shrink-0"
                            >
                              <Music size={18} />
                            </button>
                          ) : item.kind === 'document' ? (
                            <button
                              type="button"
                              onClick={() => void openFilePreview(item)}
                              title="คลิกเพื่อดูเนื้อหาและรูปภายในเอกสาร"
                              className="relative group w-12 h-12 rounded-lg overflow-hidden bg-purple-500/15 text-purple-300 border border-[var(--border-subtle)] hover:border-purple-400 flex flex-col items-center justify-center shrink-0 cursor-pointer"
                            >
                              {item.docInfo?.thumbUrl ? (
                                <>
                                  <img src={item.docInfo.thumbUrl} alt="" className="w-full h-full object-contain bg-white" />
                                  <span className="absolute bottom-0 right-0 px-1 py-0.5 text-[8px] font-mono-code bg-black/80 text-purple-200 rounded-tl">
                                    {item.docInfo.type.toUpperCase()}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <FileIcon size={16} />
                                  <span className="text-[9px] font-mono-code mt-0.5">{item.docInfo?.type.toUpperCase()}</span>
                                </>
                              )}
                              <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
                                <Eye size={14} />
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void openFilePreview(item)}
                              title="คลิกเพื่อดูข้อมูล/เนื้อหาไฟล์"
                              className="w-12 h-12 rounded-lg bg-[var(--bg-hover)] hover:bg-cyan-500/20 text-[var(--text-secondary)] hover:text-cyan-300 border border-[var(--border-subtle)] flex items-center justify-center shrink-0 cursor-pointer transition"
                            >
                              <FileIcon size={18} />
                            </button>
                          )}

                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => void openFilePreview(item)}
                              className="text-xs font-medium truncate flex items-center gap-2 text-left hover:text-cyan-300 transition max-w-full cursor-pointer"
                              title="คลิกเพื่อเปิดดูไฟล์"
                            >
                              <span className="truncate">{item.name}</span>
                              <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 shrink-0">
                                {item.sourceTag}
                              </span>
                            </button>
                            <div className="text-[11px] font-mono-code text-[var(--text-muted)] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              {item.kind === 'video' && item.width && item.height ? (
                                <span className="text-cyan-300">
                                  {getVideoQualityLabel(item.width, item.height)} ({item.width}×{item.height}) •
                                </span>
                              ) : item.width && item.height ? (
                                <span>{item.width}×{item.height} •</span>
                              ) : null}
                              {item.meta?.frameCount && <span>{item.meta.frameCount} เฟรม •</span>}
                              {item.meta?.pageCount && item.meta?.pageUnit && (
                                <span className="text-purple-300">
                                  {item.meta.pageCount} {item.meta.pageUnit} •
                                </span>
                              )}
                              {item.docInfo && (
                                <span>
                                  รูปฝัง {item.docInfo.mediaCount} รูป ({formatBytes(item.docInfo.mediaBytes)}) •
                                </span>
                              )}
                              {(item.meta?.durationSec || item.duration) && (
                                <span>{formatMediaDuration(item.meta?.durationSec || item.duration)} •</span>
                              )}
                              {item.meta?.fps && <span>{item.meta.fps} fps •</span>}
                              {item.meta?.bitrateKbps && (
                                <span className="text-emerald-300">
                                  {formatMediaBitrate(item.meta.bitrateKbps)} •
                                </span>
                              )}
                              {item.meta?.sampleRateHz && (
                                <span>{formatSampleRate(item.meta.sampleRateHz)} •</span>
                              )}
                              {item.meta?.videoCodec && (
                                <span className="text-amber-300">{item.meta.videoCodec} •</span>
                              )}
                              <span>{formatBytes(item.file.size)}</span>
                              {item.outBlob && item.status === 'done' && item.outMode === 'compress' && (
                                <>
                                  {' → '}
                                  {item.keptOriginal ? (
                                    <span className="text-[var(--text-secondary)]">{formatBytes(item.outBlob.size)} (เท่าเดิม)</span>
                                  ) : (
                                    <span className={pct >= 0 ? 'text-teal-400 font-semibold' : 'text-amber-400 font-semibold'}>
                                      {formatBytes(item.outBlob.size)} ({pct >= 0 ? `-${pct}%` : `+${Math.abs(pct)}%`})
                                    </span>
                                  )}
                                </>
                              )}
                              {item.outBlob && item.status === 'done' && item.outMode === 'convert' && (
                                <span className="text-[var(--text-secondary)]">
                                  {' → '}
                                  {(item.outName?.split('.').pop() || '').toUpperCase()} • {formatBytes(item.outBlob.size)}
                                  {item.kind === 'video' && /\.(mp3|wav)$/i.test(item.outName || '') && (
                                    <span className="text-[var(--text-muted)]"> (เฉพาะเสียง)</span>
                                  )}
                                </span>
                              )}
                              {item.status === 'done' && item.outNote && (
                                <span className="text-[var(--text-muted)]">{' • '}{item.outNote}</span>
                              )}
                              {estimatedSize && item.status !== 'done' && (
                                <span
                                  className={tab === 'compress' ? 'text-teal-400 font-semibold' : 'text-[var(--text-secondary)]'}
                                  title={tab === 'compress' ? 'ขนาดโดยประมาณหลังบีบอัด อาจต่างจากผลจริง' : 'ขนาดโดยประมาณหลังแปลง (เปลี่ยนสกุล ไม่ใช่การบีบอัด)'}
                                >
                                  {' → ~'}{formatBytes(estimatedSize)}
                                  {tab === 'compress' && (estimatePct >= 0 ? ` (−${estimatePct}%)` : ` (+${Math.abs(estimatePct)}%)`)}
                                </span>
                              )}
                              {estimateLoading && <span className="text-[var(--text-muted)]">{' → กำลังคำนวณ...'}</span>}
                              {estimateUnavailable && <span className="text-[var(--text-muted)]">{' → ประเมินไม่ได้'}</span>}
                              {convertBundleLabel && <span className="text-[var(--text-muted)]">{' → '}{convertBundleLabel}</span>}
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
                          {((item.kind === 'image' && item.outUrl && item.outMode === 'compress') ||
                            (item.kind === 'document' && item.outMode === 'compress' && (item.docChanges?.length || 0) > 0)) && (
                            <button
                              onClick={() => {
                                setTab('compress');
                                setCompareId(item.kind === 'document' ? item.docChanges![0].id : item.id);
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
                              revokeItemUrls(item);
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

      {/* Universal Document & File Preview Modal (Portaled to body so it sits above fixed Top Header) */}
      {filePreview &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={filePreview.name}
            className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
            onClick={closeFilePreview}
          >
          <div
            className="studio-panel w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden border border-purple-500/35 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{filePreview.name}</div>
                <div className="text-[11px] font-mono-code text-[var(--text-muted)]">
                  {formatBytes(filePreview.size)} • {filePreview.mime}
                  {filePreview.office
                    ? ` • ${filePreview.office.sections.length} ส่วน • รูปฝัง ${filePreview.office.images.length} รูป`
                    : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={closeFilePreview}
                className="studio-btn !py-1.5 !px-2.5 text-xs !bg-red-500/20 !border-red-500/40 !text-red-300 shrink-0"
              >
                <X size={14} /> ปิด
              </button>
            </div>

            {filePreview.office && (
              <div className="px-4 py-2 border-b border-[var(--border-subtle)] flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewTab('content')}
                  className={`studio-btn !py-1 text-xs ${
                    previewTab === 'content' ? 'studio-btn-primary' : ''
                  }`}
                >
                  เนื้อหา ({filePreview.office.sections.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTab('images')}
                  className={`studio-btn !py-1 text-xs ${
                    previewTab === 'images' ? 'studio-btn-primary' : ''
                  }`}
                >
                  รูปภาพภายใน ({filePreview.office.images.length})
                </button>
              </div>
            )}

            <div className="p-4 overflow-y-auto flex-1 space-y-4">
              {filePreview.loading ? (
                <div className="py-16 text-center text-xs text-[var(--text-secondary)]">
                  กำลังอ่านข้อมูลภายในไฟล์...
                </div>
              ) : filePreview.error ? (
                <div className="py-10 text-center text-xs text-red-300">{filePreview.error}</div>
              ) : filePreview.office ? (
                previewTab === 'content' ? (
                  filePreview.office.type === 'pptx' && filePreview.office.slides?.length ? (
                    <div className="space-y-4">
                      {filePreview.office.slides.map((slide) => (
                        <PptxSlideView
                          key={slide.index}
                          slide={slide}
                          onZoom={async (s) => {
                            const url = await renderPptxSlideThumb(s, 1440);
                            if (url) {
                              setLightbox({
                                url,
                                title: `${filePreview.name} — สไลด์ ${s.index}`,
                                kind: 'image',
                              });
                            }
                          }}
                        />
                      ))}
                    </div>
                  ) : filePreview.office.type === 'docx' ? (
                    <DocxVisualView file={filePreview.file} />
                  ) : (
                    <div className="space-y-4">
                      {filePreview.office.sections.length === 0 ? (
                        <div className="text-center text-xs text-[var(--text-muted)] py-8">
                          ไม่พบข้อมูลในเอกสารนี้
                        </div>
                      ) : (
                        filePreview.office.sections.map((sec, sIdx) => (
                          <div
                            key={sIdx}
                            className="studio-elevated p-3 space-y-1.5 border border-[var(--border-subtle)]"
                          >
                            <div className="text-xs font-semibold text-purple-300">{sec.title}</div>
                            {sec.rows && sec.rows.length > 0 ? (
                              <div className="overflow-x-auto">
                                <table className="w-full text-[11px] border-collapse">
                                  <tbody>
                                    {sec.rows.map((row, rIdx) => (
                                      <tr key={rIdx} className="border-b border-white/5">
                                        {row.map((cell, cIdx) => (
                                          <td
                                            key={cIdx}
                                            className="px-2 py-1 text-[var(--text-secondary)] whitespace-nowrap"
                                          >
                                            {cell}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <div className="space-y-1 text-xs text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
                                {sec.lines.map((ln, lIdx) => (
                                  <p key={lIdx}>{ln}</p>
                                ))}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  )
                ) : filePreview.office.images.length === 0 ? (
                  <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                    ไม่มีรูปภาพฝังอยู่ในไฟล์นี้
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {filePreview.office.images.map((im, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setLightbox({ url: im.url, title: im.name, kind: 'image' })}
                        className="studio-elevated p-2 flex flex-col items-center gap-1.5 hover:border-cyan-400 border border-[var(--border-subtle)] cursor-zoom-in transition"
                      >
                        <img src={im.url} alt={im.name} className="h-32 w-full object-contain rounded bg-black/40" />
                        <span className="text-[10px] font-mono-code text-[var(--text-muted)] truncate w-full text-center">
                          {im.name} ({formatBytes(im.size)})
                        </span>
                      </button>
                    ))}
                  </div>
                )
              ) : filePreview.text !== undefined ? (
                <div className="space-y-2">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(filePreview.text || '');
                          notify('คัดลอกข้อความทั้งหมดแล้ว', 'success');
                        } catch {
                          notify('ไม่สามารถคัดลอกได้', 'warning');
                        }
                      }}
                      className="studio-btn !py-1 !px-2.5 text-xs"
                    >
                      <Copy size={12} /> คัดลอกทั้งหมด
                    </button>
                  </div>
                  <pre className="text-xs font-mono-code text-[var(--text-secondary)] bg-[var(--bg-input)] p-3 rounded-lg overflow-x-auto whitespace-pre-wrap break-words leading-relaxed select-text cursor-text">
                    {filePreview.text}
                  </pre>
                </div>
              ) : (
                <div className="py-12 text-center space-y-2 text-xs text-[var(--text-muted)]">
                  <FileIcon size={32} className="mx-auto opacity-40" />
                  <p className="text-[var(--text-secondary)] font-medium">
                    ไฟล์ไบนารีไม่สามารถแสดงข้อความตัวอย่างได้โดยตรง
                  </p>
                  <p>ชื่อไฟล์: {filePreview.name} ({formatBytes(filePreview.size)})</p>
                </div>
              )}
            </div>
          </div>
        </div>,
          document.body
        )}
    </div>
  );
};
