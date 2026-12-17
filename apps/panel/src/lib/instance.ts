import { en } from '../i18n/en.ts';
import type { Language, TFunction, TranslationKey } from '../i18n/index.ts';

export const EMPTY_VALUE = '—';

/** Maps `faultedReason` to `faulted.<reason>`, falling back to the raw text for an unknown reason. */
export function faultedReasonText(t: TFunction, reason: string): string {
  const key = `faulted.${reason}`;
  return key in en ? t(key as TranslationKey) : reason;
}

export function formatTimestamp(value: string | null, language: Language): string {
  if (value === null) return EMPTY_VALUE;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(language === 'vi' ? 'vi-VN' : 'en-US');
}
