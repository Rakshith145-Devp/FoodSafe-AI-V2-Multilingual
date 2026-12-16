import type { OpenFoodFactsProduct } from '../src/types.ts';

const OFF_API_BASE = 'https://world.openfoodfacts.org/api/v2/product';
const OFF_USER_AGENT = 'FoodSafeAI/2.0 (goodenergyrakshith2007@gmail.com)';
const OFF_TIMEOUT_MS = 8000;
const OFF_CACHE_TTL_MS = 30 * 60 * 1000;
const OFF_MAX_REQUESTS_PER_MIN = 12;
const OFF_WINDOW_MS = 60 * 1000;

const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'brands',
  'quantity',
  'ingredients_text',
  'ingredients_text_en',
  'allergens_tags',
  'traces_tags',
  'additives_tags',
  'nutriments',
  'image_front_url',
  'image_ingredients_url',
  'image_nutrition_url',
].join(',');

export class OpenFoodFactsError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function validateBarcode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new OpenFoodFactsError(400, 'INVALID_BARCODE', 'Barcode must be a numeric string.');
  }
  const cleaned = raw.replace(/[\s-]/g, '').trim();
  if (!/^\d{8,14}$/.test(cleaned)) {
    throw new OpenFoodFactsError(
      400,
      'INVALID_BARCODE',
      'Enter an 8 to 14 digit product barcode (EAN-8, UPC-A, or EAN-13).'
    );
  }
  return cleaned;
}

function safeHttpsUrl(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:') return parsed.toString();
  } catch {
    return null;
  }
  return null;
}

function cleanTagList(tags: unknown, formatAdditive = false): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of tags) {
    if (typeof item !== 'string') continue;
    const stripped = item.replace(/^[a-z]{2}:/i, '').replace(/-/g, ' ').trim();
    if (!stripped) continue;
    const formatted = formatAdditive ? stripped.toUpperCase() : stripped;
    const key = formatted.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(formatted);
  }
  return out;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function mapOffApiResponse(
  barcode: string,
  payload: Record<string, unknown>,
  cached = false
): OpenFoodFactsProduct {
  const product = (payload.product && typeof payload.product === 'object'
    ? payload.product
    : {}) as Record<string, unknown>;

  const nutriments = (product.nutriments && typeof product.nutriments === 'object'
    ? product.nutriments
    : {}) as Record<string, unknown>;

  const sugars = toFiniteNumber(nutriments.sugars_100g);
  const sodiumG = toFiniteNumber(nutriments.sodium_100g);
  const saltG = toFiniteNumber(nutriments.salt_100g);
  const sodiumMg =
    sodiumG !== null
      ? Math.round(sodiumG * 1000 * 10) / 10
      : saltG !== null
        ? Math.round(saltG * 400 * 10) / 10
        : null;
  const energyKcal = toFiniteNumber(nutriments['energy-kcal_100g']);

  const productNameRaw =
    (typeof product.product_name_en === 'string' && product.product_name_en.trim()) ||
    (typeof product.product_name === 'string' && product.product_name.trim()) ||
    null;

  const ingredientsTextRaw =
    (typeof product.ingredients_text_en === 'string' && product.ingredients_text_en.trim()) ||
    (typeof product.ingredients_text === 'string' && product.ingredients_text.trim()) ||
    null;

  const canonicalUrl = `https://world.openfoodfacts.org/product/${barcode}`;

  return {
    barcode,
    productName: productNameRaw,
    brands: typeof product.brands === 'string' && product.brands.trim() ? product.brands.trim() : null,
    quantity: typeof product.quantity === 'string' && product.quantity.trim() ? product.quantity.trim() : null,
    ingredientsText: ingredientsTextRaw,
    allergensTags: cleanTagList(product.allergens_tags),
    tracesTags: cleanTagList(product.traces_tags),
    additivesTags: cleanTagList(product.additives_tags, true),
    nutriments: {
      sugarsPer100g: sugars,
      sodiumMgPer100g: sodiumMg,
      saltGPer100g: saltG,
      energyKcalPer100g: energyKcal,
    },
    imageUrl: safeHttpsUrl(product.image_front_url),
    ingredientsImageUrl: safeHttpsUrl(product.image_ingredients_url),
    nutritionImageUrl: safeHttpsUrl(product.image_nutrition_url),
    productUrl: canonicalUrl,
    attribution: {
      source: 'Open Food Facts',
      license: 'Open Database License (ODbL)',
      imageLicense: 'Creative Commons Attribution ShareAlike (CC-BY-SA)',
      url: canonicalUrl,
    },
    cached,
    fetchedAt: new Date().toISOString(),
  };
}

const cache = new Map<string, { expiresAt: number; product: OpenFoodFactsProduct }>();
const requestTimestamps: number[] = [];

export function clearOpenFoodFactsCacheAndLimits() {
  cache.clear();
  requestTimestamps.length = 0;
}

function checkRateLimit(now = Date.now()): boolean {
  while (requestTimestamps.length > 0 && now - requestTimestamps[0] >= OFF_WINDOW_MS) {
    requestTimestamps.shift();
  }
  if (requestTimestamps.length >= OFF_MAX_REQUESTS_PER_MIN) {
    return false;
  }
  requestTimestamps.push(now);
  return true;
}

export async function lookupOpenFoodFactsProduct(
  rawBarcode: unknown,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<OpenFoodFactsProduct> {
  const barcode = validateBarcode(rawBarcode);
  const now = Date.now();
  const hit = cache.get(barcode);
  if (hit && hit.expiresAt > now) {
    return { ...hit.product, cached: true };
  }

  if (!checkRateLimit(now)) {
    throw new OpenFoodFactsError(
      429,
      'OFF_RATE_LIMITED',
      'Too many barcode lookups in one minute. Please wait a moment and try again.'
    );
  }

  const url = `${OFF_API_BASE}/${encodeURIComponent(barcode)}.json?fields=${encodeURIComponent(OFF_FIELDS)}`;
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), OFF_TIMEOUT_MS);
  const onCallerAbort = () => timeoutController.abort();
  signal?.addEventListener('abort', onCallerAbort, { once: true });

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': OFF_USER_AGENT,
      },
      signal: timeoutController.signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      throw new OpenFoodFactsError(499, 'CANCELLED', 'Barcode lookup was cancelled.');
    }
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    throw new OpenFoodFactsError(
      isTimeout ? 504 : 502,
      isTimeout ? 'OFF_TIMEOUT' : 'OFF_NETWORK_ERROR',
      isTimeout
        ? 'Open Food Facts took too long to respond.'
        : 'Could not reach Open Food Facts right now.'
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onCallerAbort);
  }

  if (response.status === 404) {
    throw new OpenFoodFactsError(
      404,
      'PRODUCT_NOT_FOUND',
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }
  if (response.status === 429) {
    throw new OpenFoodFactsError(
      429,
      'OFF_UPSTREAM_RATE_LIMIT',
      'Open Food Facts rate limit reached. Please retry shortly.'
    );
  }
  if (!response.ok) {
    throw new OpenFoodFactsError(
      502,
      'OFF_UPSTREAM_ERROR',
      `Open Food Facts returned HTTP ${response.status}.`
    );
  }

  const data = (await response.json()) as Record<string, unknown>;
  if (data.status === 0 || !data.product) {
    throw new OpenFoodFactsError(
      404,
      'PRODUCT_NOT_FOUND',
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }

  const mapped = mapOffApiResponse(barcode, data, false);
  cache.set(barcode, {
    expiresAt: Date.now() + OFF_CACHE_TTL_MS,
    product: mapped,
  });
  return mapped;
}
