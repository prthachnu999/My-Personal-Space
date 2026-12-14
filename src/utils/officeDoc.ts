import JSZip from 'jszip';
import { getExtension } from './format';

export type OfficeType = 'pptx' | 'docx' | 'xlsx';

export interface OfficeInfo {
  type: OfficeType;
  mediaCount: number;
  mediaBytes: number;
  thumbUrl?: string;
}

export interface OfficePreviewSection {
  title: string;
  lines: string[];
  rows?: string[][];
}

export interface OfficePreviewData {
  type: OfficeType;
  thumbUrl?: string;
  sections: OfficePreviewSection[];
  images: { name: string; url: string; size: number }[];
}

export interface OfficeImageChange {
  path: string;
  newPath: string;
  before: Blob;
  after: Blob;
}

export interface OfficeCompressResult {
  blob: Blob;
  changes: OfficeImageChange[];
  skipped: number;
}

export interface OfficeCompressOptions {
  quality: number; // 10-100
  resizeMode: string; // '1' | '0.75' | '0.5' | 'fhd' | 'hd' | 'web'
  convertOpaquePng: boolean;
  signal?: AbortSignal;
  onProgress?: (pct: number, msg: string) => void;
}

const MEDIA_DIR_RE = /^(ppt|word|xl)\/media\//i;
const RASTER_RE = /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i;
const RECODE_RE = /\.(png|jpe?g)$/i;
const THUMB_RE = /^docProps\/thumbnail\.(jpe?g|png)$/i;

const MIME_BY_TYPE: Record<OfficeType, string> = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

export function getOfficeType(name: string): OfficeType | null {
  const ext = getExtension(name);
  return ext === 'pptx' || ext === 'docx' || ext === 'xlsx' ? ext : null;
}

export function isOfficeFile(file: File): boolean {
  return getOfficeType(file.name) !== null;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('ยกเลิกโดยผู้ใช้', 'AbortError');
}

/** Reads the package without extracting anything into the queue. */
export async function inspectOfficeFile(file: File): Promise<OfficeInfo> {
  const type = getOfficeType(file.name);
  if (!type) throw new Error('ไม่ใช่ไฟล์ Office (pptx/docx/xlsx)');
  const zip = await JSZip.loadAsync(file);
  let mediaCount = 0;
  let mediaBytes = 0;
  let thumbEntry: JSZip.JSZipObject | null = null;
  let firstMediaEntry: JSZip.JSZipObject | null = null;
  let firstMediaPath = '';
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (THUMB_RE.test(path)) {
      thumbEntry = entry;
      continue;
    }
    if (!MEDIA_DIR_RE.test(path) || !RASTER_RE.test(path)) continue;
    mediaCount++;
    if (!firstMediaEntry || path.localeCompare(firstMediaPath, 'en', { numeric: true }) < 0) {
      firstMediaEntry = entry;
      firstMediaPath = path;
    }
    // JSZip keeps the uncompressed size in private metadata; fall back to reading the bytes.
    const size = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    mediaBytes += typeof size === 'number' ? size : (await entry.async('uint8array')).length;
  }
  let thumbUrl: string | undefined;
  const coverSource = thumbEntry || firstMediaEntry;
  if (coverSource) {
    try {
      const blob = await coverSource.async('blob');
      if (blob.size > 0) thumbUrl = URL.createObjectURL(blob);
    } catch {
      // ignore thumbnail decode errors
    }
  }
  return { type, mediaCount, mediaBytes, thumbUrl };
}

function extractXmlTextLines(xml: string, paragraphTag: string, textTag: string): string[] {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const paras = Array.from(doc.getElementsByTagNameNS('*', paragraphTag));
    const lines: string[] = [];
    for (const p of paras) {
      const texts = Array.from(p.getElementsByTagNameNS('*', textTag))
        .map((n) => n.textContent || '')
        .join('')
        .trim();
      if (texts) lines.push(texts);
    }
    return lines;
  } catch {
    return [];
  }
}

