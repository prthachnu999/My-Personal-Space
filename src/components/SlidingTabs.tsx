import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SlidingTabOption<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  accent?: string;
}

interface SlidingTabsProps<T extends string> {
  options: SlidingTabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  fullWidth?: boolean;
  compact?: boolean;
  className?: string;
}

export function SlidingTabs<T extends string>({
  options,
  value,
  onChange,
  fullWidth = false,
  compact = false,
  className = '',
}: SlidingTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [pill, setPill] = useState({ left: 0, top: 0, width: 0, height: 0, ready: false });

  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value)
  );
  const activeOpt = options[activeIdx];

  const measure = () => {
    const btn = btnRefs.current[activeIdx];
    const container = containerRef.current;
    if (!btn || !container) return;
    setPill({
      left: btn.offsetLeft,
      top: btn.offsetTop,
      width: btn.offsetWidth,
      height: btn.offsetHeight,
      ready: true,
    });
  };

  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIdx, options.length]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIdx]);

  const accent = activeOpt?.accent || 'var(--accent)';

  return (
    <div
      ref={containerRef}
      className={`relative ${fullWidth ? 'flex w-full' : 'inline-flex flex-wrap'} p-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] gap-1 ${className}`}
    >
      {/* 2D Spring Sliding Pill — tracks exact (left, top, width, height) even when wrapped */}
      {pill.ready && (
        <div
          aria-hidden="true"
          style={{
            transform: `translate3d(${pill.left}px, ${pill.top}px, 0)`,
            width: `${pill.width}px`,
            height: `${pill.height}px`,
            transition:
              'transform 340ms cubic-bezier(0.34, 1.32, 0.64, 1), width 340ms cubic-bezier(0.34, 1.32, 0.64, 1), height 240ms ease',
            background: `${accent}24`,
            borderColor: `${accent}66`,
            boxShadow: `0 0 16px -4px ${accent}55`,
          }}
          className="pointer-events-none absolute top-0 left-0 rounded-lg border z-0"
        />
      )}

      {options.map((opt, idx) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              btnRefs.current[idx] = el;
            }}
            type="button"
            onClick={() => onChange(opt.id)}
            style={active ? { color: opt.accent || 'var(--accent)' } : undefined}
            className={`relative z-10 flex items-center justify-center gap-1.5 rounded-lg font-semibold transition-colors duration-150 cursor-pointer ${
              fullWidth ? 'flex-1' : ''
            } ${compact ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'} ${
              active
                ? ''
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.icon}
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
