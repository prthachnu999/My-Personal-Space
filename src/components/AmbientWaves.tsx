import React, { useEffect, useRef } from 'react';
import { ThemeId } from '../types';

interface AmbientWavesProps {
  theme: ThemeId;
}

const PALETTES: Record<ThemeId, { stroke: string; fill: string }[]> = {
  obsidian: [
    { stroke: 'rgba(6, 182, 212, 0.22)', fill: 'rgba(6, 182, 212, 0.045)' },
    { stroke: 'rgba(99, 102, 241, 0.18)', fill: 'rgba(99, 102, 241, 0.035)' },
    { stroke: 'rgba(20, 184, 166, 0.15)', fill: 'rgba(20, 184, 166, 0.025)' },
  ],
  cyber: [
    { stroke: 'rgba(0, 242, 255, 0.34)', fill: 'rgba(0, 242, 255, 0.065)' },
    { stroke: 'rgba(168, 85, 247, 0.28)', fill: 'rgba(168, 85, 247, 0.05)' },
    { stroke: 'rgba(56, 189, 248, 0.22)', fill: 'rgba(56, 189, 248, 0.04)' },
  ],
  daylight: [
    { stroke: 'rgba(2, 132, 199, 0.16)', fill: 'rgba(2, 132, 199, 0.04)' },
    { stroke: 'rgba(139, 92, 246, 0.13)', fill: 'rgba(139, 92, 246, 0.03)' },
    { stroke: 'rgba(20, 184, 166, 0.12)', fill: 'rgba(20, 184, 166, 0.025)' },
  ],
};

export const AmbientWaves: React.FC<AmbientWavesProps> = ({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let w = 0;
    let h = 0;
    let t = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const waves = [
      { yFrac: 0.72, amp: 34, freq: 0.0024, speed: 0.012, phase: 0 },
      { yFrac: 0.80, amp: 44, freq: 0.0018, speed: -0.009, phase: 2.1 },
      { yFrac: 0.88, amp: 28, freq: 0.0031, speed: 0.015, phase: 4.2 },
    ];

    const palette = PALETTES[theme];

    const draw = () => {
      if (!document.hidden) {
        ctx.clearRect(0, 0, w, h);
        waves.forEach((wv, idx) => {
          const colors = palette[idx % palette.length];
          const baseY = h * wv.yFrac;

          ctx.beginPath();
          ctx.moveTo(0, h);
          const step = Math.max(16, Math.floor(w / 60));
          for (let x = 0; x <= w + step; x += step) {
            const y =
              baseY +
              Math.sin(x * wv.freq + t * wv.speed + wv.phase) * wv.amp +
              Math.cos(x * wv.freq * 0.55 - t * wv.speed * 0.7) * (wv.amp * 0.45);
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = colors.fill;
          ctx.fill();

          ctx.beginPath();
          for (let x = 0; x <= w + step; x += step) {
            const y =
              baseY +
              Math.sin(x * wv.freq + t * wv.speed + wv.phase) * wv.amp +
              Math.cos(x * wv.freq * 0.55 - t * wv.speed * 0.7) * (wv.amp * 0.45);
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = colors.stroke;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        });
        t += 1;
      }

      if (!prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-0"
    />
  );
};
