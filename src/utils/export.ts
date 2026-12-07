import JSZip from 'jszip';
import { saveAs } from 'file-saver';

export interface ExportFileEntry {
  name: string;
  blob: Blob;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function exportAsZip(
  files: ExportFileEntry[],
  zipName: string,
  compressionLevel = 6,
  onProgress?: (pct: number) => void
): Promise<void> {
  const zip = new JSZip();
  const usedNames = new Map<string, number>();

  for (const entry of files) {
    let finalName = entry.name;
    const count = usedNames.get(finalName) || 0;
    if (count > 0) {
      const dot = finalName.lastIndexOf('.');
      finalName =
        dot > 0
          ? `${finalName.slice(0, dot)}_${count}${finalName.slice(dot)}`
          : `${finalName}_${count}`;
    }
    usedNames.set(entry.name, count + 1);
    zip.file(finalName, entry.blob);
  }

  const blob = await zip.generateAsync(
    {
      type: 'blob',
      compression: compressionLevel > 0 ? 'DEFLATE' : 'STORE',
      compressionOptions: { level: compressionLevel },
    },
    (meta) => onProgress?.(Math.round(meta.percent))
  );

  saveAs(blob, zipName.endsWith('.zip') ? zipName : `${zipName}.zip`);
}

export async function exportToFolder(
  files: ExportFileEntry[],
  onProgress?: (pct: number) => void
): Promise<boolean> {
  if (!supportsDirectoryPicker()) return false;
  const picker = (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
  const dirHandle = await picker();

  for (let i = 0; i < files.length; i++) {
    const entry = files[i];
    const safeName = entry.name.replace(/[\\/:*?"<>|]/g, '_');
    const fileHandle = await dirHandle.getFileHandle(safeName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(entry.blob);
    await writable.close();
    onProgress?.(Math.round(((i + 1) / files.length) * 100));
  }
  return true;
}
