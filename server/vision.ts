import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export interface VisionImageInput {
  mimeType: string;
  data: string;
}

export interface VisionAdditive {
  code: string;
  name: string;
}

export interface VisionExtractionResult {
  productName: string | null;
  rawText: string;
  ingredients: string[];
  declaredContains: string[];
  mayContain: string[];
  additives: VisionAdditive[];
  expiryText: string | null;
  expiryIso: string | null;
  sugarPer100g: number | null;
  sodiumMgPer100g: number | null;
  saltGPer100g: number | null;
  confidence: number;
  unreadableFields: string[];
  notes: string[];
}

export class VisionServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const MAX_VISION_IMAGES = 5;
export const MAX_IMAGE_BASE64_LENGTH = 6 * 1024 * 1024; // ~4.5 MB decoded per image
export const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const PRIMARY_VISION_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_VISION_MODEL = 'gemini-4-hydrogen';

const EXTRACTION_PROMPT = [
  'You are a precision optical extraction engine for packaged food labels.',
  'Analyze ALL provided photographs together as parts of the SAME food product (for example: front label, ingredient list, allergen notice, nutrition facts table, and expiry/best-before stamp).',
  'Merge findings from every photo into one unified JSON object (e.g. ingredients from one photo, expiry date from another, nutrition facts from another).',
  'Rules:',
  '1. Transcribe only text and values actually visible in the photographs. NEVER guess, infer, extrapolate, or invent missing ingredients, allergens, dates, or nutrition figures.',
  '2. If a field is absent, cropped, blurry, obscured by glare, or too low-resolution to read reliably, return null (for scalar fields) or [] (for arrays) and list that field category in unreadableFields using one or more of: "productName", "ingredients", "allergens", "additives", "expiry", "nutrition".',
  '3. Put all readable text from all images in rawText (preserving all printed dates, MFG/PKD/Use By/Expiry/Best Before labels, and batch lines verbatim).',
  '4. Extract ingredients as an ordered list of individual ingredient strings.',
  '5. Extract declaredContains from explicit "Contains:" / allergen statements, and mayContain from "May contain" / "Made in a facility" / "Traces" statements.',
  '6. Extract additives and E-numbers (e.g. code "E322", name "E322 Soya Lecithin" or "Sodium Benzoate").',
  '7. Carefully distinguish Manufacturing Date (MFG/MFD), Packed On (PKD), and Batch/Lot numbers from Use By, Expiry Date (EXP), and Best Before (BB). NEVER return a manufacturing, packing, or batch date in expiryText or expiryIso. Extract expiryText verbatim including its label if legible (e.g. "Use By November 2027"). Set expiryIso to YYYY-MM-DD when a day is printed, or YYYY-MM when ONLY month and year are printed (NEVER invent day 01). Set both to null if no expiry/use-by/best-before date is legible.',
  '8. Extract sugarPer100g (grams per 100g/100ml), sodiumMgPer100g (mg per 100g/100ml), and saltGPer100g (grams of salt per 100g/100ml) when clearly readable; otherwise null.',
  '9. Report confidence honestly from 0 to 100 reflecting overall legibility and completeness of the label photos.',
].join('\n');

