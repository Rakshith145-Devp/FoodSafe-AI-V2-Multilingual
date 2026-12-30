import type { VisionExtraction } from '@/types';
import { VERCEL_SAFE_VISION_JSON_BYTES, measureVisionPayloadBytes } from '@/lib/imaging';

export interface VisionUploadImage {
  mimeType: string;
  data: string;
}

export class VisionApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const PAYLOAD_TOO_LARGE_MESSAGE =
  'Uploaded photos exceed the 4 MB cloud upload limit. Try fewer or closer photos, or use on-device OCR.';

export async function extractWithGeminiVision(
  images: VisionUploadImage[],
  externalSignal?: AbortSignal
): Promise<{ extraction: VisionExtraction; model: string }> {
  if (externalSignal?.aborted) {
    throw new VisionApiError(0, 'CANCELLED', 'Scan cancelled.');
  }

  const payloadBytes = measureVisionPayloadBytes(images);
  if (payloadBytes > VERCEL_SAFE_VISION_JSON_BYTES) {
    throw new VisionApiError(413, 'PAYLOAD_TOO_LARGE', PAYLOAD_TOO_LARGE_MESSAGE);
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 68000);

  let response: Response;
  try {
    response = await fetch('/api/scan/vision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      if (externalSignal?.aborted && !timedOut) {
        throw new VisionApiError(0, 'CANCELLED', 'Scan cancelled.');
      }
      throw new VisionApiError(504, 'CLIENT_TIMEOUT', 'Gemini Vision request took too long over the current connection.');
    }
    throw new VisionApiError(0, 'NETWORK_ERROR', 'Could not reach the Gemini Vision server.');
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }

  let payload: {
    ok?: boolean;
    model?: string;
    extraction?: VisionExtraction;
    error?: string;
    code?: string;
  };
  try {
    payload = (await response.json()) as typeof payload;
  } catch {
    if (response.status === 413) {
      throw new VisionApiError(413, 'PAYLOAD_TOO_LARGE', PAYLOAD_TOO_LARGE_MESSAGE);
    }
    throw new VisionApiError(
      response.status,
      'INVALID_SERVER_RESPONSE',
      'Server returned an unreadable response.'
    );
  }

  if (!response.ok || !payload.ok || !payload.extraction) {
    throw new VisionApiError(
      response.status,
      payload.code ?? 'VISION_FAILED',
      payload.error ?? 'Gemini Vision could not extract label details.'
    );
  }

  return {
    extraction: payload.extraction,
    model: payload.model ?? 'gemini-3.5-flash-lite',
  };
}
