const IMAGE_LOAD_TIMEOUT_MS = 20000;
const DEFAULT_MAX_VISION_BASE64_SINGLE = 620000; // ~465 KB binary JPEG
const DEFAULT_MAX_VISION_BASE64_MULTI = 420000; // ~315 KB binary JPEG
// Vercel Functions enforce a 4.5 MB default request-body limit; target <= 4.0 MB JSON payload for safe headroom.
export const VERCEL_SAFE_VISION_JSON_BYTES = 4_000_000;

export function measureVisionPayloadBytes(images: Array<{ mimeType: string; data: string }>): number {
  return JSON.stringify({ images }).length;
}

export function getVisionUploadBudget(photoCount: number): { maxDim: number; maxBase64Chars: number } {
  if (photoCount > 2) {
    return { maxDim: 1080, maxBase64Chars: DEFAULT_MAX_VISION_BASE64_MULTI };
  }
  return { maxDim: 1280, maxBase64Chars: DEFAULT_MAX_VISION_BASE64_SINGLE };
}

export function computeVisionTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDim: number
): { width: number; height: number } {
  const safeW = Math.max(1, srcWidth);
  const safeH = Math.max(1, srcHeight);
  const longest = Math.max(safeW, safeH);
  const scale = longest > maxDim ? maxDim / longest : 1;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error('Timed out while decoding that image. Try a standard JPG or PNG photo.')));
    }, IMAGE_LOAD_TIMEOUT_MS);

    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        finish(() => reject(new Error('Could not read image dimensions. Try another JPG or PNG photo.')));
        return;
      }
      finish(() => resolve(img));
    };
    img.onerror = () => {
      finish(() => reject(new Error('Could not decode that image format. Please use JPG, PNG, or WebP.')));
    };
    img.src = src;
  });
}

function drawSteppedBitmapOrImage(
  source: HTMLImageElement | ImageBitmap,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  // Multi-step halving avoids jagged sub-pixel aliasing when mobile photos (e.g. 4032px) are scaled down for text reading.
  let curCanvas: HTMLCanvasElement | null = null;
  let curW = srcW;
  let curH = srcH;
  let drawSource: HTMLImageElement | ImageBitmap | HTMLCanvasElement = source;

  while (curW * 0.5 > targetW * 1.15 && curH * 0.5 > targetH * 1.15) {
    const nextW = Math.max(targetW, Math.round(curW * 0.5));
    const nextH = Math.max(targetH, Math.round(curH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) {
      throw new Error('Could not create image canvas context.');
    }
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(drawSource, 0, 0, nextW, nextH);
    curCanvas = stepCanvas;
    drawSource = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create image canvas context.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawSource, 0, 0, targetW, targetH);

  if (curCanvas && curCanvas !== outCanvas) {
    curCanvas.width = 0;
    curCanvas.height = 0;
  }
  return outCanvas;
}

function drawScaled(img: HTMLImageElement, targetW: number): HTMLCanvasElement {
  const scale = targetW / Math.max(1, img.naturalWidth);
  const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
  return drawSteppedBitmapOrImage(img, img.naturalWidth, img.naturalHeight, Math.max(1, targetW), targetH);
}

function dataUrlToBase64(dataUrl: string): string {
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
}

function encodeVisionCanvas(
  img: HTMLImageElement,
  maxDim: number,
  quality = 0.84,
  maxBase64Chars = DEFAULT_MAX_VISION_BASE64_SINGLE
): { mimeType: string; data: string } {
  let dimLimit = maxDim;
  const qualitySteps = [quality, Math.min(quality, 0.76), 0.68];

  for (let pass = 0; pass < 2; pass++) {
    const dims = computeVisionTargetDimensions(img.naturalWidth, img.naturalHeight, dimLimit);
    const canvas = drawScaled(img, dims.width);

    for (const q of qualitySteps) {
      const dataUrl = canvas.toDataURL('image/jpeg', q);
      const b64 = dataUrlToBase64(dataUrl);
      if (b64.length <= maxBase64Chars) {
        canvas.width = 0;
        canvas.height = 0;
        return { mimeType: 'image/jpeg', data: b64 };
      }
    }

    canvas.width = 0;
    canvas.height = 0;
    dimLimit = Math.max(840, Math.round(dimLimit * 0.82));
  }

  // Final safety step for unusually dense/noisy photos so multi-photo requests stay under Vercel's 4.5 MB limit.
  const fallbackDims = computeVisionTargetDimensions(img.naturalWidth, img.naturalHeight, Math.min(dimLimit, 960));
  const canvas = drawScaled(img, fallbackDims.width);
  let b64 = dataUrlToBase64(canvas.toDataURL('image/jpeg', 0.68));
  if (b64.length > maxBase64Chars) {
    b64 = dataUrlToBase64(canvas.toDataURL('image/jpeg', 0.62));
  }
  canvas.width = 0;
  canvas.height = 0;
  return { mimeType: 'image/jpeg', data: b64 };
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.readAsDataURL(blob);
  });
}