const VISION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    productName: {
      type: Type.STRING,
      nullable: true,
      description: 'Product name visible on the packaging, or null if not visible/readable.',
    },
    rawText: {
      type: Type.STRING,
      description: 'Verbatim readable text transcribed across all provided label photographs.',
    },
    ingredients: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Individual ingredients in label order, or empty array if unreadable.',
    },
    declaredContains: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Explicitly declared allergens from Contains/Allergen statements.',
    },
    mayContain: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Cross-contamination allergens from May Contain / facility warnings.',
    },
    additives: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          code: { type: Type.STRING },
          name: { type: Type.STRING },
        },
        required: ['code', 'name'],
      },
      description: 'Visible E-numbers and food additives.',
    },
    expiryText: {
      type: Type.STRING,
      nullable: true,
      description: 'Exact printed Use By, Expiry, or Best Before text (never MFG/PKD/Batch), or null if not readable.',
    },
    expiryIso: {
      type: Type.STRING,
      nullable: true,
      description: 'ISO date YYYY-MM-DD if day is printed, or YYYY-MM if only month and year are printed (do not invent day 01), otherwise null.',
    },
    sugarPer100g: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Sugars in grams per 100g or 100ml, or null if not stated/unreadable.',
    },
    sodiumMgPer100g: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Sodium in mg per 100g or 100ml, or null if not stated/unreadable.',
    },
    saltGPer100g: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Salt in grams per 100g or 100ml, or null if not stated/unreadable.',
    },
    confidence: {
      type: Type.NUMBER,
      description: 'Overall extraction confidence percentage as an integer from 0 to 100 (e.g. 92 for sharp text, not 0-1).',
    },
    unreadableFields: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Field categories that were missing, obscured, or unreadable.',
    },
    notes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Factual notes about image legibility or missing label panels.',
    },
  },
  required: [
    'rawText',
    'ingredients',
    'declaredContains',
    'mayContain',
    'additives',
    'confidence',
    'unreadableFields',
    'notes',
  ],
};

export function validateVisionImages(body: unknown): VisionImageInput[] {
  if (!body || typeof body !== 'object') {
    throw new VisionServiceError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  const images = (body as { images?: unknown }).images;
  if (!Array.isArray(images) || images.length === 0) {
    throw new VisionServiceError(400, 'NO_IMAGES', 'Provide at least one food-label photograph.');
  }
  if (images.length > MAX_VISION_IMAGES) {
    throw new VisionServiceError(
      400,
      'TOO_MANY_IMAGES',
      `Up to ${MAX_VISION_IMAGES} photographs can be analysed per scan.`
    );
  }

  return images.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new VisionServiceError(400, 'INVALID_IMAGE', `Image at index ${idx} is invalid.`);
    }
    const { mimeType, data } = item as { mimeType?: unknown; data?: unknown };
    if (typeof mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new VisionServiceError(
        400,
        'UNSUPPORTED_MIME',
        `Unsupported image type at index ${idx}. Use JPEG, PNG, or WebP.`
      );
    }
    if (typeof data !== 'string' || data.length === 0) {
      throw new VisionServiceError(400, 'EMPTY_IMAGE', `Image data at index ${idx} is empty.`);
    }
    if (data.length > MAX_IMAGE_BASE64_LENGTH) {
      throw new VisionServiceError(
        400,
        'IMAGE_TOO_LARGE',
        `Image at index ${idx} exceeds the maximum allowed size.`
      );
    }
    if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) {
      throw new VisionServiceError(400, 'INVALID_BASE64', `Image at index ${idx} is not valid base64.`);
    }
    return { mimeType, data: data.replace(/\s+/g, '') };
  });
}

function cleanStringArray(val: unknown, max = 60): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => v.length > 0 && !/^(null|none|n\/a|not detected|unknown)$/i.test(v))
    .slice(0, max);
}

function cleanNullableString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed || /^(null|none|n\/a|not detected|unknown)$/i.test(trimmed)) return null;
  return trimmed;
}

function cleanNullableNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return val;
}

