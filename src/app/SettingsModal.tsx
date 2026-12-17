import React, { useEffect, useState } from 'react';
import { X, Key, Server, CheckCircle2, Palette } from 'lucide-react';
import { useApp } from '../store/AppContext';
import { ThemeId } from '../types';
import { StudioSelect } from '../components/StudioSelect';

export const SettingsModal: React.FC = () => {
  const {
    settingsOpen,
    setSettingsOpen,
    geminiApiKey,
    setGeminiApiKey,
    geminiModel,
    setGeminiModel,
    companionUrl,
    setCompanionUrl,
    theme,
    setTheme,
    notify,
  } = useApp();

  const [apiKey, setApiKey] = useState(geminiApiKey);
  const [model, setModel] = useState(geminiModel);
  const [compUrl, setCompUrl] = useState(companionUrl);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (settingsOpen) {
      setApiKey(geminiApiKey);
      setModel(geminiModel);
      setCompUrl(companionUrl);
    }
  }, [settingsOpen, geminiApiKey, geminiModel, companionUrl]);

  if (!settingsOpen) return null;

  const handleSave = () => {
    setGeminiApiKey(apiKey.trim());
    setGeminiModel(model.trim() || 'gemini-3.5-flash-lite');
    setCompanionUrl(compUrl.trim() || 'http://127.0.0.1:8765');
    notify('บันทึกการตั้งค่าระบบเรียบร้อย', 'success');
    setSettingsOpen(false);
  };

  const testCompanion = async () => {
    setTesting(true);
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(`${compUrl.replace(/\/$/, '')}/health`, {
        signal: ctrl.signal,
      });
      window.clearTimeout(timer);
      if (res.ok) {
        notify('เชื่อมต่อ Local Companion (kirito_dl.py) สำเร็จ!', 'success');
      } else {
        notify('พบเซิร์ฟเวอร์แต่ตอบกลับผิดปกติ', 'warning');
      }
    } catch {
      notify('ยังไม่ได้เปิด Local Companion Server (python companion/kirito_dl.py --server)', 'warning');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        className="studio-panel w-full max-w-lg p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <h3 className="font-display font-bold text-base">ตั้งค่าระบบ (System Settings)</h3>
          <button className="studio-btn !p-1.5" onClick={() => setSettingsOpen(false)}>
            <X size={16} />
          </button>
        </div>

        {/* Theme */}
        <div className="space-y-2">
          <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
            <Palette size={14} className="text-[var(--accent)]" /> ธีมหน้าต่าง (Theme)
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['obsidian', 'Obsidian Studio', 'ดาร์กมินิมอล'],
                ['cyber', 'Alicization Cyber', 'นีออนไซเบอร์'],
                ['daylight', 'Daylight Minimal', 'โหมดสว่าง'],
              ] as [ThemeId, string, string][]
            ).map(([id, title, desc]) => (
              <button
                key={id}
                onClick={() => setTheme(id)}
                className={`p-2.5 rounded-xl border text-left transition ${
                  theme === id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="text-xs font-semibold">{title}</div>
                <div className="text-[11px] text-[var(--text-muted)]">{desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Gemini API */}
        <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
          <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
            <Key size={14} className="text-purple-400" /> Gemini AI Studio (ใช้ใน Watermark AI)
          </label>
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="วาง Gemini API Key (เก็บไว้เฉพาะในเครื่องคุณ)"
            className="studio-input font-mono-code text-xs"
          />
          <div>
            <label className="text-[11px] text-[var(--text-muted)] block mb-1">รุ่นโมเดล Gemini</label>
            <StudioSelect
              value={model}
              onChange={setModel}
              options={[
                { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (แนะนำ — รุ่นใหม่ล่าสุด)' },
                { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash (คีย์รุ่นเดิม)' },
                { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro (ละเอียดสูง)' },
              ]}
            />
          </div>
        </div>

        {/* Local Companion */}
        <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
          <label className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2">
            <Server size={14} className="text-red-400" /> Local Companion Bridge (kirito_dl.py)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={compUrl}
              onChange={(e) => setCompUrl(e.target.value)}
              placeholder="http://127.0.0.1:8765"
              className="studio-input font-mono-code text-xs"
            />
            <button onClick={testCompanion} disabled={testing} className="studio-btn text-xs shrink-0">
              <CheckCircle2 size={14} /> {testing ? 'กำลังตรวจ...' : 'ทดสอบ'}
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            รันคำสั่ง <code className="font-mono-code text-[var(--accent)]">python companion/kirito_dl.py --server</code> เพื่อส่งลิงก์ .m3u8/วิดีโอจากหน้าเว็บลง yt-dlp โดยตรง
          </p>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
          <button className="studio-btn text-xs" onClick={() => setSettingsOpen(false)}>
            ยกเลิก
          </button>
          <button className="studio-btn studio-btn-primary text-xs" onClick={handleSave}>
            บันทึกการตั้งค่า
          </button>
        </div>
      </div>
    </div>
  );
};
