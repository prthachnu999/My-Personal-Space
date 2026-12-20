/**
 * Real Media & Document Metadata Prober (Zero Guessing)
 * Reads genuine container/file metadata directly from the uploaded File:
 * - Video (MP4/MOV/M4V): ISO-BMFF binary box parser (mvhd, trak/tkhd, mdhd, hdlr, stsd, stts)
 *   so resolution, duration, FPS, codec, and average bitrate are extracted even when Chrome
 *   cannot natively decode the video codec (e.g., H.265/HEVC, 10-bit H.264, MPEG-4).
 * - Video (WebM/MKV/OGV) & Audio: Browser native <video>/<audio> metadata probe + WAV/FLAC/MP3
 *   binary header parser for real sampleRateHz and channels (Mono/Stereo).
 * - GIF: Binary GIF87a/GIF89a parser for real width, height, frameCount, durationSec, and average fps.
 * - Image: Browser native image dimension probe (width, height).
 * - PDF: pdfjs-dist numPages probe (real page count).
 * - Office (PPTX/DOCX/XLSX): JSZip structure probe (real slide/sheet/page count & embedded media count).
 *
 * Any property that cannot be genuinely read from the file is left undefined (never guessed).
 */

export interface MediaMetadata {
  kind: 'video' | 'image' | 'gif' | 'audio' | 'document' | 'office' | 'other';
  container?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fps?: number;
  bitrateKbps?: number;
  videoCodec?: string;
  audioCodec?: string;
  sampleRateHz?: number;
  channels?: number;
  frameCount?: number;
  pageCount?: number;
  pageUnit?: 'หน้า' | 'สไลด์' | 'ชีต';
  mediaCount?: number;
}

const VIDEO_CODEC_LABELS: Record<string, string> = {
  avc1: 'H.264 (AVC)',
  avc3: 'H.264 (AVC)',
  hvc1: 'H.265 (HEVC)',
  hev1: 'H.265 (HEVC)',
  av01: 'AV1',
  vp09: 'VP9',
  vp08: 'VP8',
  mp4v: 'MPEG-4',
  jpeg: 'MJPEG',
  mjpa: 'MJPEG',
  mjpb: 'MJPEG',
};

const AUDIO_CODEC_LABELS: Record<string, string> = {
  mp4a: 'AAC',
  Opus: 'Opus',
  'ac-3': 'AC-3',
  'ec-3': 'E-AC-3',
  fLaC: 'FLAC',
  '.mp3': 'MP3',
  'mp3 ': 'MP3',
  alac: 'ALAC',
  lpcm: 'PCM',
  sowt: 'PCM',
  twos: 'PCM',
};

function readFourCC(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return '';
  let s = '';
  for (let i = 0; i < 4; i++) {
    const code = view.getUint8(offset + i);
    if (code < 0x20 || code > 0x7e) return '';
    s += String.fromCharCode(code);
  }
  return s;
}

function readUint64(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 0x100000000 + lo;
}

interface Mp4BoxHeader {
  type: string;
  size: number;
  headerSize: number;
}

function readBoxHeaderFromView(view: DataView, offset: number, limit: number): Mp4BoxHeader | null {
  if (offset + 8 > limit) return null;
  const rawSize = view.getUint32(offset, false);
  const type = readFourCC(view, offset + 4);
  if (!type) return null;

  if (rawSize === 1) {
    if (offset + 16 > limit) return null;
    const extSize = readUint64(view, offset + 8);
    if (extSize < 16 || offset + extSize > limit) return null;
    return { type, size: extSize, headerSize: 16 };
  }
  if (rawSize === 0) {
    return { type, size: limit - offset, headerSize: 8 };
  }
  if (rawSize < 8 || offset + rawSize > limit) return null;
  return { type, size: rawSize, headerSize: 8 };
}