export function normalizeVisionPayload(raw: unknown): VisionExtractionResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const additivesRaw = Array.isArray(obj.additives) ? obj.additives : [];
  const additives: VisionAdditive[] = additivesRaw
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({
      code: typeof a.code === 'string' ? a.code.trim() : '',
      name: typeof a.name === 'string' ? a.name.trim() : '',
    }))
    .filter((a) => a.code.length > 0 || a.name.length > 0)
    .slice(0, 20);

  const rawTextTrimmed = typeof obj.rawText === 'string' ? obj.rawText.trim() : '';
  let rawConf = typeof obj.confidence === 'number' && Number.isFinite(obj.confidence) ? obj.confidence : 0;
  if (rawConf > 0 && rawConf <= 1 && (rawConf < 1 || rawTextTrimmed.length > 0)) {
    rawConf = rawConf * 100;
  }
  const confidence = Math.max(0, Math.min(100, Math.round(rawConf)));

  const expiryIsoRaw = cleanNullableString(obj.expiryIso);
  const expiryIso = expiryIsoRaw && /^\d{4}-\d{2}(?:-\d{2})?$/.test(expiryIsoRaw) ? expiryIsoRaw : null;

  return {
    productName: cleanNullableString(obj.productName),
    rawText: rawTextTrimmed,
    ingredients: cleanStringArray(obj.ingredients, 60),
    declaredContains: cleanStringArray(obj.declaredContains, 20),
    mayContain: cleanStringArray(obj.mayContain, 20),
    additives,
    expiryText: cleanNullableString(obj.expiryText),
    expiryIso,
    sugarPer100g: cleanNullableNumber(obj.sugarPer100g),
    sodiumMgPer100g: cleanNullableNumber(obj.sodiumMgPer100g),
    saltGPer100g: cleanNullableNumber(obj.saltGPer100g),
    confidence,
    unreadableFields: cleanStringArray(obj.unreadableFields, 15),
    notes: cleanStringArray(obj.notes, 10),
  };
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function mapGeminiError(err: unknown): VisionServiceError {
  if (err instanceof VisionServiceError) return err;
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 502;
  const name = err instanceof Error ? err.name : 'UnknownError';
  const msg = err instanceof Error ? err.message : 'Gemini Vision request failed.';

  console.error('[Gemini Vision Error]', { name, status, message: msg.slice(0, 300) });

  if (name === 'AbortError' || /timeout|timed out|UND_ERR_HEADERS_TIMEOUT/i.test(msg)) {
    return new VisionServiceError(
      504,
      'GEMINI_TIMEOUT',
      'Gemini Vision timed out while reading the uploaded photographs. Try clearer or fewer photos.'
    );
  }
  if (err instanceof SyntaxError) {
    return new VisionServiceError(
      502,
      'GEMINI_INVALID_JSON_RESPONSE',
      'Gemini Vision returned a malformed response that could not be parsed.'
    );
  }
  if (status === 400 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
    return new VisionServiceError(
      status === 403 ? 403 : 400,
      'GEMINI_AUTH_ERROR',
      'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return new VisionServiceError(
      429,
      'GEMINI_QUOTA_EXCEEDED',
      'Gemini Vision rate limit or quota reached. Falling back to on-device OCR.'
    );
  }
  if (status === 404 || /NOT_FOUND/i.test(msg)) {
    return new VisionServiceError(502, 'GEMINI_MODEL_ERROR', 'Configured Gemini Vision model was not found.');
  }
  if (status === 503 || /UNAVAILABLE|overloaded/i.test(msg)) {
    return new VisionServiceError(
      503,
      'GEMINI_TEMPORARILY_UNAVAILABLE',
      'Gemini Vision is temporarily busy (503). Try again in a moment.'
    );
  }
  return new VisionServiceError(
    502,
    'GEMINI_UPSTREAM_ERROR',
    `Gemini Vision could not process the image (${name}${status ? ` ${status}` : ''}).`
  );
}

const PRIMARY_ATTEMPT_TIMEOUT_MS = 15000;
const FALLBACK_ATTEMPT_TIMEOUT_MS = 12000;
const MAX_TOTAL_VISION_BUDGET_MS = 32000;

