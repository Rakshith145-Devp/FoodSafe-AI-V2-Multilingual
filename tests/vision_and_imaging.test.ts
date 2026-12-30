import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VISION_ATTEMPTS,
  MAX_TOTAL_BASE64_LENGTH,
  VisionServiceError,
  isTimeoutOrAbortError,
  mapGeminiError,
  normalizeVisionPayload,
  runVisionAttempts,
  validateVisionImages,
} from '../server/vision.ts';
import { computeVisionTargetDimensions, getVisionUploadBudget } from '../src/lib/imaging.ts';

const VALID_SAMPLE_RESULT = {
  productName: 'Oat Digestive Biscuits',
  rawText: 'Ingredients: Whole Wheat Flour, Sugar, Milk Solids, Salt. Best Before: 12/2028',
  ingredients: ['Whole Wheat Flour', 'Sugar', 'Milk Solids', 'Salt'],
  declaredContains: ['Wheat', 'Milk'],
  mayContain: [],
  additives: [{ code: 'E322', name: 'E322 Lecithin' }],
  expiryText: 'Best Before: 12/2028',
  expiryIso: '2028-12',
  sugarPer100g: 18.5,
  sodiumMgPer100g: 320,
  saltGPer100g: 0.8,
  confidence: 94,
  unreadableFields: [],
  notes: [],
};

