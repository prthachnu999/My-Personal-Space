export type EnhancerCategory = 'image' | 'video' | 'audio' | 'document' | 'office' | 'gif';
export type EnginePreference = 'auto' | 'web' | 'companion';

export interface CompanionCapabilities {
  online: boolean;
  version?: string;
  office: boolean;
  ffmpeg: boolean;
  realesrgan: boolean;
}

export type ImageEnhanceMode = 'photo' | 'anime' | 'text' | 'restore';
export type ImageOutputFormat = 'png' | 'jpg' | 'webp';

export interface ImageEnhanceOptions {
  scale: 1 | 2 | 3 | 4;
  mode: ImageEnhanceMode;
  sharpen: number; // 0..100
  denoise: number; // 0..100
  clarity: number; // 0..100
  format: ImageOutputFormat;
  engine: EnginePreference;
  companionUrl: string;
}

export type VideoTargetHeight = 0 | 1080 | 1440 | 2160;
export type VideoFpsMode = 'keep' | '60' | 'smooth60';

export interface VideoEnhanceOptions {
  targetHeight: VideoTargetHeight;
  sharpen: number; // 0..100
  denoise: boolean;
  vibrance: boolean;
  fpsMode: VideoFpsMode;
  cleanAudio: boolean;
  bitrateMbps: number; // 4..30
  engine: EnginePreference;
  companionUrl: string;
}

export type AudioEnhancePreset = 'podcast' | 'denoise' | 'music' | 'normalize';
export type AudioOutputFormat = 'mp3' | 'wav' | 'm4a' | 'flac';

export interface AudioEnhanceOptions {
  preset: AudioEnhancePreset;
  denoiseStrength: number; // 0..100
  format: AudioOutputFormat;
  engine: EnginePreference;
  companionUrl: string;
}

export type DocumentEnhanceMode = 'clean-color' | 'crisp-bw' | 'photo-doc';

export interface DocumentEnhanceOptions {
  mode: DocumentEnhanceMode;
  dpiScale: 2 | 3;
  removeShadows: boolean;
  sharpen: number; // 0..100
  outputFormat: 'pdf' | 'png';
  companionUrl?: string;
}

export interface GifEnhanceOptions {
  scale: 1 | 2;
  fps: number; // 15 | 24 | 30
  sharpen: number; // 0..100
  denoise: boolean;
  outputFormat: 'gif' | 'mp4';
  engine: EnginePreference;
  companionUrl: string;
}

export interface EnhancePreviewPair {
  label: string;
  beforeBlob: Blob;
  afterBlob: Blob;
}

export interface EnhanceResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  engineUsed: string;
  origWidth?: number;
  origHeight?: number;
  width?: number;
  height?: number;
  pageCount?: number;
  detailLabel?: string;
  beforePreviewBlob?: Blob;
  afterPreviewBlob?: Blob;
  previewPages?: EnhancePreviewPair[];
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|bmp|avif|heic|heif|tiff?)$/i;
const GIF_EXT_RE = /\.gif$/i;
const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|3gp|ts|mts|m2ts|ogv)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|flac|ogg|opus|wma)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const OFFICE_EXT_RE = /\.(pptx|docx|xlsx)$/i;

