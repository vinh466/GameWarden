import { describe, expect, it } from 'vitest';

import { safeNextPath, retryAfterMinutes } from './auth.ts';
import { ApiError } from './client.ts';

describe('safeNextPath', () => {
  it('accepts an internal path starting with a single slash', () => {
    expect(safeNextPath('/x')).toBe('/x');
    expect(safeNextPath('/instances/palworld-main?tab=console')).toBe('/instances/palworld-main?tab=console');
    expect(safeNextPath('/')).toBe('/');
  });

  it('refuses protocol-relative, absolute, relative and non-string values', () => {
    expect(safeNextPath('//evil')).toBeUndefined();
    expect(safeNextPath('/\\evil')).toBeUndefined();
    expect(safeNextPath('https://evil')).toBeUndefined();
    expect(safeNextPath('x')).toBeUndefined();
    expect(safeNextPath('')).toBeUndefined();
    expect(safeNextPath(undefined)).toBeUndefined();
    expect(safeNextPath(null)).toBeUndefined();
    expect(safeNextPath(42)).toBeUndefined();
    expect(safeNextPath(['/x'])).toBeUndefined();
  });
});

describe('retryAfterMinutes', () => {
  it('rounds retryAfterSec up to whole minutes', () => {
    expect(retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', { retryAfterSec: 1 }))).toBe(1);
    expect(retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', { retryAfterSec: 60 }))).toBe(1);
    expect(retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', { retryAfterSec: 61 }))).toBe(2);
    expect(retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', { retryAfterSec: 120 }))).toBe(2);
    expect(retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', { retryAfterSec: 121 }))).toBe(3);
  });

  it('returns undefined for other errors and malformed details', () => {
    expect(retryAfterMinutes(new ApiError('internal', 'Boom', undefined))).toBeUndefined();
    expect(retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', undefined))).toBeUndefined();
    expect(
      retryAfterMinutes(new ApiError('too-many-attempts', 'Too many attempts', { retryAfterSec: '60' })),
    ).toBeUndefined();
    expect(retryAfterMinutes(new TypeError('Failed to fetch'))).toBeUndefined();
  });
});
