import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LightboxMedia, ModuleId, TaskItem, ThemeId, ToastItem, VaultItem } from '../types';
import { uid } from '../utils/format';
import { SFX } from '../utils/sfx';
import { vaultClear, vaultDelete, vaultGetAll, vaultPutMany } from './vaultDb';
import {
  bridgePayloadsToFiles,
  sendCrossAppTransfer,
  subscribeCrossAppBridge,
} from '../utils/crossAppBridge';

interface IncomingHandoff {
  target: ModuleId;
  files: File[];
  nonce: number;
}

interface AppContextValue {
  activeModule: ModuleId;
  setActiveModule: (m: ModuleId) => void;
  theme: ThemeId;
  setTheme: (t: ThemeId) => void;
  soundEnabled: boolean;
  toggleSound: () => void;
  vault: VaultItem[];
  addToVault: (files: File[], sourceModule?: ModuleId | 'upload') => Promise<VaultItem[]>;
  removeFromVault: (id: string) => Promise<void>;
  clearVault: () => Promise<void>;
  handoff: IncomingHandoff | null;
  sendFilesToModule: (target: ModuleId, files: File[], saveToVault?: boolean) => Promise<void>;
  consumeHandoff: (moduleId: ModuleId) => File[] | null;
  tasks: TaskItem[];
  startTask: (title: string, module: ModuleId, detail?: string, onCancel?: () => void) => string;
  updateTask: (id: string, patch: Partial<TaskItem>) => void;
  finishTask: (id: string, status?: 'done' | 'error', detail?: string) => void;
  toasts: ToastItem[];
  notify: (message: string, type?: ToastItem['type']) => void;
  lightbox: LightboxMedia | null;
  setLightbox: (media: LightboxMedia | null) => void;
  commandOpen: boolean;
  setCommandOpen: (v: boolean) => void;
  vaultDrawerOpen: boolean;
  setVaultDrawerOpen: (v: boolean) => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  geminiApiKey: string;
  setGeminiApiKey: (k: string) => void;
  geminiModel: string;
  setGeminiModel: (m: string) => void;
  companionUrl: string;
  setCompanionUrl: (u: string) => void;
  pendingSharedFiles: File[];
  clearPendingSharedFiles: () => void;
  sendFilesToPinora: (files: File[], meta?: { title?: string; url?: string; text?: string }) => Promise<void>;
  pinoraPopupOpen: boolean;
  setPinoraPopupOpen: (v: boolean) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function parseInitialModule(): ModuleId {
  const qs = new URLSearchParams(window.location.search);
  if (qs.has('autodl') || qs.has('lite') || qs.has('share_url') || qs.has('share_text')) {
    return 'downloader';
  }
  const hash = window.location.hash.replace('#', '').toLowerCase();
  const map: Record<string, ModuleId> = {
    hub: 'hub',
    media: 'media',
    elu: 'media',
    converter: 'media',
    cmp: 'media',
    compressor: 'media',
    hd: 'upscaler',
    upscaler: 'upscaler',
    enhance: 'upscaler',
    quality: 'upscaler',
    wm: 'watermark',
    watermark: 'watermark',
    dr: 'renamer',
    renamer: 'renamer',
    dl: 'downloader',
    downloader: 'downloader',
    pipe: 'pipeline',
    pipeline: 'pipeline',
  };
  return map[hash] || 'hub';
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeModule, setActiveModuleState] = useState<ModuleId>(parseInitialModule);
  const [theme, setThemeState] = useState<ThemeId>(
    () => (localStorage.getItem('mps_theme') as ThemeId) || 'obsidian'
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(SFX.enabled);
  const [vault, setVault] = useState<VaultItem[]>([]);
  const [handoff, setHandoff] = useState<IncomingHandoff | null>(null);
  const [pinoraPopupOpen, setPinoraPopupOpen] = useState<boolean>(false);
  const lastConsumedHandoffRef = useRef<number>(0);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [lightbox, setLightbox] = useState<LightboxMedia | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [vaultDrawerOpen, setVaultDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingSharedFiles, setPendingSharedFiles] = useState<File[]>([]);
  const clearPendingSharedFiles = useCallback(() => setPendingSharedFiles([]), []);

  const [geminiApiKey, setGeminiApiKeyState] = useState(
    () => localStorage.getItem('gemini_api_key') || ''
  );
  const [geminiModel, setGeminiModelState] = useState(() => {
    const saved = localStorage.getItem('mps_gemini_model');
    if (!saved || saved === 'gemini-2.0-flash') {
      return 'gemini-3.5-flash-lite';
    }
    return saved;
  });
  const [companionUrl, setCompanionUrlState] = useState(
    () => localStorage.getItem('mps_companion_url') || 'http://127.0.0.1:8765'
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('mps_theme', theme);
  }, [theme]);

