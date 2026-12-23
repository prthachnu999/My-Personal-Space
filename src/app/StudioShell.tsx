import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Home,
  Zap,
  Copyright,
  Layers,
  Wand2,
  Minimize2,
  CloudDownload,
  Workflow,
  Search,
  FolderArchive,
  Volume2,
  VolumeX,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Sun,
  Moon,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  ExternalLink,
} from 'lucide-react';
import { MODULES, ModuleId, ThemeId } from '../types';
import { useApp } from '../store/AppContext';
import { CommandPalette } from './CommandPalette';
import { VaultDrawer } from './VaultDrawer';
import { SettingsModal } from './SettingsModal';
import { LightboxModal } from '../components/LightboxModal';
import { FluidNotchNav } from '../components/FluidNotchNav';
import { getPinoraAppUrl } from '../utils/crossAppBridge';
import { VersionChangelogModal, STUDIO_OS_VERSION } from '../components/VersionChangelogModal';

const MODULE_ICONS: Record<ModuleId, React.ReactNode> = {
  hub: <Home size={18} />,
  media: <Layers size={18} />,
  upscaler: <Wand2 size={18} />,
  watermark: <Copyright size={18} />,
  renamer: <Zap size={18} />,
  downloader: <CloudDownload size={18} />,
  pipeline: <Workflow size={18} />,
};

function formatTaskSeconds(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  if (hours > 0) return `${hours} ชม. ${minutes} นาที`;
  if (minutes > 0) return `${minutes} นาที ${remainder} วิ`;
  return `${remainder} วิ`;
}

const StudioClock: React.FC = () => {
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString('th-TH', { hour12: false })
  );

  useEffect(() => {
    const t = setInterval(
      () => setClock(new Date().toLocaleTimeString('th-TH', { hour12: false })),
      1000
    );
    return () => clearInterval(t);
  }, []);

  return (
    <div className="hidden xl:block pl-2 ml-1 border-l border-[var(--border-subtle)] text-xs font-mono-code text-[var(--text-secondary)]">
      {clock}
    </div>
  );
};

