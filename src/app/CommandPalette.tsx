import React, { useMemo, useState } from 'react';
import {
  Search,
  Home,
  Zap,
  Copyright,
  Layers,
  Minimize2,
  CloudDownload,
  Workflow,
  Palette,
  Volume2,
  VolumeX,
  FolderArchive,
  Settings,
} from 'lucide-react';
import { MODULES, ModuleId, ThemeId } from '../types';
import { useApp } from '../store/AppContext';

const ICONS: Record<ModuleId, React.ReactNode> = {
  hub: <Home size={16} />,
  renamer: <Zap size={16} />,
  watermark: <Copyright size={16} />,
  converter: <Layers size={16} />,
  compressor: <Minimize2 size={16} />,
  downloader: <CloudDownload size={16} />,
  pipeline: <Workflow size={16} />,
};

export const CommandPalette: React.FC = () => {
  const {
    commandOpen,
    setCommandOpen,
    setActiveModule,
    setTheme,
    toggleSound,
    soundEnabled,
    setVaultDrawerOpen,
    setSettingsOpen,
  } = useApp();
  const [query, setQuery] = useState('');

  const actions = useMemo(() => {
    const modActions = MODULES.map((m) => ({
      id: `mod_${m.id}`,
      group: 'เปิดเครื่องมือ (Modules)',
      label: `${m.thaiName} — ${m.name}`,
      hint: `Alt+${m.shortcut}`,
      icon: ICONS[m.id],
      run: () => setActiveModule(m.id),
    }));

    const themeActions: {
      id: string;
      group: string;
      label: string;
      hint: string;
      icon: React.ReactNode;
      run: () => void;
    }[] = (
      [
        ['obsidian', 'ธีม Obsidian Studio (ดาร์กมินิมอล)'],
        ['cyber', 'ธีม Alicization Cyber (ไซเบอร์นีออน)'],
        ['daylight', 'ธีม Daylight Minimal (โหมดสว่าง)'],
      ] as [ThemeId, string][]
    ).map(([id, label]) => ({
      id: `theme_${id}`,
      group: 'เปลี่ยนธีม (Appearance)',
      label,
      hint: 'Theme',
      icon: <Palette size={16} />,
      run: () => setTheme(id),
    }));

    const sysActions = [
      {
        id: 'vault',
        group: 'ระบบ (System)',
        label: 'เปิดคลังไฟล์ชั่วคราว (File Vault)',
        hint: 'Vault',
        icon: <FolderArchive size={16} />,
        run: () => setVaultDrawerOpen(true),
      },
      {
        id: 'sound',
        group: 'ระบบ (System)',
        label: soundEnabled ? 'ปิดเสียงเอฟเฟกต์ (Mute SFX)' : 'เปิดเสียงเอฟเฟกต์ (Enable SFX)',
        hint: 'SFX',
        icon: soundEnabled ? <VolumeX size={16} /> : <Volume2 size={16} />,
        run: () => toggleSound(),
      },
      {
        id: 'settings',
        group: 'ระบบ (System)',
        label: 'ตั้งค่า Gemini API & Local Companion',
        hint: 'Config',
        icon: <Settings size={16} />,
        run: () => setSettingsOpen(true),
      },
    ];

    const all = [...modActions, ...themeActions, ...sysActions];
    if (!query.trim()) return all;
    const q = query.toLowerCase();
    return all.filter(
      (a) => a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q)
    );
  }, [query, setActiveModule, setTheme, soundEnabled, toggleSound, setVaultDrawerOpen, setSettingsOpen]);

  if (!commandOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      className="fixed inset-0 z-[90] bg-black/65 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
      onClick={() => setCommandOpen(false)}
    >
      <div
        className="studio-panel w-full max-w-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-subtle)]">
          <Search size={17} className="text-[var(--text-muted)]" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="พิมพ์ชื่อเครื่องมือ คำสั่ง หรือธีมที่ต้องการ... (Esc เพื่อปิด)"
            className="flex-1 bg-transparent outline-none text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <kbd className="text-[11px] font-mono-code px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {actions.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              ไม่พบคำสั่งที่ตรงกับ &ldquo;{query}&rdquo;
            </div>
          ) : (
            actions.map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  item.run();
                  setQuery('');
                  setCommandOpen(false);
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[var(--bg-hover)] text-left transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-[var(--accent)] shrink-0">{item.icon}</span>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">{item.group}</div>
                  </div>
                </div>
                <span className="text-[11px] font-mono-code px-2 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-secondary)] shrink-0">
                  {item.hint}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
