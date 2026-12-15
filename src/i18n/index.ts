import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '@/i18n/locales/en.json';
import kn from '@/i18n/locales/kn.json';
import hi from '@/i18n/locales/hi.json';
import ta from '@/i18n/locales/ta.json';
import { DEFAULT_LANGUAGE, getLanguageOption, isSupportedLanguage } from '@/i18n/languages';
import { loadLanguage, saveLanguage } from '@/lib/storage';
import type { LanguageCode } from '@/types';

const initialLang = loadLanguage();

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    kn: { translation: kn },
    hi: { translation: hi },
    ta: { translation: ta },
  },
  lng: initialLang,
  fallbackLng: DEFAULT_LANGUAGE,
  interpolation: {
    escapeValue: false,
  },
  returnObjects: true,
});

if (typeof document !== 'undefined') {
  document.documentElement.lang = getLanguageOption(initialLang).htmlLang;
}

export function changeAppLanguage(lang: LanguageCode): void {
  const next = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE;
  saveLanguage(next);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = getLanguageOption(next).htmlLang;
  }
  void i18n.changeLanguage(next);
}

export default i18n;
