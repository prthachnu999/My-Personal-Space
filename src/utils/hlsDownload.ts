// ==========================================
// Browser HLS (.m3u8) Fast Parallel Downloader
// Ported from universal_downloader.py (_download_hls_fast):
// - Auto-selects highest BANDWIDTH variant from Master Playlist
// - 8-thread parallel segment downloader with 3x retry
// - Sliding-window Disk Streaming via showSaveFilePicker (zero RAM blowup on 1-3 GB streams)
// - Automatic Cloud Proxy fallback for CORS-blocked streams
// ==========================================

import Hls from 'hls.js';

export interface HlsSegmentRef {
  url: string;
  range?: string;
}

export interface HlsInspectResult {
  mediaPlaylistUrl: string;
  segments: string[];
  segmentRefs?: HlsSegmentRef[];
  initSegmentUrl?: string;
  initSegmentRange?: string;
  isFmp4?: boolean;
  isAv1?: boolean;
  codec?: string;
  hasSeparateAudio?: boolean;
  totalDurationSec: number;
  resolution?: string;
  bandwidth?: number;
  encrypted: boolean;
  useProxy: boolean;
}

export interface HlsProgress {
  done: number;
  total: number;
  bytes: number;
  pct: number;
  speedMBs: number;
  mode: 'disk-stream' | 'memory-blob';
}

function buildProxyUrl(proxyBase: string, targetUrl: string, referer?: string): string {
  const qs = new URLSearchParams({ url: targetUrl });
  if (referer) qs.set('referer', referer);
  return `${proxyBase.replace(/\/$/, '')}/proxy?${qs.toString()}`;
}

function createTimeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const ctrl = new AbortController();
  window.setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

function combineSignals(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = createTimeoutSignal(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as unknown as { any?: (s: AbortSignal[]) => AbortSignal }).any === 'function') {
    return (AbortSignal as unknown as { any: (s: AbortSignal[]) => AbortSignal }).any([signal, timeout]);
  }
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal.aborted || timeout.aborted) {
    ctrl.abort();
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
    timeout.addEventListener('abort', onAbort, { once: true });
  }
  return ctrl.signal;
}

async function fetchTextSmart(
  url: string,
  proxyBase: string,
  preferProxy: boolean,
  referer?: string,
  signal?: AbortSignal
): Promise<{ text: string; usedProxy: boolean }> {
  const order = preferProxy ? [true, false] : [false, true];
  let lastErr: unknown;
  for (const useProxy of order) {
    if (signal?.aborted) throw new Error('ยกเลิกการดาวน์โหลดแล้ว');
    try {
      const target = useProxy ? buildProxyUrl(proxyBase, url, referer) : url;
      const res = await fetch(target, { signal: combineSignals(signal, 15000) });
      if (res.ok) {
        const text = await res.text();
        if (text.includes('#EXTM3U')) {
          return { text, usedProxy: useProxy };
        }
      }
    } catch (e) {
      if (signal?.aborted) throw e;
      lastErr = e;
    }
  }
  throw new Error(
    `ไม่สามารถอ่านไฟล์ .m3u8 ได้ (${lastErr instanceof Error ? lastErr.message : 'CORS / Network Error'})`
  );
}

