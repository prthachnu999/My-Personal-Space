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

const ActiveWorkspace: React.FC = () => {
  const { activeModule } = useApp();

  switch (activeModule) {
    case 'renamer':
      return <RenamerModule />;
    case 'watermark':
      return <WatermarkModule />;
    case 'converter':
      return <ConverterModule />;
    case 'compressor':
      return <CompressorModule />;
    case 'downloader':
      return <DownloaderModule />;
    case 'pipeline':
      return <PipelineModule />;
    case 'hub':
    default:
      return <HubModule />;
  }
};

export const App: React.FC = () => (
  <AppProvider>
    <StudioShell>
      <ActiveWorkspace />
    </StudioShell>
  </AppProvider>
);

export default App;
