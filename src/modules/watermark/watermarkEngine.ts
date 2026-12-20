import { getBaseName, todayStamp } from '../../utils/format';

export interface WatermarkSettings {
  text: string;
  sizePct: number; // 1 - 100
  opacity: number; // 0 - 100
  rotation: number; // 0 - 360
  gap: number; // 2 - 20
  position: 'br' | 'bl' | 'tr' | 'tl' | 'center' | 'tiled';
  color: string;
  font: string;
  stroke: boolean;
  brightness: number; // 50 - 150
  contrast: number; // 50 - 150
  saturate: number; // 0 - 200
  logoScalePct: number; // 5 - 50
  logoOpacity: number; // 0 - 100
  logoPosition: 'br' | 'bl' | 'tr' | 'tl' | 'center';
}

export const DEFAULT_WM_SETTINGS: WatermarkSettings = {
  text: '',
  sizePct: 14,
  opacity: 55,
  rotation: 0,
  gap: 8,
  position: 'br',
  color: '#ffffff',
  font: 'IBM Plex Sans Thai',
  stroke: true,
  brightness: 100,
  contrast: 100,
  saturate: 100,
  logoScalePct: 18,
  logoOpacity: 85,
  logoPosition: 'tr',
};

export function renderWatermarkCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  filename: string,
  settings: WatermarkSettings,
  logoImg?: HTMLImageElement | null,
  showOriginal = false
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;

  ctx.save();
  if (!showOriginal) {
    ctx.filter = `brightness(${settings.brightness}%) contrast(${settings.contrast}%) saturate(${settings.saturate}%)`;
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  ctx.restore();

  if (showOriginal) return;

  // 1. Text Watermark
  const rawText = settings.text.trim()
    ? settings.text.replace(/\{\{date\}\}/g, todayStamp())
    : getBaseName(filename);

  if (rawText) {
    ctx.save();
    const fontSize = Math.max(14, Math.round(canvas.width * (settings.sizePct / 100) * 0.25));
    ctx.font = `700 ${fontSize}px "${settings.font}", sans-serif`;
    ctx.fillStyle = settings.color;
    ctx.globalAlpha = settings.opacity / 100;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    const drawTextAt = (x: number, y: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((settings.rotation * Math.PI) / 180);
      if (settings.stroke) {
        ctx.lineWidth = Math.max(2, fontSize * 0.1);
        ctx.strokeStyle = 'rgba(0,0,0,0.82)';
        ctx.lineJoin = 'round';
        ctx.strokeText(rawText, 0, 0);
      }
      ctx.fillText(rawText, 0, 0);
      ctx.restore();
    };

    const marginX = Math.max(24, canvas.width * 0.04);
    const marginY = Math.max(24, canvas.height * 0.04);
    const textW = ctx.measureText(rawText).width;

    if (settings.position === 'tiled') {
      const stepX = Math.max(textW + fontSize * 1.4, fontSize * settings.gap);
      const stepY = Math.max(fontSize * 2.2, fontSize * (settings.gap * 0.65));
      for (let y = -canvas.height * 0.2; y < canvas.height * 1.2; y += stepY) {
        const offset = Math.floor(y / stepY) % 2 === 0 ? 0 : stepX / 2;
        for (let x = -canvas.width * 0.2; x < canvas.width * 1.2; x += stepX) {
          drawTextAt(x + offset, y);
        }
      }
    } else {
      let x = canvas.width / 2;
      let y = canvas.height / 2;
      if (settings.position === 'tl') {
        x = marginX + textW / 2;
        y = marginY + fontSize / 2;
      } else if (settings.position === 'tr') {
        x = canvas.width - marginX - textW / 2;
        y = marginY + fontSize / 2;
      } else if (settings.position === 'bl') {
        x = marginX + textW / 2;
        y = canvas.height - marginY - fontSize / 2;
      } else if (settings.position === 'br') {
        x = canvas.width - marginX - textW / 2;
        y = canvas.height - marginY - fontSize / 2;
      }
      drawTextAt(x, y);
    }
    ctx.restore();
  }

  // 2. Optional Logo PNG Watermark
  if (logoImg) {
    ctx.save();
    ctx.globalAlpha = settings.logoOpacity / 100;
    const targetW = canvas.width * (settings.logoScalePct / 100);
    const ratio = logoImg.naturalHeight / (logoImg.naturalWidth || 1);
    const targetH = targetW * ratio;
    const pad = Math.max(20, canvas.width * 0.03);

    let lx = (canvas.width - targetW) / 2;
    let ly = (canvas.height - targetH) / 2;
    if (settings.logoPosition === 'tl') {
      lx = pad;
      ly = pad;
    } else if (settings.logoPosition === 'tr') {
      lx = canvas.width - targetW - pad;
      ly = pad;
    } else if (settings.logoPosition === 'bl') {
      lx = pad;
      ly = canvas.height - targetH - pad;
    } else if (settings.logoPosition === 'br') {
      lx = canvas.width - targetW - pad;
      ly = canvas.height - targetH - pad;
    }
    ctx.drawImage(logoImg, lx, ly, targetW, targetH);
    ctx.restore();
  }
}

export async function renderWatermarkBlob(
  img: HTMLImageElement,
  filename: string,
  settings: WatermarkSettings,
  logoImg?: HTMLImageElement | null
): Promise<Blob> {
  const c = document.createElement('canvas');
  renderWatermarkCanvas(c, img, filename, settings, logoImg, false);
  const isAlphaFormat = /\.(png|webp|gif)$/i.test(filename);
  const outMime = isAlphaFormat
    ? /\.webp$/i.test(filename)
      ? 'image/webp'
      : 'image/png'
    : 'image/jpeg';
  return new Promise((resolve, reject) => {
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode canvas'))),
      outMime,
      outMime === 'image/png' ? undefined : 0.92
    );
  });
}