async function findMoovBuffer(file: File): Promise<ArrayBuffer | null> {
  const fileSize = file.size;
  if (fileSize < 16) return null;

  let offset = 0;
  let sawMp4Signature = false;
  let guard = 0;

  while (offset + 8 <= fileSize && guard < 128) {
    guard++;
    const headSlice = await file.slice(offset, Math.min(fileSize, offset + 16)).arrayBuffer();
    if (headSlice.byteLength < 8) break;
    const view = new DataView(headSlice);
    const rawSize = view.getUint32(0, false);
    const type = readFourCC(view, 4);
    if (!type) break;

    let boxSize = rawSize;
    if (rawSize === 1) {
      if (headSlice.byteLength < 16) break;
      boxSize = readUint64(view, 8);
      if (boxSize < 16) break;
    } else if (rawSize === 0) {
      boxSize = fileSize - offset;
    } else if (rawSize < 8) {
      break;
    }

    if (type === 'ftyp' || type === 'moov' || type === 'mdat' || type === 'free' || type === 'wide') {
      sawMp4Signature = true;
    }

    if (type === 'moov') {
      if (boxSize > 32 * 1024 * 1024) return null;
      return file.slice(offset, Math.min(fileSize, offset + boxSize)).arrayBuffer();
    }

    if (!sawMp4Signature && guard > 2) break;
    offset += boxSize;
  }

  return null;
}

interface ParsedTrack {
  handler?: string;
  tkhdWidth?: number;
  tkhdHeight?: number;
  rotated90?: boolean;
  stsdWidth?: number;
  stsdHeight?: number;
  codecFourCC?: string;
  mdhdTimescale?: number;
  mdhdDuration?: number;
  sttsSamples?: number;
  sttsTicks?: number;
}

function parseTrackBox(view: DataView, start: number, end: number): ParsedTrack {
  const track: ParsedTrack = {};

  const walk = (pos: number, limit: number, depth: number) => {
    if (depth > 8) return;
    let cursor = pos;
    while (cursor + 8 <= limit) {
      const box = readBoxHeaderFromView(view, cursor, limit);
      if (!box) break;
      const contentStart = cursor + box.headerSize;
      const boxEnd = cursor + box.size;

      if (box.type === 'tkhd' && contentStart + 84 <= boxEnd) {
        const version = view.getUint8(contentStart);
        const matrixOff = version === 1 ? contentStart + 52 : contentStart + 40;
        const dimOff = version === 1 ? contentStart + 88 : contentStart + 76;
        if (dimOff + 8 <= boxEnd) {
          const w = Math.round(view.getUint32(dimOff, false) / 65536);
          const h = Math.round(view.getUint32(dimOff + 4, false) / 65536);
          if (w > 0 && h > 0) {
            track.tkhdWidth = w;
            track.tkhdHeight = h;
          }
          if (matrixOff + 36 <= boxEnd) {
            const a = view.getInt32(matrixOff, false);
            const b = view.getInt32(matrixOff + 4, false);
            const c = view.getInt32(matrixOff + 12, false);
            const d = view.getInt32(matrixOff + 16, false);
            if (a === 0 && d === 0 && (b !== 0 || c !== 0)) {
              track.rotated90 = true;
            }
          }
        }
      } else if (box.type === 'hdlr' && contentStart + 12 <= boxEnd) {
        const handler = readFourCC(view, contentStart + 8);
        if (handler) track.handler = handler;
      } else if (box.type === 'mdhd' && contentStart + 20 <= boxEnd) {
        const version = view.getUint8(contentStart);
        if (version === 1 && contentStart + 32 <= boxEnd) {
          track.mdhdTimescale = view.getUint32(contentStart + 20, false);
          track.mdhdDuration = readUint64(view, contentStart + 24);
        } else if (version === 0) {
          track.mdhdTimescale = view.getUint32(contentStart + 12, false);
          track.mdhdDuration = view.getUint32(contentStart + 16, false);
        }
      } else if (box.type === 'stsd' && contentStart + 16 <= boxEnd) {
        const entryCount = view.getUint32(contentStart + 4, false);
        if (entryCount >= 1) {
          const entryStart = contentStart + 8;
          if (entryStart + 8 <= boxEnd) {
            const entrySize = view.getUint32(entryStart, false);
            const fourCC = readFourCC(view, entryStart + 4);
            if (fourCC) track.codecFourCC = fourCC;
            if (entrySize >= 36 && entryStart + 36 <= boxEnd) {
              const sw = view.getUint16(entryStart + 32, false);
              const sh = view.getUint16(entryStart + 34, false);
              if (sw >= 16 && sh >= 16 && sw <= 16384 && sh <= 16384) {
                track.stsdWidth = sw;
                track.stsdHeight = sh;
              }
            }
          }
        }
      } else if (box.type === 'stts' && contentStart + 8 <= boxEnd) {
        const entryCount = view.getUint32(contentStart + 4, false);
        const maxEntries = Math.min(entryCount, Math.floor((boxEnd - (contentStart + 8)) / 8), 20000);
        let samples = 0;
        let ticks = 0;
        for (let i = 0; i < maxEntries; i++) {
          const off = contentStart + 8 + i * 8;
          const cnt = view.getUint32(off, false);
          const delta = view.getUint32(off + 4, false);
          samples += cnt;
          ticks += cnt * delta;
        }
        if (samples > 0 && ticks > 0) {
          track.sttsSamples = samples;
          track.sttsTicks = ticks;
        }
      } else if (box.type === 'mdia' || box.type === 'minf' || box.type === 'stbl') {
        walk(contentStart, boxEnd, depth + 1);
      }

      cursor = boxEnd;
    }
  };

  walk(start, end, 0);
  return track;
}

