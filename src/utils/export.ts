import JSZip from 'jszip';
import { saveAs } from 'file-saver';

export interface ExportFileEntry {
  name: string;
  blob: Blob;
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

function resolveUniqueNames(files: ExportFileEntry[], sanitize: (n: string) => string): { finalName: string; blob: Blob }[] {
  const usedLower = new Set<string>();
  return files.map((entry) => {
    const clean = sanitize(entry.name) || 'file';
    const dot = clean.lastIndexOf('.');
    const base = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    let candidate = clean;
    let n = 1;
    while (usedLower.has(candidate.toLowerCase())) {
      candidate = `${base}_${n++}${ext}`;
    }
    usedLower.add(candidate.toLowerCase());
    return { finalName: candidate, blob: entry.blob };
  });
}

export async function exportAsZip(
  files: ExportFileEntry[],
  zipName: string,
  compressionLevel = 6,
  onProgress?: (pct: number) => void
): Promise<void> {
  const zip = new JSZip();
  const unique = resolveUniqueNames(files, (n) => n.replace(/[\\/:*?"<>|]/g, '_'));

  for (const entry of unique) {
    zip.file(entry.finalName, entry.blob);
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
  const unique = resolveUniqueNames(files, (n) => n.replace(/[\\/:*?"<>|]/g, '_'));

  for (let i = 0; i < unique.length; i++) {
    const entry = unique[i];
    const fileHandle = await dirHandle.getFileHandle(entry.finalName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(entry.blob);
    await writable.close();
    onProgress?.(Math.round(((i + 1) / unique.length) * 100));
  }
  return true;
}
