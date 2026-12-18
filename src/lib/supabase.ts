import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assess, buildExtractedFromVision, evaluateNutritionalBenefits } from '@/lib/analysis';
import { normalizeProfile } from '@/lib/profileBuilder';
import type {
  AiExplanation,
  AllergenId,
  ExtractedLabel,
  LanguageCode,
  Profile,
  ScanResult,
  ScanSource,
  Verdict,
} from '@/types';

let cachedClient: SupabaseClient | null | undefined;
let runtimePublicConfig: { url: string; publishableKey: string } | null = null;
let hydrateConfigPromise: Promise<boolean> | null = null;

function normalizeSupabaseUrl(value: string): string {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const cleanedPath = parsed.pathname
      .replace(/\/+(?:rest|auth|storage|realtime)\/v1.*$/i, '')
      .replace(/\/+$/, '');
    return `${parsed.origin}${cleanedPath}`;
  } catch {
    return '';
  }
}

function readStaticBrowserConfig(): { url: string; publishableKey: string } {
  const urlRaw =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.VITE_SUPABASE_URL === 'string'
      ? import.meta.env.VITE_SUPABASE_URL.trim()
      : '';
  const keyPrimary =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY === 'string'
      ? import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY.trim()
      : '';
  const keyLegacy =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.VITE_SUPABASE_ANON_KEY === 'string'
      ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
      : '';

  return {
    url: normalizeSupabaseUrl(urlRaw),
    publishableKey: keyPrimary || keyLegacy,
  };
}

export function getSupabaseBrowserConfig(): { url: string; publishableKey: string } {
  if (runtimePublicConfig && runtimePublicConfig.url && runtimePublicConfig.publishableKey) {
    return runtimePublicConfig;
  }
  return readStaticBrowserConfig();
}

export function isSupabaseConfigured(): boolean {
  const cfg = getSupabaseBrowserConfig();
  return Boolean(cfg.url && cfg.publishableKey);
}

/**
 * Hydrates public Supabase browser config from /api/auth/config when Vite build-time
 * VITE_SUPABASE_* env vars were not bundled (e.g., runtime-injected server secrets).
 */
export async function hydrateSupabasePublicConfig(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (isSupabaseConfigured()) return true;
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (hydrateConfigPromise) return hydrateConfigPromise;

  hydrateConfigPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetchImpl('/api/auth/config', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const data = (await res.json()) as {
        ok?: boolean;
        configured?: boolean;
        url?: string;
        publishableKey?: string;
      };
      const normalizedUrl = typeof data.url === 'string' ? normalizeSupabaseUrl(data.url) : '';
      if (
        data.ok &&
        data.configured &&
        normalizedUrl &&
        typeof data.publishableKey === 'string' &&
        data.publishableKey.trim()
      ) {
        runtimePublicConfig = {
          url: normalizedUrl,
          publishableKey: data.publishableKey.trim(),
        };
        cachedClient = undefined;
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      hydrateConfigPromise = null;
    }
  })();

  return hydrateConfigPromise;
}

export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient !== undefined) return cachedClient;
  const cfg = getSupabaseBrowserConfig();
  if (!cfg.url || !cfg.publishableKey) {
    return null;
  }
  cachedClient = createClient(cfg.url, cfg.publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return cachedClient;
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

interface CloudProfileRow {
  id: string;
  display_name: string | null;
  allergies: string[] | null;
  diets: string[] | null;
  health_conditions: string[] | null;
  custom_preferences: Record<string, unknown> | null;
  preferred_language: string | null;
  sync_consent: boolean | null;
}

function normalizeLang(val: unknown): LanguageCode {
  return val === 'kn' || val === 'hi' || val === 'ta' ? val : 'en';
}

export async function fetchCloudProfile(userId: string): Promise<Profile | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('user_profiles')
      .select(
        'id, display_name, allergies, diets, health_conditions, custom_preferences, preferred_language, sync_consent'
      )
      .eq('id', userId)
      .maybeSingle();

    if (error || !data) return null;
    const row = data as CloudProfileRow;
    return normalizeProfile({
      name: row.display_name ?? '',
      allergies: (row.allergies ?? []) as AllergenId[],
      diets: (row.diets ?? []) as Profile['diets'],
      health: (row.health_conditions ?? []) as Profile['health'],
      customPreferences:
        row.custom_preferences && typeof row.custom_preferences === 'object' && !Array.isArray(row.custom_preferences)
          ? row.custom_preferences
          : undefined,
      language: normalizeLang(row.preferred_language),
      syncConsent: Boolean(row.sync_consent),
    });
  } catch {
    return null;
  }
}

export async function upsertCloudProfile(userId: string, profile: Profile): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const normalized = normalizeProfile(profile);
    const payload: Record<string, unknown> = {
      id: userId,
      display_name: normalized.name ?? '',
      allergies: normalized.allergies ?? [],
      diets: normalized.diets ?? [],
      health_conditions: normalized.health ?? [],
      custom_preferences: normalized.customPreferences ?? {},
      preferred_language: normalized.language ?? 'en',
      sync_consent: Boolean(normalized.syncConsent),
    };

    const { error } = await client.from('user_profiles').upsert(payload, { onConflict: 'id' });
    return !error;
  } catch {
    return false;
  }
}

interface CloudSyncRecordDto {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  productName: string;
  source: ScanSource;
  ocrConfidence?: number;
  verdict: Verdict;
  correctedManually?: boolean;
  extracted: {
    ingredients: string[];
    declaredContains: AllergenId[];
    mayContain: AllergenId[];
    additives: Array<{ code: string; name: string; concern: boolean }>;
    expiry: {
      iso?: string;
      status: ExtractedLabel['expiry']['status'];
      text?: string;
    };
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
    analysisCompleteness?: ExtractedLabel['analysisCompleteness'];
  };
  findingsCount: number;
  aiExplanations?: Partial<Record<LanguageCode, AiExplanation>>;
  syncedAt: string;
}