async function parseMp4Metadata(file: File): Promise<Partial<MediaMetadata>> {
  try {
    const moovBuf = await findMoovBuffer(file);
    if (!moovBuf) return {};

    const view = new DataView(moovBuf);
    const root = readBoxHeaderFromView(view, 0, moovBuf.byteLength);
    if (!root || root.type !== 'moov') return {};

    let durationSec: number | undefined;
    const tracks: ParsedTrack[] = [];

    let cursor = root.headerSize;
    const limit = root.size;
    while (cursor + 8 <= limit) {
      const box = readBoxHeaderFromView(view, cursor, limit);
      if (!box) break;
      const contentStart = cursor + box.headerSize;
      const boxEnd = cursor + box.size;

      if (box.type === 'mvhd' && contentStart + 20 <= boxEnd) {
        const version = view.getUint8(contentStart);
        let timescale = 0;
        let dur = 0;
        if (version === 1 && contentStart + 32 <= boxEnd) {
          timescale = view.getUint32(contentStart + 20, false);
          dur = readUint64(view, contentStart + 24);
        } else if (version === 0) {
          timescale = view.getUint32(contentStart + 12, false);
          dur = view.getUint32(contentStart + 16, false);
        }
        if (timescale > 0 && dur > 0) {
          durationSec = dur / timescale;
        }
      } else if (box.type === 'trak') {
        tracks.push(parseTrackBox(view, contentStart, boxEnd));
      }

      cursor = boxEnd;
    }

    const videoTrack = tracks.find((t) => t.handler === 'vide');
    const audioTrack = tracks.find((t) => t.handler === 'soun');

    let width: number | undefined;
    let height: number | undefined;
    let fps: number | undefined;
    let videoCodec: string | undefined;
    let audioCodec: string | undefined;

    if (videoTrack) {
      let w = videoTrack.stsdWidth || videoTrack.tkhdWidth;
      let h = videoTrack.stsdHeight || videoTrack.tkhdHeight;
      if (w && h && videoTrack.rotated90 && w > h) {
        [w, h] = [h, w];
      }
      width = w;
      height = h;

      if (videoTrack.codecFourCC) {
        videoCodec = VIDEO_CODEC_LABELS[videoTrack.codecFourCC] || videoTrack.codecFourCC.toUpperCase();
      }

      if (videoTrack.mdhdTimescale && videoTrack.sttsSamples && videoTrack.sttsTicks) {
        const rawFps = (videoTrack.sttsSamples * videoTrack.mdhdTimescale) / videoTrack.sttsTicks;
        if (Number.isFinite(rawFps) && rawFps > 1 && rawFps <= 240) {
          fps = Math.round(rawFps * 10) / 10;
        }
      }

      if (!durationSec && videoTrack.mdhdTimescale && videoTrack.mdhdDuration) {
        durationSec = videoTrack.mdhdDuration / videoTrack.mdhdTimescale;
      }
    }

    if (audioTrack?.codecFourCC) {
      audioCodec = AUDIO_CODEC_LABELS[audioTrack.codecFourCC] || audioTrack.codecFourCC.toUpperCase();
    }

    return { width, height, durationSec, fps, videoCodec, audioCodec };
  } catch {
    return {};
  }
}