export function detectEnhancerCategory(file: File): EnhancerCategory {
  const t = (file.type || '').toLowerCase();
  const n = file.name.toLowerCase();
  if (t === 'image/gif' || GIF_EXT_RE.test(n)) return 'gif';
  if (OFFICE_EXT_RE.test(n)) return 'office';
  if (t === 'application/pdf' || PDF_EXT_RE.test(n)) return 'document';
  if (t.startsWith('video/') || VIDEO_EXT_RE.test(n)) return 'video';
  if (t.startsWith('audio/') || AUDIO_EXT_RE.test(n)) return 'audio';
  if (t.startsWith('image/') || IMAGE_EXT_RE.test(n)) return 'image';
  return 'image';
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

// ==========================================
// 1. Companion Health & Capabilities
// ==========================================
function fmtSec(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtEta(sec: number): string {
  const remaining = Math.max(1, Math.ceil(sec));
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  if (hours > 0) return `${hours} ชม. ${minutes} นาที`;
  if (minutes > 0) return seconds > 0 ? `${minutes} นาที ${seconds} วิ` : `${minutes} นาที`;
  return `${seconds} วิ`;
}

function parseHmsToSec(h: string, m: string, s: string): number {
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

export async function checkCompanionCapabilities(
  companionUrl: string
): Promise<CompanionCapabilities> {
  const base = companionUrl.replace(/\/+$/, '');
  try {
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 750);
    const res = await fetch(`${base}/health`, { signal: ctrl.signal });
    window.clearTimeout(timer);
    if (!res.ok) return { online: false, office: false, ffmpeg: false, realesrgan: false };
    const data = await res.json();
    return {
      online: Boolean(data?.ok),
      version: data?.version,
      office: Boolean(data?.office),
      ffmpeg: Boolean(data?.ffmpeg),
      realesrgan: Boolean(data?.realesrgan),
    };
  } catch {
    return { online: false, office: false, ffmpeg: false, realesrgan: false };
  }
}

// ==========================================
// 2. Shared FFmpeg WASM Singleton
// ==========================================
type FFmpegInstance = import('@ffmpeg/ffmpeg').FFmpeg;
let ffmpegInst: FFmpegInstance | null = null;
let ffmpegLoading: Promise<FFmpegInstance> | null = null;

async function getFfmpeg(onStatus: (msg: string) => void): Promise<FFmpegInstance> {
  if (ffmpegInst?.loaded) return ffmpegInst;
  if (ffmpegLoading) return ffmpegLoading;

  ffmpegLoading = (async () => {
    onStatus('กำลังโหลดเอนจิน FFmpeg WASM...');
    const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      import('@ffmpeg/util'),
    ]);
    const ffmpeg = new FFmpeg();
    const pageDir = window.location.href.split(/[?#]/)[0].endsWith('/')
      ? window.location.href.split(/[?#]/)[0]
      : `${window.location.href.split(/[?#]/)[0].replace(/\/[^/]*$/, '')}/`;
    const base = import.meta.env.BASE_URL && import.meta.env.BASE_URL !== './'
      ? new URL(import.meta.env.BASE_URL, window.location.origin).href
      : pageDir;
    const coreURL = await toBlobURL(new URL('ffmpeg/ffmpeg-core.js', base).href, 'text/javascript');
    const wasmURL = await toBlobURL(new URL('ffmpeg/ffmpeg-core.wasm', base).href, 'application/wasm');
    await ffmpeg.load({ coreURL, wasmURL });
    ffmpegInst = ffmpeg;
    ffmpegLoading = null;
    return ffmpeg;
  })();

  try {
    return await ffmpegLoading;
  } catch (err) {
    ffmpegLoading = null;
    throw err;
  }
}

async function runFfmpegJob(
  file: File,
  outputExt: string,
  outputMime: string,
  buildArgs: (inputPath: string, outputPath: string) => string[],
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void,
  label: string
): Promise<Blob> {
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
  const ffmpeg = await getFfmpeg((m) => onProgress(3, m));
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const [{ FFFSType }, { fetchFile }] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/util'),
  ]);

  const rawExt = file.name.split('.').pop()?.toLowerCase() || '';
  const safeExt = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : 'bin';
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const mountDir = `/enh_in_${stamp}`;
  const fallbackInput = `enh_in_${stamp}.${safeExt}`;
  const outputName = `enh_out_${stamp}.${outputExt}`;
  let inputPath = fallbackInput;
  let mounted = false;

  const onAbort = () => {
    try {
      ffmpeg.terminate();
    } catch {
      // ignore
    }
    ffmpegInst = null;
  };
  signal.addEventListener('abort', onAbort, { once: true });

  let startMs = 0;
  let lastPct = 8;
  let progressSeen = false;
  let totalDurSec = 0;
  let elapsedTimer: number | null = null;

  const reportProgress = () => {
    if (!startMs) return;
    const elapsedSec = (Date.now() - startMs) / 1000;
    const frac = lastPct / 100;
    const eta =
      progressSeen && frac > 0.03 && frac < 0.98
        ? ` • จะเสร็จในอีก ${fmtEta((elapsedSec * (1 - frac)) / frac)}`
        : '';
    onProgress(lastPct, `${label}... ${lastPct}% • ใช้เวลา ${fmtSec(elapsedSec)}${eta}`);
  };

  const progressHandler = ({ progress }: { progress: number }) => {
    if (!isFinite(progress) || progress <= 0 || progress > 1.05) return;
    progressSeen = true;
    lastPct = Math.max(8, Math.min(98, Math.round(progress * 100)));
    reportProgress();
  };

  const logHandler = ({ message }: { message: string }) => {
    if (!message) return;
    if (!totalDurSec) {
      const dm = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(message);
      if (dm) totalDurSec = parseHmsToSec(dm[1], dm[2], dm[3]);
    }
    if (totalDurSec > 0) {
      const tm = /time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(message);
      if (tm) {
        const cur = parseHmsToSec(tm[1], tm[2], tm[3]);
        const pct = Math.max(8, Math.min(98, Math.round((cur / totalDurSec) * 100)));
        if (pct >= lastPct) {
          progressSeen = true;
          lastPct = pct;
          reportProgress();
        }
      }
    }
  };

  ffmpeg.on('progress', progressHandler);
  ffmpeg.on('log', logHandler);

  try {
    onProgress(5, 'กำลังเตรียมไฟล์เข้า FFmpeg...');
    try {
      await ffmpeg.createDir(mountDir);
      await ffmpeg.mount(FFFSType.WORKERFS, { files: [file] }, mountDir);
      mounted = true;
      inputPath = `${mountDir}/${file.name}`;
    } catch {
      await ffmpeg.writeFile(fallbackInput, await fetchFile(file));
    }

    startMs = Date.now();
    onProgress(8, `${label}... 8% • ใช้เวลา 00:00`);
    elapsedTimer = window.setInterval(reportProgress, 1000);
    const args = buildArgs(inputPath, outputName);
    const code = await ffmpeg.exec(args);
    if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
    if (code !== 0) {
      throw new Error(`FFmpeg ประมวลผลไม่สำเร็จ (exit=${code})`);
    }

    const data = await ffmpeg.readFile(outputName);
    const bytes =
      data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    if (!bytes.byteLength) throw new Error('ไม่ได้รับไฟล์ผลลัพธ์จาก FFmpeg');
    onProgress(100, 'ประมวลผลเสร็จสมบูรณ์');
    return new Blob([bytes], { type: outputMime });
  } finally {
    if (elapsedTimer !== null) window.clearInterval(elapsedTimer);
    signal.removeEventListener('abort', onAbort);
    ffmpeg.off('progress', progressHandler);
    ffmpeg.off('log', logHandler);
    if (mounted) {
      try {
        await ffmpeg.unmount(mountDir);
        await ffmpeg.deleteDir(mountDir);
      } catch {
        // ignore
      }
    } else {
      try {
        await ffmpeg.deleteFile(fallbackInput);
      } catch {
        // ignore
      }
    }
    try {
      await ffmpeg.deleteFile(outputName);
    } catch {
      // ignore
    }
  }
}

// ==========================================
// 3. Image HD Engine (Web + Companion AI GPU)
// ==========================================
async function decodeImageFile(file: File): Promise<HTMLImageElement> {
  let blob: Blob = file;
  if (/\.heic$/i.test(file.name) || /\.heif$/i.test(file.name) || file.type.includes('heic')) {
    const heic2any = (await import('heic2any')).default;
    const converted = await heic2any({ blob: file, toType: 'image/png' });
    blob = Array.isArray(converted) ? converted[0] : converted;
  }
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('ไม่สามารถเปิดไฟล์รูปภาพนี้ได้'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function progressiveScaleCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  let curW = 'naturalWidth' in source ? source.naturalWidth : source.width;
  let curH = 'naturalHeight' in source ? source.naturalHeight : source.height;

  let current = document.createElement('canvas');
  current.width = curW;
  current.height = curH;
  const c0 = current.getContext('2d')!;
  c0.imageSmoothingEnabled = true;
  c0.imageSmoothingQuality = 'high';
  c0.drawImage(source, 0, 0);

  // Step up gradually (max 1.5x per pass) to preserve smoother edges than a single giant jump
  while (curW < targetW || curH < targetH) {
    const nextW = Math.min(targetW, Math.round(curW * 1.5));
    const nextH = Math.min(targetH, Math.round(curH * 1.5));
    const next = document.createElement('canvas');
    next.width = nextW;
    next.height = nextH;
    const ctx = next.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(current, 0, 0, nextW, nextH);
    current = next;
    curW = nextW;
    curH = nextH;
  }
  return current;
}

function applyEdgePreservingDenoise(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  strength: number
): void {
  if (strength <= 0) return;
  const src = new Uint8ClampedArray(data);
  const sigma = 14 + (strength / 100) * 42;
  const blend = Math.min(0.85, (strength / 100) * 0.75);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = (y * w + x) * 4;
      const r0 = src[idx];
      const g0 = src[idx + 1];
      const b0 = src[idx + 2];

      let sumR = r0 * 2;
      let sumG = g0 * 2;
      let sumB = b0 * 2;
      let wSum = 2;

      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = ((y + dy) * w + (x + dx)) * 4;
          if (src[nIdx + 3] < 16) continue;
          const dr = src[nIdx] - r0;
          const dg = src[nIdx + 1] - g0;
          const db = src[nIdx + 2] - b0;
          const dist = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
          if (dist < sigma * 3) {
            const weight = Math.max(0.05, 1 - dist / (sigma * 3));
            sumR += src[nIdx] * weight;
            sumG += src[nIdx + 1] * weight;
            sumB += src[nIdx + 2] * weight;
            wSum += weight;
          }
        }
      }

      data[idx] = clampByte(r0 + (sumR / wSum - r0) * blend);
      data[idx + 1] = clampByte(g0 + (sumG / wSum - g0) * blend);
      data[idx + 2] = clampByte(b0 + (sumB / wSum - b0) * blend);
    }
  }
}

function applyUnsharpMask(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  amount: number,
  threshold = 3
): void {
  if (amount <= 0) return;
  const src = new Uint8ClampedArray(data);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const up = ((y - 1) * w + x) * 4;
      const dn = ((y + 1) * w + x) * 4;
      const lf = (y * w + (x - 1)) * 4;
      const rt = (y * w + (x + 1)) * 4;
      const ul = ((y - 1) * w + (x - 1)) * 4;
      const ur = ((y - 1) * w + (x + 1)) * 4;
      const dl = ((y + 1) * w + (x - 1)) * 4;
      const dr = ((y + 1) * w + (x + 1)) * 4;

      for (let c = 0; c < 3; c++) {
        const center = src[i + c];
        const blur =
          (center * 4 +
            (src[up + c] + src[dn + c] + src[lf + c] + src[rt + c]) * 2 +
            (src[ul + c] + src[ur + c] + src[dl + c] + src[dr + c])) /
          16;
        const diff = center - blur;
        if (Math.abs(diff) >= threshold) {
          data[i + c] = clampByte(center + diff * amount);
        }
      }
    }
  }
}

function applyClarityAndTone(
  data: Uint8ClampedArray,
  clarity: number,
  mode: ImageEnhanceMode
): void {
  if (clarity <= 0 && mode === 'photo') return;
  const cFactor = 1 + (clarity / 100) * (mode === 'text' ? 0.35 : mode === 'restore' ? 0.28 : 0.18);
  const satBoost =
    mode === 'anime'
      ? 1 + (clarity / 100) * 0.22
      : mode === 'photo'
      ? 1 + (clarity / 100) * 0.14
      : mode === 'restore'
      ? 1 + (clarity / 100) * 0.18
      : 1;

  for (let i = 0; i < data.length; i += 4) {
    let r = (data[i] - 128) * cFactor + 128;
    let g = (data[i + 1] - 128) * cFactor + 128;
    let b = (data[i + 2] - 128) * cFactor + 128;

    if (satBoost !== 1) {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      r = luma + (r - luma) * satBoost;
      g = luma + (g - luma) * satBoost;
      b = luma + (b - luma) * satBoost;
    }

    data[i] = clampByte(r);
    data[i + 1] = clampByte(g);
    data[i + 2] = clampByte(b);
  }
}

