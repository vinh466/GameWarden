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
  });
});
