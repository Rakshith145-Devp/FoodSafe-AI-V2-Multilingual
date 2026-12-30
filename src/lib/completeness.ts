import type { ScanResult } from '@/types';

export type CompletenessItemState =
  | 'read'
  | 'partial'
  | 'absent'
  | 'unreadable_low_confidence';

export interface CompletenessCheckItem {
  id: 'ingredients' | 'allergens' | 'nutrition' | 'expiry' | 'ocr_regions';
  state: CompletenessItemState;
  detailKey: string;
  detailParams?: Record<string, string | number>;
}

export interface LabelCompletenessReport {
  overall: 'complete' | 'partial' | 'insufficient';
  readCount: number;
  totalChecks: number;
  lowClarity: boolean;
  confidencePct: number | null;
  unreadableRegions: string[];
  items: CompletenessCheckItem[];
  packDetails: {
    mrp: 'detected' | 'not_detected' | 'unreadable';
    manufacturingDate: 'detected' | 'not_detected' | 'unreadable';
    shelfLife: 'detected' | 'not_detected' | 'unreadable';
  };
}

export function evaluateLabelCompleteness(result: ScanResult): LabelCompletenessReport {
  const { extracted } = result;
  const confidencePct =
    typeof result.ocrConfidence === 'number' ? Math.round(result.ocrConfidence) : null;
  const lowClarity = confidencePct !== null && confidencePct < 55;
  const unreadableSet = new Set(
    (extracted.unreadableFields ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );

  // 1. Ingredients
  let ingredientsItem: CompletenessCheckItem;
  if (extracted.ingredients.length > 0) {
    ingredientsItem = {
      id: 'ingredients',
      state: unreadableSet.has('ingredients') || lowClarity ? 'partial' : 'read',
      detailKey: 'completenessChecker.ingredientsRead',
      detailParams: { count: extracted.ingredients.length },
    };
  } else if (unreadableSet.has('ingredients') || lowClarity) {
    ingredientsItem = {
      id: 'ingredients',
      state: 'unreadable_low_confidence',
      detailKey: 'completenessChecker.ingredientsUnreadable',
    };
  } else {
    ingredientsItem = {
      id: 'ingredients',
      state: 'absent',
      detailKey: 'completenessChecker.ingredientsAbsent',
    };
  }

  // 2. Allergen statement
  const hasExplicitStatement =
    extracted.declaredContains.length > 0 || extracted.mayContain.length > 0;
  const hasIngredientAllergens = extracted.flags.some(
    (f) => f.source === 'ingredient' || f.source === 'ambiguous'
  );
  let allergensItem: CompletenessCheckItem;
  if (hasExplicitStatement) {
    allergensItem = {
      id: 'allergens',
      state: 'read',
      detailKey: 'completenessChecker.allergensDeclared',
    };
  } else if (unreadableSet.has('allergens') || lowClarity || extracted.ingredients.length === 0) {
    allergensItem = {
      id: 'allergens',
      state: 'unreadable_low_confidence',
      detailKey: 'completenessChecker.allergensUnreadable',
    };
  } else if (hasIngredientAllergens) {
    allergensItem = {
      id: 'allergens',
      state: 'partial',
      detailKey: 'completenessChecker.allergensFromIngredientsOnly',
    };
  } else {
    allergensItem = {
      id: 'allergens',
      state: 'absent',
      detailKey: 'completenessChecker.allergensAbsent',
    };
  }

  // 3. Nutrition (sugar & sodium)
  const hasSugar = extracted.sugarPer100g !== undefined;
  const hasSodium = extracted.sodiumMgPer100g !== undefined;
  let nutritionItem: CompletenessCheckItem;
  if (hasSugar && hasSodium) {
    nutritionItem = {
      id: 'nutrition',
      state: 'read',
      detailKey: 'completenessChecker.nutritionComplete',
    };
  } else if (hasSugar || hasSodium) {
    nutritionItem = {
      id: 'nutrition',
      state: 'partial',
      detailKey: 'completenessChecker.nutritionPartial',
    };
  } else if (unreadableSet.has('nutrition') || lowClarity) {
    nutritionItem = {
      id: 'nutrition',
      state: 'unreadable_low_confidence',
      detailKey: 'completenessChecker.nutritionUnreadable',
    };
  } else {
    nutritionItem = {
      id: 'nutrition',
      state: 'absent',
      detailKey: 'completenessChecker.nutritionAbsent',
    };
  }

  // 4. Expiry date
  let expiryItem: CompletenessCheckItem;
  if (
    extracted.expiry.status === 'ok' ||
    extracted.expiry.status === 'soon' ||
    extracted.expiry.status === 'expired'
  ) {
    expiryItem = {
      id: 'expiry',
      state: 'read',
      detailKey: 'completenessChecker.expiryRead',
      detailParams: { date: extracted.expiry.text ?? extracted.expiry.iso ?? '' },
    };
  } else if (extracted.expiry.status === 'uncertain') {
    expiryItem = {
      id: 'expiry',
      state: 'unreadable_low_confidence',
      detailKey: 'completenessChecker.expiryUncertain',
    };
  } else if (unreadableSet.has('expiry') || lowClarity) {
    expiryItem = {
      id: 'expiry',
      state: 'unreadable_low_confidence',
      detailKey: 'completenessChecker.expiryUnreadable',
    };
  } else {
    expiryItem = {
      id: 'expiry',
      state: 'absent',
      detailKey: 'completenessChecker.expiryAbsent',
    };
  }

  // 5. Low-confidence / unreadable OCR regions
  const unreadableRegions = Array.from(unreadableSet);
  const ocrItem: CompletenessCheckItem =
    lowClarity || unreadableRegions.length > 0
      ? {
          id: 'ocr_regions',
          state: lowClarity ? 'unreadable_low_confidence' : 'partial',
          detailKey: lowClarity
            ? 'completenessChecker.regionsLowClarity'
            : 'completenessChecker.regionsPartial',
          detailParams: {
            confidence: confidencePct ?? 0,
            count: unreadableRegions.length,
          },
        }
      : {
          id: 'ocr_regions',
          state: 'read',
          detailKey: 'completenessChecker.regionsClear',
          detailParams: { confidence: confidencePct ?? 100 },
        };

  const items = [ingredientsItem, allergensItem, nutritionItem, expiryItem, ocrItem];
  const readCount = items.filter((item) => item.state === 'read').length;

  const packDetails: LabelCompletenessReport['packDetails'] = {
    mrp: extracted.mrp
      ? 'detected'
      : lowClarity || unreadableSet.has('mrp')
        ? 'unreadable'
        : 'not_detected',
    manufacturingDate:
      extracted.manufacturingDate?.status === 'uncertain'
        ? 'unreadable'
        : extracted.manufacturingDate
          ? 'detected'
          : lowClarity || unreadableSet.has('manufacturingdate')
            ? 'unreadable'
            : 'not_detected',
    shelfLife: extracted.shelfLife
      ? 'detected'
      : lowClarity || unreadableSet.has('shelflife')
        ? 'unreadable'
        : 'not_detected',
  };

  return {
    overall:
      extracted.analysisCompleteness ??
      (ingredientsItem.state !== 'read' && ingredientsItem.state !== 'partial'
        ? 'insufficient'
        : readCount >= 4
          ? 'complete'
          : 'partial'),
    readCount,
    totalChecks: items.length,
    lowClarity,
    confidencePct,
    unreadableRegions,
    items,
    packDetails,
  };
}