/**
 * Real GIF87a / GIF89a binary parser for width, height, frameCount, durationSec, and average fps.
 */
async function parseGifMetadata(file: File): Promise<Partial<MediaMetadata>> {
  try {
    if (file.size < 14 || file.size > 32 * 1024 * 1024) return {};
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]);
    if (sig !== 'GIF87a' && sig !== 'GIF89a') return {};

    const view = new DataView(buf);
    const width = view.getUint16(6, true);
    const height = view.getUint16(8, true);
    const packed = bytes[10];
    let pos = 13;
    if (packed & 0x80) {
      const gctSize = 3 * (1 << ((packed & 0x07) + 1));
      pos += gctSize;
    }

    let frameCount = 0;
    let totalDelayCs = 0;
    let pendingDelayCs = 0;

    const skipSubBlocks = () => {
      while (pos < bytes.length) {
        const blockSize = bytes[pos++];
        if (blockSize === 0) break;
        pos += blockSize;
      }
    };

    while (pos < bytes.length) {
      const introducer = bytes[pos++];
      if (introducer === 0x3b) break; // Trailer

      if (introducer === 0x21) {
        // Extension block
        if (pos >= bytes.length) break;
        const label = bytes[pos++];
        if (label === 0xf9 && pos + 5 <= bytes.length) {
          // Graphic Control Extension
          const blockSize = bytes[pos++];
          if (blockSize >= 4 && pos + 4 <= bytes.length) {
            pendingDelayCs = view.getUint16(pos + 1, true);
          }
          pos += blockSize;
          if (pos < bytes.length && bytes[pos] === 0) pos++;
        } else {
          skipSubBlocks();
        }
      } else if (introducer === 0x2c) {
        // Image Descriptor
        if (pos + 9 > bytes.length) break;
        frameCount++;
        if (pendingDelayCs > 0) {
          totalDelayCs += pendingDelayCs;
        }
        pendingDelayCs = 0;
        const imgPacked = bytes[pos + 8];
        pos += 9;
        if (imgPacked & 0x80) {
          const lctSize = 3 * (1 << ((imgPacked & 0x07) + 1));
          pos += lctSize;
        }
        if (pos >= bytes.length) break;
        pos++; // LZW minimum code size
        skipSubBlocks();
      } else {
        break;
      }
    }

    const durationSec = frameCount > 1 && totalDelayCs > 0 ? totalDelayCs / 100 : undefined;
    const fps =
      durationSec && durationSec > 0 && frameCount > 1
        ? Math.round((frameCount / durationSec) * 10) / 10
        : undefined;

    return {
      width: width > 0 ? width : undefined,
      height: height > 0 ? height : undefined,
      frameCount: frameCount > 0 ? frameCount : undefined,
      durationSec,
      fps,
    };
  } catch {
    return {};
  }
}

/**
 * Lightweight binary header parser for WAV, FLAC, and MP3 to read real sampleRateHz and channels
 * without decoding the whole audio file into RAM.
 */
