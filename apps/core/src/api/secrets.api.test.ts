import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  JobListResponse,
  TokenCreatedResponse,
} from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders, tokenHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';

const SEEDED_SECRET = 'seed-secret-9f3a2b7c';

describe('secrets in API responses', () => {
  let harness: ApiHarness;
  let sessionToken: string;

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
  });

  afterEach(async () => {
    await harness.close();
  });

  async function createFake(secrets: Record<string, string> = { adminPassword: SEEDED_SECRET }) {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: { name: 'fake-one', adapterId: 'fake-game', secrets },
    });
    expect(response.statusCode).toBe(201);
    return response.json<CreateInstanceResponse>();
  }

  it('reveal with a session returns the value and records secret.revealed; a read token gets 403', async () => {
    const { jobId } = await createFake({ adminPassword: SEEDED_SECRET });

    const revealed = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/secrets/adminPassword/reveal',
      headers: sessionHeaders(sessionToken),
    });
    expect(revealed.statusCode).toBe(200);
    expect(revealed.headers['cache-control']).toContain('no-store');
    expect(revealed.json<{ value: string }>()).toEqual({ value: SEEDED_SECRET });
    expect(revealed.body).toContain(SEEDED_SECRET);

    const rows = await harness.activityRows();
    expect(rows[0]).toMatchObject({
      actor: 'operator',
      action: 'secret.revealed',
      instanceId: 'fake-one',
      result: 'ok',
      details: { key: 'adminPassword' },
    });
    expect(JSON.stringify(rows)).not.toContain(SEEDED_SECRET);

    const tokenResponse = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: sessionHeaders(sessionToken),
      payload: { name: 'agent', scope: 'read' },
    });
    expect(tokenResponse.statusCode).toBe(201);
    expect(tokenResponse.headers['cache-control']).toContain('no-store');
    const { token } = tokenResponse.json<TokenCreatedResponse>();

    const denied = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/secrets/adminPassword/reveal',
      headers: tokenHeaders(token),
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json<ErrorBody>().error.code).toBe('forbidden');

    const detail = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/fake-one',
      headers: tokenHeaders(token),
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json<InstanceDetailResponse>().instance.secretKeys).toEqual([
      { key: 'adminPassword', env: 'FAKE_ADMIN_PASSWORD' },
    ]);
    expect(detail.body).not.toContain(SEEDED_SECRET);

    const job = await harness.app.inject({
      method: 'GET',
      url: `/api/v1/jobs/${jobId}`,
      headers: tokenHeaders(token),
    });
    expect(job.statusCode).toBe(200);
  });

  it('no seeded secret value appears in any GET response body after create, install, start and job list', async () => {
    const { jobId } = await createFake();
    await harness.drive();

    const started = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/start',
      headers: sessionHeaders(sessionToken),
    });
    expect(started.statusCode).toBe(200);
    await harness.drive();

    const jobs = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/jobs',
      headers: sessionHeaders(sessionToken),
    });
    expect(jobs.statusCode).toBe(200);
    const jobIds = jobs.json<JobListResponse>().jobs.map((job) => job.id);
    expect(jobIds).toContain(jobId);

    const urls = [
      '/api/v1/health',
      '/api/v1/setup',
      '/api/v1/auth/me',
      '/api/v1/tokens',
      '/api/v1/adapters',
      '/api/v1/adapters/fake-game',
      '/api/v1/instances',
      '/api/v1/instances/fake-one',
      '/api/v1/jobs',
      ...jobIds.map((id) => `/api/v1/jobs/${id}`),
      '/api/v1/activity',
    ];
    for (const url of urls) {
      const response = await harness.app.inject({
        method: 'GET',
        url,
        headers: sessionHeaders(sessionToken),
      });
      expect(response.statusCode, url).toBe(200);
      expect(response.body, url).not.toContain(SEEDED_SECRET);
    }
  });
});