async function callVisionModel(
  ai: GoogleGenAI,
  model: string,
  parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }>,
  timeoutMs: number
): Promise<VisionExtractionResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const config: {
      responseMimeType: string;
      responseSchema: typeof VISION_RESPONSE_SCHEMA;
      thinkingConfig?: { thinkingLevel: ThinkingLevel };
      abortSignal: AbortSignal;
    } = {
      responseMimeType: 'application/json',
      responseSchema: VISION_RESPONSE_SCHEMA,
      abortSignal: controller.signal,
    };
    if (model === 'gemini-4-hydrogen') {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }

    const response = await ai.models.generateContent({
      model,
      contents: { parts },
      config,
    });
    clearTimeout(timer);

    const text = stripJsonFences(response.text ?? '');
    if (!text) {
      throw new VisionServiceError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini Vision returned an empty response.');
    }
    const parsed = JSON.parse(text) as unknown;
    return normalizeVisionPayload(parsed);
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

function classifyRetryability(err: unknown): { isQuota429: boolean; isOverloadOrTimeout: boolean } {
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 0;
  const msg = err instanceof Error ? err.message : '';
  const isTimeout = err instanceof Error && err.name === 'AbortError';
  const isQuota429 = status === 429 || /RESOURCE_EXHAUSTED/i.test(msg);
  const isOverloadOrTimeout = isTimeout || status === 503 || /UNAVAILABLE|overloaded/i.test(msg);
  return { isQuota429, isOverloadOrTimeout };
}

export async function analyzeLabelWithGeminiMeta(
  images: VisionImageInput[],
  apiKey: string | undefined = process.env.GEMINI_API_KEY
): Promise<{ extraction: VisionExtractionResult; model: string }> {
  if (!apiKey || apiKey.trim().length === 0) {
    throw new VisionServiceError(
      503,
      'GEMINI_NOT_CONFIGURED',
      'Gemini Vision API key is not configured on the server.'
    );
  }

  const ai = new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const parts = [
    ...images.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    })),
    {
      text: `${EXTRACTION_PROMPT}\n\nNumber of label photographs attached: ${images.length}.`,
    },
  ];

  const startedAt = Date.now();
  const attempts: Array<{ model: string; timeoutMs: number; delayMs: number }> = [
    { model: PRIMARY_VISION_MODEL, timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS, delayMs: 0 },
    { model: PRIMARY_VISION_MODEL, timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS, delayMs: 800 },
    { model: PRIMARY_VISION_MODEL, timeoutMs: PRIMARY_ATTEMPT_TIMEOUT_MS, delayMs: 1600 },
    { model: FALLBACK_VISION_MODEL, timeoutMs: FALLBACK_ATTEMPT_TIMEOUT_MS, delayMs: 0 },
  ];
  const quotaExhaustedModels = new Set<string>();
  let lastError: unknown;

  for (const attempt of attempts) {
    if (quotaExhaustedModels.has(attempt.model)) continue;

    const remainingBudget = MAX_TOTAL_VISION_BUDGET_MS - (Date.now() - startedAt);
    if (remainingBudget < 4000) break;

    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(attempt.delayMs, remainingBudget - 3500)));
    }

    const effectiveTimeout = Math.min(attempt.timeoutMs, MAX_TOTAL_VISION_BUDGET_MS - (Date.now() - startedAt));
    if (effectiveTimeout < 3000) break;

    try {
      const extraction = await callVisionModel(ai, attempt.model, parts, effectiveTimeout);
      return { extraction, model: attempt.model };
    } catch (err) {
      const { isQuota429, isOverloadOrTimeout } = classifyRetryability(err);
      if (isQuota429) {
        quotaExhaustedModels.add(attempt.model);
      }
      if (!lastError || !(attempt.model === FALLBACK_VISION_MODEL && isQuota429)) {
        lastError = err;
      }
      if (!isQuota429 && !isOverloadOrTimeout) {
        break;
      }
    }
  }

  throw mapGeminiError(lastError);
}

export async function analyzeLabelWithGemini(
  images: VisionImageInput[],
  apiKey: string | undefined = process.env.GEMINI_API_KEY
): Promise<VisionExtractionResult> {
  const { extraction } = await analyzeLabelWithGeminiMeta(images, apiKey);
  return extraction;
}
