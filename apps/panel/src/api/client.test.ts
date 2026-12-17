import { describe, expect, it } from 'vitest';

import {
  ApiError,
  apiErrorFromResponse,
  loginRedirectUrl,
  parseApiError,
  shouldRedirectToLogin,
  urlPathname,
} from './client.ts';

describe('API client errors', () => {
  it('parses code, message and details from the error body', async () => {
    const response = new Response(
      JSON.stringify({
        error: { code: 'busy', message: 'An exclusive job is running', details: { jobId: 'job-1' } },
      }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    );

    const error = await apiErrorFromResponse(response);

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('busy');
    expect(error.message).toBe('An exclusive job is running');
    expect(error.details).toEqual({ jobId: 'job-1' });
  });

  it('turns a non-JSON error body into code internal', async () => {
    const error = await apiErrorFromResponse(new Response('<html>Bad Gateway</html>', { status: 502 }));

    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('internal');
    expect(error.message).toContain('502');
  });

  it('keeps the server message for an unknown code', () => {
    const error = parseApiError({ error: { code: 'brand-new-code', message: 'Server explains it' } }, 400);

    expect(error.code).toBe('brand-new-code');
    expect(error.message).toBe('Server explains it');
  });
});

describe('401 redirect', () => {
  it('redirects from a normal page on a normal request', () => {
    expect(shouldRedirectToLogin('/api/v1/instances', '/instances/palworld-main')).toBe(true);
  });

  it('keeps the current path and search as the encoded next parameter', () => {
    expect(loginRedirectUrl('/instances/palworld-main', '?tab=console')).toBe(
      '/login?next=%2Finstances%2Fpalworld-main%3Ftab%3Dconsole',
    );
    expect(loginRedirectUrl('/', '')).toBe('/login?next=%2F');
  });

  it('never redirects auth login, setup or auth me requests', () => {
    expect(shouldRedirectToLogin('/api/v1/auth/login', '/')).toBe(false);
    expect(shouldRedirectToLogin('/api/v1/setup', '/')).toBe(false);
    expect(shouldRedirectToLogin('/api/v1/auth/me', '/')).toBe(false);
  });

  it('never redirects while already on login or setup', () => {
    expect(shouldRedirectToLogin('/api/v1/instances', '/login')).toBe(false);
    expect(shouldRedirectToLogin('/api/v1/instances', '/setup')).toBe(false);
  });

  it('strips the query string from a request URL', () => {
    expect(urlPathname('/api/v1/instances?limit=5')).toBe('/api/v1/instances');
    expect(urlPathname('http://127.0.0.1:8380/api/v1/setup')).toBe('/api/v1/setup');
  });
});