export async function enhanceImageFile(
  file: File,
  opts: ImageEnhanceOptions,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<EnhanceResult> {
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const mimeMap: Record<ImageOutputFormat, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
  };
  const outMime = mimeMap[opts.format];
  const outName = `${stripExt(file.name)}_HD_${opts.scale}x.${opts.format}`;

  // Try Local Companion GPU / Native Engine if preferred or auto-available
  if (opts.engine !== 'web') {
    const caps = await checkCompanionCapabilities(opts.companionUrl);
    if (caps.online && (caps.realesrgan || caps.ffmpeg)) {
      try {
        onProgress(
          15,
          caps.realesrgan
            ? 'ส่งภาพไปอัปความชัดด้วย Real-ESRGAN GPU (Companion)...'
            : 'ส่งภาพไปอัปความชัดด้วย Native FFmpeg (Companion)...'
        );
        const base = opts.companionUrl.replace(/\/+$/, '');
        const qs = new URLSearchParams({
          name: file.name,
          scale: String(opts.scale),
          mode: opts.mode,
          sharpen: String(opts.sharpen),
          denoise: String(opts.denoise),
          format: opts.format,
        });
        const res = await fetch(`${base}/enhance/image?${qs.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
          signal,
        });
        if (res.ok) {
          const blob = await res.blob();
          const engineHeader = res.headers.get('X-Kirito-Engine') || (caps.realesrgan ? 'Real-ESRGAN GPU' : 'Companion Native');
          const imgOut = await decodeImageFile(new File([blob], outName, { type: outMime }));
          const imgIn = await decodeImageFile(file);
          onProgress(100, `เสร็จสมบูรณ์ (${engineHeader})`);
          return {
            blob,
            filename: outName,
            mimeType: outMime,
            engineUsed: engineHeader,
            origWidth: imgIn.naturalWidth,
            origHeight: imgIn.naturalHeight,
            width: imgOut.naturalWidth,
            height: imgOut.naturalHeight,
          };
        }
      } catch (err) {
        if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
        if (opts.engine === 'companion') {
          throw new Error(
            `เชื่อมต่อ Local Companion ไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`
          );
        }
        // Fallback to Web Engine in auto mode
      }
    } else if (opts.engine === 'companion') {
      throw new Error('Local Companion ยังไม่เปิด หรือไม่พบ FFmpeg / Real-ESRGAN');
    }
  }

  onProgress(10, 'กำลังถอดรหัสภาพต้นฉบับ...');
  const img = await decodeImageFile(file);
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const origW = img.naturalWidth;
  const origH = img.naturalHeight;
  // Cap maximum output dimension on Web Engine to 4K (4096px) to prevent browser freeze/OOM
  const MAX_DIM = 4096;
  let targetW = Math.round(origW * opts.scale);
  let targetH = Math.round(origH * opts.scale);
  if (targetW > MAX_DIM || targetH > MAX_DIM) {
    const ratio = Math.min(MAX_DIM / targetW, MAX_DIM / targetH);
    targetW = Math.max(1, Math.round(targetW * ratio));
    targetH = Math.max(1, Math.round(targetH * ratio));
  }

  onProgress(35, `กำลังขยายความละเอียดเป็น ${targetW}×${targetH}...`);
  const canvas = progressiveScaleCanvas(img, targetW, targetH);
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.getImageData(0, 0, targetW, targetH);

  // Mode-tuned defaults
  const effDenoise =
    opts.mode === 'restore'
      ? Math.max(opts.denoise, 45)
      : opts.mode === 'anime'
      ? Math.max(opts.denoise, 30)
      : opts.denoise;

  if (effDenoise > 0) {
    onProgress(55, 'กำลังลดนอยส์และคงความคมของขอบภาพ...');
    await new Promise((r) => setTimeout(r, 0));
    applyEdgePreservingDenoise(imgData.data, targetW, targetH, effDenoise);
  }

  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const sharpMult =
    opts.mode === 'text' ? 2.4 : opts.mode === 'anime' ? 1.85 : opts.mode === 'restore' ? 1.9 : 1.5;
  const sharpThreshold =
    opts.mode === 'text' ? 2 : opts.mode === 'restore' ? 6 : opts.mode === 'anime' ? 5 : 4;
  const amount = (opts.sharpen / 100) * sharpMult;
  if (amount > 0) {
    onProgress(75, 'กำลังเพิ่มความคมชัด (Adaptive Unsharp Mask)...');
    await new Promise((r) => setTimeout(r, 0));
    applyUnsharpMask(imgData.data, targetW, targetH, amount, sharpThreshold);
  }

  onProgress(88, 'กำลังปรับมิติแสงสีและความใส (Clarity)...');
  applyClarityAndTone(imgData.data, opts.clarity, opts.mode);
  ctx.putImageData(imgData, 0, 0);

  onProgress(95, `กำลังบันทึกไฟล์ ${opts.format.toUpperCase()}...`);
  const quality = opts.format === 'png' ? undefined : 0.96;
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('ไม่สามารถสร้างไฟล์รูปภาพได้'))),
      outMime,
      quality
    );
  });

  onProgress(100, 'อัปคุณภาพรูปภาพเสร็จสมบูรณ์');
  return {
    blob,
    filename: outName,
    mimeType: outMime,
    engineUsed: 'Web HD Engine',
    origWidth: origW,
    origHeight: origH,
    width: targetW,
    height: targetH,
  };
}

// ==========================================
// 4. Video HD & Smooth Engine (Web GPU + FFmpeg fallback)
// ==========================================
interface VideoGlRenderer {
  draw: (video: HTMLVideoElement) => void;
  dispose: () => void;
}

function createVideoGlRenderer(
  canvas: HTMLCanvasElement,
  srcW: number,
  srcH: number,
  opts: VideoEnhanceOptions
): VideoGlRenderer | null {
  const gl = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;

  const vsSrc = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;
  const fsSrc = `
    precision mediump float;
    uniform sampler2D u_tex;
    uniform vec2 u_texel;
    uniform float u_sharpen;
    uniform float u_denoise;
    uniform float u_vibrance;
    varying vec2 v_uv;
    void main() {
      vec3 c = texture2D(u_tex, v_uv).rgb;
      vec3 n = texture2D(u_tex, v_uv + vec2(0.0, u_texel.y)).rgb;
      vec3 s = texture2D(u_tex, v_uv - vec2(0.0, u_texel.y)).rgb;
      vec3 e = texture2D(u_tex, v_uv + vec2(u_texel.x, 0.0)).rgb;
      vec3 w = texture2D(u_tex, v_uv - vec2(u_texel.x, 0.0)).rgb;

      vec3 col = c;
      if (u_denoise > 0.5) {
        vec3 dn = n - c; float wn = exp(-dot(dn, dn) * 45.0);
        vec3 ds = s - c; float ws = exp(-dot(ds, ds) * 45.0);
        vec3 de = e - c; float we = exp(-dot(de, de) * 45.0);
        vec3 dw = w - c; float ww = exp(-dot(dw, dw) * 45.0);
        float wSum = 1.0 + wn + ws + we + ww;
        col = (c + n * wn + s * ws + e * we + w * ww) / wSum;
      }

      if (u_sharpen > 0.01) {
        vec3 blur = (n + s + e + w) * 0.25;
        col = clamp(col + (col - blur) * u_sharpen, 0.0, 1.0);
      }

      if (u_vibrance > 0.5) {
        col = clamp((col - 0.5) * 1.06 + 0.51, 0.0, 1.0);
        float luma = dot(col, vec3(0.299, 0.587, 0.114));
        col = clamp(mix(vec3(luma), col, 1.12), 0.0, 1.0);
      }

      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  gl.useProgram(prog);
  gl.uniform1i(gl.getUniformLocation(prog, 'u_tex'), 0);
  gl.uniform2f(gl.getUniformLocation(prog, 'u_texel'), 1 / Math.max(1, srcW), 1 / Math.max(1, srcH));
  gl.uniform1f(gl.getUniformLocation(prog, 'u_sharpen'), opts.sharpen > 0 ? (opts.sharpen / 100) * 1.15 : 0);
  gl.uniform1f(gl.getUniformLocation(prog, 'u_denoise'), opts.denoise ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(prog, 'u_vibrance'), opts.vibrance ? 1 : 0);
  gl.viewport(0, 0, canvas.width, canvas.height);

  return {
    draw(video: HTMLVideoElement) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

function enhanceVideoWithWebGpuCanvas(
  file: File,
  opts: VideoEnhanceOptions,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<EnhanceResult> {
  if (typeof MediaRecorder === 'undefined') {
    return Promise.reject(new Error('FALLBACK_FFMPEG'));
  }

  const mimeCandidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', outMime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/mp4;codecs=avc1,mp4a.40.2', outMime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/mp4;codecs=avc1', outMime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/mp4', outMime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9,opus', outMime: 'video/webm', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8,opus', outMime: 'video/webm', ext: 'webm' },
    { mime: 'video/webm', outMime: 'video/webm', ext: 'webm' },
  ];
  const chosen = mimeCandidates.find((c) => MediaRecorder.isTypeSupported(c.mime));
  if (!chosen) {
    return Promise.reject(new Error('FALLBACK_FFMPEG'));
  }

  const tag = opts.targetHeight ? `${opts.targetHeight}p` : 'HD';
  const outName = `${stripExt(file.name)}_${tag}${opts.fpsMode !== 'keep' ? '_60fps' : ''}.${chosen.ext}`;

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.src = url;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    video.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;width:2px;height:2px;opacity:0.001;pointer-events:none;';
    document.body.appendChild(video);

    let rec: MediaRecorder | null = null;
    let glRenderer: VideoGlRenderer | null = null;
    let audioCtx: AudioContext | null = null;
    let rafId: number | null = null;
    let vfcId: number | null = null;
    let progressTimer: number | null = null;
    let stallTimer: number | null = null;
    let metaTimer: number | null = null;
    let settled = false;

    const vidExt = video as HTMLVideoElement & {
      captureStream?: () => MediaStream;
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };

    const cleanup = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (vfcId !== null && vidExt.cancelVideoFrameCallback) vidExt.cancelVideoFrameCallback(vfcId);
      if (progressTimer !== null) window.clearInterval(progressTimer);
      if (stallTimer !== null) window.clearInterval(stallTimer);
      if (metaTimer !== null) window.clearTimeout(metaTimer);
      try {
        glRenderer?.dispose();
      } catch {
        // ignore
      }
      try {
        if (audioCtx && audioCtx.state !== 'closed') void audioCtx.close();
      } catch {
        // ignore
      }
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.remove();
      } catch {
        // ignore
      }
      URL.revokeObjectURL(url);
    };

    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      try {
        if (rec && rec.state !== 'inactive') rec.stop();
      } catch {
        // ignore
      }
      cleanup();
      reject(new Error(reason));
    };

    const onVisibilityChange = () => {
      if (settled) return;
      if (document.visibilityState === 'hidden') {
        try {
          if (rec && rec.state === 'recording') rec.pause();
          if (!video.paused && !video.ended) video.pause();
          onProgress(lastGpuPct, 'หยุดพักชั่วคราว (สลับหน้าจอ/ล็อกจอ) — กลับมาหน้านี้เพื่อทำต่อ');
        } catch {
          // ignore
        }
      } else {
        try {
          if (rec && rec.state === 'paused') rec.resume();
          if (video.paused && !video.ended) {
            onProgress(lastGpuPct, 'กำลังอัปคุณภาพ GPU ต่อ...');
            void video.play().catch(() => {
              fail('FALLBACK_FFMPEG:เบราว์เซอร์บล็อกการเล่นต่อหลังสลับหน้าจอ');
            });
          }
        } catch {
          // ignore
        }
      }
    };

    let lastGpuPct = 3;
    const onAbort = () => fail('USER_ABORT');
    signal.addEventListener('abort', onAbort, { once: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    onProgress(3, 'กำลังเปิดวิดีโอด้วยเอนจิน Web GPU HD...');
    metaTimer = window.setTimeout(
      () => fail('FALLBACK_FFMPEG:โหลดข้อมูลวิดีโอเกินเวลา (โคเดกอาจไม่รองรับ)'),
      12000
    );
    video.onerror = () => fail('FALLBACK_FFMPEG:เบราว์เซอร์เล่นไฟล์ต้นฉบับนี้ไม่ได้โดยตรง');

    video.onloadedmetadata = async () => {
      if (metaTimer !== null) {
        window.clearTimeout(metaTimer);
        metaTimer = null;
      }
      const origW = video.videoWidth;
      const origH = video.videoHeight;
      const duration = video.duration;
      if (!origW || !origH) {
        fail('FALLBACK_FFMPEG:ไม่พบขนาดภาพของวิดีโอ');
        return;
      }

      let targetW = origW;
      let targetH = origH;
      if (opts.targetHeight > 0) {
        if (origH > origW) {
          // Portrait video: targetHeight applies to shorter side (width) so 1080p = 1080x1920
          targetW = opts.targetHeight;
          targetH = Math.round((origH * targetW) / origW);
          if (targetH > 3840) {
            targetH = 3840;
            targetW = Math.round((origW * targetH) / origH);
          }
        } else {
          targetH = opts.targetHeight;
          targetW = Math.round((origW * targetH) / origH);
          if (targetW > 3840) {
            targetW = 3840;
            targetH = Math.round((origH * targetW) / origW);
          }
        }
      }
      targetW = Math.max(2, targetW - (targetW % 2));
      targetH = Math.max(2, targetH - (targetH % 2));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      if (typeof canvas.captureStream !== 'function') {
        fail('FALLBACK_FFMPEG:เบราว์เซอร์ไม่รองรับ canvas.captureStream');
        return;
      }

      glRenderer = createVideoGlRenderer(canvas, origW, origH, opts);
      let ctx2d: CanvasRenderingContext2D | null = null;
      if (!glRenderer) {
        ctx2d = canvas.getContext('2d');
        if (!ctx2d) {
          fail('FALLBACK_FFMPEG:ไม่สามารถเปิดเอนจิน WebGL/Canvas ได้');
          return;
        }
        ctx2d.imageSmoothingEnabled = true;
        ctx2d.imageSmoothingQuality = 'high';
      }

      const drawFrame = () => {
        if (video.readyState < 2) return;
        if (glRenderer) {
          glRenderer.draw(video);
        } else if (ctx2d) {
          ctx2d.filter = opts.vibrance ? 'contrast(1.06) saturate(1.12) brightness(1.01)' : 'none';
          ctx2d.drawImage(video, 0, 0, targetW, targetH);
        }
      };

      const targetFps = opts.fpsMode === 'keep' ? 30 : 60;
      const stream = canvas.captureStream(targetFps);

      // Route audio silently via Web Audio API so output retains audio without playing on speakers
      let audioAttached = false;
      let audioNote = '';
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          const source = audioCtx.createMediaElementSource(video);
          const dest = audioCtx.createMediaStreamDestination();
          if (opts.cleanAudio) {
            const hp = audioCtx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 80;
            const comp = audioCtx.createDynamicsCompressor();
            comp.threshold.value = -20;
            comp.ratio.value = 3;
            comp.attack.value = 0.005;
            comp.release.value = 0.06;
            source.connect(hp);
            hp.connect(comp);
            comp.connect(dest);
          } else {
            source.connect(dest);
          }
          dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
          audioAttached = true;
        }
      } catch {
        audioNote = ' • Web Audio ไม่พร้อม (ใช้เสียงสำรอง)';
      }
      if (!audioAttached) {
        video.muted = true;
        try {
          const cap = vidExt.captureStream?.();
          const tracks = cap?.getAudioTracks() || [];
          tracks.forEach((t) => stream.addTrack(t));
          if (tracks.length === 0) {
            audioNote = ' • ไม่พบแทร็กเสียง (อาจได้ไฟล์ไม่มีเสียง)';
          }
        } catch {
          audioNote = ' • เบราว์เซอร์บล็อกการดึงเสียง';
        }
      }

      const bps = Math.max(2_500_000, Math.round(opts.bitrateMbps * 1_000_000));
      try {
        rec = new MediaRecorder(stream, { mimeType: chosen.mime, videoBitsPerSecond: bps });
      } catch {
        fail(`FALLBACK_FFMPEG:เบราว์เซอร์ไม่รองรับการบันทึกความละเอียด ${targetW}×${targetH}`);
        return;
      }

      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      let encodeStartMs = 0;
      let activeWallSec = 0;
      let lastTickMs = 0;

      rec.onerror = () =>
        fail(`FALLBACK_FFMPEG:เกิดข้อผิดพลาดขณะบันทึกวิดีโอ (${targetW}×${targetH})`);
      rec.onstop = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        cleanup();
        if (!chunks.length) {
          reject(new Error('FALLBACK_FFMPEG:ไม่ได้รับข้อมูลวิดีโอจากตัวบันทึก'));
          return;
        }
        const outBlob = new Blob(chunks, { type: chosen.outMime });
        const hasValidDur = Boolean(duration && isFinite(duration) && duration > 2);
        if (hasValidDur) {
          const driftLimit = Math.max(1.2, duration * 0.08);
          if (activeWallSec > duration + driftLimit) {
            reject(
              new Error(
                `FALLBACK_FFMPEG:ความเร็วอัดไม่ทันเวลาจริง (${activeWallSec.toFixed(1)} วิ vs ${duration.toFixed(1)} วิ — กันคลิปยืด/กระตุก)`
              )
            );
            return;
          }
          const actualBps = (outBlob.size * 8) / duration;
          const minAcceptableBps = Math.min(bps * 0.35, 1_800_000);
          if (actualBps < minAcceptableBps) {
            reject(
              new Error(
                `FALLBACK_FFMPEG:เบราว์เซอร์ลดบิตเรตต่ำเกินไป (${(actualBps / 1_000_000).toFixed(2)} Mbps — กันภาพแตก)`
              )
            );
            return;
          }
        }
        onProgress(100, `อัปคุณภาพวิดีโอเสร็จสมบูรณ์ (${targetW}×${targetH})${audioNote}`);
        resolve({
          blob: outBlob,
          filename: outName,
          mimeType: chosen.outMime,
          engineUsed: `${glRenderer ? 'Web GPU HD Engine' : 'Web Canvas HD Engine'}${audioNote ? ' (เสียงสำรอง)' : ''}`,
          origWidth: origW,
          origHeight: origH,
          width: targetW,
          height: targetH,
        });
      };
      let lastTime = -1;
      let stalledSec = 0;

      const scheduleNextFrame = () => {
        if (settled || video.ended) return;
        if (vidExt.requestVideoFrameCallback) {
          vfcId = vidExt.requestVideoFrameCallback(() => {
            if (!video.paused && !video.ended) drawFrame();
            scheduleNextFrame();
          });
        } else {
          rafId = window.requestAnimationFrame(() => {
            if (!video.paused && !video.ended) drawFrame();
            scheduleNextFrame();
          });
        }
      };

      stallTimer = window.setInterval(() => {
        if (video.ended || document.visibilityState === 'hidden' || video.paused) return;
        if (Math.abs(video.currentTime - lastTime) < 0.05) {
          stalledSec += 1;
          if (stalledSec >= 10) fail('FALLBACK_FFMPEG:วิดีโอค้างเกิน 10 วินาที');
        } else {
          lastTime = video.currentTime;
          stalledSec = 0;
        }
      }, 1000);

      progressTimer = window.setInterval(() => {
        const now = Date.now();
        if (settled || video.paused || video.ended) {
          lastTickMs = now;
          return;
        }
        if (lastTickMs > 0) {
          activeWallSec += Math.min(1, (now - lastTickMs) / 1000);
        }
        lastTickMs = now;
        const hasDur = Boolean(duration && isFinite(duration) && duration > 0);
        const pct = hasDur
          ? Math.max(5, Math.min(99, Math.round((video.currentTime / duration) * 100)))
          : Math.min(95, Math.max(5, Math.round(5 + (video.currentTime / (video.currentTime + 60)) * 90)));
        lastGpuPct = pct;
        const elapsedSec = encodeStartMs ? (now - encodeStartMs) / 1000 : 0;
        const speed = elapsedSec > 0 ? video.currentTime / elapsedSec : 0;
        const remSec = hasDur && speed > 0 ? Math.max(0, (duration - video.currentTime) / speed) : 0;
        const etaText = hasDur && speed > 0 ? ` • เหลืออีก ${fmtEta(remSec)}` : '';
        onProgress(
          pct,
          `กำลังอัปคุณภาพ GPU (${targetW}×${targetH}) ${pct}% • ใช้เวลา ${fmtSec(elapsedSec)}${etaText}${audioNote}`
        );
      }, 250);

      video.onended = () => {
        if (lastTickMs > 0) {
          activeWallSec += Math.min(1, (Date.now() - lastTickMs) / 1000);
        }
        drawFrame();
        onProgress(99, 'กำลังปิดและบันทึกไฟล์วิดีโอ...');
        if (rec && rec.state !== 'inactive') rec.stop();
      };

      try {
        if (audioCtx && audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        if (audioCtx && audioCtx.state !== 'running') {
          cleanup();
          reject(new Error('FALLBACK_FFMPEG:AudioContext ถูกระงับ ใช้ FFmpeg เพื่อรักษาเสียง'));
          return;
        }
        encodeStartMs = Date.now();
        lastTickMs = encodeStartMs;
        rec.start(1000);
        scheduleNextFrame();
        await video.play();
        drawFrame();
      } catch {
        fail('FALLBACK_FFMPEG:เบราว์เซอร์บล็อกการเล่นวิดีโออัตโนมัติ (Autoplay)');
      }
    };
  });
}

export async function enhanceVideoFile(
  file: File,
  opts: VideoEnhanceOptions,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<EnhanceResult> {
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
  const tag = opts.targetHeight ? `${opts.targetHeight}p` : 'HD';
  const outName = `${stripExt(file.name)}_${tag}${opts.fpsMode !== 'keep' ? '_60fps' : ''}.mp4`;

  // Try Local Companion Native FFmpeg first if explicitly running
  if (opts.engine !== 'web') {
    const caps = await checkCompanionCapabilities(opts.companionUrl);
    if (caps.online && caps.ffmpeg) {
      try {
        onProgress(10, 'ส่งวิดีโอไปประมวลผลด้วย Native FFmpeg (Companion)...');
        const base = opts.companionUrl.replace(/\/+$/, '');
        const qs = new URLSearchParams({
          name: file.name,
          height: String(opts.targetHeight),
          sharpen: String(opts.sharpen),
          denoise: opts.denoise ? '1' : '0',
          vibrance: opts.vibrance ? '1' : '0',
          fps: opts.fpsMode,
          clean_audio: opts.cleanAudio ? '1' : '0',
          bitrate: String(opts.bitrateMbps),
        });
        const res = await fetch(`${base}/enhance/video?${qs.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
          signal,
        });
        if (res.ok) {
          onProgress(92, 'กำลังรับไฟล์วิดีโอ HD จาก Companion...');
          const blob = await res.blob();
          const engineHeader = res.headers.get('X-Kirito-Engine') || 'Companion Native FFmpeg';
          onProgress(100, `เสร็จสมบูรณ์ (${engineHeader})`);
          return {
            blob,
            filename: outName,
            mimeType: 'video/mp4',
            engineUsed: engineHeader,
          };
        }
      } catch (err) {
        if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
        if (opts.engine === 'companion') {
          throw new Error(
            `เชื่อมต่อ Local Companion ไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`
          );
        }
      }
    } else if (opts.engine === 'companion') {
      throw new Error('Local Companion ยังไม่เปิด หรือไม่พบ FFmpeg ในเครื่อง');
    }
  }

  // On mobile or 2K/4K targets, real-time MediaRecorder often drops frames, stretches duration,
  // and starves bitrate. Route straight to offline frame-by-frame FFmpeg WASM for exact quality.
  const isMobileDevice =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const skipRealtimeRecorder = isMobileDevice || opts.targetHeight >= 1440;

  let fallbackReason = '';
  if (skipRealtimeRecorder) {
    fallbackReason = isMobileDevice
      ? 'โหมดความคมชัดสูงบนมือถือ (กันภาพแตก/คลิปยืด)'
      : 'ความละเอียด 2K/4K (เข้ารหัสทีละเฟรมเพื่อความคมชัด)';
    onProgress(4, `ใช้ FFmpeg WASM (${fallbackReason})...`);
  } else {
    // Fast Path (Desktop <=1080p): Web GPU + MediaRecorder with post-encode quality & duration checks
    try {
      return await enhanceVideoWithWebGpuCanvas(file, opts, signal, onProgress);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (signal.aborted || msg === 'USER_ABORT') {
        throw new Error('ยกเลิกโดยผู้ใช้');
      }
      if (msg.startsWith('FALLBACK_FFMPEG')) {
        fallbackReason = msg.split(':').slice(1).join(':').trim();
        onProgress(
          4,
          `สลับไปใช้ FFmpeg WASM${fallbackReason ? ` (${fallbackReason})` : ''} — เข้ารหัสทีละเฟรม`
        );
      } else {
        throw err;
      }
    }
  }

  // Fallback Path: Optimized Web FFmpeg WASM (for codecs browser can't play, e.g. HEVC/MKV)
  const vfParts: string[] = [];
  if (opts.targetHeight > 0) {
    // Portrait-aware scaling: keep shorter side = targetHeight (landscape: -2:H, portrait: H:-2)
    vfParts.push(
      `scale='if(gte(iw,ih),-2,${opts.targetHeight})':'if(gte(iw,ih),${opts.targetHeight},-2)':flags=bicubic`
    );
  } else {
    vfParts.push('scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=bicubic');
  }
  if (opts.denoise) {
    vfParts.push('hqdn3d=1.2:1.2:3:3');
  }
  if (opts.sharpen > 0) {
    const luma = (0.35 + (opts.sharpen / 100) * 1.15).toFixed(2);
    vfParts.push(`unsharp=3:3:${luma}:3:3:0.0`);
  }
  if (opts.vibrance) {
    vfParts.push('eq=contrast=1.06:saturation=1.12:brightness=0.01');
  }
  if (opts.fpsMode === '60' || opts.fpsMode === 'smooth60') {
    vfParts.push('fps=60');
  }

  const kbps = Math.max(1500, Math.round(opts.bitrateMbps * 1000));
  const blob = await runFfmpegJob(
    file,
    'mp4',
    'video/mp4',
    (inputPath, outputPath) => {
      const args = [
        '-i',
        inputPath,
        '-vf',
        vfParts.join(','),
        '-c:v',
        'libx264',
        '-preset',
        'superfast',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        `${kbps}k`,
        '-maxrate',
        `${Math.round(kbps * 1.4)}k`,
        '-bufsize',
        `${kbps * 2}k`,
      ];
      if (opts.cleanAudio) {
        args.push('-af', 'highpass=f=80,afftdn=nf=-22,loudnorm=I=-14:TP=-1.5:LRA=11');
      }
      args.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-y', outputPath);
      return args;
    },
    signal,
    onProgress,
    `กำลังอัปคุณภาพวิดีโอ (${tag})`
  );

  return {
    blob,
    filename: outName,
    mimeType: 'video/mp4',
    engineUsed: 'Web FFmpeg WASM',
  };
}

// ==========================================
// 5. Audio Studio Engine (Voice / Denoise / Mastering)
// ==========================================
export async function enhanceAudioFile(
  file: File,
  opts: AudioEnhanceOptions,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<EnhanceResult> {
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const mimeMap: Record<AudioOutputFormat, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    m4a: 'audio/mp4',
    flac: 'audio/flac',
  };
  const outMime = mimeMap[opts.format];
  const outName = `${stripExt(file.name)}_Studio_${opts.preset}.${opts.format}`;

  // Try Local Companion Native FFmpeg first
  if (opts.engine !== 'web') {
    const caps = await checkCompanionCapabilities(opts.companionUrl);
    if (caps.online && caps.ffmpeg) {
      try {
        onProgress(15, 'ส่งไฟล์เสียงไปปรับคุณภาพด้วย Native FFmpeg (Companion)...');
        const base = opts.companionUrl.replace(/\/+$/, '');
        const qs = new URLSearchParams({
          name: file.name,
          preset: opts.preset,
          denoise: String(opts.denoiseStrength),
          format: opts.format,
        });
        const res = await fetch(`${base}/enhance/audio?${qs.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
          signal,
        });
        if (res.ok) {
          const blob = await res.blob();
          onProgress(100, 'เสร็จสมบูรณ์ (Companion Native FFmpeg)');
          return {
            blob,
            filename: outName,
            mimeType: outMime,
            engineUsed: 'Companion Native FFmpeg',
          };
        }
      } catch (err) {
        if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
        if (opts.engine === 'companion') {
          throw new Error(
            `เชื่อมต่อ Local Companion ไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไม่ทราบสาเหตุ'}`
          );
        }
      }
    } else if (opts.engine === 'companion') {
      throw new Error('Local Companion ยังไม่เปิด หรือไม่พบ FFmpeg ในเครื่อง');
    }
  }

  const nf = Math.round(-15 - (opts.denoiseStrength / 100) * 20); // -15 to -35 dB
  const afMap: Record<AudioEnhancePreset, string> = {
    podcast: `highpass=f=80,afftdn=nf=${nf},acompressor=threshold=-20dB:ratio=3:attack=5:release=60,treble=g=2.5:f=3500,loudnorm=I=-14:TP=-1.5:LRA=11`,
    denoise: `highpass=f=70,lowpass=f=15000,afftdn=nf=${nf},loudnorm=I=-16:TP=-1.5:LRA=11`,
    music: `equalizer=f=60:width_type=o:width=1.5:g=2,equalizer=f=12000:width_type=o:width=1.5:g=2,loudnorm=I=-14:TP=-1:LRA=9`,
    normalize: `loudnorm=I=-14:TP=-1.5:LRA=11`,
  };

  const blob = await runFfmpegJob(
    file,
    opts.format,
    outMime,
    (inputPath, outputPath) => {
      const args = ['-i', inputPath, '-vn', '-af', afMap[opts.preset]];
      if (opts.format === 'mp3') {
        args.push('-c:a', 'libmp3lame', '-b:a', '320k', '-ar', '48000');
      } else if (opts.format === 'wav') {
        args.push('-c:a', 'pcm_s16le', '-ar', '48000');
      } else if (opts.format === 'm4a') {
        args.push('-c:a', 'aac', '-b:a', '256k', '-ar', '48000');
      } else if (opts.format === 'flac') {
        args.push('-c:a', 'flac', '-ar', '48000');
      }
      args.push('-y', outputPath);
      return args;
    },
    signal,
    onProgress,
    'กำลังปรับแต่งคุณภาพเสียง Studio'
  );

  return {
    blob,
    filename: outName,
    mimeType: outMime,
    engineUsed: 'Web FFmpeg Studio',
  };
}

// ==========================================
// 6. Document / PDF Scan HD Engine
// ==========================================
function enhanceDocumentCanvas(
  srcCanvas: HTMLCanvasElement,
  opts: DocumentEnhanceOptions
): HTMLCanvasElement {
  const w = srcCanvas.width;
  const h = srcCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(srcCanvas, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Step 1: Estimate local background illumination & detect whether page is light paper or dark graphic
  let bgData: Uint8ClampedArray | null = null;
  let lightPixelCount = 0;
  const totalPixels = w * h;
  for (let i = 0; i < d.length; i += 16) {
    const luma = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (luma >= 125) lightPixelCount++;
  }
  const isLightPaperPage = lightPixelCount / Math.max(1, totalPixels / 4) >= 0.35;

  if (opts.removeShadows && isLightPaperPage) {
    const smallW = Math.max(24, Math.round(w / 16));
    const smallH = Math.max(24, Math.round(h / 16));
    const small = document.createElement('canvas');
    small.width = smallW;
    small.height = smallH;
    const sCtx = small.getContext('2d')!;
    sCtx.filter = 'blur(4px)';
    sCtx.drawImage(srcCanvas, 0, 0, smallW, smallH);

    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = w;
    bgCanvas.height = h;
    const bCtx = bgCanvas.getContext('2d', { willReadFrequently: true })!;
    bCtx.imageSmoothingEnabled = true;
    bCtx.imageSmoothingQuality = 'high';
    bCtx.drawImage(small, 0, 0, w, h);
    bgData = bCtx.getImageData(0, 0, w, h).data;
  }

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    if (bgData) {
      const br = bgData[i];
      const bg = bgData[i + 1];
      const bb = bgData[i + 2];
      const bgLuma = 0.299 * br + 0.587 * bg + 0.114 * bb;
      // Only remove shadows on paper-like light regions; never blow out dark graphics/photos
      if (bgLuma > 105) {
        const blend = Math.min(1, (bgLuma - 105) / 45);
        const gainR = Math.min(1.65, 248 / Math.max(120, br));
        const gainG = Math.min(1.65, 248 / Math.max(120, bg));
        const gainB = Math.min(1.65, 248 / Math.max(120, bb));
        r = Math.min(255, r * (1 + (gainR - 1) * blend));
        g = Math.min(255, g * (1 + (gainG - 1) * blend));
        b = Math.min(255, b * (1 + (gainB - 1) * blend));
      }
    }

    if (opts.mode === 'crisp-bw') {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      if (isLightPaperPage) {
        const stretched = (gray - 125) * 2.15 + 148;
        const v = stretched > 218 ? 255 : stretched < 35 ? 12 : clampByte(stretched);
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      } else {
        const v = clampByte((gray - 128) * 1.25 + 128);
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
      }
    } else if (opts.mode === 'clean-color') {
      if (isLightPaperPage) {
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (luma > 212 && chroma < 24) {
          d[i] = 255;
          d[i + 1] = 255;
          d[i + 2] = 255;
        } else {
          d[i] = clampByte((r - 128) * 1.2 + 131);
          d[i + 1] = clampByte((g - 128) * 1.2 + 131);
          d[i + 2] = clampByte((b - 128) * 1.2 + 131);
        }
      } else {
        // Dark slide / dark cover: preserve deep blacks, gently boost clarity
        d[i] = clampByte((r - 128) * 1.08 + 128);
        d[i + 1] = clampByte((g - 128) * 1.08 + 128);
        d[i + 2] = clampByte((b - 128) * 1.08 + 128);
      }
    } else {
      // photo-doc: gentle contrast + brightness lift
      const lift = isLightPaperPage ? 134 : 128;
      d[i] = clampByte((r - 128) * 1.1 + lift);
      d[i + 1] = clampByte((g - 128) * 1.1 + lift);
      d[i + 2] = clampByte((b - 128) * 1.1 + lift);
    }
  }

  if (opts.sharpen > 0) {
    applyUnsharpMask(d, w, h, (opts.sharpen / 100) * 2.2, 3);
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('ไม่สามารถแปลงหน้าเอกสารได้'))),
      type,
      quality
    );
  });
}

