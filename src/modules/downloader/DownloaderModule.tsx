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
  Music,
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

const RAILWAY_URL_STORAGE_KEY = 'mps_railway_media_api_url';

function getRailwayMediaApiUrl(): string {
  const envUrl = ((import.meta.env.VITE_RAILWAY_MEDIA_API_URL as string | undefined) || '').trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  try {
    const stored = (window.localStorage.getItem(RAILWAY_URL_STORAGE_KEY) || '').trim();
    if (stored) return stored.replace(/\/+$/, '');
  } catch {
    // ignore storage error
  }
  return '';
}

function isCloudMediaPlatformUrl(url: string): boolean {
  return /(?:youtube\.com|youtu\.be|tiktok\.com|facebook\.com|fb\.com|fb\.watch|instagram\.com|instagr\.am|x\.com|twitter\.com|reddit\.com|redd\.it|soundcloud\.com|vimeo\.com|twitch\.tv|bilibili\.com|b23\.tv|dailymotion\.com|dai\.ly)/i.test(
    url
  );
}

interface CloudMediaFormat {
  quality: string;
  mode: 'mp4' | 'mp3';
  label: string;
  height?: number | null;
  ext: string;
  filesize_mb?: number | null;
}

interface CloudMediaInfo {
  url: string;
  title: string;
  thumbnail?: string;
  duration?: number | null;
  duration_string?: string;
  uploader?: string;
  platform: string;
  is_audio_only?: boolean;
  recommend_actions?: boolean;
  formats: CloudMediaFormat[];
}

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

function isTikTokUrl(url: string): boolean {
  return /(?:^|\/\/|\.)tiktok\.com/i.test(url);
}

function isYouTubeUrl(url: string): boolean {
  return /(?:^|\/\/|\.)(?:youtube\.com|youtu\.be)/i.test(url);
}

function isInstagramUrl(url: string): boolean {
  return /(?:^|\/\/|\.)(?:instagram\.com|instagr\.am)/i.test(url);
}

function parseErrorDetail(raw: string, fallback: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed?.detail === 'string' && parsed.detail.trim()) return parsed.detail.trim();
    if (typeof parsed?.error === 'string' && parsed.error.trim()) return parsed.error.trim();
    if (typeof parsed?.message === 'string' && parsed.message.trim()) return parsed.message.trim();
  } catch {
    // not JSON
  }
  return trimmed;
}

/**
 * Browser-side TikTok fallback via TikWM (supports Access-Control-Allow-Origin: * on POST & GET).
 * Runs from the user's own IP so it bypasses Cloudflare Worker shared-IP rate limits.
 */
async function extractTikTokClientSide(
  targetUrl: string,
  fallbackTitle?: string,
  fallbackThumb?: string
): Promise<{ items: MediaItem[]; title: string } | null> {
  const mapData = (d: {
    title?: string;
    author?: { nickname?: string };
    hdplay?: string;
    play?: string;
    cover?: string;
    images?: string[];
    music?: string;
  }) => {
    const title = fallbackTitle || d.title || d.author?.nickname || 'TikTok_Video';
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    const push = (item: Omit<MediaItem, 'id' | 'selected'>) => {
      if (!item.url || !item.url.startsWith('http')) return;
      const key = `${item.kind}|${item.url.split('?')[0].split('/').pop() || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ id: uid('dl'), selected: true, ...item });
    };
    const bestVid = d.hdplay || d.play;
    if (bestVid) {
      push({ url: bestVid, kind: 'video', ext: 'mp4', thumb: d.cover || fallbackThumb || undefined, title, referer: targetUrl });
    }
    if (Array.isArray(d.images)) {
      for (const img of d.images) {
        push({ url: img, kind: 'image', ext: 'jpg', title, referer: targetUrl });
      }
    }
    if (d.music) {
      push({ url: d.music, kind: 'audio', ext: 'mp3', thumb: d.cover || fallbackThumb || undefined, title: `${title}_audio`, referer: targetUrl });
    }
    return out.length > 0 ? { items: out, title } : null;
  };

  let hitTikWm = false;
  try {
    hitTikWm = true;
    const res = await fetch('https://www.tikwm.com/api/', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ url: targetUrl, hd: '1' }).toString(),
      signal: createTimeoutSignal(15000),
    });
    const data = await res.json().catch(() => null);
    if (data?.data) {
      const mapped = mapData(data.data);
      if (mapped) return mapped;
    }
  } catch {
    // try GET fallback below
  }

  if (hitTikWm) {
    await new Promise((r) => setTimeout(r, 1200));
  }
  try {
    const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(targetUrl)}&hd=1`, {
      headers: { Accept: 'application/json' },
      signal: createTimeoutSignal(15000),
    });
    const data = await res.json().catch(() => null);
    if (data?.data) {
      const mapped = mapData(data.data);
      if (mapped) return mapped;
    }
  } catch {
    // give up
  }
  return null;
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
  if (url.toLowerCase().includes('.m3u8')) return { kind: 'video', ext: 'm3u8' };
  if (VID_EXT.includes(ext)) return { kind: 'video', ext };
  if (AUD_EXT.includes(ext)) return { kind: 'audio', ext };
  if (FILE_EXT.includes(ext)) return { kind: 'file', ext };
  return null;
}

function extractMediaFromText(raw: string, baseUrl: string): MediaItem[] {
  const regex = /(?:https?:\/\/|\/\/|data:image\/[a-z0-9+.-]+;base64,)[^\s"'<>`\\]+/gi;
  const srcRegex = /(?:src|href|data-src|poster)=["']([^"']+)["']/gi;
  const found = new Set<string>();

  for (const m of raw.matchAll(regex)) {
    let u = m[0].replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    while (u.endsWith(')') && (u.match(/\(/g)?.length || 0) < (u.match(/\)/g)?.length || 0)) {
      u = u.slice(0, -1);
    }
    u = u.replace(/[,;]+$/, '');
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

function createTimeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const ctrl = new AbortController();
  window.setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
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
      const res = await fetch(target, { signal: createTimeoutSignal(15000) });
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

async function loadBlobAsImage(blob: Blob): Promise<HTMLImageElement> {
  const objUrl = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(objUrl);
      reject(err);
    };
    img.src = objUrl;
  });
}

async function composeMergedImageBlob(
  baseItem: MediaItem,
  overlayUrl: string,
  fallbackReferer = ''
): Promise<{ blob: Blob; ext: string } | null> {
  const overlayItem: MediaItem = {
    id: 'ov',
    url: overlayUrl,
    kind: 'image',
    ext: 'png',
    selected: true,
    referer: baseItem.referer,
  };
  const [baseBlob, overlayBlob] = await Promise.all([
    fetchMediaBlob(baseItem, fallbackReferer),
    fetchMediaBlob(overlayItem, fallbackReferer),
  ]);
  if (!baseBlob) return null;
  if (!overlayBlob) return { blob: baseBlob, ext: baseItem.ext };
  try {
    const [baseImg, overImg] = await Promise.all([
      loadBlobAsImage(baseBlob),
      loadBlobAsImage(overlayBlob),
    ]);
    const w = baseImg.naturalWidth || overImg.naturalWidth;
    const h = baseImg.naturalHeight || overImg.naturalHeight;
    if (!w || !h) return { blob: baseBlob, ext: baseItem.ext };
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: baseBlob, ext: baseItem.ext };
    ctx.drawImage(baseImg, 0, 0, w, h);
    ctx.drawImage(overImg, 0, 0, w, h);
    const mergedBlob = await new Promise<Blob | null>((res) =>
      canvas.toBlob((b) => res(b), 'image/webp', 0.95)
    );
    if (mergedBlob) return { blob: mergedBlob, ext: 'webp' };
    const pngBlob = await new Promise<Blob | null>((res) =>
      canvas.toBlob((b) => res(b), 'image/png')
    );
    return pngBlob ? { blob: pngBlob, ext: 'png' } : { blob: baseBlob, ext: baseItem.ext };
  } catch {
    return { blob: baseBlob, ext: baseItem.ext };
  }
}

