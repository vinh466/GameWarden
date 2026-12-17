import type { QueryClient } from '@tanstack/react-query';
import { redirect } from '@tanstack/react-router';
import type {
  AuthMeResponse,
  LoginRequest,
  LoginResponse,
  SetupRequest,
  SetupResponse,
  SetupStatusResponse,
} from '@gamewarden/contracts';

import { ApiError, client, loginRedirectUrl } from './client.ts';
import { queryKeys } from './queryKeys.ts';

function requireData<T>(data: T | undefined, endpoint: string): T {
  if (data === undefined) {
    throw new ApiError('internal', `Empty response from ${endpoint}`, undefined);
  }
  return data;
}

export async function fetchSetupStatus(): Promise<SetupStatusResponse> {
  const { data } = await client.GET('/api/v1/setup');
  return requireData(data, 'GET /setup');
}

export async function submitSetup(body: SetupRequest): Promise<SetupResponse> {
  const { data } = await client.POST('/api/v1/setup', { body });
  return requireData(data, 'POST /setup');
}

export async function login(body: LoginRequest): Promise<LoginResponse> {
  const { data } = await client.POST('/api/v1/auth/login', { body });
  return requireData(data, 'POST /auth/login');
}

export async function logout(): Promise<void> {
  await client.POST('/api/v1/auth/logout');
}

export async function fetchMe(): Promise<AuthMeResponse> {
  const { data } = await client.GET('/api/v1/auth/me');
  return requireData(data, 'GET /auth/me');
}

export interface AuthLocation {
  pathname: string;
  searchStr: string;
}

export interface SignedInFetchers {
  setupStatus?: () => Promise<SetupStatusResponse>;
  me?: () => Promise<AuthMeResponse>;
}

/**
 * Route guard for every signed-in page: setup still needed → `/setup`, otherwise `/auth/me` must succeed;
 * an unauthenticated answer → `/login?next=<current path>`.
 */
export async function requireSignedIn(
  queryClient: QueryClient,
  location: AuthLocation,
  fetchers: SignedInFetchers = {},
): Promise<void> {
  const setupStatus = fetchers.setupStatus ?? fetchSetupStatus;
  const me = fetchers.me ?? fetchMe;

  const setup = await queryClient.query({
    queryKey: queryKeys.setup,
    queryFn: setupStatus,
    staleTime: 'static',
  });
  if (setup.needed) {
    redirect({ to: '/setup', throw: true });
  }
  try {
    await queryClient.query({
      queryKey: queryKeys.me,
      queryFn: me,
      staleTime: 'static',
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'unauthenticated') {
      redirect({ href: loginRedirectUrl(location.pathname, location.searchStr), throw: true });
    }
    throw error;
  }
}

/** Accepts a post-login destination only when it is an internal path starting with a single slash. */
export function safeNextPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return undefined;
  if (/\p{Cc}/u.test(value)) return undefined;
  return value;
}

/** Reads `details.retryAfterSec` from `too-many-attempts` and rounds it up to whole minutes. */
export function retryAfterMinutes(error: unknown): number | undefined {
  if (!(error instanceof ApiError) || error.code !== 'too-many-attempts') return undefined;
  if (typeof error.details !== 'object' || error.details === null) return undefined;
  const retryAfterSec = (error.details as { retryAfterSec?: unknown }).retryAfterSec;
  if (typeof retryAfterSec !== 'number' || !Number.isFinite(retryAfterSec)) return undefined;
  return Math.max(0, Math.ceil(retryAfterSec / 60));
}