export async function enhanceDocumentFile(
  file: File,
  opts: DocumentEnhanceOptions,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<EnhanceResult> {
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const isOffice = OFFICE_EXT_RE.test(file.name);
  let workingFile: File = file;

  // Handle Office files (.pptx / .docx / .xlsx)
  if (isOffice) {
    // Path A: If Local Companion with Microsoft Office is online and user wants PDF, convert to PDF first
    if (opts.companionUrl && opts.outputFormat === 'pdf') {
      const caps = await checkCompanionCapabilities(opts.companionUrl);
      if (caps.online && caps.office) {
        onProgress(8, 'กำลังแปลงไฟล์ Office เป็น PDF ผ่าน Local Companion...');
        const base = opts.companionUrl.replace(/\/+$/, '');
        const res = await fetch(
          `${base}/office/to-pdf?name=${encodeURIComponent(file.name)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
            signal,
          }
        );
        if (res.ok) {
          const pdfBlob = await res.blob();
          workingFile = new File([pdfBlob], `${stripExt(file.name)}.pdf`, {
            type: 'application/pdf',
          });
        }
      }
    }

    // Path B: Pure Web fallback — upscale & sharpen embedded raster images inside the Office file!
    if (workingFile === file) {
      onProgress(10, 'กำลังเปิดไฟล์ Office เพื่ออัปความคมชัดรูปภาพภายใน...');
      const JSZip = (await import('jszip')).default;
      const zip = await JSZip.loadAsync(file);
      const mediaEntries = Object.entries(zip.files).filter(
        ([path, entry]) =>
          !entry.dir &&
          /^(ppt|word|xl)\/media\/.+\.(png|jpe?g|webp)$/i.test(path)
      );

      if (mediaEntries.length === 0) {
        throw new Error(
          'ไม่พบรูปภาพภายในไฟล์ Office นี้ (หากต้องการแปลงเป็น PDF HD กรุณาเปิด Local Companion ที่มี Microsoft Office)'
        );
      }

      let beforePreviewBlob: Blob | undefined;
      let afterPreviewBlob: Blob | undefined;
      const previewPages: EnhancePreviewPair[] = [];
      let enhancedCount = 0;

      // Count actual slides/sheets in the Office package for honest reporting
      const slideCount = Object.keys(zip.files).filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p)).length;
      const sheetCount = Object.keys(zip.files).filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p)).length;

      for (let i = 0; i < mediaEntries.length; i++) {
        if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
        const [path, entry] = mediaEntries[i];
        onProgress(
          Math.round(15 + (i / mediaEntries.length) * 75),
          `กำลังอัปความคมชัดรูปภาพในเอกสาร (${i + 1}/${mediaEntries.length})...`
        );
        try {
          const rawBlob = await entry.async('blob');
          const ext = path.split('.').pop()?.toLowerCase() || 'png';
          const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
          const imgFile = new File([rawBlob], path.split('/').pop() || 'img.png', { type: mime });
          const img = await decodeImageFile(imgFile);

          // Scale small embedded images up to 2x (capped at 2560px to keep Office file lightweight)
          const scale = Math.max(img.naturalWidth, img.naturalHeight) < 1200 ? 2 : 1;
          const targetW = Math.min(2560, Math.round(img.naturalWidth * scale));
          const targetH = Math.min(2560, Math.round(img.naturalHeight * scale));
          const canvas = progressiveScaleCanvas(img, targetW, targetH);
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          const imgData = ctx.getImageData(0, 0, targetW, targetH);
          if (opts.sharpen > 0) {
            applyUnsharpMask(imgData.data, targetW, targetH, (opts.sharpen / 100) * 1.4, 4);
          }
          ctx.putImageData(imgData, 0, 0);

          const outBlob = await canvasToBlob(canvas, mime, mime === 'image/png' ? undefined : 0.94);
          zip.file(path, outBlob);
          enhancedCount++;
          if (!beforePreviewBlob) {
            beforePreviewBlob = rawBlob;
            afterPreviewBlob = outBlob;
          }
          if (previewPages.length < 30) {
            previewPages.push({
              label: `รูปที่ ${enhancedCount} (${path.split('/').pop()})`,
              beforeBlob: rawBlob,
              afterBlob: outBlob,
            });
          }
        } catch {
          // Skip unreadable/vector media entries
        }
      }

      onProgress(95, 'กำลังบันทึกไฟล์ Office เวอร์ชัน HD...');
      const ext = file.name.split('.').pop()?.toLowerCase() || 'pptx';
      const officeMimeMap: Record<string, string> = {
        pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
      const outMime = officeMimeMap[ext] || file.type || 'application/octet-stream';
      const outBlob = await zip.generateAsync({ type: 'blob', mimeType: outMime, compression: 'DEFLATE' });
      const unitInfo =
        slideCount > 0
          ? `${slideCount} สไลด์ • อัปคมรูป ${enhancedCount} รูป`
          : sheetCount > 0
          ? `${sheetCount} ชีต • อัปคมรูป ${enhancedCount} รูป`
          : `อัปคมรูปภายใน ${enhancedCount} รูป`;
      onProgress(100, `อัปความคมชัดรูปภาพภายในเอกสาร Office สำเร็จ (${unitInfo})`);
      return {
        blob: outBlob,
        filename: `${stripExt(file.name)}_HD.${ext}`,
        mimeType: outMime,
        engineUsed: `Web Office Media HD (${enhancedCount} รูป)`,
        pageCount: slideCount || sheetCount || undefined,
        detailLabel: unitInfo,
        beforePreviewBlob,
        afterPreviewBlob,
        previewPages,
      };
    }
  }

  const isPdf = workingFile.type === 'application/pdf' || PDF_EXT_RE.test(workingFile.name);
  let beforePreviewBlob: Blob | undefined;
  let afterPreviewBlob: Blob | undefined;
  const previewPages: EnhancePreviewPair[] = [];
  const baseName = stripExt(file.name);

  if (isPdf) {
    onProgress(5, 'กำลังโหลดเอกสาร PDF...');
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();

    const buf = await workingFile.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: buf }).promise;
    const total = pdf.numPages;

    let firstW = 0;
    let firstH = 0;
    let pdfDoc: InstanceType<typeof import('jspdf').jsPDF> | null = null;
    let pngZip: import('jszip') | null = null;
    let singlePngBlob: Blob | null = null;

    if (opts.outputFormat === 'png') {
      if (total > 1) {
        const JSZip = (await import('jszip')).default;
        pngZip = new JSZip();
      }
    } else {
      const { jsPDF } = await import('jspdf');
      // Instantiated on page 1 once dimensions are known
      void jsPDF;
    }

    try {
      for (let p = 1; p <= total; p++) {
        if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');
        onProgress(
          Math.round(8 + ((p - 1) / total) * 80),
          `กำลังปรับความคมชัดเอกสาร หน้า ${p}/${total}...`
        );
        const page = await pdf.getPage(p);
        const viewport = page.getViewport({ scale: opts.dpiScale });
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = Math.round(viewport.width);
        rawCanvas.height = Math.round(viewport.height);
        const rCtx = rawCanvas.getContext('2d')!;
        rCtx.fillStyle = '#ffffff';
        rCtx.fillRect(0, 0, rawCanvas.width, rawCanvas.height);
        await page.render({ canvasContext: rCtx, viewport }).promise;

        const cleanCanvas = enhanceDocumentCanvas(rawCanvas, opts);
        if (p === 1) {
          firstW = cleanCanvas.width;
          firstH = cleanCanvas.height;
        }
        if (p <= 30) {
          const bBlob = await canvasToBlob(rawCanvas, 'image/jpeg', 0.86);
          const aBlob = await canvasToBlob(cleanCanvas, 'image/jpeg', 0.9);
          if (p === 1) {
            beforePreviewBlob = bBlob;
            afterPreviewBlob = aBlob;
          }
          previewPages.push({ label: `หน้า ${p}/${total}`, beforeBlob: bBlob, afterBlob: aBlob });
        }

        // Release raw canvas immediately after creating preview / clean canvas
        rawCanvas.width = 0;
        rawCanvas.height = 0;

        if (opts.outputFormat === 'png') {
          const pageBlob = await canvasToBlob(cleanCanvas, 'image/png');
          if (total === 1) {
            singlePngBlob = pageBlob;
          } else if (pngZip) {
            pngZip.file(`${baseName}_page_${String(p).padStart(3, '0')}.png`, pageBlob);
          }
        } else {
          if (!pdfDoc) {
            const { jsPDF } = await import('jspdf');
            pdfDoc = new jsPDF({
              orientation: cleanCanvas.width > cleanCanvas.height ? 'l' : 'p',
              unit: 'px',
              format: [cleanCanvas.width, cleanCanvas.height],
              hotfixes: ['px_scaling'],
            });
          } else {
            pdfDoc.addPage([cleanCanvas.width, cleanCanvas.height], cleanCanvas.width > cleanCanvas.height ? 'l' : 'p');
          }
          const dataUrl = cleanCanvas.toDataURL('image/jpeg', 0.93);
          pdfDoc.addImage(dataUrl, 'JPEG', 0, 0, cleanCanvas.width, cleanCanvas.height, undefined, 'FAST');
        }

        // Release clean canvas and pdf.js page resources immediately to prevent OOM
        cleanCanvas.width = 0;
        cleanCanvas.height = 0;
        page.cleanup();
      }
    } finally {
      void pdf.destroy();
    }

    if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

    if (opts.outputFormat === 'png') {
      if (total === 1 && singlePngBlob) {
        onProgress(100, 'ปรับคุณภาพเอกสารเสร็จสมบูรณ์');
        return {
          blob: singlePngBlob,
          filename: `${baseName}_CleanDoc.png`,
          mimeType: 'image/png',
          engineUsed: 'Web Document HD',
          width: firstW,
          height: firstH,
          pageCount: 1,
          beforePreviewBlob,
          afterPreviewBlob,
        };
      }
      onProgress(92, `กำลังแพ็กภาพ PNG ${total} หน้าเป็น ZIP...`);
      const zipBlob = await pngZip!.generateAsync({ type: 'blob' });
      onProgress(100, `สร้าง ZIP ภาพ PNG ${total} หน้าเสร็จสมบูรณ์`);
      return {
        blob: zipBlob,
        filename: `${baseName}_HD_Pages.zip`,
        mimeType: 'application/zip',
        engineUsed: 'Web Document HD',
        width: firstW,
        height: firstH,
        pageCount: total,
        detailLabel: `${total} หน้า (ZIP PNG)`,
        beforePreviewBlob,
        afterPreviewBlob,
        previewPages,
      };
    }

    onProgress(95, 'กำลังบันทึกไฟล์ PDF คมชัด...');
    const pdfBlob = pdfDoc!.output('blob');
    onProgress(100, `สร้าง PDF คมชัด ${total} หน้าเสร็จสมบูรณ์`);
    return {
      blob: pdfBlob,
      filename: `${baseName}_HD_Scan.pdf`,
      mimeType: 'application/pdf',
      engineUsed: 'Web Document HD',
      width: firstW,
      height: firstH,
      pageCount: total,
      detailLabel: `${total} หน้า`,
      beforePreviewBlob,
      afterPreviewBlob,
      previewPages,
    };
  }

  onProgress(15, 'กำลังโหลดรูปถ่ายเอกสาร...');
  const img = await decodeImageFile(file);
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const scale = img.naturalWidth < 1200 ? opts.dpiScale : 1;
  const rawCanvas = progressiveScaleCanvas(
    img,
    Math.min(4096, Math.round(img.naturalWidth * scale)),
    Math.min(4096, Math.round(img.naturalHeight * scale))
  );
  onProgress(55, 'กำลังล้างเงาและเพิ่มความคมตัวหนังสือ...');
  const cleanCanvas = enhanceDocumentCanvas(rawCanvas, opts);
  const w = cleanCanvas.width;
  const h = cleanCanvas.height;
  beforePreviewBlob = await canvasToBlob(rawCanvas, 'image/jpeg', 0.88);
  afterPreviewBlob = await canvasToBlob(cleanCanvas, 'image/jpeg', 0.94);
  rawCanvas.width = 0;
  rawCanvas.height = 0;
  previewPages.push({ label: 'หน้า 1/1', beforeBlob: beforePreviewBlob, afterBlob: afterPreviewBlob });

  if (signal.aborted) {
    cleanCanvas.width = 0;
    cleanCanvas.height = 0;
    throw new Error('ยกเลิกโดยผู้ใช้');
  }

  if (opts.outputFormat === 'png') {
    onProgress(95, 'กำลังบันทึกภาพเอกสาร PNG...');
    const blob = await canvasToBlob(cleanCanvas, 'image/png');
    cleanCanvas.width = 0;
    cleanCanvas.height = 0;
    onProgress(100, 'ปรับคุณภาพเอกสารเสร็จสมบูรณ์');
    return {
      blob,
      filename: `${baseName}_CleanDoc.png`,
      mimeType: 'image/png',
      engineUsed: 'Web Document HD',
      width: w,
      height: h,
      pageCount: 1,
      beforePreviewBlob,
      afterPreviewBlob,
    };
  }

  onProgress(88, 'กำลังประกอบไฟล์ PDF คมชัด...');
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: w > h ? 'l' : 'p',
    unit: 'px',
    format: [w, h],
    hotfixes: ['px_scaling'],
  });
  const dataUrl = cleanCanvas.toDataURL('image/jpeg', 0.93);
  doc.addImage(dataUrl, 'JPEG', 0, 0, w, h, undefined, 'FAST');
  cleanCanvas.width = 0;
  cleanCanvas.height = 0;

  const pdfBlob = doc.output('blob');
  onProgress(100, 'สร้าง PDF คมชัด 1 หน้าเสร็จสมบูรณ์');
  return {
    blob: pdfBlob,
    filename: `${baseName}_HD_Scan.pdf`,
    mimeType: 'application/pdf',
    engineUsed: 'Web Document HD',
    width: w,
    height: h,
    pageCount: 1,
    detailLabel: '1 หน้า',
    beforePreviewBlob,
    afterPreviewBlob,
    previewPages,
  };
}

// ==========================================
// 7. GIF / Animation HD Engine
// ==========================================
export async function enhanceGifFile(
  file: File,
  opts: GifEnhanceOptions,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<EnhanceResult> {
  if (signal.aborted) throw new Error('ยกเลิกโดยผู้ใช้');

  const outExt = opts.outputFormat;
  const outMime = outExt === 'mp4' ? 'video/mp4' : 'image/gif';
  const outName = `${stripExt(file.name)}_HD_${opts.scale}x.${outExt}`;

  const filters: string[] = [`fps=${opts.fps}`];
  if (opts.scale > 1) {
    filters.push(`scale=iw*${opts.scale}:-2:flags=lanczos`);
  } else {
    filters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos');
  }
  if (opts.denoise) {
    filters.push('hqdn3d=1.5:1.5:4:4');
  }
  if (opts.sharpen > 0) {
    const luma = (0.35 + (opts.sharpen / 100) * 1.1).toFixed(2);
    filters.push(`unsharp=5:5:${luma}:5:5:0.0`);
  }

  const filterChain = filters.join(',');

  const blob = await runFfmpegJob(
    file,
    outExt,
    outMime,
    (inputPath, outputPath) => {
      if (outExt === 'mp4') {
        return [
          '-i',
          inputPath,
          '-vf',
          filterChain,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '18',
          '-movflags',
          '+faststart',
          '-y',
          outputPath,
        ];
      }
      return [
        '-i',
        inputPath,
        '-vf',
        `${filterChain},split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=sierra2_4a`,
        '-y',
        outputPath,
      ];
    },
    signal,
    onProgress,
    outExt === 'mp4' ? 'กำลังแปลงภาพเคลื่อนไหวเป็น MP4 HD' : 'กำลังอัปความคมชัด GIF HD'
  );

  return {
    blob,
    filename: outName,
    mimeType: outMime,
    engineUsed: 'Web FFmpeg Palette HD',
  };
}
