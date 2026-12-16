import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { callOpenAiCompatibleJson, isValidHttpEndpoint } from './aiProvider.ts';

export type SupportedExplainLanguage = 'en' | 'kn' | 'hi' | 'ta';

const LANGUAGE_LABELS: Record<SupportedExplainLanguage, { name: string; native: string }> = {
  en: { name: 'English', native: 'English' },
  kn: { name: 'Kannada', native: 'ಕನ್ನಡ' },
  hi: { name: 'Hindi', native: 'हिन्दी' },
  ta: { name: 'Tamil', native: 'தமிழ்' },
};

export interface ExplainRequestPayload {
  mode: 'summary' | 'ask';
  language: SupportedExplainLanguage;
  question?: string;
  productName: string;
  verdict: 'safe' | 'caution' | 'danger';
  ingredients: string[];
  additives: Array<{ code: string; name: string; concern: boolean }>;
  findings: Array<{ level: string; title: string; detail: string }>;
  expiryText?: string;
  expiryStatus?: string;
  sugarPer100g?: number;
  sodiumMgPer100g?: number;
  profileSummary?: {
    allergies: string[];
    diets: string[];
    health: string[];
  };
}

export interface ExplainSummaryResponse {
  summary: string;
  whyClassification: string;
  ingredientNotes: string[];
  guidance: string;
  language: SupportedExplainLanguage;
  model: string;
}

export interface ExplainAskResponse {
  answer: string;
  language: SupportedExplainLanguage;
  model: string;
}

export class ExplainServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const PRIMARY_EXPLAIN_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_EXPLAIN_MODEL = 'gemini-4-hydrogen';

const SUMMARY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    summary: {
      type: Type.STRING,
      description: 'Warm, plain-language 2-sentence overview of this food label for the user in the requested language.',
    },
    whyClassification: {
      type: Type.STRING,
      description: 'Clear 1-2 sentence explanation of why the deterministic engine assigned the given SAFE/CAUTION/AVOID classification.',
    },
    ingredientNotes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 4 concise notes explaining flagged ingredients, allergens, or additives while keeping original ingredient names, E-numbers, and numbers intact.',
    },
    guidance: {
      type: Type.STRING,
      description: 'Practical, calm next step without fear-mongering or false guarantees.',
    },
  },
  required: ['summary', 'whyClassification', 'ingredientNotes', 'guidance'],
};

const ASK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    answer: {
      type: Type.STRING,
      description: 'Concise, helpful answer strictly grounded in the scanned label and authoritative safety classification.',
    },
  },
  required: ['answer'],
};

export function validateExplainRequest(body: unknown): ExplainRequestPayload {
  if (!body || typeof body !== 'object') {
    throw new ExplainServiceError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  const obj = body as Record<string, unknown>;
  const mode = obj.mode === 'ask' ? 'ask' : 'summary';
  const languageRaw = typeof obj.language === 'string' ? obj.language : 'en';
  const language: SupportedExplainLanguage =
    languageRaw === 'kn' || languageRaw === 'hi' || languageRaw === 'ta' ? languageRaw : 'en';

  const verdictRaw = obj.verdict;
  if (verdictRaw !== 'safe' && verdictRaw !== 'caution' && verdictRaw !== 'danger') {
    throw new ExplainServiceError(400, 'INVALID_VERDICT', 'Valid safety verdict is required.');
  }

  const productName = typeof obj.productName === 'string' && obj.productName.trim() ? obj.productName.trim().slice(0, 120) : 'Scanned product';
  const question = typeof obj.question === 'string' ? obj.question.trim().slice(0, 400) : undefined;
  if (mode === 'ask' && (!question || question.length < 2)) {
    throw new ExplainServiceError(400, 'MISSING_QUESTION', 'Enter a short question about this product.');
  }

  const ingredients = Array.isArray(obj.ingredients)
    ? obj.ingredients.filter((x): x is string => typeof x === 'string').slice(0, 45)
    : [];
  const additives = Array.isArray(obj.additives)
    ? obj.additives
        .filter((x): x is { code: string; name: string; concern: boolean } => Boolean(x && typeof x === 'object'))
        .slice(0, 15)
        .map((a) => ({
          code: typeof a.code === 'string' ? a.code : '',
          name: typeof a.name === 'string' ? a.name : '',
          concern: Boolean(a.concern),
        }))
    : [];
  const findings = Array.isArray(obj.findings)
    ? obj.findings
        .filter((x): x is { level: string; title: string; detail: string } => Boolean(x && typeof x === 'object'))
        .slice(0, 20)
        .map((f) => ({
          level: typeof f.level === 'string' ? f.level : 'caution',
          title: typeof f.title === 'string' ? f.title : '',
          detail: typeof f.detail === 'string' ? f.detail : '',
        }))
    : [];

  const profileObj = obj.profileSummary && typeof obj.profileSummary === 'object' ? (obj.profileSummary as Record<string, unknown>) : {};
  const toArr = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 10) : []);

  return {
    mode,
    language,
    question,
    productName,
    verdict: verdictRaw,
    ingredients,
    additives,
    findings,
    expiryText: typeof obj.expiryText === 'string' ? obj.expiryText : undefined,
    expiryStatus: typeof obj.expiryStatus === 'string' ? obj.expiryStatus : undefined,
    sugarPer100g: typeof obj.sugarPer100g === 'number' && Number.isFinite(obj.sugarPer100g) ? obj.sugarPer100g : undefined,
    sodiumMgPer100g: typeof obj.sodiumMgPer100g === 'number' && Number.isFinite(obj.sodiumMgPer100g) ? obj.sodiumMgPer100g : undefined,
    profileSummary: {
      allergies: toArr(profileObj.allergies),
      diets: toArr(profileObj.diets),
      health: toArr(profileObj.health),
    },
  };
}

