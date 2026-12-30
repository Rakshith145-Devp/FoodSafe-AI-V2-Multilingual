import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { OpenFoodFactsProduct } from '../src/types.ts';
import { isLikelyFssaiNumber, isValidGtinCheckDigit } from '../src/lib/barcode.ts';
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

export { isValidGtinCheckDigit, isLikelyFssaiNumber };

export function validateBarcode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new OpenFoodFactsError(400, 'INVALID_BARCODE', 'Barcode must be a numeric string.');
  }
  const cleaned = raw.replace(/[\s-]/g, '').trim();
  if (!/^\d{8,14}$/.test(cleaned) || ![8, 12, 13, 14].includes(cleaned.length)) {
    throw new OpenFoodFactsError(
      400,
      'INVALID_BARCODE',
      'Enter a valid GTIN-8, UPC-A (12), EAN-13 (13), or GTIN-14 (14) product barcode.'
    );
  }
  if (!isValidGtinCheckDigit(cleaned)) {
    throw new OpenFoodFactsError(
      400,
      'INVALID_BARCODE_CHECK_DIGIT',
      'This barcode has an invalid check digit. Please double-check the digits.'
    );
  }
  if (isLikelyFssaiNumber(cleaned)) {
    throw new OpenFoodFactsError(
      400,
      'LIKELY_FSSAI_NUMBER',
      'This 14-digit number looks like an FSSAI licence number, not a retail product barcode.'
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
  const transFatRaw = toFiniteNumber(nutriments['trans-fat_100g']);
  const transFat = transFatRaw !== null && transFatRaw >= 0 ? transFatRaw : null;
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
  upsert: (product: OpenFoodFactsProduct) => Promise<boolean | void>;
}

export interface CacheLogger {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
}

const DEFAULT_CACHE_LOGGER: CacheLogger = {
  info: (message, meta) => console.info(message, meta ?? {}),
  warn: (message, meta) => console.warn(message, meta ?? {}),
};

interface SupabaseLikeError {
  code?: unknown;
  message?: unknown;
  hint?: unknown;
  details?: unknown;
}

function scrubSensitiveText(raw: string, maxLen = 180): string {
  return raw
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[REDACTED_KEY]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[REDACTED_JWT]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, maxLen);
}

function sanitizeDbError(err: unknown): { code?: string; message: string; hint?: string } {
  if (err && typeof err === 'object') {
    const obj = err as SupabaseLikeError;
    const code = typeof obj.code === 'string' && obj.code.trim() ? obj.code.trim() : undefined;
    const message =
      typeof obj.message === 'string' && obj.message.trim()
        ? scrubSensitiveText(obj.message.trim())
        : err instanceof Error
          ? scrubSensitiveText(err.message)
          : 'Unknown database error';
    const hint =
      typeof obj.hint === 'string' && obj.hint.trim()
        ? scrubSensitiveText(obj.hint.trim(), 120)
        : undefined;
    return {
      ...(code ? { code } : {}),
      message,
      ...(hint ? { hint } : {}),
    };
  }
  return {
    message: typeof err === 'string' ? scrubSensitiveText(err) : 'Unknown database error',
  };
}

let cachedSupabaseClientState: { url: string; key: string; client: SupabaseClient } | null = null;
let lastMissingConfigSignature = '';

export function resetOpenFoodFactsL2DiagnosticsForTests() {
  cachedSupabaseClientState = null;
  lastMissingConfigSignature = '';
}

export function isOffL2CacheConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const cfg = getSupabaseServerConfig(env);
  return Boolean(cfg.url && cfg.secretKey);
}

function getOrCreateCacheSupabaseClient(url: string, secretKey: string): SupabaseClient {
  if (
    cachedSupabaseClientState &&
    cachedSupabaseClientState.url === url &&
    cachedSupabaseClientState.key === secretKey
  ) {
    return cachedSupabaseClientState.client;
  }
  const client = createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedSupabaseClientState = { url, key: secretKey, client };
  return client;
}

