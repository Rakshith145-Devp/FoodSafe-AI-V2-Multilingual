import type { AiExplanation, LanguageCode, Profile, ScanResult } from '@/types';

export interface ExplainSummaryResult {
  explanation: AiExplanation;
}

export interface SanitizedExplainPayload {
  mode: 'summary' | 'ask';
  language: LanguageCode;
  question?: string;
  productName: string;
  verdict: ScanResult['verdict'];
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
    source: 'openfoodfacts';
    barcode: string;
    brands?: string;
    categories?: string[];
    identityMatch?: string;
    offOnlyAllergens?: string[];
    notes?: string[];
  };
  profileSummary: {
    allergies: string[];
    diets: string[];
    health: string[];
  };
}

/**
 * Data-minimization builder for external AI explanation calls:
 * - Never sends private user `notes`, `customPreferences`, custom condition names,
 *   user IDs, or `customEntryId` values to the external Gemini model.
 * - Keeps only non-identifying standard preference flags and label-level findings.
 */
export function buildExplainRequestPayload(
  scan: ScanResult,
  profile: Profile,
  language: LanguageCode,
  mode: 'summary' | 'ask' = 'summary',
  question?: string
): SanitizedExplainPayload {
  const sanitizedFindings = scan.findings.map((f) => {
    if (f.customEntryId) {
      return {
        level: f.level,
        title: f.classification === 'allergy_match'
          ? 'Custom allergen/avoidance match'
          : f.classification === 'dietary_conflict'
            ? 'Custom dietary preference match'
            : f.classification === 'insufficient_info'
              ? 'Custom rule: missing label information'
              : 'Custom monitoring rule match',
        detail: f.responsibleItem
          ? `Triggered by label item: ${f.responsibleItem}${f.evidence ? ` (${f.evidence})` : ''}.`
          : 'Triggered by a user-defined rule (personal details withheld for privacy).',
      };
    }
    return {
      level: f.level,
      title: f.title,
      detail: f.detail,
    };
  });

  const payload: SanitizedExplainPayload = {
    mode,
    language,
    productName: scan.productName,
    verdict: scan.verdict,
    ingredients: scan.extracted.ingredients,
    additives: scan.extracted.additives.map((a) => ({
      code: a.code,
      name: a.name,
      concern: a.concern,
    })),
    findings: sanitizedFindings,
    expiryText: scan.extracted.expiry.text ?? scan.extracted.expiry.iso,
    expiryStatus: scan.extracted.expiry.status,
    sugarPer100g: scan.extracted.sugarPer100g,
    sodiumMgPer100g: scan.extracted.sodiumMgPer100g,
    saturatedFatPer100g: scan.extracted.saturatedFatPer100g,
    cholesterolMgPer100g: scan.extracted.cholesterolMgPer100g,
    caloriesKcalPer100g: scan.extracted.caloriesKcalPer100g,
    proteinPer100g: scan.extracted.proteinPer100g,
    fibrePer100g: scan.extracted.fibrePer100g,
    calciumMgPer100g: scan.extracted.calciumMgPer100g,
    ironMgPer100g: scan.extracted.ironMgPer100g,
    potassiumMgPer100g: scan.extracted.potassiumMgPer100g,
    servingSizeText: scan.extracted.servingSizeText,
    ...(scan.nutritionalBenefits && scan.nutritionalBenefits.items.length > 0
      ? {
          nutritionalBenefits: scan.nutritionalBenefits.items.map((item) => ({
            nutrient: item.nutrient,
            value: item.value,
            unit: item.unit,
            tier: item.tier,
          })),
        }
      : {}),
    ...(scan.openFoodFacts
      ? {
          externalVerification: {
            source: 'openfoodfacts' as const,
            barcode: scan.openFoodFacts.barcode,
            ...(scan.openFoodFacts.brands ? { brands: scan.openFoodFacts.brands } : {}),
            ...(scan.openFoodFacts.categories && scan.openFoodFacts.categories.length > 0
              ? { categories: scan.openFoodFacts.categories.slice(0, 5) }
              : {}),
            ...(scan.offCrossCheck ? { identityMatch: scan.offCrossCheck.identityMatch } : {}),
            ...(scan.offCrossCheck && scan.offCrossCheck.offOnlyAllergens.length > 0
              ? { offOnlyAllergens: scan.offCrossCheck.offOnlyAllergens }
              : {}),
            ...(scan.offCrossCheck && scan.offCrossCheck.notes.length > 0
              ? { notes: scan.offCrossCheck.notes.slice(0, 4) }
              : {}),
          },
        }
      : {}),
    profileSummary: {
      allergies: [...profile.allergies],
      diets: [...profile.diets],
      health: [...profile.health],
    },
  };

  if (mode === 'ask' && question !== undefined) {
    payload.question = question;
  }

  return payload;
}

export async function fetchAiSummaryExplanation(
  scan: ScanResult,
  profile: Profile,
  language: LanguageCode,
  signal?: AbortSignal
): Promise<AiExplanation> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const payload = buildExplainRequestPayload(scan, profile, language, 'summary');
    const res = await fetch('/api/scan/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      summary?: string;
      whyClassification?: string;
      ingredientNotes?: string[];
      guidance?: string;
      language?: LanguageCode;
      model?: string;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.summary) {
      throw new Error(data.error ?? 'Could not generate AI explanation.');
    }

    return {
      summary: data.summary,
      whyClassification: data.whyClassification ?? '',
      ingredientNotes: Array.isArray(data.ingredientNotes) ? data.ingredientNotes : [],
      guidance: data.guidance ?? '',
      language: data.language ?? language,
      model: data.model ?? 'gemini-3.5-flash-lite',
      generatedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function askProductQuestion(
  scan: ScanResult,
  profile: Profile,
  language: LanguageCode,
  question: string,
  signal?: AbortSignal
): Promise<{ answer: string; model: string }> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const payload = buildExplainRequestPayload(scan, profile, language, 'ask', question);
    const res = await fetch('/api/scan/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      answer?: string;
      model?: string;
      error?: string;
    };

    if (!res.ok || !data.ok || !data.answer) {
      throw new Error(data.error ?? 'Could not answer your question right now.');
    }

    return {
      answer: data.answer,
      model: data.model ?? 'gemini-3.5-flash-lite',
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

