import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/index.ts';
import { faultedReasonText } from './instance.ts';

describe('faultedReasonText', () => {
  const t = createTranslator('en');

  it('maps known faulted reasons to their translation key', () => {
    expect(faultedReasonText(t, 'crash-limit')).toBe(t('faulted.crash-limit'));
    expect(faultedReasonText(t, 'refusing')).toBe(t('faulted.refusing'));
    expect(faultedReasonText(t, 'rollback-failed')).toBe(t('faulted.rollback-failed'));
  });

  it('falls back to the raw reason text for unknown reasons', () => {
    expect(faultedReasonText(t, 'brand-new-reason')).toBe('brand-new-reason');
  });
});
