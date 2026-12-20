export interface VideoCompressResult {
  blob: Blob;
  ext: 'mp4' | 'webm';
}

export type VideoConvertFormat = 'mp4' | 'webm' | 'mov' | 'mkv' | 'gif' | 'mp3' | 'wav';
export type AudioConvertFormat = 'mp3' | 'wav' | 'm4a' | 'ogg';
export type MediaConvertFormat = VideoConvertFormat | AudioConvertFormat;

const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|3gp|ts|mts|m2ts|ogv)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|flac|ogg|opus|wma)$/i;

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || VIDEO_EXT_RE.test(file.name);
}

export function isAudioFile(file: File): boolean {
  return file.type.startsWith('audio/') || AUDIO_EXT_RE.test(file.name);
}

function fmtSec(sec: number): string {
  if (!isFinite(sec) || sec < 0) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return h > 0
    ? `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`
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

function compressWithMediaRecorder(
  file: File,
  maxH: number,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<VideoCompressResult> {
  if (typeof MediaRecorder === 'undefined') {
    return Promise.reject(new Error('FALLBACK_FFMPEG'));
  }

  const mimeType = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4;codecs=avc1',
    'video/mp4',
  ].find((m) => MediaRecorder.isTypeSupported(m));

  if (!mimeType) {
    return Promise.reject(new Error('FALLBACK_FFMPEG'));
  }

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

    let drawTimer: number | null = null;
    let stallTimer: number | null = null;
    let metaTimer: number | null = null;
    let rec: MediaRecorder | null = null;
    let audioCtx: AudioContext | null = null;
    let lastPct = 3;
    let settled = false;

    const cleanup = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (drawTimer !== null) window.clearInterval(drawTimer);
      if (stallTimer !== null) window.clearInterval(stallTimer);
      if (metaTimer !== null) window.clearTimeout(metaTimer);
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
          onProgress(lastPct, 'หยุดพักชั่วคราว (สลับหน้าจอ/ล็อกจอ) — กลับมาหน้านี้เพื่อทำต่อ');
        } catch {
          // ignore
        }
      } else {
        try {
          if (rec && rec.state === 'paused') rec.resume();
          if (video.paused && !video.ended) {
            onProgress(lastPct, 'กำลังบีบอัดวิดีโอต่อ...');
            void video.play().catch(() => {
              fail('FALLBACK_FFMPEG:เบราว์เซอร์บล็อกการเล่นต่อหลังสลับหน้าจอ');
            });
          }
        } catch {
          // ignore
        }
      }
    };

    const onAbort = () => fail('USER_ABORT');
    signal.addEventListener('abort', onAbort, { once: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    metaTimer = window.setTimeout(
      () => fail('FALLBACK_FFMPEG:โหลดข้อมูลวิดีโอเกินเวลา'),
      15000
    );
    video.onerror = () => fail('FALLBACK_FFMPEG:เบราว์เซอร์เล่นไฟล์ต้นฉบับนี้ไม่ได้โดยตรง');

    video.onloadedmetadata = async () => {
      if (metaTimer !== null) {
        window.clearTimeout(metaTimer);
        metaTimer = null;
      }
      const duration = video.duration;
      let w = video.videoWidth;
      let h = video.videoHeight;
      if (!w || !h) {
        fail('FALLBACK_FFMPEG:ไม่พบขนาดภาพของวิดีโอ');
        return;
      }
      const shortSide = Math.min(w, h);
      const needsResize = maxH > 0 && shortSide > maxH;
      if (needsResize) {
        const scale = maxH / shortSide;
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      w = Math.max(2, w - (w % 2));
      h = Math.max(2, h - (h % 2));

      let stream: MediaStream | null = null;
      let ctx: CanvasRenderingContext2D | null = null;
      const vidWithCap = video as HTMLVideoElement & { captureStream?: () => MediaStream };

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      ctx = canvas.getContext('2d');
      if (!ctx || typeof canvas.captureStream !== 'function') {
        fail('FALLBACK_FFMPEG:เบราว์เซอร์ไม่รองรับ canvas.captureStream');
        return;
      }
      stream = canvas.captureStream(30);

      // Route audio silently via Web Audio API so compressed MP4 preserves audio without speaker playback
      let audioAttached = false;
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          audioCtx = new AudioCtx();
          const source = audioCtx.createMediaElementSource(video);
          const dest = audioCtx.createMediaStreamDestination();
          source.connect(dest);
          dest.stream.getAudioTracks().forEach((track) => stream!.addTrack(track));
          audioAttached = true;
        }
      } catch {
        // fallback below
      }
      if (!audioAttached) {
        video.muted = true;
        try {
          const cap = vidWithCap.captureStream?.();
          if (cap) cap.getAudioTracks().forEach((track) => stream!.addTrack(track));
        } catch {
          // optional audio
        }
      }

      try {
        rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
      } catch {
        fail(`FALLBACK_FFMPEG:เบราว์เซอร์ไม่รองรับการบันทึกความละเอียด ${w}×${h}`);
        return;
      }

      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      rec.onerror = () => fail('FALLBACK_FFMPEG:เกิดข้อผิดพลาดขณะบันทึกวิดีโอ');
      rec.onstop = () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        cleanup();
        if (!chunks.length) {
          reject(new Error('FALLBACK_FFMPEG:ไม่ได้รับข้อมูลวิดีโอจากตัวบันทึก'));
          return;
        }
        resolve({ blob: new Blob(chunks, { type: 'video/mp4' }), ext: 'mp4' });
      };

      let lastTime = -1;
      let stalledSeconds = 0;
      let encodeStartMs = 0;
      stallTimer = window.setInterval(() => {
        if (video.ended || document.visibilityState === 'hidden' || video.paused) return;
        if (Math.abs(video.currentTime - lastTime) < 0.05) {
          stalledSeconds += 1;
          if (stalledSeconds >= 10) fail('FALLBACK_FFMPEG:วิดีโอค้างเกิน 10 วินาที');
        } else {
          lastTime = video.currentTime;
          stalledSeconds = 0;
        }
      }, 1000);

      drawTimer = window.setInterval(() => {
        if (video.paused || video.ended) return;
        if (ctx) ctx.drawImage(video, 0, 0, w, h);
        const hasDur = Boolean(duration && isFinite(duration) && duration > 0);
        const pct = hasDur
          ? Math.min(99, Math.round((video.currentTime / duration) * 100))
          : Math.min(95, Math.max(5, Math.round(5 + (video.currentTime / (video.currentTime + 60)) * 90)));
        lastPct = pct;
        const elapsedSec = encodeStartMs ? (Date.now() - encodeStartMs) / 1000 : 0;
        const speed = elapsedSec > 0 ? video.currentTime / elapsedSec : 0;
        const remSec = hasDur && speed > 0 ? Math.max(0, (duration - video.currentTime) / speed) : 0;
        const timeLabel = hasDur
          ? `ใช้เวลา ${fmtSec(elapsedSec)} • ${speed > 0 ? `จะเสร็จในอีก ${fmtEta(remSec)}` : 'กำลังประเมินเวลาที่เหลือ'}`
          : `ใช้เวลา ${fmtSec(elapsedSec)} • กำลังประเมินเวลาที่เหลือ`;
        onProgress(pct, `${timeLabel} (${w}×${h})`);
      }, 33);

      video.onended = () => {
        if (ctx) ctx.drawImage(video, 0, 0, w, h);
        onProgress(100, 'กำลังปิดไฟล์วิดีโอ...');
        if (rec && rec.state !== 'inactive') rec.stop();
      };

      try {
        if (audioCtx && audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        if (audioCtx && audioCtx.state !== 'running') {
          fail('FALLBACK_FFMPEG:AudioContext ถูกระงับ ใช้ FFmpeg เพื่อรักษาเสียง');
          return;
        }
        encodeStartMs = Date.now();
        rec.start(1000);
        await video.play();
      } catch {
        fail('FALLBACK_FFMPEG:เบราว์เซอร์บล็อกการเล่นวิดีโออัตโนมัติ (Autoplay)');
      }
    };
  });
}

