import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { ApiError } from '../api/client.ts';
import { en, type Dictionary } from './en.ts';
import { vi } from './vi.ts';

export type Language = 'en' | 'vi';
export type TranslationKey = keyof typeof en;
export type TranslateParams = Record<string, string | number>;
export type TFunction = (key: TranslationKey, params?: TranslateParams) => string;

export const LANGUAGE_STORAGE_KEY = 'gamewarden.language';

export const dictionaries: Record<Language, Dictionary> = { en, vi };

export function resolveLanguage(stored: string | null | undefined, navigatorLanguage: string | undefined): Language {
  if (stored === 'en' || stored === 'vi') return stored;
  return navigatorLanguage?.toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

export function detectLanguage(): Language {
  let stored: string | null = null;
  try {
    stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    stored = null;
  }
  const navigatorLanguage = typeof navigator === 'undefined' ? undefined : navigator.language;
  return resolveLanguage(stored, navigatorLanguage);
}

export function createTranslator(language: Language): TFunction {
  const dictionary = dictionaries[language];
  return (key, params) => {
    const template = dictionary[key] ?? en[key];
    if (params === undefined) return template;
    return template.replace(/\{([^{}]+)\}/g, (match, name: string) => {
      const value = params[name];
      return value === undefined ? match : String(value);
    });
  };
}

export function errorKey(code: string): TranslationKey | undefined {
  const key = `error.${code}`;
  return key in en ? (key as TranslationKey) : undefined;
}

export function errorText(t: TFunction, err: unknown): string {
  if (err instanceof ApiError) {
    const key = errorKey(err.code);
    return key === undefined ? err.message : t(key);
  }
  return t('error.internal');
}

export interface I18nValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: TFunction;
}

const I18nContext = createContext<I18nValue | undefined>(undefined);

export function I18nProvider({ children }: { children: ReactNode }): ReactNode {
  const [language, setLanguageState] = useState<Language>(() => detectLanguage());
  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Storage may be unavailable; the switch still works for this page.
    }
  }, []);
  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = language;
  }, [language]);
  const value = useMemo<I18nValue>(
    () => ({ language, setLanguage, t: createTranslator(language) }),
    [language, setLanguage],
  );
  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (value === undefined) throw new Error('useI18n must be used inside I18nProvider');
  return value;
}

export function useT(): TFunction {
  return useI18n().t;
}
