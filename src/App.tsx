import React from 'react';
import { AppProvider, useApp } from './store/AppContext';
import { StudioShell } from './app/StudioShell';
import { HubModule } from './modules/hub/HubModule';
import { MediaForgeModule } from './modules/media/MediaForgeModule';
import { WatermarkModule } from './modules/watermark/WatermarkModule';
import { RenamerModule } from './modules/renamer/RenamerModule';
import { DownloaderModule } from './modules/downloader/DownloaderModule';
import { PipelineModule } from './modules/pipeline/PipelineModule';
import { ModuleId } from './types';

const MODULE_VIEWS: { id: ModuleId; Component: React.FC }[] = [
  { id: 'hub', Component: HubModule },
  { id: 'media', Component: MediaForgeModule },
  { id: 'watermark', Component: WatermarkModule },
  { id: 'renamer', Component: RenamerModule },
  { id: 'downloader', Component: DownloaderModule },
  { id: 'pipeline', Component: PipelineModule },
];

const ActiveWorkspace: React.FC = () => {
  const { activeModule } = useApp();

  return (
    <>
      {MODULE_VIEWS.map(({ id, Component }) => (
        <div
          key={id}
          className={activeModule === id ? 'block animate-slide-up' : 'hidden'}
        >
          <Component />
        </div>
      ))}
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