type FFmpegInstance = import('@ffmpeg/ffmpeg').FFmpeg;
let ffmpegSingleton: FFmpegInstance | null = null;
let ffmpegLoading: Promise<FFmpegInstance> | null = null;

async function getFfmpeg(onStatus: (msg: string) => void): Promise<FFmpegInstance> {
  if (ffmpegSingleton?.loaded) return ffmpegSingleton;
  if (ffmpegLoading) return ffmpegLoading;

  ffmpegLoading = (async () => {
    onStatus('กำลังเตรียมเอนจิน FFmpeg (รองรับ H.265/HEVC/MKV)...');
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
    ffmpegSingleton = ffmpeg;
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

async function compressWithFfmpeg(
  file: File,
  maxH: number,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<VideoCompressResult> {
  if (signal.aborted) throw new Error('ยกเลิกการบีบอัดโดยผู้ใช้');

  const ffmpeg = await getFfmpeg((msg) => onProgress(2, msg));
  if (signal.aborted) throw new Error('ยกเลิกการบีบอัดโดยผู้ใช้');

  const [{ FFFSType }, { fetchFile }] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/util'),
  ]);
  const rawExt = file.name.split('.').pop()?.toLowerCase() || '';
  const safeExt = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : 'mp4';
  const mountDir = `/in_${Date.now()}`;
  const fallbackInputName = `in_${Date.now()}.${safeExt}`;
  const outputName = `out_${Date.now()}.mp4`;
  let inputPath = fallbackInputName;
  let mounted = false;

  const onAbort = () => {
    try {
      ffmpeg.terminate();
    } catch {
      // ignore
    }
    ffmpegSingleton = null;
  };
  signal.addEventListener('abort', onAbort, { once: true });

  let startMs = 0;
  let lastPct = 5;
  let progressSeen = false;
  let totalDurSec = 0;
  let elapsedTimer: number | null = null;
  const reportProgress = () => {
    if (!startMs) return;
    const elapsedSec = (Date.now() - startMs) / 1000;
    const progress = lastPct / 100;
    const eta = progressSeen && progress > 0.02 && progress < 0.99
      ? `จะเสร็จในอีก ${fmtEta((elapsedSec * (1 - progress)) / progress)}`
      : 'กำลังประเมินเวลาที่เหลือ';
    onProgress(lastPct, `กำลังเข้ารหัส MP4 (H.264)... ${lastPct}% • ใช้เวลา ${fmtSec(elapsedSec)} • ${eta}`);
  };
  const progressHandler = ({ progress }: { progress: number }) => {
    if (!isFinite(progress) || progress <= 0 || progress > 1.05) return;
    progressSeen = true;
    lastPct = Math.max(5, Math.min(99, Math.round(progress * 100)));
    reportProgress();
  };
  const logHandler = ({ message }: { message: string }) => {
    if (!message) return;
    if (!totalDurSec) {
      const dm = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(message);
      if (dm) totalDurSec = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
    }
    if (totalDurSec > 0) {
      const tm = /time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(message);
      if (tm) {
        const cur = Number(tm[1]) * 3600 + Number(tm[2]) * 60 + Number(tm[3]);
        const pct = Math.max(5, Math.min(99, Math.round((cur / totalDurSec) * 100)));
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
    onProgress(4, 'กำลังเตรียมไฟล์เข้า FFmpeg...');
    try {
      await ffmpeg.createDir(mountDir);
      await ffmpeg.mount(FFFSType.WORKERFS, { files: [file] }, mountDir);
      mounted = true;
      inputPath = `${mountDir}/${file.name}`;
    } catch {
      await ffmpeg.writeFile(fallbackInputName, await fetchFile(file));
    }

    const vf =
      maxH > 0
        ? `scale='if(gt(min(iw,ih),${maxH}),if(lte(iw,ih),${maxH},-2),max(2,trunc(iw/2)*2))':'if(gt(min(iw,ih),${maxH}),if(gt(iw,ih),${maxH},-2),max(2,trunc(ih/2)*2))'`
        : 'scale=max(2\\,trunc(iw/2)*2):max(2\\,trunc(ih/2)*2)';
    const kbps = Math.max(250, Math.round(bitrate / 1000));
    const maxKbps = Math.round(kbps * 1.35);
    const bufKbps = kbps * 2;

    onProgress(6, 'กำลังบีบอัดวิดีโอด้วย FFmpeg... ใช้เวลา 00:00 • กำลังประเมินเวลาที่เหลือ');
    startMs = Date.now();
    elapsedTimer = window.setInterval(reportProgress, 1000);
    const exitCode = await ffmpeg.exec([
      '-i',
      inputPath,
      '-vf',
      vf,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-b:v',
      `${kbps}k`,
      '-maxrate',
      `${maxKbps}k`,
      '-bufsize',
      `${bufKbps}k`,
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      '-y',
      outputName,
    ]);

    if (signal.aborted) throw new Error('ยกเลิกการบีบอัดโดยผู้ใช้');
    if (exitCode !== 0) {
      throw new Error('FFmpeg ไม่สามารถถอดรหัสไฟล์วิดีโอนี้ได้ (ไฟล์อาจเสียหาย)');
    }

    const data = await ffmpeg.readFile(outputName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    if (!bytes.byteLength) {
      throw new Error('ไม่ได้รับข้อมูลวิดีโอหลังการบีบอัด');
    }

    onProgress(100, 'บีบอัดวิดีโอเสร็จสมบูรณ์');
    return { blob: new Blob([bytes], { type: 'video/mp4' }), ext: 'mp4' };
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (elapsedTimer !== null) window.clearInterval(elapsedTimer);
    ffmpeg.off('progress', progressHandler);
    ffmpeg.off('log', logHandler);
    if (mounted) {
      try {
        await ffmpeg.unmount(mountDir);
      } catch {
        // ignore
      }
      try {
        await ffmpeg.deleteDir(mountDir);
      } catch {
        // ignore
      }
    } else {
      try {
        await ffmpeg.deleteFile(fallbackInputName);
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

async function remuxMp4FastStart(
  blob: Blob,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<Blob> {
  if (signal.aborted) return blob;
  try {
    onProgress(99, 'กำลังจัดเรียงหัวไฟล์ MP4 (ให้กรอเวลาได้)...');
    const ffmpeg = await getFfmpeg((msg) => onProgress(99, msg));
    if (signal.aborted) return blob;

    const [{ FFFSType }, { fetchFile }] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      import('@ffmpeg/util'),
    ]);
    const file = new File([blob], 'raw.mp4', { type: 'video/mp4' });
    const mountDir = `/remux_${Date.now()}`;
    const fallbackIn = `remux_in_${Date.now()}.mp4`;
    const outputName = `remux_out_${Date.now()}.mp4`;
    let inputPath = fallbackIn;
    let mounted = false;

    try {
      try {
        await ffmpeg.createDir(mountDir);
        await ffmpeg.mount(FFFSType.WORKERFS, { files: [file] }, mountDir);
        mounted = true;
        inputPath = `${mountDir}/raw.mp4`;
      } catch {
        await ffmpeg.writeFile(fallbackIn, await fetchFile(file));
      }

      const code = await ffmpeg.exec([
        '-i',
        inputPath,
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        '-y',
        outputName,
      ]);
      if (code !== 0) return blob;
      const data = await ffmpeg.readFile(outputName);
      const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
      return bytes.byteLength > 0 ? new Blob([bytes], { type: 'video/mp4' }) : blob;
    } finally {
      if (mounted) {
        try {
          await ffmpeg.unmount(mountDir);
        } catch {
          // ignore
        }
        try {
          await ffmpeg.deleteDir(mountDir);
        } catch {
          // ignore
        }
      } else {
        try {
          await ffmpeg.deleteFile(fallbackIn);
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
  } catch {
    return blob;
  }
}

export async function compressVideoBlob(
  file: File,
  maxH: number,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void
): Promise<VideoCompressResult> {
  try {
    const res = await compressWithMediaRecorder(file, maxH, bitrate, signal, onProgress);
    const fixed = await remuxMp4FastStart(res.blob, signal, onProgress);
    return { blob: fixed, ext: 'mp4' };
  } catch (err) {
    const msg = (err as Error).message || '';
    if (msg === 'USER_ABORT' || signal.aborted) {
      throw new Error('ยกเลิกการบีบอัดโดยผู้ใช้');
    }
    if (msg.startsWith('FALLBACK_FFMPEG')) {
      const reason = msg.split(':').slice(1).join(':').trim();
      onProgress(4, `สลับไปใช้ FFmpeg WASM${reason ? ` (${reason})` : ''} — อาจช้ากว่าปกติ`);
      return compressWithFfmpeg(file, maxH, bitrate, signal, onProgress);
    }
    throw err;
  }
}

const CONVERT_MIME: Record<MediaConvertFormat, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
};

export async function convertMediaWithFfmpeg(
  file: File,
  targetFormat: MediaConvertFormat,
  maxH: number,
  bitrate: number,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void,
  audioBitrateKbps = 192,
  forceAudioBitrate = false
): Promise<{ blob: Blob; ext: MediaConvertFormat }> {
  if (signal.aborted) throw new Error('ยกเลิกการแปลงไฟล์โดยผู้ใช้');

  // Fast hardware-accelerated path when downsizing playable video to MP4
  const rawExtPre = file.name.split('.').pop()?.toLowerCase() || '';
  const canTryRemux =
    isVideoFile(file) &&
    maxH === 0 &&
    (targetFormat === 'mp4' || targetFormat === 'mov' || targetFormat === 'mkv') &&
    ['mp4', 'm4v', 'mov', 'mkv', 'ts', 'mts', 'm2ts', 'flv'].includes(rawExtPre);

  if (targetFormat === 'mp4' && isVideoFile(file) && !canTryRemux) {
    try {
      const fastRes = await compressWithMediaRecorder(file, maxH, bitrate, signal, onProgress);
      const fixed = await remuxMp4FastStart(fastRes.blob, signal, onProgress);
      return { blob: fixed, ext: 'mp4' };
    } catch (err) {
      const msg = (err as Error).message || '';
      if (msg === 'USER_ABORT' || signal.aborted) {
        throw new Error('ยกเลิกการแปลงไฟล์โดยผู้ใช้');
      }
      if (msg.startsWith('FALLBACK_FFMPEG')) {
        const reason = msg.split(':').slice(1).join(':').trim();
        onProgress(4, `สลับไปใช้ FFmpeg WASM${reason ? ` (${reason})` : ''} — อาจช้ากว่าปกติ`);
      } else {
        throw err;
      }
    }
  }

  const ffmpeg = await getFfmpeg((msg) => onProgress(2, msg));
  if (signal.aborted) throw new Error('ยกเลิกการแปลงไฟล์โดยผู้ใช้');

  const [{ FFFSType }, { fetchFile }] = await Promise.all([
    import('@ffmpeg/ffmpeg'),
    import('@ffmpeg/util'),
  ]);

  const rawExt = file.name.split('.').pop()?.toLowerCase() || '';
  const safeExt = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : 'mp4';
  const mountDir = `/conv_in_${Date.now()}`;
  const fallbackInputName = `conv_in_${Date.now()}.${safeExt}`;
  const outputName = `conv_out_${Date.now()}.${targetFormat}`;
  let inputPath = fallbackInputName;
  let mounted = false;

  const onAbort = () => {
    try {
      ffmpeg.terminate();
    } catch {
      // ignore
    }
    ffmpegSingleton = null;
  };
  signal.addEventListener('abort', onAbort, { once: true });

  let lastPct = 5;
  let startMs = 0;
  let progressSeen = false;
  let totalDurSec = 0;
  let elapsedTimer: number | null = null;
  const reportProgress = () => {
    if (!startMs) return;
    const elapsedSec = (Date.now() - startMs) / 1000;
    const progress = lastPct / 100;
    const eta = progressSeen && progress > 0.02 && progress < 0.99
      ? `จะเสร็จในอีก ${fmtEta((elapsedSec * (1 - progress)) / progress)}`
      : 'กำลังประเมินเวลาที่เหลือ';
    onProgress(lastPct, `กำลังแปลงเป็น ${targetFormat.toUpperCase()}... ${lastPct}% • ใช้เวลา ${fmtSec(elapsedSec)} • ${eta}`);
  };
  const progressHandler = ({ progress }: { progress: number }) => {
    if (!isFinite(progress) || progress <= 0 || progress > 1.05) return;
    progressSeen = true;
    lastPct = Math.max(5, Math.min(99, Math.round(progress * 100)));
    reportProgress();
  };
  const logHandler = ({ message }: { message: string }) => {
    if (!message) return;
    if (!totalDurSec) {
      const dm = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(message);
      if (dm) totalDurSec = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);
    }
    if (totalDurSec > 0) {
      const tm = /time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(message);
      if (tm) {
        const cur = Number(tm[1]) * 3600 + Number(tm[2]) * 60 + Number(tm[3]);
        const pct = Math.max(5, Math.min(99, Math.round((cur / totalDurSec) * 100)));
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
    onProgress(4, 'กำลังเตรียมไฟล์เข้า FFmpeg...');
    try {
      await ffmpeg.createDir(mountDir);
      await ffmpeg.mount(FFFSType.WORKERFS, { files: [file] }, mountDir);
      mounted = true;
      inputPath = `${mountDir}/${file.name}`;
    } catch {
      await ffmpeg.writeFile(fallbackInputName, await fetchFile(file));
    }

    const isTsSource = ['ts', 'mts', 'm2ts'].includes(safeExt);

    // 1. Fast Lossless Stream-Copy Remux (50x-500x faster than re-encoding!)
    if (canTryRemux) {
      onProgress(12, `กำลังเปลี่ยนกล่องไฟล์เป็น ${targetFormat.toUpperCase()} แบบไม่เข้ารหัสใหม่ (Fast Remux)...`);
      const remuxArgs = ['-i', inputPath, '-c', 'copy'];
      if (isTsSource && (targetFormat === 'mp4' || targetFormat === 'mov')) {
        remuxArgs.push('-bsf:a', 'aac_adtstoasc');
      }
      if (targetFormat === 'mp4' || targetFormat === 'mov') {
        remuxArgs.push('-movflags', '+faststart');
      }
      remuxArgs.push('-y', outputName);
      const remuxCode = await ffmpeg.exec(remuxArgs);
      if (signal.aborted) throw new Error('ยกเลิกการแปลงไฟล์โดยผู้ใช้');
      if (remuxCode === 0) {
        try {
          const data = await ffmpeg.readFile(outputName);
          const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
          if (bytes.byteLength > 0) {
            onProgress(100, `แปลงเป็น ${targetFormat.toUpperCase()} สำเร็จ (Fast Remux ไม่เสียคุณภาพ)`);
            return { blob: new Blob([bytes], { type: CONVERT_MIME[targetFormat] }), ext: targetFormat };
          }
        } catch {
          // fall through to re-encode
        }
      }
      try {
        await ffmpeg.deleteFile(outputName);
      } catch {
        // ignore
      }
    }

    // 2. Fast Lossless Audio Copy when extracting M4A from AAC-compatible video containers
    if (targetFormat === 'm4a' && !forceAudioBitrate && isVideoFile(file)) {
      onProgress(12, 'กำลังแยกเสียง M4A แบบไม่เข้ารหัสใหม่ (Fast Copy)...');
      const copyAudioArgs = ['-i', inputPath, '-vn', '-c:a', 'copy'];
      if (isTsSource) copyAudioArgs.push('-bsf:a', 'aac_adtstoasc');
      copyAudioArgs.push('-movflags', '+faststart', '-y', outputName);
      const copyCode = await ffmpeg.exec(copyAudioArgs);
      if (signal.aborted) throw new Error('ยกเลิกการแปลงไฟล์โดยผู้ใช้');
      if (copyCode === 0) {
        try {
          const data = await ffmpeg.readFile(outputName);
          const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
          if (bytes.byteLength > 0) {
            onProgress(100, 'แยกเสียง M4A สำเร็จ (Fast Copy)');
            return { blob: new Blob([bytes], { type: CONVERT_MIME.m4a }), ext: 'm4a' };
          }
        } catch {
          // fall through to re-encode
        }
      }
      try {
        await ffmpeg.deleteFile(outputName);
      } catch {
        // ignore
      }
    }

    const kbps = Math.max(250, Math.round(bitrate / 1000));
    const vf =
      maxH > 0
        ? `scale='if(gt(min(iw,ih),${maxH}),if(lte(iw,ih),${maxH},-2),max(2,trunc(iw/2)*2))':'if(gt(min(iw,ih),${maxH}),if(gt(iw,ih),${maxH},-2),max(2,trunc(ih/2)*2))'`
        : 'scale=max(2\\,trunc(iw/2)*2):max(2\\,trunc(ih/2)*2)';

    const args: string[] = ['-i', inputPath];

    if (targetFormat === 'mp3') {
      args.push('-vn', '-c:a', 'libmp3lame', '-b:a', `${audioBitrateKbps}k`);
    } else if (targetFormat === 'wav') {
      args.push('-vn', '-c:a', 'pcm_s16le');
    } else if (targetFormat === 'm4a') {
      args.push('-vn', '-c:a', 'aac', '-b:a', `${audioBitrateKbps}k`);
    } else if (targetFormat === 'ogg') {
      args.push('-vn', '-c:a', 'libvorbis');
      if (forceAudioBitrate) {
        args.push('-b:a', `${audioBitrateKbps}k`);
      } else {
        const q = audioBitrateKbps <= 64 ? '1' : audioBitrateKbps <= 96 ? '2' : audioBitrateKbps <= 128 ? '4' : '6';
        args.push('-q:a', q);
      }
    } else if (targetFormat === 'gif') {
      const gifH = maxH > 0 ? Math.min(maxH, 480) : 480;
      args.push('-vf', `fps=12,scale='if(gt(ih,${gifH}),-2,iw)':'if(gt(ih,${gifH}),${gifH},ih)':flags=lanczos`);
    } else if (targetFormat === 'webm') {
      args.push(
        '-vf',
        vf,
        '-c:v',
        'libvpx',
        '-deadline',
        'realtime',
        '-cpu-used',
        '8',
        '-b:v',
        `${kbps}k`,
        '-c:a',
        'libvorbis',
        '-q:a',
        '4'
      );
    } else {
      // mp4, mov, mkv
      args.push(
        '-vf',
        vf,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        `${kbps}k`,
        '-c:a',
        'aac',
        '-b:a',
        '128k'
      );
      if (targetFormat === 'mp4' || targetFormat === 'mov') {
        args.push('-movflags', '+faststart');
      }
    }

    args.push('-y', outputName);
    onProgress(6, `กำลังแปลงไฟล์เป็น ${targetFormat.toUpperCase()}... ใช้เวลา 00:00 • กำลังประเมินเวลาที่เหลือ`);
    startMs = Date.now();
    elapsedTimer = window.setInterval(reportProgress, 1000);
    const exitCode = await ffmpeg.exec(args);

    if (signal.aborted) throw new Error('ยกเลิกการแปลงไฟล์โดยผู้ใช้');
    if (exitCode !== 0) {
      throw new Error(`ไม่สามารถแปลงไฟล์เป็น ${targetFormat.toUpperCase()} ได้`);
    }

    const data = await ffmpeg.readFile(outputName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    if (!bytes.byteLength) {
      throw new Error('ไม่ได้รับข้อมูลไฟล์หลังการแปลง');
    }

    onProgress(100, 'แปลงไฟล์เสร็จสมบูรณ์');
    return {
      blob: new Blob([bytes], { type: CONVERT_MIME[targetFormat] }),
      ext: targetFormat,
    };
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (elapsedTimer !== null) window.clearInterval(elapsedTimer);
    ffmpeg.off('progress', progressHandler);
    ffmpeg.off('log', logHandler);
    if (mounted) {
      try {
        await ffmpeg.unmount(mountDir);
      } catch {
        // ignore
      }
      try {
        await ffmpeg.deleteDir(mountDir);
      } catch {
        // ignore
      }
    } else {
      try {
        await ffmpeg.deleteFile(fallbackInputName);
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

export async function compressAudioBlob(
  file: File,
  format: 'mp3' | 'm4a' | 'ogg',
  bitrateKbps: number,
  signal: AbortSignal,
  onProgress: (pct: number, msg: string) => void,
  forceBitrate = false
): Promise<{ blob: Blob; ext: 'mp3' | 'm4a' | 'ogg' }> {
  const res = await convertMediaWithFfmpeg(file, format, 0, 0, signal, onProgress, bitrateKbps, forceBitrate);
  return { blob: res.blob, ext: format };
}
