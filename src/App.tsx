import React, { Suspense, lazy, useEffect, useState } from 'react';
import { AppProvider, useApp } from './store/AppContext';
import { StudioShell } from './app/StudioShell';
import { HubModule } from './modules/hub/HubModule';
import { ModuleId } from './types';

const MediaForgeModule = lazy(() =>
  import('./modules/media/MediaForgeModule').then((m) => ({ default: m.MediaForgeModule }))
);
const UpscalerModule = lazy(() =>
  import('./modules/upscaler/UpscalerModule').then((m) => ({ default: m.UpscalerModule }))
);
const WatermarkModule = lazy(() =>
  import('./modules/watermark/WatermarkModule').then((m) => ({ default: m.WatermarkModule }))
);
const RenamerModule = lazy(() =>
  import('./modules/renamer/RenamerModule').then((m) => ({ default: m.RenamerModule }))
);
const DownloaderModule = lazy(() =>
  import('./modules/downloader/DownloaderModule').then((m) => ({ default: m.DownloaderModule }))
);
const PipelineModule = lazy(() =>
  import('./modules/pipeline/PipelineModule').then((m) => ({ default: m.PipelineModule }))
);

const MODULE_VIEWS: { id: ModuleId; Component: React.ComponentType }[] = [
  { id: 'hub', Component: HubModule },
  { id: 'media', Component: MediaForgeModule },
  { id: 'upscaler', Component: UpscalerModule },
  { id: 'watermark', Component: WatermarkModule },
  { id: 'renamer', Component: RenamerModule },
  { id: 'downloader', Component: DownloaderModule },
  { id: 'pipeline', Component: PipelineModule },
];

const ModuleSkeleton: React.FC = () => (
  <div className="space-y-4 animate-pulse py-2" aria-busy="true" aria-label="กำลังโหลดโมดูล">
    <div className="h-8 w-56 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div className="h-32 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
      <div className="h-32 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
      <div className="h-32 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
    </div>
    <div className="h-64 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]" />
  </div>
);

const ActiveWorkspace: React.FC = () => {
  const { activeModule } = useApp();
  const [visited, setVisited] = useState<Set<ModuleId>>(() => new Set([activeModule]));

  useEffect(() => {
    setVisited((prev) => {
      if (prev.has(activeModule)) return prev;
      const next = new Set(prev);
      next.add(activeModule);
      return next;
    });
  }, [activeModule]);

  return (
    <>
      {MODULE_VIEWS.map(({ id, Component }) => {
        if (!visited.has(id)) return null;
        return (
          <div
            key={id}
            className={activeModule === id ? 'block animate-slide-up' : 'hidden'}
          >
            <Suspense fallback={<ModuleSkeleton />}>
              <Component />
            </Suspense>
          </div>
        );
      })}
    </>
  );
};

export const App: React.FC = () => (
  <AppProvider>
    <StudioShell>
      <ActiveWorkspace />
    </StudioShell>
  </AppProvider>
);

export default App;
