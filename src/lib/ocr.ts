import { createWorker, PSM, type Worker } from 'tesseract.js';

type ProgressFn = (progress: number) => void;

const WORKER_INIT_TIMEOUT_MS = 20000;
const OCR_RECOGNIZE_TIMEOUT_MS = 25000;

let workerPromise: Promise<Worker> | null = null;
let progressFn: ProgressFn | null = null;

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
      const worker = await createWorker('eng', 1, {
        logger: (m: { status: string; progress: number }) => {
          if (m.status === 'recognizing text' && progressFn) progressFn(m.progress);
        },
      });
      // Food labels are one dense text block: PSM 6 reads them as a unit
      // instead of fragmenting the page like the default PSM 3 does.
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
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

export async function runOcr(
  image: string,
  onProgress?: ProgressFn,
  signal?: AbortSignal
): Promise<{ text: string; confidence: number }> {
  const worker = await getWorker(signal);
  progressFn = onProgress ?? null;
  try {
    const { data } = await withTimeout(
      worker.recognize(image),
      OCR_RECOGNIZE_TIMEOUT_MS,
      'On-device OCR timed out while reading the photo.',
      signal
    );
    // Page-level mean includes logos, barcodes and tables; the words the
    // parser actually uses give a fairer confidence figure.
    const words = (data as { words?: { confidence: number }[] }).words ?? [];
    const confidence = words.length > 0 ? words.reduce((sum, w) => sum + w.confidence, 0) / words.length : data.confidence;
    return { text: data.text, confidence };
  } catch (err) {
    await resetWorker(worker);
    throw err;
  } finally {
    progressFn = null;
  }
}