async function parseAudioHeader(file: File): Promise<{ sampleRateHz?: number; channels?: number }> {
  try {
    const headLen = Math.min(file.size, 65536);
    if (headLen < 12) return {};
    const buf = await file.slice(0, headLen).arrayBuffer();
    const bytes = new Uint8Array(buf);
    const view = new DataView(buf);

    // 1. WAV (RIFF....WAVE)
    if (readFourCC(view, 0) === 'RIFF' && readFourCC(view, 8) === 'WAVE') {
      let off = 12;
      while (off + 8 <= headLen) {
        const chunkId = readFourCC(view, off);
        const chunkSize = view.getUint32(off + 4, true);
        if (chunkId === 'fmt ' && off + 16 <= headLen) {
          const channels = view.getUint16(off + 10, true);
          const sampleRateHz = view.getUint32(off + 12, true);
          return {
            channels: channels > 0 && channels <= 16 ? channels : undefined,
            sampleRateHz: sampleRateHz >= 8000 && sampleRateHz <= 384000 ? sampleRateHz : undefined,
          };
        }
        off += 8 + chunkSize + (chunkSize % 2);
      }
    }

    // 2. FLAC (fLaC -> STREAMINFO)
    if (readFourCC(view, 0) === 'fLaC' && headLen >= 42) {
      const blockType = bytes[4] & 0x7f;
      if (blockType === 0) {
        // STREAMINFO starts at byte 8; sample rate (20 bits) + channels-1 (3 bits) live at bytes 18..20
        const b18 = bytes[18];
        const b19 = bytes[19];
        const b20 = bytes[20];
        const sampleRateHz = (b18 << 12) | (b19 << 4) | (b20 >> 4);
        const channels = ((b20 >> 1) & 0x07) + 1;
        return {
          sampleRateHz: sampleRateHz >= 8000 && sampleRateHz <= 384000 ? sampleRateHz : undefined,
          channels: channels >= 1 && channels <= 8 ? channels : undefined,
        };
      }
    }

    // 3. MP3 (optional ID3v2 tag + first MPEG frame header)
    let startOff = 0;
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33 && headLen >= 10) {
      const id3Size =
        ((bytes[6] & 0x7f) << 21) |
        ((bytes[7] & 0x7f) << 14) |
        ((bytes[8] & 0x7f) << 7) |
        (bytes[9] & 0x7f);
      startOff = 10 + id3Size;
    }

    let searchBytes = bytes;
    if (startOff >= headLen - 4 && startOff < file.size - 4) {
      const sliceBuf = await file
        .slice(startOff, Math.min(file.size, startOff + 16384))
        .arrayBuffer();
      searchBytes = new Uint8Array(sliceBuf);
      startOff = 0;
    }

    const MPEG1_RATES = [44100, 48000, 32000];
    const MPEG2_RATES = [22050, 24000, 16000];
    const MPEG25_RATES = [11025, 12000, 8000];

    for (let i = startOff; i + 4 <= searchBytes.length; i++) {
      if (searchBytes[i] === 0xff && (searchBytes[i + 1] & 0xe0) === 0xe0) {
        const versionBits = (searchBytes[i + 1] >> 3) & 0x03;
        const layerBits = (searchBytes[i + 1] >> 1) & 0x03;
        const bitrateIdx = (searchBytes[i + 2] >> 4) & 0x0f;
        const srIdx = (searchBytes[i + 2] >> 2) & 0x03;
        const channelMode = (searchBytes[i + 3] >> 6) & 0x03;

        if (versionBits === 1 || layerBits === 0 || bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) {
          continue;
        }
        const rateTable =
          versionBits === 3 ? MPEG1_RATES : versionBits === 2 ? MPEG2_RATES : MPEG25_RATES;
        const sampleRateHz = rateTable[srIdx];
        const channels = channelMode === 3 ? 1 : 2;
        if (sampleRateHz) {
          return { sampleRateHz, channels };
        }
      }
    }

    return {};
  } catch {
    return {};
  }
}

async function probePdfMetadata(file: File): Promise<{ pageCount?: number }> {
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
    const buf = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: buf }).promise;
    const pageCount = pdf.numPages > 0 ? pdf.numPages : undefined;
    await pdf.destroy();
    return { pageCount };
  } catch {
    return {};
  }
}

