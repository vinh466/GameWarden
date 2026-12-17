import { QueryClient } from '@tanstack/react-query';
import { isRedirect, type AnyRedirect } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';

import { requireSignedIn, retryAfterMinutes, safeNextPath } from './auth.ts';
import { ApiError } from './client.ts';
import { queryKeys } from './queryKeys.ts';

const location = { pathname: '/instances/palworld-main', searchStr: '?tab=console' };

async function captureRedirect(run: () => Promise<void>): Promise<AnyRedirect> {
  try {
    await run();
  } catch (error) {
    if (isRedirect(error)) return error;
    throw error;
  }
  throw new Error('expected a redirect');
}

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

  it('refuses control characters anywhere', () => {
    expect(safeNextPath('/\t/evil')).toBeUndefined();
    expect(safeNextPath('/instances/\nfoo')).toBeUndefined();
    expect(safeNextPath('/x\u0000')).toBeUndefined();
    expect(safeNextPath('/x\u007f')).toBeUndefined();
  });
});

describe('requireSignedIn', () => {
  it('redirects to /setup when setup is still needed', async () => {
    const queryClient = new QueryClient();
    const me = vi.fn(() => Promise.resolve({ kind: 'operator' as const, username: 'operator' }));

    const redirectError = await captureRedirect(() =>
      requireSignedIn(queryClient, location, {
        setupStatus: () => Promise.resolve({ needed: true }),
        me,
      }),
    );

    expect(redirectError.options.to).toBe('/setup');
    expect(me).not.toHaveBeenCalled();
  });

  it('redirects an unauthenticated session to /login with the encoded next path', async () => {
    const queryClient = new QueryClient();

    const redirectError = await captureRedirect(() =>
      requireSignedIn(queryClient, location, {
        setupStatus: () => Promise.resolve({ needed: false }),
        me: () => Promise.reject(new ApiError('unauthenticated', 'Authentication required', undefined)),
      }),
    );

    expect(redirectError.options.href).toBe('/login?next=%2Finstances%2Fpalworld-main%3Ftab%3Dconsole');
  });

  it('re-throws a 500 ApiError without redirecting', async () => {
    const queryClient = new QueryClient();
    const error = new ApiError('internal', 'Something went wrong', undefined);

    await expect(
      requireSignedIn(queryClient, location, {
        setupStatus: () => Promise.resolve({ needed: false }),
        me: () => Promise.reject(error),
      }),
    ).rejects.toBe(error);
  });

  it('re-throws a network TypeError without redirecting', async () => {
    const queryClient = new QueryClient();
    const error = new TypeError('Failed to fetch');

    await expect(
      requireSignedIn(queryClient, location, {
        setupStatus: () => Promise.resolve({ needed: false }),
        me: () => Promise.reject(error),
      }),
    ).rejects.toBe(error);
  });

  it('does not fetch /auth/me when it is already cached', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(queryKeys.me, { kind: 'operator', username: 'operator' });
    const setupStatus = vi.fn(() => Promise.resolve({ needed: false }));
    const me = vi.fn(() => Promise.resolve({ kind: 'operator' as const, username: 'operator' }));

    await requireSignedIn(queryClient, location, { setupStatus, me });

    expect(setupStatus).toHaveBeenCalledTimes(1);
    expect(me).not.toHaveBeenCalled();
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
