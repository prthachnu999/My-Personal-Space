// Local Inpainting & AI LaMa ONNX Watermark/Text Removal Engine
// Runs 100% client-side in the browser (no external image upload, zero censorship)

export type AutoMaskMode = 'dark-text' | 'light-text' | 'red-text';
export type InpaintEngineMode = 'fast' | 'lama';

export interface LamaProgress {
  stage: 'checking' | 'downloading' | 'initializing' | 'inferring' | 'blending';
  progress: number; // 0..100
  detail: string;
}

const LAMA_MODEL_URL = 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx';
const LAMA_CACHE_NAME = 'mps-ai-models-v1';
const ORT_WASM_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';

let cachedOrtModule: typeof import('onnxruntime-web') | null = null;
let cachedLamaSession: import('onnxruntime-web').InferenceSession | null = null;

/**
 * Check if the LaMa ONNX model is already cached in browser CacheStorage.
 */
export async function isLamaModelCached(): Promise<boolean> {
  if (cachedLamaSession) return true;
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(LAMA_CACHE_NAME);
    const match = await cache.match(LAMA_MODEL_URL);
    return Boolean(match);
  } catch {
    return false;
  }
}

/**
 * Clear the cached LaMa ONNX model from CacheStorage and release session.
 */
export async function clearLamaModelCache(): Promise<void> {
  if (cachedLamaSession) {
    try {
      await cachedLamaSession.release();
    } catch {
      // ignore
    }
    cachedLamaSession = null;
  }
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(LAMA_CACHE_NAME);
      await cache.delete(LAMA_MODEL_URL);
    } catch {
      // ignore
    }
  }
}

/**
 * Dilate a binary mask (0 or 1) by `radius` pixels using separable box passes.
 */
export function dilateMask(
  mask: Uint8Array,
  width: number,
  height: number,
  radius: number
): Uint8Array {
  if (radius <= 0) return new Uint8Array(mask);

  const horiz = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    const initEnd = Math.min(width - 1, radius);
    for (let x = 0; x <= initEnd; x++) count += mask[row + x];
    for (let x = 0; x < width; x++) {
      horiz[row + x] = count > 0 ? 1 : 0;
      const removeIdx = x - radius;
      const addIdx = x + radius + 1;
      if (removeIdx >= 0) count -= mask[row + removeIdx];
      if (addIdx < width) count += mask[row + addIdx];
    }
  }

  const out = new Uint8Array(width * height);
  for (let x = 0; x < width; x++) {
    let count = 0;
    const initEnd = Math.min(height - 1, radius);
    for (let y = 0; y <= initEnd; y++) count += horiz[y * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = count > 0 ? 1 : 0;
      const removeY = y - radius;
      const addY = y + radius + 1;
      if (removeY >= 0) count -= horiz[removeY * width + x];
      if (addY < height) count += horiz[addY * width + x];
    }
  }

  return out;
}

/**
 * Build a summed-area table (integral image) of luminance for O(1) local mean calculation.
 */
function buildLuminanceIntegral(data: Uint8ClampedArray, width: number, height: number): Float64Array {
  const stride = width + 1;
  const sat = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const srcRow = y * width * 4;
    const satRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x++) {
      const idx = srcRow + x * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      rowSum += lum;
      sat[satRow + x + 1] = sat[prevRow + x + 1] + rowSum;
    }
  }
  return sat;
}

function getLocalMean(
  sat: Float64Array,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number
): number {
  const x0 = Math.max(0, x - r);
  const y0 = Math.max(0, y - r);
  const x1 = Math.min(width - 1, x + r);
  const y1 = Math.min(height - 1, y + r);
  const stride = width + 1;
  const sum =
    sat[(y1 + 1) * stride + (x1 + 1)] -
    sat[y0 * stride + (x1 + 1)] -
    sat[(y1 + 1) * stride + x0] +
    sat[y0 * stride + x0];
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  return sum / area;
}

