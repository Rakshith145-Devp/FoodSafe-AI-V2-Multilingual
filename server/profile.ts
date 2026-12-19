import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_CUSTOM_PROFILE_ENTRIES,
  PROFILE_CATEGORIES,
  NUTRITION_GOAL_IDS,
  normalizeProfile,
} from '../src/lib/profileBuilder.ts';
import type { LanguageCode, Profile } from '../src/types.ts';

export class ProfileServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const VALID_CATEGORIES = new Set<string>(PROFILE_CATEGORIES);
const VALID_NUTRIENTS = new Set<string>(NUTRITION_GOAL_IDS);
const VALID_LANGUAGES = new Set<LanguageCode>(['en', 'kn', 'hi', 'ta']);

function validateCustomEntryShape(entry: unknown, idx: number): void {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new ProfileServiceError(400, 'INVALID_CUSTOM_ENTRY', `Custom entry at index ${idx} must be an object.`);
  }
  const obj = entry as Record<string, unknown>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    throw new ProfileServiceError(400, 'INVALID_ENTRY_NAME', `Custom entry at index ${idx} requires a name.`);
  }
  if (obj.name.trim().length > 100) {
    throw new ProfileServiceError(400, 'ENTRY_NAME_TOO_LONG', 'Custom entry name must be 100 characters or fewer.');
  }
  if (typeof obj.category !== 'string' || !VALID_CATEGORIES.has(obj.category)) {
    throw new ProfileServiceError(
      400,
      'INVALID_ENTRY_CATEGORY',
      `Custom entry "${obj.name.trim()}" has an invalid category.`
    );
  }
  if (obj.ingredientsToAvoid !== undefined && !Array.isArray(obj.ingredientsToAvoid)) {
    throw new ProfileServiceError(400, 'INVALID_ENTRY_INGREDIENTS', 'ingredientsToAvoid must be an array.');
  }
  if (obj.ingredientsPreferred !== undefined && !Array.isArray(obj.ingredientsPreferred)) {
    throw new ProfileServiceError(400, 'INVALID_ENTRY_INGREDIENTS', 'ingredientsPreferred must be an array.');
  }
  if (obj.nutrientsToMonitor !== undefined) {
    if (!Array.isArray(obj.nutrientsToMonitor)) {
      throw new ProfileServiceError(400, 'INVALID_NUTRIENT_RULES', 'nutrientsToMonitor must be an array.');
    }
    for (const rule of obj.nutrientsToMonitor) {
      if (!rule || typeof rule !== 'object') {
        throw new ProfileServiceError(400, 'INVALID_NUTRIENT_RULE', 'Each nutrient monitoring rule must be an object.');
      }
      const r = rule as Record<string, unknown>;
      if (typeof r.nutrient !== 'string' || !VALID_NUTRIENTS.has(r.nutrient)) {
        throw new ProfileServiceError(400, 'INVALID_NUTRIENT_KEY', 'Invalid nutrient key in monitoring rule.');
      }
      if (r.operator !== undefined && r.operator !== 'max' && r.operator !== 'min') {
        throw new ProfileServiceError(400, 'INVALID_NUTRIENT_OPERATOR', 'Nutrient rule operator must be max or min.');
      }
      const val = Number(r.threshold);
      if (!Number.isFinite(val) || val < 0 || val > 100000) {
        throw new ProfileServiceError(400, 'INVALID_NUTRIENT_THRESHOLD', 'Nutrient threshold must be between 0 and 100000.');
      }
    }
  }
}

export function validateProfilePayload(body: unknown): Profile {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ProfileServiceError(400, 'INVALID_PROFILE_BODY', 'Profile payload must be a JSON object.');
  }
  const obj = body as Record<string, unknown>;

  if (obj.name !== undefined && typeof obj.name !== 'string') {
    throw new ProfileServiceError(400, 'INVALID_NAME', 'Display name must be a string.');
  }
  if (obj.language !== undefined && !VALID_LANGUAGES.has(obj.language as LanguageCode)) {
    throw new ProfileServiceError(400, 'INVALID_LANGUAGE', 'Unsupported preferred language code.');
  }
  if (obj.syncConsent !== undefined && typeof obj.syncConsent !== 'boolean') {
    throw new ProfileServiceError(400, 'INVALID_SYNC_CONSENT', 'syncConsent must be a boolean.');
  }
  if (obj.customPreferences !== undefined) {
    if (!obj.customPreferences || typeof obj.customPreferences !== 'object' || Array.isArray(obj.customPreferences)) {
      throw new ProfileServiceError(400, 'INVALID_CUSTOM_PREFS', 'customPreferences must be a JSON object.');
    }
    const cp = obj.customPreferences as Record<string, unknown>;
    if (cp.customEntries !== undefined) {
      if (!Array.isArray(cp.customEntries)) {
        throw new ProfileServiceError(400, 'INVALID_CUSTOM_ENTRIES', 'customEntries must be an array.');
      }
      if (cp.customEntries.length > MAX_CUSTOM_PROFILE_ENTRIES) {
        throw new ProfileServiceError(
          400,
          'TOO_MANY_CUSTOM_ENTRIES',
          `You can save up to ${MAX_CUSTOM_PROFILE_ENTRIES} custom dietary entries. Remove an older entry before adding a new one.`
        );
      }
      for (let i = 0; i < cp.customEntries.length; i++) {
        validateCustomEntryShape(cp.customEntries[i], i);
      }
    }
  }

  return normalizeProfile(obj as Partial<Profile>);
}

interface SupabaseProfileRow {
  id: string;
  display_name: string | null;
  allergies: string[] | null;
  diets: string[] | null;
  health_conditions: string[] | null;
  custom_preferences: Record<string, unknown> | null;
  preferred_language: string | null;
  sync_consent: boolean | null;
}

export async function fetchProfileFromSupabase(
  client: SupabaseClient,
  userId: string
): Promise<Profile | null> {
  const { data, error } = await client
    .from('user_profiles')
    .select(
      'id, display_name, allergies, diets, health_conditions, custom_preferences, preferred_language, sync_consent'
    )
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new ProfileServiceError(502, 'SUPABASE_PROFILE_READ_FAILED', 'Could not load user profile from cloud database.');
  }
  if (!data) return null;

  const row = data as SupabaseProfileRow;
  return normalizeProfile({
    name: row.display_name ?? '',
    allergies: (row.allergies ?? []) as Profile['allergies'],
    diets: (row.diets ?? []) as Profile['diets'],
    health: (row.health_conditions ?? []) as Profile['health'],
    customPreferences: row.custom_preferences ?? {},
    language: (VALID_LANGUAGES.has(row.preferred_language as LanguageCode)
      ? row.preferred_language
      : 'en') as LanguageCode,
    syncConsent: Boolean(row.sync_consent),
  });
}

export async function upsertProfileToSupabase(
  client: SupabaseClient,
  userId: string,
  profile: Profile
): Promise<Profile> {
  const normalized = normalizeProfile(profile);
  const payload = {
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
  if (error) {
    throw new ProfileServiceError(502, 'SUPABASE_PROFILE_WRITE_FAILED', 'Could not save user profile to cloud database.');
  }

  return normalized;
}
