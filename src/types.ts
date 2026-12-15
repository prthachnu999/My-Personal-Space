export type ModuleId =
  | 'hub'
  | 'media'
  | 'watermark'
  | 'renamer'
  | 'downloader'
  | 'pipeline';

export type ThemeId = 'obsidian' | 'cyber' | 'daylight';

export interface VaultItem {
  id: string;
  name: string;
  type: string;
  size: number;
  lastModified: number;
  blob: Blob;
  sourceModule: ModuleId | 'upload';
  createdAt: number;
  width?: number;
  height?: number;
}

export interface TaskItem {
  id: string;
  title: string;
  module: ModuleId;
  progress: number;
  status: 'running' | 'done' | 'error';
  startedAt?: number;
  detail?: string;
  onCancel?: () => void;
}

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

export type PreviewKind = 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'office';

export interface LightboxSlide {
  url: string;
  overlayUrl?: string;
  fallbackUrl?: string;
  title?: string;
  kind: PreviewKind;
  file?: File;
}

export interface LightboxMedia extends LightboxSlide {
  items?: LightboxSlide[];
  index?: number;
}

export interface ModuleMeta {
  id: ModuleId;
  name: string;
  thaiName: string;
  codeName: string;
  description: string;
  accent: string;
  shortcut: string;
}

export const MODULES: ModuleMeta[] = [
  {
    id: 'hub',
    name: 'Command Center',
    thaiName: 'หน้าหลัก',
    codeName: 'HUB',
    description: 'ศูนย์รวมระบบ ลากไฟล์เริ่มงานด่วน และสถานะอุปกรณ์จริง',
    accent: '#06b6d4',
    shortcut: '1',
  },
  {
    id: 'media',
    name: 'Media Forge',
    thaiName: 'แปลง & บีบอัด',
    codeName: 'MEDIA',
    description: 'แตก ZIP/PDF/HEIC/Office แปลงสกุล และบีบอัดรูป/วิดีโอพร้อมเทียบชัด Before/After',
    accent: '#a855f7',
    shortcut: '2',
  },
  {
    id: 'watermark',
    name: 'Watermark Titanium',
    thaiName: 'ใส่ลายน้ำ & AI',
    codeName: 'WATERMARK',
    description: 'สตูดิโอลายน้ำข้อความ/โลโก้ PNG, ตาราง Anti-AI และ Gemini AI',
    accent: '#f97316',
    shortcut: '3',
  },
  {
    id: 'renamer',
    name: 'Dark Repulser',
    thaiName: 'เปลี่ยนชื่อไฟล์',
    codeName: 'RENAMER',
    description: 'ตั้งกฎเปลี่ยนชื่อไฟล์หลายชั้น พร้อม Diff เปรียบเทียบและกันชื่อซ้ำ',
    accent: '#38bdf8',
    shortcut: '4',
  },
  {
    id: 'downloader',
    name: 'Kirito Downloader',
    thaiName: 'ดูด & ดาวน์โหลดสื่อ',
    codeName: 'DOWNLOADER',
    description: 'สแกนดึงสื่อข้ามโดเมน, Bookmarklet Pull และเชื่อมต่อ kirito_dl.py',
    accent: '#ef4444',
    shortcut: '5',
  },
  {
    id: 'pipeline',
    name: 'Workflow Pipeline',
    thaiName: 'สูตรงานอัตโนมัติ',
    codeName: 'PIPELINE',
    description: 'ต่อเครื่องมือหลายขั้นตอนรวดเดียว เช่น ย่อ → ลายน้ำ → บีบอัด → เปลี่ยนชื่อ',
    accent: '#eab308',
    shortcut: '6',
  },
];