  useEffect(() => {
    vaultGetAll().then(setVault);
  }, []);

  // Load files handed off from Android PWA Share Target (POST -> sw.js -> Cache Storage)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('shared_files') !== '1') return;
    try {
      const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.hash}`;
      window.history.replaceState({}, '', cleanUrl);
    } catch {
      // ignore
    }
    (async () => {
      try {
        if (!('caches' in window)) return;
        const cache = await caches.open('personal-space-shared-files');
        const mfRes = await cache.match('/__krt_shared_manifest.json');
        if (!mfRes) return;
        const manifest: { key: string; name: string; type: string; lastModified?: number }[] = await mfRes.json();
        const loaded: File[] = [];
        for (const entry of manifest) {
          const fileRes = await cache.match(entry.key);
          if (!fileRes) continue;
          const blob = await fileRes.blob();
          loaded.push(
            new File([blob], entry.name, {
              type: entry.type || blob.type || 'application/octet-stream',
              lastModified: entry.lastModified || Date.now(),
            })
          );
        }
        await caches.delete('personal-space-shared-files');
        if (loaded.length > 0) {
          setPendingSharedFiles(loaded);
        }
      } catch {
        // ignore cache read errors
      }
    })();
  }, []);

  useEffect(() => {
    const onHash = () => setActiveModuleState(parseInitialModule());
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);

  const setActiveModule = useCallback((m: ModuleId) => {
    SFX.play('click');
    setActiveModuleState(m);
    if (window.location.hash !== `#${m}`) {
      window.history.pushState({ module: m }, '', `#${m}`);
    }
  }, []);

  const setTheme = useCallback((t: ThemeId) => {
    SFX.play('click');
    setThemeState(t);
  }, []);

  const notify = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    if (type === 'success') SFX.play('success');
    if (type === 'error') SFX.play('error');
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const toggleSound = useCallback(() => {
    const next = !soundEnabled;
    SFX.setEnabled(next);
    setSoundEnabled(next);
    notify(next ? 'เปิดเสียงเอฟเฟกต์แล้ว' : 'ปิดเสียงเอฟเฟกต์แล้ว', 'info');
  }, [soundEnabled, notify]);

  const addToVault = useCallback(
    async (files: File[], sourceModule: ModuleId | 'upload' = 'upload') => {
      const now = Date.now();
      // Deduplicate within the incoming batch and against existing Vault items (same name + size + type)
      const existing = await vaultGetAll();
      const existingByKey = new Map<string, VaultItem>();
      for (const item of existing) {
        const key = `${item.name}|${item.size}|${item.type}`;
        if (!existingByKey.has(key)) existingByKey.set(key, item);
      }

      const items: VaultItem[] = [];
      const seenBatch = new Set<string>();
      const replacedIds = new Set<string>();

      for (const f of files) {
        const type = f.type || 'application/octet-stream';
        const key = `${f.name}|${f.size}|${type}`;
        if (seenBatch.has(key)) continue;
        seenBatch.add(key);

        const dup = existingByKey.get(key);
        const id = dup ? dup.id : uid('vf');
        if (dup) replacedIds.add(dup.id);

        items.push({
          id,
          name: f.name,
          type,
          size: f.size,
          lastModified: f.lastModified || now,
          blob: f,
          sourceModule,
          createdAt: now,
        });
      }

      if (items.length === 0) return [];
      await vaultPutMany(items);
      setVault((prev) => [...items, ...prev.filter((v) => !replacedIds.has(v.id))]);
      return items;
    },
    []
  );

  const removeFromVault = useCallback(async (id: string) => {
    await vaultDelete(id);
    setVault((prev) => prev.filter((v) => v.id !== id));
  }, []);

  const clearVault = useCallback(async () => {
    await vaultClear();
    setVault([]);
    notify('ล้างคลังไฟล์ชั่วคราวเรียบร้อย', 'info');
  }, [notify]);

  const sendFilesToModule = useCallback(
    async (target: ModuleId, files: File[], saveToVault = true) => {
      if (!files.length) return;
      if (saveToVault) {
        await addToVault(files, activeModule);
      }
      setHandoff({ target, files, nonce: Date.now() });
      setActiveModule(target);
      notify(`ส่งต่อ ${files.length} ไฟล์ไปยัง ${target.toUpperCase()} แล้ว`, 'success');
    },
    [activeModule, addToVault, notify, setActiveModule]
  );

  const sendFilesToPinora = useCallback(
    async (files: File[], meta?: { title?: string; url?: string; text?: string }) => {
      if (!files.length && !meta?.url && !meta?.text) return;
      try {
        // When embedded inside Pinora's in-app popup modal, deliver directly to parent window without broadcasting or opening a new tab!
        const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
        const { targetUrl } = await sendCrossAppTransfer({
          from: 'mps',
          to: 'pinora',
          title: meta?.title,
          url: meta?.url,
          text: meta?.text,
          delivery: isEmbedded ? 'parent' : 'broadcast',
          files,
        });
        if (!isEmbedded) {
          window.open(targetUrl, 'pinora_app');
        }
        notify(
          files.length > 0
            ? isEmbedded
              ? `ส่งเก็บ ${files.length} ไฟล์เข้า Pinora แล้ว — ทำงานต่อได้เลย`
              : `ส่ง ${files.length} ไฟล์ไป Pinora แล้ว`
            : 'ส่งข้อมูลไป Pinora แล้ว',
          'success'
        );
      } catch {
        notify('ไม่สามารถส่งไฟล์ไป Pinora ได้', 'error');
      }
    },
    [notify]
  );

  // Receive direct files/links from Pinora via Shared IndexedDB + BroadcastChannel / Parent PostMessage
  useEffect(() => {
    return subscribeCrossAppBridge('mps', (transfer) => {
      const files = bridgePayloadsToFiles(transfer.files || []);
      if (files.length > 0) {
        setPinoraPopupOpen(false);
        const target = transfer.targetModule;
        if (
          target === 'media' ||
          target === 'upscaler' ||
          target === 'watermark' ||
          target === 'renamer' ||
          target === 'pipeline'
        ) {
          void sendFilesToModule(target, files, true);
        } else if (target === 'vault') {
          void addToVault(files, 'upload').then(() => {
            setVaultDrawerOpen(true);
            notify(`รับ ${files.length} ไฟล์จาก Pinora ลง Vault แล้ว`, 'success');
          });
        } else {
          setPendingSharedFiles(files);
          notify(`รับ ${files.length} ไฟล์จาก Pinora แล้ว — เลือกเครื่องมือปลายทางได้เลย`, 'success');
        }
      } else if (transfer.url) {
        setPinoraPopupOpen(false);
        setActiveModule('downloader');
        window.dispatchEvent(
          new CustomEvent('mps:bridge-url', {
            detail: { url: transfer.url, title: transfer.title || '' },
          })
        );
        notify(`รับลิงก์จาก Pinora แล้ว`, 'success');
      }
    });
  }, [addToVault, notify, sendFilesToModule, setActiveModule]);

  const consumeHandoff = useCallback(
    (moduleId: ModuleId): File[] | null => {
      if (handoff && handoff.target === moduleId && handoff.nonce !== lastConsumedHandoffRef.current) {
        lastConsumedHandoffRef.current = handoff.nonce;
        const files = handoff.files;
        setHandoff(null);
        return files;
      }
      return null;
    },
    [handoff]
  );

  const startTask = useCallback((title: string, module: ModuleId, detail?: string, onCancel?: () => void) => {
    const id = uid('task');
    setTasks((prev) => [...prev, { id, title, module, progress: 0, status: 'running', startedAt: Date.now(), detail, onCancel }]);
    return id;
  }, []);

  const updateTask = useCallback((id: string, patch: Partial<TaskItem>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const finishTask = useCallback((id: string, status: 'done' | 'error' = 'done', detail?: string) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === id ? { ...t, progress: status === 'done' ? 100 : t.progress, status, detail } : t))
    );
    setTimeout(() => {
      setTasks((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const setGeminiApiKey = useCallback((k: string) => {
    setGeminiApiKeyState(k);
    localStorage.setItem('gemini_api_key', k);
  }, []);

  const setGeminiModel = useCallback((m: string) => {
    setGeminiModelState(m);
    localStorage.setItem('mps_gemini_model', m);
  }, []);

  const setCompanionUrl = useCallback((u: string) => {
    setCompanionUrlState(u);
    localStorage.setItem('mps_companion_url', u);
  }, []);

  // Global protection while any download / compress / convert task is running:
  // 1) Warn before closing/refreshing the tab (beforeunload)
  // 2) Keep screen awake via Screen Wake Lock API so mobile/laptop doesn't sleep mid-task
  useEffect(() => {
    const hasRunningTask = tasks.some((t) => t.status === 'running');
    if (!hasRunningTask) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'มีงานที่กำลังประมวลผลหรือดาวน์โหลดอยู่ หากปิดหน้านี้จะถูกยกเลิก';
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    let wakeSentinel: { release: () => Promise<void> } | null = null;
    const reqWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          wakeSentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // ignore unsupported or denied wake lock
      }
    };
    void reqWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible') void reqWakeLock();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVis);
      void wakeSentinel?.release().catch(() => {});
    };
  }, [tasks]);

  // Global keyboard shortcuts: Ctrl+K, Alt+1..7, Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setCommandOpen(false);
        setLightbox(null);
        setSettingsOpen(false);
        setPinoraPopupOpen(false);
      } else if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const idx = Number(e.key) - 1;
        const order: ModuleId[] = [
          'hub',
          'media',
          'upscaler',
          'watermark',
          'renamer',
          'downloader',
          'pipeline',
        ];
        if (idx >= 0 && idx < order.length) {
          e.preventDefault();
          setActiveModule(order[idx]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setActiveModule]);

  const contextValue = useMemo<AppContextValue>(
    () => ({
      activeModule,
      setActiveModule,
      theme,
      setTheme,
      soundEnabled,
      toggleSound,
      vault,
      addToVault,
      removeFromVault,
      clearVault,
      handoff,
      sendFilesToModule,
      consumeHandoff,
      tasks,
      startTask,
      updateTask,
      finishTask,
      toasts,
      notify,
      lightbox,
      setLightbox,
      commandOpen,
      setCommandOpen,
      vaultDrawerOpen,
      setVaultDrawerOpen,
      settingsOpen,
      setSettingsOpen,
      geminiApiKey,
      setGeminiApiKey,
      geminiModel,
      setGeminiModel,
      companionUrl,
      setCompanionUrl,
      pendingSharedFiles,
      clearPendingSharedFiles,
      sendFilesToPinora,
      pinoraPopupOpen,
      setPinoraPopupOpen,
    }),
    [
      activeModule,
      setActiveModule,
      theme,
      setTheme,
      soundEnabled,
      toggleSound,
      vault,
      addToVault,
      removeFromVault,
      clearVault,
      handoff,
      sendFilesToModule,
      consumeHandoff,
      tasks,
      startTask,
      updateTask,
      finishTask,
      toasts,
      notify,
      lightbox,
      commandOpen,
      vaultDrawerOpen,
      settingsOpen,
      geminiApiKey,
      setGeminiApiKey,
      geminiModel,
      setGeminiModel,
      companionUrl,
      setCompanionUrl,
      pendingSharedFiles,
      clearPendingSharedFiles,
      sendFilesToPinora,
      pinoraPopupOpen,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
