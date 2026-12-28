import React, { useEffect, useRef, useState } from 'react';
import {
  Copyright,
  Sliders,
  Sparkles,
  Download,
  FolderOutput,
  Trash2,
  Eye,
  ImagePlus,
  RotateCcw,
  Copy,
  Key,
  Maximize2,
  Eraser,
  Paintbrush,
  Wand2,
  Undo2,
  Cpu,
  Zap,
  HardDrive,
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SendToMenu } from '../../components/SendToMenu';
import { StudioSelect } from '../../components/StudioSelect';
import { SlidingTabs } from '../../components/SlidingTabs';
import { loadImageFromBlob, todayStamp, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';
import {
  DEFAULT_WM_SETTINGS,
  renderWatermarkBlob,
  renderWatermarkCanvas,
  WatermarkSettings,
} from './watermarkEngine';
import {
  AutoMaskMode,
  clearLamaModelCache,
  detectAutoMask,
  detectCombinedTextMask,
  InpaintEngineMode,
  inpaintFastLocal,
  inpaintLamaAI,
  isLamaModelCached,
  LamaProgress,
} from './inpaintEngine';

interface WmItem {
  id: string;
  file: File;
  img: HTMLImageElement;
  originalImg: HTMLImageElement;
  history: HTMLImageElement[];
  thumbUrl: string;
  aiCaption?: string;
}

export const WatermarkModule: React.FC = () => {
  const {
    consumeHandoff,
    notify,
    startTask,
    updateTask,
    finishTask,
    geminiApiKey,
    geminiModel,
    setSettingsOpen,
    setLightbox,
  } = useApp();

  const [items, setItems] = useState<WmItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'wm' | 'remove' | 'adjust' | 'ai'>('wm');
  const [showOriginal, setShowOriginal] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  // Watermark Remover state
  const [removeTool, setRemoveTool] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState<number>(28);
  const [removeEngine, setRemoveEngine] = useState<InpaintEngineMode>('fast');
  const [autoSensitivity, setAutoSensitivity] = useState<number>(58);
  const [autoDilate, setAutoDilate] = useState<number>(2);
  const [maskHasContent, setMaskHasContent] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [lamaProgress, setLamaProgress] = useState<LamaProgress | null>(null);
  const [lamaCached, setLamaCached] = useState(false);

  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  const [logoName, setLogoName] = useState<string>('');
  const [settings, setSettings] = useState<WatermarkSettings>(() => {
    try {
      const saved = localStorage.getItem('mps_wm_settings');
      return saved ? { ...DEFAULT_WM_SETTINGS, ...JSON.parse(saved) } : DEFAULT_WM_SETTINGS;
    } catch {
      return DEFAULT_WM_SETTINGS;
    }
  });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    localStorage.setItem('mps_wm_settings', JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    isLamaModelCached().then(setLamaCached).catch(() => {});
  }, []);

  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/'));
    if (!imgs.length) {
      notify('กรุณาเลือกไฟล์รูปภาพ (JPG, PNG, WebP)', 'warning');
      return;
    }
    const loaded: WmItem[] = [];
    for (const file of imgs) {
      try {
        const img = await loadImageFromBlob(file);
        loaded.push({
          id: uid('wm'),
          file,
          img,
          originalImg: img,
          history: [],
          thumbUrl: URL.createObjectURL(file),
        });
      } catch {
        // Skip unreadable image
      }
    }
    if (loaded.length) {
      setItems((prev) => [...prev, ...loaded]);
      setSelectedId((cur) => cur || loaded[0].id);
      notify(`เพิ่ม ${loaded.length} รูปภาพเข้า Watermark Studio`, 'info');
    }
  };

  useEffect(() => {
    const incoming = consumeHandoff('watermark');
    if (incoming?.length) addFiles(incoming);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeHandoff]);

  const activeItem = items.find((i) => i.id === selectedId) || items[0] || null;

  // Redraw interactive canvas whenever active item or settings change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeItem) return;
    if (tab === 'remove') {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const srcImg = showOriginal ? activeItem.originalImg : activeItem.img;
      canvas.width = srcImg.naturalWidth || srcImg.width;
      canvas.height = srcImg.naturalHeight || srcImg.height;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(srcImg, 0, 0, canvas.width, canvas.height);
      return;
    }
    renderWatermarkCanvas(
      canvas,
      showOriginal ? activeItem.originalImg : activeItem.img,
      activeItem.file.name,
      settings,
      logoImg,
      showOriginal
    );
  }, [activeItem, settings, logoImg, showOriginal, tab]);

  // Keep mask canvas sized to active image & clear when switching images
  useEffect(() => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas || !activeItem) return;
    const w = activeItem.img.naturalWidth || activeItem.img.width;
    const h = activeItem.img.naturalHeight || activeItem.img.height;
    if (maskCanvas.width !== w || maskCanvas.height !== h) {
      maskCanvas.width = w;
      maskCanvas.height = h;
    } else {
      maskCanvas.getContext('2d')?.clearRect(0, 0, w, h);
    }
    setMaskHasContent(false);
  }, [activeItem?.id, activeItem?.img]);

  const clearMask = () => {
    const maskCanvas = maskCanvasRef.current;
    if (!maskCanvas) return;
    maskCanvas.getContext('2d')?.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    setMaskHasContent(false);
  };

  const getMaskPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = maskCanvasRef.current;
    if (!canvas) return { x: 0, y: 0, scale: 1 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
      scale: (scaleX + scaleY) / 2,
    };
  };

  const drawMaskStroke = (x0: number, y0: number, x1: number, y1: number, scale: number) => {
    const canvas = maskCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const radius = Math.max(2, brushSize * scale);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = radius * 2;
    if (removeTool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = 'rgba(244, 63, 94, 0.92)';
      ctx.fillStyle = 'rgba(244, 63, 94, 0.92)';
    }
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x1, y1, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (removeTool === 'brush') setMaskHasContent(true);
  };

  const handleMaskPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tab !== 'remove' || showOriginal || removeBusy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getMaskPoint(e);
    drawingRef.current = { active: true, lastX: pt.x, lastY: pt.y };
    drawMaskStroke(pt.x, pt.y, pt.x, pt.y, pt.scale);
  };

  const handleMaskPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current.active || tab !== 'remove' || showOriginal || removeBusy) return;
    const pt = getMaskPoint(e);
    drawMaskStroke(drawingRef.current.lastX, drawingRef.current.lastY, pt.x, pt.y, pt.scale);
    drawingRef.current.lastX = pt.x;
    drawingRef.current.lastY = pt.y;
  };

  const handleMaskPointerUp = () => {
    drawingRef.current.active = false;
  };

  const handleAutoDetectMask = (mode: AutoMaskMode) => {
    if (!activeItem || !maskCanvasRef.current) return;
    const w = activeItem.img.naturalWidth || activeItem.img.width;
    const h = activeItem.img.naturalHeight || activeItem.img.height;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tCtx = tmp.getContext('2d');
    if (!tCtx) return;
    tCtx.drawImage(activeItem.img, 0, 0, w, h);
    const imgData = tCtx.getImageData(0, 0, w, h);

    const detected = detectAutoMask(imgData, mode, autoSensitivity, autoDilate);
    const maskCanvas = maskCanvasRef.current;
    maskCanvas.width = w;
    maskCanvas.height = h;
    const mCtx = maskCanvas.getContext('2d');
    if (!mCtx) return;

    const existing = mCtx.getImageData(0, 0, w, h);
    let count = 0;
    for (let i = 0; i < w * h; i++) {
      if (detected[i] > 0) {
        const idx = i * 4;
        existing.data[idx] = 244;
        existing.data[idx + 1] = 63;
        existing.data[idx + 2] = 94;
        existing.data[idx + 3] = 235;
        count++;
      }
    }
    mCtx.putImageData(existing, 0, 0);

    if (count === 0) {
      notify('ไม่พบข้อความ/ลายน้ำตามโหมดที่เลือก ลองเพิ่มค่าความไวดูครับ', 'warning');
      return;
    }
    setMaskHasContent(true);
    const pct = ((count / (w * h)) * 100).toFixed(1);
    notify(`ตรวจพบพื้นที่ลายน้ำ ${pct}% ของภาพ — กดปุ่มลบลายน้ำได้เลย`, 'info');
  };

  const executeInpaintWithMask = async (binaryMask: Uint8Array, maskedPixels: number) => {
    if (!activeItem || removeBusy) return;
    if (maskedPixels === 0) {
      notify('ไม่พบพื้นที่ตัวอักษร/ลายน้ำที่จะลบ ลองเพิ่มความไวหรือระบายเองดูครับ', 'warning');
      return;
    }

    const w = activeItem.img.naturalWidth || activeItem.img.width;
    const h = activeItem.img.naturalHeight || activeItem.img.height;

    setShowOriginal(false);
    setRemoveBusy(true);
    setLamaProgress(null);
    const taskId = startTask(
      removeEngine === 'lama' ? 'AI LaMa กำลังลบลายน้ำในเครื่อง' : 'กำลังลบลายน้ำแบบเร็วในเครื่อง',
      'watermark'
    );

    try {
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = w;
      srcCanvas.height = h;
      const srcCtx = srcCanvas.getContext('2d')!;
      srcCtx.drawImage(activeItem.img, 0, 0, w, h);

      let resultCanvas: HTMLCanvasElement;
      if (removeEngine === 'lama') {
        resultCanvas = await inpaintLamaAI(srcCanvas, binaryMask, (p) => {
          setLamaProgress(p);
          updateTask(taskId, { progress: p.progress, detail: p.detail });
        });
        setLamaCached(true);
      } else {
        await new Promise((r) => setTimeout(r, 20));
        const srcImgData = srcCtx.getImageData(0, 0, w, h);
        const outImgData = inpaintFastLocal(srcImgData, binaryMask, 12);
        resultCanvas = document.createElement('canvas');
        resultCanvas.width = w;
        resultCanvas.height = h;
        resultCanvas.getContext('2d')!.putImageData(outImgData, 0, 0);
      }

      const blob = await new Promise<Blob>((resolve, reject) =>
        resultCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('สร้างภาพผลลัพธ์ไม่สำเร็จ'))),
          'image/png'
        )
      );
      const nextImg = await loadImageFromBlob(blob);
      const nextThumbUrl = URL.createObjectURL(blob);

      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== activeItem.id) return it;
          URL.revokeObjectURL(it.thumbUrl);
          return {
            ...it,
            img: nextImg,
            history: [...it.history.slice(-9), it.img],
            thumbUrl: nextThumbUrl,
          };
        })
      );
      clearMask();
      finishTask(taskId, 'done', 'ลบลายน้ำเสร็จแล้ว');
      notify(
        removeEngine === 'lama'
          ? 'AI LaMa ลบลายน้ำเสร็จเรียบร้อย (เก็บงานซ้ำหรือกดย้อนกลับได้)'
          : 'ลบลายน้ำเสร็จเรียบร้อย (สามารถระบายเก็บรายละเอียดเพิ่มได้)',
        'success'
      );
    } catch (err) {
      finishTask(taskId, 'error', (err as Error).message);
      notify(`ลบลายน้ำไม่สำเร็จ: ${(err as Error).message}`, 'error');
    } finally {
      setRemoveBusy(false);
      setLamaProgress(null);
    }
  };

  const handleRunInpaint = async () => {
    if (!activeItem || !maskCanvasRef.current || removeBusy) return;
    const w = activeItem.img.naturalWidth || activeItem.img.width;
    const h = activeItem.img.naturalHeight || activeItem.img.height;
    const mCtx = maskCanvasRef.current.getContext('2d');
    if (!mCtx) return;

    const mData = mCtx.getImageData(0, 0, w, h).data;
    const binaryMask = new Uint8Array(w * h);
    let maskedPixels = 0;
    for (let i = 0; i < w * h; i++) {
      if (mData[i * 4 + 3] > 20) {
        binaryMask[i] = 1;
        maskedPixels++;
      }
    }
    await executeInpaintWithMask(binaryMask, maskedPixels);
  };

  const handleOneClickAutoClean = async () => {
    if (!activeItem || removeBusy) return;
    const w = activeItem.img.naturalWidth || activeItem.img.width;
    const h = activeItem.img.naturalHeight || activeItem.img.height;
    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tCtx = tmp.getContext('2d');
    if (!tCtx) return;
    tCtx.drawImage(activeItem.img, 0, 0, w, h);
    const imgData = tCtx.getImageData(0, 0, w, h);

    const combined = detectCombinedTextMask(imgData, autoSensitivity, autoDilate);
    let maskedPixels = 0;
    for (let i = 0; i < combined.length; i++) {
      if (combined[i] > 0) maskedPixels++;
    }
    await executeInpaintWithMask(combined, maskedPixels);
  };

  const handleUndoRemove = () => {
    if (!activeItem || !activeItem.history.length) return;
    const prevImg = activeItem.history[activeItem.history.length - 1];
    const tmp = document.createElement('canvas');
    tmp.width = prevImg.naturalWidth || prevImg.width;
    tmp.height = prevImg.naturalHeight || prevImg.height;
    tmp.getContext('2d')?.drawImage(prevImg, 0, 0);
    tmp.toBlob((blob) => {
      const nextUrl = blob ? URL.createObjectURL(blob) : activeItem.thumbUrl;
      setItems((prev) =>
        prev.map((it) => {
          if (it.id !== activeItem.id) return it;
          if (blob) URL.revokeObjectURL(it.thumbUrl);
          return {
            ...it,
            img: prevImg,
            history: it.history.slice(0, -1),
            thumbUrl: nextUrl,
          };
        })
      );
      notify('ย้อนกลับ 1 ขั้นแล้ว', 'info');
    }, 'image/png');
  };

  const handleResetToOriginal = () => {
    if (!activeItem || activeItem.img === activeItem.originalImg) return;
    const origUrl = URL.createObjectURL(activeItem.file);
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== activeItem.id) return it;
        URL.revokeObjectURL(it.thumbUrl);
        return {
          ...it,
          img: it.originalImg,
          history: [],
          thumbUrl: origUrl,
        };
      })
    );
    clearMask();
    notify('คืนค่ารูปภาพต้นฉบับแล้ว', 'info');
  };

  const handleDownloadCleanedSingle = async () => {
    if (!activeItem) return;
    const c = document.createElement('canvas');
    c.width = activeItem.img.naturalWidth || activeItem.img.width;
    c.height = activeItem.img.naturalHeight || activeItem.img.height;
    c.getContext('2d')?.drawImage(activeItem.img, 0, 0);
    c.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = activeItem.file.name.replace(/\.[^.]+$/, '') + '_clean.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('ดาวน์โหลดรูปที่ลบลายน้ำแล้วเรียบร้อย', 'success');
    }, 'image/png');
  };

  const handleLogoUpload = async (file: File) => {
    try {
      const img = await loadImageFromBlob(file);
      setLogoImg(img);
      setLogoName(file.name);
      notify(`โหลดโลโก้ลายน้ำ ${file.name} แล้ว`, 'success');
    } catch {
      notify('ไม่สามารถอ่านไฟล์โลโก้ได้', 'error');
    }
  };

  const renderCleanBlob = (img: HTMLImageElement): Promise<Blob> =>
    new Promise((resolve, reject) => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      c.getContext('2d')?.drawImage(img, 0, 0);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Export failed'))), 'image/png');
    });

  const buildOutputFiles = async (): Promise<File[]> => {
    const out: File[] = [];
    for (const item of items) {
      if (tab === 'remove') {
        const blob = await renderCleanBlob(item.img);
        const name = item.file.name.replace(/\.[^.]+$/, '') + '_clean.png';
        out.push(new File([blob], name, { type: 'image/png' }));
      } else {
        const blob = await renderWatermarkBlob(item.img, item.file.name, settings, logoImg);
        const name = item.file.name.replace(/\.[^.]+$/, '') + '_wm.jpg';
        out.push(new File([blob], name, { type: 'image/jpeg' }));
      }
    }
    return out;
  };

  const handleExportZip = async () => {
    if (!items.length) return;
    const isRemoveMode = tab === 'remove';
    const taskId = startTask(
      isRemoveMode ? 'กำลังส่งออกรูปที่ลบลายน้ำแล้ว' : 'กำลังประทับลายน้ำทั้งหมด',
      'watermark'
    );
    try {
      const entries = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const blob = isRemoveMode
          ? await renderCleanBlob(item.img)
          : await renderWatermarkBlob(item.img, item.file.name, settings, logoImg);
        entries.push({
          name:
            item.file.name.replace(/\.[^.]+$/, '') + (isRemoveMode ? '_clean.png' : '_wm.jpg'),
          blob,
        });
        updateTask(taskId, {
          progress: Math.round(((i + 1) / items.length) * 85),
          detail: `${i + 1}/${items.length}: ${item.file.name}`,
        });
      }
      await exportAsZip(
        entries,
        `${isRemoveMode ? 'Cleaned' : 'Watermark'}_${todayStamp()}.zip`,
        4,
        (p) => updateTask(taskId, { progress: 85 + Math.round(p * 0.15) })
      );
      finishTask(taskId, 'done', `สำเร็จ ${entries.length} รูปภาพ`);
      notify(
        isRemoveMode ? 'ดาวน์โหลดรูปที่ลบลายน้ำเรียบร้อย' : 'ดาวน์โหลดรูปภาพใส่ลายน้ำเรียบร้อย',
        'success'
      );
    } catch {
      finishTask(taskId, 'error', 'เกิดข้อผิดพลาด');
      notify(isRemoveMode ? 'ส่งออกรูปไม่สำเร็จ' : 'ประทับลายน้ำไม่สำเร็จ', 'error');
    }
  };

  const handleExportFolder = async () => {
    if (!items.length) return;
    const isRemoveMode = tab === 'remove';
    const taskId = startTask(
      isRemoveMode ? 'กำลังบันทึกรูปที่ลบลายน้ำลงโฟลเดอร์' : 'กำลังบันทึกรูปลายน้ำลงโฟลเดอร์',
      'watermark'
    );
    try {
      const entries = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const blob = isRemoveMode
          ? await renderCleanBlob(item.img)
          : await renderWatermarkBlob(item.img, item.file.name, settings, logoImg);
        entries.push({
          name:
            item.file.name.replace(/\.[^.]+$/, '') + (isRemoveMode ? '_clean.png' : '_wm.jpg'),
          blob,
        });
        updateTask(taskId, { progress: Math.round(((i + 1) / items.length) * 60) });
      }
      await exportToFolder(entries, (p) =>
        updateTask(taskId, { progress: 60 + Math.round(p * 0.4) })
      );
      finishTask(taskId, 'done', `บันทึก ${entries.length} รูปแล้ว`);
      notify('บันทึกลงโฟลเดอร์สำเร็จ', 'success');
    } catch {
      finishTask(taskId, 'error', 'ยกเลิกการบันทึก');
    }
  };

  const runGeminiCaption = async () => {
    if (!activeItem) return;
    if (!geminiApiKey) {
      notify('กรุณาตั้งค่า Gemini API Key ในหน้าตั้งค่าก่อนใช้งาน AI', 'warning');
      setSettingsOpen(true);
      return;
    }
    setAiBusy(true);
    try {
      const c = document.createElement('canvas');
      const maxDim = 640;
      let w = activeItem.img.naturalWidth;
      let h = activeItem.img.naturalHeight;
      if (w > maxDim || h > maxDim) {
        const r = Math.min(maxDim / w, maxDim / h);
        w = Math.round(w * r);
        h = Math.round(h * r);
      }
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(activeItem.img, 0, 0, w, h);
      const b64 = c.toDataURL('image/jpeg', 0.75).split(',')[1];

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          geminiModel
        )}:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: 'ช่วยคิดแคปชั่นภาษาไทยที่น่าสนใจ 2 สไตล์ (สั้นกระชับ และ เล่าเรื่อง) พร้อมแฮชแท็ก 5 คำสำหรับรูปภาพนี้',
                  },
                  { inline_data: { mime_type: 'image/jpeg', data: b64 } },
                ],
              },
            ],
          }),
        }
      );

      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || 'Gemini API Error');
      const text =
        data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text).join('\n') ||
        'ไม่ได้รับข้อความตอบกลับ';

      setItems((prev) =>
        prev.map((it) => (it.id === activeItem.id ? { ...it, aiCaption: text } : it))
      );
      notify('AI สร้างแคปชั่นเสร็จแล้ว', 'success');
    } catch (err) {
      notify(`เรียก Gemini AI ไม่สำเร็จ: ${(err as Error).message}`, 'error');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold flex items-center gap-2">
            <Copyright size={20} className="text-orange-400" />
            Watermark Titanium
            <span className="text-xs font-normal text-[var(--text-muted)]">
              Visual Canvas Studio & AI
            </span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            ประทับลายน้ำข้อความ + โลโก้ PNG + โหมดลบลายน้ำ/ตัวอักษรทับภาพในเครื่อง (Fast &amp; AI LaMa ไม่ติดเซ็นเซอร์)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SendToMenu currentModule="watermark" getFiles={buildOutputFiles} disabled={!items.length} />
          {supportsDirectoryPicker() && (
            <button onClick={handleExportFolder} disabled={!items.length} className="studio-btn text-xs">
              <FolderOutput size={14} /> บันทึกลงโฟลเดอร์
            </button>
          )}
          <button
            onClick={handleExportZip}
            disabled={!items.length}
            className="studio-btn studio-btn-primary text-xs"
          >
            <Download size={14} /> ดาวน์โหลดทั้งหมด ({items.length})
          </button>
        </div>
      </div>

      {/* Main Studio Layout: Live Canvas (Left 8) + Inspector Tabs (Right 4) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Canvas + Filmstrip */}
        <div className="lg:col-span-8 space-y-4">
          <div className="studio-panel p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium truncate">
                {activeItem ? (
                  <>
                    <span>{activeItem.file.name}</span>
                    <span className="ml-2 font-mono-code text-[var(--text-muted)]">
                      {activeItem.img.naturalWidth} × {activeItem.img.naturalHeight}
                    </span>
                  </>
                ) : (
                  <span className="text-[var(--text-muted)]">Live Canvas Preview</span>
                )}
              </div>

              {activeItem && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setShowOriginal((v) => !v)}
                    className={`studio-btn !py-1 !px-2.5 text-xs ${
                      showOriginal ? '!border-orange-400 !text-orange-400' : ''
                    }`}
                  >
                    <Eye size={13} /> {showOriginal ? 'กำลังดูต้นฉบับ' : 'เทียบต้นฉบับ'}
                  </button>
                  <button
                    onClick={() => {
                      const url = canvasRef.current?.toDataURL('image/jpeg', 0.92);
                      if (url) setLightbox({ url, title: activeItem.file.name, kind: 'image' });
                    }}
                    className="studio-btn !py-1 !px-2 text-xs"
                    title="ขยายเต็มจอ"
                  >
                    <Maximize2 size={13} />
                  </button>
                </div>
              )}
            </div>

            {activeItem ? (
              <div className="w-full h-[460px] rounded-xl bg-checkerboard border border-[var(--border-subtle)] flex items-center justify-center overflow-hidden p-2">
                <div className="relative inline-flex max-w-full max-h-full items-center justify-center">
                  <canvas
                    ref={canvasRef}
                    className="max-w-full max-h-[440px] w-auto h-auto block rounded shadow-xl select-none"
                  />
                  <canvas
                    ref={maskCanvasRef}
                    onPointerDown={handleMaskPointerDown}
                    onPointerMove={handleMaskPointerMove}
                    onPointerUp={handleMaskPointerUp}
                    onPointerCancel={handleMaskPointerUp}
                    className={`absolute inset-0 w-full h-full rounded touch-none transition-opacity ${
                      tab === 'remove' && !showOriginal
                        ? 'opacity-65 cursor-crosshair pointer-events-auto'
                        : 'opacity-0 pointer-events-none'
                    }`}
                  />
                </div>
              </div>
            ) : (
              <DropZone
                onFiles={addFiles}
                accept="image/*"
                accentColor="#f97316"
                title="ลากรูปภาพมาวางเพื่อเปิดใน Canvas Studio"
                subtitle="รองรับ JPG, PNG, WebP (เลือกได้หลายรูปพร้อมกัน)"
              />
            )}

            {/* Filmstrip */}
            {items.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pt-2 border-t border-[var(--border-subtle)]">
                <label className="w-16 h-16 shrink-0 rounded-lg border border-dashed border-[var(--border-strong)] hover:border-orange-400 flex flex-col items-center justify-center cursor-pointer text-[10px] text-[var(--text-muted)] hover:text-orange-400 transition">
                  <ImagePlus size={16} />
                  <span>เพิ่มรูป</span>
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = Array.from(e.target.files || []);
                      if (f.length) addFiles(f);
                      e.target.value = '';
                    }}
                  />
                </label>

                {items.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => setSelectedId(item.id)}
                    className={`relative w-16 h-16 shrink-0 rounded-lg overflow-hidden cursor-pointer border-2 transition ${
                      activeItem?.id === item.id
                        ? 'border-orange-400 scale-[1.03]'
                        : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img src={item.thumbUrl} alt="" className="w-full h-full object-cover" />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        URL.revokeObjectURL(item.thumbUrl);
                        setItems((prev) => prev.filter((x) => x.id !== item.id));
                      }}
                      className="absolute top-0.5 right-0.5 w-5 h-5 rounded bg-black/70 text-white hover:bg-red-500 flex items-center justify-center"
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                ))}

                <button
                  onClick={() => {
                    items.forEach((it) => URL.revokeObjectURL(it.thumbUrl));
                    setItems([]);
                    setSelectedId(null);
                  }}
                  className="ml-auto studio-btn !py-1.5 !px-2.5 text-xs hover:!text-red-400 shrink-0"
                >
                  <Trash2 size={13} /> ล้างทั้งหมด
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Inspector Tabs */}
        <div className="lg:col-span-4 studio-panel overflow-hidden">
          <div className="p-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <SlidingTabs
              value={tab}
              onChange={setTab}
              fullWidth
              compact
              options={[
                { id: 'wm', label: 'ใส่ลายน้ำ', icon: <Copyright size={13} />, accent: '#f97316' },
                { id: 'remove', label: 'ลบลายน้ำ', icon: <Eraser size={13} />, accent: '#10b981' },
                { id: 'adjust', label: 'ปรับภาพ', icon: <Sliders size={13} />, accent: '#f97316' },
                { id: 'ai', label: 'AI Studio', icon: <Sparkles size={13} />, accent: '#a855f7' },
              ]}
            />
          </div>

          <div className="p-4 space-y-4">
            {tab === 'wm' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[var(--text-secondary)]">
                      ข้อความลายน้ำ (ว่าง = ชื่อไฟล์)
                    </label>
                    <button
                      onClick={() =>
                        setSettings((s) => ({ ...s, text: `${s.text} {{date}}`.trim() }))
                      }
                      className="text-[11px] font-mono-code text-orange-400 hover:underline"
                    >
                      + วันที่
                    </button>
                  </div>
                  <input
                    type="text"
                    value={settings.text}
                    onChange={(e) => setSettings({ ...settings, text: e.target.value })}
                    placeholder="เช่น © Porathat_012"
                    className="studio-input"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-[var(--text-secondary)] block mb-1">
                    ตำแหน่งวางลายน้ำ
                  </label>
                  <StudioSelect
                    value={settings.position}
                    onChange={(v) =>
                      setSettings({
                        ...settings,
                        position: v as WatermarkSettings['position'],
                      })
                    }
                    options={[
                      { value: 'br', label: 'ขวาล่าง' },
                      { value: 'bl', label: 'ซ้ายล่าง' },
                      { value: 'tr', label: 'ขวาบน' },
                      { value: 'tl', label: 'ซ้ายบน' },
                      { value: 'center', label: 'ตรงกลางภาพ' },
                      { value: 'tiled', label: 'โหมดตารางป้องกัน AI (Anti-AI Tiled)' },
                    ]}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)] mb-1">
                      <span>ขนาด</span>
                      <span className="font-mono-code">{settings.sizePct}%</span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={60}
                      value={settings.sizePct}
                      onChange={(e) => setSettings({ ...settings, sizePct: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)] mb-1">
                      <span>ความโปร่งใส</span>
                      <span className="font-mono-code">{settings.opacity}%</span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={100}
                      value={settings.opacity}
                      onChange={(e) => setSettings({ ...settings, opacity: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)] mb-1">
                      <span>หมุนองศา</span>
                      <span className="font-mono-code">{settings.rotation}°</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      value={settings.rotation}
                      onChange={(e) =>
                        setSettings({ ...settings, rotation: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-[var(--text-muted)] mb-1">
                      <span>ระยะห่างตาราง</span>
                      <span className="font-mono-code">{settings.gap}</span>
                    </div>
                    <input
                      type="range"
                      min={3}
                      max={18}
                      value={settings.gap}
                      onChange={(e) => setSettings({ ...settings, gap: Number(e.target.value) })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] text-[var(--text-muted)] block mb-1">
                      สีตัวอักษร
                    </label>
                    <input
                      type="color"
                      value={settings.color}
                      onChange={(e) => setSettings({ ...settings, color: e.target.value })}
                      className="w-full h-9 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] cursor-pointer p-1"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-[var(--text-muted)] flex items-center justify-between mb-1">
                      <span>ฟอนต์</span>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.stroke}
                          onChange={(e) => setSettings({ ...settings, stroke: e.target.checked })}
                        />
                        ขอบดำ
                      </label>
                    </label>
                    <StudioSelect
                      value={settings.font}
                      onChange={(v) => setSettings({ ...settings, font: v })}
                      options={[
                        { value: 'IBM Plex Sans Thai', label: 'IBM Plex Thai' },
                        { value: 'Orbitron', label: 'Orbitron (Tech)' },
                        { value: 'Space Grotesk', label: 'Space Grotesk' },
                        { value: 'JetBrains Mono', label: 'JetBrains Mono' },
                      ]}
                    />
                  </div>
                </div>

                {/* Logo PNG Layer */}
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-secondary)]">
                      โลโก้ลายน้ำ (PNG Layer)
                    </span>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLogoUpload(f);
                        e.target.value = '';
                      }}
                    />
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => logoInputRef.current?.click()}
                        className="studio-btn !py-1 !px-2 text-[11px]"
                      >
                        <ImagePlus size={12} /> {logoImg ? 'เปลี่ยนโลโก้' : 'อัปโหลดโลโก้'}
                      </button>
                      {logoImg && (
                        <button
                          onClick={() => {
                            setLogoImg(null);
                            setLogoName('');
                          }}
                          className="studio-btn !py-1 !px-2 text-[11px] hover:!text-red-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  {logoImg && (
                    <div className="studio-elevated p-2.5 space-y-2 text-xs">
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        ไฟล์: {logoName}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <span className="text-[10px] text-[var(--text-muted)]">
                            ขนาด ({settings.logoScalePct}%)
                          </span>
                          <input
                            type="range"
                            min={5}
                            max={45}
                            value={settings.logoScalePct}
                            onChange={(e) =>
                              setSettings({ ...settings, logoScalePct: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-[var(--text-muted)]">
                            โปร่งใส ({settings.logoOpacity}%)
                          </span>
                          <input
                            type="range"
                            min={10}
                            max={100}
                            value={settings.logoOpacity}
                            onChange={(e) =>
                              setSettings({ ...settings, logoOpacity: Number(e.target.value) })
                            }
                          />
                        </div>
                      </div>
                      <StudioSelect
                        value={settings.logoPosition}
                        onChange={(v) =>
                          setSettings({
                            ...settings,
                            logoPosition: v as WatermarkSettings['logoPosition'],
                          })
                        }
                        compact
                        options={[
                          { value: 'tr', label: 'ขวาบน' },
                          { value: 'tl', label: 'ซ้ายบน' },
                          { value: 'br', label: 'ขวาล่าง' },
                          { value: 'bl', label: 'ซ้ายล่าง' },
                          { value: 'center', label: 'ตรงกลาง' },
                        ]}
                      />
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === 'remove' && (
              <div className="space-y-4">
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200/90 leading-relaxed">
                  <strong>ทำงานในเครื่อง 100% (ไม่ติดเซ็นเซอร์):</strong> กดปุ่มออโต้คลิกเดียวเพื่อลบตัวอักษรทั้งภาพ หรือใช้พู่กันระบายเก็บจุดที่ต้องการได้เลย
                </div>

                {/* 1-Click Auto Clean Hero Button */}
                <button
                  onClick={handleOneClickAutoClean}
                  disabled={!activeItem || removeBusy}
                  className="studio-btn w-full !py-2.5 text-xs !bg-gradient-to-r !from-emerald-500 !to-teal-400 hover:!brightness-110 !text-black font-bold !border-emerald-300 shadow-lg shadow-emerald-500/20 disabled:opacity-40"
                >
                  <Wand2 size={15} />
                  {removeBusy
                    ? 'กำลังลบลายน้ำอัตโนมัติ...'
                    : 'ออโต้คลิกเดียว: ลบตัวอักษรดำ + แดงทั้งภาพ'}
                </button>

                {/* Engine Selection */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">
                    เลือกเอนจินลบลายน้ำ
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setRemoveEngine('fast')}
                      disabled={removeBusy}
                      className={`studio-btn !py-2 text-xs flex-col !gap-0.5 ${
                        removeEngine === 'fast'
                          ? '!border-emerald-400 !bg-emerald-500/15 !text-emerald-300'
                          : ''
                      }`}
                    >
                      <span className="flex items-center gap-1 font-semibold">
                        <Zap size={13} /> เร็วในเครื่อง
                      </span>
                      <span className="text-[10px] opacity-75">ไม่ต้องโหลด • ดีกับตัวอักษร</span>
                    </button>
                    <button
                      onClick={() => setRemoveEngine('lama')}
                      disabled={removeBusy}
                      className={`studio-btn !py-2 text-xs flex-col !gap-0.5 ${
                        removeEngine === 'lama'
                          ? '!border-emerald-400 !bg-emerald-500/15 !text-emerald-300'
                          : ''
                      }`}
                    >
                      <span className="flex items-center gap-1 font-semibold">
                        <Cpu size={13} /> AI LaMa
                      </span>
                      <span className="text-[10px] opacity-75">
                        {lamaCached ? 'แคชพร้อมใช้ในเครื่อง' : 'โหลดครั้งเดียว ~208MB'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Brush / Eraser Tools */}
                <div className="space-y-2 pt-1 border-t border-[var(--border-subtle)]">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[var(--text-secondary)]">
                      เครื่องมือระบายจุดที่จะลบ (Mask)
                    </label>
                    <button
                      onClick={clearMask}
                      disabled={!maskHasContent || removeBusy}
                      className="text-[11px] text-rose-400 hover:underline disabled:opacity-40"
                    >
                      ล้างเส้นระบาย
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setRemoveTool('brush')}
                      className={`studio-btn !py-1.5 text-xs ${
                        removeTool === 'brush'
                          ? '!border-rose-400 !bg-rose-500/15 !text-rose-300'
                          : ''
                      }`}
                    >
                      <Paintbrush size={13} /> พู่กันระบาย
                    </button>
                    <button
                      onClick={() => setRemoveTool('eraser')}
                      className={`studio-btn !py-1.5 text-xs ${
                        removeTool === 'eraser'
                          ? '!border-sky-400 !bg-sky-500/15 !text-sky-300'
                          : ''
                      }`}
                    >
                      <Eraser size={13} /> ยางลบ Mask
                    </button>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span>ขนาดพู่กัน</span>
                      <span className="font-mono-code">{brushSize} px</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={90}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                    />
                  </div>
                </div>

                {/* Auto-Detect Text / Watermark Mask */}
                <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                  <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Wand2 size={13} className="text-emerald-400" />
                    ตรวจจับตัวอักษร/ลายน้ำอัตโนมัติ
                  </label>
                  <div className="grid grid-cols-1 gap-1.5">
                    <button
                      onClick={() => handleAutoDetectMask('dark-text')}
                      disabled={!activeItem || removeBusy}
                      className="studio-btn !py-1.5 text-xs justify-start"
                    >
                      <Wand2 size={13} className="text-emerald-400" /> จับตัวอักษรสีดำ/เข้มทั้งภาพ
                    </button>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        onClick={() => handleAutoDetectMask('red-text')}
                        disabled={!activeItem || removeBusy}
                        className="studio-btn !py-1.5 text-xs"
                      >
                        จับข้อความสีแดง/สด
                      </button>
                      <button
                        onClick={() => handleAutoDetectMask('light-text')}
                        disabled={!activeItem || removeBusy}
                        className="studio-btn !py-1.5 text-xs"
                      >
                        จับลายน้ำสีขาว
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <div className="flex justify-between text-[11px] mb-0.5">
                        <span>ความไวจับตัวอักษร</span>
                        <span className="font-mono-code">{autoSensitivity}%</span>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={95}
                        value={autoSensitivity}
                        onChange={(e) => setAutoSensitivity(Number(e.target.value))}
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] mb-0.5">
                        <span>ขยายขอบ Mask</span>
                        <span className="font-mono-code">{autoDilate} px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={6}
                        value={autoDilate}
                        onChange={(e) => setAutoDilate(Number(e.target.value))}
                      />
                    </div>
                  </div>
                </div>

                {/* Progress Bar for AI LaMa */}
                {lamaProgress && (
                  <div className="studio-elevated p-2.5 space-y-1.5">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-emerald-300 truncate">{lamaProgress.detail}</span>
                      <span className="font-mono-code shrink-0 ml-2">{lamaProgress.progress}%</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-black/30 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-200"
                        style={{ width: `${lamaProgress.progress}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                  <button
                    onClick={handleRunInpaint}
                    disabled={!activeItem || !maskHasContent || removeBusy}
                    className="studio-btn w-full text-xs !bg-emerald-500 hover:!bg-emerald-400 !text-black font-semibold !border-emerald-400 disabled:opacity-40"
                  >
                    <Eraser size={14} />
                    {removeBusy
                      ? removeEngine === 'lama'
                        ? 'AI LaMa กำลังประมวลผล...'
                        : 'กำลังลบลายน้ำ...'
                      : removeEngine === 'lama'
                      ? 'ลบลายน้ำด้วย AI LaMa'
                      : 'ลบลายน้ำทันที (เร็วในเครื่อง)'}
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={handleUndoRemove}
                      disabled={!activeItem?.history.length || removeBusy}
                      className="studio-btn !py-1.5 text-xs"
                    >
                      <Undo2 size={13} /> ย้อนกลับ ({activeItem?.history.length || 0})
                    </button>
                    <button
                      onClick={handleResetToOriginal}
                      disabled={!activeItem || activeItem.img === activeItem.originalImg || removeBusy}
                      className="studio-btn !py-1.5 text-xs"
                    >
                      <RotateCcw size={13} /> คืนค่าต้นฉบับ
                    </button>
                  </div>

                  <button
                    onClick={handleDownloadCleanedSingle}
                    disabled={!activeItem || removeBusy}
                    className="studio-btn w-full !py-1.5 text-xs"
                  >
                    <Download size={13} /> บันทึกรูปนี้ (PNG ไม่ติดลายน้ำ)
                  </button>

                  {lamaCached && (
                    <button
                      onClick={async () => {
                        await clearLamaModelCache();
                        setLamaCached(false);
                        notify('ล้างแคชโมเดล AI LaMa ออกจากเบราว์เซอร์แล้ว', 'info');
                      }}
                      disabled={removeBusy}
                      className="w-full text-[11px] text-[var(--text-muted)] hover:text-rose-400 flex items-center justify-center gap-1 pt-1"
                    >
                      <HardDrive size={11} /> ล้างแคชโมเดล AI LaMa (~208 MB)
                    </button>
                  )}
                </div>
              </div>
            )}

            {tab === 'adjust' && (
              <div className="space-y-4">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>ความสว่าง (Brightness)</span>
                    <span className="font-mono-code">{settings.brightness}%</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    value={settings.brightness}
                    onChange={(e) =>
                      setSettings({ ...settings, brightness: Number(e.target.value) })
                    }
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>ความคมชัด (Contrast)</span>
                    <span className="font-mono-code">{settings.contrast}%</span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={150}
                    value={settings.contrast}
                    onChange={(e) => setSettings({ ...settings, contrast: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <span>ความสดสี (Saturation)</span>
                    <span className="font-mono-code">{settings.saturate}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={settings.saturate}
                    onChange={(e) => setSettings({ ...settings, saturate: Number(e.target.value) })}
                  />
                </div>
                <button
                  onClick={() =>
                    setSettings((s) => ({ ...s, brightness: 100, contrast: 100, saturate: 100 }))
                  }
                  className="studio-btn w-full text-xs"
                >
                  <RotateCcw size={13} /> รีเซ็ตค่าสีเป็นปกติ
                </button>
              </div>
            )}

            {tab === 'ai' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Model: <code className="font-mono-code text-purple-400">{geminiModel}</code>
                  </span>
                  <button
                    onClick={() => setSettingsOpen(true)}
                    className="text-xs text-[var(--accent)] hover:underline flex items-center gap-1"
                  >
                    <Key size={12} /> ตั้งค่า Key
                  </button>
                </div>

                <button
                  onClick={runGeminiCaption}
                  disabled={!activeItem || aiBusy}
                  className="studio-btn studio-btn-primary w-full text-xs"
                >
                  <Sparkles size={14} />
                  {aiBusy ? 'AI กำลังวิเคราะห์รูปภาพ...' : 'ให้ AI คิดแคปชั่นสำหรับรูปที่เลือก'}
                </button>

                {activeItem?.aiCaption ? (
                  <div className="studio-elevated p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-purple-400">
                        ผลลัพธ์จาก Gemini AI
                      </span>
                      <button
                        onClick={() => {
                          if (!navigator.clipboard?.writeText) {
                            notify('ไม่สามารถคัดลอกแคปชั่นได้', 'warning');
                            return;
                          }
                          navigator.clipboard
                            .writeText(activeItem.aiCaption || '')
                            .then(() => notify('คัดลอกแคปชั่นแล้ว', 'success'))
                            .catch(() => notify('ไม่สามารถคัดลอกแคปชั่นได้', 'warning'));
                        }}
                        className="studio-btn !py-1 !px-2 text-[11px]"
                      >
                        <Copy size={11} /> คัดลอก
                      </button>
                    </div>
                    <pre className="whitespace-pre-wrap text-xs text-[var(--text-primary)] font-sans leading-relaxed max-h-64 overflow-y-auto">
                      {activeItem.aiCaption}
                    </pre>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    เลือกรูปภาพทางด้านซ้ายแล้วกดปุ่มด้านบน เพื่อให้ Gemini วิเคราะห์ภาพและสร้างแคปชั่นภาษาไทยพร้อมแฮชแท็ก
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
