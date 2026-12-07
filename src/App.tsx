import React from 'react';
import { AppProvider, useApp } from './store/AppContext';
import { StudioShell } from './app/StudioShell';
import { HubModule } from './modules/hub/HubModule';
import { RenamerModule } from './modules/renamer/RenamerModule';
import { WatermarkModule } from './modules/watermark/WatermarkModule';
import { ConverterModule } from './modules/converter/ConverterModule';
import { CompressorModule } from './modules/compressor/CompressorModule';
import { DownloaderModule } from './modules/downloader/DownloaderModule';
import { PipelineModule } from './modules/pipeline/PipelineModule';
import { ModuleId } from './types';

const MODULE_VIEWS: { id: ModuleId; Component: React.FC }[] = [
  { id: 'hub', Component: HubModule },
  { id: 'renamer', Component: RenamerModule },
  { id: 'watermark', Component: WatermarkModule },
  { id: 'converter', Component: ConverterModule },
  { id: 'compressor', Component: CompressorModule },
  { id: 'downloader', Component: DownloaderModule },
  { id: 'pipeline', Component: PipelineModule },
];

const ActiveWorkspace: React.FC = () => {
  const { activeModule } = useApp();

  // Keep all modules mounted so switching tabs NEVER loses loaded files or progress
  return (
    <>
      {MODULE_VIEWS.map(({ id, Component }) => (
        <div key={id} className={activeModule === id ? 'block' : 'hidden'}>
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
