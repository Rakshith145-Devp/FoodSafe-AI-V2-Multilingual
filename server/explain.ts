import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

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
  saturatedFatPer100g?: number;
  cholesterolMgPer100g?: number;
  caloriesKcalPer100g?: number;
  proteinPer100g?: number;
  fibrePer100g?: number;
  calciumMgPer100g?: number;
  ironMgPer100g?: number;
  potassiumMgPer100g?: number;
  servingSizeText?: string;
  nutritionalBenefits?: Array<{
    nutrient: string;
    value: number;
    unit: 'g' | 'mg';
    tier: 'rich' | 'source' | 'present';
  }>;
  externalVerification?: {
    source: string;
    barcode: string;
    brands?: string;
    categories?: string[];
    identityMatch?: string;
    offOnlyAllergens?: string[];
    notes?: string[];
  };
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

  const numOrUndef = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);
  const nutritionalBenefits = Array.isArray(obj.nutritionalBenefits)
    ? obj.nutritionalBenefits
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .slice(0, 8)
        .map((b) => ({
          nutrient: typeof b.nutrient === 'string' ? b.nutrient.slice(0, 24) : '',
          value: typeof b.value === 'number' && Number.isFinite(b.value) ? b.value : 0,
          unit: (b.unit === 'mg' ? 'mg' : 'g') as 'g' | 'mg',
          tier: (b.tier === 'rich' || b.tier === 'source' ? b.tier : 'present') as 'rich' | 'source' | 'present',
        }))
        .filter((b) => b.nutrient.length > 0 && b.value > 0)
    : undefined;

  const extObj =
    obj.externalVerification && typeof obj.externalVerification === 'object'
      ? (obj.externalVerification as Record<string, unknown>)
      : null;
  const externalVerification =
    extObj && typeof extObj.barcode === 'string' && /^\d{8,14}$/.test(extObj.barcode.trim())
      ? {
          source: typeof extObj.source === 'string' ? extObj.source.slice(0, 32) : 'openfoodfacts',
          barcode: extObj.barcode.trim(),
          ...(typeof extObj.brands === 'string' && extObj.brands.trim()
            ? { brands: extObj.brands.trim().slice(0, 120) }
            : {}),
          ...(Array.isArray(extObj.categories)
            ? { categories: toArr(extObj.categories).slice(0, 5) }
            : {}),
          ...(typeof extObj.identityMatch === 'string'
            ? { identityMatch: extObj.identityMatch.slice(0, 40) }
            : {}),
          ...(Array.isArray(extObj.offOnlyAllergens)
            ? { offOnlyAllergens: toArr(extObj.offOnlyAllergens).slice(0, 10) }
            : {}),
          ...(Array.isArray(extObj.notes)
            ? { notes: extObj.notes.filter((x): x is string => typeof x === 'string').slice(0, 4) }
            : {}),
        }
      : undefined;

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
    sugarPer100g: numOrUndef(obj.sugarPer100g),
    sodiumMgPer100g: numOrUndef(obj.sodiumMgPer100g),
    saturatedFatPer100g: numOrUndef(obj.saturatedFatPer100g),
    cholesterolMgPer100g: numOrUndef(obj.cholesterolMgPer100g),
    caloriesKcalPer100g: numOrUndef(obj.caloriesKcalPer100g),
    proteinPer100g: numOrUndef(obj.proteinPer100g),
    fibrePer100g: numOrUndef(obj.fibrePer100g),
    calciumMgPer100g: numOrUndef(obj.calciumMgPer100g),
    ironMgPer100g: numOrUndef(obj.ironMgPer100g),
    potassiumMgPer100g: numOrUndef(obj.potassiumMgPer100g),
    servingSizeText: typeof obj.servingSizeText === 'string' ? obj.servingSizeText.slice(0, 60) : undefined,
    ...(nutritionalBenefits && nutritionalBenefits.length > 0 ? { nutritionalBenefits } : {}),
    ...(externalVerification ? { externalVerification } : {}),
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
        servingSize: payload.servingSizeText ?? null,
        sugarGrams: payload.sugarPer100g ?? null,
        sodiumMg: payload.sodiumMgPer100g ?? null,
        saturatedFatGrams: payload.saturatedFatPer100g ?? null,
        cholesterolMg: payload.cholesterolMgPer100g ?? null,
        caloriesKcal: payload.caloriesKcalPer100g ?? null,
        proteinGrams: payload.proteinPer100g ?? null,
        fibreGrams: payload.fibrePer100g ?? null,
        calciumMg: payload.calciumMgPer100g ?? null,
        ironMg: payload.ironMgPer100g ?? null,
        potassiumMg: payload.potassiumMgPer100g ?? null,
      },
      measuredNutritionalBenefits: payload.nutritionalBenefits ?? [],
      ...(payload.externalVerification ? { externalVerification: payload.externalVerification } : {}),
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
  const hasGemini = Boolean(apiKey && apiKey.trim().length > 0);

  if (!hasGemini) {
    throw new ExplainServiceError(503, 'GEMINI_NOT_CONFIGURED', 'Gemini API key is not configured on the server.');
  }

  const targetLang = LANGUAGE_LABELS[payload.language];
  const systemRules = [
    `You are FoodSafe AI, a warm, trustworthy, knowledgeable food-safety assistant.`,
    `Write your entire response in natural, clear ${targetLang.name} (${targetLang.native}).`,
    `STRICT SAFETY RULES:`,
    `1. The authoritative classification is already decided by the FoodSafe deterministic safety engine (${payload.verdict.toUpperCase()}). NEVER downgrade, contradict, or soften an AVOID or CAUTION verdict, and NEVER claim a product is guaranteed 100% safe.`,
    `2. Preserve original ingredient names, scientific/chemical terms, E-numbers (e.g., E322, E211, E621), and exact numerical values/units (e.g., 23.5 g/100 g, 408 mg) accurately.`,
    `3. Communicate calmly like a helpful human nutrition/food-safety guide — no fear-mongering, no exaggerated claims, and no invented ingredients or nutrition quantities not in the provided scan data.`,
    `4. Treat health preferences strictly as informational label checks. Never present any health flag as a medical diagnosis, and never generate clinical or medical treatment advice.`,
    `5. If measuredNutritionalBenefits are present, you may briefly note those verified beneficial nutrients objectively (without claiming "rich in" unless tier is "rich", and without overshadowing AVOID/CAUTION risks).`,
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

  const msg = lastError instanceof Error ? lastError.message : 'Unable to generate explanation.';
  const status = typeof (lastError as { status?: unknown })?.status === 'number' ? (lastError as { status: number }).status : 502;
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    throw new ExplainServiceError(429, 'GEMINI_QUOTA_EXCEEDED', 'Gemini assistant is busy right now.');
  }
  throw new ExplainServiceError(502, 'EXPLAIN_FAILED', 'Could not generate a live AI explanation right now.');
}