export async function normalizePickedImageFile(file: File, maxStoredDim = 1800): Promise<string> {
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const longest = Math.max(bitmap.width, bitmap.height);
      if (longest <= maxStoredDim && file.size <= 1_600_000 && /image\/(jpeg|png|webp)/i.test(file.type)) {
        bitmap.close();
        bitmap = null;
        return await readBlobAsDataUrl(file);
      }
      const dims = computeVisionTargetDimensions(bitmap.width, bitmap.height, maxStoredDim);
      const canvas = drawSteppedBitmapOrImage(bitmap, bitmap.width, bitmap.height, dims.width, dims.height);
      bitmap.close();
      bitmap = null;
      const out = canvas.toDataURL('image/jpeg', 0.88);
      canvas.width = 0;
      canvas.height = 0;
      return out;
    } catch {
      bitmap?.close();
      // Fall through to object-URL <img> decoding below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    if (longest <= maxStoredDim && file.size <= 1_600_000 && /image\/(jpeg|png|webp)/i.test(file.type)) {
      return await readBlobAsDataUrl(file);
    }
    const dims = computeVisionTargetDimensions(img.naturalWidth, img.naturalHeight, maxStoredDim);
    const canvas = drawScaled(img, dims.width);
    const out = canvas.toDataURL('image/jpeg', 0.88);
    canvas.width = 0;
    canvas.height = 0;
    return out;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function toThumb(src: string, size = 360): Promise<string> {
  const img = await loadImage(src);
  const canvas = drawScaled(img, size);
  const out = canvas.toDataURL('image/jpeg', 0.72);
  canvas.width = 0;
  canvas.height = 0;
  return out;
}

export async function prepareForVision(
  src: string,
  maxDim = 1280,
  maxBase64Chars = DEFAULT_MAX_VISION_BASE64_SINGLE
): Promise<{ mimeType: string; data: string }> {
  const img = await loadImage(src);
  return encodeVisionCanvas(img, maxDim, 0.84, maxBase64Chars);
}

export async function prepareScanImage(
  src: string,
  thumbSize = 280,
  maxDim = 1280,
  maxBase64Chars = DEFAULT_MAX_VISION_BASE64_SINGLE
): Promise<{ thumbUrl: string; visionImage: { mimeType: string; data: string } }> {
  const img = await loadImage(src);
  const thumbCanvas = drawScaled(img, thumbSize);
  const thumbUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
  thumbCanvas.width = 0;
  thumbCanvas.height = 0;
  const visionImage = encodeVisionCanvas(img, maxDim, 0.84, maxBase64Chars);
  return { thumbUrl, visionImage };
}

function grayscale(ctx: CanvasRenderingContext2D, w: number, h: number): Uint8ClampedArray {
  const data = ctx.getImageData(0, 0, w, h).data;
  const gray = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = (data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000;
  }
  return gray;
}

export interface ImageQuality {
  sharpness: number;
  contrast: number;
  blurry: boolean;
  flat: boolean;
}

