import React, { useEffect, useMemo, useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  Minimize2,
  Play,
  Square,
  Download,
  FolderOutput,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Eye,
  FileIcon,
  Film,
  ZoomIn,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SplitCompare } from '../../components/SplitCompare';
import { SendToMenu } from '../../components/SendToMenu';
import { formatBytes, getBaseName, loadImageFromBlob, todayStamp, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';

interface CmpItem {
  id: string;
  file: File;
  kind: 'image' | 'video' | 'other';
  origUrl?: string;
  outBlob?: Blob;
  outName?: string;
  outUrl?: string;
  status: 'idle' | 'working' | 'done' | 'error';
  progress?: number;
  statusMsg?: string;
}

type PresetId = 'max' | 'balanced' | 'high' | 'target';

function fmtSec(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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
    outMime === 'original' ? file.type || 'image/jpeg' : outMime === 'auto' ? 'image/webp' : outMime;
  const ext = mime.includes('webp') ? 'webp' : mime.includes('png') ? 'png' : 'jpg';

  const encode = (q: number) =>
    new Promise<Blob>((res) => c.toBlob((b) => res(b || file), mime, q));

  if (targetKb && targetKb > 0) {
    let lo = 0.1;
    let hi = 0.95;
    let best = await encode(0.6);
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

  const blob = await encode(qualityPct / 100);
  return { blob, ext };
}

/**
 * Rock-solid browser video compressor:
 * - Mounts hidden <video> offscreen in DOM so Chrome never freezes frame decoding
 * - Captures audio tracks if available
 * - Emits live progress (% + mm:ss / mm:ss)
 * - Detects unsupported codecs / stalls within 10s so it NEVER hangs infinitely
 * - Supports AbortSignal cancellation
 */
async function compressVideoBlob(
  file: File,
  maxH: number,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('เบราว์เซอร์นี้ไม่รองรับ MediaRecorder สำหรับบีบอัดวิดีโอ');
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.src = url;
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = true; // Required for reliable autoplay without user-gesture block
    video.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;width:2px;height:2px;opacity:0.001;pointer-events:none;';
    document.body.appendChild(video);

    let drawTimer: number | null = null;
    let stallTimer: number | null = null;
    let metaTimer: number | null = null;
    let rec: MediaRecorder | null = null;
    let settled = false;

    const cleanup = () => {
      if (drawTimer !== null) window.clearInterval(drawTimer);
      if (stallTimer !== null) window.clearInterval(stallTimer);
      if (metaTimer !== null) window.clearTimeout(metaTimer);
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
      try {
        if (rec && rec.state !== 'inactive') rec.stop();
      } catch {
        // ignore
      }
      cleanup();
      reject(new Error(reason));
    };

    const onAbort = () => fail('ยกเลิกการบีบอัดโดยผู้ใช้');
    signal.addEventListener('abort', onAbort, { once: true });

    // Metadata timeout (12s) — prevents spinning forever on HEVC/H.265 or corrupt files
    metaTimer = window.setTimeout(() => {
      fail('โหลดข้อมูลวิดีโอไม่สำเร็จ (เบราว์เซอร์อาจไม่รองรับโคเดก เช่น H.265/HEVC หรือ MKV)');
    }, 12000);

    video.onerror = () => {
      fail('ไม่สามารถเล่นไฟล์วิดีโอนี้ได้ (โคเดกไม่รองรับในเบราว์เซอร์ เช่น H.265/HEVC)');
    };

    video.onloadedmetadata = async () => {
      if (metaTimer !== null) {
        window.clearTimeout(metaTimer);
        metaTimer = null;
      }

      const duration = video.duration;
      let w = video.videoWidth;
      let h = video.videoHeight;

      if (!w || !h) {
        fail('ไม่พบภาพวิดีโอในไฟล์นี้ (อาจเป็นโคเดกที่เบราว์เซอร์ไม่รองรับ)');
        return;
      }

      if (maxH > 0 && h > maxH) {
        w = Math.round((w * maxH) / h);
        h = maxH;
      }
      // Ensure even dimensions for video encoders
      w = Math.max(2, w - (w % 2));
      h = Math.max(2, h - (h % 2));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        fail('ไม่สามารถสร้าง Canvas สำหรับวิดีโอได้');
        return;
      }

      const stream = canvas.captureStream(30);

      // Try to include audio track from source video
      try {
        const cap = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
        if (cap) {
          cap.getAudioTracks().forEach((track) => stream.addTrack(track));
        }
      } catch {
        // Audio capture optional
      }

      const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

      try {
        rec = new MediaRecorder(
          stream,
          mimeType ? { mimeType, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate }
        );
      } catch {
        fail('MediaRecorder ไม่สามารถเริ่มบันทึกวิดีโอได้');
        return;
      }

      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      rec.onerror = () => fail('เกิดข้อผิดพลาดระหว่างเข้ารหัสวิดีโอ');

      rec.onstop = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        cleanup();
        if (!chunks.length) {
          reject(new Error('ไม่ได้รับข้อมูลวิดีโอหลังการบีบอัด'));
          return;
        }
        resolve(new Blob(chunks, { type: 'video/webm' }));
      };

      // Stall detector: if currentTime doesn't move for 10s, abort with clear message
      let lastTime = -1;
      let stalledSeconds = 0;
      stallTimer = window.setInterval(() => {
        if (video.ended) return;
        if (Math.abs(video.currentTime - lastTime) < 0.05) {
          stalledSeconds += 1;
          if (stalledSeconds >= 10) {
            fail('วิดีโอค้างระหว่างถอดรหัส (โคเดกไม่รองรับหรือไฟล์เสียหาย)');
          }
        } else {
          lastTime = video.currentTime;
          stalledSeconds = 0;
        }
      }, 1000);

      // Draw at ~30fps using setInterval so switching tabs doesn't completely freeze rAF
      drawTimer = window.setInterval(() => {
        if (video.paused || video.ended) return;
        ctx.drawImage(video, 0, 0, w, h);
        const pct =
          duration && isFinite(duration) && duration > 0
            ? Math.min(99, Math.round((video.currentTime / duration) * 100))
            : 50;
        onProgress(pct, `${fmtSec(video.currentTime)} / ${fmtSec(duration)} (${w}×${h})`);
      }, 33);

      video.onended = () => {
        onProgress(100, 'กำลังปิดไฟล์วิดีโอ...');
        if (rec && rec.state !== 'inactive') rec.stop();
      };

      try {
        rec.start(1000); // timeslice 1s ensures chunks flush steadily
        await video.play();
      } catch {
        fail('เบราว์เซอร์บล็อกการเล่นวิดีโอเพื่อบีบอัด กรุณาลองกดเริ่มใหม่อีกครั้ง');
      }
    };
  });
}

