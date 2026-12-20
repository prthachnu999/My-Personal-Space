import { isAudioFile, isVideoFile } from './videoCompress';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(idx + 1).toLowerCase() : '';
}

export function getBaseName(filename: string): string {
  const idx = filename.lastIndexOf('.');
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function todayStamp(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

export function inferBestModuleForFiles(files: File[]): 'media' | 'watermark' | 'renamer' {
  if (!files.length) return 'renamer';
  const exts = files.map((f) => getExtension(f.name));
  if (
    exts.some((e) => ['heic', 'heif', 'pdf', 'zip', 'docx', 'pptx', 'xlsx'].includes(e)) ||
    files.some((f) => isVideoFile(f) || isAudioFile(f))
  ) {
    return 'media';
  }
  if (files.every((f) => f.type.startsWith('image/') || /^(png|jpe?g|webp|gif|bmp|avif|ico|svg)$/.test(getExtension(f.name)))) return 'watermark';
  return 'renamer';
}