/**
 * Automatically detect overlay text or colored watermark regions and return a binary mask (0 or 1).
 * - dark-text: Dense black/dark text overlaid on photos (ignores solid black screenshot bars)
 * - light-text: White/bright text watermarks
 * - red-text: Vivid red/orange/colored overlay text (e.g. promo stamps, "Summer")
 */
export function detectAutoMask(
  imgData: ImageData,
  mode: AutoMaskMode,
  sensitivity = 55, // 1..100
  dilatePx = 2
): Uint8Array {
  const { width, height, data } = imgData;
  const raw = new Uint8Array(width * height);
  const sens = Math.max(1, Math.min(100, sensitivity));

  if (mode === 'dark-text' || mode === 'light-text') {
    const sat = buildLuminanceIntegral(data, width, height);
    const radius = Math.max(8, Math.min(22, Math.round(Math.min(width, height) * 0.018)));
    // Higher sensitivity => lower contrast threshold needed
    const diffThreshold = Math.round(58 - (sens / 100) * 44); // ~14..58
    const darkCeiling = Math.round(115 + (sens / 100) * 65); // ~115..180
    const lightFloor = Math.round(185 - (sens / 100) * 65); // ~120..185

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = y * width + x;
        const idx = p * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const localMean = getLocalMean(sat, width, height, x, y, radius);

        if (mode === 'dark-text') {
          // Must be clearly darker than surrounding background (automatically skips solid black bars)
          if (localMean > 28 && lum < darkCeiling && localMean - lum > diffThreshold) {
            raw[p] = 1;
          }
        } else {
          // Must be clearly brighter than surrounding background
          if (localMean < 235 && lum > lightFloor && lum - localMean > diffThreshold) {
            raw[p] = 1;
          }
        }
      }
    }
  } else if (mode === 'red-text') {
    // Vivid red/crimson text & stamps
    const redGap = Math.round(105 - (sens / 100) * 65); // ~40..105
    const minR = Math.round(170 - (sens / 100) * 55); // ~115..170

    for (let i = 0; i < width * height; i++) {
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      if (r >= minR && r - Math.max(g, b) >= redGap) {
        raw[i] = 1;
      }
    }
  }

  return dilateMask(raw, width, height, dilatePx);
}

/**
 * Combined 1-click auto mask for e-commerce / anti-bot overlay images:
 * Detects both dense dark text and vivid red/colored promo text (e.g. "Summer") in one pass.
 */
export function detectCombinedTextMask(
  imgData: ImageData,
  sensitivity = 58,
  dilatePx = 2
): Uint8Array {
  const dark = detectAutoMask(imgData, 'dark-text', sensitivity, dilatePx);
  const red = detectAutoMask(imgData, 'red-text', sensitivity, Math.min(6, dilatePx + 1));
  const combined = new Uint8Array(dark.length);
  for (let i = 0; i < dark.length; i++) {
    combined[i] = dark[i] || red[i] ? 1 : 0;
  }
  return combined;
}

/**
 * Fast 100% client-side inpainting (Boundary-inward weighted diffusion + harmonic smoothing).
 * Runs in milliseconds with zero model download and zero censorship.
 * Especially effective for thin/dense text overlays and small-to-medium watermarks.
 */
