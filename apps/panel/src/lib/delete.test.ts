import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/client.ts';
import { createTranslator } from '../i18n/index.ts';
import { canDelete, deleteErrorText, deleteRequestBody } from './delete.ts';

describe('canDelete', () => {
  it('allows deleting without purge without typing the name', () => {
    expect(canDelete({ name: 'palworld-main', purge: false, confirmName: '' })).toBe(true);
    expect(canDelete({ name: 'palworld-main', purge: false, confirmName: 'something else' })).toBe(true);
  });

  it('allows purge only when the typed name matches exactly', () => {
    expect(canDelete({ name: 'palworld-main', purge: true, confirmName: 'palworld-main' })).toBe(true);
    expect(canDelete({ name: 'palworld-main', purge: true, confirmName: '' })).toBe(false);
    expect(canDelete({ name: 'palworld-main', purge: true, confirmName: 'palworld' })).toBe(false);
    expect(canDelete({ name: 'palworld-main', purge: true, confirmName: 'Palworld-main' })).toBe(false);
    expect(canDelete({ name: 'palworld-main', purge: true, confirmName: 'palworld-main ' })).toBe(false);
    expect(canDelete({ name: 'palworld-main', purge: true, confirmName: ' palworld-main' })).toBe(false);
    expect(canDelete({ name: '', purge: true, confirmName: '' })).toBe(false);
  });
});

describe('deleteRequestBody', () => {
  it('sends the typed value as confirmName exactly when purging', () => {
    expect(deleteRequestBody(true, 'palworld-main')).toEqual({ purge: true, confirmName: 'palworld-main' });
    expect(deleteRequestBody(true, 'Palworld-main ')).toEqual({ purge: true, confirmName: 'Palworld-main ' });
  });

  it('omits confirmName when not purging', () => {
    expect(deleteRequestBody(false, 'ignored')).toEqual({ purge: false });
  });
});

describe('deleteErrorText', () => {
  const t = createTranslator('en');

  it('tells the Operator to delete without purging when the adapter is missing', () => {
    const error = new ApiError('adapter-missing', 'adapter is not loaded', undefined);

    expect(deleteErrorText(t, error)).toBe(t('delete.adapterMissing'));
    expect(deleteErrorText(t, error).toLowerCase()).toContain('without purging');
  });

  it('falls back to the normal error text for other errors', () => {
    expect(deleteErrorText(t, new ApiError('busy', 'busy', { jobId: 'j1' }))).toBe(t('error.busy'));
    expect(deleteErrorText(t, new Error('network'))).toBe(t('error.internal'));
  });
});