export const StudioShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeModule,
    setActiveModule,
    theme,
    setTheme,
    soundEnabled,
    toggleSound,
    vault,
    setVaultDrawerOpen,
    setCommandOpen,
    setSettingsOpen,
    tasks,
    toasts,
    pendingSharedFiles,
    clearPendingSharedFiles,
    sendFilesToModule,
    addToVault,
    notify,
    pinoraPopupOpen,
    setPinoraPopupOpen,
  } = useApp();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [pinoraPopupDragY, setPinoraPopupDragY] = useState(0);
  const pinoraPopupTouchStartYRef = useRef<number | null>(null);
  const [, setTaskTick] = useState(0);

  useEffect(() => {
    if (!pinoraPopupOpen) {
      setPinoraPopupDragY(0);
      pinoraPopupTouchStartYRef.current = null;
    }
  }, [pinoraPopupOpen]);
  const sidebarNavRef = useRef<HTMLElement>(null);
  const sidebarBtnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [sidebarPill, setSidebarPill] = useState({ top: 0, height: 48, ready: false });

  const hasRunningTask = tasks.some((t) => t.status === 'running');
  useEffect(() => {
    if (!hasRunningTask) return;
    const timer = setInterval(() => setTaskTick((n) => (n + 1) % 1_000_000), 1000);
    return () => clearInterval(timer);
  }, [hasRunningTask]);

  const activeModIdx = Math.max(
    0,
    MODULES.findIndex((m) => m.id === activeModule)
  );

  useLayoutEffect(() => {
    const btn = sidebarBtnRefs.current[activeModIdx];
    if (btn) {
      setSidebarPill({ top: btn.offsetTop, height: btn.offsetHeight, ready: true });
    }
  }, [activeModIdx, collapsed]);

  const currentMod = MODULES.find((m) => m.id === activeModule) || MODULES[0];

  const cycleTheme = () => {
    const order: ThemeId[] = ['obsidian', 'cyber', 'daylight'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next);
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)] relative">
      {/* Top Studio Bar (48px) */}
      <header className="h-12 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md px-3 md:px-4 flex items-center justify-between gap-3 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="!hidden md:!inline-flex studio-btn !p-1.5 !border-transparent !bg-transparent hover:!bg-[var(--bg-hover)]"
            title={collapsed ? 'ขยายแถบเมนู' : 'ย่อแถบเมนู'}
          >
            {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
          </button>

          <button
            onClick={() => setActiveModule('hub')}
            className="flex items-center gap-2.5 text-left group"
          >
            <img
              src="./assets/avatar-dark.webp"
              alt="Porathat_012"
              width={28}
              height={28}
              decoding="async"
              className="w-7 h-7 rounded-lg object-cover border border-[var(--border-strong)]"
            />
            <div className="hidden sm:block leading-tight">
              <div className="font-display font-bold text-xs tracking-wide flex items-center gap-1.5">
                <span>MY PERSONAL SPACE</span>
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setVersionModalOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      setVersionModalOpen(true);
                    }
                  }}
                  title="ดูรายละเอียดเวอร์ชั่นและประวัติการอัปเดต"
                  className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] hover:brightness-125 transition cursor-pointer"
                >
                  {STUDIO_OS_VERSION}
                </span>
              </div>
              <div className="text-[10px] text-[var(--text-muted)]">Studio OS • Porathat_012</div>
            </div>
          </button>

          <span className="text-[var(--border-strong)] hidden md:inline">/</span>
          <div className="hidden md:flex items-center gap-1.5 text-xs font-medium">
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: currentMod.accent }}
            />
            <span>{currentMod.thaiName}</span>
            <span className="text-[var(--text-muted)] font-mono-code text-[11px]">
              ({currentMod.name})
            </span>
          </div>
        </div>

        {/* Center Quick Command Trigger */}
        <button
          onClick={() => setCommandOpen(true)}
          className="hidden lg:flex items-center justify-between w-72 px-3 py-1.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--text-muted)] transition"
        >
          <span className="flex items-center gap-2">
            <Search size={14} /> ค้นหาเครื่องมือหรือคำสั่ง...
          </span>
          <kbd className="font-mono-code text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            Ctrl K
          </kbd>
        </button>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setCommandOpen(true)}
            className="lg:!hidden studio-btn !p-2"
            title="ค้นหาคำสั่ง (Ctrl+K)"
          >
            <Search size={15} />
          </button>

          {typeof window !== 'undefined' && window.self === window.top && (
            <button
              type="button"
              onClick={() => setPinoraPopupOpen(true)}
              className="studio-btn !py-1.5 !px-2.5 text-xs !border-emerald-500/35 !text-emerald-300 hover:!bg-emerald-500/15"
              title="เปิด Pinora แบบป๊อปอัป (ดึงไฟล์เข้า Studio OS ได้ทันที)"
            >
              <ExternalLink size={13} />
              <span className="hidden sm:inline">เปิด Pinora</span>
            </button>
          )}

          <button
            onClick={() => setVaultDrawerOpen(true)}
            className="studio-btn !py-1.5 !px-2.5 text-xs relative"
            title="คลังไฟล์ชั่วคราว (Shared File Vault)"
          >
            <FolderArchive size={15} className="text-[var(--accent)]" />
            <span className="hidden sm:inline">Vault</span>
            {vault.length > 0 && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono-code bg-[var(--accent)] text-black font-bold">
                {vault.length}
              </span>
            )}
          </button>

          <button
            onClick={cycleTheme}
            className="studio-btn !p-2"
            title={`เปลี่ยนธีม (ปัจจุบัน: ${theme})`}
          >
            {theme === 'obsidian' && <Moon size={15} />}
            {theme === 'cyber' && <Sparkles size={15} className="text-cyan-400" />}
            {theme === 'daylight' && <Sun size={15} className="text-amber-500" />}
          </button>

          <button
            onClick={toggleSound}
            className="studio-btn !p-2"
            title={soundEnabled ? 'ปิดเสียงเอฟเฟกต์' : 'เปิดเสียงเอฟเฟกต์'}
          >
            {soundEnabled ? (
              <Volume2 size={15} className="text-[var(--accent)]" />
            ) : (
              <VolumeX size={15} className="text-[var(--text-muted)]" />
            )}
          </button>

          <button
            onClick={() => setSettingsOpen(true)}
            className="studio-btn !p-2"
            title="ตั้งค่าระบบ & API"
          >
            <Settings size={15} />
          </button>

          <StudioClock />
        </div>
      </header>

      {/* Body: Sidebar + Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative z-10">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden md:flex flex-col shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 transition-all duration-200 ${
            collapsed ? 'w-[64px]' : 'w-[228px]'
          }`}
        >
          <nav ref={sidebarNavRef} className="relative flex-1 p-2 space-y-1 overflow-y-auto">
            {/* Smooth Spring Sliding Active Pill on Desktop Sidebar */}
            {sidebarPill.ready && (
              <div
                aria-hidden="true"
                style={{
                  transform: `translate3d(0, ${sidebarPill.top}px, 0)`,
                  height: `${sidebarPill.height}px`,
                  transition:
                    'transform 360ms cubic-bezier(0.34, 1.32, 0.64, 1), height 300ms ease',
                  borderColor: `${currentMod.accent}55`,
                  boxShadow: `0 0 18px -6px ${currentMod.accent}55`,
                }}
                className="pointer-events-none absolute left-2 right-2 top-0 rounded-xl bg-[var(--bg-elevated)] border z-0 overflow-hidden"
              >
                <span
                  className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full transition-colors duration-300"
                  style={{ background: currentMod.accent }}
                />
              </div>
            )}

            {MODULES.map((mod, idx) => {
              const active = activeModule === mod.id;
              return (
                <button
                  key={mod.id}
                  ref={(el) => {
                    sidebarBtnRefs.current[idx] = el;
                  }}
                  onClick={() => setActiveModule(mod.id)}
                  title={collapsed ? `${mod.thaiName} (${mod.name})` : undefined}
                  className={`relative z-10 w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all duration-150 cursor-pointer group ${
                    active
                      ? 'text-[var(--text-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]/70 hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span
                    style={{ color: active ? mod.accent : undefined }}
                    className="shrink-0 transition-transform duration-150 group-hover:scale-110"
                  >
                    {MODULE_ICONS[mod.id]}
                  </span>
                  {!collapsed && (
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] leading-tight truncate">{mod.thaiName}</div>
                      <div className="text-[10px] font-mono-code text-[var(--text-muted)] truncate">
                        {mod.name}
                      </div>
                    </div>
                  )}
                  {!collapsed && (
                    <span className="text-[10px] font-mono-code text-[var(--text-muted)] opacity-60">
                      ⌥{mod.shortcut}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {!collapsed && (
            <div className="p-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-2">
              <div>
                <div className="flex items-center justify-between">
                  <span>100% Local Privacy</span>
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                </div>
                <div className="text-[10px] mt-0.5 opacity-75">ไฟล์ประมวลผลในเบราว์เซอร์</div>
              </div>
              <button
                type="button"
                onClick={() => setVersionModalOpen(true)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] flex items-center justify-between text-left transition cursor-pointer"
                title="ดูรายละเอียดเวอร์ชั่นและความสามารถของ Studio OS"
              >
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                  <Sparkles size={12} className="text-[var(--accent)]" />
                  รายละเอียดเวอร์ชั่น
                </span>
                <span className="font-mono-code text-[10px] text-[var(--accent)] font-semibold">
                  {STUDIO_OS_VERSION}
                </span>
              </button>
            </div>
          )}
        </aside>

        {/* Main Workspace Canvas */}
        <main className="flex-1 min-w-0 overflow-y-auto pb-24 md:pb-6">
          <div className="max-w-[1440px] mx-auto px-4 md:px-6 py-5">{children}</div>
        </main>
      </div>

      {/* Mobile-only Slim Concave-Notch Dock */}
      <FluidNotchNav
        activeModule={activeModule}
        moreOpen={mobileMoreOpen}
        onSelectModule={(id) => {
          setMobileMoreOpen(false);
          setActiveModule(id);
        }}
        onToggleMore={() => setMobileMoreOpen((v) => !v)}
      />

      {/* Mobile More Popover Sheet */}
      {mobileMoreOpen && (
        <div
          className="md:hidden fixed inset-0 z-30 bg-black/55 backdrop-blur-xs flex items-end justify-center"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-[min(94vw,430px)] bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-2xl p-4 mb-24 space-y-3 shadow-2xl animate-slide-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                เครื่องมือเพิ่มเติม
              </span>
              <button className="studio-btn !p-1.5" onClick={() => setMobileMoreOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(['upscaler', 'downloader', 'pipeline'] as ModuleId[]).map((id) => {
                const mod = MODULES.find((m) => m.id === id)!;
                const active = activeModule === id;
                return (
                  <button
                    key={id}
                    onClick={() => {
                      setActiveModule(id);
                      setMobileMoreOpen(false);
                    }}
                    className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span style={{ color: mod.accent }}>{MODULE_ICONS[id]}</span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{mod.thaiName}</div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {mod.name}
                      </div>
                    </div>
                  </button>
                );
              })}
              <button
                onClick={() => {
                  setMobileMoreOpen(false);
                  setVaultDrawerOpen(true);
                }}
                className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-left flex items-center gap-2.5 col-span-2 transition"
              >
                <FolderArchive size={18} className="text-[var(--accent)]" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate">File Vault ({vault.length})</div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    คลังไฟล์ชั่วคราว (IndexedDB)
                  </div>
                </div>
              </button>
              <button
                onClick={() => {
                  setMobileMoreOpen(false);
                  setVersionModalOpen(true);
                }}
                className="p-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-left flex items-center gap-2.5 col-span-2 transition"
              >
                <Sparkles size={18} className="text-[var(--accent)]" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold truncate">
                    รายละเอียดเวอร์ชั่น &amp; ประวัติอัปเดต ({STUDIO_OS_VERSION})
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] truncate">
                    ดูความสามารถของ Studio OS และสิ่งที่อัปเดตล่าสุด
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      <VersionChangelogModal
        open={versionModalOpen}
        onClose={() => setVersionModalOpen(false)}
      />

      {/* In-App Pinora Popup Modal (Mobile Bottom Sheet 93dvh / Desktop 92vh) */}
      {pinoraPopupOpen && (
        <div
          className="fixed inset-0 z-[105] bg-black/45 backdrop-blur-lg flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-none"
          role="dialog"
          aria-modal="true"
          aria-label="Pinora"
          onClick={() => setPinoraPopupOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              transform: pinoraPopupDragY > 0 ? `translateY(${pinoraPopupDragY}px)` : undefined,
              transition:
                pinoraPopupTouchStartYRef.current !== null
                  ? 'none'
                  : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="relative w-full max-w-[1440px] h-[93dvh] sm:h-[92vh] rounded-t-3xl sm:rounded-2xl border-t sm:border border-white/15 bg-zinc-950 shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden overscroll-contain"
          >
            <div
              className="touch-none select-none shrink-0"
              onTouchStart={(e) => {
                if (e.touches.length !== 1) return;
                pinoraPopupTouchStartYRef.current = e.touches[0].clientY;
              }}
              onTouchMove={(e) => {
                if (pinoraPopupTouchStartYRef.current === null || e.touches.length !== 1) return;
                const dy = e.touches[0].clientY - pinoraPopupTouchStartYRef.current;
                if (dy > 0) {
                  e.preventDefault();
                  setPinoraPopupDragY(dy);
                }
              }}
              onTouchEnd={() => {
                const dy = pinoraPopupDragY;
                pinoraPopupTouchStartYRef.current = null;
                if (dy > 90) {
                  setPinoraPopupOpen(false);
                } else {
                  setPinoraPopupDragY(0);
                }
              }}
              onTouchCancel={() => {
                pinoraPopupTouchStartYRef.current = null;
                setPinoraPopupDragY(0);
              }}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-zinc-900/95 cursor-grab active:cursor-grabbing">
                <div className="w-11 h-1.5 rounded-full bg-white/30" />
              </div>
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/10 bg-zinc-900/95">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 shrink-0">
                    Pinora
                  </span>
                  <span className="text-xs text-zinc-200 truncate">
                    กดปุ่ม &quot;เปิดใน Studio OS&quot; ในรายการเพื่อดึงไฟล์เข้า Studio OS ทันที
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={getPinoraAppUrl()}
                    target="pinora_app"
                    rel="noopener"
                    title="เปิด Pinora ในแท็บเต็ม"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-white bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 transition-colors"
                  >
                    <ExternalLink size={14} />
                    <span className="hidden sm:inline">เปิดแท็บเต็ม</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setPinoraPopupOpen(false)}
                    title="ปิดหน้าต่าง Pinora"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-white bg-white/[0.06] hover:bg-rose-500/20 hover:text-rose-200 border border-white/10 transition-colors"
                  >
                    <X size={15} />
                    <span className="hidden sm:inline">ปิด</span>
                  </button>
                </div>
              </div>
            </div>
            <iframe
              src={getPinoraAppUrl()}
              title="Pinora"
              className="w-full flex-1 border-0 bg-zinc-950 overscroll-contain"
              allow="clipboard-read; clipboard-write"
            />
          </div>
        </div>
      )}

      {/* Android PWA Share Target File Destination Modal */}
      {pendingSharedFiles.length > 0 && (
        <div
          className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={clearPendingSharedFiles}
        >
          <div
            className="studio-panel w-full max-w-md p-5 space-y-4 border border-cyan-500/35 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-white">
                  รับไฟล์ที่แชร์มา {pendingSharedFiles.length} ไฟล์
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  เลือกเครื่องมือที่ต้องการส่งไฟล์ไปทำงานต่อ
                </p>
              </div>
              <button
                onClick={clearPendingSharedFiles}
                className="studio-btn !py-1 !px-2 text-xs !text-zinc-400"
              >
                <X size={14} />
              </button>
            </div>

            <div className="bg-[var(--bg-input)] rounded-lg p-2.5 space-y-1 max-h-28 overflow-y-auto text-xs">
              {pendingSharedFiles.slice(0, 5).map((f, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 text-[var(--text-primary)]">
                  <span className="truncate">{f.name}</span>
                  <span className="text-[10px] font-mono-code text-[var(--text-muted)] shrink-0">
                    {(f.size / (1024 * 1024) >= 1
                      ? `${(f.size / (1024 * 1024)).toFixed(1)} MB`
                      : `${Math.max(1, Math.round(f.size / 1024))} KB`)}
                  </span>
                </div>
              ))}
              {pendingSharedFiles.length > 5 && (
                <div className="text-[11px] text-cyan-400">
                  และอีก {pendingSharedFiles.length - 5} ไฟล์...
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                onClick={() => {
                  const files = [...pendingSharedFiles];
                  clearPendingSharedFiles();
                  void sendFilesToModule('media', files);
                }}
                className="studio-btn studio-btn-primary !py-2.5 text-xs justify-start"
              >
                <Layers size={15} /> แปลงไฟล์ & บีบอัด
              </button>
              <button
                onClick={() => {
                  const files = [...pendingSharedFiles];
                  clearPendingSharedFiles();
                  void sendFilesToModule('upscaler', files);
                }}
                className="studio-btn !py-2.5 text-xs justify-start !border-emerald-500/40 !text-emerald-300"
              >
                <Wand2 size={15} /> อัปคุณภาพ HD
              </button>
              <button
                onClick={() => {
                  const files = [...pendingSharedFiles];
                  clearPendingSharedFiles();
                  void sendFilesToModule('watermark', files);
                }}
                className="studio-btn !py-2.5 text-xs justify-start !border-amber-500/40 !text-amber-300"
              >
                <Copyright size={15} /> ใส่ลายน้ำ & AI
              </button>
              <button
                onClick={() => {
                  const files = [...pendingSharedFiles];
                  clearPendingSharedFiles();
                  void sendFilesToModule('renamer', files);
                }}
                className="studio-btn !py-2.5 text-xs justify-start !border-purple-500/40 !text-purple-300"
              >
                <Zap size={15} /> เปลี่ยนชื่อไฟล์
              </button>
              <button
                onClick={() => {
                  const files = [...pendingSharedFiles];
                  clearPendingSharedFiles();
                  void sendFilesToModule('pipeline', files);
                }}
                className="studio-btn !py-2.5 text-xs justify-start !border-emerald-500/40 !text-emerald-300"
              >
                <Workflow size={15} /> สูตรงานอัตโนมัติ
              </button>
              <button
                onClick={async () => {
                  const files = [...pendingSharedFiles];
                  clearPendingSharedFiles();
                  await addToVault(files, 'upload');
                  setVaultDrawerOpen(true);
                  notify(`บันทึก ${files.length} ไฟล์ลง Vault แล้ว`, 'success');
                }}
                className="studio-btn !py-2 text-xs justify-center sm:col-span-2"
              >
                <FolderArchive size={14} /> เก็บลง Vault ไว้ก่อน
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Task Queue Dock (Bottom Right on Desktop, Above Bottom Nav on Mobile) */}
      {tasks.length > 0 && (
        <div className="fixed bottom-[5.75rem] md:bottom-4 left-3 right-3 sm:left-auto sm:right-4 sm:w-80 z-50 space-y-2">
          {tasks.map((task) => {
            const elapsedSeconds = task.startedAt ? (Date.now() - task.startedAt) / 1000 : 0;
            const remainingSeconds = task.progress > 0 && task.progress < 99
              ? (elapsedSeconds * (100 - task.progress)) / task.progress
              : undefined;
            const showTaskTimer =
              (task.module === 'media' || task.module === 'upscaler') &&
              task.status === 'running' &&
              !task.detail?.includes('ใช้เวลา');
            return (
            <div key={task.id} className="studio-panel p-3 text-xs">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2 font-medium truncate">
                  {task.status === 'running' && (
                    <Loader2 size={14} className="animate-spin text-[var(--accent)] shrink-0" />
                  )}
                  {task.status === 'done' && (
                    <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
                  )}
                  {task.status === 'error' && (
                    <AlertCircle size={14} className="text-red-400 shrink-0" />
                  )}
                  <span className="truncate">{task.title}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-code text-[11px] text-[var(--text-secondary)]">
                    {task.progress}%
                  </span>
                  {task.status === 'running' && task.onCancel && (
                    <button
                      onClick={task.onCancel}
                      className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-red-500/20 text-red-300 border border-red-500/45 hover:bg-red-500/35 transition cursor-pointer"
                      title="ยกเลิกงานนี้"
                    >
                      ✕ ยกเลิก
                    </button>
                  )}
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                <div
                  className="h-full transition-all duration-200 rounded-full"
                  style={{
                    width: `${task.progress}%`,
                    background:
                      task.status === 'error'
                        ? '#ef4444'
                        : task.status === 'done'
                        ? '#10b981'
                        : 'var(--accent)',
                  }}
                />
              </div>
              {task.detail && (
                <div className="text-[11px] text-[var(--text-muted)] mt-1 truncate">
                  {task.detail}
                </div>
              )}
              {showTaskTimer && (
                <div className="text-[10px] text-[var(--text-secondary)] mt-1">
                  ใช้เวลา {formatTaskSeconds(elapsedSeconds)} •{' '}
                  {remainingSeconds === undefined
                    ? 'กำลังประเมินเวลาที่เหลือ'
                    : `จะเสร็จในอีก ${formatTaskSeconds(remainingSeconds)}`}
                </div>
              )}
            </div>
            );
          })}
        </div>
      )}

      {/* Toasts (Top Center on Mobile to avoid overlapping Task Dock & Bottom Nav, Bottom Center on Desktop) */}
      <div className="fixed top-16 md:top-auto md:bottom-4 left-1/2 -translate-x-1/2 z-[110] flex flex-col items-center gap-2 pointer-events-none max-w-[92vw]">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="studio-panel px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 pointer-events-none border-l-4 shadow-xl"
            style={{
              borderLeftColor:
                t.type === 'success'
                  ? '#10b981'
                  : t.type === 'error'
                  ? '#ef4444'
                  : t.type === 'warning'
                  ? '#f59e0b'
                  : 'var(--accent)',
            }}
          >
            <span>{t.message}</span>
          </div>
        ))}
      </div>

      {/* Overlays */}
      <CommandPalette />
      <VaultDrawer />
      <SettingsModal />
      <LightboxModal />
    </div>
  );
};
