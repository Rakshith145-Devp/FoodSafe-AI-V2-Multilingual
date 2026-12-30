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

const NON_BARCODE_LABEL_RE =
  /\b(?:f\.?\s*s\.?\s*s\.?\s*a\.?\s*i\.?|lic(?:ence|ense)?\.?\s*(?:no\.?|number|#)?|reg(?:istration)?\.?\s*(?:no\.?|#)|batch(?:\s*(?:no\.?|#))?|b\.?\s*no\.?|lot(?:\s*(?:no\.?|#))?|l\.?\s*no\.?|customer\s*care|toll\s*free|helpline|iso\s*\d+)\b/gi;

export function extractNonBarcodeNumbers(contextText: string | null | undefined): Set<string> {
  const blocked = new Set<string>();
  if (!contextText) return blocked;

  let match: RegExpExecArray | null;
  NON_BARCODE_LABEL_RE.lastIndex = 0;
  while ((match = NON_BARCODE_LABEL_RE.exec(contextText)) !== null) {
    const afterKeyword = contextText.slice(match.index + match[0].length, match.index + match[0].length + 48);
    // Stop at newline unless the very next line begins directly with the license/batch digits
    const lineEnd = afterKeyword.search(/[\r\n]/);
    const sameLine = lineEnd === -1 ? afterKeyword : afterKeyword.slice(0, lineEnd);
    const nextLine =
      lineEnd === -1 ? '' : afterKeyword.slice(lineEnd + 1).replace(/^\s+/, '');
    const snippet = /\d/.test(sameLine)
      ? sameLine
      : /^\d[\d\s-]{6,18}\d/.test(nextLine)
        ? nextLine.split(/[\r\n]/)[0]
        : '';
    const digitRuns = snippet.match(/\d[\d\s-]{6,18}\d/g) ?? [];
    for (const run of digitRuns) {
      const compact = run.replace(/[\s-]/g, '');
      if (compact.length >= 8 && compact.length <= 16) {
        blocked.add(compact);
        // Also guard against a dropped leading/trailing OCR digit from an FSSAI/license ID
        if (compact.length === 14) {
          blocked.add(compact.slice(0, 13));
          blocked.add(compact.slice(1));
        }
      }
    }
  }

  // Indian FSSAI license numbers are 14 digits beginning with 1 (state/central license) or 2 (registration)
  const standalone14 = contextText.match(/\b[12](?:0\d|[12]\d|3[0-8])\d{11}\b/g) ?? [];
  for (const num of standalone14) {
    blocked.add(num);
  }
  return blocked;
}

export function isLikelyFssaiNumber(digits: string, contextText?: string | null): boolean {
  const cleaned = digits.replace(/[\s-]/g, '').trim();
  if (!/^\d{8,14}$/.test(cleaned)) return false;

  if (contextText) {
    const blocked = extractNonBarcodeNumbers(contextText);
    if (blocked.has(cleaned)) return true;
    // Block any 14-digit license pattern when FSSAI/licence text appears anywhere on the label
    if (
      cleaned.length === 14 &&
      /^[12]\d{13}$/.test(cleaned) &&
      /\b(?:f\.?\s*s\.?\s*s\.?\s*a\.?\s*i\.?|lic(?:ence|ense)?\.?\s*no)\b/i.test(contextText)
    ) {
      return true;
    }
  }

  // Standard Indian FSSAI license format: 14 digits starting with 1 or 2 + state/UT code 00-38
  if (cleaned.length === 14 && /^[12](?:0\d|[12]\d|3[0-8])\d{11}$/.test(cleaned)) {
    return true;
  }

  return false;
}

export function normalizeBarcodeCandidate(
  raw: string | null | undefined,
  contextText?: string | null
): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s-]/g, '').trim();
  if (!/^\d{8,14}$/.test(cleaned)) return null;
  if (![8, 12, 13, 14].includes(cleaned.length)) return null;
  if (!isValidGtinCheckDigit(cleaned)) return null;
  if (isLikelyFssaiNumber(cleaned, contextText)) return null;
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

  // 2. Cross-browser pure-TypeScript fallback via @zxing/browser restricted to retail EAN/UPC barcodes
  try {
    const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
      import('@zxing/browser'),
      import('@zxing/library'),
    ]);
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
    ]);
    const reader = new BrowserMultiFormatReader(hints);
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