/** Parses Office XML + embedded images on-device for instant mobile/desktop preview. */
export async function previewOfficeFile(file: File): Promise<OfficePreviewData> {
  const type = getOfficeType(file.name);
  if (!type) throw new Error('ไม่ใช่ไฟล์ Office (pptx/docx/xlsx)');
  const zip = await JSZip.loadAsync(file);

  let thumbUrl: string | undefined;
  const thumbKey = Object.keys(zip.files).find((p) => !zip.files[p].dir && THUMB_RE.test(p));
  if (thumbKey) {
    const b = await zip.files[thumbKey].async('blob');
    if (b.size > 0) thumbUrl = URL.createObjectURL(b);
  }

  const imagePaths = Object.keys(zip.files)
    .filter((p) => !zip.files[p].dir && MEDIA_DIR_RE.test(p) && RASTER_RE.test(p))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const images: { name: string; url: string; size: number }[] = [];
  for (const p of imagePaths.slice(0, 60)) {
    const b = await zip.files[p].async('blob');
    const name = p.split('/').pop() || 'image';
    images.push({ name, url: URL.createObjectURL(b), size: b.size });
  }
  if (!thumbUrl && images[0]) thumbUrl = images[0].url;

  const sections: OfficePreviewSection[] = [];
  if (type === 'pptx') {
    const slidePaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (let i = 0; i < slidePaths.length; i++) {
      const xml = await zip.files[slidePaths[i]].async('string');
      const lines = extractXmlTextLines(xml, 'p', 't');
      sections.push({
        title: `สไลด์ ${i + 1}`,
        lines: lines.length ? lines : ['(ไม่มีข้อความบนสไลด์นี้ — อาจเป็นภาพล้วน)'],
      });
    }
  } else if (type === 'docx') {
    const docFile = zip.files['word/document.xml'];
    if (docFile) {
      const xml = await docFile.async('string');
      const lines = extractXmlTextLines(xml, 'p', 't');
      sections.push({
        title: 'เนื้อหาเอกสาร Word',
        lines: lines.length ? lines : ['(ไม่พบข้อความในเอกสาร)'],
      });
    }
  } else if (type === 'xlsx') {
    const sharedStrings: string[] = [];
    const ssFile = zip.files['xl/sharedStrings.xml'];
    if (ssFile) {
      const ssXml = await ssFile.async('string');
      const ssDoc = new DOMParser().parseFromString(ssXml, 'application/xml');
      for (const si of Array.from(ssDoc.getElementsByTagNameNS('*', 'si'))) {
        const txt = Array.from(si.getElementsByTagNameNS('*', 't'))
          .map((t) => t.textContent || '')
          .join('');
        sharedStrings.push(txt);
      }
    }
    const sheetPaths = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
      const sXml = await zip.files[sheetPaths[sIdx]].async('string');
      const sDoc = new DOMParser().parseFromString(sXml, 'application/xml');
      const rows: string[][] = [];
      for (const rowEl of Array.from(sDoc.getElementsByTagNameNS('*', 'row')).slice(0, 80)) {
        const cells: string[] = [];
        for (const cEl of Array.from(rowEl.getElementsByTagNameNS('*', 'c')).slice(0, 20)) {
          const t = cEl.getAttribute('t');
          const vEl = cEl.getElementsByTagNameNS('*', 'v')[0];
          const isEl = cEl.getElementsByTagNameNS('*', 'is')[0];
          let val = '';
          if (t === 's' && vEl?.textContent) {
            val = sharedStrings[parseInt(vEl.textContent, 10)] || '';
          } else if (t === 'inlineStr' && isEl) {
            val = isEl.textContent || '';
          } else {
            val = vEl?.textContent || '';
          }
          cells.push(val);
        }
        if (cells.some((c) => c.trim())) rows.push(cells);
      }
      sections.push({
        title: `ชีต ${sIdx + 1}`,
        lines: rows.length ? [] : ['(ชีตว่าง)'],
        rows,
      });
    }
  }

  return { type, thumbUrl, sections, images };
}

