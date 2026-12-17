import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Wand2,
  Image as ImageIcon,
  Film,
  Music,
  FileText,
  Presentation,
  Clapperboard,
  Play,
  Square,
  Download,
  FolderOutput,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Cpu,
  Zap,
  Eye,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { saveAs } from 'file-saver';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SlidingTabs, SlidingTabOption } from '../../components/SlidingTabs';
import { SplitCompare } from '../../components/SplitCompare';
import { SendToMenu } from '../../components/SendToMenu';
import { formatBytes, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';
import {
  AudioEnhanceOptions,
  AudioEnhancePreset,
  AudioOutputFormat,
  detectEnhancerCategory,
  DocumentEnhanceMode,
  DocumentEnhanceOptions,
  enhanceAudioFile,
  enhanceDocumentFile,
  enhanceGifFile,
  enhanceImageFile,
  EnhancerCategory,
  EnhanceResult,
  enhanceVideoFile,
  GifEnhanceOptions,
  ImageEnhanceMode,
  ImageEnhanceOptions,
  ImageOutputFormat,
  VideoEnhanceOptions,
  VideoFpsMode,
  VideoTargetHeight,
} from '../../utils/qualityEnhancer';
import {
  formatMediaBitrate,
  formatMediaDuration,
  formatMegapixels,
  formatSampleRate,
  getVideoQualityLabel,
  MediaMetadata,
  probeMediaFile,
} from '../../utils/mediaProbe';

interface QueueItem {
  id: string;
  file: File;
  category: EnhancerCategory;
  status: 'idle' | 'running' | 'done' | 'error';
  progress: number;
  message: string;
  beforeUrl: string;
  meta?: MediaMetadata;
  result?: EnhanceResult;
  afterUrl?: string;
  beforeCompareUrl?: string;
  afterCompareUrl?: string;
  previewPageUrls?: { label: string; beforeUrl: string; afterUrl: string }[];
  error?: string;
}

const CATEGORY_TABS: SlidingTabOption<EnhancerCategory>[] = [
  { id: 'image', label: 'รูปภาพ HD', icon: <ImageIcon size={14} />, accent: '#10b981' },
  { id: 'video', label: 'วิดีโอ HD', icon: <Film size={14} />, accent: '#06b6d4' },
  { id: 'audio', label: 'เสียง Studio', icon: <Music size={14} />, accent: '#f59e0b' },
  { id: 'document', label: 'เอกสาร PDF HD', icon: <FileText size={14} />, accent: '#a855f7' },
  { id: 'office', label: 'Office HD', icon: <Presentation size={14} />, accent: '#f97316' },
  { id: 'gif', label: 'GIF HD', icon: <Clapperboard size={14} />, accent: '#ec4899' },
];

export const UpscalerModule: React.FC = () => {
  const {
    consumeHandoff,
    handoff,
    companionUrl,
    notify,
    startTask,
    updateTask,
    finishTask,
    addToVault,
    setLightbox,
  } = useApp();

  const [category, setCategory] = useState<EnhancerCategory>('image');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewPageIdx, setPreviewPageIdx] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [docCovers, setDocCovers] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<QueueItem[]>([]);
  itemsRef.current = items;

  // Image options
  const [imgScale, setImgScale] = useState<1 | 2 | 3 | 4>(2);
  const [imgMode, setImgMode] = useState<ImageEnhanceMode>('photo');
  const [imgSharpen, setImgSharpen] = useState(55);
  const [imgDenoise, setImgDenoise] = useState(20);
  const [imgClarity, setImgClarity] = useState(25);
  const [imgFormat, setImgFormat] = useState<ImageOutputFormat>('png');

  // Video options
  const [vidHeight, setVidHeight] = useState<VideoTargetHeight>(1080);
  const [vidSharpen, setVidSharpen] = useState(45);
  const [vidDenoise, setVidDenoise] = useState(true);
  const [vidVibrance, setVidVibrance] = useState(true);
  const [vidFps, setVidFps] = useState<VideoFpsMode>('keep');
  const [vidCleanAudio, setVidCleanAudio] = useState(false);
  const [vidBitrate, setVidBitrate] = useState(5);
  const [beforeVideoError, setBeforeVideoError] = useState(false);
  const [afterVideoError, setAfterVideoError] = useState(false);

  // Audio options
  const [audPreset, setAudPreset] = useState<AudioEnhancePreset>('podcast');
  const [audDenoise, setAudDenoise] = useState(55);
  const [audFormat, setAudFormat] = useState<AudioOutputFormat>('mp3');

  // Document options
  const [docMode, setDocMode] = useState<DocumentEnhanceMode>('clean-color');
  const [docDpi, setDocDpi] = useState<2 | 3>(2);
  const [docRemoveShadows, setDocRemoveShadows] = useState(true);
  const [docSharpen, setDocSharpen] = useState(65);
  const [docFormat, setDocFormat] = useState<'pdf' | 'png'>('pdf');

  // GIF options
  const [gifScale, setGifScale] = useState<1 | 2>(2);
  const [gifFps, setGifFps] = useState(24);
  const [gifSharpen, setGifSharpen] = useState(50);
  const [gifDenoise, setGifDenoise] = useState(true);
  const [gifFormat, setGifFormat] = useState<'gif' | 'mp4'>('gif');

  useEffect(() => {
    setPreviewPageIdx(0);
    setBeforeVideoError(false);
    setAfterVideoError(false);
  }, [selectedId, category]);

  // Auto-generate instant first-page cover preview for uploaded PDF & Office files before processing
  const docCoverBlobsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      docCoverBlobsRef.current.forEach((u) => URL.revokeObjectURL(u));
      docCoverBlobsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      for (const it of items) {
        if (cancelled) return;
        if (docCovers[it.id]) continue;
        const isPdf = it.file.type === 'application/pdf' || /\.pdf$/i.test(it.file.name);
        const isOffice = /\.(pptx|docx|xlsx)$/i.test(it.file.name);
        if (!isPdf && !isOffice) continue;

        try {
          if (isOffice) {
            const { inspectOfficeFile } = await import('../../utils/officeDoc');
            const info = await inspectOfficeFile(it.file);
            if (!cancelled && info.thumbUrl) {
              docCoverBlobsRef.current.add(info.thumbUrl);
              setDocCovers((prev) => ({ ...prev, [it.id]: info.thumbUrl! }));
            } else if (cancelled && info.thumbUrl) {
              URL.revokeObjectURL(info.thumbUrl);
            }
          } else if (isPdf) {
            const pdfjs = await import('pdfjs-dist');
            pdfjs.GlobalWorkerOptions.workerSrc = new URL(
              'pdfjs-dist/build/pdf.worker.min.mjs',
              import.meta.url
            ).toString();
            const buf = await it.file.arrayBuffer();
            const pdf = await pdfjs.getDocument({ data: buf }).promise;
            try {
              const page = await pdf.getPage(1);
              const vp = page.getViewport({ scale: 1.2 });
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, Math.round(vp.width));
              canvas.height = Math.max(1, Math.round(vp.height));
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: ctx, viewport: vp }).promise;
                const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                if (!cancelled) {
                  setDocCovers((prev) => ({ ...prev, [it.id]: dataUrl }));
                }
              }
            } finally {
              void pdf.destroy();
            }
          }
        } catch {
          // Keep fallback file icon
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      for (const it of itemsRef.current) {
        URL.revokeObjectURL(it.beforeUrl);
        if (it.afterUrl) URL.revokeObjectURL(it.afterUrl);
        if (it.beforeCompareUrl && it.beforeCompareUrl !== it.beforeUrl) {
          URL.revokeObjectURL(it.beforeCompareUrl);
        }
        if (it.afterCompareUrl && it.afterCompareUrl !== it.afterUrl) {
          URL.revokeObjectURL(it.afterCompareUrl);
        }
        it.previewPageUrls?.forEach((p) => {
          URL.revokeObjectURL(p.beforeUrl);
          URL.revokeObjectURL(p.afterUrl);
        });
      }
    };
  }, []);

  const addFiles = useCallback(
    (files: File[], autoSwitchCategory = true) => {
      if (!files.length) return;

      const resolveCategory = (file: File): EnhancerCategory => {
        const detected = detectEnhancerCategory(file);
        if (autoSwitchCategory) return detected;
        // Allow intentional cross-type workflows
        if (category === 'document' && (detected === 'document' || detected === 'image')) return 'document';
        if (category === 'audio' && (detected === 'audio' || detected === 'video')) return 'audio';
        if (category === 'gif' && (detected === 'gif' || detected === 'video' || detected === 'image')) return 'gif';
        return detected;
      };

      const newItems: QueueItem[] = files.map((file) => {
        const cat = resolveCategory(file);
        return {
          id: uid('up'),
          file,
          category: cat,
          status: 'idle',
          progress: 0,
          message: 'พร้อมอัปคุณภาพ',
          beforeUrl: URL.createObjectURL(file),
        };
      });

      const firstCat = newItems[0].category;
      if (firstCat !== category) {
        setCategory(firstCat);
      }

      setItems((prev) => [...newItems, ...prev]);
      setSelectedId(newItems[0].id);
      notify(`เพิ่ม ${files.length} ไฟล์เข้าคิว Quality Studio แล้ว`, 'info');

      // Probe genuine container/media metadata in background (zero guessing)
      for (const item of newItems) {
        void probeMediaFile(item.file).then((meta) => {
          setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, meta } : x)));
        });
      }
    },
    [category, notify]
  );

  // Receive files handed off from Hub / Vault / other modules
  useEffect(() => {
    const incoming = consumeHandoff('upscaler');
    if (incoming && incoming.length > 0) {
      addFiles(incoming, true);
    }
  }, [handoff, consumeHandoff, addFiles]);

  const removeItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) {
        URL.revokeObjectURL(target.beforeUrl);
        if (target.afterUrl) URL.revokeObjectURL(target.afterUrl);
        if (target.beforeCompareUrl && target.beforeCompareUrl !== target.beforeUrl) {
          URL.revokeObjectURL(target.beforeCompareUrl);
        }
        if (target.afterCompareUrl && target.afterCompareUrl !== target.afterUrl) {
          URL.revokeObjectURL(target.afterCompareUrl);
        }
        target.previewPageUrls?.forEach((p) => {
          URL.revokeObjectURL(p.beforeUrl);
          URL.revokeObjectURL(p.afterUrl);
        });
      }
      const next = prev.filter((x) => x.id !== id);
      if (selectedId === id) setSelectedId(next[0]?.id || null);
      return next;
    });
  };

  const clearAll = () => {
    if (processing) return;
    for (const it of items) {
      URL.revokeObjectURL(it.beforeUrl);
      if (it.afterUrl) URL.revokeObjectURL(it.afterUrl);
      if (it.beforeCompareUrl && it.beforeCompareUrl !== it.beforeUrl) {
        URL.revokeObjectURL(it.beforeCompareUrl);
      }
      if (it.afterCompareUrl && it.afterCompareUrl !== it.afterUrl) {
        URL.revokeObjectURL(it.afterCompareUrl);
      }
      it.previewPageUrls?.forEach((p) => {
        URL.revokeObjectURL(p.beforeUrl);
        URL.revokeObjectURL(p.afterUrl);
      });
    }
    setItems([]);
    setSelectedId(null);
    setDocCovers({});
  };

  const runItem = async (
    item: QueueItem,
    signal: AbortSignal,
    onProgressExtra?: (pct: number, msg: string) => void
  ): Promise<EnhanceResult> => {
    const onProgress = (pct: number, msg: string) => {
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, progress: pct, message: msg } : x))
      );
      onProgressExtra?.(pct, msg);
    };

    if (item.category === 'image') {
      const opts: ImageEnhanceOptions = {
        scale: imgScale,
        mode: imgMode,
        sharpen: imgSharpen,
        denoise: imgDenoise,
        clarity: imgClarity,
        format: imgFormat,
        engine: 'auto',
        companionUrl,
      };
      return enhanceImageFile(item.file, opts, signal, onProgress);
    }
    if (item.category === 'video') {
      const opts: VideoEnhanceOptions = {
        targetHeight: vidHeight,
        sharpen: vidSharpen,
        denoise: vidDenoise,
        vibrance: vidVibrance,
        fpsMode: vidFps,
        cleanAudio: vidCleanAudio,
        bitrateMbps: vidBitrate,
        engine: 'auto',
        companionUrl,
      };
      return enhanceVideoFile(item.file, opts, signal, onProgress);
    }
    if (item.category === 'audio') {
      const opts: AudioEnhanceOptions = {
        preset: audPreset,
        denoiseStrength: audDenoise,
        format: audFormat,
        engine: 'auto',
        companionUrl,
      };
      return enhanceAudioFile(item.file, opts, signal, onProgress);
    }
    if (item.category === 'document' || item.category === 'office') {
      const opts: DocumentEnhanceOptions = {
        mode: docMode,
        dpiScale: docDpi,
        removeShadows: docRemoveShadows,
        sharpen: docSharpen,
        outputFormat: docFormat,
        companionUrl,
      };
      return enhanceDocumentFile(item.file, opts, signal, onProgress);
    }
    const opts: GifEnhanceOptions = {
      scale: gifScale,
      fps: gifFps,
      sharpen: gifSharpen,
      denoise: gifDenoise,
      outputFormat: gifFormat,
      engine: 'auto',
      companionUrl,
    };
    return enhanceGifFile(item.file, opts, signal, onProgress);
  };

  const handleProcess = async (targetIds?: string[]) => {
    const queue = targetIds ? items.filter((it) => targetIds.includes(it.id)) : items;

    if (!queue.length) {
      notify('ยังไม่มีไฟล์ในคิวสำหรับอัปคุณภาพ', 'warning');
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setProcessing(true);

    const taskId = startTask(
      `อัปคุณภาพ ${queue.length} ไฟล์ (Quality Studio)`,
      'upscaler',
      'กำลังเริ่มต้น...',
      () => ctrl.abort()
    );

    let doneCount = 0;
    let errCount = 0;
    const newlyCompleted: File[] = [];

    for (let i = 0; i < queue.length; i++) {
      const item = queue[i];
      if (ctrl.signal.aborted) break;

      setCategory(item.category);
      setSelectedId(item.id);
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id
            ? { ...x, status: 'running', progress: 2, message: 'กำลังเตรียมประมวลผล...', error: undefined }
            : x
        )
      );

      updateTask(taskId, {
        progress: Math.round((i / queue.length) * 100),
        detail: `ไฟล์ ${i + 1}/${queue.length}: ${item.file.name}`,
      });

      try {
        const result = await runItem(item, ctrl.signal, (pct, msg) => {
          const overall = Math.min(99, Math.max(1, Math.round(((i + pct / 100) / queue.length) * 100)));
          updateTask(taskId, {
            progress: overall,
            detail: `ไฟล์ ${i + 1}/${queue.length}: ${item.file.name} • ${msg}`,
          });
        });
        const afterUrl = URL.createObjectURL(result.blob);
        const beforeCompareUrl = result.beforePreviewBlob
          ? URL.createObjectURL(result.beforePreviewBlob)
          : item.beforeUrl;
        const afterCompareUrl = result.afterPreviewBlob
          ? URL.createObjectURL(result.afterPreviewBlob)
          : afterUrl;
        const previewPageUrls = result.previewPages?.map((p) => ({
          label: p.label,
          beforeUrl: URL.createObjectURL(p.beforeBlob),
          afterUrl: URL.createObjectURL(p.afterBlob),
        }));

        setItems((prev) =>
          prev.map((x) => {
            if (x.id !== item.id) return x;
            if (x.afterUrl) URL.revokeObjectURL(x.afterUrl);
            if (x.beforeCompareUrl && x.beforeCompareUrl !== x.beforeUrl) {
              URL.revokeObjectURL(x.beforeCompareUrl);
            }
            if (x.afterCompareUrl && x.afterCompareUrl !== x.afterUrl) {
              URL.revokeObjectURL(x.afterCompareUrl);
            }
            x.previewPageUrls?.forEach((p) => {
              URL.revokeObjectURL(p.beforeUrl);
              URL.revokeObjectURL(p.afterUrl);
            });
            return {
              ...x,
              status: 'done',
              progress: 100,
              message: `เสร็จสมบูรณ์ • ${result.engineUsed}`,
              result,
              afterUrl,
              beforeCompareUrl,
              afterCompareUrl,
              previewPageUrls,
            };
          })
        );
        setPreviewPageIdx(0);
        setAfterVideoError(false);
        newlyCompleted.push(new File([result.blob], result.filename, { type: result.mimeType }));
        doneCount++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการประมวลผล';
        errCount++;
        setItems((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, status: 'error', message: msg, error: msg } : x
          )
        );
      }
    }

    setProcessing(false);
    abortRef.current = null;

    if (newlyCompleted.length > 0) {
      void addToVault(newlyCompleted, 'upscaler');
    }

    if (ctrl.signal.aborted) {
      finishTask(taskId, 'error', 'ยกเลิกโดยผู้ใช้');
      notify('ยกเลิกการอัปคุณภาพแล้ว', 'warning');
    } else if (errCount === 0) {
      finishTask(taskId, 'done', `อัปคุณภาพสำเร็จ ${doneCount} ไฟล์`);
      notify(`อัปคุณภาพสำเร็จครบ ${doneCount} ไฟล์แล้ว`, 'success');
    } else {
      finishTask(taskId, doneCount > 0 ? 'done' : 'error', `สำเร็จ ${doneCount} • ล้มเหลว ${errCount}`);
      notify(`เสร็จสิ้น: สำเร็จ ${doneCount} ไฟล์, ล้มเหลว ${errCount} ไฟล์`, 'warning');
    }
  };

  const activeCategoryTabs = useMemo<SlidingTabOption<EnhancerCategory>[]>(() => {
    const counts: Record<EnhancerCategory, number> = {
      image: 0,
      video: 0,
      audio: 0,
      document: 0,
      office: 0,
      gif: 0,
    };
    for (const it of items) counts[it.category]++;
    return CATEGORY_TABS.filter((t) => counts[t.id] > 0).map((t) => ({
      ...t,
      label: `${t.label} (${counts[t.id]})`,
    }));
  }, [items]);

  const categoryItems = useMemo(
    () => items.filter((it) => it.category === category),
    [items, category]
  );

  const selectedItem = useMemo(() => {
    const exact = items.find((it) => it.id === selectedId && it.category === category);
    return exact || categoryItems[0] || null;
  }, [items, selectedId, category, categoryItems]);

  // Determine alternate enhancement modes applicable to the currently selected file
  const alternateModes = useMemo<EnhancerCategory[]>(() => {
    if (!selectedItem) return [];
    const baseType = detectEnhancerCategory(selectedItem.file);
    if (baseType === 'image') return ['image', 'document'];
    if (baseType === 'video') return ['video', 'audio', 'gif'];
    return [];
  }, [selectedItem]);

  const switchSelectedItemMode = (nextMode: EnhancerCategory) => {
    if (!selectedItem || selectedItem.category === nextMode || processing) return;
    setItems((prev) =>
      prev.map((x) => {
        if (x.id !== selectedItem.id) return x;
        if (x.afterUrl) URL.revokeObjectURL(x.afterUrl);
        if (x.beforeCompareUrl && x.beforeCompareUrl !== x.beforeUrl) {
          URL.revokeObjectURL(x.beforeCompareUrl);
        }
        if (x.afterCompareUrl && x.afterCompareUrl !== x.afterUrl) {
          URL.revokeObjectURL(x.afterCompareUrl);
        }
        x.previewPageUrls?.forEach((p) => {
          URL.revokeObjectURL(p.beforeUrl);
          URL.revokeObjectURL(p.afterUrl);
        });
        return {
          ...x,
          category: nextMode,
          status: 'idle',
          progress: 0,
          message: 'พร้อมอัปคุณภาพ',
          result: undefined,
          afterUrl: undefined,
          beforeCompareUrl: undefined,
          afterCompareUrl: undefined,
          previewPageUrls: undefined,
          error: undefined,
        };
      })
    );
    setCategory(nextMode);
  };

  const completedFiles = useMemo(
    () =>
      items
        .filter((it) => it.status === 'done' && it.result)
        .map((it) => new File([it.result!.blob], it.result!.filename, { type: it.result!.mimeType })),
    [items]
  );

  const handleDownloadAllZip = async () => {
    const done = items.filter((it) => it.status === 'done' && it.result);
    if (!done.length) return;
    if (done.length === 1) {
      saveAs(done[0].result!.blob, done[0].result!.filename);
      return;
    }
    await exportAsZip(
      done.map((d) => ({ name: d.result!.filename, blob: d.result!.blob })),
      `Quality_Studio_HD_${Date.now()}.zip`
    );
    notify(`ดาวน์โหลด ZIP รวม ${done.length} ไฟล์เรียบร้อย`, 'success');
  };

  const handleExportFolder = async () => {
    const done = items.filter((it) => it.status === 'done' && it.result);
    if (!done.length) return;
    try {
      const ok = await exportToFolder(
        done.map((d) => ({ name: d.result!.filename, blob: d.result!.blob }))
      );
      if (ok) notify(`บันทึก ${done.length} ไฟล์ HD ลงโฟลเดอร์เรียบร้อย`, 'success');
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        notify('ไม่สามารถบันทึกลงโฟลเดอร์ได้', 'error');
      }
    }
  };

  const openLightboxCompare = (item: QueueItem) => {
    if (!item.afterUrl || !item.result) return;
    if (item.category === 'image' || item.category === 'gif') {
      setLightbox({
        url: item.afterUrl,
        title: `${item.result.filename} (${item.result.engineUsed})`,
        kind: item.result.mimeType.startsWith('video/') ? 'video' : 'image',
      });
    } else if (item.category === 'video') {
      setLightbox({
        url: item.afterUrl,
        title: `${item.result.filename} (${item.result.engineUsed})`,
        kind: 'video',
      });
    } else if (item.category === 'document' || item.category === 'office') {
      const isOfficeOut = /\.(pptx|docx|xlsx)$/i.test(item.result.filename);
      const isPdfOut = item.result.mimeType === 'application/pdf';
      const pageSlides =
        item.previewPageUrls && item.previewPageUrls.length > 0
          ? item.previewPageUrls.map((p) => ({
              url: p.afterUrl,
              title: `${item.result!.filename} — ${p.label} (ซูม/ลากด้วยเมาส์ได้)`,
              kind: 'image' as const,
            }))
          : item.afterCompareUrl
          ? [
              {
                url: item.afterCompareUrl,
                title: `${item.result.filename} — ภาพคมชัด (ซูม/ลากด้วยเมาส์ได้)`,
                kind: 'image' as const,
              },
            ]
          : [];

      if (isOfficeOut) {
        const outFile = new File([item.result.blob], item.result.filename, {
          type: item.result.mimeType,
        });
        const slides = [
          {
            url: item.afterUrl,
            title: `${item.result.filename} — พรีวิวเอกสารทุกหน้า`,
            kind: 'office' as const,
            file: outFile,
          },
          ...pageSlides,
        ];
        setLightbox({ ...slides[0], items: slides, index: 0 });
      } else if (isPdfOut && pageSlides.length > 0) {
        const slides = [
          ...pageSlides,
          {
            url: item.afterUrl,
            title: `${item.result.filename} — เอกสาร PDF ฉบับเต็ม`,
            kind: 'pdf' as const,
          },
        ];
        const startIdx = Math.min(previewPageIdx, pageSlides.length - 1);
        setLightbox({ ...slides[startIdx], items: slides, index: startIdx });
      } else if (pageSlides.length > 0) {
        const startIdx = Math.min(previewPageIdx, pageSlides.length - 1);
        setLightbox({ ...pageSlides[startIdx], items: pageSlides, index: startIdx });
      } else if (isPdfOut) {
        setLightbox({
          url: item.afterUrl,
          title: item.result.filename,
          kind: 'pdf',
        });
      }
    }
  };

  return (
    <div className="space-y-5">
      {/* Header — matches Dark Repulser / Watermark Titanium / Media Forge */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <Wand2 size={20} className="text-emerald-400" />
            <span>Quality Studio</span>
            <span className="text-xs font-normal text-[var(--text-muted)]">
              All-in-One HD Enhancer
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            ทำรูป HD 2x/4x • วิดีโอ 1080p/4K &amp; 60fps • เสียง Studio ตัดนอยส์ • เอกสาร PDF/Office • GIF HD
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SendToMenu
            currentModule="upscaler"
            getFiles={() => completedFiles}
            disabled={completedFiles.length === 0}
          />
          {supportsDirectoryPicker() && (
            <button
              type="button"
              onClick={() => void handleExportFolder()}
              disabled={completedFiles.length === 0}
              className="studio-btn text-xs"
            >
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleDownloadAllZip()}
            disabled={completedFiles.length === 0}
            className="studio-btn studio-btn-primary text-xs"
          >
            <Download size={14} /> ดาวน์โหลดทั้งหมด ({completedFiles.length})
          </button>
        </div>
      </div>

      {/* Show category tabs ONLY when queue has 2+ media types */}
      {activeCategoryTabs.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SlidingTabs
            options={activeCategoryTabs}
            value={category}
            onChange={setCategory}
          />
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Upload + Controls */}
        <div className="lg:col-span-5 space-y-4">
          <DropZone
            onFiles={(f) => addFiles(f, true)}
            compact={categoryItems.length > 0}
            accentColor={CATEGORY_TABS.find((t) => t.id === category)?.accent}
            title="ลากหรือคลิกเลือกไฟล์ — แยกหมวด HD ให้อัตโนมัติ"
            subtitle="รูปภาพ • วิดีโอ • เสียง • เอกสาร PDF/Office • GIF (เลือกหลายไฟล์พร้อมกันได้)"
          />

          {/* Capability Summary Card — shown while queue is empty so left column feels balanced */}
          {categoryItems.length === 0 && (
            <div className="studio-panel p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold flex items-center gap-1.5 text-[var(--text-primary)]">
                  <Sparkles size={14} className="text-emerald-400" />
                  โหมดที่รองรับ (เลือกให้อัตโนมัติตามไฟล์)
                </h2>
                <span className="text-[10px] font-mono-code text-[var(--text-muted)]">6 โหมด HD</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {[
                  {
                    icon: <ImageIcon size={14} />,
                    color: '#10b981',
                    title: 'รูปภาพ HD',
                    desc: 'ขยาย 2x–4x • โหมด Photo/Anime/Text • ลดนอยส์ + เพิ่มคมชัด',
                  },
                  {
                    icon: <Film size={14} />,
                    color: '#06b6d4',
                    title: 'วิดีโอ HD',
                    desc: 'อัป 1080p–4K • 60 FPS • เอนจิน Web GPU + คลีนเสียงพูด',
                  },
                  {
                    icon: <Music size={14} />,
                    color: '#f59e0b',
                    title: 'เสียง Studio',
                    desc: 'ตัดเสียงซ่า/ลม • พรีเซ็ต Podcast/Music • ปรับดัง -14 LUFS',
                  },
                  {
                    icon: <FileText size={14} />,
                    color: '#a855f7',
                    title: 'เอกสาร PDF HD',
                    desc: 'ลบเงาพื้นหลัง • ขยายคมชัด 2x–3x • ส่งออก PDF หรือ PNG',
                  },
                  {
                    icon: <Presentation size={14} />,
                    color: '#f97316',
                    title: 'Office HD',
                    desc: 'อัปคมชัดภาพใน PPTX / DOCX / XLSX • พรีวิวเทียบทุกหน้า',
                  },
                  {
                    icon: <Clapperboard size={14} />,
                    color: '#ec4899',
                    title: 'GIF HD',
                    desc: 'ขยายคมชัด 2x • ลื่นขึ้น 24–30 FPS • แปลงเป็น MP4 ได้',
                  },
                ].map((m) => (
                  <div
                    key={m.title}
                    className="flex items-start gap-2.5 p-2.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
                  >
                    <div
                      className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5"
                      style={{
                        backgroundColor: `${m.color}1f`,
                        color: m.color,
                        border: `1px solid ${m.color}40`,
                      }}
                    >
                      {m.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-[12px] text-[var(--text-primary)] leading-tight">
                        {m.title}
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">
                        {m.desc}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-[var(--text-muted)] text-center pt-0.5">
                โยนไฟล์เข้าช่องด้านบน แล้วแผงตั้งค่าของโหมดนั้นจะเปิดขึ้นให้ทันที
              </p>
            </div>
          )}

          {/* Controls Panel — shown once user has uploaded files */}
          {categoryItems.length > 0 && (
          <div className="studio-panel p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Cpu size={15} className="text-emerald-400" />
                ตั้งค่าการอัปคุณภาพ ({CATEGORY_TABS.find((t) => t.id === category)?.label})
              </h2>
              <span className="text-[11px] font-mono-code text-[var(--text-muted)] shrink-0">
                {categoryItems.length} ไฟล์ในคิว
              </span>
            </div>

            {/* Cross-mode switcher for files that support multiple enhancement targets */}
            {alternateModes.length > 1 && selectedItem && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px]">
                <span className="text-[var(--text-muted)]">เปลี่ยนโหมดไฟล์นี้:</span>
                <div className="flex flex-wrap items-center gap-1">
                  {alternateModes.map((m) => {
                    const tab = CATEGORY_TABS.find((t) => t.id === m)!;
                    const active = selectedItem.category === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={processing}
                        onClick={() => switchSelectedItemMode(m)}
                        className={`px-2 py-1 rounded-lg font-medium transition cursor-pointer flex items-center gap-1 ${
                          active
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {tab.icon}
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* IMAGE CONTROLS */}
            {category === 'image' && (
              <div className="space-y-3.5 text-xs">
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">ระดับการขยาย (Scale)</label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {([1, 2, 3, 4] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setImgScale(s)}
                        className={`py-2 rounded-lg border font-mono-code font-semibold transition cursor-pointer ${
                          imgScale === s
                            ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        {s === 1 ? '1x คมขึ้น' : `${s}x HD`}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">โหมดภาพ (Profile)</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['photo', 'ภาพถ่ายทั่วไป (Photo)'],
                        ['anime', 'อนิเมะ / ภาพวาด (Anime)'],
                        ['text', 'ตัวหนังสือ / สกรีนช็อต'],
                        ['restore', 'ฟื้นฟูภาพเบลอ / นอยส์เยอะ'],
                      ] as [ImageEnhanceMode, string][]
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setImgMode(m)}
                        className={`px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                          imgMode === m
                            ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300 font-medium'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">ความคมชัด (Sharpen)</span>
                      <span className="font-mono-code text-emerald-400">{imgSharpen}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={imgSharpen}
                      onChange={(e) => setImgSharpen(Number(e.target.value))}
                      className="w-full accent-emerald-400"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">ลดนอยส์/เกรน (Denoise)</span>
                      <span className="font-mono-code text-emerald-400">{imgDenoise}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={imgDenoise}
                      onChange={(e) => setImgDenoise(Number(e.target.value))}
                      className="w-full accent-emerald-400"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">ความใส &amp; สีสัน (Clarity)</span>
                      <span className="font-mono-code text-emerald-400">{imgClarity}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={imgClarity}
                      onChange={(e) => setImgClarity(Number(e.target.value))}
                      className="w-full accent-emerald-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">ไฟล์ส่งออก</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['png', 'jpg', 'webp'] as ImageOutputFormat[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setImgFormat(f)}
                        className={`py-1.5 rounded-lg border font-mono-code uppercase transition cursor-pointer ${
                          imgFormat === f
                            ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300 font-semibold'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* VIDEO CONTROLS */}
            {category === 'video' && (
              <div className="space-y-3.5 text-xs">
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">ความละเอียดเป้าหมาย</label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        [0, 'เท่าเดิม'],
                        [1080, '1080p HD'],
                        [1440, '2K QHD'],
                        [2160, '4K UHD'],
                      ] as [VideoTargetHeight, string][]
                    ).map(([h, label]) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setVidHeight(h)}
                        className={`py-2 rounded-lg border font-semibold transition cursor-pointer ${
                          vidHeight === h
                            ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-300'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {vidHeight >= 1440 && (
                    <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200/90 leading-snug">
                      <AlertCircle size={13} className="shrink-0 mt-0.5 text-amber-400" />
                      <span>
                        มือถือบางรุ่นรองรับการบันทึก GPU สูงสุด 1080p หากเลือก 2K/4K อาจสลับไปใช้ FFmpeg WASM ที่ช้ากว่าปกติ
                      </span>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">เฟรมเรต (FPS)</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['keep', 'คงเดิม'],
                        ['60', '60 FPS'],
                        ['smooth60', '60 FPS Smooth'],
                      ] as [VideoFpsMode, string][]
                    ).map(([f, label]) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setVidFps(f)}
                        className={`py-1.5 rounded-lg border font-medium transition cursor-pointer ${
                          vidFps === f
                            ? 'bg-cyan-500/20 border-cyan-500/60 text-cyan-300'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">เพิ่มความคมชัด (Unsharp)</span>
                    <span className="font-mono-code text-cyan-400">{vidSharpen}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={vidSharpen}
                    onChange={(e) => setVidSharpen(Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">บิตเรตวิดีโอ (ความละเอียดข้อมูล)</span>
                    <span className="font-mono-code text-cyan-400">{vidBitrate} Mbps</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={30}
                    value={vidBitrate}
                    onChange={(e) => setVidBitrate(Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">
                    แนะนำ 4–6 Mbps สำหรับ 1080p (ค่าสูงขึ้นไฟล์จะใหญ่ตาม)
                  </p>
                  {selectedItem?.meta?.durationSec && selectedItem.meta.durationSec > 0 && (
                    <p className="text-[10px] text-cyan-300/90 mt-1 font-mono-code">
                      {selectedItem.meta.bitrateKbps
                        ? `บิตเรตต้นฉบับ: ${formatMediaBitrate(selectedItem.meta.bitrateKbps)} • `
                        : ''}
                      คาดการณ์ขนาดไฟล์ใหม่ที่ {vidBitrate} Mbps: ~{' '}
                      {formatBytes(
                        Math.round(
                          (selectedItem.meta.durationSec * (vidBitrate * 1000 + 192) * 1000) / 8
                        )
                      )}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <label className="flex items-center gap-2 p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vidDenoise}
                      onChange={(e) => setVidDenoise(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>ลดนอยส์ภาพ</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vidVibrance}
                      onChange={(e) => setVidVibrance(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>สีสด+คอนทราสต์</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={vidCleanAudio}
                      onChange={(e) => setVidCleanAudio(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span>คลีนเสียงพูด</span>
                  </label>
                </div>
              </div>
            )}

            {/* AUDIO CONTROLS */}
            {category === 'audio' && (
              <div className="space-y-3.5 text-xs">
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">พรีเซ็ตเสียง Studio</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['podcast', 'เสียงพูดใส Podcast'],
                        ['denoise', 'ตัดเสียงซ่า / เสียงลม'],
                        ['music', 'มาสเตอร์เสียงเพลง'],
                        ['normalize', 'ปรับความดัง -14 LUFS'],
                      ] as [AudioEnhancePreset, string][]
                    ).map(([p, label]) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setAudPreset(p)}
                        className={`px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                          audPreset === p
                            ? 'bg-amber-500/20 border-amber-500/60 text-amber-300 font-medium'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {(audPreset === 'podcast' || audPreset === 'denoise') && (
                  <div>
                    <div className="flex justify-between mb-1">
                      <span className="text-[var(--text-secondary)]">ความแรงในการตัดเสียงรบกวน</span>
                      <span className="font-mono-code text-amber-400">{audDenoise}%</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={audDenoise}
                      onChange={(e) => setAudDenoise(Number(e.target.value))}
                      className="w-full accent-amber-400"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">ไฟล์ส่งออก (48kHz Studio)</label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        ['mp3', 'MP3 320k'],
                        ['wav', 'WAV Lossless'],
                        ['m4a', 'M4A 256k'],
                        ['flac', 'FLAC'],
                      ] as [AudioOutputFormat, string][]
                    ).map(([f, label]) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setAudFormat(f)}
                        className={`py-1.5 rounded-lg border font-medium transition cursor-pointer ${
                          audFormat === f
                            ? 'bg-amber-500/20 border-amber-500/60 text-amber-300'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* DOCUMENT (PDF / SCAN) CONTROLS */}
            {category === 'document' && (
              <div className="space-y-3.5 text-xs">
                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">โหมดเอกสารสแกน</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['clean-color', 'ขาวสะอาด เก็บสี'],
                        ['crisp-bw', 'ขาวดำคมกริบ'],
                        ['photo-doc', 'โทนธรรมชาติ'],
                      ] as [DocumentEnhanceMode, string][]
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setDocMode(m)}
                        className={`py-2 rounded-lg border font-medium transition cursor-pointer ${
                          docMode === m
                            ? 'bg-purple-500/20 border-purple-500/60 text-purple-300'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1.5">ความละเอียดเรนเดอร์</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {([2, 3] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setDocDpi(s)}
                          className={`py-1.5 rounded-lg border font-mono-code font-semibold transition cursor-pointer ${
                            docDpi === s
                              ? 'bg-purple-500/20 border-purple-500/60 text-purple-300'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {s === 2 ? '2x HD' : '3x Ultra'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1.5">ไฟล์ส่งออก</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['pdf', 'png'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setDocFormat(f)}
                          className={`py-1.5 rounded-lg border font-mono-code uppercase font-semibold transition cursor-pointer ${
                            docFormat === f
                              ? 'bg-purple-500/20 border-purple-500/60 text-purple-300'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">ความคมตัวหนังสือ</span>
                    <span className="font-mono-code text-purple-400">{docSharpen}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={docSharpen}
                    onChange={(e) => setDocSharpen(Number(e.target.value))}
                    className="w-full accent-purple-400"
                  />
                </div>

                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={docRemoveShadows}
                    onChange={(e) => setDocRemoveShadows(e.target.checked)}
                    className="accent-purple-400"
                  />
                  <span>ล้างเงามืด / แสงไม่สม่ำเสมอบนกระดาษ (Remove Shadows)</span>
                </label>
              </div>
            )}

            {/* OFFICE (.PPTX / .DOCX / .XLSX) CONTROLS */}
            {category === 'office' && (
              <div className="space-y-3.5 text-xs">
                <div className="p-3 rounded-xl bg-orange-500/10 border border-orange-500/30 text-[11px] text-orange-200 leading-relaxed">
                  <strong>โหมด Office Media HD:</strong> คงตัวหนังสือและ Layout เดิมครบทุกหน้า แล้วอัปความคมชัดรูปภาพทั้งหมดที่ฝังอยู่ในไฟล์ ส่งออกเป็นไฟล์{' '}
                  <span className="font-mono-code font-bold uppercase">
                    .{selectedItem?.file.name.split('.').pop() || 'pptx'}
                  </span>{' '}
                  เวอร์ชัน HD เดิม
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">ความคมรูปภาพในสไลด์/เอกสาร</span>
                    <span className="font-mono-code text-orange-400">{docSharpen}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={docSharpen}
                    onChange={(e) => setDocSharpen(Number(e.target.value))}
                    className="w-full accent-orange-400"
                  />
                </div>
              </div>
            )}

            {/* GIF CONTROLS */}
            {category === 'gif' && (
              <div className="space-y-3.5 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1.5">ขยายขนาด</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {([1, 2] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setGifScale(s)}
                          className={`py-1.5 rounded-lg border font-mono-code font-semibold transition cursor-pointer ${
                            gifScale === s
                              ? 'bg-pink-500/20 border-pink-500/60 text-pink-300'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {s}x
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1.5">ไฟล์ส่งออก</label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['gif', 'mp4'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setGifFormat(f)}
                          className={`py-1.5 rounded-lg border font-mono-code uppercase font-semibold transition cursor-pointer ${
                            gifFormat === f
                              ? 'bg-pink-500/20 border-pink-500/60 text-pink-300'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[var(--text-secondary)] mb-1.5">ความลื่น (FPS)</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[15, 24, 30].map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setGifFps(f)}
                        className={`py-1.5 rounded-lg border font-mono-code transition cursor-pointer ${
                          gifFps === f
                            ? 'bg-pink-500/20 border-pink-500/60 text-pink-300 font-semibold'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {f} FPS
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-[var(--text-secondary)]">ความคมชัด (Sharpen)</span>
                    <span className="font-mono-code text-pink-400">{gifSharpen}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={gifSharpen}
                    onChange={(e) => setGifSharpen(Number(e.target.value))}
                    className="w-full accent-pink-400"
                  />
                </div>

                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gifDenoise}
                    onChange={(e) => setGifDenoise(e.target.checked)}
                    className="accent-pink-400"
                  />
                  <span>ลดจุดแตก / เม็ดสี (Denoise + Palette HD)</span>
                </label>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
              {!processing ? (
                <button
                  type="button"
                  disabled={items.length === 0}
                  onClick={() => void handleProcess()}
                  className="studio-btn studio-btn-primary flex-1 justify-center !py-2.5 text-xs font-semibold disabled:opacity-40"
                >
                  <Zap size={15} />
                  {activeCategoryTabs.length > 1
                    ? `เริ่มอัปคุณภาพทั้งหมดทุกหมวด (${items.length} ไฟล์)`
                    : `เริ่มอัปคุณภาพทั้งหมด (${items.length} ไฟล์)`}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="studio-btn flex-1 justify-center !py-2.5 text-xs !border-red-500/50 !bg-red-500/15 !text-red-300"
                >
                  <Square size={14} /> หยุดการประมวลผล
                </button>
              )}

              {items.length > 0 && !processing && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="studio-btn !p-2.5 text-red-400"
                  title="ล้างคิวทั้งหมด"
                >
                  <Trash2 size={15} />
                </button>
              )}
            </div>
          </div>
          )}

          {/* Queue List */}
          {categoryItems.length > 0 && (
            <div className="studio-panel p-3 space-y-2 max-h-[300px] overflow-y-auto">
              <div className="text-[11px] font-semibold text-[var(--text-secondary)] px-1">
                รายการไฟล์ในคิว ({categoryItems.length})
              </div>
              {categoryItems.map((it) => {
                const active = selectedItem?.id === it.id;
                return (
                  <div
                    key={it.id}
                    onClick={() => setSelectedId(it.id)}
                    className={`p-2.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                      active
                        ? 'bg-[var(--bg-elevated)] border-emerald-500/50'
                        : 'bg-[var(--bg-input)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-xs font-medium truncate">
                        {it.status === 'running' && (
                          <Loader2 size={13} className="animate-spin text-emerald-400 shrink-0" />
                        )}
                        {it.status === 'done' && (
                          <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />
                        )}
                        {it.status === 'error' && (
                          <AlertCircle size={13} className="text-red-400 shrink-0" />
                        )}
                        <span className="truncate">{it.file.name}</span>
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] mt-0.5 flex items-center gap-2">
                        <span>{formatBytes(it.file.size)}</span>
                        {it.result && (
                          <span className="text-emerald-400 font-mono-code">
                            → {formatBytes(it.result.blob.size)}
                            {it.result.width && it.result.height
                              ? ` (${it.result.width}×${it.result.height})`
                              : ''}
                          </span>
                        )}
                      </div>
                      {it.status === 'running' && (
                        <div className="mt-1.5 h-1 rounded-full bg-[var(--bg-app)] overflow-hidden">
                          <div
                            className="h-full bg-emerald-400 transition-all duration-200"
                            style={{ width: `${it.progress}%` }}
                          />
                        </div>
                      )}
                      {it.status === 'error' && (
                        <div className="text-[10px] text-red-400 mt-0.5 truncate">{it.error}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      {it.status === 'done' && it.result && (
                        <button
                          type="button"
                          onClick={() => saveAs(it.result!.blob, it.result!.filename)}
                          className="studio-btn !p-1.5 !text-emerald-400"
                          title="ดาวน์โหลดไฟล์นี้"
                        >
                          <Download size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => void handleProcess([it.id])}
                        className="studio-btn !p-1.5"
                        title={it.status === 'done' ? 'ประมวลผลไฟล์นี้ใหม่ตามค่าล่าสุด' : 'อัปคุณภาพไฟล์นี้'}
                      >
                        {it.status === 'done' ? <RefreshCw size={13} /> : <Play size={13} />}
                      </button>
                      <button
                        type="button"
                        disabled={processing}
                        onClick={() => removeItem(it.id)}
                        className="studio-btn !p-1.5 text-[var(--text-muted)] hover:text-red-400"
                        title="ลบออกจากคิว"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Live Before/After Preview Stage */}
        <div className="lg:col-span-7">
          <div className="studio-panel p-4 md:p-5 h-full flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">
                  ตัวอย่างเปรียบเทียบ Before / After
                </h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {selectedItem
                    ? `${selectedItem.file.name} • ${selectedItem.message}`
                    : 'เลือกหรือลากไฟล์มาวางเพื่อดูตัวอย่างและเปรียบเทียบคุณภาพ'}
                </p>
              </div>

              {selectedItem?.status === 'done' && selectedItem.result && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openLightboxCompare(selectedItem)}
                    className="studio-btn !py-1.5 !px-2.5 text-xs"
                  >
                    <Eye size={13} /> ขยายเต็มจอ
                  </button>
                  <SendToMenu
                    currentModule="upscaler"
                    getFiles={() => [
                      new File([selectedItem.result!.blob], selectedItem.result!.filename, {
                        type: selectedItem.result!.mimeType,
                      }),
                    ]}
                    label="ส่งต่อ"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      saveAs(selectedItem.result!.blob, selectedItem.result!.filename)
                    }
                    className="studio-btn studio-btn-primary !py-1.5 !px-3 text-xs"
                  >
                    <Download size={13} /> ดาวน์โหลด
                  </button>
                </div>
              )}
            </div>

            {selectedItem && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <span className="text-[var(--text-muted)] font-medium mr-1">ข้อมูลต้นฉบับ:</span>
                <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                  {formatBytes(selectedItem.file.size)}
                </span>
                {selectedItem.meta?.container && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    {selectedItem.meta.container}
                  </span>
                )}
                {selectedItem.meta?.width && selectedItem.meta?.height && (
                  <span className="px-2 py-0.5 rounded-md bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 font-mono-code">
                    {selectedItem.meta.kind === 'video'
                      ? `${getVideoQualityLabel(selectedItem.meta.width, selectedItem.meta.height)} (${selectedItem.meta.width}×${selectedItem.meta.height})`
                      : `${selectedItem.meta.width}×${selectedItem.meta.height} px`}
                  </span>
                )}
                {selectedItem.meta?.kind === 'image' &&
                  formatMegapixels(selectedItem.meta.width, selectedItem.meta.height) && (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                      {formatMegapixels(selectedItem.meta.width, selectedItem.meta.height)}
                    </span>
                  )}
                {selectedItem.meta?.frameCount && (
                  <span className="px-2 py-0.5 rounded-md bg-pink-500/10 border border-pink-500/25 text-pink-300 font-mono-code">
                    {selectedItem.meta.frameCount} เฟรม
                  </span>
                )}
                {selectedItem.meta?.pageCount && selectedItem.meta?.pageUnit && (
                  <span className="px-2 py-0.5 rounded-md bg-purple-500/10 border border-purple-500/25 text-purple-300 font-mono-code">
                    {selectedItem.meta.pageCount} {selectedItem.meta.pageUnit}
                  </span>
                )}
                {selectedItem.meta?.mediaCount && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    รูปฝัง {selectedItem.meta.mediaCount} รูป
                  </span>
                )}
                {selectedItem.meta?.durationSec && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    ยาว {formatMediaDuration(selectedItem.meta.durationSec)}
                  </span>
                )}
                {selectedItem.meta?.fps && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    {selectedItem.meta.fps} fps
                  </span>
                )}
                {selectedItem.meta?.bitrateKbps && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-mono-code">
                    บิตเรตเฉลี่ย {formatMediaBitrate(selectedItem.meta.bitrateKbps)}
                  </span>
                )}
                {selectedItem.meta?.sampleRateHz && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    {formatSampleRate(selectedItem.meta.sampleRateHz)}
                  </span>
                )}
                {selectedItem.meta?.channels && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    {selectedItem.meta.channels === 1
                      ? 'Mono'
                      : selectedItem.meta.channels === 2
                      ? 'Stereo'
                      : `${selectedItem.meta.channels} ch`}
                  </span>
                )}
                {selectedItem.meta?.videoCodec && (
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/25 text-amber-300 font-mono-code">
                    วิดีโอ: {selectedItem.meta.videoCodec}
                  </span>
                )}
                {selectedItem.meta?.audioCodec && (
                  <span className="px-2 py-0.5 rounded-md bg-[var(--bg-input)] text-[var(--text-secondary)] font-mono-code">
                    เสียง: {selectedItem.meta.audioCodec}
                  </span>
                )}
                {!selectedItem.meta && (
                  <span className="text-[var(--text-muted)]">กำลังอ่านข้อมูลจากไฟล์...</span>
                )}
              </div>
            )}

            {!selectedItem ? (
              <div className="flex-1 min-h-[380px] rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-input)] flex flex-col items-center justify-center text-center p-6 text-[var(--text-muted)]">
                <Sparkles size={34} className="mb-3 text-emerald-400/60" />
                <p className="text-sm font-medium text-[var(--text-secondary)]">
                  พร้อมอัปเกรดคุณภาพไฟล์ของคุณ
                </p>
                <p className="text-xs mt-1 max-w-md">
                  รองรับทั้งรูปภาพ วิดีโอ เสียง เอกสาร PDF/Office และ GIF — เลือกหรือลากไฟล์มาวางแล้วกด
                  &ldquo;เริ่มอัปคุณภาพ&rdquo; ได้เลย
                </p>
              </div>
            ) : selectedItem.category === 'image' ||
              selectedItem.category === 'document' ||
              selectedItem.category === 'office' ? (
              selectedItem.status === 'done' &&
              selectedItem.beforeCompareUrl &&
              selectedItem.afterCompareUrl ? (
                <div className="space-y-3">
                  {selectedItem.previewPageUrls && selectedItem.previewPageUrls.length > 1 && (
                    <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs">
                      <button
                        type="button"
                        disabled={previewPageIdx <= 0}
                        onClick={() => setPreviewPageIdx((i) => Math.max(0, i - 1))}
                        className="studio-btn !py-1 !px-2 text-xs disabled:opacity-40"
                      >
                        <ChevronLeft size={14} /> ก่อนหน้า
                      </button>
                      <span className="font-mono-code text-[var(--text-secondary)]">
                        {selectedItem.previewPageUrls[previewPageIdx]?.label || `หน้า ${previewPageIdx + 1}`}
                      </span>
                      <button
                        type="button"
                        disabled={previewPageIdx >= selectedItem.previewPageUrls.length - 1}
                        onClick={() =>
                          setPreviewPageIdx((i) =>
                            Math.min((selectedItem.previewPageUrls?.length || 1) - 1, i + 1)
                          )
                        }
                        className="studio-btn !py-1 !px-2 text-xs disabled:opacity-40"
                      >
                        ถัดไป <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                  <SplitCompare
                    beforeUrl={
                      selectedItem.previewPageUrls?.[previewPageIdx]?.beforeUrl ||
                      selectedItem.beforeCompareUrl
                    }
                    afterUrl={
                      selectedItem.previewPageUrls?.[previewPageIdx]?.afterUrl ||
                      selectedItem.afterCompareUrl
                    }
                    beforeLabel={
                      selectedItem.result?.origWidth
                        ? `ต้นฉบับ (${selectedItem.result.origWidth}×${selectedItem.result.origHeight})`
                        : selectedItem.previewPageUrls?.[previewPageIdx]
                        ? `ต้นฉบับ • ${selectedItem.previewPageUrls[previewPageIdx].label}`
                        : 'ต้นฉบับ (Before)'
                    }
                    afterLabel={
                      selectedItem.result?.width
                        ? `HD (${selectedItem.result.width}×${selectedItem.result.height})`
                        : 'ผลลัพธ์ HD (After)'
                    }
                    heightClass="h-[420px]"
                  />
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div className="studio-elevated p-2.5 rounded-xl">
                      <div className="text-[10px] text-[var(--text-muted)]">เอนจินที่ใช้</div>
                      <div className="font-semibold text-emerald-400 truncate mt-0.5">
                        {selectedItem.result?.engineUsed}
                      </div>
                    </div>
                    <div className="studio-elevated p-2.5 rounded-xl">
                      <div className="text-[10px] text-[var(--text-muted)]">ขนาดไฟล์</div>
                      <div className="font-mono-code mt-0.5">
                        {formatBytes(selectedItem.file.size)} →{' '}
                        <span className="text-emerald-400">
                          {formatBytes(selectedItem.result!.blob.size)}
                        </span>
                      </div>
                    </div>
                    <div className="studio-elevated p-2.5 rounded-xl">
                      <div className="text-[10px] text-[var(--text-muted)]">รายละเอียด</div>
                      <div className="font-mono-code mt-0.5 truncate" title={selectedItem.result?.detailLabel}>
                        {selectedItem.result?.detailLabel ||
                          (selectedItem.result?.pageCount
                            ? `${selectedItem.result.pageCount} หน้า`
                            : `${selectedItem.result?.width || '-'}×${selectedItem.result?.height || '-'}`)}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-[380px] rounded-xl bg-checkerboard border border-[var(--border-subtle)] flex items-center justify-center overflow-hidden relative p-3">
                  {selectedItem.file.type === 'application/pdf' ||
                  /\.(pdf|pptx|docx|xlsx)$/i.test(selectedItem.file.name) ? (
                    docCovers[selectedItem.id] ? (
                      <div className="flex flex-col items-center gap-2 max-w-full">
                        <img
                          src={docCovers[selectedItem.id]}
                          alt={selectedItem.file.name}
                          className="max-h-[360px] max-w-full object-contain rounded-lg shadow-lg border border-white/10"
                        />
                        <div className="text-[11px] text-[var(--text-muted)]">
                          ตัวอย่างปกหน้าแรก • กด &ldquo;เริ่มอัปคุณภาพ&rdquo; เพื่อเทียบก่อน–หลัง
                        </div>
                      </div>
                    ) : (
                      <div className="text-center text-xs text-[var(--text-secondary)] space-y-2">
                        <FileText size={42} className="mx-auto text-purple-400" />
                        <div className="font-medium">{selectedItem.file.name}</div>
                        <div className="text-[var(--text-muted)]">
                          {/\.(pptx|docx|xlsx)$/i.test(selectedItem.file.name)
                            ? 'ไฟล์ Office — กด "เริ่มอัปคุณภาพ" เพื่ออัปความคมชัดรูปภาพภายในเอกสาร'
                            : 'กำลังโหลดตัวอย่างหน้าแรก... หรือกด "เริ่มอัปคุณภาพ" ได้เลย'}
                        </div>
                      </div>
                    )
                  ) : (
                    <img
                      src={selectedItem.beforeUrl}
                      alt={selectedItem.file.name}
                      className="max-h-[400px] max-w-full object-contain rounded-lg"
                    />
                  )}
                  {selectedItem.status === 'running' && (
                    <div className="absolute inset-0 bg-black/65 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-xs text-white">
                      <Loader2 size={26} className="animate-spin text-emerald-400" />
                      <div className="font-medium">{selectedItem.message}</div>
                      <div className="font-mono-code text-emerald-300">{selectedItem.progress}%</div>
                    </div>
                  )}
                </div>
              )
            ) : selectedItem.category === 'video' || selectedItem.category === 'gif' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1">
                <div className="studio-elevated p-3 rounded-xl flex flex-col gap-2">
                  <div className="text-xs font-medium text-[var(--text-secondary)] flex justify-between">
                    <span>ต้นฉบับ (Before)</span>
                    <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                      {formatBytes(selectedItem.file.size)}
                    </span>
                  </div>
                  {selectedItem.file.type.startsWith('image/') ? (
                    <img
                      src={selectedItem.beforeUrl}
                      alt="Before"
                      className="w-full h-[300px] object-contain rounded-lg bg-black/40"
                    />
                  ) : beforeVideoError ? (
                    <div className="w-full h-[300px] rounded-lg bg-black/70 border border-amber-500/35 flex flex-col items-center justify-center text-center p-4 gap-2">
                      <AlertCircle size={26} className="text-amber-400" />
                      <p className="text-xs font-medium text-amber-200">
                        เบราว์เซอร์เปิดพรีวิวไฟล์ต้นฉบับนี้โดยตรงไม่ได้
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] max-w-xs leading-relaxed">
                        ไฟล์อาจใช้ Codec ที่ Chrome ไม่รองรับ (เช่น H.265/HEVC หรือ 10-bit) แต่กด &ldquo;เริ่มอัปคุณภาพทั้งหมด&rdquo; ได้ตามปกติ ระบบจะใช้ FFmpeg แปลงเป็น MP4 มาตรฐานให้เปิดดูได้ในฝั่งผลลัพธ์
                      </p>
                    </div>
                  ) : (
                    <video
                      key={selectedItem.beforeUrl}
                      src={selectedItem.beforeUrl}
                      controls
                      playsInline
                      preload="metadata"
                      onError={() => setBeforeVideoError(true)}
                      className="w-full h-[300px] rounded-lg bg-black"
                    />
                  )}
                </div>

                <div className="studio-elevated p-3 rounded-xl flex flex-col gap-2 relative">
                  <div className="text-xs font-medium text-emerald-400 flex justify-between">
                    <span>ผลลัพธ์ HD (After)</span>
                    {selectedItem.result && (
                      <span className="font-mono-code text-[11px]">
                        {formatBytes(selectedItem.result.blob.size)}
                      </span>
                    )}
                  </div>
                  {selectedItem.status === 'done' && selectedItem.afterUrl ? (
                    selectedItem.result?.mimeType.startsWith('image/') ? (
                      <img
                        src={selectedItem.afterUrl}
                        alt="After"
                        className="w-full h-[300px] object-contain rounded-lg bg-black/40"
                      />
                    ) : afterVideoError ? (
                      <div className="w-full h-[300px] rounded-lg bg-black/70 border border-amber-500/35 flex flex-col items-center justify-center text-center p-4 gap-2">
                        <AlertCircle size={26} className="text-amber-400" />
                        <p className="text-xs font-medium text-amber-200">
                          ไม่สามารถเปิดพรีวิวไฟล์ผลลัพธ์ในเบราว์เซอร์ได้
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          กดดาวน์โหลดเพื่อเปิดดูด้วยโปรแกรมเล่นวิดีโอในเครื่อง
                        </p>
                      </div>
                    ) : (
                      <video
                        key={selectedItem.afterUrl}
                        src={selectedItem.afterUrl}
                        controls
                        playsInline
                        preload="metadata"
                        onError={() => setAfterVideoError(true)}
                        className="w-full h-[300px] rounded-lg bg-black"
                      />
                    )
                  ) : (
                    <div className="w-full h-[300px] rounded-lg bg-[var(--bg-input)] border border-dashed border-[var(--border-subtle)] flex flex-col items-center justify-center text-xs text-[var(--text-muted)] gap-2">
                      {selectedItem.status === 'running' ? (
                        <>
                          <Loader2 size={24} className="animate-spin text-cyan-400" />
                          <span>{selectedItem.message}</span>
                          <span className="font-mono-code text-cyan-300">
                            {selectedItem.progress}%
                          </span>
                        </>
                      ) : (
                        <span>กด &ldquo;เริ่มอัปคุณภาพ&rdquo; เพื่อสร้างไฟล์ HD</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* AUDIO COMPARE */
              <div className="flex-1 flex flex-col justify-center gap-4">
                <div className="studio-elevated p-4 rounded-xl space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">
                      เสียงต้นฉบับ (Before)
                    </span>
                    <span className="font-mono-code text-[var(--text-muted)]">
                      {formatBytes(selectedItem.file.size)}
                    </span>
                  </div>
                  <audio src={selectedItem.beforeUrl} controls className="w-full" />
                </div>

                <div className="studio-elevated p-4 rounded-xl space-y-2 border border-amber-500/30">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-amber-300">
                      เสียงหลังอัปคุณภาพ Studio (After)
                    </span>
                    {selectedItem.result && (
                      <span className="font-mono-code text-emerald-400">
                        {formatBytes(selectedItem.result.blob.size)} • {selectedItem.result.engineUsed}
                      </span>
                    )}
                  </div>
                  {selectedItem.status === 'done' && selectedItem.afterUrl ? (
                    <audio src={selectedItem.afterUrl} controls className="w-full" />
                  ) : (
                    <div className="py-6 text-center text-xs text-[var(--text-muted)] flex flex-col items-center gap-2">
                      {selectedItem.status === 'running' ? (
                        <>
                          <Loader2 size={22} className="animate-spin text-amber-400" />
                          <span>{selectedItem.message}</span>
                        </>
                      ) : (
                        <span>กด &ldquo;เริ่มอัปคุณภาพ&rdquo; เพื่อฟังเทียบเสียงต้นฉบับกับเสียง Studio</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