export function inpaintFastLocal(
  srcImageData: ImageData,
  mask: Uint8Array,
  smoothIterations = 10
): ImageData {
  const { width, height } = srcImageData;
  const total = width * height;
  const out = new Uint8ClampedArray(srcImageData.data);

  // State: 0 = known, 1 = masked (unknown), 2 = queued boundary
  const state = new Uint8Array(total);
  const frontier: number[] = [];
  let maskedCount = 0;

  for (let i = 0; i < total; i++) {
    if (mask[i] > 0) {
      state[i] = 1;
      maskedCount++;
    }
  }

  if (maskedCount === 0) {
    return new ImageData(out, width, height);
  }

  // Find initial boundary pixels (masked pixels adjacent to at least one known pixel)
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      if (state[p] !== 1) continue;
      if (
        (x > 0 && state[p - 1] === 0) ||
        (x < width - 1 && state[p + 1] === 0) ||
        (y > 0 && state[p - width] === 0) ||
        (y < height - 1 && state[p + width] === 0)
      ) {
        state[p] = 2;
        frontier.push(p);
      }
    }
  }

  // Layer-by-layer inward peeling using inverse-distance weighted 5x5 known neighbors
  let currentLayer = frontier;
  const maskedIndices: number[] = [];

  while (currentLayer.length > 0) {
    const nextLayer: number[] = [];

    for (let k = 0; k < currentLayer.length; k++) {
      const p = currentLayer[k];
      const cx = p % width;
      const cy = (p - cx) / width;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumW = 0;

      for (let dy = -2; dy <= 2; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -2; dx <= 2; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= width) continue;
          const np = nRow + nx;
          if (state[np] === 0) {
            const w = 1 / (dx * dx + dy * dy);
            const nIdx = np * 4;
            sumR += out[nIdx] * w;
            sumG += out[nIdx + 1] * w;
            sumB += out[nIdx + 2] * w;
            sumW += w;
          }
        }
      }

      if (sumW > 0) {
        const idx = p * 4;
        out[idx] = Math.round(sumR / sumW);
        out[idx + 1] = Math.round(sumG / sumW);
        out[idx + 2] = Math.round(sumB / sumW);
        out[idx + 3] = 255;
      }
      maskedIndices.push(p);
    }

    // Mark current layer as known and enqueue adjacent unknown pixels
    for (let k = 0; k < currentLayer.length; k++) {
      const p = currentLayer[k];
      state[p] = 0;
    }

    for (let k = 0; k < currentLayer.length; k++) {
      const p = currentLayer[k];
      const cx = p % width;
      const cy = (p - cx) / width;

      if (cx > 0 && state[p - 1] === 1) {
        state[p - 1] = 2;
        nextLayer.push(p - 1);
      }
      if (cx < width - 1 && state[p + 1] === 1) {
        state[p + 1] = 2;
        nextLayer.push(p + 1);
      }
      if (cy > 0 && state[p - width] === 1) {
        state[p - width] = 2;
        nextLayer.push(p - width);
      }
      if (cy < height - 1 && state[p + width] === 1) {
        state[p + width] = 2;
        nextLayer.push(p + width);
      }
    }

    currentLayer = nextLayer;
  }

  // Harmonic (Laplacian) smoothing pass ONLY over masked pixels to blend seams cleanly
  const rBuf = new Float32Array(total);
  const gBuf = new Float32Array(total);
  const bBuf = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    rBuf[i] = out[idx];
    gBuf[i] = out[idx + 1];
    bBuf[i] = out[idx + 2];
  }

  for (let iter = 0; iter < smoothIterations; iter++) {
    for (let k = 0; k < maskedIndices.length; k++) {
      const p = maskedIndices[k];
      const cx = p % width;
      const cy = (p - cx) / width;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;

      if (cx > 0) {
        sr += rBuf[p - 1];
        sg += gBuf[p - 1];
        sb += bBuf[p - 1];
        cnt++;
      }
      if (cx < width - 1) {
        sr += rBuf[p + 1];
        sg += gBuf[p + 1];
        sb += bBuf[p + 1];
        cnt++;
      }
      if (cy > 0) {
        sr += rBuf[p - width];
        sg += gBuf[p - width];
        sb += bBuf[p - width];
        cnt++;
      }
      if (cy < height - 1) {
        sr += rBuf[p + width];
        sg += gBuf[p + width];
        sb += bBuf[p + width];
        cnt++;
      }

      if (cnt > 0) {
        rBuf[p] = sr / cnt;
        gBuf[p] = sg / cnt;
        bBuf[p] = sb / cnt;
      }
    }
  }

  for (let k = 0; k < maskedIndices.length; k++) {
    const p = maskedIndices[k];
    const idx = p * 4;
    out[idx] = Math.max(0, Math.min(255, Math.round(rBuf[p])));
    out[idx + 1] = Math.max(0, Math.min(255, Math.round(gBuf[p])));
    out[idx + 2] = Math.max(0, Math.min(255, Math.round(bBuf[p])));
  }

  return new ImageData(out, width, height);
}

