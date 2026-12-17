import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { queryKeys } from './queryKeys.ts';

function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe('query keys', () => {
  it('exposes the documented keys', () => {
    expect(queryKeys.instances).toEqual(['instances']);
    expect(queryKeys.instance('palworld-main')).toEqual(['instance', 'palworld-main']);
    expect(queryKeys.schedules('palworld-main')).toEqual(['schedules', 'palworld-main']);
    expect(queryKeys.jobs).toEqual(['jobs']);
    expect(queryKeys.job('job-1')).toEqual(['job', 'job-1']);
    expect(queryKeys.activity).toEqual(['activity']);
    expect(queryKeys.setup).toEqual(['setup']);
    expect(queryKeys.me).toEqual(['me']);
    expect(queryKeys.adapters).toEqual(['adapters']);
    expect(queryKeys.adapter('palworld')).toEqual(['adapter', 'palworld']);
    expect(queryKeys.tokens).toEqual(['tokens']);
    expect(queryKeys.health).toEqual(['health']);
    expect(queryKeys.doctor).toEqual(['doctor']);
  });

  it('invalidates filtered job and activity lists from their root keys', async () => {
    const queryClient = createQueryClient();
    const jobFilters = { instanceId: 'pal-one', state: 'running' };
    const jobKey = [...queryKeys.jobs, jobFilters] as const;
    const activityFilters = { instanceId: 'pal-one', limit: 50 };
    const activityKey = [...queryKeys.activity, activityFilters] as const;

    queryClient.setQueryData(queryKeys.jobs, { jobs: [] });
    queryClient.setQueryData(jobKey, { jobs: [] });
    queryClient.setQueryData(queryKeys.activity, { activity: [] });
    queryClient.setQueryData(activityKey, { activity: [] });

    await queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
    expect(queryClient.getQueryState(jobKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.activity)?.isInvalidated).toBe(false);

    await queryClient.invalidateQueries({ queryKey: queryKeys.activity });
    expect(queryClient.getQueryState(activityKey)?.isInvalidated).toBe(true);
  });
});
