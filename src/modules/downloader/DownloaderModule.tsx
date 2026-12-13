import React, { useEffect, useMemo, useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  CloudDownload,
  Radar,
  Code2,
  Bookmark,
  Copy,
  FileText,
  Download,
  Trash2,
  ExternalLink,
  Terminal,
  Play,
  CheckSquare,
  Square,
  Loader2,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { exportAsZip } from '../../utils/export';
import { todayStamp, uid } from '../../utils/format';
import {
  captureDirectVideoThumbnail,
  captureHlsThumbnail,
  deriveClipTitle,
  downloadHlsToDevice,
  inspectHlsPlaylist,
} from '../../utils/hlsDownload';
import { SlidingTabs } from '../../components/SlidingTabs';

const CLOUD_API_URL = 'https://kirito-media-api.kirito-studio.workers.dev';

interface MediaItem {
  id: string;
  url: string;
  kind: 'image' | 'video' | 'audio' | 'file';
  ext: string;
  isBase64?: boolean;
  selected: boolean;
  width?: number;
  height?: number;
  thumb?: string;
  title?: string;
  hlsMeta?: string;
  referer?: string;
}

function buildCloudProxyUrl(targetUrl: string, dl = false, filename = '', referer = ''): string {
  const qs = new URLSearchParams({ url: targetUrl });
  if (dl) qs.set('dl', '1');
  if (filename) qs.set('filename', filename);
  if (referer && referer.startsWith('http')) qs.set('referer', referer);
  return `${CLOUD_API_URL}/proxy?${qs.toString()}`;
}

const IMG_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif'];
const VID_EXT = ['mp4', 'webm', 'mov', 'm4v', 'm3u8', 'ogg'];
const AUD_EXT = ['mp3', 'wav', 'm4a', 'flac', 'aac'];
const FILE_EXT = ['pdf', 'zip', 'rar', '7z', 'docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'apk', 'txt', 'csv'];

function guessMediaKind(
  url: string
): { kind: 'image' | 'video' | 'audio' | 'file'; ext: string; isBase64?: boolean } | null {
  if (url.startsWith('data:image/')) {
    const m = url.match(/^data:image\/([a-z0-9+.-]+);/i);
    const raw = (m?.[1] || 'png').toLowerCase();
    const ext = raw === 'jpeg' ? 'jpg' : raw === 'svg+xml' ? 'svg' : raw;
    return { kind: 'image', ext, isBase64: true };
  }
  const clean = url.split('?')[0].split('#')[0];
  const ext = clean.split('.').pop()?.toLowerCase() || '';
  if (IMG_EXT.includes(ext)) return { kind: 'image', ext };
  if (VID_EXT.includes(ext) || url.includes('.m3u8')) return { kind: 'video', ext: ext || 'mp4' };
  if (AUD_EXT.includes(ext)) return { kind: 'audio', ext };
  if (FILE_EXT.includes(ext)) return { kind: 'file', ext };
  return null;
}

function extractMediaFromText(raw: string, baseUrl: string): MediaItem[] {
  const regex = /(?:https?:\/\/|\/\/|data:image\/[a-z0-9+.-]+;base64,)[^\s"'<>`\\)]+/gi;
  const srcRegex = /(?:src|href|data-src|poster)=["']([^"']+)["']/gi;
  const found = new Set<string>();

  for (const m of raw.matchAll(regex)) {
    let u = m[0].replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    if (u.startsWith('//')) u = 'https:' + u;
    found.add(u);
  }

  for (const m of raw.matchAll(srcRegex)) {
    const val = m[1];
    if (!val || val.startsWith('#') || val.startsWith('javascript:')) continue;
    try {
      const resolved = baseUrl ? new URL(val, baseUrl).href : val;
      if (resolved.startsWith('http') || resolved.startsWith('data:image/')) {
        found.add(resolved);
      }
    } catch {
      // ignore invalid URL
    }
  }

  const list: MediaItem[] = [];
  for (const url of found) {
    const g = guessMediaKind(url);
    if (!g) continue;
    list.push({
      id: uid('dl'),
      url,
      kind: g.kind,
      ext: g.ext,
      isBase64: g.isBase64,
      title: g.isBase64 ? 'Base64 Image' : deriveClipTitle(url),
      selected: true,
    });
  }
  return list;
}

async function fetchMediaBlob(item: MediaItem, fallbackReferer = ''): Promise<Blob | null> {
  if (item.isBase64 && item.url.startsWith('data:')) {
    const res = await fetch(item.url);
    return res.blob();
  }
  const ref = item.referer || fallbackReferer;
  const candidates = [buildCloudProxyUrl(item.url, false, '', ref), item.url];
  if (item.kind === 'image') {
    candidates.push(`https://images.weserv.nl/?url=${encodeURIComponent(item.url)}`);
  }
  candidates.push(
    `https://corsproxy.io/?${encodeURIComponent(item.url)}`,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(item.url)}`
  );

  for (const target of candidates) {
    try {
      const res = await fetch(target, { signal: AbortSignal.timeout(15000) });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0 && !blob.type.includes('text/html')) return blob;
      }
    } catch {
      // try next proxy
    }
  }
  return null;
}

export const DownloaderModule: React.FC = () => {
  const { notify, setLightbox, companionUrl, startTask, updateTask, finishTask } = useApp();
  const [tab, setTab] = useState<'auto' | 'manual' | 'bookmarklet'>('auto');
  const [scanUrl, setScanUrl] = useState('');
  const [manualBase, setManualBase] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [filterKind, setFilterKind] = useState<'all' | 'image' | 'video' | 'audio' | 'file'>('all');
  const [sizeFilter, setSizeFilter] = useState<'all' | 'no_tiny' | 'medium' | 'large'>('all');
  const [dedupe, setDedupe] = useState(true);
  const [hideAds, setHideAds] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const [standaloneReady, setStandaloneReady] = useState(false);
  const [standaloneFullCode, setStandaloneFullCode] = useState<string | null>(null);
  const [compOnline, setCompOnline] = useState(false);
  const [compStatus, setCompStatus] = useState<{
    running: boolean;
    pct: number;
    detail: string;
    completed: number;
    failed: number;
    total: number;
    logs: string[];
  } | null>(null);

  const pollCompanion = async (silent = true) => {
    try {
      const r = await fetch(`${companionUrl.replace(/\/$/, '')}/status`, {
        signal: AbortSignal.timeout(2000),
      });
      if (r.ok) {
        const data = await r.json();
        setCompOnline(true);
        setCompStatus(data);
        return true;
      }
    } catch {
      setCompOnline(false);
      if (!silent) {
        notify('ยังไม่พบ Local Companion — ดับเบิลคลิกไฟล์ เปิด_Local_Downloader.bat ก่อนครับ', 'warning');
      }
    }
    return false;
  };

  useEffect(() => {
    pollCompanion(true);
    const iv = window.setInterval(() => {
      if (compStatus?.running) pollCompanion(true);
    }, 1200);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companionUrl, compStatus?.running]);

  // Auto-load URL handed off via ?autodl=...&title=...&thumb=... from Kirito Pull FULL
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const autoUrl = params.get('autodl')?.trim();
    if (!autoUrl) return;
    const passedTitle = params.get('title')?.trim() || '';
    const passedThumb = params.get('thumb')?.trim() || '';
    setScanUrl(autoUrl);
    setTab('auto');

    // Clean query string so refreshing doesn't re-trigger
    try {
      const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    } catch {
      // ignore
    }

    const g = guessMediaKind(autoUrl);
    if (g) {
      const item: MediaItem = {
        id: uid('dl'),
        url: autoUrl,
        kind: g.kind,
        ext: g.ext,
        isBase64: g.isBase64,
        title: passedTitle || deriveClipTitle(autoUrl),
        thumb: passedThumb || undefined,
        selected: true,
      };
      setItems([item]);
      notify(`รับลิงก์ "${item.title}" จาก Kirito Pull แล้ว — กดปุ่ม "โหลด" ได้เลย!`, 'success');
    } else {
      // Trigger Cloud API extraction for social URLs (FB / IG / TikTok)
      (async () => {
        setScanning(true);
        try {
          const res = await fetch(`${CLOUD_API_URL}/extract`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: autoUrl }),
            signal: AbortSignal.timeout(20000),
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
              setItems(
                data.items.map(
                  (it: { url: string; kind: 'image' | 'video' | 'audio'; ext?: string; thumb?: string; title?: string }) => ({
                    id: uid('dl'),
                    url: it.url,
                    kind: it.kind || 'video',
                    ext: it.ext || 'mp4',
                    thumb: it.thumb || passedThumb || undefined,
                    title: passedTitle || it.title || data.title,
                    selected: true,
                  })
                )
              );
              notify(`ดึงสื่อจาก Kirito Pull สำเร็จ (${data.items.length} รายการ)`, 'success');
            }
          }
        } catch {
          notify('รับลิงก์แล้ว กดปุ่ม "สแกนหาไฟล์สื่อ" เพื่อดึงข้อมูลได้เลยครับ', 'info');
        } finally {
          setScanning(false);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for Kirito Pull LITE postMessage handoff from external tabs
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === 'kirito_data' && typeof e.data.data === 'string') {
        const pageTitle = typeof e.data.pageTitle === 'string' ? e.data.pageTitle.trim() : '';
        const pageThumb = typeof e.data.pageThumb === 'string' ? e.data.pageThumb.trim() : '';
        const extracted = extractMediaFromText(e.data.data, '').map((it) => {
          if (it.kind === 'video') {
            return {
              ...it,
              title: pageTitle || it.title,
              thumb: it.thumb || pageThumb || undefined,
            };
          }
          return it;
        });
        setManualCode(e.data.data);
        setItems(extracted);
        setTab('manual');
        notify(`รับข้อมูลจาก Kirito Pull LITE สำเร็จ (${extracted.length} รายการ)`, 'success');
        try {
          (e.source as Window | null)?.postMessage('kirito_received', '*');
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [notify]);

  // Auto-capture real video thumbnails & HLS metadata in the background for videos without a thumb
  const probedVideoIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const candidates = items
      .filter((it) => {
        if (it.kind !== 'video' || probedVideoIdsRef.current.has(it.id)) return false;
        const isHls = it.ext === 'm3u8' || it.url.includes('.m3u8');
        return !it.thumb || (isHls && !it.hlsMeta);
      })
      .slice(0, 6);
    if (!candidates.length) return;

    let cancelled = false;
    candidates.forEach((it) => probedVideoIdsRef.current.add(it.id));

    (async () => {
      for (const it of candidates) {
        if (cancelled) break;
        const isHls = it.ext === 'm3u8' || it.url.includes('.m3u8');
        try {
          if (isHls) {
            const emptyCap: { thumb: string | null; width?: number; height?: number; duration?: number } = { thumb: null };
            const meta = await inspectHlsPlaylist(it.url, CLOUD_API_URL).catch(() => null);
            const cap = it.thumb
              ? emptyCap
              : await captureHlsThumbnail(it.url, CLOUD_API_URL, 15000, meta).catch(() => emptyCap);
            if (cancelled) break;
            const mins = meta ? Math.round(meta.totalDurationSec / 60) : 0;
            const resLabel = meta?.resolution
              ? `${meta.resolution} • `
              : cap.width && cap.height
              ? `${cap.width}×${cap.height} • `
              : '';
            const hlsMeta =
              it.hlsMeta ||
              (meta
                ? `${resLabel}${meta.segments.length} ส่วน${mins > 0 ? ` • ~${mins} น.` : ''}${
                    meta.encrypted ? ' (DRM)' : ''
                  }`
                : undefined);
            setItems((prev) =>
              prev.map((x) =>
                x.id === it.id
                  ? {
                      ...x,
                      thumb: cap.thumb || x.thumb,
                      width: cap.width || x.width,
                      height: cap.height || x.height,
                      hlsMeta: hlsMeta || x.hlsMeta,
                    }
                  : x
              )
            );
          } else if (['mp4', 'webm', 'mov', 'm4v'].includes(it.ext)) {
            const emptyCap: { thumb: string | null; width?: number; height?: number; duration?: number } = { thumb: null };
            const cap = await captureDirectVideoThumbnail(it.url, CLOUD_API_URL).catch(() => emptyCap);
            if (cancelled) break;
            if (cap.thumb || cap.width) {
              setItems((prev) =>
                prev.map((x) =>
                  x.id === it.id
                    ? {
                        ...x,
                        thumb: cap.thumb || x.thumb,
                        width: cap.width || x.width,
                        height: cap.height || x.height,
                      }
                    : x
                )
              );
            }
          }
        } catch {
          // ignore thumbnail probe errors
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    const seen = new Set<string>();
    const adUrlRe = /(?:^|[-_/])(?:728x90|728x200|728x100|468x60|320x100|320x50|970x90|970x250|160x600|120x600|ufabet|ufa\d+|ufaza|ufagaol|ufafat|ufanance|ufac\d+|pgslot|pigpgslot|sagame|sa168\d*|sexygame\d*|sexy365|sexy355|baccarat|sbobet|bet168|bet888|lotto\d+|slot\d+|mahagame\d*|ssgame\d*|kingdom66|pgk44|pgw44)(?:[-_./]|$)/i;
    return items.filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (hideAds && item.kind === 'image') {
        const cleanUrl = item.url.toLowerCase().split('?')[0].split('#')[0];
        if (!item.isBase64 && adUrlRe.test(cleanUrl)) return false;
        if (item.width && item.height) {
          const isWideBanner = item.width >= 450 && item.height <= 220 && item.width / item.height >= 3.2;
          const isTallSky = item.height >= 450 && item.width <= 180 && item.height / item.width >= 3.2;
          if (isWideBanner || isTallSky) return false;
        }
      }
      if (dedupe) {
        const key = item.isBase64 ? item.url.slice(0, 120) : item.url.split('?')[0];
        if (seen.has(key)) return false;
        seen.add(key);
      }
      if (item.kind === 'image' && sizeFilter !== 'all' && item.width && item.height) {
        const maxSide = Math.max(item.width, item.height);
        if (sizeFilter === 'no_tiny' && maxSide < 120) return false;
        if (sizeFilter === 'medium' && maxSide < 500) return false;
        if (sizeFilter === 'large' && maxSide < 1000) return false;
      }
      return true;
    });
  }, [items, filterKind, sizeFilter, dedupe, hideAds]);

  const selectedItems = visibleItems.filter((i) => i.selected);

  const handleAutoScan = async () => {
    const target = scanUrl.trim();
    if (!target) {
      notify('กรุณาวาง URL เว็บไซต์ที่ต้องการสแกน', 'warning');
      return;
    }
    setScanning(true);
    try {
      // 0. Direct media URL shortcut (.m3u8, .mp4, .mp3, .jpg, etc.) — no HTML scraping needed!
      const directGuess = guessMediaKind(target);
      if (directGuess) {
        const smartTitle = deriveClipTitle(target);
        const directItem: MediaItem = {
          id: uid('dl'),
          url: target,
          kind: directGuess.kind,
          ext: directGuess.ext,
          isBase64: directGuess.isBase64,
          title: smartTitle,
          selected: true,
        };
        if (directGuess.ext === 'm3u8' || target.includes('.m3u8')) {
          try {
            const info = await inspectHlsPlaylist(target, CLOUD_API_URL);
            const mins = Math.round(info.totalDurationSec / 60);
            const resLabel = info.resolution ? `${info.resolution} • ` : '';
            directItem.hlsMeta = `${resLabel}${info.segments.length} ส่วน${mins > 0 ? ` • ~${mins} นาที` : ''}`;
            if (info.encrypted) directItem.hlsMeta += ' (DRM)';
            setItems([directItem]);
            notify(`พบสตรีม HLS (${directItem.hlsMeta}) — กดปุ่ม "โหลด" ได้เลย!`, 'success');
            return;
          } catch (hlsErr) {
            directItem.hlsMeta = 'HLS Stream';
            setItems([directItem]);
            notify(
              `พบลิงก์ .m3u8 แล้ว (${(hlsErr as Error).message}) — ลองกดโหลดหรือส่งให้ Local Engine ได้ครับ`,
              'warning'
            );
            return;
          }
        }
        setItems([directItem]);
        notify(`พบไฟล์สื่อโดยตรง (${directGuess.ext.toUpperCase()}) พร้อมดาวน์โหลด`, 'success');
        return;
      }

      // 1. Primary: Pure-Web Cloud Media API (Cloudflare Worker — works on Web & Mobile without .bat!)
      try {
        const res = await fetch(`${CLOUD_API_URL}/extract`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: target }),
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
            const extracted: MediaItem[] = data.items.map(
              (it: { url: string; kind: 'image' | 'video' | 'audio' | 'file'; ext?: string; thumb?: string; title?: string }) => ({
                id: uid('dl'),
                url: it.url,
                kind: it.kind || 'image',
                ext: it.ext || (it.kind === 'video' ? 'mp4' : it.kind === 'audio' ? 'mp3' : it.kind === 'file' ? 'pdf' : 'jpg'),
                thumb: it.thumb,
                title: it.title || data.title || deriveClipTitle(it.url),
                referer: data.finalUrl || target,
                selected: true,
              })
            );
            setItems(extracted);
            notify(`ดึงสื่อสำเร็จ ${extracted.length} รายการ (Cloud Web API)`, 'success');
            return;
          }
        }
      } catch {
        // fall through to fallbacks
      }

      // 2. Fallback: Local Engine if running on PC (for private/YouTube/login-required links)
      const isSocial = /(?:facebook\.com|fb\.com|fb\.watch|instagram\.com|tiktok\.com|youtube\.com|youtu\.be|x\.com|twitter\.com)/i.test(
        target
      );
      if (isSocial) {
        const online = compOnline || (await pollCompanion(true));
        if (online) {
          await sendToCompanion(target);
          return;
        }
        notify('ไม่พบสื่อสาธารณะในลิงก์นี้ (อาจเป็นโพสต์ส่วนตัว/ติดล็อกอิน — ลองใช้ Bookmarklet FULL บนหน้าเว็บแทนได้ครับ)', 'warning');
        return;
      }

      // 3. Fallback for general websites via public CORS proxies
      const proxies = [
        `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}`,
        `https://corsproxy.io/?${encodeURIComponent(target)}`,
      ];
      let html = '';
      for (const p of proxies) {
        try {
          const r = await fetch(p, { signal: AbortSignal.timeout(9000) });
          if (r.ok) {
            html = await r.text();
            break;
          }
        } catch {
          // try next proxy
        }
      }
      if (!html) throw new Error('ไม่สามารถดึงหน้าเว็บได้ แนะนำใช้โหมด Manual หรือ Bookmarklet');
      const extracted = extractMediaFromText(html, target);
      setItems(extracted);
      notify(`สแกนพบสื่อทั้งหมด ${extracted.length} รายการ`, extracted.length ? 'success' : 'warning');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleManualScan = () => {
    if (!manualCode.trim()) {
      notify('กรุณาวางโค้ด HTML หรือรายการลิงก์ก่อน', 'warning');
      return;
    }
    const extracted = extractMediaFromText(manualCode, manualBase.trim());
    setItems(extracted);
    notify(`แกะลิงก์สื่อได้ ${extracted.length} รายการ`, extracted.length ? 'success' : 'warning');
  };

  const toggleSelectAll = () => {
    const allChecked = visibleItems.every((i) => i.selected);
    const visibleSet = new Set(visibleItems.map((i) => i.id));
    setItems((prev) =>
      prev.map((i) => (visibleSet.has(i.id) ? { ...i, selected: !allChecked } : i))
    );
  };

  const sendToCompanion = async (urlOrList: string | string[]) => {
    const urls = Array.isArray(urlOrList) ? urlOrList : [urlOrList];
    if (!urls.length) return;
    try {
      const res = await fetch(`${companionUrl.replace(/\/$/, '')}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls, referer: scanUrl || manualBase || urls[0] }),
      });
      if (!res.ok) throw new Error('Companion error');
      notify(`ส่ง ${urls.length} รายการให้ Local Engine (DoH + yt-dlp) แล้ว!`, 'success');
      pollCompanion(true);
    } catch {
      if (urls.length === 1) {
        window.location.href = `kirito://download?url=${encodeURIComponent(urls[0])}`;
      }
      notify('เปิดไฟล์ เปิด_Local_Downloader.bat เพื่อใช้งาน Local Engine (DoH + yt-dlp)', 'info');
    }
  };

  const downloadSingleItem = async (item: MediaItem, idx: number) => {
    setDownloadingId(item.id);
    try {
      const baseName = item.title
        ? `${item.title.slice(0, 48).replace(/[\\/:*?"<>|]/g, '_')}.${item.ext}`
        : `kirito_${String(idx + 1).padStart(3, '0')}.${item.ext}`;

      // HLS (.m3u8) Fast Parallel Downloader (8 threads + disk streaming via showSaveFilePicker!)
      if (!item.isBase64 && (item.ext === 'm3u8' || item.url.includes('.m3u8'))) {
        const taskId = startTask('กำลังโหลดสตรีม HLS (8 เธรด)', 'downloader');
        const ctrl = new AbortController();
        activeAbortRef.current = ctrl;
        try {
          const result = await downloadHlsToDevice(item.url, {
            proxyBase: CLOUD_API_URL,
            filename: baseName,
            concurrency: 8,
            signal: ctrl.signal,
            onProgress: (p) => {
              const mb = (p.bytes / (1024 * 1024)).toFixed(1);
              updateTask(taskId, {
                progress: p.pct,
                detail: `${p.done}/${p.total} ส่วน • ${mb} MB (${p.speedMBs} MB/s)`,
              });
            },
          });
          const mb = (result.savedBytes / (1024 * 1024)).toFixed(1);
          finishTask(taskId, 'done', `สำเร็จ ${result.segments} ส่วน (${mb} MB)`);
          notify(`โหลดสตรีม HLS เสร็จสมบูรณ์ (${mb} MB) → ${result.filename}`, 'success');
        } catch (err) {
          const msg = ctrl.signal.aborted ? 'ยกเลิกการดาวน์โหลดแล้ว' : (err as Error).message;
          finishTask(taskId, 'error', msg);
          notify(msg, ctrl.signal.aborted ? 'warning' : 'error');
        } finally {
          activeAbortRef.current = null;
        }
        return;
      }

      // Stream direct videos/audio/documents through Cloud Proxy so browser saves without RAM overhead or CORS issues
      const ref = item.referer || scanUrl || manualBase || '';
      if (!item.isBase64 && (item.kind === 'video' || item.kind === 'audio' || item.kind === 'file')) {
        const a = document.createElement('a');
        a.href = buildCloudProxyUrl(item.url, true, baseName, ref);
        a.download = baseName;
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        a.remove();
        notify('กำลังดาวน์โหลดไฟล์ลงเครื่องผ่าน Cloud API...', 'success');
        return;
      }

      const blob = await fetchMediaBlob(item, ref);
      if (blob) {
        saveAs(blob, baseName);
        notify('ดาวน์โหลดไฟล์เรียบร้อย', 'success');
      } else {
        window.open(buildCloudProxyUrl(item.url, true, baseName, ref), '_blank', 'noopener,noreferrer');
        notify('เปิดลิงก์ดาวน์โหลดผ่าน Cloud Proxy แล้วครับ', 'info');
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const downloadSelectedZip = async () => {
    if (!selectedItems.length) return;
    const taskId = startTask('กำลังดึงไฟล์สื่อเพื่อแพ็ค ZIP (8 เธรด)', 'downloader');
    const results: ({ name: string; blob: Blob } | null)[] = new Array(selectedItems.length).fill(null);
    const ref = scanUrl || manualBase || '';
    let completed = 0;
    let cursor = 0;
    const concurrency = Math.min(8, selectedItems.length);

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < selectedItems.length) {
          const i = cursor++;
          const item = selectedItems[i];
          const blob = await fetchMediaBlob(item, ref);
          if (blob) {
            results[i] = { name: `media_${String(i + 1).padStart(3, '0')}.${item.ext}`, blob };
          }
          completed++;
          updateTask(taskId, {
            progress: Math.round((completed / selectedItems.length) * 90),
            detail: `${completed}/${selectedItems.length} ไฟล์`,
          });
        }
      })
    );

    const entries = results.filter((x): x is { name: string; blob: Blob } => x !== null);
    if (entries.length) {
      await exportAsZip(entries, `KiritoPull_${todayStamp()}.zip`, 2);
      finishTask(taskId, 'done', `โหลดสำเร็จ ${entries.length}/${selectedItems.length}`);
      notify(`ดาวน์โหลด ZIP สำเร็จ ${entries.length} ไฟล์`, 'success');
    } else {
      finishTask(taskId, 'error', 'โดเมนต้นทางบล็อก CORS (แนะนำใช้ Kirito Pull FULL)');
      notify('เว็บต้นทางบล็อกการโหลดตรง แนะนำใช้ Bookmarklet FULL หรือ Local Companion', 'warning');
    }
  };

  const baseFolder = `${window.location.origin}${window.location.pathname.replace(/\/[^/]*$/, '/')}`;
  const targetDlUrl = `${window.location.origin}${window.location.pathname}#downloader`;

  const bookmarkletLiteCode = useMemo(
    () =>
      `javascript:${encodeURI(
        `(function(){var href=location.href;if(/(?:facebook\\.com\\/(?:.*\\/videos\\/|reels?\\/|watch|share\\/|posts\\/)|fb\\.watch\\/|instagram\\.com\\/(?:reels?|p|tv)\\/|tiktok\\.com\\/|(?:x\\.com|twitter\\.com)\\/[^/]+\\/status\\/\\d+|youtube\\.com\\/(?:watch|shorts|live)|youtu\\.be\\/)/i.test(href)){var pt=(document.title||'').trim();var og=document.querySelector('meta[property="og:image"]');var thumb=og?og.content:'';var p=new URLSearchParams({autodl:href,title:pt,thumb:thumb});window.open('${baseFolder}?'+p.toString()+'#downloader','_blank');return;}var f=new Set();function a(u){if(!u||typeof u!=='string')return;if(u.startsWith('data:image/svg+xml'))return;if(u.startsWith('data:')&&!u.startsWith('data:image/'))return;if(u.startsWith('//'))u='https:'+u;else if(u.startsWith('/'))u=location.origin+u;else if(!u.startsWith('http')&&!u.startsWith('blob:'))try{u=new URL(u,location.href).href;}catch(e){return;}var e=u.split(/[?#]/)[0].split('.').pop().toLowerCase();if(['jpg','jpeg','png','webp','gif','svg','mp4','webm','mov','mp3','wav','m4a','m3u8'].includes(e)||u.includes('.m3u8')||u.startsWith('data:image/'))f.add(u);}try{performance.getEntriesByType('resource').forEach(function(r){if(r.name&&(r.name.includes('.m3u8')||r.name.includes('/hls/')))a(r.name);});}catch(e){}document.querySelectorAll('img,video,audio,source').forEach(function(el){a(el.currentSrc||el.src||el.getAttribute('data-src')||el.getAttribute('data-original')||el.poster);});document.querySelectorAll('*').forEach(function(el){var bg=getComputedStyle(el).backgroundImage;if(bg&&bg.startsWith('url(')){var m=bg.match(/url\\(['"]?([^'"]+)['"]?\\)/);if(m)a(m[1]);}});var r=/(https?:)?\\/\\/[^\\s"'<>;&\\\\]+\\.(jpg|jpeg|png|gif|webp|svg|mp4|webm|mp3|wav|m4a|m3u8)/gi,m,h=document.documentElement.innerHTML;while((m=r.exec(h))!==null)a(m[0]);if(f.size===0){alert('ไม่พบมีเดียบนหน้านี้ครับ');return;}var l=Array.from(f).join('\\n');var pt=(document.title||'').trim();var og=document.querySelector('meta[property="og:image"]');var thumb=og?og.content:'';try{navigator.clipboard.writeText(l);}catch(e){}var w=window.open('${targetDlUrl}','_blank');if(w){var n=0,iv=setInterval(function(){w.postMessage({type:'kirito_data',data:l,pageTitle:pt,pageThumb:thumb},'*');if(++n>30)clearInterval(iv);},500);window.addEventListener('message',function(ev){if(ev.data==='kirito_received')clearInterval(iv);});}else{alert('คัดลอก '+f.size+' ลิงก์เข้า Clipboard แล้ว! นำไปวางในแท็บ Manual Code ได้เลย');}})();`
      ).replace(/#/g, '%23')}`,
    [baseFolder, targetDlUrl]
  );

  const fallbackFullCode = useMemo(
    () =>
      `javascript:${encodeURIComponent(
        `(function(){var s=document.createElement('script');s.src='${baseFolder}kiritopull.js?v='+Date.now();s.onerror=function(){alert('เว็บนี้ติด CSP บล็อกสคริปต์ภายนอก แนะนำลากปุ่ม FULL ใหม่หลังโหลด Standalone เสร็จ หรือใช้ LITE แทนครับ');};document.body.appendChild(s);})();`
      )}`,
    [baseFolder]
  );

  useEffect(() => {
    let cancelled = false;
    const v = Date.now();
    fetch(`${baseFolder}kiritopull.min.js?v=${v}`)
      .then((r) => (r.ok ? r.text() : fetch(`${baseFolder}kiritopull.js?v=${v}`).then((r2) => (r2.ok ? r2.text() : ''))))
      .then((jsContent) => {
        if (!cancelled && jsContent && jsContent.length > 500) {
          const standalone =
            'javascript:' + encodeURI(jsContent).replace(/#/g, '%23');
          setStandaloneFullCode(standalone);
          setStandaloneReady(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [baseFolder]);

  const activeFullCode = standaloneFullCode || fallbackFullCode;
  const liteBookmarkRef = useRef<HTMLAnchorElement>(null);
  const fullBookmarkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (tab !== 'bookmarklet') return;
    liteBookmarkRef.current?.setAttribute('href', bookmarkletLiteCode);
    fullBookmarkRef.current?.setAttribute('href', activeFullCode);
  }, [tab, bookmarkletLiteCode, activeFullCode]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <CloudDownload size={20} className="text-red-400" />
            Kirito Downloader
            <span className="text-xs font-normal text-emerald-400">
              Cloud Web API • ใช้บนเว็บได้เลย
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            วางลิงก์ Facebook / Instagram Reel / TikTok หรือเว็บทั่วไปแล้วกดสแกนเพื่อโหลดลงเครื่องได้ทันทีบนเว็บ (ไม่ต้องเปิดโปรแกรมเสริม)
          </p>
        </div>

        <button
          onClick={() => pollCompanion(false)}
          className={`studio-btn text-xs ${
            compOnline
              ? '!border-emerald-500/40 !text-emerald-400 !bg-emerald-500/10'
              : '!text-[var(--text-muted)]'
          }`}
          title="ตรวจสถานะเปิด_Local_Downloader.bat"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              compOnline ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
            }`}
          />
          <Terminal size={13} />
          {compOnline ? 'Local Engine: ONLINE' : 'Local Engine: OFFLINE'}
        </button>
      </div>

      {/* Live Companion Status Banner */}
      {compOnline && compStatus && (compStatus.running || compStatus.total > 0) && (
        <div className="studio-panel p-4 space-y-2 border-l-4 border-l-emerald-400">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-emerald-400 flex items-center gap-2">
              <Terminal size={14} />
              Local Engine (DoH + yt-dlp): {compStatus.detail}
            </span>
            <span className="font-mono-code text-emerald-300">{compStatus.pct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--bg-input)] overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-200"
              style={{ width: `${compStatus.pct}%` }}
            />
          </div>
          {compStatus.logs?.length > 0 && (
            <div className="font-mono-code text-[11px] text-[var(--text-muted)] bg-[var(--bg-input)] rounded-lg p-2 max-h-24 overflow-y-auto space-y-0.5">
              {compStatus.logs.slice(-4).map((ln, idx) => (
                <div key={idx} className="truncate">
                  {ln}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Source Bar */}
      <div className="studio-panel p-4 space-y-4">
        <div className="border-b border-[var(--border-subtle)] pb-3">
          <SlidingTabs
            value={tab}
            onChange={setTab}
            options={[
              { id: 'auto', label: 'สแกน URL', icon: <Radar size={14} />, accent: '#ef4444' },
              { id: 'manual', label: 'วางโค้ด / ลิงก์', icon: <Code2 size={14} />, accent: '#ef4444' },
              { id: 'bookmarklet', label: 'Bookmarklet', icon: <Bookmark size={14} />, accent: '#ef4444' },
            ]}
          />
        </div>

        {tab === 'auto' && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={scanUrl}
              onChange={(e) => setScanUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAutoScan()}
              placeholder="วางลิงก์เว็บไซต์ เช่น https://example.com"
              className="studio-input flex-1"
            />
            <button
              onClick={handleAutoScan}
              disabled={scanning}
              className="studio-btn studio-btn-primary text-xs shrink-0"
            >
              <Radar size={14} /> {scanning ? 'กำลังสแกน...' : 'สแกนหาไฟล์สื่อ'}
            </button>
            {scanUrl.trim() && (
              <button
                onClick={() => sendToCompanion(scanUrl.trim())}
                className="studio-btn text-xs shrink-0"
                title="ส่งลิงก์นี้ตรงไปให้ kirito_dl.py (yt-dlp)"
              >
                <Terminal size={14} className="text-red-400" /> ส่งให้ yt-dlp
              </button>
            )}
          </div>
        )}

        {tab === 'manual' && (
          <div className="space-y-2.5">
            <input
              type="text"
              value={manualBase}
              onChange={(e) => setManualBase(e.target.value)}
              placeholder="ลิงก์โดเมนต้นทาง (ไม่บังคับ — เช่น https://example.com)"
              className="studio-input text-xs"
            />
            <textarea
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="วางโค้ด HTML หรือรายการ URL ที่คัดลอกมาจาก Kirito Pull LITE..."
              className="studio-input h-28 font-mono-code text-xs"
            />
            <button onClick={handleManualScan} className="studio-btn studio-btn-primary text-xs">
              <Code2 size={14} /> แกะและดึงรายการสื่อ
            </button>
          </div>
        )}

        {tab === 'bookmarklet' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="studio-elevated p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-cyan-400">Kirito Pull (LITE)</div>
                <span className="text-[10px] font-mono-code px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  มือถือ + คอม • ไม่ติด CSP
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                สแกนสื่อ + คลิป HLS (.m3u8) + FB/IG/TikTok/X ส่งกลับมาเปิดโหลดในหน้านี้โดยอัตโนมัติ (รองรับทั้งลากวางและคัดลอกลงมือถือ)
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  ref={liteBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify('ลากปุ่มนี้ไปปล่อยบนแถบบุ๊กมาร์กด้านบนของเบราว์เซอร์ได้เลยครับ', 'info');
                  }}
                  title="ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์ก"
                  className="studio-btn studio-btn-primary text-xs"
                >
                  <Bookmark size={13} /> Kirito Pull (LITE)
                </a>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(bookmarkletLiteCode);
                    notify('คัดลอกโค้ด LITE แล้ว', 'success');
                  }}
                  className="studio-btn text-xs"
                >
                  <Copy size={13} /> คัดลอกโค้ดมือถือ
                </button>
              </div>
            </div>

            <div className="studio-elevated p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold text-red-400">Kirito Pull (FULL Overlay)</div>
                {standaloneReady && (
                  <span className="text-[10px] font-mono-code px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                    คอม (Standalone • ไม่ติด CSP)
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                ฝังโค้ด <code className="font-mono-code">kiritopull.min.js</code> แบบ Standalone รันแกลเลอรีครอบบนหน้าเว็บได้เลย (รองรับทั้งลากวางและคัดลอกบนคอม • สำหรับมือถือแนะนำใช้ LITE เพราะ Chrome มือถือจำกัดความยาว URL บุ๊กมาร์ก)
              </p>
              <div className="flex flex-wrap gap-2">
                <a
                  ref={fullBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify(
                      standaloneReady
                        ? 'ลากปุ่มนี้ไปปล่อยบนแถบบุ๊กมาร์กด้านบนของเบราว์เซอร์ได้เลยครับ'
                        : 'กำลังเตรียมโค้ด Standalone สักครู่...',
                      'info'
                    );
                  }}
                  title="ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์ก (Standalone ไม่ติด CSP)"
                  className="studio-btn text-xs !border-red-500/40 !text-red-300"
                >
                  <Bookmark size={13} />{' '}
                  {standaloneReady ? 'Kirito Pull (FULL)' : 'กำลังโหลด Standalone...'}
                </a>
                <button
                  disabled={!standaloneReady}
                  onClick={() => {
                    if (!standaloneReady || !standaloneFullCode) {
                      notify('กำลังโหลดโค้ด Standalone กรุณารอสักครู่ครับ', 'warning');
                      return;
                    }
                    navigator.clipboard.writeText(standaloneFullCode);
                    notify(
                      'คัดลอกโค้ด FULL (Standalone บีบอัดแล้ว ไม่ติด CSP) เรียบร้อย!',
                      'success'
                    );
                  }}
                  className="studio-btn text-xs disabled:opacity-50"
                >
                  <Copy size={13} /> {standaloneReady ? 'คัดลอกโค้ด (Standalone)' : 'กำลังเตรียม Standalone...'}
                </button>
                <a
                  href={`${baseFolder}kiritopull.user.js`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="studio-btn text-xs !border-emerald-500/40 !text-emerald-300"
                  title="สำหรับ Tampermonkey / Violentmonkey ทั้งมือถือ (Firefox/Lemur) และคอม — ไม่ติด CSP อัปเดตอัตโนมัติ"
                >
                  <ExternalLink size={13} /> ติดตั้ง Userscript (มือถือ+คอม)
                </a>
              </div>
            </div>
          </div>
        )}

        {/* Filter & Bulk Action Bar */}
        <div className="space-y-3 pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <SlidingTabs
                value={filterKind}
                onChange={setFilterKind}
                compact
                options={[
                  { id: 'all', label: 'ทั้งหมด', accent: '#ef4444' },
                  { id: 'image', label: 'รูปภาพ', accent: '#06b6d4' },
                  { id: 'video', label: 'วิดีโอ', accent: '#f97316' },
                  { id: 'audio', label: 'เสียง', accent: '#a855f7' },
                  { id: 'file', label: 'ไฟล์/เอกสาร', accent: '#10b981' },
                ]}
              />

              <SlidingTabs
                value={sizeFilter}
                onChange={setSizeFilter}
                compact
                options={[
                  { id: 'all', label: 'ทุกขนาด', accent: '#14b8a6' },
                  { id: 'no_tiny', label: 'ซ่อนไอคอนเล็ก', accent: '#14b8a6' },
                  { id: 'medium', label: '> 500px', accent: '#14b8a6' },
                  { id: 'large', label: '> 1000px', accent: '#14b8a6' },
                ]}
              />

              <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer pl-1">
                <input
                  type="checkbox"
                  checked={dedupe}
                  onChange={(e) => setDedupe(e.target.checked)}
                />
                ซ่อนซ้ำ
              </label>

              <label
                className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer pl-1"
                title="ซ่อนแบนเนอร์โฆษณา / ป้ายเว็บพนัน (เอาติ๊กออกเพื่อดูทั้งหมด)"
              >
                <input
                  type="checkbox"
                  checked={hideAds}
                  onChange={(e) => setHideAds(e.target.checked)}
                />
                ซ่อนโฆษณา
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={toggleSelectAll}
                disabled={!visibleItems.length}
                className="studio-btn !py-1.5 text-xs"
              >
                {visibleItems.length > 0 && visibleItems.every((i) => i.selected) ? (
                  <CheckSquare size={13} />
                ) : (
                  <Square size={13} />
                )}
                เลือก ({selectedItems.length}/{visibleItems.length})
              </button>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(selectedItems.map((i) => i.url).join('\n'));
                  notify(`คัดลอก ${selectedItems.length} ลิงก์แล้ว`, 'success');
                }}
                disabled={!selectedItems.length}
                className="studio-btn !py-1.5 text-xs"
              >
                <Copy size={13} /> คัดลอกลิงก์
              </button>
              <button
                onClick={() => {
                  const blob = new Blob([selectedItems.map((i) => i.url).join('\n')], {
                    type: 'text/plain;charset=utf-8',
                  });
                  saveAs(blob, `links_${todayStamp()}.txt`);
                }}
                disabled={!selectedItems.length}
                className="studio-btn !py-1.5 text-xs"
              >
                <FileText size={13} /> TXT
              </button>
              <button
                onClick={() =>
                  sendToCompanion(
                    selectedItems.filter((i) => !i.isBase64).map((i) => i.url)
                  )
                }
                disabled={!selectedItems.some((i) => !i.isBase64)}
                className="studio-btn !py-1.5 text-xs !border-emerald-500/40 !text-emerald-300"
                title="ส่งทุกลิงก์ที่เลือกให้ Local Engine (DoH + 8-Thread + yt-dlp) โหลดลงเครื่องตรงๆ ไม่ติด CORS"
              >
                <Terminal size={13} /> ส่ง Local Engine
              </button>
              <button
                onClick={downloadSelectedZip}
                disabled={!selectedItems.length}
                className="studio-btn studio-btn-primary !py-1.5 text-xs"
              >
                <Download size={13} /> โหลด ZIP
              </button>
              {items.length > 0 && (
                <button
                  onClick={() => setItems([])}
                  className="studio-btn !py-1.5 text-xs hover:!text-red-400"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Media Gallery */}
      <div className="studio-panel p-4 min-h-[340px]">
        {visibleItems.length === 0 ? (
          <div className="h-[280px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center">
            <CloudDownload size={38} className="mb-3 opacity-30" />
            <p className="text-sm font-medium text-[var(--text-secondary)]">ยังไม่มีรายการสื่อ</p>
            <p className="text-xs mt-1">วาง URL, โค้ด HTML หรือใช้ Kirito Pull ด้านบนเพื่อเริ่มสแกน</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {visibleItems.map((item, idx) => (
              <div
                key={item.id}
                className={`studio-elevated overflow-hidden flex flex-col border transition ${
                  item.selected
                    ? 'border-[var(--accent)]'
                    : 'border-[var(--border-subtle)] opacity-60'
                }`}
              >
                <div
                  className={`relative h-36 bg-black/50 flex items-center justify-center cursor-zoom-in overflow-hidden ${
                    item.kind === 'video' && item.thumb ? 'p-0' : 'p-1.5'
                  }`}
                  onClick={() => {
                    if (item.kind !== 'file') {
                      setLightbox({ url: item.url, title: item.title || item.url, kind: item.kind });
                    }
                  }}
                >
                  {item.kind === 'image' ? (
                    <img
                      src={item.isBase64 ? item.url : buildCloudProxyUrl(item.url, false, '', item.referer || scanUrl || manualBase)}
                      alt=""
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth && (!item.width || item.width !== img.naturalWidth)) {
                          setItems((prev) =>
                            prev.map((x) =>
                              x.id === item.id
                                ? { ...x, width: img.naturalWidth, height: img.naturalHeight }
                                : x
                            )
                          );
                        }
                      }}
                      className="max-w-full max-h-full object-contain rounded"
                    />
                  ) : item.kind === 'file' ? (
                    <div className="flex flex-col items-center gap-1 text-emerald-400 px-2 text-center">
                      <FileText size={26} />
                      <span className="text-[11px] font-mono-code uppercase">{item.ext}</span>
                    </div>
                  ) : item.thumb ? (
                    <div className="relative w-full h-full">
                      <img
                        src={item.thumb.startsWith('data:') ? item.thumb : buildCloudProxyUrl(item.thumb)}
                        alt=""
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/20 flex items-center justify-center">
                        <div className="w-10 h-10 rounded-full bg-black/65 border border-white/25 flex items-center justify-center text-red-400 shadow-lg backdrop-blur-xs">
                          <Play size={18} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-red-400 px-2 text-center">
                      <Play size={26} />
                      <span className="text-[11px] font-mono-code uppercase">{item.ext}</span>
                    </div>
                  )}

                  <input
                    type="checkbox"
                    checked={item.selected}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() =>
                      setItems((prev) =>
                        prev.map((x) => (x.id === item.id ? { ...x, selected: !x.selected } : x))
                      )
                    }
                    className="absolute top-2 left-2 w-4 h-4 accent-cyan-400 cursor-pointer"
                  />

                  <span className="absolute top-2 right-2 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-black/75 text-white">
                    {item.isBase64 ? `B64 ${item.ext}` : item.ext}
                  </span>

                  {item.width && item.height && (
                    <span className="absolute bottom-1.5 right-1.5 text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-black/75 text-cyan-300">
                      {item.width}×{item.height}
                    </span>
                  )}
                </div>

                {/* Clip / Media Title & Stream Meta */}
                {(item.title || item.hlsMeta) && (
                  <div className="px-2 pt-1.5 space-y-0.5">
                    {item.title && (
                      <div
                        className="text-[11px] font-medium text-[var(--text-primary)] truncate"
                        title={item.title}
                      >
                        {item.title}
                      </div>
                    )}
                    {item.hlsMeta && (
                      <div className="text-[10px] font-mono-code text-cyan-400/90 truncate" title={item.hlsMeta}>
                        {item.hlsMeta}
                      </div>
                    )}
                  </div>
                )}

                {/* Per-item Action Bar: Download, Copy Link, Open / yt-dlp */}
                <div className="p-2 flex items-center gap-1.5 text-[11px]">
                  {downloadingId === item.id && activeAbortRef.current ? (
                    <button
                      onClick={() => activeAbortRef.current?.abort()}
                      className="studio-btn !py-1 !px-2 text-[10px] flex-1 !border-red-500/50 !bg-red-500/20 !text-red-300 hover:!bg-red-500/35"
                      title="ยกเลิกการดาวน์โหลดและลบไฟล์ชั่วคราว"
                    >
                      ✕ ยกเลิก
                    </button>
                  ) : (
                    <button
                      onClick={() => downloadSingleItem(item, idx)}
                      disabled={downloadingId === item.id}
                      className="studio-btn studio-btn-primary !py-1 !px-2 text-[10px] flex-1"
                      title="ดาวน์โหลดไฟล์นี้ทันที"
                    >
                      {downloadingId === item.id ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Download size={11} />
                      )}
                      โหลด
                    </button>
                  )}

                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(item.url);
                      notify('คัดลอกลิงก์แล้ว', 'info');
                    }}
                    className="studio-btn !py-1 !px-2 text-[10px]"
                    title="คัดลอกลิงก์"
                  >
                    <Copy size={11} />
                  </button>

                  {item.kind === 'video' ? (
                    <button
                      onClick={() => sendToCompanion(item.url)}
                      className="studio-btn !py-1 !px-2 text-[10px] !text-red-300"
                      title="ส่งให้ kirito_dl.py (yt-dlp)"
                    >
                      <Terminal size={11} />
                    </button>
                  ) : (
                    !item.isBase64 && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="studio-btn !py-1 !px-2 text-[10px]"
                        title="เปิดแท็บใหม่"
                      >
                        <ExternalLink size={11} />
                      </a>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