/**
 * Download (with progress) or load cached LaMa ONNX model buffer.
 */
async function loadLamaModelBuffer(
  onProgress?: (p: LamaProgress) => void
): Promise<Uint8Array> {
  onProgress?.({ stage: 'checking', progress: 2, detail: 'ตรวจสอบแคชโมเดล AI LaMa ในเครื่อง...' });

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(LAMA_CACHE_NAME);
      const cached = await cache.match(LAMA_MODEL_URL);
      if (cached) {
        onProgress?.({
          stage: 'initializing',
          progress: 50,
          detail: 'โหลดโมเดล AI LaMa จากแคชในเครื่อง...',
        });
        const buf = await cached.arrayBuffer();
        return new Uint8Array(buf);
      }
    } catch {
      // Cache API unavailable; fall through to network fetch
    }
  }

  onProgress?.({
    stage: 'downloading',
    progress: 5,
    detail: 'กำลังดาวน์โหลดโมเดล AI LaMa ครั้งแรก (~208 MB)...',
  });

  const response = await fetch(LAMA_MODEL_URL, { mode: 'cors' });
  if (!response.ok) {
    throw new Error(`ดาวน์โหลดโมเดล AI LaMa ไม่สำเร็จ (HTTP ${response.status})`);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  const reader = response.body?.getReader();

  let buffer: Uint8Array;
  if (reader) {
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.length;
        const pct = contentLength
          ? Math.min(82, Math.round(5 + (received / contentLength) * 77))
          : 40;
        const mb = (received / (1024 * 1024)).toFixed(1);
        const totalMb = contentLength ? ` / ${(contentLength / (1024 * 1024)).toFixed(0)} MB` : ' MB';
        onProgress?.({
          stage: 'downloading',
          progress: pct,
          detail: `กำลังดาวน์โหลดโมเดล AI LaMa (${mb}${totalMb})...`,
        });
      }
    }
    buffer = new Uint8Array(received);
    let offset = 0;
    for (const c of chunks) {
      buffer.set(c, offset);
      offset += c.length;
    }
  } else {
    const ab = await response.arrayBuffer();
    buffer = new Uint8Array(ab);
  }

  // Save to CacheStorage so future runs are instant and offline
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(LAMA_CACHE_NAME);
      const copy = new Uint8Array(buffer.byteLength);
      copy.set(buffer);
      await cache.put(
        LAMA_MODEL_URL,
        new Response(copy.buffer, {
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      );
    } catch {
      // Ignore quota errors; model still works in memory
    }
  }

  return buffer;
}

async function getLamaSession(onProgress?: (p: LamaProgress) => void) {
  if (!cachedOrtModule) {
    cachedOrtModule = await import('onnxruntime-web');
    cachedOrtModule.env.wasm.wasmPaths = ORT_WASM_CDN;
    // Single-threaded WASM works reliably on GitHub Pages without COOP/COEP headers
    cachedOrtModule.env.wasm.numThreads = 1;
  }

  if (cachedLamaSession) {
    return { ort: cachedOrtModule, session: cachedLamaSession };
  }

  const modelBytes = await loadLamaModelBuffer(onProgress);

  onProgress?.({
    stage: 'initializing',
    progress: 86,
    detail: 'กำลังเตรียมเอนจิน AI LaMa ในเบราว์เซอร์...',
  });

  cachedLamaSession = await cachedOrtModule.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });

  return { ort: cachedOrtModule, session: cachedLamaSession };
}

/**
 * AI LaMa Inpainting (ONNX in browser).
 * Automatically crops a smart context window around localized masks for maximum detail,
 * or processes the full image for global masks, then blends only the masked pixels back
 * onto the full-resolution original image.
 */
