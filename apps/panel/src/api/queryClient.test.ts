import { describe, expect, it } from 'vitest';

import { ApiError } from './client.ts';
import { queryClient, retryQuery } from './queryClient.ts';

describe('query client retry', () => {
  it('never retries an ApiError unless its code is internal', () => {
    expect(retryQuery(0, new ApiError('not-found', 'Not found', undefined))).toBe(false);
    expect(retryQuery(0, new ApiError('busy', 'Busy', undefined))).toBe(false);
  });

  it('retries an internal ApiError up to the limit', () => {
    const error = new ApiError('internal', 'Something went wrong', undefined);
    expect(retryQuery(0, error)).toBe(true);
    expect(retryQuery(1, error)).toBe(true);
    expect(retryQuery(2, error)).toBe(false);
  });

  it('retries a network error up to the limit', () => {
    const error = new TypeError('Failed to fetch');
    expect(retryQuery(0, error)).toBe(true);
    expect(retryQuery(1, error)).toBe(true);
    expect(retryQuery(2, error)).toBe(false);
  });

  it('uses the retry policy for queries and disables retries for mutations', () => {
    const options = queryClient.getDefaultOptions();
    expect(options.queries?.retry).toBe(retryQuery);
    expect(options.mutations?.retry).toBe(false);
  });
});
