import {
  hasIndexedDb,
  idbGetMeta,
  idbGetProfile,
  idbGetScans,
  idbReplaceScansForOwner,
  idbSaveProfile,
  idbSetMeta,
} from '@/lib/idb';
import { hasAnyProfilePreferences, normalizeProfile } from '@/lib/profileBuilder';
import type { LanguageCode, Profile, ScanResult } from '@/types';

const PROFILE_KEY = 'foodsafe.profile';
const HISTORY_KEY = 'foodsafe.history';
const LANGUAGE_KEY = 'foodsafe.language';
const SYNC_CONSENT_KEY = 'foodsafe.syncConsent';
const LOCAL_ONLY_MODE_KEY = 'foodsafe.localOnlyMode';
export const HISTORY_LIMIT = 40;

export const DEFAULT_PROFILE: Profile = {
  name: '',
  allergies: [],
  diets: [],
  health: [],
};

export function setPendingProfileSync(uid: string, pending: boolean): void {
  try {
    const key = `foodsafe.pendingProfileSync.${uid}`;
    if (pending) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    // ignore storage quota errors
  }
  if (hasIndexedDb()) {
    void idbSetMeta(`pendingProfileSync.${uid}`, pending);
  }
}

export function hasPendingProfileSync(uid: string): boolean {
  try {
    return localStorage.getItem(`foodsafe.pendingProfileSync.${uid}`) === '1';
  } catch {
    return false;
  }
}

export async function hasPendingProfileSyncAsync(uid: string): Promise<boolean> {
  if (hasPendingProfileSync(uid)) return true;
  if (!hasIndexedDb()) return false;
  const flag = await idbGetMeta<boolean>(`pendingProfileSync.${uid}`);
  return Boolean(flag);
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return DEFAULT_PROFILE;
    const parsed = JSON.parse(raw) as Profile;
    return normalizeProfile({ ...DEFAULT_PROFILE, ...parsed });
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfile(p: Profile) {
  const normalized = normalizeProfile(p);
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
  if (hasIndexedDb()) {
    void idbSaveProfile('device', normalized);
  }
}

export function loadHistory(): ScanResult[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as ScanResult[];
  } catch {
    return [];
  }
}

function compactScansForLocalFallback(items: ScanResult[]): ScanResult[] {
  return items.slice(0, HISTORY_LIMIT).map((item, idx) =>
    idx < 8
      ? item
      : {
          ...item,
          thumbUrl: undefined,
          thumbUrls: undefined,
        }
  );
}

export function saveHistory(items: ScanResult[]) {
  const sliced = items.slice(0, HISTORY_LIMIT);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(compactScansForLocalFallback(sliced)));
  } catch {
    try {
      const stripped = sliced.slice(0, 20).map((r) => ({ ...r, thumbUrl: undefined, thumbUrls: undefined }));
      localStorage.setItem(HISTORY_KEY, JSON.stringify(stripped));
    } catch {
      // storage full — rely on IndexedDB / memory
    }
  }
  if (hasIndexedDb()) {
    void idbReplaceScansForOwner('device', sliced);
  }
}

export function loadLanguage(): LanguageCode {
  try {
    const raw = localStorage.getItem(LANGUAGE_KEY);
    if (raw === 'kn' || raw === 'hi' || raw === 'ta' || raw === 'en') return raw;
    return 'en';
  } catch {
    return 'en';
  }
}

export function saveLanguage(lang: LanguageCode): void {
  try {
    localStorage.setItem(LANGUAGE_KEY, lang);
  } catch {
    // ignore storage errors
  }
  if (hasIndexedDb()) {
    void idbSetMeta('language', lang);
  }
}

export function loadSyncConsent(): boolean {
  try {
    return localStorage.getItem(SYNC_CONSENT_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveSyncConsent(enabled: boolean): void {
  try {
    localStorage.setItem(SYNC_CONSENT_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
  if (hasIndexedDb()) {
    void idbSetMeta('syncConsent', enabled);
  }
}

export function loadLocalOnlyMode(): boolean {
  try {
    return localStorage.getItem(LOCAL_ONLY_MODE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveLocalOnlyMode(enabled: boolean): void {
  try {
    localStorage.setItem(LOCAL_ONLY_MODE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
  if (hasIndexedDb()) {
    void idbSetMeta('localOnlyMode', enabled);
  }
}

export async function hydrateDeviceStorageFromIdb(): Promise<{
  profile: Profile;
  history: ScanResult[];
  language: LanguageCode;
  syncConsent: boolean;
  localOnlyMode: boolean;
}> {
  const localProfile = loadProfile();
  const localHistory = loadHistory();
  const localLanguage = loadLanguage();
  const localConsent = loadSyncConsent();
  const localOnlySaved = loadLocalOnlyMode();

  if (!hasIndexedDb()) {
    return {
      profile: localProfile,
      history: localHistory,
      language: localLanguage,
      syncConsent: localConsent,
      localOnlyMode: localOnlySaved,
    };
  }

  const [idbProfile, idbHistory, idbLang, idbConsent, idbLocalOnly] = await Promise.all([
    idbGetProfile('device'),
    idbGetScans('device'),
    idbGetMeta<LanguageCode>('language'),
    idbGetMeta<boolean>('syncConsent'),
    idbGetMeta<boolean>('localOnlyMode'),
  ]);

  let profile = localProfile;
  if (idbProfile) {
    profile = normalizeProfile({ ...DEFAULT_PROFILE, ...idbProfile });
  } else if (localProfile.name || hasAnyProfilePreferences(localProfile)) {
    await idbSaveProfile('device', localProfile);
  }

  let history = localHistory;
  if (idbHistory.length > 0) {
    history = idbHistory.slice(0, HISTORY_LIMIT);
  } else if (localHistory.length > 0) {
    await idbReplaceScansForOwner('device', localHistory);
  }

  const language: LanguageCode =
    idbLang === 'kn' || idbLang === 'hi' || idbLang === 'ta' || idbLang === 'en' ? idbLang : localLanguage;
  if (!idbLang) {
    await idbSetMeta('language', language);
  }

  const syncConsent = typeof idbConsent === 'boolean' ? idbConsent : localConsent;
  if (typeof idbConsent !== 'boolean') {
    await idbSetMeta('syncConsent', syncConsent);
  }

  const localOnlyMode = typeof idbLocalOnly === 'boolean' ? idbLocalOnly : localOnlySaved;
  if (typeof idbLocalOnly !== 'boolean') {
    await idbSetMeta('localOnlyMode', localOnlyMode);
  }

  return { profile, history, language, syncConsent, localOnlyMode };
}
