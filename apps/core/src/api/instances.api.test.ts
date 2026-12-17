import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  InstanceListResponse,
  InstanceResponse,
  JobIdResponse,
} from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';

describe('instances API', () => {
  let harness: ApiHarness;
  let sessionToken: string;

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
  });

  afterEach(async () => {
    await harness.close();
  });

  async function create(body: Record<string, unknown>) {
    return harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: body,
    });
  }

  it('create → 201; GET /instances shows installing with the active job without calling Docker, then stopped after install', async () => {
    const created = await create({ name: 'fake-one', adapterId: 'fake-game' });
    expect(created.statusCode).toBe(201);
    const body = created.json<CreateInstanceResponse>();
    expect(body.jobId).toEqual(expect.any(String));
    expect(body.instance).toMatchObject({
      id: 'fake-one',
      state: 'installing',
      activeJob: { id: body.jobId, kind: 'install' },
      connectAddress: 'play.example:27900',
    });

    harness.runtime.calls.length = 0;
    const list = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
    });
    expect(list.statusCode).toBe(200);
    const listed = list.json<InstanceListResponse>();
    expect(listed.instances).toHaveLength(1);
    expect(listed.instances[0]).toMatchObject({
      id: 'fake-one',
      name: 'fake-one',
      adapterId: 'fake-game',
      adapterName: 'Fake game',
      state: 'installing',
      desired: 'stopped',
      flags: [],
      activeJob: { id: body.jobId, kind: 'install' },
      ports: [{ name: 'game', host: 27900, container: 27900, protocol: 'udp' }],
      image: 'ghcr.io/vinh466/gamewarden/fake-game:0.1.0',
    });
    expect(harness.runtime.calls).toEqual([]);

    await harness.drive();
    const after = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
    });
    expect(after.json<InstanceListResponse>().instances[0]).toMatchObject({
      id: 'fake-one',
      state: 'stopped',
      activeJob: null,
    });
  });

  it('start answers 200 with the instance and stop during an install answers 409 busy with the job id', async () => {
    const created = await create({ name: 'fake-one', adapterId: 'fake-game' });
    const { jobId } = created.json<CreateInstanceResponse>();

    const busy = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/stop',
      headers: sessionHeaders(sessionToken),
    });
    expect(busy.statusCode).toBe(409);
    const busyBody = busy.json<ErrorBody>();
    expect(busyBody.error.code).toBe('busy');
    expect(busyBody.error.details).toMatchObject({ jobId });

    await harness.drive();
    const started = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/start',
      headers: sessionHeaders(sessionToken),
    });
    expect(started.statusCode).toBe(200);
    expect(started.json<InstanceResponse>().instance).toMatchObject({
      id: 'fake-one',
      desired: 'running',
    });
    await harness.drive();
    const detail = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
    });
    expect(detail.json<InstanceDetailResponse>().instance).toMatchObject({
      id: 'fake-one',
      desired: 'running',
      state: 'running',
    });

    const stopped = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/stop',
      headers: sessionHeaders(sessionToken),
    });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.json<InstanceResponse>().instance).toMatchObject({
      id: 'fake-one',
      desired: 'stopped',
    });
  });

  it('PATCH saves settings and memoryLimit and the detail reports every documented field', async () => {
    const created = await create({
      name: 'fake-one',
      adapterId: 'fake-game',
      secrets: { adminPassword: 'seed-detail-secret' },
      memoryLimit: '2g',
    });
    expect(created.statusCode).toBe(201);
    await harness.drive();

    const patched = await harness.app.inject({
      method: 'PATCH',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: { settings: { world: 'second-world' }, memoryLimit: '3g' },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json<InstanceResponse>().instance).toMatchObject({
      id: 'fake-one',
      state: 'stopped',
    });
    await harness.core.ctx.secrets.set('fake-one', 'legacyKey', 'legacy-secret-value');

    harness.runtime.calls.length = 0;
    const detail = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
    });
    expect(detail.statusCode).toBe(200);
    const body = detail.json<InstanceDetailResponse>().instance;
    expect(body).toMatchObject({
      id: 'fake-one',
      settings: { world: 'second-world', readyDelay: 2, saveDelay: 0, tick: 10 },
      secretKeys: [
        { key: 'adminPassword', env: 'FAKE_ADMIN_PASSWORD' },
        { key: 'legacyKey', env: null },
      ],
      crash: { count: 0, nextRestartAt: null, lastExitCode: 0 },
      faultedReason: null,
      buildId: null,
      memoryLimit: '3g',
      autoStopAt: null,
      imageUpdateAvailable: false,
      console: { stdin: true },
    });
    expect(typeof body.crash.lastExitAt).toBe('string');
    expect(typeof body.installedAt).toBe('string');
    expect(harness.runtime.calls).toEqual([]);
    expect(detail.body).not.toContain('seed-detail-secret');
    expect(detail.body).not.toContain('legacy-secret-value');
  });

  it('rejects unknown request body keys with 400 invalid naming the key and rejects an empty PATCH', async () => {
    const created = await create({
      name: 'fake-unknown',
      adapterId: 'fake-game',
      unexpectedKey: true,
    });
    expect(created.statusCode).toBe(400);
    const createdError = created.json<{
      error: { code: string; details?: { issues: Array<{ path: string; message: string }> } };
    }>().error;
    expect(createdError.code).toBe('invalid');
    expect(createdError.details?.issues.some((issue) => issue.path === 'unexpectedKey')).toBe(true);

    const ignored = await create({ name: 'fake-one', adapterId: 'fake-game' });
    expect(ignored.statusCode).toBe(201);
    await harness.drive();

    const unknownPatch = await harness.app.inject({
      method: 'PATCH',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: { bogus: 'value' },
    });
    expect(unknownPatch.statusCode).toBe(400);
    const unknownError = unknownPatch.json<{
      error: { code: string; details?: { issues: Array<{ path: string; message: string }> } };
    }>().error;
    expect(unknownError.code).toBe('invalid');
    expect(unknownError.details?.issues.some((issue) => issue.path === 'bogus')).toBe(true);

    const emptyPatch = await harness.app.inject({
      method: 'PATCH',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);
    const emptyError = emptyPatch.json<{
      error: { code: string; details?: { issues: Array<{ path: string; message: string }> } };
    }>().error;
    expect(emptyError.code).toBe('invalid');
    expect(emptyError.details?.issues.some((issue) => issue.message === 'nothing to change')).toBe(true);
  });

  it('PATCH and restart with an unloaded adapter answer 409 adapter-missing', async () => {
    await create({ name: 'fake-one', adapterId: 'fake-game' });
    await harness.drive();
    const started = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/start',
      headers: sessionHeaders(sessionToken),
    });
    expect(started.statusCode).toBe(200);
    await harness.drive();
    await harness.core.ctx.instances.update('fake-one', { adapterId: 'gone-game' });

    const patch = await harness.app.inject({
      method: 'PATCH',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: { memoryLimit: '2g' },
    });
    expect(patch.statusCode).toBe(409);
    expect(patch.json<ErrorBody>().error).toMatchObject({
      code: 'adapter-missing',
      message: 'adapter gone-game is not loaded',
    });

    const restart = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/restart',
      headers: sessionHeaders(sessionToken),
    });
    expect(restart.statusCode).toBe(409);
    expect(restart.json<ErrorBody>().error).toMatchObject({
      code: 'adapter-missing',
      message: 'adapter gone-game is not loaded',
    });
  });

  it('treats an empty JSON body as no body on stop but rejects it on create, and malformed JSON stays invalid', async () => {
    await create({ name: 'fake-one', adapterId: 'fake-game' });
    await harness.drive();

    const stopped = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/stop',
      headers: { ...sessionHeaders(sessionToken), 'content-type': 'application/json' },
    });
    expect(stopped.statusCode).toBe(200);

    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: { ...sessionHeaders(sessionToken), 'content-type': 'application/json' },
    });
    expect(created.statusCode).toBe(400);
    const createdError = created.json<{
      error: { code: string; details?: { issues: Array<{ path: string; message: string }> } };
    }>().error;
    expect(createdError.code).toBe('invalid');
    expect(createdError.details?.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['name', 'adapterId']),
    );

    const malformed = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: { ...sessionHeaders(sessionToken), 'content-type': 'application/json' },
      payload: '{"name":',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json<ErrorBody>().error.code).toBe('invalid');
  });

  it('DELETE with purge and a wrong confirmName answers 400 confirm-name', async () => {
    await create({ name: 'fake-one', adapterId: 'fake-game' });
    await harness.drive();

    const refused = await harness.app.inject({
      method: 'DELETE',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: { purge: true, confirmName: 'wrong' },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<ErrorBody>().error.code).toBe('confirm-name');

    const still = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
    });
    expect(still.statusCode).toBe(200);
  });

  it('DELETE with purge refuses 409 adapter-missing before queueing when the adapter is not loaded', async () => {
    await create({ name: 'fake-one', adapterId: 'fake-game' });
    await harness.drive();
    await harness.core.ctx.instances.update('fake-one', { adapterId: 'gone-game' });

    const refused = await harness.app.inject({
      method: 'DELETE',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: { purge: true, confirmName: 'fake-one' },
    });
    expect(refused.statusCode).toBe(409);
    const body = refused.json<ErrorBody>();
    expect(body.error.code).toBe('adapter-missing');
    expect(body.error.message).toBe('adapter gone-game is not loaded; load it or delete without purge');
    const jobs = await harness.core.ctx.jobs.list({ instanceId: 'fake-one' });
    expect(jobs.some((job) => job.kind === 'delete')).toBe(false);
    expect(await harness.core.ctx.instances.get('fake-one')).toBeDefined();

    const withoutPurge = await harness.app.inject({
      method: 'DELETE',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
      payload: { purge: false },
    });
    expect(withoutPurge.statusCode).toBe(202);
    const { jobId } = withoutPurge.json<JobIdResponse>();
    await harness.drive();
    expect((await harness.core.ctx.jobs.get(jobId))?.state).toBe('succeeded');
    const gone = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/fake-one',
      headers: sessionHeaders(sessionToken),
    });
    expect(gone.statusCode).toBe(404);
  });
});
