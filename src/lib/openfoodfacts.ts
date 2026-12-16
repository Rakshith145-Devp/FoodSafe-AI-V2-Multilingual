import { createScanResult } from '@/lib/analysis';
import type { OpenFoodFactsProduct, Profile, ScanResult } from '@/types';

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
  const titleLine = [product.productName, product.brands].filter(Boolean).join(' - ') || `Barcode ${product.barcode}`;
  const lines: string[] = [titleLine];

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

  return {
    ...base,
    source: 'openfoodfacts',
    engineLabel: 'Open Food Facts (supplementary)',
    openFoodFacts: product,
    extracted: {
      ...base.extracted,
      extractionNotes: [
        ...(base.extracted.extractionNotes ?? []),
        'Supplementary product record from Open Food Facts (ODbL). Always check the physical packaging for batch-specific ingredients and printed expiry date.',
      ],
    },
  };
}