/** Embedded pictures (content only — the docProps thumbnail is skipped). Bytes are untouched. */
export async function extractOfficeImages(file: File): Promise<File[]> {
  const zip = await JSZip.loadAsync(file);
  const out: File[] = [];
  const paths = Object.keys(zip.files)
    .filter((p) => !zip.files[p].dir && MEDIA_DIR_RE.test(p) && RASTER_RE.test(p))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  for (const path of paths) {
    const blob = await zip.files[path].async('blob');
    const name = path.split('/').pop() || 'image.png';
    out.push(new File([blob], name, { type: mimeForName(name) }));
  }
  return out;
}

function mimeForName(name: string): string {
  const ext = getExtension(name);
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'tif' || ext === 'tiff') return 'image/tiff';
  return `image/${ext || 'png'}`;
}

export function computeResize(w: number, h: number, resizeMode: string): { w: number; h: number } {
  let nw = w;
  let nh = h;
  if (resizeMode === '0.75') {
    nw = w * 0.75;
    nh = h * 0.75;
  } else if (resizeMode === '0.5') {
    nw = w * 0.5;
    nh = h * 0.5;
  } else {
    const limit = resizeMode === 'fhd' ? 1920 : resizeMode === 'hd' ? 1280 : resizeMode === 'web' ? 800 : 0;
    if (limit && w > limit) {
      nh = (h * limit) / w;
      nw = limit;
    }
  }
  return { w: Math.max(1, Math.round(nw)), h: Math.max(1, Math.round(nh)) };
}

function canvasToBlob(c: HTMLCanvasElement, mime: string, q?: number): Promise<Blob | null> {
  return new Promise((res) => c.toBlob(res, mime, q));
}

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Recompresses the pictures *inside* a PPTX/DOCX/XLSX and repacks the same package,
 * so text, layout, animations and notes are preserved. A picture is only replaced
 * when the new version is smaller. Opaque PNGs can be turned into JPEG; the
 * relationship targets and [Content_Types].xml are rewritten to match.
 */
