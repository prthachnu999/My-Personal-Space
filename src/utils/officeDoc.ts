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

export interface PptxTextRun {
  text: string;
  color?: string;
  sizePt?: number;
  bold?: boolean;
  italic?: boolean;
}

export interface PptxParagraph {
  align?: 'left' | 'center' | 'right';
  runs: PptxTextRun[];
}

export interface PptxElement {
  kind: 'shape' | 'image';
  x: number; // % 0..100
  y: number; // % 0..100
  w: number; // % 0..100
  h: number; // % 0..100
  bg?: string;
  border?: string;
  borderW?: number;
  radius?: boolean;
  isEllipse?: boolean;
  imgUrl?: string;
  paragraphs?: PptxParagraph[];
}

export interface PptxSlideVisual {
  index: number;
  widthPx: number;
  heightPx: number;
  bg: string;
  bgImgUrl?: string;
  elements: PptxElement[];
}

export interface OfficePreviewData {
  type: OfficeType;
  thumbUrl?: string;
  slides?: PptxSlideVisual[];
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
  // For PPTX, always render Slide 1 directly first (embedded docProps/thumbnail.* is often blank white or WMF)
  if (type === 'pptx') {
    try {
      const slides = await parsePptxSlides(zip, 1);
      if (slides[0]) {
        thumbUrl = await renderPptxSlideThumb(slides[0]);
        // Revoke any temporary slide image URLs created just for thumb generation
        slides[0].elements.forEach((el) => el.imgUrl && URL.revokeObjectURL(el.imgUrl));
        if (slides[0].bgImgUrl) URL.revokeObjectURL(slides[0].bgImgUrl);
      }
    } catch {
      // ignore slide render error
    }
  }
  if (!thumbUrl && thumbEntry) {
    try {
      const blob = await thumbEntry.async('blob');
      if (blob.size > 0) thumbUrl = URL.createObjectURL(blob);
    } catch {
      // ignore thumbnail decode errors
    }
  }
  if (!thumbUrl && firstMediaEntry) {
    try {
      const blob = await firstMediaEntry.async('blob');
      if (blob.size > 0) thumbUrl = URL.createObjectURL(blob);
    } catch {
      // ignore
    }
  }
  return { type, mediaCount, mediaBytes, thumbUrl };
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '#111827',
  tx1: '#111827',
  lt1: '#ffffff',
  bg1: '#ffffff',
  dk2: '#1f2937',
  tx2: '#374151',
  lt2: '#f3f4f6',
  bg2: '#f3f4f6',
  accent1: '#06b6d4',
  accent2: '#6366f1',
  accent3: '#10b981',
  accent4: '#f59e0b',
  accent5: '#ef4444',
  accent6: '#8b5cf6',
};

function parseThemeColors(xml: string): Record<string, string> {
  const map: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const scheme = doc.getElementsByTagNameNS('*', 'clrScheme')[0];
    if (!scheme) return map;
    for (const child of Array.from(scheme.children)) {
      const key = child.localName;
      const srgb = child.getElementsByTagNameNS('*', 'srgbClr')[0]?.getAttribute('val');
      const sys = child.getElementsByTagNameNS('*', 'sysClr')[0]?.getAttribute('lastClr');
      const hex = srgb || sys;
      if (hex && /^[0-9a-f]{6}$/i.test(hex)) map[key] = `#${hex}`;
    }
    map.tx1 = map.dk1;
    map.bg1 = map.lt1;
    map.tx2 = map.dk2;
    map.bg2 = map.lt2;
  } catch {
    // ignore
  }
  return map;
}

