import type { LanguageCode } from '@/types';

export interface LanguageOption {
  code: LanguageCode;
  nativeName: string;
  englishName: string;
  shortLabel: string;
  htmlLang: string;
}

/**
 * Extensible language registry.
 * Future South Indian languages (e.g. 'te' తెలుగు, 'ml' മലയാളം) can be added
 * by appending an entry here and registering the corresponding locale resource.
 */
export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', nativeName: 'English', englishName: 'English', shortLabel: 'EN', htmlLang: 'en' },
  { code: 'kn', nativeName: 'ಕನ್ನಡ', englishName: 'Kannada', shortLabel: 'ಕನ್ನಡ', htmlLang: 'kn' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', shortLabel: 'हिन्दी', htmlLang: 'hi' },
  { code: 'ta', nativeName: 'தமிழ்', englishName: 'Tamil', shortLabel: 'தமிழ்', htmlLang: 'ta' },
];

export const DEFAULT_LANGUAGE: LanguageCode = 'en';

export function isSupportedLanguage(code: string | undefined | null): code is LanguageCode {
  return SUPPORTED_LANGUAGES.some((l) => l.code === code);
}

export function getLanguageOption(code: LanguageCode): LanguageOption {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}
