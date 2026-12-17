import createClient, { type Middleware } from 'openapi-fetch';

import type { paths } from './schema.d.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly details: unknown;

  constructor(code: string, message: string, details: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.details = details;
  }
}

export function parseApiError(body: unknown, status: number): ApiError {
  const fallbackMessage = `Request failed with status ${status}`;
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const raw = (body as { error?: unknown }).error;
    if (typeof raw === 'object' && raw !== null) {
      const entry = raw as { code?: unknown; message?: unknown; details?: unknown };
      const code = typeof entry.code === 'string' && entry.code.length > 0 ? entry.code : 'internal';
      const message = typeof entry.message === 'string' && entry.message.length > 0 ? entry.message : fallbackMessage;
      return new ApiError(code, message, entry.details);
    }
  }
  return new ApiError('internal', fallbackMessage, undefined);
}

export async function apiErrorFromResponse(response: Response): Promise<ApiError> {
  const text = await response.text();
  let body: unknown;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = undefined;
    }
  }
  return parseApiError(body, response.status);
}

export function urlPathname(url: string): string {
  try {
    return new URL(url, 'http://localhost').pathname;
  } catch {
    return url.split('?')[0] ?? url;
  }
}

const NO_REDIRECT_PATHS = new Set(['/api/v1/auth/login', '/api/v1/setup', '/api/v1/auth/me']);

export function shouldRedirectToLogin(requestPath: string, currentPath: string): boolean {
  if (NO_REDIRECT_PATHS.has(requestPath)) return false;
  if (currentPath === '/login' || currentPath === '/setup') return false;
  return true;
}

export function loginRedirectUrl(pathname: string, search: string): string {
  return `/login?next=${encodeURIComponent(`${pathname}${search}`)}`;
}

const errorMiddleware: Middleware = {
  async onResponse({ request, response }) {
    if (response.ok) return undefined;
    const error = await apiErrorFromResponse(response);
    if (response.status === 401 && typeof window !== 'undefined') {
      if (shouldRedirectToLogin(urlPathname(request.url), window.location.pathname)) {
        window.location.assign(loginRedirectUrl(window.location.pathname, window.location.search));
      }
    }
    throw error;
  },
};

export const client = createClient<paths>({ baseUrl: '', credentials: 'same-origin' });
client.use(errorMiddleware);