export function hydrateScanFromCloudDto(dto: CloudSyncRecordDto, profile: Profile): ScanResult {
  const reconstructedExtracted = buildExtractedFromVision({
    productName: dto.productName,
    rawText: dto.extracted.ingredients.length > 0 ? `Ingredients: ${dto.extracted.ingredients.join(', ')}` : '',
    ingredients: dto.extracted.ingredients ?? [],
    declaredContains: dto.extracted.declaredContains ?? [],
    mayContain: dto.extracted.mayContain ?? [],
    additives: (dto.extracted.additives ?? []).map((a) => ({ code: a.code, name: a.name })),
    expiryText: dto.extracted.expiry?.text ?? null,
    expiryIso: dto.extracted.expiry?.iso ?? null,
    sugarPer100g: dto.extracted.sugarPer100g ?? null,
    sodiumMgPer100g: dto.extracted.sodiumMgPer100g ?? null,
    saltGPer100g: null,
    saturatedFatPer100g: dto.extracted.saturatedFatPer100g ?? null,
    cholesterolMgPer100g: dto.extracted.cholesterolMgPer100g ?? null,
    caloriesKcalPer100g: dto.extracted.caloriesKcalPer100g ?? null,
    proteinPer100g: dto.extracted.proteinPer100g ?? null,
    fibrePer100g: dto.extracted.fibrePer100g ?? null,
    calciumMgPer100g: dto.extracted.calciumMgPer100g ?? null,
    ironMgPer100g: dto.extracted.ironMgPer100g ?? null,
    potassiumMgPer100g: dto.extracted.potassiumMgPer100g ?? null,
    servingSizeText: dto.extracted.servingSizeText ?? null,
    confidence: dto.ocrConfidence ?? 90,
    unreadableFields: [],
    notes: [],
  });

  reconstructedExtracted.expiry = {
    ...reconstructedExtracted.expiry,
    iso: dto.extracted.expiry?.iso ?? reconstructedExtracted.expiry.iso,
    status: dto.extracted.expiry?.status ?? reconstructedExtracted.expiry.status,
    text: dto.extracted.expiry?.text ?? reconstructedExtracted.expiry.text,
  };
  if (dto.extracted.analysisCompleteness) {
    reconstructedExtracted.analysisCompleteness = dto.extracted.analysisCompleteness;
  }

  const assessed = assess(reconstructedExtracted, profile, dto.ocrConfidence);
  const nutritionalBenefits = evaluateNutritionalBenefits(reconstructedExtracted, dto.ocrConfidence);

  return {
    id: dto.id,
    ownerId: dto.ownerId,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
    productName: dto.productName,
    source: dto.source,
    ocrConfidence: dto.ocrConfidence,
    rawText:
      dto.extracted.ingredients.length > 0
        ? `Ingredients: ${dto.extracted.ingredients.join(', ')}`
        : '',
    extracted: reconstructedExtracted,
    findings: assessed.findings,
    verdict: dto.verdict ?? assessed.verdict,
    nutritionalBenefits,
    correctedManually: dto.correctedManually,
    ...(dto.aiExplanations && Object.keys(dto.aiExplanations).length > 0
      ? { aiExplanations: dto.aiExplanations }
      : {}),
    syncStatus: 'synced',
    syncedAt: dto.syncedAt,
  };
}

export async function fetchCloudScans(
  accessToken: string,
  profile: Profile
): Promise<ScanResult[]> {
  try {
    const res = await fetch('/api/sync/scans', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; records?: CloudSyncRecordDto[] };
    if (!data.ok || !Array.isArray(data.records)) return [];
    return data.records.map((dto) => hydrateScanFromCloudDto(dto, profile));
  } catch {
    return [];
  }
}

export async function deleteCloudScan(scanId: string, accessToken: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/sync/scans/${encodeURIComponent(scanId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function clearCloudScans(accessToken: string): Promise<boolean> {
  try {
    const res = await fetch('/api/sync/scans', {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Non-destructive merge of local device/account scans and cloud scan summaries.
 * - Deduplicates by `id`
 * - Never deletes unsynced local scans
 * - Preserves local photo thumbnails & full rawText when the local copy is at least as fresh
 */
export function mergeScanHistories(localScans: ScanResult[], cloudScans: ScanResult[]): ScanResult[] {
  const byId = new Map<string, ScanResult>();

  for (const local of localScans) {
    byId.set(local.id, local);
  }

  for (const cloud of cloudScans) {
    const existing = byId.get(cloud.id);
    if (!existing) {
      byId.set(cloud.id, cloud);
      continue;
    }

    const existingTs = Date.parse(existing.updatedAt || existing.createdAt) || 0;
    const cloudTs = Date.parse(cloud.updatedAt || cloud.createdAt) || 0;

    if (existing.syncStatus === 'pending' || existing.syncStatus === 'failed') {
      if (existingTs >= cloudTs) {
        continue;
      }
    }

    if (cloudTs > existingTs) {
      byId.set(cloud.id, {
        ...cloud,
        thumbUrl: existing.thumbUrl,
        thumbUrls: existing.thumbUrls,
        photoCount: existing.photoCount,
        rawText: existing.rawText || cloud.rawText,
        aiExplanations: existing.aiExplanations,
      });
    } else {
      byId.set(cloud.id, {
        ...existing,
        syncStatus: 'synced',
        syncedAt: cloud.syncedAt ?? existing.syncedAt,
        lastSyncError: undefined,
      });
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}
