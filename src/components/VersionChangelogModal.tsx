import React from 'react';
import {
  X,
  Sparkles,
  ShieldCheck,
  Layers,
  Wand2,
  CloudDownload,
  Workflow,
} from 'lucide-react';

export const STUDIO_OS_VERSION = 'v10.2.0';
export const STUDIO_OS_RELEASE_DATE = '21 ธ.ค. 2026';

interface ChangelogEntry {
  version: string;
  date: string;
  badge?: string;
  title: string;
  items: string[];
}

const STUDIO_CAPABILITIES = [
  {
    icon: Layers,
    title: 'แปลงและบีบอัดไฟล์ 100% ในเครื่อง',
    desc: 'แปลงรูปภาพ (HEIC/WebP/PNG/JPG), บีบอัดวิดีโอ/เสียงด้วย FFmpeg WASM และสร้าง PDF/ZIP โดยไม่อัปโหลดขึ้นเซิร์ฟเวอร์',
  },
  {
    icon: Wand2,
    title: 'อัปสเกลภาพ/วิดีโอ & เอกสาร Office HD',
    desc: 'เพิ่มความคมชัดภาพ วิดีโอ 2K/4K และเอกสาร .pptx / .docx / .xlsx พร้อมโหมดเปรียบเทียบก่อน-หลังและซูมตรวจละเอียด',
  },
  {
    icon: CloudDownload,
    title: 'ลบลายน้ำ AI, เปลี่ยนชื่อชุดใหญ่ & ดาวน์โหลดสื่อ',
    desc: 'ใส่/ลบลายน้ำด้วย Gemini AI, เปลี่ยนชื่อไฟล์ทีละหลายไฟล์ และดึงวิดีโอ/สตรีม HLS พร้อมเชื่อมต่อ Companion',
  },
  {
    icon: Workflow,
    title: 'Pipeline อัตโนมัติ, Vault & เชื่อมต่อ Pinora',
    desc: 'ส่งต่อไฟล์ข้ามเครื่องมือผ่าน File Vault และรับ-ส่งไฟล์กับ Pinora ได้ทันทีผ่านหน้าต่างป๊อปอัปในแอป',
  },
];

const STUDIO_CHANGELOG: ChangelogEntry[] = [
  {
    version: 'v10.2.0',
    date: '21 ธ.ค. 2026',
    badge: 'ล่าสุด',
    title: 'แก้ปัดลงรีเฟรชบนมือถือ, ระบบป้องกันเว็บ & หน้าต่างเวอร์ชั่น',
    items: [
      'ปิดการรีเฟรชเว็บอัตโนมัติ (Pull-to-Refresh) ขณะเลื่อนหรือปัดลงในหน้าต่างป๊อปอัปบนมือถือ',
      'เพิ่มท่าปัดลง (Swipe Down) ที่แถบด้านบนของป๊อปอัป Pinora เพื่อปิดหน้าต่างได้ลื่นเหมือนแอปมือถือ',
      'เพิ่มระบบป้องกันการก็อปเว็บ/คลิกขวา/ดูดโค้ด และบล็อก AI Bot Crawlers (robots.txt + meta noai)',
      'เพิ่มปุ่มแชร์ออกแอปอื่น (Web Share API) ในเมนูส่งต่อของทุกโมดูลและใน File Vault',
      'เพิ่มหน้าต่างรายละเอียดเวอร์ชั่น แสดงความสามารถหลักของ Studio OS และประวัติการอัปเดตครบทุกเวอร์ชั่น',
    ],
  },
  {
    version: 'v10.1.0',
    date: '20 ธ.ค. 2026',
    title: 'เชื่อมต่อ Pinora สองทาง & แก้บัคครบทุกโมดูล',
    items: [
      'เพิ่มป๊อปอัป Pinora ในแอป (Bottom Sheet บนมือถือ) สำหรับดึงไฟล์เข้า Studio OS และส่งไฟล์กลับเก็บทันที',
      'ปรับปรุงความเสถียรของ Office, Media, Upscaler, HLS Downloader, Watermark, Renamer และ Pipeline',
    ],
  },
  {
    version: 'v10.0.0',
    date: '16–17 ธ.ค. 2026',
    title: 'เปิดตัว Studio OS V10 พร้อม Office HD & Offline FFmpeg WASM',
    items: [
      'ยกเครื่องดีไซน์ใหม่ 3 ธีม (Obsidian, Alicization Cyber, Daylight) และแถบนำทางมือถือ Fluid Notch',
      'เพิ่มหมวด Office HD (.pptx/.docx/.xlsx) พร้อมซูมล้อเมาส์และถ่างนิ้วซูมใน Lightbox',
      'ใช้ออฟไลน์ FFmpeg WASM สำหรับอัปสเกลบนมือถือและงาน 2K/4K พร้อมระบบอ่าน Metadata สื่อจริง',
    ],
  },
];

interface VersionChangelogModalProps {
  open: boolean;
  onClose: () => void;
}

export const VersionChangelogModal: React.FC<VersionChangelogModalProps> = ({ open, onClose }) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[115] bg-black/65 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overscroll-none"
      role="dialog"
      aria-modal="true"
      aria-label="รายละเอียดเวอร์ชั่น My Personal Space"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="studio-panel w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden border border-[var(--border-strong)]"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--border-subtle)] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent)]/30 flex items-center justify-center shrink-0">
              <Sparkles size={19} className="text-[var(--accent)]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-display font-bold text-base text-[var(--text-primary)]">
                  MY PERSONAL SPACE — Studio OS
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono-code font-semibold bg-[var(--accent-soft)] text-[var(--accent)]">
                  {STUDIO_OS_VERSION}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  อัปเดต {STUDIO_OS_RELEASE_DATE}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] truncate">
                พื้นที่จัดการไฟล์ส่วนตัวครบวงจร ประมวลผลในเครื่อง 100%
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างเวอร์ชั่น"
            className="studio-btn !p-1.5"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6 overscroll-contain">
          {/* Capabilities */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
              <ShieldCheck size={15} className="text-emerald-400" />
              <span>Studio OS ทำอะไรได้บ้าง?</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {STUDIO_CAPABILITIES.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div
                    key={cap.title}
                    className="studio-elevated p-3.5 space-y-1"
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                      <Icon size={15} className="text-[var(--accent)] shrink-0" />
                      <span>{cap.title}</span>
                    </div>
                    <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                      {cap.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Changelog */}
          <section className="space-y-3">
            <div className="text-xs font-semibold text-[var(--text-secondary)]">
              ประวัติการอัปเดต (Changelog)
            </div>
            <div className="space-y-3">
              {STUDIO_CHANGELOG.map((entry) => (
                <div key={entry.version} className="studio-elevated p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-mono-code font-bold">
                        {entry.version}
                      </span>
                      {entry.badge && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[10px] font-semibold">
                          {entry.badge}
                        </span>
                      )}
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {entry.title}
                      </span>
                    </div>
                    <span className="text-[11px] text-[var(--text-muted)]">{entry.date}</span>
                  </div>
                  <ul className="space-y-1.5 pl-4 list-disc text-xs text-[var(--text-secondary)] leading-relaxed">
                    {entry.items.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 text-[11.5px] text-[var(--text-muted)] shrink-0">
          <span>เว็บแอปอัปเดตอัตโนมัติเมื่อรีเฟรชหน้าเว็บ (ไม่ต้องติดตั้งใหม่)</span>
          <button
            type="button"
            onClick={onClose}
            className="studio-btn studio-btn-primary text-xs"
          >
            ปิด
          </button>
        </div>
      </div>
    </div>
  );
};