function buildSafetyContext(payload: ExplainRequestPayload): string {
  const verdictDisplay =
    payload.verdict === 'danger' ? 'AVOID' : payload.verdict === 'caution' ? 'CAUTION' : 'SAFE TO REVIEW';
  return JSON.stringify(
    {
      productName: payload.productName,
      authoritativeVerdict: verdictDisplay,
      profile: payload.profileSummary ?? { allergies: [], diets: [], health: [] },
      ingredients: payload.ingredients,
      additives: payload.additives,
      expiry: { status: payload.expiryStatus ?? 'unknown', printed: payload.expiryText ?? null },
      nutritionPer100g: {
        sugarGrams: payload.sugarPer100g ?? null,
        sodiumMg: payload.sodiumMgPer100g ?? null,
      },
      deterministicFindings: payload.findings,
    },
    null,
    2
  );
}

export async function generateLanguageAwareExplanation(
  payload: ExplainRequestPayload,
  apiKey: string | undefined = process.env.GEMINI_API_KEY
): Promise<ExplainSummaryResponse | ExplainAskResponse> {
  const compatibleEndpoint = process.env.AI_COMPATIBLE_ENDPOINT?.trim() ?? '';
  const hasCompatible = isValidHttpEndpoint(compatibleEndpoint);
  const hasGemini = Boolean(apiKey && apiKey.trim().length > 0);

  if (!hasGemini && !hasCompatible) {
    throw new ExplainServiceError(503, 'GEMINI_NOT_CONFIGURED', 'Gemini API key is not configured on the server.');
  }

  const targetLang = LANGUAGE_LABELS[payload.language];
  const systemRules = [
    `You are FoodSafe AI, a warm, trustworthy, knowledgeable food-safety assistant.`,
    `Write your entire response in natural, clear ${targetLang.name} (${targetLang.native}).`,
    `STRICT SAFETY RULES:`,
    `1. The authoritative classification is already decided by the FoodSafe deterministic safety engine (${payload.verdict.toUpperCase()}). NEVER downgrade, contradict, or soften an AVOID or CAUTION verdict, and NEVER claim a product is guaranteed 100% safe.`,
    `2. Preserve original ingredient names, scientific/chemical terms, E-numbers (e.g., E322, E211, E621), and exact numerical values/units (e.g., 23.5 g/100 g, 408 mg) accurately.`,
    `3. Communicate calmly like a helpful human nutrition/food-safety guide — no fear-mongering, no exaggerated claims, and no invented ingredients not in the provided scan data.`,
  ].join('\n');

  const contextJson = buildSafetyContext(payload);
  const prompt =
    payload.mode === 'ask'
      ? `${systemRules}\n\nScanned product data:\n${contextJson}\n\nUser question: "${payload.question}"\nReturn JSON {"answer": "..."} in ${targetLang.name} (${targetLang.native}).`
      : `${systemRules}\n\nScanned product data:\n${contextJson}\n\nReturn JSON {"summary":"...","whyClassification":"...","ingredientNotes":["..."],"guidance":"..."} in ${targetLang.name} (${targetLang.native}).`;

  const schema = payload.mode === 'ask' ? ASK_SCHEMA : SUMMARY_SCHEMA;
  let lastError: unknown;

  if (hasGemini && apiKey) {
    const ai = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const models = [PRIMARY_EXPLAIN_MODEL, FALLBACK_EXPLAIN_MODEL];

    for (const model of models) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      try {
        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: schema,
            abortSignal: controller.signal,
            ...(model === 'gemini-4-hydrogen' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          },
        });
        clearTimeout(timer);
        const raw = (response.text ?? '').trim();
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (payload.mode === 'ask') {
          const answer = typeof parsed.answer === 'string' ? parsed.answer.trim() : '';
          if (!answer) throw new Error('Empty answer');
          return { answer, language: payload.language, model };
        }
        return {
          summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
          whyClassification: typeof parsed.whyClassification === 'string' ? parsed.whyClassification.trim() : '',
          ingredientNotes: Array.isArray(parsed.ingredientNotes)
            ? parsed.ingredientNotes.filter((x): x is string => typeof x === 'string').slice(0, 4)
            : [],
          guidance: typeof parsed.guidance === 'string' ? parsed.guidance.trim() : '',
          language: payload.language,
          model,
        };
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
      }
    }
  }

  if (hasCompatible) {
    try {
      const parsed = await callOpenAiCompatibleJson({ prompt });
      const fallbackModel = process.env.AI_COMPATIBLE_MODEL?.trim() || 'openai-compatible';
      if (payload.mode === 'ask') {
        const answer = typeof parsed.answer === 'string' ? parsed.answer.trim() : '';
        if (!answer) throw new Error('Empty answer');
        return { answer, language: payload.language, model: fallbackModel };
      }
      return {
        summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : '',
        whyClassification: typeof parsed.whyClassification === 'string' ? parsed.whyClassification.trim() : '',
        ingredientNotes: Array.isArray(parsed.ingredientNotes)
          ? parsed.ingredientNotes.filter((x): x is string => typeof x === 'string').slice(0, 4)
          : [],
        guidance: typeof parsed.guidance === 'string' ? parsed.guidance.trim() : '',
        language: payload.language,
        model: fallbackModel,
      };
    } catch (err) {
      lastError = err;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : 'Unable to generate explanation.';
  const status = typeof (lastError as { status?: unknown })?.status === 'number' ? (lastError as { status: number }).status : 502;
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    throw new ExplainServiceError(429, 'GEMINI_QUOTA_EXCEEDED', 'Gemini assistant is busy right now.');
  }
  throw new ExplainServiceError(502, 'EXPLAIN_FAILED', 'Could not generate a live AI explanation right now.');
}
