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
} from 'lucide-react';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { SendToMenu } from '../../components/SendToMenu';
import { StudioSelect } from '../../components/StudioSelect';
import { loadImageFromBlob, todayStamp, uid } from '../../utils/format';
import { exportAsZip, exportToFolder, supportsDirectoryPicker } from '../../utils/export';
import {
  DEFAULT_WM_SETTINGS,
  renderWatermarkBlob,
  renderWatermarkCanvas,
  WatermarkSettings,
} from './watermarkEngine';

interface WmItem {
  id: string;
  file: File;
  img: HTMLImageElement;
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
  const [tab, setTab] = useState<'wm' | 'adjust' | 'ai'>('wm');
  const [showOriginal, setShowOriginal] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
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
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    localStorage.setItem('mps_wm_settings', JSON.stringify(settings));
  }, [settings]);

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
        loaded.push({ id: uid('wm'), file, img, thumbUrl: URL.createObjectURL(file) });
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
    renderWatermarkCanvas(canvas, activeItem.img, activeItem.file.name, settings, logoImg, showOriginal);
  }, [activeItem, settings, logoImg, showOriginal]);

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

  const buildOutputFiles = async (): Promise<File[]> => {
    const out: File[] = [];
    for (const item of items) {
      const blob = await renderWatermarkBlob(item.img, item.file.name, settings, logoImg);
      const name = item.file.name.replace(/\.[^.]+$/, '') + '_wm.jpg';
      out.push(new File([blob], name, { type: 'image/jpeg' }));
    }
    return out;
  };

  const handleExportZip = async () => {
    if (!items.length) return;
    const taskId = startTask('กำลังประทับลายน้ำทั้งหมด', 'watermark');
    try {
      const entries = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const blob = await renderWatermarkBlob(item.img, item.file.name, settings, logoImg);
        entries.push({
          name: item.file.name.replace(/\.[^.]+$/, '') + '_wm.jpg',
          blob,
        });
        updateTask(taskId, {
          progress: Math.round(((i + 1) / items.length) * 85),
          detail: `${i + 1}/${items.length}: ${item.file.name}`,
        });
      }
      await exportAsZip(entries, `Watermark_${todayStamp()}.zip`, 4, (p) =>
        updateTask(taskId, { progress: 85 + Math.round(p * 0.15) })
      );
      finishTask(taskId, 'done', `สำเร็จ ${entries.length} รูปภาพ`);
      notify('ดาวน์โหลดรูปภาพใส่ลายน้ำเรียบร้อย', 'success');
    } catch {
      finishTask(taskId, 'error', 'เกิดข้อผิดพลาด');
      notify('ประทับลายน้ำไม่สำเร็จ', 'error');
    }
  };

  const handleExportFolder = async () => {
    if (!items.length) return;
    const taskId = startTask('กำลังบันทึกรูปลายน้ำลงโฟลเดอร์', 'watermark');
    try {
      const entries = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const blob = await renderWatermarkBlob(item.img, item.file.name, settings, logoImg);
        entries.push({
          name: item.file.name.replace(/\.[^.]+$/, '') + '_wm.jpg',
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
            ประทับลายน้ำข้อความ + โลโก้ PNG + โหมดตาราง Anti-AI พร้อมดูตัวอย่างภาพใหญ่แบบเรียลไทม์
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
                    onMouseDown={() => setShowOriginal(true)}
                    onMouseUp={() => setShowOriginal(false)}
                    onMouseLeave={() => setShowOriginal(false)}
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
              <div className="w-full h-[420px] rounded-xl bg-checkerboard border border-[var(--border-subtle)] flex items-center justify-center overflow-hidden p-2">
                <canvas
                  ref={canvasRef}
                  className="max-w-full max-h-full object-contain rounded shadow-xl"
                />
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
          <div className="grid grid-cols-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs font-medium">
            <button
              onClick={() => setTab('wm')}
              className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
                tab === 'wm'
                  ? 'border-orange-400 text-orange-400'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Copyright size={13} /> ลายน้ำ
            </button>
            <button
              onClick={() => setTab('adjust')}
              className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
                tab === 'adjust'
                  ? 'border-orange-400 text-orange-400'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sliders size={13} /> ปรับภาพ
            </button>
            <button
              onClick={() => setTab('ai')}
              className={`py-2.5 flex items-center justify-center gap-1.5 border-b-2 transition ${
                tab === 'ai'
                  ? 'border-purple-400 text-purple-400'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sparkles size={13} /> AI Studio
            </button>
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
                          navigator.clipboard.writeText(activeItem.aiCaption || '');
                          notify('คัดลอกแคปชั่นแล้ว', 'success');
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
