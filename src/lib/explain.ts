import type { AiExplanation, LanguageCode, Profile, ScanResult } from '@/types';

export interface ExplainSummaryResult {
  explanation: AiExplanation;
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
    const res = await fetch('/api/scan/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        mode: 'summary',
        language,
        productName: scan.productName,
        verdict: scan.verdict,
        ingredients: scan.extracted.ingredients,
        additives: scan.extracted.additives.map((a) => ({
          code: a.code,
          name: a.name,
          concern: a.concern,
        })),
        findings: scan.findings.map((f) => ({
          level: f.level,
          title: f.title,
          detail: f.detail,
        })),
        expiryText: scan.extracted.expiry.text ?? scan.extracted.expiry.iso,
        expiryStatus: scan.extracted.expiry.status,
        sugarPer100g: scan.extracted.sugarPer100g,
        sodiumMgPer100g: scan.extracted.sodiumMgPer100g,
        profileSummary: {
          allergies: profile.allergies,
          diets: profile.diets,
          health: profile.health,
        },
      }),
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
    const res = await fetch('/api/scan/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        mode: 'ask',
        language,
        question,
        productName: scan.productName,
        verdict: scan.verdict,
        ingredients: scan.extracted.ingredients,
        additives: scan.extracted.additives.map((a) => ({
          code: a.code,
          name: a.name,
          concern: a.concern,
        })),
        findings: scan.findings.map((f) => ({
          level: f.level,
          title: f.title,
          detail: f.detail,
        })),
        expiryText: scan.extracted.expiry.text ?? scan.extracted.expiry.iso,
        expiryStatus: scan.extracted.expiry.status,
        sugarPer100g: scan.extracted.sugarPer100g,
        sodiumMgPer100g: scan.extracted.sodiumMgPer100g,
        profileSummary: {
          allergies: profile.allergies,
          diets: profile.diets,
          health: profile.health,
        },
      }),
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