export const CompressorModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask, setLightbox } = useApp();

  const [items, setItems] = useState<CmpItem[]>([]);
  const [sortBy, setSortBy] = useState('import');
  const [compareId, setCompareId] = useState<string | null>(null);
  const [preset, setPreset] = useState<PresetId>('balanced');
  const [imgQuality, setImgQuality] = useState(75);
  const [imgResize, setImgResize] = useState('1');
  const [imgFormat, setImgFormat] = useState('auto');
  const [targetKb, setTargetKb] = useState(500);
  const [vidHeight, setVidHeight] = useState(720);
  const [vidBitrate, setVidBitrate] = useState(1200000);
  const [prefix, setPrefix] = useState('min_');
  const [busy, setBusy] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const addFiles = (files: File[]) => {
    const added: CmpItem[] = files.map((file) => {
      const kind = file.type.startsWith('image/')
        ? 'image'
        : file.type.startsWith('video/')
        ? 'video'
        : 'other';
      return {
        id: uid('cmp'),
        file,
        kind,
        origUrl: kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : undefined,
        status: 'idle',
      };
    });
    setItems((prev) => [...prev, ...added]);
    notify(`เพิ่ม ${added.length} ไฟล์เข้า Compressor Master`, 'info');
  };

  useEffect(() => {
    const incoming = consumeHandoff('compressor');
    if (incoming?.length) addFiles(incoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeHandoff]);

  const applySort = (mode: string) => {
    setSortBy(mode);
    setItems((prev) => {
      const copy = [...prev];
      if (mode === 'name_asc')
        copy.sort((a, b) =>
          a.file.name.localeCompare(b.file.name, 'th', { numeric: true, sensitivity: 'base' })
        );
      else if (mode === 'name_desc')
        copy.sort((a, b) =>
          b.file.name.localeCompare(a.file.name, 'th', { numeric: true, sensitivity: 'base' })
        );
      else if (mode === 'size_asc') copy.sort((a, b) => a.file.size - b.file.size);
      else if (mode === 'size_desc') copy.sort((a, b) => b.file.size - a.file.size);
      return copy;
    });
  };

  const applyPreset = (p: PresetId) => {
    setPreset(p);
    if (p === 'max') {
      setImgQuality(50);
      setImgResize('hd');
      setImgFormat('image/webp');
      setVidHeight(480);
      setVidBitrate(600000);
    } else if (p === 'balanced') {
      setImgQuality(75);
      setImgResize('1');
      setImgFormat('auto');
      setVidHeight(720);
      setVidBitrate(1200000);
    } else if (p === 'high') {
      setImgQuality(90);
      setImgResize('1');
      setImgFormat('original');
      setVidHeight(1080);
      setVidBitrate(2500000);
    }
  };

  const hasVideo = items.some((i) => i.kind === 'video');
  const doneItems = items.filter((i) => i.status === 'done' && i.outBlob && i.outName);

  const stats = useMemo(() => {
    const orig = doneItems.reduce((a, b) => a + b.file.size, 0);
    const out = doneItems.reduce((a, b) => a + (b.outBlob?.size || 0), 0);
    const saved = Math.max(0, orig - out);
    const pct = orig > 0 ? Math.round((saved / orig) * 100) : 0;
    return { orig, out, saved, pct };
  }, [doneItems]);

  const compareItem =
    items.find((i) => i.id === compareId) || doneItems.find((i) => i.kind === 'image') || null;

  const cancelAll = () => {
    abortRef.current?.abort();
    notify('กำลังยกเลิกงานบีบอัด...', 'warning');
  };

  const processAll = async () => {
    if (!items.length) return;
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    const taskId = startTask('กำลังบีบอัดไฟล์ทั้งหมด', 'compressor');

    let okCount = 0;
    let errCount = 0;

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
        progress: Math.round((i / items.length) * 100),
        detail: `${i + 1}/${items.length}: ${item.file.name}`,
      });

      try {
        let outBlob: Blob = item.file;
        let outName = `${prefix}${item.file.name}`;
        let doneNote = '';

        if (item.kind === 'image') {
          const res = await compressImageBlob(
            item.file,
            imgQuality,
            imgResize,
            imgFormat,
            preset === 'target' ? targetKb : undefined
          );
          outBlob = res.blob;
          outName = `${prefix}${getBaseName(item.file.name)}.${res.ext}`;
        } else if (item.kind === 'video') {
          outBlob = await compressVideoBlob(
            item.file,
            vidHeight,
            vidBitrate,
            controller.signal,
            (pct, msg) => {
              setItems((prev) =>
                prev.map((x) => (x.id === item.id ? { ...x, progress: pct, statusMsg: msg } : x))
              );
              const overall = Math.round(((i + pct / 100) / items.length) * 100);
              updateTask(taskId, { progress: overall, detail: `${item.file.name}: ${msg}` });
            }
          );
          outName = `${prefix}${getBaseName(item.file.name)}.webm`;
        } else {
          doneNote = 'พร้อมบีบอัดด้วย ZIP DEFLATE Level 9 ตอนดาวน์โหลด';
        }

        const outUrl =
          item.kind === 'image' || item.kind === 'video' ? URL.createObjectURL(outBlob) : undefined;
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
        const msg = (err as Error).message || 'บีบอัดไม่สำเร็จ';
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, status: 'error', statusMsg: msg } : x
          )
        );
      }
    }

    abortRef.current = null;
    if (controller.signal.aborted) {
      finishTask(taskId, 'error', 'ยกเลิกโดยผู้ใช้');
    } else if (errCount > 0 && okCount === 0) {
      finishTask(taskId, 'error', `ไม่สำเร็จ ${errCount} ไฟล์`);
      notify('บีบอัดไม่สำเร็จ — ตรวจสอบข้อความแจ้งเตือนในรายการ', 'error');
    } else {
      finishTask(taskId, 'done', `สำเร็จ ${okCount} ไฟล์${errCount ? ` (พลาด ${errCount})` : ''}`);
      notify(`บีบอัดเสร็จ ${okCount} ไฟล์`, 'success');
    }
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <Minimize2 size={20} className="text-teal-400" />
            Compressor Master
            <span className="text-xs font-normal text-[var(--text-muted)]">
              Media & Document Optimizer
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            บีบอัดรูปภาพ วิดีโอ และไฟล์ทั่วไป พร้อมสไลเดอร์เทียบชัด Before/After, โหมดกำหนดขนาด KB และตัวกันวิดีโอค้าง
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SendToMenu
            currentModule="compressor"
            getFiles={() =>
              doneItems.map((i) => new File([i.outBlob!], i.outName!, { type: i.outBlob!.type }))
            }
            disabled={!doneItems.length}
          />
          {supportsDirectoryPicker() && doneItems.length > 0 && (
            <button
              onClick={() =>
                exportToFolder(
                  doneItems.map((i) => ({ name: i.outName!, blob: i.outBlob! }))
                ).then(() => notify('บันทึกลงโฟลเดอร์แล้ว', 'success'))
              }
              className="studio-btn text-xs"
            >
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          {doneItems.length > 0 && (
            <button
              onClick={() =>
                exportAsZip(
                  doneItems.map((i) => ({ name: i.outName!, blob: i.outBlob! })),
                  `Compressed_${todayStamp()}.zip`,
                  9
                )
              }
              className="studio-btn studio-btn-primary text-xs"
            >
              <Download size={14} /> ดาวน์โหลด ZIP ({doneItems.length})
            </button>
          )}
        </div>
      </div>

      {/* Savings Banner */}
      {doneItems.length > 0 && (
        <div className="studio-panel p-4 flex flex-wrap items-center justify-between gap-4 border-l-4 border-l-teal-400">
          <div className="flex items-center gap-3">
            <CheckCircle2 size={22} className="text-teal-400 shrink-0" />
            <div>
              <div className="text-sm font-semibold">
                ประหยัดพื้นที่ไปได้ {formatBytes(stats.saved)} ({stats.pct}%)
              </div>
              <div className="text-xs font-mono-code text-[var(--text-muted)]">
                {formatBytes(stats.orig)} → {formatBytes(stats.out)} ({doneItems.length} ไฟล์)
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Settings */}
        <div className="lg:col-span-4 studio-panel p-4 space-y-4">
          <DropZone
            onFiles={addFiles}
            compact
            accentColor="#14b8a6"
            title="ลากรูปภาพ วิดีโอ หรือไฟล์ใดก็ได้"
            subtitle="JPG, PNG, WebP, MP4 (H.264), WebM, PDF, Docs"
          />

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

          {preset === 'target' ? (
            <div className="studio-elevated p-3 space-y-1.5">
              <label className="text-xs font-semibold text-teal-400">
                ขนาดภาพเป้าหมายสูงสุด (KB)
              </label>
              <input
                type="number"
                min={30}
                max={10000}
                value={targetKb}
                onChange={(e) => setTargetKb(Number(e.target.value) || 300)}
                className="studio-input font-mono-code"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                ระบบจะคำนวณระดับ Quality อัตโนมัติให้ไฟล์ไม่เกินขนาดที่กำหนด
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span>คุณภาพรูปภาพ</span>
                  <span className="font-mono-code text-teal-400">{imgQuality}%</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={imgQuality}
                  onChange={(e) => setImgQuality(Number(e.target.value))}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-[var(--text-muted)] block mb-1">ย่อขนาด</label>
                  <select
                    value={imgResize}
                    onChange={(e) => setImgResize(e.target.value)}
                    className="studio-input"
                  >
                    <option value="1">100% (เดิม)</option>
                    <option value="0.75">75%</option>
                    <option value="0.5">50%</option>
                    <option value="fhd">Full HD (1920px)</option>
                    <option value="hd">HD (1280px)</option>
                    <option value="web">Web (800px)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-[var(--text-muted)] block mb-1">สกุลเป้าหมาย</label>
                  <select
                    value={imgFormat}
                    onChange={(e) => setImgFormat(e.target.value)}
                    className="studio-input"
                  >
                    <option value="auto">Auto (WebP)</option>
                    <option value="image/webp">WebP</option>
                    <option value="image/jpeg">JPEG</option>
                    <option value="original">คงสกุลเดิม</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {hasVideo && (
            <div className="studio-elevated p-3 space-y-2 border-l-2 border-l-red-400">
              <div className="text-xs font-semibold text-red-400">ตั้งค่าบีบอัดวิดีโอ</div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={vidHeight}
                  onChange={(e) => setVidHeight(Number(e.target.value))}
                  className="studio-input text-xs"
                >
                  <option value={0}>ความละเอียดเดิม</option>
                  <option value={1080}>1080p</option>
                  <option value={720}>720p (แนะนำ)</option>
                  <option value={480}>480p</option>
                </select>
                <select
                  value={vidBitrate}
                  onChange={(e) => setVidBitrate(Number(e.target.value))}
                  className="studio-input text-xs"
                >
                  <option value={600000}>600 Kbps (เล็กสุด)</option>
                  <option value={1200000}>1.2 Mbps (สมดุล)</option>
                  <option value={2500000}>2.5 Mbps (ชัดสูง)</option>
                </select>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                * บีบอัดในเบราว์เซอร์จะใช้เวลาประมาณเท่าความยาวคลิป (แสดง % สดตลอดเวลาและกดยกเลิกได้)
              </p>
            </div>
          )}

          <div>
            <label className="text-[11px] text-[var(--text-muted)] block mb-1">คำนำหน้าชื่อไฟล์</label>
            <input
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="min_"
              className="studio-input"
            />
          </div>

          <div className="flex gap-2">
            <button
              onClick={processAll}
              disabled={!items.length || busy}
              className="studio-btn studio-btn-primary flex-1 py-2.5 text-xs"
            >
              <Play size={14} /> {busy ? 'กำลังบีบอัด...' : `เริ่มบีบอัดทั้งหมด (${items.length})`}
            </button>
            {busy && (
              <button
                onClick={cancelAll}
                className="studio-btn !border-red-500/50 !text-red-400 py-2.5 px-3 text-xs"
              >
                <Square size={13} /> หยุด
              </button>
            )}
          </div>
        </div>

        {/* Right: Split-Compare + Queue */}
        <div className="lg:col-span-8 space-y-4">
          {compareItem?.origUrl && compareItem?.outUrl && compareItem.kind === 'image' && (
            <div className="studio-panel p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5">
                  <Eye size={14} className="text-teal-400" />
                  เปรียบเทียบความคมชัด: {compareItem.file.name}
                </span>
                <span className="font-mono-code text-teal-400">
                  {formatBytes(compareItem.file.size)} → {formatBytes(compareItem.outBlob?.size || 0)}
                </span>
              </div>
              <SplitCompare
                beforeUrl={compareItem.origUrl}
                afterUrl={compareItem.outUrl}
                beforeLabel={`ต้นฉบับ (${formatBytes(compareItem.file.size)})`}
                afterLabel={`บีบอัดแล้ว (${formatBytes(compareItem.outBlob?.size || 0)})`}
              />
            </div>
          )}

          <div className="studio-panel overflow-hidden min-h-[360px]">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">คิวไฟล์ ({items.length})</span>
              <div className="flex items-center gap-2">
                {items.length > 1 && (
                  <select
                    value={sortBy}
                    onChange={(e) => applySort(e.target.value)}
                    className="studio-input !w-auto !py-1 text-xs"
                  >
                    <option value="import">เรียงตามที่นำเข้า</option>
                    <option value="name_asc">ชื่อ A → Z</option>
                    <option value="name_desc">ชื่อ Z → A</option>
                    <option value="size_desc">ขนาด ใหญ่ → เล็ก</option>
                    <option value="size_asc">ขนาด เล็ก → ใหญ่</option>
                  </select>
                )}
                {items.length > 0 && (
                  <button
                    onClick={() => {
                      setItems([]);
                      setCompareId(null);
                    }}
                    className="studio-btn !py-1 !px-2.5 text-xs hover:!text-red-400"
                  >
                    <Trash2 size={13} /> ล้าง
                  </button>
                )}
              </div>
            </div>

            <div className="p-4 space-y-2">
              {items.length === 0 ? (
                <div className="h-[280px] flex flex-col items-center justify-center text-[var(--text-muted)] text-center">
                  <Minimize2 size={36} className="mb-3 opacity-30" />
                  <p className="text-sm font-medium text-[var(--text-secondary)]">
                    ยังไม่มีไฟล์ในคิวบีบอัด
                  </p>
                  <p className="text-xs mt-1">
                    เมื่อบีบอัดรูปเสร็จ สามารถลากเส้นเปรียบเทียบความคมชัด Before/After ได้ทันที
                  </p>
                </div>
              ) : (
                items.map((item) => {
                  const pct =
                    item.outBlob && item.file.size > 0
                      ? Math.round(((item.file.size - item.outBlob.size) / item.file.size) * 100)
                      : 0;
                  return (
                    <div key={item.id} className="studio-elevated p-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {item.kind === 'image' && item.origUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  url: item.outUrl || item.origUrl!,
                                  title: item.file.name,
                                  kind: 'image',
                                })
                              }
                              className="relative group w-11 h-11 rounded-lg overflow-hidden shrink-0 cursor-zoom-in border border-[var(--border-subtle)]"
                            >
                              <img src={item.origUrl} alt="" className="w-full h-full object-cover" />
                              <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
                                <ZoomIn size={14} />
                              </span>
                            </button>
                          ) : item.kind === 'video' && item.origUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLightbox({
                                  url: item.outUrl || item.origUrl!,
                                  title: item.file.name,
                                  kind: 'video',
                                })
                              }
                              title="คลิกเพื่อเล่นวิดีโอ"
                              className="w-11 h-11 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Film size={18} />
                            </button>
                          ) : (
                            <div className="w-11 h-11 rounded-lg bg-[var(--bg-hover)] flex items-center justify-center shrink-0">
                              <FileIcon size={18} />
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate">{item.file.name}</div>
                            <div className="text-[11px] font-mono-code text-[var(--text-muted)]">
                              {formatBytes(item.file.size)}
                              {item.outBlob && item.status === 'done' && (
                                <>
                                  {' → '}
                                  <span className="text-teal-400 font-semibold">
                                    {formatBytes(item.outBlob.size)} ({pct >= 0 ? `-${pct}%` : `+${Math.abs(pct)}%`})
                                  </span>
                                </>
                              )}
                            </div>
                            {item.status === 'error' && item.statusMsg && (
                              <div className="text-[11px] text-red-400 flex items-center gap-1 mt-0.5">
                                <AlertCircle size={12} className="shrink-0" />
                                <span className="truncate">{item.statusMsg}</span>
                              </div>
                            )}
                            {item.status === 'done' && item.statusMsg && (
                              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                {item.statusMsg}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.kind === 'image' && item.outUrl && (
                            <button
                              onClick={() => setCompareId(item.id)}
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
                            onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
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
