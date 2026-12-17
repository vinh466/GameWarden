import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CreateInstanceResponse,
  DebugConfigResponse,
  DebugDoctorResponse,
  DebugLogsResponse,
  DebugQueuesResponse,
  DebugReconcileResponse,
  DebugRuntimeResponse,
  TokenCreatedResponse,
} from '@gamewarden/contracts';

import { registerSecret } from '../shared/redact.ts';
import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders, tokenHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';

const SECRET = 'debug-api-secret-7b1e';

describe('debug API', () => {
  let harness: ApiHarness;
  let sessionToken: string;

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
  });

  afterEach(async () => {
    await harness.close();
  });

  async function createFake(name = 'fake-one'): Promise<CreateInstanceResponse> {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: { name, adapterId: 'fake-game', secrets: { adminPassword: SECRET } },
    });
    expect(response.statusCode).toBe(201);
    return response.json<CreateInstanceResponse>();
  }

  async function createRunningFake(): Promise<CreateInstanceResponse> {
    const created = await createFake();
    await harness.drive();
    const started = await harness.app.inject({
      method: 'POST',
      url: `/api/v1/instances/${created.instance.id}/actions/start`,
      headers: sessionHeaders(sessionToken),
    });
    expect(started.statusCode).toBe(200);
    await harness.drive();
    return created;
  }

  async function get<T>(url: string, headers: Record<string, string> = sessionHeaders(sessionToken)) {
    const response = await harness.app.inject({ method: 'GET', url, headers });
    expect(response.statusCode, url).toBe(200);
    return response.json<T>();
  }

  it('returns the shape of every debug endpoint and lets a read token read them all', async () => {
    const created = await createRunningFake();
    const id = created.instance.id;
    harness.logRing.push({ level: 30, time: 1, msg: 'ring line', instanceId: id });

    const reconcile = await get<DebugReconcileResponse>('/api/v1/debug/reconcile');
    expect(Array.isArray(reconcile)).toBe(true);
    const entry = reconcile.find((row) => row.id === id);
    expect(entry).toBeDefined();
    if (!entry) throw new Error('debug/reconcile did not include the instance');
    expect(entry.id).toBe(id);
    expect(entry.desired).toBe('running');
    expect(entry.state).toBe('running');
    expect(entry.flags).toEqual([]);
    expect(entry.container?.status).toBe('running');
    expect(entry.container?.health).toBe('healthy');
    expect(typeof entry.container?.startedAt).toBe('string');
    expect(entry.container?.finishedAt === null || typeof entry.container?.finishedAt === 'string').toBe(true);
    expect(entry.container?.exitCode).toBeNull();
    expect(typeof entry.crash.count).toBe('number');
    expect(entry.crash.nextRestartAt).toBeNull();
    expect(entry.lastPlan).not.toBeNull();
    expect(typeof entry.lastPlan?.action.kind).toBe('string');
    expect(typeof entry.lastPlan?.at).toBe('string');
    expect(entry.nextRestartAt).toBeNull();

    const queues = await get<DebugQueuesResponse>('/api/v1/debug/queues');
    expect(Array.isArray(queues)).toBe(true);

    const runtime = await get<DebugRuntimeResponse>(`/api/v1/debug/runtime/${id}`);
    const config = runtime.Config as { Env?: unknown };
    expect(runtime).toHaveProperty('State');
    expect(runtime).toHaveProperty('Config');
    // FakeRuntime.inspect masks Env (and has no real spec-hash label) itself; the real guard is in
    // client.test.ts and test/e2e/debug.docker.test.ts.
    expect(config.Env).toEqual(expect.arrayContaining(['FAKE_WORLD=••••', 'FAKE_ADMIN_PASSWORD=••••']));
    expect(JSON.stringify(runtime)).not.toContain(SECRET);
    expect(JSON.stringify(runtime)).not.toContain('FAKE_WORLD=world');

    const debugConfig = await get<DebugConfigResponse>('/api/v1/debug/config');
    expect(debugConfig.config.coreId).toBe(harness.config.coreId);
    expect(debugConfig.config.version).toBe(harness.config.version);
    expect(debugConfig.config).toMatchObject({
      dataDir: harness.config.dataDir,
      bind: harness.config.bind,
      port: harness.config.port,
      allow: harness.config.allow,
      publicHost: harness.config.publicHost,
      gameBind: harness.config.gameBind,
      timeZone: harness.config.timeZone,
      defaultMemoryLimit: harness.config.defaultMemoryLimit,
      autoStopHours: harness.config.autoStopHours,
      logLevel: harness.config.logLevel,
      dockerSocket: harness.config.dockerSocket,
      adaptersDir: harness.config.adaptersDir,
      revision: harness.config.revision,
    });
    expect(debugConfig.adapters).toContainEqual({
      id: 'fake-game',
      name: 'Fake game',
      supportLevel: 'L1',
      source: 'builtin',
      valid: true,
      errors: [],
    });

    const doctor = await get<DebugDoctorResponse>('/api/v1/debug/doctor');
    expect(doctor).toEqual([{ id: 'docker-api', status: 'ok', detail: 'test' }]);

    const logs = await get<DebugLogsResponse>('/api/v1/debug/logs');
    expect(logs).toEqual([{ level: 30, time: 1, msg: 'ring line', instanceId: id }]);

    const tokenResponse = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: sessionHeaders(sessionToken),
      payload: { name: 'agent', scope: 'read' },
    });
    expect(tokenResponse.statusCode).toBe(201);
    const { token } = tokenResponse.json<TokenCreatedResponse>();
    for (const url of [
      '/api/v1/debug/reconcile',
      '/api/v1/debug/queues',
      `/api/v1/debug/runtime/${id}`,
      '/api/v1/debug/config',
      '/api/v1/debug/doctor',
      '/api/v1/debug/logs',
    ]) {
      const response = await harness.app.inject({ method: 'GET', url, headers: tokenHeaders(token) });
      expect(response.statusCode, url).toBe(200);
    }

    const missing = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/debug/runtime/nope',
      headers: sessionHeaders(sessionToken),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorBody>().error.code).toBe('not-found');

    await harness.runtime.remove(id, { volumes: false, volumeNames: [] });
    const noContainer = await harness.app.inject({
      method: 'GET',
      url: `/api/v1/debug/runtime/${id}`,
      headers: sessionHeaders(sessionToken),
    });
    expect(noContainer.statusCode).toBe(404);
    expect(noContainer.json<ErrorBody>().error.code).toBe('not-found');
  });

  it('requires authentication on every debug endpoint', async () => {
    for (const url of [
      '/api/v1/debug/reconcile',
      '/api/v1/debug/queues',
      '/api/v1/debug/runtime/fake-one',
      '/api/v1/debug/config',
      '/api/v1/debug/doctor',
      '/api/v1/debug/logs',
    ]) {
      const response = await harness.app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(401);
      expect(response.json<ErrorBody>().error.code).toBe('unauthenticated');
    }
  });

  it('debug/queues returns the running and waiting items of an instance queue', async () => {
    harness.runtime.setStartDelay(30_000);
    const created = await createFake('queued-one');
    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/debug/queues',
      headers: sessionHeaders(sessionToken),
    });
    expect(response.statusCode).toBe(200);
    const queues = response.json<DebugQueuesResponse>();
    const snapshot = queues.find((entry) => entry.instanceId === created.instance.id);
    expect(snapshot).toBeDefined();
    if (!snapshot) throw new Error('debug/queues did not include the instance');
    expect(snapshot.running?.type).toBe('job');
    if (snapshot.running?.type === 'job') expect(snapshot.running.kind).toBe('install');
    expect(Array.isArray(snapshot.waiting)).toBe(true);
    await harness.drive();
  });

  it('debug/logs filters by ids and minimum level, applies the default limit and validates the query', async () => {
    harness.logRing.push({ level: 20, time: 1, msg: 'debug', instanceId: 'one', jobId: 'job-a' });
    harness.logRing.push({ level: 30, time: 2, msg: 'info', instanceId: 'one', jobId: 'job-b' });
    harness.logRing.push({ level: 40, time: 3, msg: 'warn', instanceId: 'one', jobId: 'job-a' });
    harness.logRing.push({ level: 50, time: 4, msg: 'error', instanceId: 'two', jobId: 'job-a' });
    harness.logRing.push({ level: 60, time: 5, msg: 'fatal', instanceId: 'two', jobId: 'job-b' });

    const messages = async (query: string): Promise<string[]> =>
      (await get<DebugLogsResponse>(`/api/v1/debug/logs${query}`)).map((entry) => String(entry.msg));

    expect(await messages('')).toEqual(['debug', 'info', 'warn', 'error', 'fatal']);
    expect(await messages('?instanceId=one')).toEqual(['debug', 'info', 'warn']);
    expect(await messages('?jobId=job-a')).toEqual(['debug', 'warn', 'error']);
    expect(await messages('?level=warn')).toEqual(['warn', 'error', 'fatal']);
    expect(await messages('?level=trace')).toEqual(['debug', 'info', 'warn', 'error', 'fatal']);
    expect(await messages('?level=fatal')).toEqual(['fatal']);
    expect(await messages('?limit=2')).toEqual(['error', 'fatal']);
    expect(await messages('?instanceId=one&level=warn&limit=1')).toEqual(['warn']);

    for (let index = 0; index < 205; index += 1) {
      harness.logRing.push({ level: 30, time: 100 + index, msg: `bulk-${index}`, instanceId: 'bulk' });
    }
    const bulk = await get<DebugLogsResponse>('/api/v1/debug/logs?instanceId=bulk');
    expect(bulk).toHaveLength(200);
    expect(bulk[0]?.msg).toBe('bulk-5');
    expect(bulk[199]?.msg).toBe('bulk-204');
    expect(await messages('?instanceId=bulk&limit=2000')).toHaveLength(205);

    for (const query of ['?level=verbose', '?limit=0', '?limit=2001', '?limit=NaN', '?limit=abc']) {
      const response = await harness.app.inject({
        method: 'GET',
        url: `/api/v1/debug/logs${query}`,
        headers: sessionHeaders(sessionToken),
      });
      expect(response.statusCode, query).toBe(400);
      expect(response.json<ErrorBody>().error.code).toBe('invalid');
    }
  });

  it('debug/reconcile answers 200 with a redacted runtimeError on Docker failure; debug/runtime answers 503', async () => {
    const created = await createFake();
    const id = created.instance.id;
    await harness.drive();
    const errorSecret = 'runtime-error-secret-4c2f';
    registerSecret(errorSecret);

    const listSpy = vi
      .spyOn(harness.runtime, 'list')
      .mockRejectedValueOnce(new Error(`docker list failed: ${errorSecret}`));
    const reconcileResponse = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/debug/reconcile',
      headers: sessionHeaders(sessionToken),
    });
    listSpy.mockRestore();
    expect(reconcileResponse.statusCode).toBe(200);
    const row = reconcileResponse.json<DebugReconcileResponse>().find((entry) => entry.id === id);
    expect(row).toMatchObject({ id, container: null });
    expect(row?.runtimeError).toContain('••••');
    expect(row?.runtimeError).not.toContain(errorSecret);

    const inspectSpy = vi
      .spyOn(harness.runtime, 'inspect')
      .mockRejectedValueOnce(new Error(`docker inspect failed: ${errorSecret}`));
    const runtimeResponse = await harness.app.inject({
      method: 'GET',
      url: `/api/v1/debug/runtime/${id}`,
      headers: sessionHeaders(sessionToken),
    });
    inspectSpy.mockRestore();
    expect(runtimeResponse.statusCode).toBe(503);
    const error = runtimeResponse.json<ErrorBody>().error;
    expect(error.code).toBe('runtime-unavailable');
    expect(error.message).toContain('••••');
    expect(error.message).not.toContain(errorSecret);
  });

  it('bounds a hanging Docker read with a 5 s timeout', async () => {
    const created = await createFake();
    const id = created.instance.id;
    await harness.drive();

    const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
    const listSpy = vi.spyOn(harness.runtime, 'list').mockImplementation(() => new Promise(() => undefined));
    const pendingReconcile = harness.app.inject({
      method: 'GET',
      url: '/api/v1/debug/reconcile',
      headers: sessionHeaders(sessionToken),
    });
    for (let attempt = 0; attempt < 100 && listSpy.mock.calls.length === 0; attempt += 1) await tick();
    expect(listSpy).toHaveBeenCalled();
    harness.clock.advance(5_000);
    const reconcileResponse = await pendingReconcile;
    listSpy.mockRestore();
    expect(reconcileResponse.statusCode).toBe(200);
    const row = reconcileResponse.json<DebugReconcileResponse>().find((entry) => entry.id === id);
    expect(row).toMatchObject({ container: null, runtimeError: 'Docker did not answer in 5 s' });

    const inspectSpy = vi.spyOn(harness.runtime, 'inspect').mockImplementation(() => new Promise(() => undefined));
    const pendingRuntime = harness.app.inject({
      method: 'GET',
      url: `/api/v1/debug/runtime/${id}`,
      headers: sessionHeaders(sessionToken),
    });
    for (let attempt = 0; attempt < 100 && inspectSpy.mock.calls.length === 0; attempt += 1) await tick();
    expect(inspectSpy).toHaveBeenCalled();
    harness.clock.advance(5_000);
    const runtimeResponse = await pendingRuntime;
    inspectSpy.mockRestore();
    expect(runtimeResponse.statusCode).toBe(503);
    expect(runtimeResponse.json<ErrorBody>().error).toMatchObject({
      code: 'runtime-unavailable',
      message: 'Docker did not answer in 5 s',
    });
  });
});