export async function inspectHlsPlaylist(
  m3u8Url: string,
  proxyBase: string,
  referer?: string,
  signal?: AbortSignal
): Promise<HlsInspectResult> {
  const first = await fetchTextSmart(m3u8Url, proxyBase, false, referer, signal);
  let curUrl = m3u8Url;
  let text = first.text;
  let useProxy = first.usedProxy;
  let resolution: string | undefined;
  let bandwidth: number | undefined;
  let codec: string | undefined;
  const hasSeparateAudio = /#EXT-X-MEDIA:[^\r\n]*TYPE=AUDIO/i.test(text);

  // Handle Master Playlist -> prefer H.264 (avc1) over AV1 (av01) for broad device playback, then highest BANDWIDTH
  if (text.includes('#EXT-X-STREAM-INF')) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const variants: { bw: number; res?: string; codecs?: string; codecRank: number; url: string }[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF') && i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
        const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
        const resMatch = lines[i].match(/RESOLUTION=(\d+x\d+)/i);
        const codecMatch = lines[i].match(/CODECS="([^"]+)"/i);
        const cStr = (codecMatch ? codecMatch[1] : '').toLowerCase();
        const urlStr = new URL(lines[i + 1], curUrl).href;
        const isAv1Var = /\bav01\b/i.test(cStr) || /[._-]av1[._-]/i.test(urlStr);
        const isAvcVar = /\bavc1\b/i.test(cStr) || /[._-]h264[._-]/i.test(urlStr);
        const codecRank = isAvcVar ? 3 : isAv1Var ? 1 : 2;
        variants.push({
          bw: bwMatch ? parseInt(bwMatch[1], 10) : 0,
          res: resMatch ? resMatch[1] : undefined,
          codecs: codecMatch ? codecMatch[1] : undefined,
          codecRank,
          url: urlStr,
        });
      }
    }
    if (variants.length > 0) {
      variants.sort((a, b) => (b.codecRank - a.codecRank) || (b.bw - a.bw));
      curUrl = variants[0].url;
      resolution = variants[0].res;
      bandwidth = variants[0].bw;
      codec = variants[0].codecs;
      const second = await fetchTextSmart(curUrl, proxyBase, useProxy, referer, signal);
      text = second.text;
      useProxy = second.usedProxy;
    }
  }

  const encrypted = /#EXT-X-KEY:(?!.*METHOD=NONE)/i.test(text);
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let totalDurationSec = 0;
  let initSegmentUrl: string | undefined;
  let initSegmentRange: string | undefined;
  const segments: string[] = [];
  const segmentRefs: HlsSegmentRef[] = [];
  let pendingRange: string | undefined;
  let lastRangeEnd = 0;

  const parseByteRange = (expr: string, prevEnd: number): { header: string; nextEnd: number } | null => {
    const m = expr.match(/^(\d+)(?:@(\d+))?$/);
    if (!m) return null;
    const len = parseInt(m[1], 10);
    const start = m[2] !== undefined ? parseInt(m[2], 10) : prevEnd;
    if (!len || Number.isNaN(start)) return null;
    const end = start + len - 1;
    return { header: `bytes=${start}-${end}`, nextEnd: end + 1 };
  };

  for (const ln of rawLines) {
    if (ln.startsWith('#EXT-X-MAP:')) {
      const mapMatch = ln.match(/URI="([^"]+)"/i);
      const mapBr = ln.match(/BYTERANGE="([^"]+)"/i);
      if (mapMatch) {
        try {
          initSegmentUrl = new URL(mapMatch[1], curUrl).href;
          if (mapBr) {
            const parsedBr = parseByteRange(mapBr[1], 0);
            if (parsedBr) initSegmentRange = parsedBr.header;
          }
        } catch {
          // ignore malformed init map URI
        }
      }
    } else if (ln.startsWith('#EXT-X-BYTERANGE:')) {
      const brExpr = ln.slice('#EXT-X-BYTERANGE:'.length).trim();
      const parsedBr = parseByteRange(brExpr, lastRangeEnd);
      if (parsedBr) {
        pendingRange = parsedBr.header;
        lastRangeEnd = parsedBr.nextEnd;
      }
    } else if (ln.startsWith('#EXTINF:')) {
      const m = ln.match(/#EXTINF:([\d.]+)/);
      if (m) totalDurationSec += parseFloat(m[1]);
    } else if (!ln.startsWith('#')) {
      try {
        const segUrl = new URL(ln, curUrl).href;
        segments.push(segUrl);
        segmentRefs.push({ url: segUrl, range: pendingRange });
        pendingRange = undefined;
      } catch {
        // ignore malformed segment line
      }
    }
  }

  const isFmp4 =
    Boolean(initSegmentUrl) ||
    segments.some((s) => /\.(m4s|mp4|cmfv|cmfa)(\?|$)/i.test(s));
  const isAv1 =
    Boolean(codec && /\bav01\b/i.test(codec)) ||
    /[._-]av1[._-]/i.test(curUrl) ||
    /[._-]av1[._-]/i.test(m3u8Url);

  return {
    mediaPlaylistUrl: curUrl,
    segments,
    segmentRefs,
    initSegmentUrl,
    initSegmentRange,
    isFmp4,
    isAv1,
    codec,
    hasSeparateAudio,
    totalDurationSec,
    resolution,
    bandwidth,
    encrypted,
    useProxy,
  };
}

