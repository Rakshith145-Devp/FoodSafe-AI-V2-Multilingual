export function isValidGtinCheckDigit(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false;
  if (![8, 12, 13, 14].includes(digits.length)) return false;
  const nums = digits.split('').map(Number);
  const checkDigit = nums[nums.length - 1];
  let sum = 0;
  for (let i = nums.length - 2, pos = 0; i >= 0; i--, pos++) {
    sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const computed = (10 - (sum % 10)) % 10;
  return computed === checkDigit;
}

export function normalizeBarcodeCandidate(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s-]/g, '').trim();
  if (!/^\d{8,14}$/.test(cleaned)) return null;
  if ([8, 12, 13, 14].includes(cleaned.length) && !isValidGtinCheckDigit(cleaned)) {
    return null;
  }
  return cleaned;
}

interface NativeBarcodeDetectorResult {
  rawValue?: string;
}

interface NativeBarcodeDetectorInstance {
  detect: (source: ImageBitmapSource) => Promise<NativeBarcodeDetectorResult[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorInstance;
}

function getNativeBarcodeDetector(): NativeBarcodeDetectorCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor };
  return typeof win.BarcodeDetector === 'function' ? win.BarcodeDetector : null;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = src;
  });
}

export async function detectBarcodeFromImage(dataUrl: string): Promise<string | null> {
  if (typeof window === 'undefined' || !dataUrl) return null;

  // 1. Fast native BarcodeDetector API when available (Chrome / Android / Edge)
  const DetectorCtor = getNativeBarcodeDetector();
  if (DetectorCtor) {
    try {
      const img = await loadImageElement(dataUrl);
      const detector = new DetectorCtor({
        formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'],
      });
      const detected = await detector.detect(img);
      for (const item of detected) {
        const candidate = normalizeBarcodeCandidate(item.rawValue);
        if (candidate) return candidate;
      }
    } catch {
      // Fall through to cross-browser ZXing decoder
    }
  }

  // 2. Cross-browser pure-TypeScript fallback via @zxing/browser
  try {
    const { BrowserMultiFormatReader } = await import('@zxing/browser');
    const reader = new BrowserMultiFormatReader();
    const res = await reader.decodeFromImageUrl(dataUrl);
    const candidate = normalizeBarcodeCandidate(res?.getText?.());
    if (candidate) return candidate;
  } catch {
    // No readable barcode in this image — expected for ingredient/nutrition-only photos
  }

  return null;
}

export async function detectBarcodeFromImages(dataUrls: string[]): Promise<string | null> {
  for (const src of dataUrls) {
    const found = await detectBarcodeFromImage(src);
    if (found) return found;
  }
  return null;
}
