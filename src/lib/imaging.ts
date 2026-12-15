const IMAGE_LOAD_TIMEOUT_MS = 10000;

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

function drawScaled(img: HTMLImageElement, targetW: number): HTMLCanvasElement {
  const scale = targetW / img.naturalWidth;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create image canvas context.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function encodeVisionCanvas(img: HTMLImageElement, maxDim: number, quality = 0.82): { mimeType: string; data: string } {
  const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
  const canvas = drawScaled(img, targetW);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  return {
    mimeType: 'image/jpeg',
    data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
  };
}

export async function toThumb(src: string, size = 360): Promise<string> {
  const img = await loadImage(src);
  const canvas = drawScaled(img, size);
  return canvas.toDataURL('image/jpeg', 0.72);
}

export async function prepareForVision(src: string, maxDim = 1280): Promise<{ mimeType: string; data: string }> {
  const img = await loadImage(src);
  return encodeVisionCanvas(img, maxDim, 0.82);
}

export async function prepareScanImage(
  src: string,
  thumbSize = 280,
  maxDim = 1200
): Promise<{ thumbUrl: string; visionImage: { mimeType: string; data: string } }> {
  const img = await loadImage(src);
  const thumbUrl = drawScaled(img, thumbSize).toDataURL('image/jpeg', 0.72);
  const visionImage = encodeVisionCanvas(img, maxDim, 0.82);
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

  return { sharpness, contrast, blurry: sharpness < 30, flat: contrast < 12 };
}

export async function preprocessForOcr(src: string): Promise<string> {
  const img = await loadImage(src);
  const targetW = Math.min(1500, Math.max(900, img.naturalWidth));
  const canvas = drawScaled(img, targetW);
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const gray = grayscale(ctx, w, h);

  const hist = new Array<number>(256).fill(0);
  for (const v of gray) hist[v]++;
  const total = w * h;
  const pct = (p: number) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc / total >= p) return i;
    }
    return 255;
  };
  const lo = pct(0.04);
  const hi = Math.max(lo + 1, pct(0.96));
  const stretched = new Uint8ClampedArray(total);
  for (let i = 0; i < total; i++) stretched[i] = ((gray[i] - lo) * 255) / (hi - lo);

  // Otsu threshold
  const norm = new Array<number>(256).fill(0);
  for (const v of stretched) norm[v]++;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * norm[i];
  let wB = 0, sumB = 0, best = 0, threshold = 128;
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

  const out = ctx.createImageData(w, h);
  let dark = 0;
  for (let i = 0; i < total; i++) if (stretched[i] <= threshold) dark++;
  const darkRatio = dark / total;
  const useBinary = darkRatio > 0.02 && darkRatio < 0.72;

  for (let i = 0; i < total; i++) {
    const v = useBinary ? (stretched[i] <= threshold ? 0 : 255) : stretched[i];
    out.data[i * 4] = v;
    out.data[i * 4 + 1] = v;
    out.data[i * 4 + 2] = v;
    out.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return canvas.toDataURL('image/png');
}
