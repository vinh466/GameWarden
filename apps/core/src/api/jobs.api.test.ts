import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  JobCancelResponse,
  JobDetailResponse,
  JobListResponse,
} from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';

describe('jobs API', () => {
  let harness: ApiHarness;
  let sessionToken: string;

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
  });

  afterEach(async () => {
    await harness.close();
  });

  async function createFake(name = 'fake-one') {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: { name, adapterId: 'fake-game' },
    });
    expect(response.statusCode).toBe(201);
    return response.json<CreateInstanceResponse>();
  }

  it('GET /jobs/{id} returns the job and its log, and GET /jobs filters by instance and state', async () => {
    const { jobId } = await createFake();
    await harness.drive();

    const detail = await harness.app.inject({
      method: 'GET',
      url: `/api/v1/jobs/${jobId}`,
      headers: sessionHeaders(sessionToken),
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<JobDetailResponse>();
    expect(body.job).toMatchObject({ id: jobId, instanceId: 'fake-one', kind: 'install', state: 'succeeded' });
    expect(typeof body.job.createdAt).toBe('string');
    expect(Date.parse(body.job.startedAt ?? '')).toBeLessThanOrEqual(Date.parse(body.job.finishedAt ?? ''));
    expect(body.log.length).toBeGreaterThan(0);
    const first = body.log[0];
    expect(first?.jobId).toBe(jobId);
    expect(typeof first?.seq).toBe('number');
    expect(typeof first?.at).toBe('string');
    expect(typeof first?.line).toBe('string');
    expect(body.log.map((entry) => entry.line).join('\n')).toContain('installed');

    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/jobs?instanceId=fake-one&state=succeeded',
      headers: sessionHeaders(sessionToken),
    });
    expect(list.statusCode).toBe(200);
    const listed = list.json<JobListResponse>();
    expect(listed.jobs).toContainEqual(
      expect.objectContaining({ id: jobId, instanceId: 'fake-one', kind: 'install', state: 'succeeded' }),
    );
    expect(listed.jobs.every((job) => job.instanceId === 'fake-one' && job.state === 'succeeded')).toBe(true);

    const missing = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/jobs/nope',
      headers: sessionHeaders(sessionToken),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorBody>().error.code).toBe('not-found');
  });

  it('POST /jobs/{id}/cancel cancels a queued job and refuses finished jobs with 409 not-cancellable', async () => {
    const queued = await harness.core.ctx.runner.createJob({
      instanceId: null,
      kind: 'install',
      actor: 'operator',
    });
    const cancelled = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/jobs/${queued.id}/cancel`,
      headers: sessionHeaders(sessionToken),
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json<JobCancelResponse>().job).toMatchObject({
      id: queued.id,
      state: 'cancelled',
    });

    const again = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/jobs/${queued.id}/cancel`,
      headers: sessionHeaders(sessionToken),
    });
    expect(again.statusCode).toBe(409);
    expect(again.json<ErrorBody>().error.code).toBe('not-cancellable');

    const restart = await harness.core.ctx.runner.createJob({
      instanceId: null,
      kind: 'restart',
      actor: 'operator',
    });
    await harness.core.ctx.jobs.update(restart.id, { state: 'running' });
    const refused = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/jobs/${restart.id}/cancel`,
      headers: sessionHeaders(sessionToken),
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<ErrorBody>().error.code).toBe('not-cancellable');
  });

  it('POST /jobs/{id}/cancel aborts a running install, which ends cancelled', async () => {
    harness.runtime.setStartDelay(10_000_000);
    const { jobId } = await createFake();
    await harness.elapse(10);
    expect((await harness.core.ctx.jobs.get(jobId))?.state).toBe('running');

    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/jobs/${jobId}/cancel`,
      headers: sessionHeaders(sessionToken),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json<JobCancelResponse>().job.state).toBe('running');
    await harness.drive();
    const detail = await harness.app.inject({
      method: 'GET',
      url: `/api/v1/jobs/${jobId}`,
      headers: sessionHeaders(sessionToken),
    });
    expect(detail.json<JobDetailResponse>().job.state).toBe('cancelled');
  });
});
