import { createClient } from '@supabase/supabase-js';
import type { OpenFoodFactsProduct } from '../src/types.ts';
import { getSupabaseServerConfig } from './supabase.ts';

const OFF_API_BASE = 'https://world.openfoodfacts.org/api/v3/product';
const OFF_USER_AGENT = 'FoodSafeAI/2.0 (https://openfoodfacts.org; goodenergyrakshith2007@gmail.com)';
const OFF_TIMEOUT_MS = 8000;
const OFF_MEMORY_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes L1 memory cache
const OFF_NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes L1 negative cache for 404s
const OFF_SUPABASE_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours L2 Supabase freshness window
const OFF_MAX_REQUESTS_PER_MIN = 12;
const OFF_WINDOW_MS = 60 * 1000;

const OFF_FIELDS = [
  'code',
  '_id',
  'product_name',
  'product_name_en',
  'brands',
  'quantity',
  'categories',
  'categories_tags',
  'ingredients_text',
  'ingredients_text_en',
  'allergens_tags',
  'traces_tags',
  'additives_tags',
  'nutriments',
  'serving_size',
  'nutriscore_grade',
  'nova_group',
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

export function isValidGtinCheckDigit(digits: string): boolean {
  if (!/^\d{8,14}$/.test(digits)) return false;
  if (![8, 12, 13, 14].includes(digits.length)) return true; // allow valid 9-11 edge formats if manually entered
  const nums = digits.split('').map(Number);
  const checkDigit = nums[nums.length - 1];
  let sum = 0;
  for (let i = nums.length - 2, pos = 0; i >= 0; i--, pos++) {
    sum += nums[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const computed = (10 - (sum % 10)) % 10;
  return computed === checkDigit;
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

function parseCategories(rawCategories: unknown, rawCategoryTags: unknown): {
  categories: string[];
  categoriesTags: string[];
} {
  const fromString =
    typeof rawCategories === 'string' && rawCategories.trim()
      ? rawCategories
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
      : [];
  const fromTags = cleanTagList(rawCategoryTags);
  const categories = fromString.length > 0 ? fromString : fromTags;
  const categoriesTags = Array.isArray(rawCategoryTags)
    ? rawCategoryTags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];
  return { categories, categoriesTags };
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
  cached = false,
  cacheSource: 'memory' | 'supabase' | 'live' = cached ? 'memory' : 'live'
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
  const saturatedFat = toFiniteNumber(nutriments['saturated-fat_100g']);
  const transFat = toFiniteNumber(nutriments['trans-fat_100g']);
  const cholesterolG = toFiniteNumber(nutriments.cholesterol_100g);
  const cholesterolMg = cholesterolG !== null ? Math.round(cholesterolG * 1000 * 10) / 10 : null;
  const proteins = toFiniteNumber(nutriments.proteins_100g);
  const fiber = toFiniteNumber(nutriments.fiber_100g);
  const calciumG = toFiniteNumber(nutriments.calcium_100g);
  const calciumMg = calciumG !== null ? Math.round(calciumG * 1000 * 10) / 10 : null;
  const ironG = toFiniteNumber(nutriments.iron_100g);
  const ironMg = ironG !== null ? Math.round(ironG * 1000 * 10) / 10 : null;
  const potassiumG = toFiniteNumber(nutriments.potassium_100g);
  const potassiumMg = potassiumG !== null ? Math.round(potassiumG * 1000 * 10) / 10 : null;
  const servingSizeText =
    typeof product.serving_size === 'string' && product.serving_size.trim()
      ? product.serving_size.trim()
      : null;

  const productNameRaw =
    (typeof product.product_name_en === 'string' && product.product_name_en.trim()) ||
    (typeof product.product_name === 'string' && product.product_name.trim()) ||
    null;

  const ingredientsTextRaw =
    (typeof product.ingredients_text_en === 'string' && product.ingredients_text_en.trim()) ||
    (typeof product.ingredients_text === 'string' && product.ingredients_text.trim()) ||
    null;

  const { categories, categoriesTags } = parseCategories(product.categories, product.categories_tags);
  const nutriscoreGrade =
    typeof product.nutriscore_grade === 'string' && /^[a-e]$/i.test(product.nutriscore_grade.trim())
      ? product.nutriscore_grade.trim().toLowerCase()
      : null;
  const novaGroupRaw = toFiniteNumber(product.nova_group);
  const novaGroup =
    novaGroupRaw !== null && [1, 2, 3, 4].includes(Math.round(novaGroupRaw))
      ? Math.round(novaGroupRaw)
      : null;

  const resolvedCode =
    (typeof product.code === 'string' && /^\d{8,14}$/.test(product.code.trim()) && product.code.trim()) ||
    barcode;
  const canonicalUrl = `https://world.openfoodfacts.org/product/${resolvedCode}`;
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + OFF_SUPABASE_CACHE_TTL_MS).toISOString();

  return {
    barcode: resolvedCode,
    productName: productNameRaw,
    brands: typeof product.brands === 'string' && product.brands.trim() ? product.brands.trim() : null,
    quantity: typeof product.quantity === 'string' && product.quantity.trim() ? product.quantity.trim() : null,
    categories,
    categoriesTags,
    nutriscoreGrade,
    novaGroup,
    apiVersion: 'v3',
    ingredientsText: ingredientsTextRaw,
    allergensTags: cleanTagList(product.allergens_tags),
    tracesTags: cleanTagList(product.traces_tags),
    additivesTags: cleanTagList(product.additives_tags, true),
    nutriments: {
      sugarsPer100g: sugars,
      sodiumMgPer100g: sodiumMg,
      saltGPer100g: saltG,
      energyKcalPer100g: energyKcal,
      saturatedFatPer100g: saturatedFat,
      transFatPer100g: transFat,
      cholesterolMgPer100g: cholesterolMg,
      proteinsPer100g: proteins,
      fiberPer100g: fiber,
      calciumMgPer100g: calciumMg,
      ironMgPer100g: ironMg,
      potassiumMgPer100g: potassiumMg,
      servingSizeText,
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
    cacheSource,
    expiresAt: expiresAtIso,
    fetchedAt: nowIso,
  };
}

export interface ExternalProductCacheAdapter {
  getFresh: (barcode: string) => Promise<OpenFoodFactsProduct | null>;
  upsert: (product: OpenFoodFactsProduct) => Promise<void>;
}

function createSupabaseProductCacheAdapter(): ExternalProductCacheAdapter | null {
  const cfg = getSupabaseServerConfig();
  if (!cfg.url || !cfg.secretKey) return null;

  const client = createClient(cfg.url, cfg.secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return {
    async getFresh(barcode: string): Promise<OpenFoodFactsProduct | null> {
      try {
        const nowIso = new Date().toISOString();
        const { data, error } = await client
          .from('external_food_products')
          .select('payload, expires_at, fetched_at')
          .eq('source', 'openfoodfacts')
          .eq('external_id', barcode)
          .gt('expires_at', nowIso)
          .maybeSingle();

        if (error || !data || !data.payload || typeof data.payload !== 'object') {
          return null;
        }

        // Best-effort touch last_accessed_at without blocking response
        void client
          .from('external_food_products')
          .update({ last_accessed_at: nowIso })
          .eq('source', 'openfoodfacts')
          .eq('external_id', barcode);

        const cachedProduct = data.payload as OpenFoodFactsProduct;
        return {
          ...cachedProduct,
          cached: true,
          cacheSource: 'supabase',
          fetchedAt: typeof data.fetched_at === 'string' ? data.fetched_at : cachedProduct.fetchedAt,
          expiresAt: typeof data.expires_at === 'string' ? data.expires_at : cachedProduct.expiresAt,
        };
      } catch {
        return null;
      }
    },

    async upsert(product: OpenFoodFactsProduct): Promise<void> {
      try {
        const nowIso = new Date().toISOString();
        const expiresAtIso = product.expiresAt ?? new Date(Date.now() + OFF_SUPABASE_CACHE_TTL_MS).toISOString();
        await client.from('external_food_products').upsert(
          {
            source: 'openfoodfacts',
            external_id: product.barcode,
            api_version: 'v3',
            product_name: product.productName,
            brands: product.brands,
            categories: product.categories ?? [],
            serving_size: product.nutriments.servingSizeText ?? null,
            payload: product,
            license: product.attribution.license,
            attribution_url: product.attribution.url,
            fetched_at: product.fetchedAt || nowIso,
            expires_at: expiresAtIso,
            last_accessed_at: nowIso,
          },
          { onConflict: 'source,external_id' }
        );
      } catch {
        // Non-blocking: L1 memory cache and live response already succeeded
      }
    },
  };
}

const memoryCache = new Map<string, { expiresAt: number; product: OpenFoodFactsProduct }>();
const negativeMemoryCache = new Map<string, number>();
const requestTimestamps: number[] = [];

export function clearOpenFoodFactsCacheAndLimits() {
  memoryCache.clear();
  negativeMemoryCache.clear();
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

function isV3NotFoundResponse(data: Record<string, unknown>): boolean {
  if (!data || typeof data !== 'object') return true;
  if (data.status === 0 || data.status === 'failure' || data.status_id === 'failure') return true;
  if (!data.product || typeof data.product !== 'object') return true;
  return false;
}

export async function lookupOpenFoodFactsProduct(
  rawBarcode: unknown,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
  cacheAdapter: ExternalProductCacheAdapter | null = createSupabaseProductCacheAdapter()
): Promise<OpenFoodFactsProduct> {
  const barcode = validateBarcode(rawBarcode);
  const now = Date.now();

  // 1. L1 in-memory positive cache
  const hit = memoryCache.get(barcode);
  if (hit && hit.expiresAt > now) {
    return { ...hit.product, cached: true, cacheSource: 'memory' };
  }

  // 2. L1 in-memory negative cache (prevents spamming upstream for missing barcodes)
  const negExp = negativeMemoryCache.get(barcode);
  if (negExp && negExp > now) {
    throw new OpenFoodFactsError(
      404,
      'PRODUCT_NOT_FOUND',
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }

  // 3. L2 Supabase reference cache (freshness checked via expires_at > now)
  if (cacheAdapter) {
    const dbHit = await cacheAdapter.getFresh(barcode);
    if (dbHit) {
      memoryCache.set(barcode, {
        expiresAt: now + OFF_MEMORY_CACHE_TTL_MS,
        product: dbHit,
      });
      return dbHit;
    }
  }

  // 4. Rate limit upstream queries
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
    negativeMemoryCache.set(barcode, Date.now() + OFF_NEGATIVE_CACHE_TTL_MS);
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
  if (isV3NotFoundResponse(data)) {
    negativeMemoryCache.set(barcode, Date.now() + OFF_NEGATIVE_CACHE_TTL_MS);
    throw new OpenFoodFactsError(
      404,
      'PRODUCT_NOT_FOUND',
      `No product record was found on Open Food Facts for barcode ${barcode}.`
    );
  }

  const mapped = mapOffApiResponse(barcode, data, false, 'live');
  memoryCache.set(barcode, {
    expiresAt: Date.now() + OFF_MEMORY_CACHE_TTL_MS,
    product: mapped,
  });

  if (cacheAdapter) {
    await cacheAdapter.upsert(mapped);
  }

  return mapped;
}
