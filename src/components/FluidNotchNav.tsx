import React, { useEffect, useRef, useState } from 'react';
import { Home, Layers, Copyright, Zap, LayoutGrid, X } from 'lucide-react';
import { ModuleId } from '../types';

interface DockItem {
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
    icon: <Home size={18} />,
  },
  {
    id: 'media',
    label: 'แปลง&บีบอัด',
    accent: '#a855f7',
    gradient: 'linear-gradient(135deg, #c084fc 0%, #7c3aed 100%)',
    icon: <Layers size={18} />,
  },
  {
    id: 'watermark',
    label: 'ลายน้ำ',
    accent: '#f97316',
    gradient: 'linear-gradient(135deg, #fb923c 0%, #ea580c 100%)',
    icon: <Copyright size={18} />,
  },
  {
    id: 'renamer',
    label: 'เปลี่ยนชื่อ',
    accent: '#38bdf8',
    gradient: 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)',
    icon: <Zap size={18} />,
  },
  {
    id: 'more',
    label: 'เพิ่มเติม',
    accent: '#ec4899',
    gradient: 'linear-gradient(135deg, #f43f5e 0%, #be185d 100%)',
    icon: <LayoutGrid size={18} />,
  },
];

export const FluidNotchNav: React.FC<FluidNotchNavProps> = ({
  activeModule,
  moreOpen,
  onSelectModule,
  onToggleMore,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const [barWidth, setBarWidth] = useState(340);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const sync = () => setBarWidth(el.clientWidth || 340);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Active-locked: orb & concave notch always stay on the current active page until clicked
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

  const activeItem = DOCK_ITEMS[activeIdx];
  const count = DOCK_ITEMS.length;
  const slotW = barWidth / count;
  const targetX = (activeIdx + 0.5) * slotW;
  const dx = targetX - barWidth / 2;

  // Compact, refined proportions (52px bar, 40px orb)
  const svgW = Math.max(900, barWidth * 3);
  const svgH = 52;
  const cx = svgW / 2;
  const notchHalf = 38;
  const notchDepth = 23;
  const notchPath = [
    `M 0 0`,
    `L ${cx - notchHalf} 0`,
    `C ${cx - 26} 0, ${cx - 22} ${notchDepth}, ${cx} ${notchDepth}`,
    `C ${cx + 22} ${notchDepth}, ${cx + 26} 0, ${cx + notchHalf} 0`,
    `L ${svgW} 0`,
    `L ${svgW} ${svgH}`,
    `L 0 ${svgH}`,
    `Z`,
  ].join(' ');

  const springTransition = 'transform 400ms cubic-bezier(0.34, 1.35, 0.64, 1)';

  return (
    <div
      className="md:hidden fixed bottom-2.5 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,390px)] select-none"
      onMouseLeave={() => setHoveredIdx(null)}
    >
      <div ref={barRef} className="relative h-[52px]">
        {/* Slimmer Floating Active Orb (40px) */}
        <div
          aria-hidden="true"
          style={{
            transform: `translate3d(calc(-50% + ${dx}px), 0, 0)`,
            transition: springTransition,
            background: activeItem.gradient,
            boxShadow: `0 8px 20px -4px ${activeItem.accent}88, 0 2px 6px rgba(0,0,0,0.35)`,
          }}
          className="pointer-events-none absolute left-1/2 -top-[18px] w-[40px] h-[40px] rounded-full flex items-center justify-center text-white z-20"
        >
          <span
            key={activeItem.id + String(moreOpen)}
            className="animate-orb-icon flex items-center justify-center"
          >
            {activeItem.id === 'more' && moreOpen ? <X size={18} /> : activeItem.icon}
          </span>
        </div>

        {/* Dock Body with Sliding Concave Notch */}
        <div
          className="relative w-full h-full rounded-[22px] overflow-hidden"
          style={{
            boxShadow: '0 12px 30px rgba(0, 0, 0, 0.42), 0 0 0 1px var(--border-strong)',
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

          {/* Subtle accent line under active slot */}
          <div
            className="pointer-events-none absolute bottom-1 left-1/2 w-8 h-[2.5px] rounded-full opacity-60"
            style={{
              transform: `translate3d(calc(-50% + ${dx}px), 0, 0)`,
              transition: springTransition,
              background: activeItem.accent,
            }}
          />

          {/* Interactive Slot Buttons */}
          <div className="relative z-10 grid grid-cols-5 h-full">
            {DOCK_ITEMS.map((item, idx) => {
              const isActive = activeIdx === idx;
              const isHovered = hoveredIdx === idx && !isActive;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onClick={() => {
                    if (item.id === 'more') onToggleMore();
                    else onSelectModule(item.id);
                  }}
                  aria-label={item.label}
                  className="relative flex flex-col items-center justify-center h-full cursor-pointer outline-none"
                >
                  <span
                    className={`transition-all duration-200 ${
                      isActive
                        ? 'opacity-0 scale-50 -translate-y-2'
                        : isHovered
                        ? '-translate-y-0.5 scale-110'
                        : 'opacity-80 text-[var(--text-secondary)]'
                    }`}
                    style={
                      isHovered
                        ? { color: item.accent, filter: `drop-shadow(0 0 6px ${item.accent}88)` }
                        : undefined
                    }
                  >
                    {item.icon}
                  </span>

                  <span
                    className={`text-[9.5px] leading-none transition-all duration-200 ${
                      isActive
                        ? 'translate-y-2 font-semibold'
                        : 'mt-0.5 text-[var(--text-muted)]'
                    }`}
                    style={
                      isActive || isHovered ? { color: item.accent } : undefined
                    }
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