async function fetchSegmentWithRetry(
  segUrl: string,
  proxyBase: string,
  useProxy: boolean,
  signal?: AbortSignal,
  referer?: string,
  rangeHeader?: string
): Promise<Uint8Array> {
  const target = useProxy ? buildProxyUrl(proxyBase, segUrl, referer) : segUrl;
  const headers: Record<string, string> | undefined = rangeHeader ? { Range: rangeHeader } : undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new Error('ยกเลิกการดาวน์โหลดแล้ว');
    try {
      const res = await fetch(target, { signal: combineSignals(signal, 20000), headers });
      if (res.ok || res.status === 206) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) return new Uint8Array(buf);
      }
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
  throw new Error(`โหลดชิ้นส่วนล้มเหลว: ${segUrl.slice(-40)}`);
}

export async function downloadHlsToDevice(
  m3u8Url: string,
  options: {
    proxyBase: string;
    filename: string;
    referer?: string;
    concurrency?: number;
    onProgress?: (p: HlsProgress) => void;
    signal?: AbortSignal;
  }
): Promise<{ savedBytes: number; segments: number; mode: 'disk-stream' | 'memory-blob'; filename: string }> {
  const info = await inspectHlsPlaylist(m3u8Url, options.proxyBase, options.referer, options.signal);
  if (options.signal?.aborted) {
    throw new Error('ยกเลิกการดาวน์โหลดแล้ว');
  }
  if (info.encrypted) {
    throw new Error('สตรีมนี้มีการเข้ารหัส AES-128 (DRM) — แนะนำโหลดผ่าน Local Engine (yt-dlp) แทนครับ');
  }
  if (!info.segments.length) {
    throw new Error('ไม่พบชิ้นส่วนวิดีโอในไฟล์ .m3u8 นี้');
  }

  const segRefs: HlsSegmentRef[] =
    info.segmentRefs && info.segmentRefs.length === info.segments.length
      ? info.segmentRefs
      : info.segments.map((url) => ({ url }));

  const concurrency = Math.max(2, Math.min(8, options.concurrency ?? 8));
  const outExt = info.isFmp4 ? '.mp4' : '.ts';
  const outMime = info.isFmp4 ? 'video/mp4' : 'video/mp2t';
  const safeName =
    options.filename
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\.(m3u8|ts|mp4)$/i, '') || 'kirito_hls';
  const outFilename = `${safeName}${outExt}`;

  // Prefer File System Access API (showSaveFilePicker) on desktop Chrome/Edge to avoid RAM blowup on huge streams
  const winPicker = (window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<{
      createWritable: () => Promise<{
        write: (data: Uint8Array) => Promise<void>;
        close: () => Promise<void>;
        abort: () => Promise<void>;
      }>;
    }>;
  }).showSaveFilePicker;

  let writable: {
    write: (data: Uint8Array) => Promise<void>;
    close: () => Promise<void>;
    abort: () => Promise<void>;
  } | null = null;

  if (typeof winPicker === 'function') {
    try {
      const handle = await winPicker({
        suggestedName: outFilename,
        types: [
          info.isFmp4
            ? { description: 'MP4 Video Stream (fMP4)', accept: { 'video/mp4': ['.mp4'] } }
            : { description: 'MPEG-TS Video Stream', accept: { 'video/mp2t': ['.ts'] } },
        ],
      });
      writable = await handle.createWritable();
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') {
        throw new Error('ยกเลิกการเลือกไฟล์บันทึก');
      }
      // Fall back to memory blob if picker not allowed
      writable = null;
    }
  }

  const total = segRefs.length;
  const mode: 'disk-stream' | 'memory-blob' = writable ? 'disk-stream' : 'memory-blob';
  const startedAt = performance.now();
  let done = 0;
  let totalBytes = 0;

  const report = () => {
    const elapsedSec = Math.max(0.2, (performance.now() - startedAt) / 1000);
    options.onProgress?.({
      done,
      total,
      bytes: totalBytes,
      pct: Math.round((done / total) * 100),
      speedMBs: Number((totalBytes / (1024 * 1024) / elapsedSec).toFixed(2)),
      mode,
    });
  };

  const initChunk = info.initSegmentUrl
    ? await fetchSegmentWithRetry(
        info.initSegmentUrl,
        options.proxyBase,
        info.useProxy,
        options.signal,
        options.referer,
        info.initSegmentRange
      )
    : null;
  if (initChunk) totalBytes += initChunk.byteLength;

  if (writable) {
    // Sliding-window batch write: keeps RAM tiny (~20-40 MB) even for 9,000+ segments!
    const batchSize = concurrency * 2;
    try {
      if (initChunk) {
        await writable.write(initChunk);
      }
      for (let start = 0; start < total; start += batchSize) {
        const slice = segRefs.slice(start, start + batchSize);
        const batchResults = new Array<Uint8Array>(slice.length);
        let cursor = 0;
        const workers = Array.from({ length: Math.min(concurrency, slice.length) }, async () => {
          while (cursor < slice.length) {
            const idx = cursor++;
            const chunk = await fetchSegmentWithRetry(
              slice[idx].url,
              options.proxyBase,
              info.useProxy,
              options.signal,
              options.referer,
              slice[idx].range
            );
            batchResults[idx] = chunk;
            done++;
            totalBytes += chunk.byteLength;
            report();
          }
        });
        await Promise.all(workers);
        for (const chunk of batchResults) {
          await writable.write(chunk);
        }
      }
      await writable.close();
      return { savedBytes: totalBytes, segments: total, mode, filename: outFilename };
    } catch (e) {
      await writable.abort().catch(() => {});
      throw e;
    }
  }

  // Fallback: in-memory Blob download (suitable for short/medium streams & mobile)
  const chunks = new Array<Uint8Array>(total);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (cursor < total) {
      const idx = cursor++;
      const chunk = await fetchSegmentWithRetry(
        segRefs[idx].url,
        options.proxyBase,
        info.useProxy,
        options.signal,
        options.referer,
        segRefs[idx].range
      );
      chunks[idx] = chunk;
      done++;
      totalBytes += chunk.byteLength;
      report();
    }
  });
  await Promise.all(workers);

  const blobParts: BlobPart[] = initChunk ? [initChunk as BlobPart, ...(chunks as BlobPart[])] : (chunks as BlobPart[]);
  const blob = new Blob(blobParts, { type: outMime });
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = outFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 5000);

  return { savedBytes: totalBytes, segments: total, mode, filename: outFilename };
}