export function createSupabaseProductCacheAdapter(opts?: {
  env?: NodeJS.ProcessEnv;
  client?: SupabaseClient;
  logger?: CacheLogger;
}): ExternalProductCacheAdapter | null {
  const logger = opts?.logger ?? DEFAULT_CACHE_LOGGER;

  let client: SupabaseClient;
  if (opts?.client) {
    client = opts.client;
  } else {
    const cfg = getSupabaseServerConfig(opts?.env ?? process.env);
    if (!cfg.url || !cfg.secretKey) {
      const hasUrl = Boolean(cfg.url);
      const hasSecretKey = Boolean(cfg.secretKey);
      const sig = `${hasUrl}:${hasSecretKey}`;
      if (sig !== lastMissingConfigSignature) {
        lastMissingConfigSignature = sig;
        logger.warn('[OpenFoodFacts L2 Cache] Disabled — missing server Supabase credentials.', {
          hasUrl,
          hasSecretKey,
          required: ['SUPABASE_URL', 'SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)'],
        });
      }
      return null;
    }
    lastMissingConfigSignature = '';
    client = getOrCreateCacheSupabaseClient(cfg.url, cfg.secretKey);
  }

  return {
    async getFresh(barcode: string): Promise<OpenFoodFactsProduct | null> {
      try {
        const nowMs = Date.now();
        const nowIso = new Date(nowMs).toISOString();
        const { data, error } = await client
          .from('external_food_products')
          .select('payload, expires_at, fetched_at')
          .eq('source', 'openfoodfacts')
          .eq('external_id', barcode)
          .gt('expires_at', nowIso)
          .maybeSingle();

        if (error) {
          logger.warn('[OpenFoodFacts L2 Cache] Read error (falling back to live API).', {
            barcode,
            ...sanitizeDbError(error),
          });
          return null;
        }

        if (!data) {
          return null;
        }

        if (typeof data.expires_at === 'string') {
          const expiresMs = Date.parse(data.expires_at);
          if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
            return null;
          }
        }

        if (!data.payload || typeof data.payload !== 'object') {
          logger.warn('[OpenFoodFacts L2 Cache] Invalid cached payload shape; ignoring row.', {
            barcode,
          });
          return null;
        }

        // Best-effort touch last_accessed_at without blocking response, logging any error safely
        void client
          .from('external_food_products')
          .update({ last_accessed_at: nowIso })
          .eq('source', 'openfoodfacts')
          .eq('external_id', barcode)
          .then(
            (res) => {
              if (res && typeof res === 'object' && 'error' in res && res.error) {
                logger.warn('[OpenFoodFacts L2 Cache] Failed to update last_accessed_at.', {
                  barcode,
                  ...sanitizeDbError(res.error),
                });
              }
            },
            (err) => {
              logger.warn('[OpenFoodFacts L2 Cache] Exception updating last_accessed_at.', {
                barcode,
                ...sanitizeDbError(err),
              });
            }
          );

        const cachedProduct = data.payload as OpenFoodFactsProduct;
        logger.info('[OpenFoodFacts L2 Cache] Hit.', {
          barcode,
          expiresAt: typeof data.expires_at === 'string' ? data.expires_at : cachedProduct.expiresAt,
        });
        return {
          ...cachedProduct,
          cached: true,
          cacheSource: 'supabase',
          fetchedAt: typeof data.fetched_at === 'string' ? data.fetched_at : cachedProduct.fetchedAt,
          expiresAt: typeof data.expires_at === 'string' ? data.expires_at : cachedProduct.expiresAt,
        };
      } catch (err) {
        logger.warn('[OpenFoodFacts L2 Cache] Read exception (falling back to live API).', {
          barcode,
          ...sanitizeDbError(err),
        });
        return null;
      }
    },

    async upsert(product: OpenFoodFactsProduct): Promise<boolean> {
      try {
        if (!/^\d{8,14}$/.test(product.barcode)) {
          logger.warn('[OpenFoodFacts L2 Cache] Skipped write — invalid barcode format.', {
            barcode: product.barcode,
          });
          return false;
        }

        const nowIso = new Date().toISOString();
        const fetchedAtIso =
          product.fetchedAt && Number.isFinite(Date.parse(product.fetchedAt))
            ? product.fetchedAt
            : nowIso;
        const expiresAtIso =
          product.expiresAt && Number.isFinite(Date.parse(product.expiresAt))
            ? product.expiresAt
            : new Date(Date.now() + OFF_SUPABASE_CACHE_TTL_MS).toISOString();

        const { error } = await client.from('external_food_products').upsert(
          {
            source: 'openfoodfacts',
            external_id: product.barcode,
            api_version: product.apiVersion || 'v3',
            product_name: product.productName,
            brands: product.brands,
            categories: product.categories ?? [],
            serving_size: product.nutriments.servingSizeText ?? null,
            payload: product,
            license: product.attribution.license,
            attribution_url: product.attribution.url,
            fetched_at: fetchedAtIso,
            expires_at: expiresAtIso,
            last_accessed_at: nowIso,
          },
          { onConflict: 'source,external_id' }
        );

        if (error) {
          logger.warn('[OpenFoodFacts L2 Cache] Write error (live response still returned).', {
            barcode: product.barcode,
            ...sanitizeDbError(error),
          });
          return false;
        }

        logger.info('[OpenFoodFacts L2 Cache] Write OK.', {
          barcode: product.barcode,
          expiresAt: expiresAtIso,
        });
        return true;
      } catch (err) {
        logger.warn('[OpenFoodFacts L2 Cache] Write exception (live response still returned).', {
          barcode: product.barcode,
          ...sanitizeDbError(err),
        });
        return false;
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
    try {
      const dbHit = await cacheAdapter.getFresh(barcode);
      if (dbHit) {
        memoryCache.set(barcode, {
          expiresAt: now + OFF_MEMORY_CACHE_TTL_MS,
          product: dbHit,
        });
        return dbHit;
      }
    } catch {
      // Non-blocking: fall through to live API + L1 memory cache if L2 is unavailable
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
    try {
      await cacheAdapter.upsert(mapped);
    } catch {
      // Non-blocking: L1 memory cache and live response already succeeded
    }
  }

  return mapped;
}