async function probeOfficeMetadata(
  file: File,
  ext: string
): Promise<{ pageCount?: number; pageUnit?: 'หน้า' | 'สไลด์' | 'ชีต'; mediaCount?: number }> {
  try {
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(file);
    const names = Object.keys(zip.files);

    if (ext === 'PPTX') {
      const slides = names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n)).length;
      const media = names.filter((n) => /^ppt\/media\/.+/i.test(n) && !zip.files[n].dir).length;
      return {
        pageCount: slides > 0 ? slides : undefined,
        pageUnit: slides > 0 ? 'สไลด์' : undefined,
        mediaCount: media > 0 ? media : undefined,
      };
    }

    if (ext === 'XLSX') {
      const sheets = names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(n)).length;
      const media = names.filter((n) => /^xl\/media\/.+/i.test(n) && !zip.files[n].dir).length;
      return {
        pageCount: sheets > 0 ? sheets : undefined,
        pageUnit: sheets > 0 ? 'ชีต' : undefined,
        mediaCount: media > 0 ? media : undefined,
      };
    }

    if (ext === 'DOCX') {
      const media = names.filter((n) => /^word\/media\/.+/i.test(n) && !zip.files[n].dir).length;
      let pages: number | undefined;
      const appXml = zip.files['docProps/app.xml'];
      if (appXml) {
        const text = await appXml.async('text');
        const m = text.match(/<Pages>(\d+)<\/Pages>/i);
        if (m) {
          const parsed = parseInt(m[1], 10);
          if (parsed > 0) pages = parsed;
        }
      }
      return {
        pageCount: pages,
        pageUnit: pages ? 'หน้า' : undefined,
        mediaCount: media > 0 ? media : undefined,
      };
    }

    return {};
  } catch {
    return {};
  }
}

function probeVideoElement(file: File): Promise<{ width?: number; height?: number; durationSec?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let done = false;
    const finish = (res: { width?: number; height?: number; durationSec?: number }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.src = '';
      URL.revokeObjectURL(url);
      resolve(res);
    };

    const timer = setTimeout(() => finish({}), 3000);

    video.onloadedmetadata = () => {
      const width = video.videoWidth > 0 ? video.videoWidth : undefined;
      const height = video.videoHeight > 0 ? video.videoHeight : undefined;
      const durationSec =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
      finish({ width, height, durationSec });
    };
    video.onerror = () => finish({});
    video.src = url;
  });
}

function probeAudioElement(file: File): Promise<{ durationSec?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';

    let done = false;
    const finish = (res: { durationSec?: number }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.src = '';
      URL.revokeObjectURL(url);
      resolve(res);
    };

    const timer = setTimeout(() => finish({}), 3000);

    audio.onloadedmetadata = () => {
      const durationSec =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
      finish({ durationSec });
    };
    audio.onerror = () => finish({});
    audio.src = url;
  });
}

function probeImageDimensions(file: File): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    let done = false;
    const finish = (res: { width?: number; height?: number }) => {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      resolve(res);
    };
    img.onload = () =>
      finish({
        width: img.naturalWidth > 0 ? img.naturalWidth : undefined,
        height: img.naturalHeight > 0 ? img.naturalHeight : undefined,
      });
    img.onerror = () => finish({});
    img.src = url;
  });
}

function getContainerLabel(file: File): string | undefined {
  const ext = file.name.split('.').pop()?.trim().toUpperCase();
  return ext && ext.length <= 6 ? ext : undefined;
}