// ==========================================
// Smart Clip Title Derivation & Video Thumbnail Capture
// ==========================================

export function deriveClipTitle(url: string, fallback = 'Video Clip'): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const rawLast = decodeURIComponent(parts[parts.length - 1] || '');
    const stem = rawLast.replace(/\.(m3u8|mp4|webm|mov|m4v|mp3|wav|m4a|jpg|jpeg|png|webp)$/i, '');

    // If the filename is a generic name or a long hex hash (e.g. 2b0804db7b419096...), try parent folder or host
    const isGeneric = /^(master|index|playlist|video|stream|chunklist|media|\d{3,4}p)$/i.test(stem);
    const isHash = /^[a-f0-9]{16,}$/i.test(stem);
    if (!stem || isGeneric || isHash) {
      for (let i = parts.length - 2; i >= 0; i--) {
        const seg = decodeURIComponent(parts[i]);
        if (seg.length >= 3 && !/^[a-f0-9]{16,}$/i.test(seg) && !/^(hls|videos?|stream|media|v\d+|o\d+)$/i.test(seg)) {
          return seg.replace(/[-_]+/g, ' ').trim();
        }
      }
      const host = parsed.hostname.replace(/^www\./i, '');
      const shortId = stem ? stem.slice(0, 8) : '';
      return shortId ? `${host} (${shortId})` : host || fallback;
    }
    return stem.replace(/[-_]+/g, ' ').trim();
  } catch {
    return fallback;
  }
}

function snapVideoFrame(video: HTMLVideoElement): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const maxW = 480;
  const scale = vw > maxW ? maxW / vw : 1;
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  try {
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  }
}

/**
 * Capture a real preview frame from an HLS (.m3u8) stream using hls.js.
 * Builds a tiny in-memory 2-segment mini-playlist with absolute proxied URLs so:
 * 1) Relative segment paths (like video0.jpeg) NEVER break on proxy rewrite
 * 2) Even 9,000-segment playlists capture a thumbnail in ~1-2 seconds
 * 3) Automatically picks a segment ~2% into the video to skip black intro frames
 */
