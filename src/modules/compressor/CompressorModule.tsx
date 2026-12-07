import React, { useEffect, useMemo, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  Minimize2,
  Play,
  Download,
  FolderOutput,
  Trash2,
  CheckCircle2,
  Eye,
  FileIcon,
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
}

type PresetId = 'max' | 'balanced' | 'high' | 'target';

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

async function compressVideoBlob(file: File, maxH: number, bitrate: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.src = URL.createObjectURL(file);

    video.onloadedmetadata = () => {
      let w = video.videoWidth || 1280;
      let h = video.videoHeight || 720;
      if (maxH > 0 && h > maxH) {
        w = Math.round((w * maxH) / h);
        h = maxH;
      }
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      const stream = c.captureStream(30);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        URL.revokeObjectURL(video.src);
        resolve(new Blob(chunks, { type: 'video/webm' }));
      };

      const draw = () => {
        if (video.paused || video.ended) return;
        ctx.drawImage(video, 0, 0, w, h);
        requestAnimationFrame(draw);
      };

      video.onended = () => rec.stop();
      rec.start();
      video.play().then(draw).catch(reject);
    };
    video.onerror = () => reject(new Error('ไม่สามารถอ่านไฟล์วิดีโอได้'));
  });
}

export const CompressorModule: React.FC = () => {
  const { consumeHandoff, notify, startTask, updateTask, finishTask } = useApp();

  const [items, setItems] = useState<CmpItem[]>([]);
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
        origUrl: kind === 'image' ? URL.createObjectURL(file) : undefined,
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

  const compareItem = items.find((i) => i.id === compareId) || doneItems.find((i) => i.kind === 'image') || null;

  const processAll = async () => {
    if (!items.length) return;
    setBusy(true);
    const taskId = startTask('กำลังบีบอัดไฟล์ทั้งหมด', 'compressor');

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: 'working' } : x)));
      updateTask(taskId, {
        progress: Math.round((i / items.length) * 100),
        detail: `${i + 1}/${items.length}: ${item.file.name}`,
      });

      try {
        let outBlob: Blob = item.file;
        let outName = `${prefix}${item.file.name}`;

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
          outBlob = await compressVideoBlob(item.file, vidHeight, vidBitrate);
          outName = `${prefix}${getBaseName(item.file.name)}.webm`;
        }

        const outUrl = item.kind === 'image' ? URL.createObjectURL(outBlob) : undefined;
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, status: 'done', outBlob, outName, outUrl } : x
          )
        );
      } catch {
        setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: 'error' } : x)));
      }
    }

    finishTask(taskId, 'done', `บีบอัดเสร็จ ${items.length} ไฟล์`);
    notify('บีบอัดไฟล์ทั้งหมดเรียบร้อย', 'success');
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
            บีบอัดรูปภาพ วิดีโอ และไฟล์ทั่วไป รองรับโหมดกำหนดขนาดเป้าหมาย (KB) และสไลเดอร์เทียบชัด Before/After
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
            subtitle="JPG, PNG, WebP, MP4, WebM, PDF, Docs"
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

          <button
            onClick={processAll}
            disabled={!items.length || busy}
            className="studio-btn studio-btn-primary w-full py-2.5 text-xs"
          >
            <Play size={14} /> {busy ? 'กำลังบีบอัด...' : `เริ่มบีบอัดทั้งหมด (${items.length})`}
          </button>
        </div>

        {/* Right: Split-Compare + Queue */}
        <div className="lg:col-span-8 space-y-4">
          {compareItem?.origUrl && compareItem?.outUrl && (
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
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between">
              <span className="text-xs font-semibold">คิวไฟล์ ({items.length})</span>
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
                    <div
                      key={item.id}
                      className="studio-elevated p-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {item.origUrl ? (
                          <img
                            src={item.origUrl}
                            alt=""
                            className="w-11 h-11 rounded-lg object-cover shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-lg bg-[var(--bg-hover)] flex items-center justify-center shrink-0">
                            <FileIcon size={18} />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{item.file.name}</div>
                          <div className="text-[11px] font-mono-code text-[var(--text-muted)]">
                            {formatBytes(item.file.size)}
                            {item.outBlob && (
                              <>
                                {' → '}
                                <span className="text-teal-400 font-semibold">
                                  {formatBytes(item.outBlob.size)} (-{pct}%)
                                </span>
                              </>
                            )}
                          </div>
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