describe('Gemini Vision reliability, retry/timeout handling, and mobile image sizing', () => {
  it('Validates individual images and enforces combined multi-photo payload bounds', () => {
    assert.throws(() => validateVisionImages({ images: [] }), /Provide at least one/i);
    assert.throws(
      () =>
        validateVisionImages({
          images: [{ mimeType: 'image/heic', data: 'AAAA' }],
        }),
      /Unsupported image type/i
    );

    const chunkLen = Math.floor(MAX_TOTAL_BASE64_LENGTH / 4) + 1000;
    const bigBase64 = 'A'.repeat(chunkLen);
    assert.throws(
      () =>
        validateVisionImages({
          images: [
            { mimeType: 'image/jpeg', data: bigBase64 },
            { mimeType: 'image/jpeg', data: bigBase64 },
            { mimeType: 'image/jpeg', data: bigBase64 },
            { mimeType: 'image/jpeg', data: bigBase64 },
          ],
        }),
      /Combined size of the selected photographs/i
    );
  });

  it('Computes mobile photo target dimensions and multi-photo byte budgets cleanly', () => {
    const single = getVisionUploadBudget(1);
    const multi = getVisionUploadBudget(4);
    assert.equal(single.maxDim, 1280);
    assert.equal(multi.maxDim, 1080);
    assert.ok(multi.maxBase64Chars < single.maxBase64Chars);

    const dims = computeVisionTargetDimensions(4032, 3024, single.maxDim);
    assert.equal(dims.width, 1280);
    assert.equal(dims.height, 960);
  });

  it('Normalizes confidence fractions, nullable strings, and valid ISO dates', () => {
    const normalized = normalizeVisionPayload({
      productName: 'N/A',
      rawText: 'Ingredients: Oats, Water',
      ingredients: ['Oats', 'none', 'Water'],
      declaredContains: ['Unknown'],
      mayContain: [],
      additives: [{ code: 'E322', name: 'Lecithin' }],
      expiryText: 'Use By 2027-08',
      expiryIso: '2027-08',
      sugarPer100g: 4.2,
      sodiumMgPer100g: null,
      saltGPer100g: null,
      confidence: 0.91,
      unreadableFields: [],
      notes: [],
    });

    assert.equal(normalized.productName, null);
    assert.deepEqual(normalized.ingredients, ['Oats', 'Water']);
    assert.deepEqual(normalized.declaredContains, []);
    assert.equal(normalized.expiryIso, '2027-08');
    assert.equal(normalized.confidence, 91);
  });

  it('Uses Interactions API first and succeeds without unnecessary retries', async () => {
    const called: string[] = [];
    const result = await runVisionAttempts({
      images: [{ mimeType: 'image/jpeg', data: 'AAAA' }],
      executeAttempt: async (attempt) => {
        called.push(`${attempt.surface}:${attempt.model}`);
        return VALID_SAMPLE_RESULT;
      },
    });

    assert.equal(result.model, 'gemini-3.5-flash-lite');
    assert.deepEqual(called, ['interactions:gemini-3.5-flash-lite']);
    assert.equal(DEFAULT_VISION_ATTEMPTS[0].timeoutMs >= 30000, true);
  });

  it('Falls back across API surface and fallback model on transient 503 overload', async () => {
    const called: string[] = [];
    const result = await runVisionAttempts({
      images: [{ mimeType: 'image/jpeg', data: 'AAAA' }],
      attempts: [
        { surface: 'interactions', model: 'gemini-3.5-flash-lite', timeoutMs: 12000, delayMs: 0 },
        { surface: 'generateContent', model: 'gemini-3.5-flash-lite', timeoutMs: 12000, delayMs: 10 },
        { surface: 'interactions', model: 'gemini-4-hydrogen', timeoutMs: 12000, delayMs: 10, thinkingLevel: 'low' },
      ],
      executeAttempt: async (attempt) => {
        called.push(`${attempt.surface}:${attempt.model}`);
        if (called.length < 3) {
          const err = new Error('This model is currently experiencing high demand (UNAVAILABLE)') as Error & {
            status: number;
          };
          err.status = 503;
          throw err;
        }
        return VALID_SAMPLE_RESULT;
      },
    });

    assert.equal(result.model, 'gemini-4-hydrogen');
    assert.equal(called.length, 3);
  });

  it('Preserves upstream 503 error instead of masking it with a trailing AbortError', async () => {
    await assert.rejects(
      () =>
        runVisionAttempts({
          images: [{ mimeType: 'image/jpeg', data: 'AAAA' }],
          attempts: [
            { surface: 'interactions', model: 'gemini-3.5-flash-lite', timeoutMs: 10000, delayMs: 0 },
            { surface: 'generateContent', model: 'gemini-3.5-flash-lite', timeoutMs: 10000, delayMs: 10 },
          ],
          executeAttempt: async (attempt) => {
            if (attempt.surface === 'interactions') {
              const err = new Error('Service temporarily unavailable') as Error & { status: number };
              err.status = 503;
              throw err;
            }
            const abortErr = new Error('Request aborted by client: AbortError: This operation was aborted');
            abortErr.name = 'APIUserAbortError';
            throw abortErr;
          },
        }),
      (err: unknown) =>
        err instanceof VisionServiceError && err.status === 503 && err.code === 'GEMINI_TEMPORARILY_UNAVAILABLE'
    );
  });

  it('Recognizes APIUserAbortError and stops immediately on auth failure or client cancellation', async () => {
    const abortErr = new Error('Request aborted by client: AbortError');
    abortErr.name = 'APIUserAbortError';
    assert.equal(isTimeoutOrAbortError(abortErr), true);
    assert.equal(mapGeminiError(abortErr).code, 'GEMINI_TIMEOUT');

    let calls = 0;
    await assert.rejects(
      () =>
        runVisionAttempts({
          images: [{ mimeType: 'image/jpeg', data: 'AAAA' }],
          executeAttempt: async () => {
            calls += 1;
            const err = new Error('PERMISSION_DENIED') as Error & { status: number };
            err.status = 403;
            throw err;
          },
        }),
      (err: unknown) => err instanceof VisionServiceError && err.code === 'GEMINI_AUTH_ERROR'
    );
    assert.equal(calls, 1);

    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        runVisionAttempts({
          images: [{ mimeType: 'image/jpeg', data: 'AAAA' }],
          externalSignal: ac.signal,
          executeAttempt: async () => VALID_SAMPLE_RESULT,
        }),
      (err: unknown) => err instanceof VisionServiceError && err.code === 'CLIENT_CANCELLED'
    );
  });
});
