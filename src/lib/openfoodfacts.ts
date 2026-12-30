import {
  assess,
  createScanResult,
  evaluateNutritionalBenefits,
  summarizeAllergens,
} from '@/lib/analysis';
import type {
  OffCrossCheckReport,
  OffNutritionComparison,
  OpenFoodFactsProduct,
  Profile,
  ScanResult,
} from '@/types';

export class OpenFoodFactsClientError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function fetchOpenFoodFactsProduct(
  barcode: string,
  signal?: AbortSignal
): Promise<OpenFoodFactsProduct> {
  const cleaned = barcode.replace(/[\s-]/g, '').trim();
  const res = await fetch(`/api/openfoodfacts/product/${encodeURIComponent(cleaned)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  const body = (await res.json().catch(() => null)) as
    | { ok?: boolean; product?: OpenFoodFactsProduct; code?: string; error?: string }
    | null;

  if (!res.ok || !body?.ok || !body.product) {
    throw new OpenFoodFactsClientError(
      res.status || 502,
      body?.code || 'OFF_FETCH_FAILED',
      body?.error || 'Could not look up that barcode on Open Food Facts.'
    );
  }

  return body.product;
}

export function buildSupplementaryScanFromOff(
  product: OpenFoodFactsProduct,
  profile: Profile
): ScanResult {
  const titleLine =
    [product.productName, product.brands].filter(Boolean).join(' - ') || `Barcode ${product.barcode}`;
  const lines: string[] = [titleLine];

  if (product.categories && product.categories.length > 0) {
    lines.push(`Categories: ${product.categories.slice(0, 5).join(', ')}`);
  }
  if (product.ingredientsText) {
    lines.push(`INGREDIENTS: ${product.ingredientsText}`);
  }
  if (product.allergensTags.length > 0) {
    lines.push(`CONTAINS: ${product.allergensTags.join(', ')}`);
  }
  if (product.tracesTags.length > 0) {
    lines.push(`MAY CONTAIN: ${product.tracesTags.join(', ')}`);
  }
  if (product.additivesTags.length > 0) {
    lines.push(`ADDITIVES: ${product.additivesTags.join(', ')}`);
  }
  const nutritionBits: string[] = [];
  if (product.nutriments.sugarsPer100g !== null) {
    nutritionBits.push(`of which sugars ${product.nutriments.sugarsPer100g} g`);
  }
  if (product.nutriments.sodiumMgPer100g !== null) {
    nutritionBits.push(`sodium ${product.nutriments.sodiumMgPer100g} mg`);
  } else if (product.nutriments.saltGPer100g !== null) {
    nutritionBits.push(`salt ${product.nutriments.saltGPer100g} g`);
  }
  if (typeof product.nutriments.saturatedFatPer100g === 'number') {
    nutritionBits.push(`saturated fat ${product.nutriments.saturatedFatPer100g} g`);
  }
  if (typeof product.nutriments.transFatPer100g === 'number') {
    nutritionBits.push(`trans fat ${product.nutriments.transFatPer100g} g`);
  }
  if (typeof product.nutriments.cholesterolMgPer100g === 'number') {
    nutritionBits.push(`cholesterol ${product.nutriments.cholesterolMgPer100g} mg`);
  }
  if (typeof product.nutriments.energyKcalPer100g === 'number') {
    nutritionBits.push(`energy ${product.nutriments.energyKcalPer100g} kcal`);
  }
  if (typeof product.nutriments.proteinsPer100g === 'number') {
    nutritionBits.push(`protein ${product.nutriments.proteinsPer100g} g`);
  }
  if (typeof product.nutriments.fiberPer100g === 'number') {
    nutritionBits.push(`dietary fibre ${product.nutriments.fiberPer100g} g`);
  }
  if (typeof product.nutriments.calciumMgPer100g === 'number') {
    nutritionBits.push(`calcium ${product.nutriments.calciumMgPer100g} mg`);
  }
  if (typeof product.nutriments.ironMgPer100g === 'number') {
    nutritionBits.push(`iron ${product.nutriments.ironMgPer100g} mg`);
  }
  if (typeof product.nutriments.potassiumMgPer100g === 'number') {
    nutritionBits.push(`potassium ${product.nutriments.potassiumMgPer100g} mg`);
  }
  if (product.nutriments.servingSizeText) {
    lines.push(`Serving size: ${product.nutriments.servingSizeText}`);
  }
  if (nutritionBits.length > 0) {
    lines.push(`Nutrition per 100 g: ${nutritionBits.join(', ')}`);
  }

  const syntheticText = lines.join('\n');
  const base = createScanResult({
    rawText: syntheticText,
    source: 'sample',
    profile,
    fallbackName: titleLine,
    thumbUrl: product.imageUrl ?? undefined,
  });

  // Ensure structured nutrition values from OFF v3 are directly populated without relying solely on text regex
  const extracted = {
    ...base.extracted,
    detectedBarcode: product.barcode,
    ...(typeof product.nutriments.sugarsPer100g === 'number'
      ? { sugarPer100g: product.nutriments.sugarsPer100g }
      : {}),
    ...(typeof product.nutriments.sodiumMgPer100g === 'number'
      ? { sodiumMgPer100g: product.nutriments.sodiumMgPer100g }
      : {}),
    ...(typeof product.nutriments.saturatedFatPer100g === 'number'
      ? { saturatedFatPer100g: product.nutriments.saturatedFatPer100g }
      : {}),
    ...(typeof product.nutriments.transFatPer100g === 'number'
      ? { transFatPer100g: product.nutriments.transFatPer100g }
      : {}),
    ...(typeof product.nutriments.cholesterolMgPer100g === 'number'
      ? { cholesterolMgPer100g: product.nutriments.cholesterolMgPer100g }
      : {}),
    ...(typeof product.nutriments.energyKcalPer100g === 'number'
      ? { caloriesKcalPer100g: product.nutriments.energyKcalPer100g }
      : {}),
    ...(typeof product.nutriments.proteinsPer100g === 'number'
      ? { proteinPer100g: product.nutriments.proteinsPer100g }
      : {}),
    ...(typeof product.nutriments.fiberPer100g === 'number'
      ? { fibrePer100g: product.nutriments.fiberPer100g }
      : {}),
    ...(typeof product.nutriments.calciumMgPer100g === 'number'
      ? { calciumMgPer100g: product.nutriments.calciumMgPer100g }
      : {}),
    ...(typeof product.nutriments.ironMgPer100g === 'number'
      ? { ironMgPer100g: product.nutriments.ironMgPer100g }
      : {}),
    ...(typeof product.nutriments.potassiumMgPer100g === 'number'
      ? { potassiumMgPer100g: product.nutriments.potassiumMgPer100g }
      : {}),
    ...(product.nutriments.servingSizeText
      ? { servingSizeText: product.nutriments.servingSizeText }
      : {}),
    extractionNotes: [
      ...(base.extracted.extractionNotes ?? []),
      'Supplementary product record from Open Food Facts API v3 (ODbL). Expiry dates are pack-specific—always verify the physical packaging.',
    ],
  };

  const { findings, verdict } = assess(extracted, profile, undefined, {
    productName: base.productName,
    productCategories: extracted.productCategory ? [extracted.productCategory] : undefined,
    offCategories: product.categories,
  });
  const nutritionalBenefits = evaluateNutritionalBenefits(extracted);

  return {
    ...base,
    source: 'openfoodfacts',
    engineLabel: 'Open Food Facts API v3',
    extracted,
    findings,
    verdict,
    nutritionalBenefits,
    openFoodFacts: product,
  };
}

function normalizeWordTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(product|food|pack|the|and|with|scanned)$/i.test(w));
}

function normalizeAllergenToken(raw: string): string {
  const s = raw.toLowerCase().trim();
  if (/milk|dairy|lactose|casein|whey/.test(s)) return 'milk';
  if (/soy|soya|soybean/.test(s)) return 'soy';
  if (/peanut|groundnut/.test(s)) return 'peanuts';
  if (/gluten|wheat|barley|rye|oat/.test(s)) return 'gluten';
  if (/nut|almond|cashew|hazelnut|walnut|pistachio|pecan/.test(s)) return 'tree nuts';
  if (/egg/.test(s)) return 'eggs';
  if (/sesame|tahini/.test(s)) return 'sesame';
  if (/shellfish|crustacean|shrimp|prawn|crab|lobster|mollusc/.test(s)) return 'shellfish';
  if (/fish/.test(s)) return 'fish';
  if (/mustard/.test(s)) return 'mustard';
  if (/sulphite|sulfite/.test(s)) return 'sulphites';
  return s;
}

function tokenizeIngredientsList(raw: string | null): string[] {
  if (!raw) return [];
  return raw
    .replace(/[()[\]]/g, ',')
    .split(/[,;]+/)
    .map((s) => s.replace(/\d+(?:\.\d+)?\s*%/g, '').trim())
    .filter((s) => s.length >= 2);
}

export function compareOffWithLabel(
  scan: ScanResult,
  product: OpenFoodFactsProduct
): OffCrossCheckReport {
  const checkedAt = new Date().toISOString();

  if (scan.source === 'openfoodfacts') {
    return {
      barcode: product.barcode,
      checkedAt,
      identityMatch: 'no_label_comparison',
      matchedAllergens: [],
      offOnlyAllergens: [],
      labelOnlyAllergens: [],
      sharedIngredients: [],
      offOnlyIngredients: [],
      nutritionComparisons: [],
      notes: [
        'Result generated directly from Open Food Facts barcode record. Scan or upload a label photo to cross-check physical packaging.',
      ],
    };
  }

  // 1. Product identity match check
  const barcodeMatchedOnLabel =
    scan.extracted.detectedBarcode === product.barcode ||
    scan.rawText.replace(/[\s-]/g, '').includes(product.barcode);

  const labelTokens = normalizeWordTokens(`${scan.productName}`);
  const offTokens = normalizeWordTokens(`${product.productName ?? ''} ${product.brands ?? ''}`);
  const nameOverlap = labelTokens.filter((t) => offTokens.includes(t));

  let identityMatch: OffCrossCheckReport['identityMatch'] = 'name_partial';
  const notes: string[] = [];

  if (barcodeMatchedOnLabel) {
    identityMatch = 'verified_barcode';
  } else if (nameOverlap.length > 0) {
    identityMatch = 'name_partial';
    notes.push('Matched via barcode lookup; product name partially overlaps the scanned label.');
  } else if (labelTokens.length > 0 && offTokens.length > 0) {
    identityMatch = 'mismatch_warning';
    notes.push(
      'Scanned label name and Open Food Facts product name do not appear to overlap—confirm that the barcode belongs to the exact same product.'
    );
  }

  // 2. Allergen cross-check
  const labelAllergensSet = new Set<string>();
  for (const s of summarizeAllergens(scan.extracted)) {
    labelAllergensSet.add(normalizeAllergenToken(s.allergen));
  }
  for (const term of scan.extracted.rawDeclaredTerms ?? []) {
    labelAllergensSet.add(normalizeAllergenToken(term));
  }

  const offAllergensSet = new Set<string>();
  for (const tag of [...product.allergensTags, ...product.tracesTags]) {
    offAllergensSet.add(normalizeAllergenToken(tag));
  }

  const matchedAllergens: string[] = [];
  const offOnlyAllergens: string[] = [];
  const labelOnlyAllergens: string[] = [];

  for (const a of offAllergensSet) {
    if (labelAllergensSet.has(a)) {
      matchedAllergens.push(a);
    } else {
      offOnlyAllergens.push(a);
    }
  }
  for (const a of labelAllergensSet) {
    if (!offAllergensSet.has(a)) {
      labelOnlyAllergens.push(a);
    }
  }

  if (offOnlyAllergens.length > 0) {
    notes.push(
      `Open Food Facts lists additional allergen/trace tags (${offOnlyAllergens.join(', ')}) not seen in the scanned text—verify the physical pack.`
    );
  }
  if (labelOnlyAllergens.length > 0) {
    notes.push(
      `Your scanned label lists allergen terms (${labelOnlyAllergens.join(', ')}) not recorded in the community Open Food Facts entry.`
    );
  }

  // 3. Ingredients comparison
  const labelIngsLower = scan.extracted.ingredients.map((i) => i.toLowerCase());
  const offIngs = tokenizeIngredientsList(product.ingredientsText);
  const sharedIngredients: string[] = [];
  const offOnlyIngredients: string[] = [];
  const seenShared = new Set<string>();
  const seenOffOnly = new Set<string>();

  for (const ing of offIngs) {
    const low = ing.toLowerCase();
    const isShared = labelIngsLower.some((li) => li.includes(low) || low.includes(li));
    if (isShared) {
      if (!seenShared.has(low)) {
        seenShared.add(low);
        sharedIngredients.push(ing);
      }
    } else if (!seenOffOnly.has(low)) {
      seenOffOnly.add(low);
      offOnlyIngredients.push(ing);
    }
  }

  // 4. Nutrition comparison (scanned label stays primary!)
  const metrics: Array<{
    metric: OffNutritionComparison['metric'];
    labelVal: number | undefined;
    offVal: number | null | undefined;
    unit: string;
    tolerance: number;
  }> = [
    {
      metric: 'sugar',
      labelVal: scan.extracted.sugarPer100g,
      offVal: product.nutriments.sugarsPer100g,
      unit: 'g',
      tolerance: 2.0,
    },
    {
      metric: 'sodium',
      labelVal: scan.extracted.sodiumMgPer100g,
      offVal: product.nutriments.sodiumMgPer100g,
      unit: 'mg',
      tolerance: 60,
    },
    {
      metric: 'saturated_fat',
      labelVal: scan.extracted.saturatedFatPer100g,
      offVal: product.nutriments.saturatedFatPer100g,
      unit: 'g',
      tolerance: 1.5,
    },
    {
      metric: 'trans_fat',
      labelVal: scan.extracted.transFatPer100g,
      offVal: product.nutriments.transFatPer100g,
      unit: 'g',
      tolerance: 0.2,
    },
    {
      metric: 'protein',
      labelVal: scan.extracted.proteinPer100g,
      offVal: product.nutriments.proteinsPer100g,
      unit: 'g',
      tolerance: 1.5,
    },
    {
      metric: 'fibre',
      labelVal: scan.extracted.fibrePer100g,
      offVal: product.nutriments.fiberPer100g,
      unit: 'g',
      tolerance: 1.5,
    },
  ];

  const nutritionComparisons: OffNutritionComparison[] = [];
  for (const m of metrics) {
    const hasLabel = typeof m.labelVal === 'number' && Number.isFinite(m.labelVal);
    const hasOff = typeof m.offVal === 'number' && Number.isFinite(m.offVal);
    if (!hasLabel && !hasOff) continue;

    if (hasLabel && hasOff) {
      const diff = Math.abs((m.labelVal as number) - (m.offVal as number));
      const rel = (m.labelVal as number) > 0 ? diff / (m.labelVal as number) : diff;
      const status = diff <= m.tolerance || rel <= 0.15 ? 'match' : 'differs';
      nutritionComparisons.push({
        metric: m.metric,
        labelValue: Math.round((m.labelVal as number) * 10) / 10,
        offValue: Math.round((m.offVal as number) * 10) / 10,
        unit: m.unit,
        status,
      });
    } else if (hasLabel) {
      nutritionComparisons.push({
        metric: m.metric,
        labelValue: Math.round((m.labelVal as number) * 10) / 10,
        offValue: null,
        unit: m.unit,
        status: 'label_only',
      });
    } else {
      nutritionComparisons.push({
        metric: m.metric,
        labelValue: null,
        offValue: Math.round((m.offVal as number) * 10) / 10,
        unit: m.unit,
        status: 'off_only_supplement',
      });
    }
  }

  return {
    barcode: product.barcode,
    checkedAt,
    identityMatch,
    matchedAllergens,
    offOnlyAllergens,
    labelOnlyAllergens,
    sharedIngredients: sharedIngredients.slice(0, 20),
    offOnlyIngredients: offOnlyIngredients.slice(0, 15),
    nutritionComparisons,
    notes,
  };
}

export function attachOpenFoodFactsCrossCheck(
  scan: ScanResult,
  product: OpenFoodFactsProduct
): ScanResult {
  const crossCheck = compareOffWithLabel(scan, product);
  return {
    ...scan,
    openFoodFacts: product,
    offCrossCheck: crossCheck,
  };
}
