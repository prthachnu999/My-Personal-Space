import React, { useEffect, useRef, useState } from 'react';
import { Home, Layers, Copyright, Zap, LayoutGrid, X } from 'lucide-react';
import { ModuleId } from '../types';

export interface DockItem {
  id: ModuleId | 'more';
  label: string;
  accent: string;
  gradient: string;
  icon: React.ReactNode;
}

interface FluidNotchNavProps {
  activeModule: ModuleId;
  moreOpen: boolean;
  onSelectModule: (id: ModuleId) => void;
  onToggleMore: () => void;
}

const DOCK_ITEMS: DockItem[] = [
  {
    id: 'hub',
    label: 'หน้าหลัก',
    accent: '#06b6d4',
    gradient: 'linear-gradient(135deg, #22d3ee 0%, #0284c7 100%)',
    icon: <Home size={20} />,
  },
  {
    id: 'media',
    label: 'แปลง&บีบอัด',
    accent: '#a855f7',
    gradient: 'linear-gradient(135deg, #c084fc 0%, #7c3aed 100%)',
    icon: <Layers size={20} />,
  },
  {
    id: 'watermark',
    label: 'ลายน้ำ',
    accent: '#f97316',
    gradient: 'linear-gradient(135deg, #fb923c 0%, #ea580c 100%)',
    icon: <Copyright size={20} />,
  },
  {
    id: 'renamer',
    label: 'เปลี่ยนชื่อ',
    accent: '#38bdf8',
    gradient: 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)',
    icon: <Zap size={20} />,
  },
  {
    id: 'more',
    label: 'เพิ่มเติม',
    accent: '#ec4899',
    gradient: 'linear-gradient(135deg, #f43f5e 0%, #be185d 100%)',
    icon: <LayoutGrid size={20} />,
  },
];

export const FluidNotchNav: React.FC<FluidNotchNavProps> = ({
  activeModule,
  moreOpen,
  onSelectModule,
  onToggleMore,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const [barWidth, setBarWidth] = useState(380);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const sync = () => setBarWidth(el.clientWidth || 380);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const activeIdx = moreOpen
    ? 4
    : activeModule === 'hub'
    ? 0
    : activeModule === 'media'
    ? 1
    : activeModule === 'watermark'
    ? 2
    : activeModule === 'renamer'
    ? 3
    : 4;

  const displayIdx = hoveredIdx !== null ? hoveredIdx : activeIdx;
  const activeItem = DOCK_ITEMS[displayIdx];

  const count = DOCK_ITEMS.length;
  const slotW = barWidth / count;
  const targetX = (displayIdx + 0.5) * slotW;
  const dx = targetX - barWidth / 2;

  // SVG bar is 3x wider than visible dock, with the concave U-notch carved at exact center (1.5 * barWidth)
  const svgW = Math.max(900, barWidth * 3);
  const svgH = 62;
  const cx = svgW / 2;
  // Smooth concave U-pocket geometry matching TikTok #2 (flared shoulders + semicircular cradle)
  const notchHalf = 46;
  const notchDepth = 29;
  const notchPath = [
    `M 0 0`,
    `L ${cx - notchHalf} 0`,
    `C ${cx - 32} 0, ${cx - 27} ${notchDepth}, ${cx} ${notchDepth}`,
    `C ${cx + 27} ${notchDepth}, ${cx + 32} 0, ${cx + notchHalf} 0`,
    `L ${svgW} 0`,
    `L ${svgW} ${svgH}`,
    `L 0 ${svgH}`,
    `Z`,
  ].join(' ');

  const springTransition = 'transform 420ms cubic-bezier(0.34, 1.35, 0.64, 1)';

  return (
    <div
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,430px)] select-none"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      <div ref={barRef} className="relative h-[62px]">
        {/* Floating Circular Active/Hovered Orb */}
        <div
          aria-hidden="true"
          style={{
            transform: `translate3d(calc(-50% + ${dx}px), 0, 0)`,
            transition: springTransition,
            background: activeItem.gradient,
            boxShadow: `0 10px 24px -4px ${activeItem.accent}88, 0 2px 8px rgba(0,0,0,0.35)`,
          }}
          className="pointer-events-none absolute left-1/2 -top-[22px] w-[48px] h-[48px] rounded-full flex items-center justify-center text-white z-20"
        >
          <span key={activeItem.id + String(moreOpen)} className="animate-orb-icon flex items-center justify-center">
            {activeItem.id === 'more' && moreOpen ? <X size={20} /> : activeItem.icon}
          </span>
        </div>

        {/* Dock Body with Sliding Concave Wave Notch */}
        <div
          className="relative w-full h-full rounded-[26px] overflow-hidden"
          style={{
            boxShadow:
              '0 14px 36px rgba(0, 0, 0, 0.42), 0 0 0 1px var(--border-strong)',
          }}
        >
          <svg
            width={svgW}
            height={svgH}
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="absolute top-0 left-1/2 pointer-events-none"
            style={{
              transform: `translate3d(calc(-50% + ${dx}px), 0, 0)`,
              transition: springTransition,
            }}
          >
            <path d={notchPath} fill="var(--bg-surface)" />
          </svg>

          {/* Subtle bottom indicator accent line */}
          <div
            className="pointer-events-none absolute bottom-1.5 left-1/2 w-10 h-[3px] rounded-full opacity-55"
            style={{
              transform: `translate3d(calc(-50% + ${dx}px), 0, 0)`,
              transition: springTransition,
              background: activeItem.accent,
            }}
          />

          {/* Interactive Slot Buttons */}
          <div className="relative z-10 grid grid-cols-5 h-full">
            {DOCK_ITEMS.map((item, idx) => {
              const isFocused = displayIdx === idx;
              const isActive = activeIdx === idx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onFocus={() => setHoveredIdx(idx)}
                  onBlur={() => setHoveredIdx(null)}
                  onClick={() => {
                    if (item.id === 'more') onToggleMore();
                    else onSelectModule(item.id);
                  }}
                  aria-label={item.label}
                  className="relative flex flex-col items-center justify-center h-full cursor-pointer group outline-none"
                >
                  {/* Outline Icon inside bar — hides smoothly when the floating orb arrives */}
                  <span
                    className={`transition-all duration-200 ${
                      isFocused
                        ? 'opacity-0 scale-50 -translate-y-3'
                        : 'opacity-80 group-hover:opacity-100 text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.icon}
                  </span>

                  {/* Crisp Label positioned cleanly under the notch */}
                  <span
                    className={`text-[10px] leading-none transition-all duration-200 ${
                      isFocused
                        ? 'translate-y-2.5 font-semibold text-[var(--text-primary)]'
                        : isActive
                        ? 'mt-1 font-medium text-[var(--text-primary)]'
                        : 'mt-1 text-[var(--text-muted)]'
                    }`}
                    style={isFocused ? { color: item.accent } : undefined}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