export async function checkQuality(src: string): Promise<ImageQuality> {
  const img = await loadImage(src);
  const canvas = drawScaled(img, 320);
  const ctx = canvas.getContext('2d')!;
  const gray = grayscale(ctx, canvas.width, canvas.height);

  let sum = 0;
  for (const v of gray) sum += v;
  const mean = sum / gray.length;
  let varSum = 0;
  for (const v of gray) varSum += (v - mean) ** 2;
  const contrast = Math.sqrt(varSum / gray.length);

  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let y = 1; y < canvas.height - 1; y++) {
    for (let x = 1; x < canvas.width - 1; x++) {
      const i = y * canvas.width + x;
      const lap = gray[i - 1] + gray[i + 1] + gray[i - canvas.width] + gray[i + canvas.width] - 4 * gray[i];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  const lapMean = lapSum / count;
  const sharpness = lapSqSum / count - lapMean * lapMean;

  canvas.width = 0;
  canvas.height = 0;

  return { sharpness, contrast, blurry: sharpness < 7, flat: contrast < 6 };
}

export type OcrPreprocessMode = 'enhanced' | 'adaptive' | 'binary';

function adaptiveThresholdGray(gray: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const integral = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const rowOff = (y + 1) * (w + 1);
    const prevOff = y * (w + 1);
    for (let x = 0; x < w; x++) {
      rowSum += gray[y * w + x];
      integral[rowOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }
  const radius = Math.max(14, Math.min(34, Math.round(Math.min(w, h) * 0.025)));
  const out = new Uint8ClampedArray(w * h);
  let darkCount = 0;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const localMean = sum / area;
      const isDark = gray[y * w + x] < localMean * 0.89;
      if (isDark) darkCount++;
      out[y * w + x] = isDark ? 0 : 255;
    }
  }
  // Light text on dark wrapper produces mostly black foreground unless inverted.
  const darkRatio = darkCount / (w * h);
  if (darkRatio > 0.58) {
    for (let i = 0; i < out.length; i++) {
      out[i] = 255 - out[i];
    }
  }
  return out;
}

export async function preprocessForOcr(src: string, mode: OcrPreprocessMode = 'enhanced'): Promise<string> {
  const img = await loadImage(src);
  // Upscale standard phone/label shots to ~1600-2400px so small ingredient print reaches ~20px+ letter height,
  // while bounding tall portrait crops so canvas pixel counts remain fast on mobile devices.
  const desiredW = Math.min(2400, Math.max(1600, img.naturalWidth));
  const aspect = img.naturalHeight / Math.max(1, img.naturalWidth);
  const targetW = desiredW * aspect > 3200 ? Math.max(900, Math.round(3200 / aspect)) : desiredW;
  const canvas = drawScaled(img, targetW);
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const gray = grayscale(ctx, w, h);
  const total = w * h;

  let outputGray: Uint8ClampedArray;
  if (mode === 'adaptive') {
    outputGray = adaptiveThresholdGray(gray, w, h);
  } else {
    const hist = new Array<number>(256).fill(0);
    for (const v of gray) hist[v]++;
    const pct = (p: number) => {
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc / total >= p) return i;
      }
      return 255;
    };
    const lo = pct(0.02);
    const hi = Math.max(lo + 1, pct(0.98));
    const stretched = new Uint8ClampedArray(total);
    for (let i = 0; i < total; i++) stretched[i] = ((gray[i] - lo) * 255) / (hi - lo);

    // Subtle 3x3 unsharp pass makes small packed ingredient fonts crisper without blowing out uneven shadows.
    const sharpened = new Uint8ClampedArray(total);
    sharpened.set(stretched);
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const lap =
          5 * stretched[i] -
          stretched[i - 1] -
          stretched[i + 1] -
          stretched[i - w] -
          stretched[i + w];
        const clamped = lap < 0 ? 0 : lap > 255 ? 255 : lap;
        sharpened[i] = Math.round(0.45 * stretched[i] + 0.55 * clamped);
      }
    }

    outputGray = sharpened;
    if (mode === 'binary') {
    const norm = new Array<number>(256).fill(0);
    for (const v of sharpened) norm[v]++;
    let sumAll = 0;
    for (let i = 0; i < 256; i++) sumAll += i * norm[i];
    let wB = 0;
    let sumB = 0;
    let best = 0;
    let threshold = 128;
    for (let t = 0; t < 256; t++) {
      wB += norm[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * norm[t];
      const mB = sumB / wB;
      const mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) ** 2;
      if (between > best) {
        best = between;
        threshold = t;
      }
    }
    let dark = 0;
    for (let i = 0; i < total; i++) if (sharpened[i] <= threshold) dark++;
    const darkRatio = dark / total;
      if (darkRatio > 0.02 && darkRatio < 0.72) {
        const bin = new Uint8ClampedArray(total);
        for (let i = 0; i < total; i++) bin[i] = sharpened[i] <= threshold ? 0 : 255;
        outputGray = bin;
      }
    }
  }

  const out = ctx.createImageData(w, h);
  for (let i = 0; i < total; i++) {
    const v = outputGray[i];
    out.data[i * 4] = v;
    out.data[i * 4 + 1] = v;
    out.data[i * 4 + 2] = v;
    out.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  const pngUrl = canvas.toDataURL('image/png');
  canvas.width = 0;
  canvas.height = 0;
  return pngUrl;
}
