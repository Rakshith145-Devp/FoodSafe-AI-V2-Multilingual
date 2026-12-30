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
  ocrConfidence?: number | null;
  verdict: Verdict;
  correctedManually?: boolean;
  extracted: {
    ingredients: string[];
    declaredContains: AllergenId[];
    mayContain: AllergenId[];
    rawDeclaredTerms?: string[];
    rawMayTerms?: string[];
    additives: Array<{
      code: string;
      name: string;
      note?: string;
      concern: boolean;
      ins?: string | null;
      commonName?: string | null;
      functionClass?: string | null;
      source?: string | null;
      relatedAllergen?: AllergenId | null;
    }>;
    additivesReliable?: boolean | null;
    expiry: {
      iso?: string | null;
      status: ExtractedLabel['expiry']['status'];
      text?: string | null;
      labelType?: ExtractedLabel['expiry']['labelType'] | null;
      precision?: ExtractedLabel['expiry']['precision'] | null;
      note?: string | null;
      candidates?: Array<{
        raw: string;
        kind: NonNullable<ExtractedLabel['expiry']['candidates']>[number]['kind'];
        iso?: string | null;
        precision?: 'day' | 'month' | null;
      }>;
    };
    mrp?: {
      text: string;
      amount?: number | null;
      currency?: string | null;
    } | null;
    manufacturingDate?: {
      text: string;
      iso?: string | null;
      precision?: 'day' | 'month' | null;
      kind: 'mfg' | 'packed';
    } | null;
    shelfLife?: string | null;
    shelfLifeSource?: 'printed' | 'calculated' | null;
    shelfLifeBasis?: string | null;
    productCategory?: string | null;
    sugarPer100g?: number | null;
    sodiumMgPer100g?: number | null;
    saturatedFatPer100g?: number | null;
    transFatPer100g?: number | null;
    cholesterolMgPer100g?: number | null;
    caloriesKcalPer100g?: number | null;
    proteinPer100g?: number | null;
    fibrePer100g?: number | null;
    calciumMgPer100g?: number | null;
    ironMgPer100g?: number | null;
    potassiumMgPer100g?: number | null;
    servingSizeText?: string | null;
    warnings?: string[];
    unreadableFields?: string[];
    extractionNotes?: string[];
    analysisCompleteness?: ExtractedLabel['analysisCompleteness'] | null;
    detectedBarcode?: string | null;
  };
  findings?: ScanResult['findings'];
  findingsCount: number;
  openFoodFacts?: ScanResult['openFoodFacts'] | null;
  offCrossCheck?: ScanResult['offCrossCheck'] | null;
  aiExplanations?: Partial<Record<LanguageCode, AiExplanation>>;
  syncedAt: string;
}

function toOptNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function toOptStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function hydrateScanFromCloudDto(dto: CloudSyncRecordDto, profile: Profile): ScanResult {
  const confidence = toOptNum(dto.ocrConfidence);
  const extDto = dto.extracted;
  const syntheticRawText =
    extDto.ingredients.length > 0 ? `Ingredients: ${extDto.ingredients.join(', ')}` : '';

  const baseReconstructed = buildExtractedFromVision({
    productName: dto.productName,
    rawText: syntheticRawText,
    ingredients: extDto.ingredients ?? [],
    declaredContains: extDto.declaredContains ?? [],
    mayContain: extDto.mayContain ?? [],
    additives: (extDto.additives ?? []).map((a) => ({ code: a.code, name: a.name })),
    expiryText: toOptStr(extDto.expiry?.text) ?? null,
    expiryIso: toOptStr(extDto.expiry?.iso) ?? null,
    sugarPer100g: toOptNum(extDto.sugarPer100g) ?? null,
    sodiumMgPer100g: toOptNum(extDto.sodiumMgPer100g) ?? null,
    saltGPer100g: null,
    saturatedFatPer100g: toOptNum(extDto.saturatedFatPer100g) ?? null,
    transFatPer100g: toOptNum(extDto.transFatPer100g) ?? null,
    cholesterolMgPer100g: toOptNum(extDto.cholesterolMgPer100g) ?? null,
    caloriesKcalPer100g: toOptNum(extDto.caloriesKcalPer100g) ?? null,
    proteinPer100g: toOptNum(extDto.proteinPer100g) ?? null,
    fibrePer100g: toOptNum(extDto.fibrePer100g) ?? null,
    calciumMgPer100g: toOptNum(extDto.calciumMgPer100g) ?? null,
    ironMgPer100g: toOptNum(extDto.ironMgPer100g) ?? null,
    potassiumMgPer100g: toOptNum(extDto.potassiumMgPer100g) ?? null,
    servingSizeText: toOptStr(extDto.servingSizeText) ?? null,
    detectedBarcode: toOptStr(extDto.detectedBarcode) ?? null,
    confidence: confidence ?? 90,
    unreadableFields: extDto.unreadableFields ?? [],
    notes: extDto.extractionNotes ?? [],
  });

  // Preserve rich additive metadata saved from the original scan instead of dropping fields
  const hydratedAdditives: ExtractedLabel['additives'] =
    (extDto.additives ?? []).length > 0
      ? (extDto.additives ?? []).map((a) => {
          const matchedBase = baseReconstructed.additives.find(
            (b) => b.code.toLowerCase() === a.code.toLowerCase() || b.name.toLowerCase() === a.name.toLowerCase()
          );
          return {
            code: a.code || matchedBase?.code || '',
            name: a.name || matchedBase?.name || a.code,
            note: a.note ?? matchedBase?.note ?? 'Detected on label',
            concern: Boolean(a.concern),
            ...(toOptStr(a.ins) ?? matchedBase?.ins ? { ins: toOptStr(a.ins) ?? matchedBase?.ins } : {}),
            ...(toOptStr(a.commonName) ?? matchedBase?.commonName
              ? { commonName: toOptStr(a.commonName) ?? matchedBase?.commonName }
              : {}),
            ...(toOptStr(a.functionClass) ?? matchedBase?.functionClass
              ? { functionClass: toOptStr(a.functionClass) ?? matchedBase?.functionClass }
              : {}),
            ...(toOptStr(a.source) ?? matchedBase?.source
              ? { source: toOptStr(a.source) ?? matchedBase?.source }
              : {}),
            ...(a.relatedAllergen !== undefined
              ? { relatedAllergen: a.relatedAllergen }
              : matchedBase?.relatedAllergen !== undefined
                ? { relatedAllergen: matchedBase.relatedAllergen }
                : {}),
          };
        })
      : [];

  const hydratedCandidates = Array.isArray(extDto.expiry?.candidates)
    ? extDto.expiry.candidates.map((c) => ({
        raw: c.raw,
        kind: c.kind,
        ...(toOptStr(c.iso) ? { iso: toOptStr(c.iso) } : {}),
        ...(c.precision === 'day' || c.precision === 'month' ? { precision: c.precision } : {}),
      }))
    : undefined;

  const reconstructedExtracted: ExtractedLabel = {
    ...baseReconstructed,
    rawDeclaredTerms: extDto.rawDeclaredTerms ?? baseReconstructed.rawDeclaredTerms ?? [],
    rawMayTerms: extDto.rawMayTerms ?? baseReconstructed.rawMayTerms ?? [],
    additives: hydratedAdditives,
    ...(typeof extDto.additivesReliable === 'boolean'
      ? { additivesReliable: extDto.additivesReliable }
      : {}),
    expiry: {
      status: extDto.expiry?.status ?? baseReconstructed.expiry.status,
      ...(toOptStr(extDto.expiry?.iso) ? { iso: toOptStr(extDto.expiry?.iso) } : {}),
      ...(toOptStr(extDto.expiry?.text) ? { text: toOptStr(extDto.expiry?.text) } : {}),
      ...(extDto.expiry?.labelType ? { labelType: extDto.expiry.labelType } : {}),
      ...(extDto.expiry?.precision ? { precision: extDto.expiry.precision } : {}),
      ...(toOptStr(extDto.expiry?.note) ? { note: toOptStr(extDto.expiry?.note) } : {}),
      ...(hydratedCandidates && hydratedCandidates.length > 0 ? { candidates: hydratedCandidates } : {}),
    },
    mrp: extDto.mrp
      ? {
          text: extDto.mrp.text,
          ...(toOptNum(extDto.mrp.amount) !== undefined ? { amount: toOptNum(extDto.mrp.amount) } : {}),
          ...(toOptStr(extDto.mrp.currency) ? { currency: toOptStr(extDto.mrp.currency) } : {}),
        }
      : undefined,
    manufacturingDate: extDto.manufacturingDate
      ? {
          text: extDto.manufacturingDate.text,
          ...(toOptStr(extDto.manufacturingDate.iso)
            ? { iso: toOptStr(extDto.manufacturingDate.iso) }
            : {}),
          ...(extDto.manufacturingDate.precision
            ? { precision: extDto.manufacturingDate.precision }
            : {}),
          kind: extDto.manufacturingDate.kind,
        }
      : undefined,
    shelfLife: toOptStr(extDto.shelfLife),
    ...(extDto.shelfLifeSource === 'printed' || extDto.shelfLifeSource === 'calculated'
      ? { shelfLifeSource: extDto.shelfLifeSource }
      : {}),
    ...(toOptStr(extDto.shelfLifeBasis) ? { shelfLifeBasis: toOptStr(extDto.shelfLifeBasis) } : {}),
    ...(toOptStr(extDto.productCategory) ? { productCategory: toOptStr(extDto.productCategory) } : {}),
    sugarPer100g: toOptNum(extDto.sugarPer100g),
    sodiumMgPer100g: toOptNum(extDto.sodiumMgPer100g),
    saturatedFatPer100g: toOptNum(extDto.saturatedFatPer100g),
    transFatPer100g: toOptNum(extDto.transFatPer100g),
    cholesterolMgPer100g: toOptNum(extDto.cholesterolMgPer100g),
    caloriesKcalPer100g: toOptNum(extDto.caloriesKcalPer100g),
    proteinPer100g: toOptNum(extDto.proteinPer100g),
    fibrePer100g: toOptNum(extDto.fibrePer100g),
    calciumMgPer100g: toOptNum(extDto.calciumMgPer100g),
    ironMgPer100g: toOptNum(extDto.ironMgPer100g),
    potassiumMgPer100g: toOptNum(extDto.potassiumMgPer100g),
    servingSizeText: toOptStr(extDto.servingSizeText),
    warnings: Array.isArray(extDto.warnings) ? extDto.warnings : baseReconstructed.warnings,
    unreadableFields: Array.isArray(extDto.unreadableFields)
      ? extDto.unreadableFields
      : baseReconstructed.unreadableFields,
    extractionNotes: Array.isArray(extDto.extractionNotes)
      ? extDto.extractionNotes
      : baseReconstructed.extractionNotes,
    analysisCompleteness: extDto.analysisCompleteness ?? baseReconstructed.analysisCompleteness,
    ...(toOptStr(extDto.detectedBarcode) ? { detectedBarcode: toOptStr(extDto.detectedBarcode) } : {}),
  };

  // Preserve historical findings snapshot when available; fall back to recomputing for legacy pre-P2 rows
  const hasHistoricalFindings = Array.isArray(dto.findings) && dto.findings.length > 0;
  const assessed = hasHistoricalFindings
    ? null
    : assess(reconstructedExtracted, profile, confidence, {
        productName: dto.productName,
        productCategories: reconstructedExtracted.productCategory
          ? [reconstructedExtracted.productCategory]
          : undefined,
        offCategories: dto.openFoodFacts?.categories,
      });
  const nutritionalBenefits = evaluateNutritionalBenefits(reconstructedExtracted, confidence);

  return {
    id: dto.id,
    ownerId: dto.ownerId,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
    productName: dto.productName,
    source: dto.source,
    ocrConfidence: confidence,
    rawText: syntheticRawText,
    extracted: reconstructedExtracted,
    findings: hasHistoricalFindings ? dto.findings! : assessed!.findings,
    verdict: dto.verdict ?? assessed?.verdict ?? 'caution',
    nutritionalBenefits,
    correctedManually: dto.correctedManually,
    ...(dto.openFoodFacts ? { openFoodFacts: dto.openFoodFacts } : {}),
    ...(dto.offCrossCheck ? { offCrossCheck: dto.offCrossCheck } : {}),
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
 * - Preserves Open Food Facts / cross-check data when a newer cloud copy comes from an older schema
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
      const mergedExplanations =
        cloud.aiExplanations || existing.aiExplanations
          ? { ...cloud.aiExplanations, ...existing.aiExplanations }
          : undefined;
      byId.set(cloud.id, {
        ...cloud,
        thumbUrl: existing.thumbUrl,
        thumbUrls: existing.thumbUrls,
        photoCount: existing.photoCount,
        rawText: existing.rawText || cloud.rawText,
        openFoodFacts: cloud.openFoodFacts ?? existing.openFoodFacts,
        offCrossCheck: cloud.offCrossCheck ?? existing.offCrossCheck,
        ...(mergedExplanations ? { aiExplanations: mergedExplanations } : {}),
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
