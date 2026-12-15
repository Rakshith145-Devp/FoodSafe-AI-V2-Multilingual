import type { LanguageCode, Profile, ScanResult } from '@/types';

const PROFILE_KEY = 'foodsafe.profile';
const HISTORY_KEY = 'foodsafe.history';
const LANGUAGE_KEY = 'foodsafe.language';
export const HISTORY_LIMIT = 20;

export const DEFAULT_PROFILE: Profile = { name: '', allergies: [], diets: [], health: [] };

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return DEFAULT_PROFILE;
    const parsed = JSON.parse(raw) as Profile;
    return { ...DEFAULT_PROFILE, ...parsed };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfile(p: Profile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

export function loadHistory(): ScanResult[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as ScanResult[];
  } catch {
    return [];
  }
}

export function saveHistory(items: ScanResult[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, HISTORY_LIMIT)));
  } catch {
    // storage full — keep in memory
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
}