export const DownloaderModule: React.FC = () => {
  const { notify, setLightbox, companionUrl, startTask, updateTask, finishTask } = useApp();
  const copyToClipboard = async (text: string, successMsg: string) => {
    if (!navigator.clipboard?.writeText) {
      notify('ไม่สามารถคัดลอกได้ กรุณาลองใหม่', 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      notify(successMsg, 'success');
    } catch {
      notify('ไม่สามารถคัดลอกได้ กรุณาลองใหม่', 'warning');
    }
  };
  const [tab, setTab] = useState<'auto' | 'manual' | 'bookmarklet'>('auto');
  const [scanUrl, setScanUrl] = useState('');
  const [manualBase, setManualBase] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [filterKind, setFilterKind] = useState<'all' | 'image' | 'video' | 'audio' | 'file'>('all');
  const [extFilter, setExtFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sizeFilter, setSizeFilter] = useState<'all' | 'no_tiny' | 'medium' | 'large'>('all');
  const [dedupe, setDedupe] = useState(true);
  const [hideAds, setHideAds] = useState(true);
  const [mergeLayers, setMergeLayers] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [apiWarning, setApiWarning] = useState<string | null>(null);
  const [railwayError, setRailwayError] = useState<string | null>(null);
  const [emergencyFallback, setEmergencyFallback] = useState<{
    platform: 'youtube' | 'instagram';
    url: string;
    reason: string;
  } | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const cloudDownloadInFlightRef = useRef(false);
  const dispatchActionsRef = useRef(false);
  const [cloudMediaInfo, setCloudMediaInfo] = useState<CloudMediaInfo | null>(null);
  const [selectedCloudFormatIdx, setSelectedCloudFormatIdx] = useState<number>(0);
  const [cloudDownloading, setCloudDownloading] = useState(false);
  const [dispatchingActions, setDispatchingActions] = useState(false);
  const [railwayOnline, setRailwayOnline] = useState<boolean>(false);
  const [standaloneReady, setStandaloneReady] = useState(false);
  const [standaloneFullCode, setStandaloneFullCode] = useState<string | null>(null);
  const [compactReady, setCompactReady] = useState(false);
  const [compactFullCode, setCompactFullCode] = useState<string | null>(null);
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

  const checkRailwayHealth = async () => {
    const baseUrl = getRailwayMediaApiUrl();
    if (!baseUrl) {
      setRailwayOnline(false);
      return false;
    }
    try {
      const r = await fetch(`${baseUrl}/health`, { signal: createTimeoutSignal(5000) });
      const ok = r.ok;
      setRailwayOnline(ok);
      return ok;
    } catch {
      setRailwayOnline(false);
      return false;
    }
  };

  const openEmergencyFallback = async (platform: 'youtube' | 'instagram', targetUrl: string) => {
    const destUrl = platform === 'youtube' ? 'https://en.savefrom.net/' : 'https://saveclip.app/';
    const label = platform === 'youtube' ? 'SaveFrom' : 'SaveClip';
    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(targetUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }
    window.open(destUrl, '_blank', 'noopener,noreferrer');
    notify(
      copied
        ? `คัดลอกลิงก์แล้วและเปิด ${label} ในแท็บใหม่ — กดวาง (Paste) เพื่อดาวน์โหลดได้เลยครับ`
        : `เปิด ${label} ในแท็บใหม่แล้ว — คัดลอกลิงก์ไปวางเพื่อดาวน์โหลดได้เลยครับ`,
      'info'
    );
  };

  const fetchRailwayInfo = async (
    targetUrl: string
  ): Promise<{ info: CloudMediaInfo | null; error: string | null }> => {
    const baseUrl = getRailwayMediaApiUrl();
    if (!baseUrl) return { info: null, error: null };
    try {
      const res = await fetch(`${baseUrl}/info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl }),
        signal: createTimeoutSignal(35000),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          info: null,
          error: parseErrorDetail(errText, `Railway Cloud Error (HTTP ${res.status})`),
        };
      }
      const data = await res.json();
      if (data?.status !== 'ok' || !data?.title) {
        return { info: null, error: 'Railway Cloud ไม่พบข้อมูลสื่อจากลิงก์นี้' };
      }
      setRailwayOnline(true);
      return {
        info: {
          url: targetUrl,
          title: data.title,
          thumbnail: data.thumbnail || undefined,
          duration: data.duration ?? null,
          duration_string: data.duration_string || '',
          uploader: data.uploader || '',
          platform: data.platform || 'web',
          is_audio_only: Boolean(data.is_audio_only),
          recommend_actions: Boolean(data.recommend_actions),
          formats:
            Array.isArray(data.formats) && data.formats.length > 0
              ? data.formats
              : [
                  { quality: '1080', mode: 'mp4', label: 'Full HD (1080p)', height: 1080, ext: 'mp4' },
                  { quality: '720', mode: 'mp4', label: 'HD (720p)', height: 720, ext: 'mp4' },
                  { quality: 'best', mode: 'mp3', label: 'เสียงเท่านั้น (MP3)', ext: 'mp3' },
                ],
        },
        error: null,
      };
    } catch (err) {
      return {
        info: null,
        error: (err as Error)?.message || 'ไม่สามารถเชื่อมต่อ Railway Cloud ได้',
      };
    }
  };

  const downloadViaRailwayCloud = async (
    targetUrl: string,
    mode: 'mp4' | 'mp3' | 'mp4_subs' = 'mp4',
    quality = '1080',
    fallbackTitle = 'media',
    options?: { suppressErrorUi?: boolean }
  ): Promise<boolean> => {
    if (cloudDownloadInFlightRef.current) return false;
    const baseUrl = getRailwayMediaApiUrl();
    if (!baseUrl) {
      notify('ยังไม่ได้ตั้งค่า Railway Cloud API URL (VITE_RAILWAY_MEDIA_API_URL)', 'warning');
      return false;
    }
    cloudDownloadInFlightRef.current = true;
    const ctrl = new AbortController();
    activeAbortRef.current = ctrl;
    setCloudDownloading(true);
    setRailwayError(null);
    setEmergencyFallback(null);
    const label = mode === 'mp3' ? 'MP3' : `${quality === 'best' ? 'Best' : `${quality}p`} MP4`;
    const taskId = startTask(`Cloud Download (${label}): ${fallbackTitle.slice(0, 36)}`, 'downloader', 'กำลังประมวลผลบน Railway Cloud...', () => ctrl.abort());
    try {
      const res = await fetch(`${baseUrl}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl, mode, quality, target: 'device' }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(parseErrorDetail(errText, `Railway Cloud Error (HTTP ${res.status})`));
      }
      const totalBytes = Number(res.headers.get('X-File-Size') || res.headers.get('Content-Length') || 0);
      const headerName = res.headers.get('X-Filename');
      const safeExt = mode === 'mp3' ? 'mp3' : 'mp4';
      const fileName = headerName
        ? decodeURIComponent(headerName)
        : `${fallbackTitle.slice(0, 56).replace(/[\\/:*?"<>|]/g, '_')}.${safeExt}`;
      const contentType = res.headers.get('Content-Type') || (mode === 'mp3' ? 'audio/mpeg' : 'video/mp4');

      let blob: Blob;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        let lastUpdate = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loaded += value.byteLength;
            const now = Date.now();
            if (now - lastUpdate > 150) {
              lastUpdate = now;
              const mb = (loaded / (1024 * 1024)).toFixed(1);
              if (totalBytes > 0) {
                const pct = Math.min(99, Math.round((loaded / totalBytes) * 100));
                const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
                updateTask(taskId, { progress: pct, detail: `${mb} / ${totalMb} MB` });
              } else {
                updateTask(taskId, { progress: 60, detail: `${mb} MB` });
              }
            }
          }
        }
        blob = new Blob(chunks as BlobPart[], { type: contentType });
      } else {
        blob = await res.blob();
      }
      const mb = (blob.size / (1024 * 1024)).toFixed(1);
      saveAs(blob, fileName);
      setRailwayError(null);
      setApiWarning(null);
      setEmergencyFallback(null);
      finishTask(taskId, 'done', `${mb} MB`);
      notify(`ดาวน์โหลดเสร็จสิ้น (${mb} MB) → ${fileName}`, 'success');
      return true;
    } catch (err) {
      const aborted = ctrl.signal.aborted;
      const msg = aborted ? 'ยกเลิกการดาวน์โหลดแล้ว' : (err as Error)?.message || 'ดาวน์โหลดผ่าน Cloud ไม่สำเร็จ';
      if (options?.suppressErrorUi && !aborted) {
        finishTask(taskId, 'done', 'สลับไปใช้ระบบสำรอง...');
      } else {
        finishTask(taskId, 'error', msg);
        if (!aborted) {
          setRailwayError(msg);
          if (isYouTubeUrl(targetUrl)) {
            setEmergencyFallback({ platform: 'youtube', url: targetUrl, reason: msg });
          } else if (isInstagramUrl(targetUrl)) {
            setEmergencyFallback({ platform: 'instagram', url: targetUrl, reason: msg });
          }
        }
        notify(msg, aborted ? 'warning' : 'error');
      }
      return false;
    } finally {
      cloudDownloadInFlightRef.current = false;
      setCloudDownloading(false);
      if (activeAbortRef.current === ctrl) activeAbortRef.current = null;
    }
  };

  const triggerGithubActionsFallback = async (
    targetUrl: string,
    mode: 'mp4' | 'mp3' | 'mp4_subs' = 'mp4',
    quality = 'best'
  ) => {
    if (dispatchActionsRef.current) return;
    dispatchActionsRef.current = true;
    setDispatchingActions(true);
    try {
      const baseUrl = getRailwayMediaApiUrl();
      if (baseUrl) {
        const res = await fetch(`${baseUrl}/actions/dispatch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: targetUrl, mode, quality, folder: 'gdrive:Media_Downloads' }),
          signal: createTimeoutSignal(15000),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data) {
          if (data.status === 'ok') {
            notify('ส่งงานเข้า GitHub Actions สำเร็จ! ไฟล์จะถูกเซฟลง Google Drive (Media_Downloads) อัตโนมัติ', 'success');
            if (data.actions_url) window.open(data.actions_url, '_blank', 'noopener,noreferrer');
            return;
          }
          if (data.actions_url) {
            try {
              await navigator.clipboard?.writeText(targetUrl);
            } catch {
              // ignore clipboard failure
            }
            window.open(data.actions_url, '_blank', 'noopener,noreferrer');
            notify('คัดลอกลิงก์และเปิดหน้า GitHub Actions แล้ว กด Run workflow เพื่อโหลดคลิปยาว/4K ได้เลยครับ', 'info');
            return;
          }
        }
        const detail = data?.detail || data?.message || '';
        notify(
          detail
            ? `ส่งงานเข้า GitHub Actions ไม่สำเร็จ: ${detail}`
            : `ส่งงานเข้า GitHub Actions ไม่สำเร็จ (HTTP ${res.status})`,
          'warning'
        );
        return;
      }
      notify('ไม่สามารถเชื่อมต่อ GitHub Actions fallback ได้ กรุณาตรวจสอบ Railway Cloud API', 'warning');
    } catch {
      notify('เชื่อมต่อ GitHub Actions fallback ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', 'warning');
    } finally {
      dispatchActionsRef.current = false;
      setDispatchingActions(false);
    }
  };

  const pollCompanion = async (silent = true) => {
    try {
      const r = await fetch(`${companionUrl.replace(/\/$/, '')}/status`, {
        signal: createTimeoutSignal(2000),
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
    void checkRailwayHealth();
    pollCompanion(true);
    const iv = window.setInterval(() => {
      if (compStatus?.running) pollCompanion(true);
    }, 1200);
    return () => window.clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companionUrl, compStatus?.running]);

  // Auto-load URL handed off via ?autodl=..., ?lite=..., or Android PWA Share Sheet (?share_url=...&share_text=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const litePayload = params.get('lite')?.trim();
    const rawShare = params.get('share_url')?.trim() || params.get('share_text')?.trim() || '';
    const extractedShareUrl = rawShare.match(/https?:\/\/[^\s"'<>]+/i)?.[0] || '';
    const autoUrl = params.get('autodl')?.trim() || extractedShareUrl;
    if (!autoUrl && !litePayload) return;
    const passedTitle = params.get('title')?.trim() || params.get('share_title')?.trim() || '';
    const passedThumb = params.get('thumb')?.trim() || '';

    // Clean query string so refreshing doesn't re-trigger
    try {
      const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash || '#downloader'}`;
      window.history.replaceState({}, '', cleanUrl);
    } catch {
      // ignore
    }

    if (litePayload && !autoUrl) {
      const extracted = extractMediaFromText(litePayload, '').map((it) =>
        it.kind === 'video' ? { ...it, title: passedTitle || it.title, thumb: it.thumb || passedThumb || undefined } : it
      );
      setManualCode(litePayload);
      setItems(extracted);
      setTab('manual');
      notify(`รับข้อมูลจาก Kirito Pull LITE สำเร็จ (${extracted.length} รายการ)`, 'success');
      return;
    }

    setScanUrl(autoUrl);
    setTab('auto');
    setApiWarning(null);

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
      notify(`รับลิงก์ "${item.title}" แล้ว — กดปุ่ม "โหลด" ได้เลย!`, 'success');
    } else {
      // Trigger Cloud API extraction for social / shared URLs (FB / IG / TikTok / YouTube / X / Web)
      (async () => {
        setScanning(true);
        let cloudWarning = '';
        let cloudItems: MediaItem[] = [];
        const isYouTubeUrl = /(?:youtube\.com|youtu\.be)/i.test(autoUrl);
        const maxAttempts = isYouTubeUrl ? 3 : 1;
        try {
          for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (attempt > 0) await new Promise((r) => setTimeout(r, 650));
            try {
              const res = await fetch(`${CLOUD_API_URL}/extract`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url: autoUrl }),
                signal: createTimeoutSignal(20000),
              });
              if (res.ok) {
                const data = await res.json();
                cloudWarning = data?.warning || '';
                if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
                  cloudItems = data.items.map(
                    (it: { url: string; kind: 'image' | 'video' | 'audio' | 'file'; ext?: string; thumb?: string; title?: string }) => ({
                      id: uid('dl'),
                      url: it.url,
                      kind: it.kind || 'video',
                      ext: it.ext || 'mp4',
                      thumb: it.thumb || passedThumb || undefined,
                      title: passedTitle || it.title || data.title,
                      referer: data.finalUrl || autoUrl,
                      selected: true,
                    })
                  );
                }
              }
            } catch {
              // fall through to retry / client-side / companion fallbacks
            }
            if (!isYouTubeUrl || cloudItems.some((i) => i.kind === 'video' || i.kind === 'audio')) break;
          }

          const tiktokNeedsFallback =
            isTikTokUrl(autoUrl) &&
            (cloudItems.length === 0 || (Boolean(cloudWarning) && !cloudItems.some((i) => i.kind === 'video' || i.kind === 'audio')));

          if (tiktokNeedsFallback) {
            const clientTt = await extractTikTokClientSide(autoUrl, passedTitle || undefined, passedThumb || undefined);
            if (clientTt) {
              setApiWarning(null);
              setItems(clientTt.items);
              notify(`ดึงสื่อ TikTok สำเร็จ (${clientTt.items.length} รายการ via Browser API)`, 'success');
              return;
            }
          }

          if (cloudWarning) setApiWarning(cloudWarning);
          if (cloudItems.length > 0) {
            setItems(cloudItems);
            notify(
              cloudWarning ? cloudWarning : `ดึงสื่อสำเร็จ (${cloudItems.length} รายการ)`,
              cloudWarning ? 'warning' : 'success'
            );
            return;
          }

          const online = await pollCompanion(true);
          if (online) {
            await sendToCompanion(autoUrl);
            return;
          }
          if (cloudWarning) {
            notify(cloudWarning, 'warning');
          } else {
            notify('รับลิงก์แล้ว กดปุ่ม "สแกนหาไฟล์สื่อ" เพื่อดึงข้อมูลได้เลยครับ', 'info');
          }
        } finally {
          setScanning(false);
        }
      })();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for live URL handoff from Pinora when Studio OS is already open
  useEffect(() => {
    const onBridgeUrl = (ev: Event) => {
      const detail = (ev as CustomEvent<{ url?: string; title?: string }>).detail;
      const incomingUrl = detail?.url?.trim();
      if (!incomingUrl) return;
      setScanUrl(incomingUrl);
      setTab('auto');
      setApiWarning(null);
      const g = guessMediaKind(incomingUrl);
      if (g) {
        setItems([
          {
            id: uid('dl'),
            url: incomingUrl,
            kind: g.kind,
            ext: g.ext,
            isBase64: g.isBase64,
            title: detail?.title?.trim() || deriveClipTitle(incomingUrl),
            selected: true,
          },
        ]);
      }
    };
    window.addEventListener('mps:bridge-url', onBridgeUrl);
    return () => window.removeEventListener('mps:bridge-url', onBridgeUrl);
  }, []);

  // Listen for Kirito Pull LITE postMessage handoff from external tabs
  const lastPostMsgRef = useRef<string>('');
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === 'kirito_data' && typeof e.data.data === 'string') {
        try {
          (e.source as Window | null)?.postMessage('kirito_received', '*');
        } catch {
          // ignore
        }
        if (lastPostMsgRef.current === e.data.data) return;
        lastPostMsgRef.current = e.data.data;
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
        notify(`รับข้อมูลจาก Kirito Pull สำเร็จ (${extracted.length} รายการ)`, 'success');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [notify]);

  // Auto-capture real video thumbnails & HLS metadata in the background for videos without a thumb
  const probedVideoIdsRef = useRef<Set<string>>(new Set());
  const probingRef = useRef(false);
  const unmountedRef = useRef(false);
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);
  useEffect(() => {
    if (probingRef.current) return;
    const candidates = items
      .filter((it) => {
        if (it.kind !== 'video' || probedVideoIdsRef.current.has(it.id)) return false;
        const isHls = it.ext === 'm3u8' || it.url.includes('.m3u8');
        return !it.thumb || (isHls && !it.hlsMeta);
      })
      .slice(0, 6);
    if (!candidates.length) return;

    probingRef.current = true;
    candidates.forEach((it) => probedVideoIdsRef.current.add(it.id));

    (async () => {
      try {
        for (const it of candidates) {
          if (unmountedRef.current) break;
          const isHls = it.ext === 'm3u8' || it.url.includes('.m3u8');
          const ref = it.referer || scanUrl || manualBase || undefined;
          try {
            if (isHls) {
              const emptyCap: { thumb: string | null; width?: number; height?: number; duration?: number } = { thumb: null };
              const meta = await inspectHlsPlaylist(it.url, CLOUD_API_URL, ref).catch(() => null);
              const cap = it.thumb
                ? emptyCap
                : await captureHlsThumbnail(it.url, CLOUD_API_URL, 15000, meta, ref).catch(() => emptyCap);
              if (unmountedRef.current) break;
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
              const cap = await captureDirectVideoThumbnail(it.url, CLOUD_API_URL, 10000, ref).catch(() => emptyCap);
              if (unmountedRef.current) break;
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
      } finally {
        probingRef.current = false;
      }
    })();
  }, [items, scanUrl, manualBase]);

  const overlayInfo = useMemo(() => {
    const overlayByBase = new Map<string, string>();
    const overlayUrls = new Set<string>();
    const registerPair = (baseUrl: string | undefined, overUrl: string | undefined) => {
      if (!baseUrl || !overUrl || baseUrl === overUrl || overlayByBase.has(baseUrl)) return;
      overlayByBase.set(baseUrl, overUrl);
      overlayUrls.add(overUrl);
    };

    const cleanMap = new Map<string, string>();
    const overMap = new Map<string, string>();
    for (const it of items) {
      if (it.kind !== 'image' || it.isBase64) continue;
      const clean = it.url.split('?')[0].split('#')[0];
      const mOver = clean.match(/\/(?:thai|overlay|text|trans|tl)\/(.+)$/i);
      const mBase = clean.match(/\/(?:clean|image|images|img|pages?|raw|orig|original)\/(.+)$/i);
      if (mOver) overMap.set(mOver[1].toLowerCase(), it.url);
      else if (mBase) cleanMap.set(mBase[1].toLowerCase(), it.url);
    }
    for (const [key, overUrl] of overMap.entries()) {
      registerPair(cleanMap.get(key), overUrl);
    }

    if (manualCode) {
      const bgDualRe = /background-image\s*:\s*url\(\s*['"]?(https?:\/\/[^'")\s]+)['"]?\s*\)\s*,\s*url\(\s*['"]?(https?:\/\/[^'")\s]+)['"]?\s*\)/gi;
      for (const m of manualCode.matchAll(bgDualRe)) {
        registerPair(m[2].replace(/&amp;/gi, '&'), m[1].replace(/&amp;/gi, '&'));
      }
    }

    return { overlayByBase, overlayUrls };
  }, [items, manualCode]);

  const visibleItems = useMemo(() => {
    const seen = new Set<string>();
    const adUrlRe = /(?:^|[-_/])(?:728x90|728x200|728x100|468x60|320x100|320x50|970x90|970x250|160x600|120x600|apple-touch-icon|favicon|ufabet|ufa\d+|ufaza|ufagaol|ufafat|ufanance|ufac\d+|pgslot|pigpgslot|sagame|sa168\d*|sexygame\d*|sexy365|sexy355|baccarat|sbobet|bet168|bet888|lotto\d+|slot\d+|mahagame\d*|ssgame\d*|kingdom66|pgk44|pgw44)(?:[-_./]|$)/i;
    const qTokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    return items.filter((item) => {
      if (filterKind !== 'all' && item.kind !== filterKind) return false;
      if (extFilter !== 'all') {
        const normExt = item.ext === 'jpeg' ? 'jpg' : item.ext;
        if (normExt !== extFilter) return false;
      }
      if (mergeLayers && item.kind === 'image' && overlayInfo.overlayUrls.has(item.url)) return false;
      if (hideAds && item.kind === 'image') {
        const cleanUrl = item.url.toLowerCase().split('?')[0].split('#')[0];
        if (!item.isBase64 && adUrlRe.test(cleanUrl)) return false;
        if (item.width && item.height) {
          const isWideBanner = item.width >= 300 && item.height <= 220 && item.width / item.height >= 2.9;
          const isTallSky = item.height >= 450 && item.width <= 180 && item.height / item.width >= 3.2;
          if (isWideBanner || isTallSky) return false;
        }
      }
      if (dedupe) {
        const baseKey = item.isBase64 ? item.url.slice(0, 120) : item.url.split('?')[0];
        const key = `${item.kind}:${item.ext}:${baseKey}`;
        if (seen.has(key)) return false;
        seen.add(key);
      }
      if (item.kind === 'image' && sizeFilter !== 'all' && item.width && item.height) {
        const maxSide = Math.max(item.width, item.height);
        if (sizeFilter === 'no_tiny' && maxSide < 120) return false;
        if (sizeFilter === 'medium' && maxSide < 500) return false;
        if (sizeFilter === 'large' && maxSide < 1000) return false;
      }
      if (qTokens.length > 0) {
        const hay = `${item.url} ${item.title || ''} ${item.ext}`.toLowerCase();
        for (const tk of qTokens) {
          if (tk.startsWith('-') && tk.length > 1) {
            if (hay.includes(tk.slice(1))) return false;
          } else if (!hay.includes(tk)) {
            return false;
          }
        }
      }
      return true;
    });
  }, [items, filterKind, extFilter, searchQuery, sizeFilter, dedupe, hideAds, mergeLayers, overlayInfo]);

  const kindCounts = useMemo(() => {
    const c = { all: 0, image: 0, video: 0, audio: 0, file: 0 };
    for (const it of items) {
      if (mergeLayers && it.kind === 'image' && overlayInfo.overlayUrls.has(it.url)) continue;
      c.all++;
      c[it.kind]++;
    }
    return c;
  }, [items, mergeLayers, overlayInfo]);

  const availableExts = useMemo(() => {
    if (filterKind === 'all') return [];
    const set = new Set<string>();
    for (const it of items) {
      if (it.kind !== filterKind) continue;
      set.add(it.ext === 'jpeg' ? 'jpg' : it.ext);
    }
    return Array.from(set);
  }, [items, filterKind]);

  const selectedItems = visibleItems.filter((i) => i.selected);

  const handleAutoScan = async () => {
    const target = scanUrl.trim();
    if (!target) {
      notify('กรุณาวาง URL เว็บไซต์ที่ต้องการสแกน', 'warning');
      return;
    }
    setScanning(true);
    setApiWarning(null);
    setRailwayError(null);
    setEmergencyFallback(null);
    setCloudMediaInfo(null);
    setSelectedCloudFormatIdx(0);
    setItems([]);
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

      // 0.5 Primary for video/audio platforms: Railway Cloud Media Downloader (/info -> /download)
      // Supports YouTube, TikTok, FB, IG, X, Reddit, SoundCloud, etc. with ZERO local .bat required!
      let railwayFailReason: string | null = null;
      if (isCloudMediaPlatformUrl(target) && getRailwayMediaApiUrl()) {
        const { info: rwInfo, error: rwErr } = await fetchRailwayInfo(target);
        if (rwInfo) {
          const preferredIdx = Math.max(
            0,
            rwInfo.formats.findIndex((f) =>
              rwInfo.is_audio_only ? f.mode === 'mp3' : f.quality === '1080' || f.quality === 'best'
            )
          );
          setRailwayError(null);
          setEmergencyFallback(null);
          setCloudMediaInfo(rwInfo);
          setSelectedCloudFormatIdx(preferredIdx);
          notify(
            `ดึงข้อมูลสำเร็จ (${rwInfo.formats.length} ความละเอียด) — เลือกความละเอียดแล้วกดดาวน์โหลดได้เลย!`,
            'success'
          );
          return;
        }
        railwayFailReason = rwErr;
      }

      // 1. Fallback / Multi-photo albums: Cloudflare Worker Cloud API
      let cloudWarning = '';
      let cloudItems: MediaItem[] = [];
      try {
        const res = await fetch(`${CLOUD_API_URL}/extract`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: target }),
          signal: createTimeoutSignal(20000),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.warning) cloudWarning = data.warning;
          if (data?.ok && Array.isArray(data.items) && data.items.length > 0) {
            cloudItems = data.items.map(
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
          }
        }
      } catch {
        // fall through to fallbacks
      }

      // 1b. Client-side TikTok fallback (bypasses Cloudflare Worker shared-IP rate limits using user's IP)
      const tiktokNeedsFallback =
        isTikTokUrl(target) &&
        (cloudItems.length === 0 || (Boolean(cloudWarning) && !cloudItems.some((i) => i.kind === 'video' || i.kind === 'audio')));
      if (tiktokNeedsFallback) {
        const clientTt = await extractTikTokClientSide(target);
        if (clientTt) {
          setApiWarning(null);
          setRailwayError(null);
          setEmergencyFallback(null);
          setItems(clientTt.items);
          notify(`ดึงสื่อ TikTok สำเร็จ ${clientTt.items.length} รายการ (Browser API)`, 'success');
          return;
        }
      }

      if (cloudWarning) setApiWarning(cloudWarning);
      if (cloudItems.length > 0) {
        const hasVideoOrAudio = cloudItems.some((i) => i.kind === 'video' || i.kind === 'audio');
        const igCoverOnly =
          isInstagramUrl(target) &&
          !hasVideoOrAudio &&
          (/\/(?:reel|reels|tv)\//i.test(target) || Boolean(cloudWarning));
        const ytNoPlayable = isYouTubeUrl(target) && !hasVideoOrAudio;

        // Clear any red Railway error because Fallback succeeded in fetching media
        setRailwayError(null);
        if (igCoverOnly) {
          setEmergencyFallback({
            platform: 'instagram',
            url: target,
            reason: cloudWarning || 'ดึงได้เฉพาะภาพปกจาก Instagram (ไม่สามารถดึงไฟล์วิดีโอตรงได้)',
          });
        } else if (ytNoPlayable) {
          setEmergencyFallback({
            platform: 'youtube',
            url: target,
            reason: railwayFailReason || cloudWarning || 'ไม่พบสตรีมวิดีโอ YouTube ที่ดาวน์โหลดได้โดยตรง',
          });
        } else {
          setEmergencyFallback(null);
        }

        setItems(cloudItems);
        notify(
          cloudWarning ? cloudWarning : `ดึงสื่อสำเร็จ ${cloudItems.length} รายการ (Cloud Web API)`,
          cloudWarning ? 'warning' : 'success'
        );
        return;
      }

      // 2. Fallback: Local Engine if running on PC (for private/YouTube/login-required/age-restricted links)
      const isSocial = /(?:facebook\.com|fb\.com|fb\.watch|instagram\.com|instagr\.am|tiktok\.com|youtube\.com|youtu\.be|x\.com|twitter\.com)/i.test(
        target
      );
      if (isSocial) {
        const online = compOnline || (await pollCompanion(true));
        if (online) {
          setRailwayError(null);
          setEmergencyFallback(null);
          await sendToCompanion(target);
          return;
        }
        const failMsg =
          railwayFailReason ||
          cloudWarning ||
          'ไม่พบสื่อสาธารณะในลิงก์นี้ (อาจเป็นโพสต์ส่วนตัว/ติดล็อกอิน — ลองใช้ Bookmarklet FULL บนหน้าเว็บแทนได้ครับ)';
        if (railwayFailReason) setRailwayError(railwayFailReason);
        if (isYouTubeUrl(target)) {
          setEmergencyFallback({ platform: 'youtube', url: target, reason: failMsg });
        } else if (isInstagramUrl(target)) {
          setEmergencyFallback({ platform: 'instagram', url: target, reason: failMsg });
        }
        notify(failMsg, 'warning');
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
          const r = await fetch(p, { signal: createTimeoutSignal(9000) });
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

  const downloadSingleItem = async (item: MediaItem, idx: number, outerSignal?: AbortSignal) => {
    setDownloadingId(item.id);
    try {
      const ref = item.referer || scanUrl || manualBase || '';
      const baseName = item.title
        ? `${item.title.slice(0, 48).replace(/[\\/:*?"<>|]/g, '_')}.${item.ext}`
        : `kirito_${String(idx + 1).padStart(3, '0')}.${item.ext}`;

      // HLS (.m3u8) Fast Parallel Downloader (8 threads + disk streaming via showSaveFilePicker!)
      if (!item.isBase64 && (item.ext === 'm3u8' || item.url.includes('.m3u8'))) {
        const ctrl = new AbortController();
        const onOuterAbort = () => ctrl.abort();
        if (outerSignal) {
          if (outerSignal.aborted) ctrl.abort();
          else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
        activeAbortRef.current = ctrl;
        const taskId = startTask('กำลังโหลดสตรีม HLS (8 เธรด)', 'downloader', undefined, () => ctrl.abort());
        try {
          const result = await downloadHlsToDevice(item.url, {
            proxyBase: CLOUD_API_URL,
            filename: baseName,
            referer: ref || undefined,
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
          outerSignal?.removeEventListener('abort', onOuterAbort);
          if (activeAbortRef.current === ctrl) activeAbortRef.current = null;
        }
        return;
      }

      // Stream download in-page via Cloud Proxy with live progress (no blank new tab left behind)
      if (!item.isBase64 && (item.kind === 'video' || item.kind === 'audio' || item.kind === 'file')) {
        const isYouTubeStream =
          /(?:^|\.)googlevideo\.com$/i.test((() => { try { return new URL(item.url).hostname; } catch { return ''; } })()) ||
          /(?:youtube\.com|youtu\.be)/i.test(ref || '');
        // Route YouTube streams through Railway Cloud API first (no local .bat needed!)
        if (isYouTubeStream && /(?:youtube\.com|youtu\.be)/i.test(ref || item.url)) {
          const ytTarget = /(?:youtube\.com|youtu\.be)/i.test(ref) ? ref : item.url;
          if (getRailwayMediaApiUrl()) {
            const ok = await downloadViaRailwayCloud(
              ytTarget,
              item.kind === 'audio' ? 'mp3' : 'mp4',
              '1080',
              item.title || 'YouTube_Video',
              { suppressErrorUi: true }
            );
            if (ok) return;
          }
          if (compOnline) {
            setRailwayError(null);
            setEmergencyFallback(null);
            await sendToCompanion([ytTarget]);
            return;
          }
        }
        // Clear previous Railway error banner once Fallback proxy download starts
        setRailwayError(null);
        const proxyUrl = buildCloudProxyUrl(item.url, true, baseName, ref);
        const ctrl = new AbortController();
        const onOuterAbort = () => ctrl.abort();
        if (outerSignal) {
          if (outerSignal.aborted) ctrl.abort();
          else outerSignal.addEventListener('abort', onOuterAbort, { once: true });
        }
        activeAbortRef.current = ctrl;
        const taskId = startTask(`กำลังโหลด ${baseName}`, 'downloader', undefined, () => ctrl.abort());
        try {
          const maxRetries = isYouTubeStream ? 1 : 3;
          let res: Response | null = null;
          for (let retry = 0; retry < maxRetries; retry++) {
            if (retry > 0) await new Promise((r) => setTimeout(r, 600));
            const attemptRes = await fetch(proxyUrl, { signal: ctrl.signal });
            res = attemptRes;
            if (attemptRes.ok) break;
            if (attemptRes.status !== 403 && attemptRes.status !== 502 && attemptRes.status !== 429) break;
          }
          if (!res || !res.ok) {
            let errMsg = `ดาวน์โหลดไม่สำเร็จ (HTTP ${res?.status ?? 0})`;
            try {
              const j = await res?.json();
              if (j?.debug) console.warn('[KiritoDownloader Proxy Debug]', j.debug);
              if (isYouTubeStream && (res?.status === 403 || res?.status === 410)) {
                errMsg = 'YouTube บล็อกการดึงไฟล์ตรงจาก Cloud API (PO Token / HTTP 403) — ใช้ปุ่มสำรอง SaveFrom หรือ Local Engine ได้ครับ';
              } else if (j?.error) {
                errMsg = j?.debug
                  ? `ดาวน์โหลดไม่สำเร็จ: ${j.error} [${j.debug}]`
                  : `ดาวน์โหลดไม่สำเร็จ: ${j.error}`;
              }
            } catch {
              if (isYouTubeStream && (res?.status === 403 || res?.status === 410)) {
                errMsg = 'YouTube บล็อกการดึงไฟล์ตรงจาก Cloud API (PO Token / HTTP 403) — ใช้ปุ่มสำรอง SaveFrom หรือ Local Engine ได้ครับ';
              }
            }
            throw new Error(errMsg);
          }
          const totalBytes = Number(res.headers.get('Content-Length') || 0);
          const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
          let blob: Blob;
          if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            const chunks: Uint8Array[] = [];
            let loaded = 0;
            let lastUpdate = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                chunks.push(value);
                loaded += value.byteLength;
                const now = Date.now();
                if (now - lastUpdate > 150) {
                  lastUpdate = now;
                  const mb = (loaded / (1024 * 1024)).toFixed(1);
                  if (totalBytes > 0) {
                    const pct = Math.min(99, Math.round((loaded / totalBytes) * 100));
                    const totalMb = (totalBytes / (1024 * 1024)).toFixed(1);
                    updateTask(taskId, { progress: pct, detail: `${mb} / ${totalMb} MB` });
                  } else {
                    updateTask(taskId, { progress: 50, detail: `${mb} MB` });
                  }
                }
              }
            }
            blob = new Blob(chunks as BlobPart[], { type: contentType });
          } else {
            blob = await res.blob();
          }
          const mb = (blob.size / (1024 * 1024)).toFixed(1);
          saveAs(blob, baseName);
          setRailwayError(null);
          setEmergencyFallback(null);
          finishTask(taskId, 'done', `${mb} MB`);
          notify(`ดาวน์โหลดเสร็จสิ้น (${mb} MB) → ${baseName}`, 'success');
        } catch (err) {
          const aborted = ctrl.signal.aborted;
          const msg = aborted ? 'ยกเลิกการดาวน์โหลดแล้ว' : (err as Error)?.message || 'ดาวน์โหลดไม่สำเร็จ';
          finishTask(taskId, 'error', msg);
          if (!aborted) {
            const sourceUrl = ref || scanUrl.trim() || item.url;
            if (isYouTubeStream || isYouTubeUrl(sourceUrl)) {
              setEmergencyFallback({ platform: 'youtube', url: sourceUrl, reason: msg });
            } else if (isInstagramUrl(sourceUrl)) {
              setEmergencyFallback({ platform: 'instagram', url: sourceUrl, reason: msg });
            }
          }
          notify(msg, aborted ? 'warning' : 'error');
        } finally {
          outerSignal?.removeEventListener('abort', onOuterAbort);
          if (activeAbortRef.current === ctrl) activeAbortRef.current = null;
        }
        return;
      }

      const overlayUrl = mergeLayers ? overlayInfo.overlayByBase.get(item.url) : undefined;
      if (overlayUrl && item.kind === 'image') {
        const merged = await composeMergedImageBlob(item, overlayUrl, ref);
        if (merged) {
          const mergedName = item.title
            ? `${item.title.slice(0, 48).replace(/[\\/:*?"<>|]/g, '_')}.${merged.ext}`
            : `kirito_${String(idx + 1).padStart(3, '0')}.${merged.ext}`;
          saveAs(merged.blob, mergedName);
          notify('รวมเลเยอร์และดาวน์โหลดเรียบร้อย', 'success');
          return;
        }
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

  const downloadAllIndividually = async () => {
    if (!selectedItems.length) return;
    const ctrl = new AbortController();
    const taskId = startTask(
      `กำลังโหลดทีละไฟล์ (${selectedItems.length} รายการ)`,
      'downloader',
      `0/${selectedItems.length} ไฟล์`,
      () => ctrl.abort()
    );
    for (let i = 0; i < selectedItems.length; i++) {
      if (ctrl.signal.aborted) break;
      updateTask(taskId, {
        progress: Math.round((i / selectedItems.length) * 100),
        detail: `${i + 1}/${selectedItems.length} ไฟล์`,
      });
      await downloadSingleItem(selectedItems[i], i, ctrl.signal);
      if (i < selectedItems.length - 1 && !ctrl.signal.aborted) {
        const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
        await new Promise((r) => setTimeout(r, isMobile ? 850 : 350));
      }
    }
    if (ctrl.signal.aborted) {
      finishTask(taskId, 'error', 'ยกเลิกการดาวน์โหลดแล้ว');
      notify('ยกเลิกการดาวน์โหลดแล้ว', 'warning');
    } else {
      finishTask(taskId, 'done', `ส่งโหลดครบ ${selectedItems.length} ไฟล์`);
    }
  };

  const downloadSelectedZip = async () => {
    if (!selectedItems.length) return;
    const hlsCount = selectedItems.filter((it) => !it.isBase64 && (it.ext === 'm3u8' || it.url.includes('.m3u8'))).length;
    const zipTargets = selectedItems.filter((it) => it.isBase64 || (it.ext !== 'm3u8' && !it.url.includes('.m3u8')));
    if (!zipTargets.length) {
      notify('ไฟล์ .m3u8 เป็นสตรีมวิดีโอ กรุณากด "โหลดทีละไฟล์" หรือปุ่มโหลดบนการ์ดเพื่อรวมชิ้นส่วนวิดีโอจริง', 'warning');
      return;
    }
    if (hlsCount > 0) {
      notify(`ข้ามสตรีม .m3u8 ${hlsCount} รายการใน ZIP (แนะนำกดโหลดแยกเพื่อให้ได้วิดีโอจริง)`, 'warning');
    }
    const ctrl = new AbortController();
    const taskId = startTask('กำลังดึงไฟล์สื่อเพื่อแพ็ค ZIP (8 เธรด)', 'downloader', undefined, () => ctrl.abort());
    const results: ({ name: string; blob: Blob } | null)[] = new Array(zipTargets.length).fill(null);
    const defaultRef = scanUrl || manualBase || '';
    let completed = 0;
    let cursor = 0;
    const concurrency = Math.min(8, zipTargets.length);

    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (cursor < zipTargets.length && !ctrl.signal.aborted) {
          const i = cursor++;
          const item = zipTargets[i];
          const ref = item.referer || defaultRef;
          const safeStem = item.title
            ? item.title.slice(0, 48).replace(/[\\/:*?"<>|]/g, '_')
            : `media_${String(i + 1).padStart(3, '0')}`;
          const overlayUrl = mergeLayers ? overlayInfo.overlayByBase.get(item.url) : undefined;
          if (overlayUrl && item.kind === 'image') {
            const merged = await composeMergedImageBlob(item, overlayUrl, ref);
            if (merged && !ctrl.signal.aborted) {
              results[i] = { name: `${safeStem}.${merged.ext}`, blob: merged.blob };
            }
          } else {
            const blob = await fetchMediaBlob(item, ref);
            if (blob && !ctrl.signal.aborted) {
              results[i] = { name: `${safeStem}.${item.ext}`, blob };
            }
          }
          completed++;
          if (!ctrl.signal.aborted) {
            updateTask(taskId, {
              progress: Math.round((completed / zipTargets.length) * 90),
              detail: `${completed}/${zipTargets.length} ไฟล์`,
            });
          }
        }
      })
    );

    if (ctrl.signal.aborted) {
      finishTask(taskId, 'error', 'ยกเลิกการดาวน์โหลด ZIP แล้ว');
      notify('ยกเลิกการดาวน์โหลด ZIP แล้ว', 'warning');
      return;
    }

    const entries = results.filter((x): x is { name: string; blob: Blob } => x !== null);
    if (entries.length) {
      await exportAsZip(entries, `KiritoPull_${todayStamp()}.zip`, 2);
      finishTask(taskId, 'done', `โหลดสำเร็จ ${entries.length}/${zipTargets.length}`);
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
        `(function(){var href=location.href,pt=(document.title||'').trim(),og=document.querySelector('meta[property="og:image"]'),thumb=og?og.content:'';function go(u){var w=window.open(u,'_blank');if(!w)location.href=u;return w;}if(/(?:facebook\\.com\\/(?:.*\\/videos\\/|reels?\\/|watch|share\\/|posts\\/)|fb\\.watch\\/|instagram\\.com\\/(?:reels?|p|tv)\\/|tiktok\\.com\\/|(?:x\\.com|twitter\\.com)\\/[^/]+\\/status\\/\\d+|youtube\\.com\\/(?:watch|shorts|live)|youtu\\.be\\/)/i.test(href)){var p=new URLSearchParams({autodl:href,title:pt,thumb:thumb});go('${baseFolder}?'+p.toString()+'#downloader');return;}var v=[],f=new Set();function a(u){if(!u||typeof u!=='string')return;if(u.startsWith('data:image/svg+xml'))return;if(u.startsWith('data:')&&!u.startsWith('data:image/'))return;if(u.startsWith('//'))u='https:'+u;else if(u.startsWith('/'))u=location.origin+u;else if(!u.startsWith('http')&&!u.startsWith('blob:'))try{u=new URL(u,location.href).href;}catch(e){return;}if(u.startsWith('blob:'))return;var e=u.split(/[?#]/)[0].split('.').pop().toLowerCase();if(['mp4','webm','mov','m3u8'].includes(e)||u.includes('.m3u8')||u.includes('/hls/')){if(!f.has(u)){f.add(u);v.push(u);}}else if(['jpg','jpeg','png','webp','gif','mp3','wav','m4a'].includes(e)||u.startsWith('data:image/')){f.add(u);}}try{performance.getEntriesByType('resource').forEach(function(r){if(r.name&&(r.name.includes('.m3u8')||r.name.includes('/hls/')||/\\.(mp4|webm)(\\?|$)/i.test(r.name)))a(r.name);});}catch(e){}document.querySelectorAll('img,video,audio,source').forEach(function(el){a(el.currentSrc||el.src||el.getAttribute('data-src')||el.getAttribute('data-original')||el.poster);});var r=/(https?:)?\\/\\/[^\\s"'<>;&\\\\]+\\.(m3u8|mp4|webm|mp3|wav|m4a|jpg|jpeg|png|gif|webp)/gi,m,h=document.documentElement.innerHTML;while((m=r.exec(h))!==null){a(m[0]);if(f.size>250)break;}if(v.length===0){var p2=new URLSearchParams({autodl:href,title:pt,thumb:thumb});go('${baseFolder}?'+p2.toString()+'#downloader');return;}var ordered=v.concat(Array.from(f).filter(function(x){return !v.includes(x);})),l=ordered.join('\\n');try{navigator.clipboard.writeText(l);}catch(e){}var shortList='',i=0;for(;i<ordered.length;i++){var nxt=shortList?(shortList+'\\n'+ordered[i]):ordered[i];if(nxt.length>1400)break;shortList=nxt;}var q=new URLSearchParams({lite:shortList,title:pt,thumb:thumb});var w=go('${baseFolder}?'+q.toString()+'#downloader');if(w){var n=0,iv=setInterval(function(){try{w.postMessage({type:'kirito_data',data:l,pageTitle:pt,pageThumb:thumb},'*');}catch(e){}if(++n>20)clearInterval(iv);},500);window.addEventListener('message',function(ev){if(ev.data==='kirito_received')clearInterval(iv);});}})();`
      ).replace(/#/g, '%23')}`,
    [baseFolder]
  );

  useEffect(() => {
    let cancelled = false;
    const v = Date.now();
    // 1. Compact Standalone FULL (~7.7 KB — strictly under Chrome Sync's 8 KB limit, 100% CSP-free!)
    fetch(`${baseFolder}kiritopull.compact.min.js?v=${v}`)
      .then((r) => (r.ok ? r.text() : ''))
      .then((jsContent) => {
        if (!cancelled && jsContent && jsContent.length > 500) {
          const minimal = jsContent.trim().replace(/%/g, '%25').replace(/#/g, '%23').replace(/\r?\n/g, '');
          setCompactFullCode('javascript:' + minimal);
          setCompactReady(true);
        }
      })
      .catch(() => {});

    // 2. Full Pro Standalone (95 KB — Desktop Chrome Bookmark Bar)
    fetch(`${baseFolder}kiritopull.min.js?v=${v}`)
      .then((r) => (r.ok ? r.text() : fetch(`${baseFolder}kiritopull.js?v=${v}`).then((r2) => (r2.ok ? r2.text() : ''))))
      .then((jsContent) => {
        if (!cancelled && jsContent && jsContent.length > 500) {
          setStandaloneFullCode('javascript:' + encodeURI(jsContent).replace(/#/g, '%23'));
          setStandaloneReady(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [baseFolder]);

  const liteBookmarkRef = useRef<HTMLAnchorElement>(null);
  const compactBookmarkRef = useRef<HTMLAnchorElement>(null);
  const fullBookmarkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (tab !== 'bookmarklet') return;
    liteBookmarkRef.current?.setAttribute('href', bookmarkletLiteCode);
    if (compactFullCode) compactBookmarkRef.current?.setAttribute('href', compactFullCode);
    if (standaloneFullCode) fullBookmarkRef.current?.setAttribute('href', standaloneFullCode);
  }, [tab, bookmarkletLiteCode, compactFullCode, standaloneFullCode]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <CloudDownload size={20} className="text-red-400" />
            Kirito Downloader
            <span className="text-xs font-normal text-emerald-400">
              Railway Cloud Engine • ไม่ต้องเปิดโปรแกรมเสริม
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            วางลิงก์ YouTube / TikTok / Facebook / Instagram / X / Reddit / SoundCloud แล้วเลือกความละเอียดกดโหลดลงเครื่องได้ทันที (รองรับ GitHub Actions สำหรับคลิปยาว/4K)
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void checkRailwayHealth()}
            className={`studio-btn text-xs ${
              railwayOnline
                ? '!border-emerald-500/40 !text-emerald-400 !bg-emerald-500/10'
                : '!text-[var(--text-muted)]'
            }`}
            title="ตรวจสถานะ Railway Cloud Media Downloader"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                railwayOnline ? 'bg-emerald-400 animate-pulse' : 'bg-amber-500'
              }`}
            />
            <CloudDownload size={13} />
            {railwayOnline ? 'Cloud Engine: ONLINE' : 'Cloud Engine: Standby'}
          </button>

          {compOnline && (
            <button
              onClick={() => pollCompanion(false)}
              className="studio-btn text-xs !border-emerald-500/40 !text-emerald-400 !bg-emerald-500/10"
              title="Local Companion กำลังทำงานอยู่"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <Terminal size={13} />
              Local: ONLINE
            </button>
          )}
        </div>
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
              <Radar size={14} /> {scanning ? 'กำลังดึงข้อมูล...' : 'สแกนหาไฟล์สื่อ'}
            </button>
            {scanUrl.trim() && (
              cloudDownloading && activeAbortRef.current ? (
                <button
                  onClick={() => activeAbortRef.current?.abort()}
                  className="studio-btn text-xs shrink-0 !border-red-500/50 !bg-red-500/20 !text-red-300 hover:!bg-red-500/35"
                  title="ยกเลิกการดาวน์โหลดบน Railway Cloud"
                >
                  ✕ ยกเลิกโหลด
                </button>
              ) : (
                <button
                  onClick={() =>
                    getRailwayMediaApiUrl()
                      ? void downloadViaRailwayCloud(scanUrl.trim(), 'mp4', '1080', 'Cloud_Video')
                      : compOnline
                        ? void sendToCompanion(scanUrl.trim())
                        : notify('ยังไม่ได้ตั้งค่า Railway Cloud API และไม่ได้เปิด Local Engine', 'warning')
                  }
                  disabled={cloudDownloading}
                  className="studio-btn text-xs shrink-0 !border-emerald-500/40 !text-emerald-300 disabled:opacity-40"
                  title="ดาวน์โหลดวิดีโอ 1080p ลงเครื่องทันทีผ่าน Railway Cloud"
                >
                  {cloudDownloading ? <Loader2 size={14} className="animate-spin" /> : <CloudDownload size={14} />}
                  {cloudDownloading ? 'กำลังโหลด...' : 'โหลดด่วน (Cloud)'}
                </button>
              )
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
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* 1. LITE */}
            <div className="studio-elevated p-3.5 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-cyan-400">LITE</div>
                  <span className="text-[10px] font-mono-code px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    มือถือ + คอม
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  สแกนสื่อ/HLS/โซเชียลแล้วส่งกลับมาโหลดในหน้านี้ทันที ไม่ติด CSP
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  ref={liteBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify('ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์กหรือโฟลเดอร์มือถือได้เลยครับ', 'info');
                  }}
                  title="ลากไปวางที่บุ๊กมาร์ก (ซิงค์ลงมือถือได้)"
                  className="studio-btn studio-btn-primary text-xs flex-1 justify-center"
                >
                  <Bookmark size={13} /> Kirito Pull (LITE)
                </a>
                <button
                  onClick={() => {
                    void copyToClipboard(bookmarkletLiteCode, 'คัดลอกโค้ด LITE แล้ว');
                  }}
                  className="studio-btn text-xs !px-2.5"
                  title="คัดลอกโค้ดสำหรับวางบนมือถือ"
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>

            {/* 2. FULL (Chrome + Mobile) */}
            <div className="studio-elevated p-3.5 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-emerald-400">FULL</div>
                  <span className="text-[10px] font-mono-code px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    Chrome มือถือ + คอม
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  Overlay ครอบหน้าเว็บ กรองขนาด/โฆษณา เลือกหลายไฟล์ ซิงค์ลง Chrome มือถือได้ ไม่ติด CSP
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  ref={compactBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify(
                      compactReady
                        ? 'ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์กหรือโฟลเดอร์มือถือได้เลยครับ'
                        : 'กำลังเตรียมโค้ด...',
                      'info'
                    );
                  }}
                  title="ลากไปวางที่บุ๊กมาร์ก (~7.7 KB ซิงค์ลง Chrome มือถือได้ ไม่ติด CSP)"
                  className="studio-btn text-xs flex-1 justify-center !border-emerald-500/40 !bg-emerald-500/15 !text-emerald-300"
                >
                  <Bookmark size={13} /> {compactReady ? 'Kirito Pull (FULL)' : 'กำลังโหลด...'}
                </a>
                <button
                  disabled={!compactReady}
                  onClick={() => {
                    if (!compactReady || !compactFullCode) return;
                    void copyToClipboard(compactFullCode, 'คัดลอกโค้ด FULL แล้ว');
                  }}
                  className="studio-btn text-xs !px-2.5 disabled:opacity-50"
                  title="คัดลอกโค้ดสำหรับวางบนมือถือ"
                >
                  <Copy size={13} />
                </button>
              </div>
            </div>

            {/* 3. PRO (PC + Userscript) */}
            <div className="studio-elevated p-3.5 flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-red-400">PRO</div>
                  <span className="text-[10px] font-mono-code px-2 py-0.5 rounded bg-red-500/15 text-red-300 border border-red-500/30">
                    คอม • ฟีเจอร์เต็ม
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  รุ่นเต็มเฉพาะแถบบุ๊กมาร์ก PC (รวมเลเยอร์/โหลดลงโฟลเดอร์) หรือลงผ่าน Userscript
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  ref={fullBookmarkRef}
                  onClick={(e) => {
                    e.preventDefault();
                    notify(
                      standaloneReady
                        ? 'ลากปุ่มนี้ไปวางที่แถบบุ๊กมาร์กบนคอมได้เลยครับ'
                        : 'กำลังเตรียมโค้ด PRO...',
                      'info'
                    );
                  }}
                  title="ลากไปวางที่แถบบุ๊กมาร์กบนคอมเท่านั้น (95 KB ไม่ติด CSP)"
                  className="studio-btn text-xs flex-1 justify-center !border-red-500/40 !text-red-300"
                >
                  <Bookmark size={13} /> {standaloneReady ? 'Kirito Pull (PRO)' : 'กำลังโหลด...'}
                </a>
                <a
                  href={`${baseFolder}kiritopull.user.js`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="studio-btn text-xs !px-2.5 !border-zinc-500/40 !text-zinc-300"
                  title="ติดตั้ง Userscript (Tampermonkey / Violentmonkey)"
                >
                  <ExternalLink size={13} />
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
                onChange={(v) => {
                  setFilterKind(v);
                  setExtFilter('all');
                }}
                compact
                options={[
                  { id: 'all', label: `ทั้งหมด${kindCounts.all ? ` (${kindCounts.all})` : ''}`, accent: '#ef4444' },
                  { id: 'image', label: `รูปภาพ${kindCounts.image ? ` (${kindCounts.image})` : ''}`, accent: '#06b6d4' },
                  { id: 'video', label: `วิดีโอ${kindCounts.video ? ` (${kindCounts.video})` : ''}`, accent: '#f97316' },
                  { id: 'audio', label: `เสียง${kindCounts.audio ? ` (${kindCounts.audio})` : ''}`, accent: '#a855f7' },
                  { id: 'file', label: `ไฟล์${kindCounts.file ? ` (${kindCounts.file})` : ''}`, accent: '#10b981' },
                ]}
              />

              {availableExts.length > 1 && (
                <div className="flex items-center gap-1 flex-wrap">
                  {(['all', ...availableExts] as string[]).map((ext) => (
                    <button
                      key={ext}
                      onClick={() => setExtFilter(ext)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono-code uppercase border transition ${
                        extFilter === ext
                          ? 'bg-teal-500/20 border-teal-400/60 text-teal-300 font-semibold'
                          : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-white'
                      }`}
                    >
                      {ext === 'all' ? 'ทุกสกุล' : ext}
                    </button>
                  ))}
                </div>
              )}

              {(filterKind === 'all' || filterKind === 'image') && (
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
              )}

              {items.length > 0 && (
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="กรองชื่อ/ลิงก์ (เช่น -banner)"
                  className="studio-input !py-1 !px-2.5 text-xs w-44 sm:w-52"
                />
              )}

              {overlayInfo.overlayByBase.size > 0 && (
                <label
                  className="flex items-center gap-1.5 text-xs text-cyan-300 font-medium cursor-pointer pl-1"
                  title="รวมภาพหลัก + เลเยอร์คำแปลซ้อนกันเป็นภาพเดียวทั้งตอนดูและตอนโหลด/ZIP (เอาติ๊กออกเพื่อแยกไฟล์)"
                >
                  <input
                    type="checkbox"
                    checked={mergeLayers}
                    onChange={(e) => setMergeLayers(e.target.checked)}
                    className="accent-cyan-400"
                  />
                  รวมภาพซ้อน ({overlayInfo.overlayByBase.size} คู่)
                </label>
              )}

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
                  void copyToClipboard(
                    selectedItems.map((i) => i.url).join('\n'),
                    `คัดลอก ${selectedItems.length} ลิงก์แล้ว`
                  );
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
              {compOnline && (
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
              )}
              <button
                onClick={downloadAllIndividually}
                disabled={!selectedItems.length}
                className="studio-btn !py-1.5 text-xs !border-emerald-500/40 !text-emerald-300"
                title="ดาวน์โหลดทีละไฟล์ลงเครื่องโดยตรง (ไม่ต้องแตก ZIP)"
              >
                <Download size={13} /> โหลดทั้งหมด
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

      {/* Cloud API Warning Banner (e.g. Age-restricted IG Reel, Login-gated FB) */}
      {apiWarning && (
        <div className="studio-panel p-3.5 border-l-4 border-l-amber-400 bg-amber-500/10 text-amber-200 text-xs flex items-start justify-between gap-3">
          <span>⚠️ {apiWarning}</span>
          <button
            onClick={() => setApiWarning(null)}
            className="text-amber-300/70 hover:text-amber-100 shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Railway Cloud Error Banner (auto-hidden when fallback succeeds) */}
      {railwayError && !emergencyFallback && (
        <div className="studio-panel p-3.5 border-l-4 border-l-red-500 bg-red-500/10 text-red-200 text-xs flex items-start justify-between gap-3">
          <span>❌ {railwayError}</span>
          <button
            onClick={() => setRailwayError(null)}
            className="text-red-300/70 hover:text-red-100 shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* Emergency 1-Tap Fallback Shortcut (shown only when Cloud + Fallback fail on YouTube / Instagram) */}
      {emergencyFallback && (
        <div className="studio-panel p-3.5 border-l-4 border-l-rose-400 bg-rose-500/10 text-rose-100 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="font-semibold text-rose-200">
              ทางลัดสำรองฉุกเฉิน ({emergencyFallback.platform === 'youtube' ? 'YouTube' : 'Instagram'})
            </div>
            <div className="text-rose-200/85 break-words">{emergencyFallback.reason}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => void openEmergencyFallback(emergencyFallback.platform, emergencyFallback.url)}
              className="studio-btn text-xs !border-rose-400/60 !bg-rose-500/25 !text-white hover:!bg-rose-500/40"
            >
              <ExternalLink size={13} />
              {emergencyFallback.platform === 'youtube'
                ? 'คัดลอกลิงก์ + เปิดใน SaveFrom'
                : 'คัดลอกลิงก์ + เปิดใน SaveClip'}
            </button>
            <button
              onClick={() => {
                setEmergencyFallback(null);
                setRailwayError(null);
              }}
              className="text-rose-300/70 hover:text-rose-100 px-1"
              title="ปิดแถบนี้"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Railway Cloud Media Info & Quality Selector Card */}
      {cloudMediaInfo && (
        <div className="studio-panel p-4 border-l-4 border-l-emerald-400 space-y-4">
          <div className="flex flex-col sm:flex-row gap-4">
            {cloudMediaInfo.thumbnail && (
              <div className="relative w-full sm:w-56 h-36 rounded-lg overflow-hidden bg-black/60 shrink-0">
                <img
                  src={cloudMediaInfo.thumbnail}
                  alt={cloudMediaInfo.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                {cloudMediaInfo.duration_string && (
                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-mono-code text-white">
                    {cloudMediaInfo.duration_string}
                  </span>
                )}
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono-code uppercase">
                      {cloudMediaInfo.platform}
                    </span>
                    {cloudMediaInfo.uploader && (
                      <span className="text-xs text-[var(--text-muted)] truncate">
                        {cloudMediaInfo.uploader}
                      </span>
                    )}
                  </div>
                  <h2 className="text-sm font-semibold text-white line-clamp-2">
                    {cloudMediaInfo.title}
                  </h2>
                </div>
                <button
                  onClick={() => setCloudMediaInfo(null)}
                  className="text-xs text-[var(--text-muted)] hover:text-white shrink-0"
                  title="ปิดการ์ดนี้"
                >
                  ✕
                </button>
              </div>

              {/* Quality / Format Selector Pills */}
              <div className="space-y-1.5">
                <div className="text-[11px] text-[var(--text-secondary)]">เลือกความละเอียด / รูปแบบที่ต้องการดาวน์โหลด:</div>
                <div className="flex flex-wrap gap-1.5">
                  {cloudMediaInfo.formats.map((fmt, idx) => {
                    const active = idx === selectedCloudFormatIdx;
                    return (
                      <button
                        key={`${fmt.mode}-${fmt.quality}-${idx}`}
                        onClick={() => setSelectedCloudFormatIdx(idx)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs border transition flex items-center gap-1.5 ${
                          active
                            ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200 font-semibold'
                            : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white'
                        }`}
                      >
                        {fmt.mode === 'mp3' ? <Music size={12} /> : <Play size={12} />}
                        <span>{fmt.label}</span>
                        {fmt.filesize_mb ? (
                          <span className="text-[10px] opacity-75 font-mono-code">~{fmt.filesize_mb} MB</span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  disabled={cloudDownloading}
                  onClick={() => {
                    const fmt = cloudMediaInfo.formats[selectedCloudFormatIdx] || cloudMediaInfo.formats[0];
                    void downloadViaRailwayCloud(
                      cloudMediaInfo.url,
                      fmt?.mode || 'mp4',
                      fmt?.quality || '1080',
                      cloudMediaInfo.title
                    );
                  }}
                  className="studio-btn studio-btn-primary text-xs disabled:opacity-40"
                >
                  {cloudDownloading ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Download size={14} />
                  )}
                  {cloudDownloading ? 'กำลังดาวน์โหลดลงเครื่อง...' : 'ดาวน์โหลดลงเครื่องทันที'}
                </button>

                {cloudDownloading && activeAbortRef.current && (
                  <button
                    onClick={() => activeAbortRef.current?.abort()}
                    className="studio-btn text-xs !border-red-500/50 !bg-red-500/20 !text-red-300 hover:!bg-red-500/35"
                    title="ยกเลิกการดาวน์โหลดบน Railway Cloud"
                  >
                    ✕ ยกเลิก
                  </button>
                )}

                <button
                  disabled={dispatchingActions}
                  onClick={() => {
                    const fmt = cloudMediaInfo.formats[selectedCloudFormatIdx] || cloudMediaInfo.formats[0];
                    void triggerGithubActionsFallback(
                      cloudMediaInfo.url,
                      fmt?.mode || 'mp4',
                      fmt?.quality || 'best'
                    );
                  }}
                  className={`studio-btn text-xs ${
                    cloudMediaInfo.recommend_actions
                      ? '!border-amber-400/60 !bg-amber-500/15 !text-amber-200'
                      : '!border-cyan-500/40 !text-cyan-300'
                  }`}
                  title="ตัวสำรองสำหรับคลิปยาว 30 นาทีขึ้นไป หรือไฟล์ 4K ขนาดใหญ่ (รันบน GitHub Actions แล้วเซฟเข้า Google Drive)"
                >
                  {dispatchingActions ? <Loader2 size={13} className="animate-spin" /> : <ExternalLink size={13} />}
                  {cloudMediaInfo.recommend_actions
                    ? 'แนะนำ: โหลดผ่าน GitHub Actions (คลิปยาว / 4K)'
                    : 'ส่งเข้า GitHub Actions (คลิปยาว / 4K)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Media Gallery */}
      <div className="studio-panel p-4 min-h-[340px]">
        {visibleItems.length === 0 ? (
          <div className="h-[280px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center">
            <CloudDownload size={38} className="mb-3 opacity-30" />
            <p className="text-sm font-medium text-[var(--text-secondary)]">
              {cloudMediaInfo ? 'พร้อมดาวน์โหลดจากการ์ดด้านบนแล้ว' : 'ยังไม่มีรายการสื่อ'}
            </p>
            <p className="text-xs mt-1">
              {cloudMediaInfo
                ? 'เลือกความละเอียดแล้วกดปุ่ม "ดาวน์โหลดลงเครื่องทันที" ด้านบนได้เลยครับ'
                : 'วาง URL วิดีโอ/สื่อ, โค้ด HTML หรือใช้ Kirito Pull ด้านบนเพื่อเริ่มสแกน'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {visibleItems.map((item, idx) => {
              const overlayUrl = mergeLayers && item.kind === 'image' ? overlayInfo.overlayByBase.get(item.url) : undefined;
              const imgRef = item.referer || scanUrl || manualBase;
              const proxiedSrc = item.isBase64 ? item.url : buildCloudProxyUrl(item.url, false, '', imgRef);
              const proxiedOverlay = overlayUrl ? buildCloudProxyUrl(overlayUrl, false, '', imgRef) : undefined;
              return (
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
                      const playable = visibleItems.filter(
                        (v): v is MediaItem & { kind: 'image' | 'video' | 'audio' } => v.kind !== 'file'
                      );
                      const extractYt = (raw?: string) => {
                        if (!raw) return null;
                        const m =
                          raw.match(/[?&]v=([A-Za-z0-9_-]{11})/) ||
                          raw.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) ||
                          raw.match(/youtube\.com\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/i);
                        return m ? { id: m[1], isShorts: /youtube\.com\/shorts\//i.test(raw) } : null;
                      };
                      const slides = playable.map((v) => {
                        const ov = mergeLayers && v.kind === 'image' ? overlayInfo.overlayByBase.get(v.url) : undefined;
                        const r = v.referer || scanUrl || manualBase;
                        const yt = v.kind === 'video' ? extractYt(r) : null;
                        return {
                          url: v.kind === 'image' ? (v.isBase64 ? v.url : buildCloudProxyUrl(v.url, false, '', r)) : v.url,
                          overlayUrl: ov ? buildCloudProxyUrl(ov, false, '', r) : undefined,
                          fallbackUrl:
                            (v.kind === 'video' || v.kind === 'audio') && !v.isBase64
                              ? buildCloudProxyUrl(v.url, false, '', r)
                              : undefined,
                          youtubeId: yt?.id,
                          isYouTubeShorts: yt?.isShorts,
                          title: v.title || v.url,
                          kind: v.kind,
                        };
                      });
                      const startIdx = Math.max(0, playable.findIndex((v) => v.id === item.id));
                      const activeYt = item.kind === 'video' ? extractYt(imgRef) : null;
                      const active = slides[startIdx] || {
                        url: item.kind === 'image' ? proxiedSrc : item.url,
                        overlayUrl: proxiedOverlay,
                        fallbackUrl:
                          (item.kind === 'video' || item.kind === 'audio') && !item.isBase64
                            ? buildCloudProxyUrl(item.url, false, '', imgRef)
                            : undefined,
                        youtubeId: activeYt?.id,
                        isYouTubeShorts: activeYt?.isShorts,
                        title: item.title || item.url,
                        kind: item.kind,
                      };
                      setLightbox({ ...active, items: slides, index: startIdx });
                    }
                  }}
                >
                  {item.kind === 'image' ? (
                    <div className="relative w-full h-full flex items-center justify-center">
                      <img
                        src={proxiedSrc}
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
                      {proxiedOverlay && (
                        <img
                          src={proxiedOverlay}
                          alt=""
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          className="absolute inset-0 w-full h-full object-contain pointer-events-none rounded"
                        />
                      )}
                    </div>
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
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20 flex flex-col items-center justify-center gap-1">
                        <div
                          className={`w-10 h-10 rounded-full bg-black/65 border border-white/25 flex items-center justify-center shadow-lg backdrop-blur-xs ${
                            item.kind === 'audio' ? 'text-amber-400' : 'text-red-400'
                          }`}
                        >
                          {item.kind === 'audio' ? <Music size={18} /> : <Play size={18} />}
                        </div>
                        {item.kind === 'audio' && (
                          <span className="px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-medium text-amber-300 border border-amber-400/30">
                            เสียงเท่านั้น
                          </span>
                        )}
                      </div>
                    </div>
                  ) : item.kind === 'video' && ['mp4', 'webm', 'mov', 'm4v'].includes(item.ext) ? (
                    <div className="relative w-full h-full bg-black flex items-center justify-center">
                      <video
                        src={`${item.url.split('#')[0]}#t=0.1`}
                        muted
                        playsInline
                        preload="metadata"
                        onLoadedMetadata={(e) => {
                          const v = e.currentTarget;
                          if (v.videoWidth && (!item.width || item.width !== v.videoWidth)) {
                            setItems((prev) =>
                              prev.map((x) =>
                                x.id === item.id
                                  ? { ...x, width: v.videoWidth, height: v.videoHeight }
                                  : x
                              )
                            );
                          }
                        }}
                        onError={(e) => {
                          const v = e.currentTarget;
                          if (!v.dataset.proxied) {
                            v.dataset.proxied = '1';
                            v.src = `${buildCloudProxyUrl(item.url, false, '', imgRef)}#t=0.1`;
                          }
                        }}
                        className="w-full h-full object-contain"
                      />
                      <div className="absolute inset-0 bg-black/20 flex items-center justify-center pointer-events-none">
                        <div className="w-10 h-10 rounded-full bg-black/65 border border-white/25 flex items-center justify-center text-white shadow-lg">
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

                  <span
                    className={`absolute top-2 right-2 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded ${
                      proxiedOverlay ? 'bg-cyan-500/85 text-slate-950 font-bold' : 'bg-black/75 text-white'
                    }`}
                  >
                    {proxiedOverlay ? `รวมเลเยอร์ • ${item.ext}` : item.isBase64 ? `B64 ${item.ext}` : item.ext}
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
                      disabled={downloadingId === item.id || cloudDownloading}
                      className="studio-btn studio-btn-primary !py-1 !px-2 text-[10px] flex-1 disabled:opacity-40"
                      title="ดาวน์โหลดไฟล์นี้ทันที"
                    >
                      {downloadingId === item.id ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Download size={11} />
                      )}
                      {downloadingId === item.id ? 'กำลังโหลด...' : 'โหลด'}
                    </button>
                  )}

                  <button
                    onClick={() => {
                      const successMsg =
                        item.kind === 'video'
                          ? 'คัดลอกลิงก์วิดีโอแล้ว'
                          : item.kind === 'image'
                            ? 'คัดลอกลิงก์รูปภาพแล้ว'
                            : item.kind === 'audio'
                              ? 'คัดลอกลิงก์เสียงแล้ว'
                              : 'คัดลอกลิงก์ไฟล์แล้ว';
                      void copyToClipboard(item.url, successMsg);
                    }}
                    className="studio-btn !py-1 !px-2 text-[10px]"
                    title="คัดลอกลิงก์"
                  >
                    <Copy size={11} />
                  </button>

                  {item.kind === 'video' && compOnline ? (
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
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
