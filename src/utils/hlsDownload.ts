// ==========================================
// Browser HLS (.m3u8) Fast Parallel Downloader
// Ported from universal_downloader.py (_download_hls_fast):
// - Auto-selects highest BANDWIDTH variant from Master Playlist
// - 8-thread parallel segment downloader with 3x retry
// - Sliding-window Disk Streaming via showSaveFilePicker (zero RAM blowup on 1-3 GB streams)
// - Automatic Cloud Proxy fallback for CORS-blocked streams
// ==========================================

export interface HlsInspectResult {
  mediaPlaylistUrl: string;
  segments: string[];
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

async function fetchTextSmart(
  url: string,
  proxyBase: string,
  preferProxy: boolean
): Promise<{ text: string; usedProxy: boolean }> {
  const order = preferProxy ? [true, false] : [false, true];
  let lastErr: unknown;
  for (const useProxy of order) {
    try {
      const target = useProxy ? buildProxyUrl(proxyBase, url) : url;
      const res = await fetch(target, { signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const text = await res.text();
        if (text.includes('#EXTM3U')) {
          return { text, usedProxy: useProxy };
        }
      }
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(
    `ไม่สามารถอ่านไฟล์ .m3u8 ได้ (${lastErr instanceof Error ? lastErr.message : 'CORS / Network Error'})`
  );
}

export async function inspectHlsPlaylist(
  m3u8Url: string,
  proxyBase: string
): Promise<HlsInspectResult> {
  const first = await fetchTextSmart(m3u8Url, proxyBase, false);
  let curUrl = m3u8Url;
  let text = first.text;
  let useProxy = first.usedProxy;
  let resolution: string | undefined;
  let bandwidth: number | undefined;

  // Handle Master Playlist -> pick highest BANDWIDTH variant
  if (text.includes('#EXT-X-STREAM-INF')) {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const variants: { bw: number; res?: string; url: string }[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('#EXT-X-STREAM-INF') && i + 1 < lines.length && !lines[i + 1].startsWith('#')) {
        const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
        const resMatch = lines[i].match(/RESOLUTION=(\d+x\d+)/i);
        variants.push({
          bw: bwMatch ? parseInt(bwMatch[1], 10) : 0,
          res: resMatch ? resMatch[1] : undefined,
          url: new URL(lines[i + 1], curUrl).href,
        });
      }
    }
    if (variants.length > 0) {
      variants.sort((a, b) => b.bw - a.bw);
      curUrl = variants[0].url;
      resolution = variants[0].res;
      bandwidth = variants[0].bw;
      const second = await fetchTextSmart(curUrl, proxyBase, useProxy);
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
  const segments: string[] = [];
  for (const ln of rawLines) {
    if (ln.startsWith('#EXTINF:')) {
      const m = ln.match(/#EXTINF:([\d.]+)/);
      if (m) totalDurationSec += parseFloat(m[1]);
    } else if (!ln.startsWith('#')) {
      try {
        segments.push(new URL(ln, curUrl).href);
      } catch {
        // ignore malformed segment line
      }
    }
  }

  return {
    mediaPlaylistUrl: curUrl,
    segments,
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
  signal?: AbortSignal
): Promise<Uint8Array> {
  const target = useProxy ? buildProxyUrl(proxyBase, segUrl) : segUrl;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new Error('ยกเลิกการดาวน์โหลดแล้ว');
    try {
      const res = await fetch(target, { signal: signal ?? AbortSignal.timeout(20000) });
      if (res.ok) {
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
    concurrency?: number;
    onProgress?: (p: HlsProgress) => void;
    signal?: AbortSignal;
  }
): Promise<{ savedBytes: number; segments: number; mode: 'disk-stream' | 'memory-blob'; filename: string }> {
  const info = await inspectHlsPlaylist(m3u8Url, options.proxyBase);
  if (info.encrypted) {
    throw new Error('สตรีมนี้มีการเข้ารหัส AES-128 (DRM) — แนะนำโหลดผ่าน Local Engine (yt-dlp) แทนครับ');
  }
  if (!info.segments.length) {
    throw new Error('ไม่พบชิ้นส่วนวิดีโอ (.ts) ในไฟล์ .m3u8 นี้');
  }

  const concurrency = Math.max(2, Math.min(8, options.concurrency ?? 8));
  const safeName = options.filename.replace(/[\\/:*?"<>|]/g, '_').replace(/\.m3u8$/i, '') || 'kirito_hls';
  const outFilename = safeName.endsWith('.ts') ? safeName : `${safeName}.ts`;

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
        types: [{ description: 'MPEG-TS Video Stream', accept: { 'video/mp2t': ['.ts'] } }],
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

  const total = info.segments.length;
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

  if (writable) {
    // Sliding-window batch write: keeps RAM tiny (~20-40 MB) even for 9,000+ segments!
    const batchSize = concurrency * 2;
    try {
      for (let start = 0; start < total; start += batchSize) {
        const slice = info.segments.slice(start, start + batchSize);
        const batchResults = new Array<Uint8Array>(slice.length);
        let cursor = 0;
        const workers = Array.from({ length: Math.min(concurrency, slice.length) }, async () => {
          while (cursor < slice.length) {
            const idx = cursor++;
            const chunk = await fetchSegmentWithRetry(slice[idx], options.proxyBase, info.useProxy, options.signal);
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
      const chunk = await fetchSegmentWithRetry(info.segments[idx], options.proxyBase, info.useProxy, options.signal);
      chunks[idx] = chunk;
      done++;
      totalBytes += chunk.byteLength;
      report();
    }
  });
  await Promise.all(workers);

  const blob = new Blob(chunks as BlobPart[], { type: 'video/mp2t' });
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
