import { createWorker, PSM, type Worker } from 'tesseract.js';

type ProgressFn = (progress: number) => void;

const WORKER_INIT_TIMEOUT_MS = 25000;
const OCR_RECOGNIZE_TIMEOUT_MS = 30000;

let workerPromise: Promise<Worker> | null = null;
let progressFn: ProgressFn | null = null;
let preloadPromise: Promise<void> | null = null;

export type OcrPageSegMode = 'auto' | 'sparse' | 'block';

const PSM_MAP: Record<OcrPageSegMode, PSM> = {
  auto: PSM.AUTO,
  sparse: PSM.SPARSE_TEXT,
  block: PSM.SINGLE_BLOCK,
};

function getLocalTesseractPaths() {
  const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return {
    workerPath: `${origin}/tesseract/worker.min.js`,
    corePath: `${origin}/tesseract`,
    langPath: `${origin}/tesseract`,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Scan cancelled.'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Scan cancelled.'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(label));
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

async function resetWorker(worker?: Worker | null) {
  workerPromise = null;
  if (worker) {
    try {
      await worker.terminate();
    } catch {
      // ignore termination failure
    }
  }
}

async function getWorker(signal?: AbortSignal): Promise<Worker> {
  if (!workerPromise) {
    const initPromise = (async () => {
      const paths = getLocalTesseractPaths();
      const worker = await createWorker('eng', 1, {
        workerPath: paths.workerPath,
        corePath: paths.corePath,
        langPath: paths.langPath,
        workerBlobURL: false,
        gzip: true,
        logger: (m: { status: string; progress: number }) => {
          if (m.status === 'recognizing text' && progressFn) progressFn(m.progress);
        },
      });
      // Full packaged food labels have boxes, borders, tables and logos;
      // PSM.AUTO segments columns and boxes far better than SINGLE_BLOCK.
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.AUTO,
        preserve_interword_spaces: '1',
        user_defined_dpi: '300',
      });
      return worker;
    })();
    workerPromise = initPromise;
    initPromise.catch(() => {
      if (workerPromise === initPromise) workerPromise = null;
    });
  }

  try {
    return await withTimeout(
      workerPromise,
      WORKER_INIT_TIMEOUT_MS,
      'On-device OCR engine timed out while loading.',
      signal
    );
  } catch (err) {
    const pending = workerPromise;
    workerPromise = null;
    if (pending) {
      pending.then((w) => w.terminate().catch(() => {})).catch(() => {});
    }
    throw err;
  }
}

export function countReadableChars(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]/gu);
  return matches ? matches.length : 0;
}

export function computeOcrConfidence(
  words: Array<{ text?: string; confidence: number }>,
  pageConfidence: number,
  rawText = ''
): number {
  const readableWords = words.filter((w) => {
    const token = (w.text ?? '').trim();
    if (!token) return false;
    return /[\p{L}\p{N}]{2,}/u.test(token) || /^[\p{L}\p{N}]$/u.test(token);
  });

  if (readableWords.length === 0) {
    const readableChars = countReadableChars(rawText);
    return readableChars < 12 ? Math.min(pageConfidence, 35) : pageConfidence;
  }

  let weightedSum = 0;
  let weightTotal = 0;
  for (const w of readableWords) {
    const alnumLen = countReadableChars(w.text ?? '');
    const weight = Math.max(1, Math.min(8, alnumLen));
    weightedSum += w.confidence * weight;
    weightTotal += weight;
  }

  const wordMean = weightTotal > 0 ? weightedSum / weightTotal : pageConfidence;
  const totalAlnum = countReadableChars(rawText || readableWords.map((w) => w.text ?? '').join(' '));
  // If very few readable characters were found, do not report artificially high clarity from one lucky word.
  if (totalAlnum < 20) {
    return Math.min(wordMean, 48);
  }
  return Math.max(0, Math.min(100, wordMean));
}

export function preloadOfflineOcrAssets(): Promise<void> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    return Promise.resolve();
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.resolve();
  }
  if (!preloadPromise) {
    preloadPromise = (async () => {
      // Wait briefly so the PWA Service Worker activates and claims this client
      // before we fetch /tesseract/* assets, ensuring CacheFirst intercepts them.
      if ('serviceWorker' in navigator) {
        await Promise.race([
          navigator.serviceWorker.ready.then(() => undefined).catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 2500)),
        ]);
      }

      const paths = getLocalTesseractPaths();
      const urls = [
        paths.workerPath,
        `${paths.corePath}/tesseract-core-simd-lstm.wasm.js`,
        `${paths.corePath}/tesseract-core-lstm.wasm.js`,
        `${paths.langPath}/eng.traineddata.gz`,
      ];

      const cache =
        typeof caches !== 'undefined'
          ? await caches.open('tesseract-assets-cache').catch(() => null)
          : null;

      await Promise.allSettled(
        urls.map(async (u) => {
          const res = await fetch(u, { method: 'GET', cache: 'default' });
          if (cache && res.ok) {
            try {
              await cache.put(u, res.clone());
            } catch {
              // ignore cache storage quota errors
            }
          }
        })
      );
    })();
  }
  return preloadPromise;
}

export async function runOcr(
  image: string,
  onProgress?: ProgressFn,
  signal?: AbortSignal,
  psm: OcrPageSegMode = 'auto'
): Promise<{ text: string; confidence: number }> {
  const worker = await getWorker(signal);
  progressFn = onProgress ?? null;
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM_MAP[psm],
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });
    const { data } = await withTimeout(
      worker.recognize(image),
      OCR_RECOGNIZE_TIMEOUT_MS,
      'On-device OCR timed out while reading the photo.',
      signal
    );
    // Page-level mean includes logos, barcodes and punctuation specks; score
    // readable alphanumeric words so noise borders do not skew clarity down.
    const words = (data as { words?: Array<{ text?: string; confidence: number }> }).words ?? [];
    const confidence = computeOcrConfidence(words, data.confidence, data.text);
    return { text: data.text, confidence };
  } catch (err) {
    await resetWorker(worker);
    throw err;
  } finally {
    progressFn = null;
  }
}
