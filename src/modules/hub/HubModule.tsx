import React, { useEffect, useState } from 'react';
import {
  Zap,
  Copyright,
  Layers,
  Wand2,
  Minimize2,
  CloudDownload,
  Workflow,
  BatteryCharging,
  Battery,
  Wifi,
  WifiOff,
  HardDrive,
  Cpu,
  ArrowRight,
  FolderArchive,
  Sparkles,
} from 'lucide-react';
import { MODULES, ModuleId } from '../../types';
import { useApp } from '../../store/AppContext';
import { DropZone } from '../../components/DropZone';
import { formatBytes, inferBestModuleForFiles } from '../../utils/format';

const CARD_ICONS: Partial<Record<ModuleId, React.ReactNode>> = {
  media: <Layers size={20} />,
  upscaler: <Wand2 size={20} />,
  watermark: <Copyright size={20} />,
  renamer: <Zap size={20} />,
  downloader: <CloudDownload size={20} />,
  pipeline: <Workflow size={20} />,
};

export const HubModule: React.FC = () => {
  const { setActiveModule, sendFilesToModule, vault, setVaultDrawerOpen } = useApp();

  const [battery, setBattery] = useState<{ level: number; charging: boolean } | null>(null);
  const [online, setOnline] = useState<boolean>(navigator.onLine);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const cpuCores = navigator.hardwareConcurrency || 0;

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{
        level: number;
        charging: boolean;
        addEventListener: (ev: string, fn: () => void) => void;
      }>;
    };

    let batteryObj: {
      level: number;
      charging: boolean;
      addEventListener: (ev: string, fn: () => void) => void;
      removeEventListener?: (ev: string, fn: () => void) => void;
    } | null = null;
    let batterySync: (() => void) | null = null;
    let disposed = false;

    if (nav.getBattery) {
      nav
        .getBattery()
        .then((b) => {
          if (disposed) return;
          batteryObj = b;
          batterySync = () => setBattery({ level: Math.round(b.level * 100), charging: b.charging });
          batterySync();
          b.addEventListener('levelchange', batterySync);
          b.addEventListener('chargingchange', batterySync);
        })
        .catch(() => {});
    }

    if (navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((est) => {
          if (!disposed) setStorage({ usage: est.usage || 0, quota: est.quota || 0 });
        })
        .catch(() => {});
    }

    return () => {
      disposed = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (batteryObj && batterySync && batteryObj.removeEventListener) {
        batteryObj.removeEventListener('levelchange', batterySync);
        batteryObj.removeEventListener('chargingchange', batterySync);
      }
    };
  }, [vault.length]);

  const handleOmniDrop = async (files: File[]) => {
    const best = inferBestModuleForFiles(files);
    await sendFilesToModule(best, files, true);
  };

  const toolModules = MODULES.filter((m) => m.id !== 'hub');

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <section className="studio-panel p-6 md:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="relative shrink-0">
            <img
              src="./assets/avatar-dark.webp"
              alt="Porathat_012"
              width={80}
              height={80}
              decoding="async"
              className="w-16 h-16 md:w-20 md:h-20 rounded-2xl object-cover border-2 border-[var(--accent)] shadow-lg"
            />
            <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-emerald-400 border-2 border-[var(--bg-surface)]" />
          </div>
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-code px-2 py-0.5 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] mb-1.5">
              <Sparkles size={12} /> STUDIO OS V10 • ALL-IN-ONE WORKSPACE
            </div>
            <h1 className="font-display text-2xl md:text-3xl font-bold tracking-tight">
              Command Center
            </h1>
            <p className="text-xs md:text-sm text-[var(--text-secondary)] mt-0.5">
              พื้นที่จัดการไฟล์ส่วนตัวแบบครบวงจร ประมวลผลในเครื่อง 100% ส่งต่อไฟล์ข้ามเครื่องมือได้ทันที
            </p>
          </div>
        </div>

        {/* Real Device Telemetry */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 lg:w-[460px] shrink-0">
          <div className="studio-elevated p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              {online ? (
                <Wifi size={13} className="text-emerald-400" />
              ) : (
                <WifiOff size={13} className="text-red-400" />
              )}
              <span>เครือข่าย</span>
            </div>
            <div className="font-mono-code text-sm font-semibold mt-1">
              {online ? 'ONLINE' : 'OFFLINE'}
            </div>
          </div>

          <div className="studio-elevated p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              {battery?.charging ? (
                <BatteryCharging size={13} className="text-amber-400" />
              ) : (
                <Battery size={13} className="text-amber-400" />
              )}
              <span>แบตเตอรี่</span>
            </div>
            <div className="font-mono-code text-sm font-semibold mt-1">
              {battery ? `${battery.level}%` : 'AC / N/A'}
            </div>
          </div>

          <div className="studio-elevated p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <Cpu size={13} className="text-purple-400" />
              <span>CPU Threads</span>
            </div>
            <div className="font-mono-code text-sm font-semibold mt-1">
              {cpuCores ? `${cpuCores} Cores` : 'N/A'}
            </div>
          </div>

          <div className="studio-elevated p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <HardDrive size={13} className="text-cyan-400" />
              <span>Browser Vault</span>
            </div>
            <div className="font-mono-code text-sm font-semibold mt-1 truncate">
              {storage ? formatBytes(storage.usage) : '0 B'}
            </div>
          </div>
        </div>
      </section>

      {/* Quick Omni-Drop */}
      <section className="studio-panel p-5">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="font-semibold text-sm">Quick Drop Omni-Box</h2>
            <p className="text-xs text-[var(--text-muted)]">
              ลากไฟล์ใดก็ได้มาวางที่นี่ ระบบจะเลือกเครื่องมือที่เหมาะที่สุดให้อัตโนมัติ (HEIC/PDF → แปลงไฟล์, วิดีโอ → บีบอัด, รูปภาพ → ลายน้ำ)
            </p>
          </div>
          {vault.length > 0 && (
            <button
              onClick={() => setVaultDrawerOpen(true)}
              className="studio-btn text-xs shrink-0"
            >
              <FolderArchive size={14} className="text-[var(--accent)]" />
              คลังไฟล์ ({vault.length})
            </button>
          )}
        </div>
        <DropZone
          onFiles={handleOmniDrop}
          title="ลากไฟล์มาวางเพื่อเริ่มงานทันที"
          subtitle="รองรับรูปภาพ (JPG/PNG/WebP/HEIC), วิดีโอ (MP4/MKV/MOV/WebM), เสียง (MP3/WAV/M4A), PDF, ZIP และ Office"
          compact
        />
      </section>

      {/* Module Bento Grid */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display font-semibold text-sm uppercase tracking-wider text-[var(--text-secondary)]">
            เครื่องมือทั้งหมด (Studio Modules)
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            กด <kbd className="font-mono-code px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Ctrl+K</kbd> เพื่อสลับอย่างรวดเร็ว
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {toolModules.map((mod) => (
            <button
              key={mod.id}
              onClick={() => setActiveModule(mod.id)}
              className="studio-panel p-5 text-left group hover:border-[var(--border-strong)] transition-all flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105"
                  style={{
                    background: `${mod.accent}20`,
                    color: mod.accent,
                    border: `1px solid ${mod.accent}44`,
                  }}
                >
                  {CARD_ICONS[mod.id]}
                </div>
                <span className="text-[11px] font-mono-code px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                  Alt+{mod.shortcut}
                </span>
              </div>

              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-base text-[var(--text-primary)]">
                    {mod.thaiName}
                  </h3>
                  <span
                    className="text-[11px] font-mono-code font-medium"
                    style={{ color: mod.accent }}
                  >
                    {mod.name}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                  {mod.description}
                </p>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)] text-xs font-medium text-[var(--text-muted)] group-hover:text-[var(--text-primary)] transition">
                <span>เปิดหน้าต่างทำงาน</span>
                <ArrowRight
                  size={15}
                  className="transition-transform group-hover:translate-x-1"
                  style={{ color: mod.accent }}
                />
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