export async function probeMediaFile(file: File): Promise<MediaMetadata> {
  const container = getContainerLabel(file);
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();

  const isGif = type === 'image/gif' || /\.gif$/.test(name);
  const isVideo =
    type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|avi|ogv|flv|wmv|ts)$/.test(name);
  const isImage =
    !isGif && (type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|avif|ico|svg|heic|heif)$/.test(name));
  const isAudio =
    type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|flac|opus|wma)$/.test(name);
  const isPdf = type === 'application/pdf' || /\.pdf$/.test(name);
  const isOffice = /\.(pptx|docx|xlsx)$/.test(name);

  if (isVideo) {
    const isIsoBmff =
      /\.(mp4|m4v|mov|3gp)$/.test(name) || type.includes('mp4') || type.includes('quicktime');
    const [mp4Meta, nativeMeta] = await Promise.all([
      isIsoBmff ? parseMp4Metadata(file) : Promise.resolve<Partial<MediaMetadata>>({}),
      probeVideoElement(file),
    ]);

    const width = nativeMeta.width || mp4Meta.width;
    const height = nativeMeta.height || mp4Meta.height;
    const durationSec = nativeMeta.durationSec || mp4Meta.durationSec;
    const bitrateKbps =
      durationSec && durationSec > 0 ? Math.round((file.size * 8) / durationSec / 1000) : undefined;

    return {
      kind: 'video',
      container,
      width,
      height,
      durationSec,
      fps: mp4Meta.fps,
      bitrateKbps,
      videoCodec: mp4Meta.videoCodec,
      audioCodec: mp4Meta.audioCodec,
    };
  }

  if (isGif) {
    const [gifMeta, dims] = await Promise.all([parseGifMetadata(file), probeImageDimensions(file)]);
    return {
      kind: 'gif',
      container: 'GIF',
      width: gifMeta.width || dims.width,
      height: gifMeta.height || dims.height,
      frameCount: gifMeta.frameCount,
      durationSec: gifMeta.durationSec,
      fps: gifMeta.fps,
    };
  }

  if (isImage) {
    const dims = await probeImageDimensions(file);
    return {
      kind: 'image',
      container,
      width: dims.width,
      height: dims.height,
    };
  }

  if (isAudio) {
    const [nativeMeta, headerMeta] = await Promise.all([
      probeAudioElement(file),
      parseAudioHeader(file),
    ]);
    const durationSec = nativeMeta.durationSec;
    const bitrateKbps =
      durationSec && durationSec > 0 ? Math.round((file.size * 8) / durationSec / 1000) : undefined;
    return {
      kind: 'audio',
      container,
      durationSec,
      bitrateKbps,
      sampleRateHz: headerMeta.sampleRateHz,
      channels: headerMeta.channels,
    };
  }

  if (isPdf) {
    const pdfMeta = await probePdfMetadata(file);
    return {
      kind: 'document',
      container: 'PDF',
      pageCount: pdfMeta.pageCount,
      pageUnit: pdfMeta.pageCount ? 'หน้า' : undefined,
    };
  }

  if (isOffice && container) {
    const officeMeta = await probeOfficeMetadata(file, container);
    return {
      kind: 'office',
      container,
      pageCount: officeMeta.pageCount,
      pageUnit: officeMeta.pageUnit,
      mediaCount: officeMeta.mediaCount,
    };
  }

  return { kind: 'other', container };
}

export function formatMediaDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatMediaBitrate(kbps?: number): string {
  if (!kbps || !Number.isFinite(kbps) || kbps <= 0) return '';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(2)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

export function formatSampleRate(hz?: number): string {
  if (!hz || !Number.isFinite(hz) || hz <= 0) return '';
  const khz = hz / 1000;
  return Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`;
}

export function formatMegapixels(width?: number, height?: number): string {
  if (!width || !height || width <= 0 || height <= 0) return '';
  const mp = (width * height) / 1_000_000;
  if (mp < 0.1) return '';
  return `${mp.toFixed(1)} MP`;
}

export function getVideoQualityLabel(width?: number, height?: number): string {
  if (!width || !height || width <= 0 || height <= 0) return '';
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  if (shortSide >= 2160 || longSide >= 3840) return '4K UHD';
  if (shortSide >= 1440 || longSide >= 2560) return '2K QHD';
  if (shortSide >= 1080 || longSide >= 1920) return '1080p Full HD';
  if (shortSide >= 720 || longSide >= 1280) return '720p HD';
  if (shortSide >= 480) return '480p SD';
  if (shortSide >= 360) return '360p';
  if (shortSide >= 240) return '240p';
  return `${shortSide}p`;
}
