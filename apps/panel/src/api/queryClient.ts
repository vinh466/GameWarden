import { QueryClient } from '@tanstack/react-query';

import { ApiError } from './client.ts';

export function retryQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.code !== 'internal') return false;
  return failureCount < 2;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: retryQuery },
    mutations: { retry: false },
  },
});