function readColorFromFill(parent: Element | null | undefined, theme: Record<string, string>): string | undefined {
  if (!parent) return undefined;
  const solid = parent.getElementsByTagNameNS('*', 'solidFill')[0];
  if (!solid) return undefined;
  const srgb = solid.getElementsByTagNameNS('*', 'srgbClr')[0];
  const scheme = solid.getElementsByTagNameNS('*', 'schemeClr')[0];
  let hex: string | undefined;
  let colorEl: Element | undefined;
  if (srgb?.getAttribute('val')) {
    hex = `#${srgb.getAttribute('val')}`;
    colorEl = srgb;
  } else if (scheme?.getAttribute('val')) {
    hex = theme[scheme.getAttribute('val')!];
    colorEl = scheme;
  }
  if (!hex) return undefined;
  const alphaVal = colorEl?.getElementsByTagNameNS('*', 'alpha')[0]?.getAttribute('val');
  if (alphaVal) {
    const a = Math.max(0, Math.min(1, parseInt(alphaVal, 10) / 100000));
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${a.toFixed(2)})`;
  }
  return hex;
}

function resolveZipTarget(basePath: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = basePath.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

async function parsePptxSlides(zip: JSZip, maxSlides = 60): Promise<PptxSlideVisual[]> {
  let slideCx = 12192000; // 16:9 default (13.333 in)
  let slideCy = 6858000;  // 7.5 in
  const presFile = zip.files['ppt/presentation.xml'];
  if (presFile) {
    try {
      const presDoc = new DOMParser().parseFromString(await presFile.async('string'), 'application/xml');
      const sz = presDoc.getElementsByTagNameNS('*', 'sldSz')[0];
      const cx = parseInt(sz?.getAttribute('cx') || '', 10);
      const cy = parseInt(sz?.getAttribute('cy') || '', 10);
      if (cx > 0 && cy > 0) {
        slideCx = cx;
        slideCy = cy;
      }
    } catch {
      // use default 16:9
    }
  }
  const widthPx = Math.round(slideCx / 9525);
  const heightPx = Math.round(slideCy / 9525);

  const themeFile = zip.files['ppt/theme/theme1.xml'];
  const theme = themeFile ? parseThemeColors(await themeFile.async('string')) : DEFAULT_THEME_COLORS;

  // Read master/layout default background color as fallback for dark-themed decks
  let masterBg: string | undefined;
  for (const mPath of ['ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml']) {
    const mf = zip.files[mPath];
    if (!mf) continue;
    try {
      const mDoc = new DOMParser().parseFromString(await mf.async('string'), 'application/xml');
      const mBg = readColorFromFill(mDoc.getElementsByTagNameNS('*', 'bg')[0], theme);
      if (mBg) {
        masterBg = mBg;
        break;
      }
    } catch {
      // ignore
    }
  }

  const slidePaths = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .slice(0, maxSlides);

  const blobUrlCache = new Map<string, string>();
  const getZipImgUrl = async (zipPath: string): Promise<string | undefined> => {
    const cached = blobUrlCache.get(zipPath);
    if (cached) return cached;
    const f = zip.files[zipPath];
    if (!f || f.dir) return undefined;
    const blob = await f.async('blob');
    if (!blob.size) return undefined;
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(zipPath, url);
    return url;
  };

  const slides: PptxSlideVisual[] = [];
  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i];
    const relsPath = slidePath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
    const relMap = new Map<string, string>();
    const relsFile = zip.files[relsPath];
    if (relsFile) {
      try {
        const rDoc = new DOMParser().parseFromString(await relsFile.async('string'), 'application/xml');
        for (const rel of Array.from(rDoc.getElementsByTagNameNS('*', 'Relationship'))) {
          const id = rel.getAttribute('Id');
          const target = rel.getAttribute('Target');
          if (id && target) relMap.set(id, resolveZipTarget(slidePath, target));
        }
      } catch {
        // ignore rels error
      }
    }

    const sDoc = new DOMParser().parseFromString(await zip.files[slidePath].async('string'), 'application/xml');
    const bgEl = sDoc.getElementsByTagNameNS('*', 'bg')[0];
    let bg = readColorFromFill(bgEl, theme) || masterBg || theme.bg1 || '#ffffff';
    let bgImgUrl: string | undefined;
    const bgBlip = bgEl?.getElementsByTagNameNS('*', 'blip')[0];
    const bgRid = bgBlip?.getAttribute('r:embed') || bgBlip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
    if (bgRid && relMap.has(bgRid)) {
      bgImgUrl = await getZipImgUrl(relMap.get(bgRid)!);
    }

    const elements: PptxElement[] = [];
    const spTree = sDoc.getElementsByTagNameNS('*', 'spTree')[0];
    if (spTree) {
      const visitNodes = async (container: Element) => {
        for (const node of Array.from(container.children)) {
          const tag = node.localName;
          if (tag === 'grpSp') {
            await visitNodes(node);
            continue;
          }
          if (tag !== 'sp' && tag !== 'pic') continue;
          const spPr = node.getElementsByTagNameNS('*', 'spPr')[0];
          const xfrm = spPr?.getElementsByTagNameNS('*', 'xfrm')[0];
          const off = xfrm?.getElementsByTagNameNS('*', 'off')[0];
          const ext = xfrm?.getElementsByTagNameNS('*', 'ext')[0];
          const ox = parseInt(off?.getAttribute('x') || '0', 10);
          const oy = parseInt(off?.getAttribute('y') || '0', 10);
          const ecx = parseInt(ext?.getAttribute('cx') || '0', 10);
          const ecy = parseInt(ext?.getAttribute('cy') || '0', 10);
          if (ecx <= 0 || ecy <= 0) continue;

          const x = (ox / slideCx) * 100;
          const y = (oy / slideCy) * 100;
          const w = (ecx / slideCx) * 100;
          const h = (ecy / slideCy) * 100;

          if (tag === 'pic') {
            const blip = node.getElementsByTagNameNS('*', 'blip')[0];
            const rid =
              blip?.getAttribute('r:embed') ||
              blip?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
            const imgUrl = rid && relMap.has(rid) ? await getZipImgUrl(relMap.get(rid)!) : undefined;
            if (imgUrl) {
              elements.push({ kind: 'image', x, y, w, h, imgUrl });
            }
            continue;
          }

          // Shape (<p:sp>)
          const prst = spPr?.getElementsByTagNameNS('*', 'prstGeom')[0]?.getAttribute('prst') || '';
          const directFill = spPr
            ? Array.from(spPr.children).find((c) => c.localName === 'solidFill')
            : undefined;
          const fillColor = directFill
            ? readColorFromFill({ getElementsByTagNameNS: () => [directFill] } as unknown as Element, theme)
            : undefined;
          const ln = spPr?.getElementsByTagNameNS('*', 'ln')[0];
          const border = readColorFromFill(ln, theme);
          const borderW = ln?.getAttribute('w') ? Math.max(1, Math.round(parseInt(ln.getAttribute('w')!, 10) / 12700)) : border ? 1 : 0;

          const txBody = node.getElementsByTagNameNS('*', 'txBody')[0];
          const paragraphs: PptxParagraph[] = [];
          if (txBody) {
            for (const pEl of Array.from(txBody.getElementsByTagNameNS('*', 'p'))) {
              const pPr = pEl.getElementsByTagNameNS('*', 'pPr')[0];
              const algn = pPr?.getAttribute('algn');
              const align: 'left' | 'center' | 'right' =
                algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : 'left';
              const runs: PptxTextRun[] = [];
              for (const child of Array.from(pEl.children)) {
                if (child.localName === 'r') {
                  const t = child.getElementsByTagNameNS('*', 't')[0]?.textContent || '';
                  if (!t) continue;
                  const rPr = child.getElementsByTagNameNS('*', 'rPr')[0];
                  const szRaw = rPr?.getAttribute('sz');
                  const sizePt = szRaw ? parseInt(szRaw, 10) / 100 : undefined;
                  const bold = rPr?.getAttribute('b') === '1';
                  const italic = rPr?.getAttribute('i') === '1';
                  const color = readColorFromFill(rPr, theme);
                  runs.push({ text: t, color, sizePt, bold, italic });
                } else if (child.localName === 'br') {
                  runs.push({ text: '\n' });
                }
              }
              if (runs.length > 0) paragraphs.push({ align, runs });
            }
          }

          if (fillColor || border || paragraphs.length > 0) {
            elements.push({
              kind: 'shape',
              x,
              y,
              w,
              h,
              bg: fillColor,
              border,
              borderW,
              radius: /round|pill/i.test(prst),
              isEllipse: /ellipse|oval|circle/i.test(prst),
              paragraphs: paragraphs.length ? paragraphs : undefined,
            });
          }
        }
      };
      await visitNodes(spTree);
    }

    // If background is white and there's a dark full-bleed shape, keep bg white; otherwise fine
    slides.push({ index: i + 1, widthPx, heightPx, bg, bgImgUrl, elements });
  }
  return slides;
}

/** Renders a parsed PPTX slide onto a canvas to generate a visual cover or zoomable image. */
export async function renderPptxSlideThumb(slide: PptxSlideVisual, targetWidth = 480): Promise<string | undefined> {
  const cw = targetWidth;
  const ch = Math.max(180, Math.round((cw * slide.heightPx) / (slide.widthPx || 960)));
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  ctx.fillStyle = slide.bg || '#ffffff';
  ctx.fillRect(0, 0, cw, ch);

  const loadImg = (src: string) =>
    new Promise<HTMLImageElement | null>((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = src;
    });

  if (slide.bgImgUrl) {
    const bgIm = await loadImg(slide.bgImgUrl);
    if (bgIm) ctx.drawImage(bgIm, 0, 0, cw, ch);
  }

  const scale = cw / (slide.widthPx || 960);
  for (const el of slide.elements) {
    const x = (el.x / 100) * cw;
    const y = (el.y / 100) * ch;
    const w = (el.w / 100) * cw;
    const h = (el.h / 100) * ch;

    if (el.kind === 'image' && el.imgUrl) {
      const im = await loadImg(el.imgUrl);
      if (im) ctx.drawImage(im, x, y, w, h);
      continue;
    }

    if (el.bg || el.border) {
      ctx.beginPath();
      if (el.isEllipse) {
        ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
      } else if (el.radius && ctx.roundRect) {
        ctx.roundRect(x, y, w, h, Math.min(8, w * 0.1, h * 0.1));
      } else {
        ctx.rect(x, y, w, h);
      }
      if (el.bg) {
        ctx.fillStyle = el.bg;
        ctx.fill();
      }
      if (el.border) {
        ctx.strokeStyle = el.border;
        ctx.lineWidth = Math.max(0.75, (el.borderW || 1) * scale);
        ctx.stroke();
      }
    }

    if (el.paragraphs?.length) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const pad = Math.max(3, 6 * scale);
      const maxW = Math.max(12, w - pad * 2);
      let curY = y + pad;
      for (const p of el.paragraphs) {
        const lineText = p.runs.map((r) => r.text).join('');
        const firstRun = p.runs[0];
        const pxSize = Math.max(6, Math.min(72, (firstRun?.sizePt || 14) * 1.333 * scale));
        ctx.font = `${firstRun?.bold ? '700 ' : ''}${pxSize.toFixed(1)}px "IBM Plex Sans Thai", "Segoe UI", sans-serif`;
        ctx.fillStyle = firstRun?.color || (slide.bg === '#ffffff' ? '#111827' : '#f4f4f5');
        ctx.textAlign = p.align === 'center' ? 'center' : p.align === 'right' ? 'right' : 'left';
        ctx.textBaseline = 'top';
        const tx = p.align === 'center' ? x + w / 2 : p.align === 'right' ? x + w - pad : x + pad;

        // Wrap long Thai/English lines cleanly across multiple lines
        for (const rawLine of lineText.split('\n')) {
          let buf = '';
          for (const ch of [...rawLine]) {
            const test = buf + ch;
            if (buf && ctx.measureText(test).width > maxW) {
              ctx.fillText(buf, tx, curY);
              curY += pxSize * 1.28;
              buf = ch.trim() ? ch : '';
              if (curY > y + h) break;
            } else {
              buf = test;
            }
          }
          if (buf && curY <= y + h) {
            ctx.fillText(buf, tx, curY);
            curY += pxSize * 1.28;
          }
          if (curY > y + h) break;
        }
        curY += pxSize * 0.15;
        if (curY > y + h) break;
      }
      ctx.restore();
    }
  }

  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.86);
  return blob ? URL.createObjectURL(blob) : undefined;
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
  let slides: PptxSlideVisual[] | undefined;
  if (type === 'pptx') {
    slides = await parsePptxSlides(zip, 60);
    if (!thumbUrl && slides[0]) {
      thumbUrl = await renderPptxSlideThumb(slides[0]);
    }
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
    const sheetNames: string[] = [];
    const wbFile = zip.files['xl/workbook.xml'];
    if (wbFile) {
      try {
        const wbXml = await wbFile.async('string');
        const wbDoc = new DOMParser().parseFromString(wbXml, 'application/xml');
        for (const shEl of Array.from(wbDoc.getElementsByTagNameNS('*', 'sheet'))) {
          const nm = shEl.getAttribute('name');
          if (nm) sheetNames.push(nm);
        }
      } catch {
        // Fallback to ชีต N
      }
    }
    const sheetPaths = Object.keys(zip.files)
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const colRefToIdx = (ref: string | null): number => {
      if (!ref) return -1;
      const m = /^([A-Z]+)/i.exec(ref);
      if (!m) return -1;
      let idx = 0;
      const letters = m[1].toUpperCase();
      for (let i = 0; i < letters.length; i++) {
        idx = idx * 26 + (letters.charCodeAt(i) - 64);
      }
      return idx - 1;
    };
    for (let sIdx = 0; sIdx < sheetPaths.length; sIdx++) {
      const sXml = await zip.files[sheetPaths[sIdx]].async('string');
      const sDoc = new DOMParser().parseFromString(sXml, 'application/xml');
      const rows: string[][] = [];
      for (const rowEl of Array.from(sDoc.getElementsByTagNameNS('*', 'row')).slice(0, 80)) {
        const cells: string[] = [];
        for (const cEl of Array.from(rowEl.getElementsByTagNameNS('*', 'c'))) {
          const colIdx = colRefToIdx(cEl.getAttribute('r'));
          const targetIdx = colIdx >= 0 ? colIdx : cells.length;
          if (targetIdx >= 20) continue;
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
          while (cells.length < targetIdx) cells.push('');
          cells[targetIdx] = val;
        }
        if (cells.some((c) => c.trim())) rows.push(cells);
      }
      sections.push({
        title: sheetNames[sIdx] || `ชีต ${sIdx + 1}`,
        lines: rows.length ? [] : ['(ชีตว่าง)'],
        rows,
      });
    }
  }

  return { type, thumbUrl, slides, sections, images };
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
    const longEdge = Math.max(w, h);
    if (limit && longEdge > limit) {
      const scale = limit / longEdge;
      nw = w * scale;
      nh = h * scale;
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
        // Targets look like "../media/image1.png" (pptx/xlsx), "media/image1.png" (docx), or "docProps/thumbnail.png"
        const reMedia = new RegExp(`(Target="[^"]*(?:media|docProps)/)${escapeRe(r.oldName)}"`, 'g');
        const next = xml.replace(reMedia, `$1${r.newName}"`);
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
          new RegExp(`<Override\\b[^>]*PartName="${escapeRe(oldPart)}"[^>]*\\/>`, 'gi'),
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