export async function inpaintLamaAI(
  srcCanvas: HTMLCanvasElement,
  mask: Uint8Array,
  onProgress?: (p: LamaProgress) => void
): Promise<HTMLCanvasElement> {
  const width = srcCanvas.width;
  const height = srcCanvas.height;

  // Compute mask bounding box
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (mask[row + x] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return srcCanvas;
  }

  const { ort, session } = await getLamaSession(onProgress);

  onProgress?.({
    stage: 'inferring',
    progress: 90,
    detail: 'AI LaMa กำลังซ่อมแซมและเกลี่ยพื้นหลัง...',
  });

  // Yield to browser UI thread so progress renders before heavy WASM inference
  await new Promise((r) => setTimeout(r, 40));

  // Decide crop region: crop tightly around mask when either axis has unused space
  // (e.g., tall phone screenshots with black bars top/bottom, or localized stickers)
  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  let cropX = 0;
  let cropY = 0;
  let cropW = width;
  let cropH = height;

  if (boxW < width * 0.85 || boxH < height * 0.85) {
    const padX = Math.max(48, Math.round(boxW * 0.15));
    const padY = Math.max(48, Math.round(boxH * 0.15));
    const targetW = Math.min(width, Math.max(512, boxW + padX * 2));
    const targetH = Math.min(height, Math.max(512, boxH + padY * 2));
    // Keep crop aspect ratio close to square so 512x512 scaling doesn't distort details
    const side = Math.max(targetW, targetH);
    cropW = Math.min(width, side);
    cropH = Math.min(height, side);
    const cx = Math.round((minX + maxX) / 2);
    const cy = Math.round((minY + maxY) / 2);
    cropX = Math.max(0, Math.min(width - cropW, cx - Math.floor(cropW / 2)));
    cropY = Math.max(0, Math.min(height - cropH, cy - Math.floor(cropH / 2)));
  }

  // Prepare 512x512 RGB input canvas & 512x512 Mask canvas
  const MODEL_SIZE = 512;
  const img512 = document.createElement('canvas');
  img512.width = MODEL_SIZE;
  img512.height = MODEL_SIZE;
  const img512Ctx = img512.getContext('2d')!;
  img512Ctx.drawImage(srcCanvas, cropX, cropY, cropW, cropH, 0, 0, MODEL_SIZE, MODEL_SIZE);
  const img512Data = img512Ctx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;

  // Render full-res crop mask into a canvas then resize to 512x512
  const cropMaskCanvas = document.createElement('canvas');
  cropMaskCanvas.width = cropW;
  cropMaskCanvas.height = cropH;
  const cropMaskCtx = cropMaskCanvas.getContext('2d')!;
  const cropMaskImg = cropMaskCtx.createImageData(cropW, cropH);
  for (let y = 0; y < cropH; y++) {
    for (let x = 0; x < cropW; x++) {
      const m = mask[(cropY + y) * width + (cropX + x)] > 0 ? 255 : 0;
      const idx = (y * cropW + x) * 4;
      cropMaskImg.data[idx] = m;
      cropMaskImg.data[idx + 1] = m;
      cropMaskImg.data[idx + 2] = m;
      cropMaskImg.data[idx + 3] = 255;
    }
  }
  cropMaskCtx.putImageData(cropMaskImg, 0, 0);

  const mask512 = document.createElement('canvas');
  mask512.width = MODEL_SIZE;
  mask512.height = MODEL_SIZE;
  const mask512Ctx = mask512.getContext('2d')!;
  mask512Ctx.drawImage(cropMaskCanvas, 0, 0, MODEL_SIZE, MODEL_SIZE);
  const mask512Data = mask512Ctx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;

  // Build NCHW float32 tensors
  const hw = MODEL_SIZE * MODEL_SIZE;
  const imageFloat = new Float32Array(3 * hw);
  const maskFloat = new Float32Array(hw);

  for (let i = 0; i < hw; i++) {
    const idx = i * 4;
    imageFloat[i] = img512Data[idx] / 255;
    imageFloat[hw + i] = img512Data[idx + 1] / 255;
    imageFloat[2 * hw + i] = img512Data[idx + 2] / 255;
    maskFloat[i] = mask512Data[idx] > 40 ? 1.0 : 0.0;
  }

  const imageTensor = new ort.Tensor('float32', imageFloat, [1, 3, MODEL_SIZE, MODEL_SIZE]);
  const maskTensor = new ort.Tensor('float32', maskFloat, [1, 1, MODEL_SIZE, MODEL_SIZE]);

  const inputNames = session.inputNames;
  const imgKey = inputNames.includes('image') ? 'image' : inputNames[0];
  const maskKey = inputNames.includes('mask') ? 'mask' : inputNames[1];

  const results = await session.run({
    [imgKey]: imageTensor,
    [maskKey]: maskTensor,
  });

  onProgress?.({
    stage: 'blending',
    progress: 96,
    detail: 'กำลังผสานผลลัพธ์เข้ากับภาพความละเอียดเต็ม...',
  });

  const outKey = session.outputNames.includes('output') ? 'output' : session.outputNames[0];
  const outTensor = results[outKey];
  const outData = outTensor.data as Float32Array;

  // Auto-detect 0..1 vs 0..255 output range
  let maxVal = 0;
  for (let i = 0; i < outData.length; i += 97) {
    if (outData[i] > maxVal) maxVal = outData[i];
  }
  const scale = maxVal <= 1.5 ? 255 : 1;

  // Convert output tensor back to 512x512 RGBA canvas
  const out512 = document.createElement('canvas');
  out512.width = MODEL_SIZE;
  out512.height = MODEL_SIZE;
  const out512Ctx = out512.getContext('2d')!;
  const out512Img = out512Ctx.createImageData(MODEL_SIZE, MODEL_SIZE);
  for (let i = 0; i < hw; i++) {
    const idx = i * 4;
    out512Img.data[idx] = Math.max(0, Math.min(255, Math.round(outData[i] * scale)));
    out512Img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(outData[hw + i] * scale)));
    out512Img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(outData[2 * hw + i] * scale)));
    out512Img.data[idx + 3] = 255;
  }
  out512Ctx.putImageData(out512Img, 0, 0);

  // Upscale inpainted crop back to cropW x cropH
  const upscaledCrop = document.createElement('canvas');
  upscaledCrop.width = cropW;
  upscaledCrop.height = cropH;
  const upCtx = upscaledCrop.getContext('2d')!;
  upCtx.imageSmoothingEnabled = true;
  upCtx.imageSmoothingQuality = 'high';
  upCtx.drawImage(out512, 0, 0, cropW, cropH);

  // Create feathered alpha mask on crop so unmasked areas stay 100% original resolution
  const featherMask = document.createElement('canvas');
  featherMask.width = cropW;
  featherMask.height = cropH;
  const fCtx = featherMask.getContext('2d')!;
  fCtx.filter = 'blur(1.5px)';
  fCtx.drawImage(cropMaskCanvas, 0, 0);
  fCtx.filter = 'none';

  // Composite: keep only masked pixels from upscaledCrop
  const fData = fCtx.getImageData(0, 0, cropW, cropH).data;
  const uImg = upCtx.getImageData(0, 0, cropW, cropH);
  for (let i = 0; i < cropW * cropH; i++) {
    const idx = i * 4;
    const rawM = mask[(cropY + Math.floor(i / cropW)) * width + (cropX + (i % cropW))];
    uImg.data[idx + 3] = rawM > 0 ? 255 : fData[idx];
  }
  upCtx.putImageData(uImg, 0, 0);

  // Draw original image + blended inpainted crop
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = width;
  finalCanvas.height = height;
  const finalCtx = finalCanvas.getContext('2d')!;
  finalCtx.drawImage(srcCanvas, 0, 0);
  finalCtx.drawImage(upscaledCrop, cropX, cropY);

  onProgress?.({ stage: 'blending', progress: 100, detail: 'เสร็จเรียบร้อย' });
  return finalCanvas;
}
