import { describe, expect, it } from 'vitest';

import { queryKeys } from './queryKeys.ts';

describe('query keys', () => {
  it('exposes the documented keys', () => {
    expect(queryKeys.instances).toEqual(['instances']);
    expect(queryKeys.instance('palworld-main')).toEqual(['instance', 'palworld-main']);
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

  it('lets filtered lists share the prefix of their event invalidations', () => {
    const jobFilters = { instanceId: 'pal-one', state: 'running' };
    const activityFilters = { instanceId: 'pal-one', limit: 50 };

    expect([...queryKeys.jobs, jobFilters].slice(0, 1)).toEqual(queryKeys.jobs);
    expect([...queryKeys.activity, activityFilters].slice(0, 1)).toEqual(queryKeys.activity);
  });
});
