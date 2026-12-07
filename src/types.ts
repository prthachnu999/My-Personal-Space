export type ModuleId =
  | 'hub'
  | 'renamer'
  | 'watermark'
  | 'converter'
  | 'compressor'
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
  progress: number; // 0-100
  status: 'running' | 'done' | 'error';
  detail?: string;
}

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

export interface LightboxMedia {
  url: string;
  title?: string;
  kind: 'image' | 'video' | 'audio';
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
    id: 'renamer',
    name: 'Dark Repulser',
    thaiName: 'เปลี่ยนชื่อไฟล์',
    codeName: 'RENAMER',
    description: 'ตั้งกฎเปลี่ยนชื่อไฟล์หลายชั้น พร้อม Diff เปรียบเทียบและกันชื่อซ้ำ',
    accent: '#38bdf8',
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
    id: 'converter',
    name: 'Elucidator',
    thaiName: 'แปลง & แยกไฟล์',
    codeName: 'CONVERTER',
    description: 'แปลง JPG/PNG/WebP/AVIF/ICO/PDF/DOCX/PPTX และแตก ZIP/HEIC/PDF',
    accent: '#a855f7',
    shortcut: '4',
  },
  {
    id: 'compressor',
    name: 'Compressor Master',
    thaiName: 'บีบอัดไฟล์ & วิดีโอ',
    codeName: 'COMPRESSOR',
    description: 'ย่อขนาดรูป/วิดีโอ/เอกสาร พร้อมสไลเดอร์เทียบชัด Before/After',
    accent: '#14b8a6',
    shortcut: '5',
  },
  {
    id: 'downloader',
    name: 'Kirito Downloader',
    thaiName: 'ดูด & ดาวน์โหลดสื่อ',
    codeName: 'DOWNLOADER',
    description: 'สแกนดึงสื่อข้ามโดเมน, Bookmarklet Pull และเชื่อมต่อ kirito_dl.py',
    accent: '#ef4444',
    shortcut: '6',
  },
  {
    id: 'pipeline',
    name: 'Workflow Pipeline',
    thaiName: 'สูตรงานอัตโนมัติ',
    codeName: 'PIPELINE',
    description: 'ต่อเครื่องมือหลายขั้นตอนรวดเดียว เช่น แปลง → ลายน้ำ → บีบอัด → เปลี่ยนชื่อ',
    accent: '#eab308',
    shortcut: '7',
  },
];
