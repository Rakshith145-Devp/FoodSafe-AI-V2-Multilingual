import { assess, summarizeAllergens, type AllergenSummary } from '@/lib/analysis';
import type { AllergenId, Profile, ScanResult, Verdict } from '@/types';

export interface ProductComparison {
  productA: ScanResult;
  productB: ScanResult;
  ingredients: {
    countA: number;
    countB: number;
    shared: string[];
    onlyA: string[];
    onlyB: string[];
  };
  allergens: {
    a: AllergenSummary[];
    b: AllergenSummary[];
    confirmedA: AllergenId[];
    confirmedB: AllergenId[];
    precautionaryA: AllergenId[];
    precautionaryB: AllergenId[];
  };
  sugar: {
    a: number | null;
    b: number | null;
    delta: number | null;
    lower: 'a' | 'b' | 'equal' | 'unknown';
  };
  sodium: {
    a: number | null;
    b: number | null;
    delta: number | null;
    lower: 'a' | 'b' | 'equal' | 'unknown';
  };
  additives: {
    countA: number;
    countB: number;
    concernCountA: number;
    concernCountB: number;
    sharedCodes: string[];
    onlyACodes: string[];
    onlyBCodes: string[];
  };
  profileCompatibility: {
    verdictA: Verdict;
    verdictB: Verdict;
    dangerCountA: number;
    dangerCountB: number;
    cautionCountA: number;
    cautionCountB: number;
    completenessA: 'complete' | 'partial' | 'insufficient';
    completenessB: 'complete' | 'partial' | 'insufficient';
    hasIncompleteData: boolean;
    /**
     * Safety invariant: fewer detected warnings must never be treated as proof a product is safe.
     */
    fewerWarningsIsNotProofOfSafety: true;
  };
}

function normalizeToken(val: string): string {
  return val.trim().toLowerCase();
}

export function compareProducts(
  productA: ScanResult,
  productB: ScanResult,
  profile: Profile
): ProductComparison {
  const ingA = productA.extracted.ingredients;
  const ingB = productB.extracted.ingredients;
  const setB = new Set(ingB.map(normalizeToken));
  const setA = new Set(ingA.map(normalizeToken));

  const shared: string[] = [];
  const onlyA: string[] = [];
  for (const item of ingA) {
    if (setB.has(normalizeToken(item))) shared.push(item);
    else onlyA.push(item);
  }
  const onlyB = ingB.filter((item) => !setA.has(normalizeToken(item)));

  const allergensA = summarizeAllergens(productA.extracted);
  const allergensB = summarizeAllergens(productB.extracted);
  const confirmedA = allergensA.filter((x) => x.classification === 'confirmed').map((x) => x.allergen);
  const confirmedB = allergensB.filter((x) => x.classification === 'confirmed').map((x) => x.allergen);
  const precautionaryA = allergensA.filter((x) => x.classification !== 'confirmed').map((x) => x.allergen);
  const precautionaryB = allergensB.filter((x) => x.classification !== 'confirmed').map((x) => x.allergen);

  const sugarA = productA.extracted.sugarPer100g ?? null;
  const sugarB = productB.extracted.sugarPer100g ?? null;
  const sugarDelta = sugarA !== null && sugarB !== null ? Math.round((sugarA - sugarB) * 10) / 10 : null;
  const sugarLower: ProductComparison['sugar']['lower'] =
    sugarA !== null && sugarB !== null
      ? sugarA < sugarB
        ? 'a'
        : sugarB < sugarA
          ? 'b'
          : 'equal'
      : 'unknown';

  const sodiumA =
    productA.extracted.sodiumMgPer100g !== undefined
      ? Math.round(productA.extracted.sodiumMgPer100g)
      : null;
  const sodiumB =
    productB.extracted.sodiumMgPer100g !== undefined
      ? Math.round(productB.extracted.sodiumMgPer100g)
      : null;
  const sodiumDelta = sodiumA !== null && sodiumB !== null ? sodiumA - sodiumB : null;
  const sodiumLower: ProductComparison['sodium']['lower'] =
    sodiumA !== null && sodiumB !== null
      ? sodiumA < sodiumB
        ? 'a'
        : sodiumB < sodiumA
          ? 'b'
          : 'equal'
      : 'unknown';

  const addCodesA = productA.extracted.additives.map((a) => a.code || a.name);
  const addCodesB = productB.extracted.additives.map((a) => a.code || a.name);
  const addSetA = new Set(addCodesA.map(normalizeToken));
  const addSetB = new Set(addCodesB.map(normalizeToken));

  const sharedCodes = addCodesA.filter((c) => addSetB.has(normalizeToken(c)));
  const onlyACodes = addCodesA.filter((c) => !addSetB.has(normalizeToken(c)));
  const onlyBCodes = addCodesB.filter((c) => !addSetA.has(normalizeToken(c)));

  const evalA = assess(productA.extracted, profile, productA.ocrConfidence, {
    productName: productA.productName,
    productCategories: productA.extracted.productCategory ? [productA.extracted.productCategory] : undefined,
    offCategories: productA.openFoodFacts?.categories,
  });
  const evalB = assess(productB.extracted, profile, productB.ocrConfidence, {
    productName: productB.productName,
    productCategories: productB.extracted.productCategory ? [productB.extracted.productCategory] : undefined,
    offCategories: productB.openFoodFacts?.categories,
  });

  const completenessA = productA.extracted.analysisCompleteness ?? 'complete';
  const completenessB = productB.extracted.analysisCompleteness ?? 'complete';

  return {
    productA,
    productB,
    ingredients: {
      countA: ingA.length,
      countB: ingB.length,
      shared,
      onlyA,
      onlyB,
    },
    allergens: {
      a: allergensA,
      b: allergensB,
      confirmedA,
      confirmedB,
      precautionaryA,
      precautionaryB,
    },
    sugar: {
      a: sugarA,
      b: sugarB,
      delta: sugarDelta,
      lower: sugarLower,
    },
    sodium: {
      a: sodiumA,
      b: sodiumB,
      delta: sodiumDelta,
      lower: sodiumLower,
    },
    additives: {
      countA: productA.extracted.additives.length,
      countB: productB.extracted.additives.length,
      concernCountA: productA.extracted.additives.filter((a) => a.concern).length,
      concernCountB: productB.extracted.additives.filter((a) => a.concern).length,
      sharedCodes,
      onlyACodes,
      onlyBCodes,
    },
    profileCompatibility: {
      verdictA: evalA.verdict,
      verdictB: evalB.verdict,
      dangerCountA: evalA.findings.filter((f) => f.level === 'danger').length,
      dangerCountB: evalB.findings.filter((f) => f.level === 'danger').length,
      cautionCountA: evalA.findings.filter((f) => f.level === 'caution').length,
      cautionCountB: evalB.findings.filter((f) => f.level === 'caution').length,
      completenessA,
      completenessB,
      hasIncompleteData:
        completenessA !== 'complete' ||
        completenessB !== 'complete' ||
        sugarA === null ||
        sugarB === null ||
        sodiumA === null ||
        sodiumB === null,
      fewerWarningsIsNotProofOfSafety: true,
    },
  };
}
