import { describe, expect, it } from 'vitest';

import apiContract from '../../../../docs/architecture/contracts/api.md?raw';
import { ApiError } from '../api/client.ts';
import { en } from './en.ts';
import { createTranslator, errorText, resolveLanguage } from './index.ts';
import { vi } from './vi.ts';

function errorCodesFromApiDoc(markdown: string): string[] {
  const errorsSection = markdown.split(/^## Errors$/m)[1]?.split(/^## /m)[0] ?? '';
  const codes: string[] = [];
  for (const line of errorsSection.split('\n')) {
    if (!line.startsWith('|')) continue;
    const firstCell = line.split('|')[1] ?? '';
    for (const match of firstCell.matchAll(/`([^`]+)`/g)) {
      const code = match[1];
      if (code !== undefined) codes.push(code);
    }
  }
  return codes;
}

describe('i18n', () => {
  it('fills {name} placeholders in the active language', () => {
    const tEn = createTranslator('en');
    const tVi = createTranslator('vi');

    expect(tEn('common.instanceCount', { count: 3 })).toBe('3 instances');
    expect(tVi('common.instanceCount', { count: 3 })).toBe('3 máy chủ');
    expect(tEn('common.instanceCount', { count: '{count}' })).toBe('{count} instances');
  });

  it('chooses the stored language before the browser language', () => {
    expect(resolveLanguage('en', 'vi-VN')).toBe('en');
    expect(resolveLanguage('vi', 'en-US')).toBe('vi');
  });

  it('falls back to Vietnamese for a vi browser language and English otherwise', () => {
    expect(resolveLanguage(null, 'vi')).toBe('vi');
    expect(resolveLanguage(null, 'vi-VN')).toBe('vi');
    expect(resolveLanguage(undefined, 'en-US')).toBe('en');
    expect(resolveLanguage(null, 'fr-FR')).toBe('en');
    expect(resolveLanguage(null, undefined)).toBe('en');
  });

  it('ignores an unknown stored language', () => {
    expect(resolveLanguage('fr', 'vi-VN')).toBe('vi');
    expect(resolveLanguage('fr', 'en-US')).toBe('en');
  });

  it('has an error.<code> string in English and Vietnamese for every Errors table code', () => {
    const codes = errorCodesFromApiDoc(apiContract);
    const enMessages: Record<string, string> = { ...en };

    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      const key = `error.${code}`;
      expect(enMessages[key], key).toBeTruthy();
      expect(vi[key as keyof typeof vi], key).toBeTruthy();
    }
  });

  it('turns errors into localized text, keeping the server message for an unknown code', () => {
    const t = createTranslator('en');

    expect(errorText(t, new ApiError('not-found', 'Server text', undefined))).toBe(t('error.not-found'));
    expect(errorText(t, new ApiError('brand-new-code', 'Server explains it', undefined))).toBe('Server explains it');
    expect(errorText(t, new TypeError('Failed to fetch'))).toBe(t('error.internal'));
  });
});