export async function compressOfficeFile(file: File, opts: OfficeCompressOptions): Promise<OfficeCompressResult> {
  const type = getOfficeType(file.name);
  if (!type) throw new Error('ไม่ใช่ไฟล์ Office (pptx/docx/xlsx)');
  const zip = await JSZip.loadAsync(file);
  const q = Math.min(1, Math.max(0.1, opts.quality / 100));
  const targets = Object.keys(zip.files).filter(
    (p) => !zip.files[p].dir && ((MEDIA_DIR_RE.test(p) && RECODE_RE.test(p)) || THUMB_RE.test(p))
  );
  const changes: OfficeImageChange[] = [];
  const renames: { dir: string; oldName: string; newName: string }[] = [];
  let skipped = 0;

  for (let i = 0; i < targets.length; i++) {
    throwIfAborted(opts.signal);
    const path = targets[i];
    opts.onProgress?.(Math.round((i / Math.max(1, targets.length)) * 90), `บีบอัดรูปในไฟล์ ${i + 1}/${targets.length}`);
    const before = await zip.files[path].async('blob');
    const isPng = /\.png$/i.test(path);
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(before);
    } catch {
      skipped++;
      continue;
    }
    const { w, h } = computeResize(bitmap.width, bitmap.height, opts.resizeMode);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: isPng })!;

    let after: Blob | null = null;
    let newPath = path;
    if (isPng) {
      ctx.drawImage(bitmap, 0, 0, w, h);
      const transparent = hasTransparency(ctx, w, h);
      if (!transparent && opts.convertOpaquePng) {
        const jpg = await canvasToBlob(c, 'image/jpeg', q);
        if (jpg && jpg.type === 'image/jpeg') {
          const dir = path.slice(0, path.lastIndexOf('/') + 1);
          const base = path.slice(dir.length).replace(/\.png$/i, '');
          let candidate = `${base}.jpeg`;
          let n = 1;
          while (zip.files[dir + candidate]) candidate = `${base}_${n++}.jpeg`;
          after = jpg;
          newPath = dir + candidate;
        }
      }
      if (!after && (w !== bitmap.width || h !== bitmap.height)) {
        after = await canvasToBlob(c, 'image/png'); // PNG has no quality knob; only resizing shrinks it
      }
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      after = await canvasToBlob(c, 'image/jpeg', q);
    }
    bitmap.close();

    if (!after || after.size >= before.size) {
      skipped++;
      continue;
    }
    if (newPath !== path) {
      zip.remove(path);
      const dir = path.slice(0, path.lastIndexOf('/') + 1);
      renames.push({ dir, oldName: path.slice(dir.length), newName: newPath.slice(dir.length) });
    }
    zip.file(newPath, after);
    changes.push({ path, newPath, before, after });
  }

  if (renames.length) {
    throwIfAborted(opts.signal);
    opts.onProgress?.(92, 'กำลังอัปเดตการอ้างอิงรูปในเอกสาร...');
    const relPaths = Object.keys(zip.files).filter((p) => !zip.files[p].dir && /\.rels$/i.test(p));
    for (const rel of relPaths) {
      let xml = await zip.files[rel].async('string');
      let changed = false;
      for (const r of renames) {
        // Targets look like "../media/image1.png" (pptx/xlsx) or "media/image1.png" (docx)
        const re = new RegExp(`(Target="[^"]*media/)${escapeRe(r.oldName)}"`, 'g');
        const next = xml.replace(re, `$1${r.newName}"`);
        if (next !== xml) {
          xml = next;
          changed = true;
        }
      }
      if (changed) zip.file(rel, xml);
    }
    const ctPath = Object.keys(zip.files).find((p) => p.toLowerCase() === '[content_types].xml');
    if (ctPath) {
      let ct = await zip.files[ctPath].async('string');
      for (const r of renames) {
        const oldPart = `/${r.dir}${r.oldName}`;
        const newPart = `/${r.dir}${r.newName}`;
        ct = ct.replace(
          new RegExp(`<Override PartName="${escapeRe(oldPart)}" ContentType="[^"]*"\\s*/>`, 'gi'),
          `<Override PartName="${newPart}" ContentType="image/jpeg"/>`
        );
      }
      if (!/<Default\s+Extension="jpeg"/i.test(ct)) {
        ct = ct.replace(/<Types([^>]*)>/, `<Types$1><Default Extension="jpeg" ContentType="image/jpeg"/>`);
      }
      zip.file(ctPath, ct);
    }
  }

  throwIfAborted(opts.signal);
  opts.onProgress?.(95, 'กำลังแพ็กไฟล์กลับ...');
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: MIME_BY_TYPE[type],
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  return { blob, changes, skipped };
}

/** Asks the local companion (Microsoft Office via COM) to export the document to PDF. */
export async function officeToPdfViaCompanion(file: File, companionUrl: string, signal?: AbortSignal): Promise<Blob> {
  const base = companionUrl.replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}/office/to-pdf?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
      signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new Error('เชื่อมต่อ Local Companion ไม่ได้ (เปิด เปิด_Local_Downloader.bat ก่อน)');
  }
  if (!res.ok) {
    let msg = `Companion ตอบกลับ ${res.status}`;
    try {
      const j = await res.json();
      if (j?.error) msg = j.error;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  return blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
}

export type CompanionOfficeState = 'checking' | 'ready' | 'no-office' | 'offline';

export async function checkCompanionOffice(companionUrl: string): Promise<CompanionOfficeState> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(`${companionUrl.replace(/\/+$/, '')}/health`, { signal: ctrl.signal });
    if (!res.ok) return 'offline';
    const j = await res.json();
    return j?.office ? 'ready' : 'no-office';
  } catch {
    return 'offline';
  } finally {
    window.clearTimeout(timer);
  }
}