export async function captureHlsThumbnail(
  m3u8Url: string,
  proxyBase: string,
  timeoutMs = 15000,
  preInspected?: HlsInspectResult | null,
  referer?: string
): Promise<{ thumb: string | null; width?: number; height?: number; duration?: number }> {
  if (!Hls.isSupported()) {
    return { thumb: null };
  }

  let info = preInspected ?? null;
  if (!info) {
    try {
      info = await inspectHlsPlaylist(m3u8Url, proxyBase, referer);
    } catch {
      return { thumb: null };
    }
  }
  if (!info || info.encrypted || !info.segments.length) {
    return { thumb: null };
  }

  // Pick a segment ~2% into the clip (capped at index 20) to skip black intro screens
  const pickIdx =
    info.segments.length > 5
      ? Math.min(20, Math.max(2, Math.floor(info.segments.length * 0.02)))
      : 0;
  const chosenSegs = info.segments.slice(pickIdx, pickIdx + 2);
  const mapLine = info.initSegmentUrl
    ? `#EXT-X-MAP:URI="${buildProxyUrl(proxyBase, info.initSegmentUrl, referer)}"\n`
    : '';
  const segLines = chosenSegs
    .map((u) => `#EXTINF:6.0,\n${buildProxyUrl(proxyBase, u, referer)}`)
    .join('\n');
  const ver = info.initSegmentUrl ? '7' : '3';
  const miniPlaylist = `#EXTM3U\n#EXT-X-VERSION:${ver}\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:0\n${mapLine}${segLines}\n#EXT-X-ENDLIST\n`;
  const miniBlobUrl = URL.createObjectURL(new Blob([miniPlaylist], { type: 'application/vnd.apple.mpegurl' }));

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';

    const hls = new Hls({
      enableWorker: false,
      maxBufferLength: 6,
      maxMaxBufferLength: 10,
      startPosition: 0,
    });

    let settled = false;
    const finish = (res: { thumb: string | null; width?: number; height?: number; duration?: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        hls.destroy();
      } catch {
        // ignore
      }
      URL.revokeObjectURL(miniBlobUrl);
      video.removeAttribute('src');
      video.load();
      resolve(res);
    };

    const timer = window.setTimeout(() => {
      const thumb = snapVideoFrame(video);
      finish({
        thumb,
        width: video.videoWidth || undefined,
        height: video.videoHeight || undefined,
        duration: info?.totalDurationSec || undefined,
      });
    }, timeoutMs);

    let sought = false;
    const tryCapture = () => {
      const thumb = snapVideoFrame(video);
      if (thumb) {
        finish({
          thumb,
          width: video.videoWidth || undefined,
          height: video.videoHeight || undefined,
          duration: info?.totalDurationSec || undefined,
        });
      }
    };

    video.onloadeddata = () => {
      if (!sought) {
        sought = true;
        try {
          video.currentTime = 0.5;
          return;
        } catch {
          // fall through
        }
      }
      tryCapture();
    };

    video.onseeked = tryCapture;

    hls.on(Hls.Events.ERROR, (_ev, data) => {
      if (data.fatal) {
        finish({ thumb: null });
      }
    });

    hls.attachMedia(video);
    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      hls.loadSource(miniBlobUrl);
    });
  });
}

/**
 * Capture a preview frame from a direct MP4/WebM video URL through the Cloud Proxy.
 */
export async function captureDirectVideoThumbnail(
  videoUrl: string,
  proxyBase: string,
  timeoutMs = 10000,
  referer?: string
): Promise<{ thumb: string | null; width?: number; height?: number; duration?: number }> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'metadata';

    let settled = false;
    const finish = (res: { thumb: string | null; width?: number; height?: number; duration?: number }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(res);
    };

    const timer = window.setTimeout(() => finish({ thumb: snapVideoFrame(video) }), timeoutMs);

    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      try {
        video.currentTime = dur > 4 ? Math.min(3, dur * 0.1) : 0.2;
      } catch {
        // wait for loadeddata
      }
    };

    video.onseeked = () => {
      finish({
        thumb: snapVideoFrame(video),
        width: video.videoWidth || undefined,
        height: video.videoHeight || undefined,
        duration: Number.isFinite(video.duration) ? video.duration : undefined,
      });
    };

    video.onerror = () => finish({ thumb: null });
    video.src = buildProxyUrl(proxyBase, videoUrl, referer);
  });
}
