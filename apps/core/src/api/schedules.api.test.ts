import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobIdResponse, ScheduleListResponse, ScheduleResponse } from '@gamewarden/contracts';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';
import { nextRestartTime, nextUpdateCheckTime } from '../app/scheduler.ts';

describe('schedules API', () => {
  let harness: ApiHarness;
  let sessionToken: string;

  beforeEach(async () => {
    harness = await createApiHarness({ env: { GW_TIME_ZONE: 'Asia/Ho_Chi_Minh' } });
    ({ sessionToken } = await setupOperator(harness));
  });

  afterEach(async () => {
    await harness.close();
  });

  async function createFake(): Promise<void> {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: { name: 'plain-one', adapterId: 'fake-game', startAfterInstall: true },
    });
    expect(response.statusCode).toBe(201);
    await harness.drive();
  }

  it('GET returns both kinds; PUT saves restart and update-check schedules and validates time zone', async () => {
    await createFake();
    const listed = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/plain-one/schedules',
      headers: sessionHeaders(sessionToken),
    });
    expect(listed.statusCode).toBe(200);
    const initial = listed.json<ScheduleListResponse>().schedules;
    expect(initial.map((schedule) => schedule.kind)).toEqual(['restart', 'update-check']);
    expect(initial[0]).toMatchObject({ enabled: false, timeZone: 'Asia/Ho_Chi_Minh', nextRunAt: null });

    const invalidZone = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/restart',
      headers: sessionHeaders(sessionToken),
      payload: { enabled: true, timeOfDay: '05:00', timeZone: 'Mars/Olympus' },
    });
    expect(invalidZone.statusCode).toBe(400);
    const invalidError = invalidZone.json<ErrorBody>().error;
    expect(invalidError.code).toBe('invalid');
    expect(invalidError.details).toMatchObject({ issues: [{ path: 'timeZone' }] });

    const now = harness.clock.now();
    const savedRestart = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/restart',
      headers: sessionHeaders(sessionToken),
      payload: { enabled: true, timeOfDay: '05:00', timeZone: 'Asia/Ho_Chi_Minh' },
    });
    expect(savedRestart.statusCode).toBe(200);
    const restart = savedRestart.json<ScheduleResponse>().schedule;
    expect(restart).toMatchObject({
      kind: 'restart',
      enabled: true,
      timeOfDay: '05:00',
      timeZone: 'Asia/Ho_Chi_Minh',
    });
    expect(restart.nextRunAt).toBe(nextRestartTime('05:00', 'Asia/Ho_Chi_Minh', now).toISOString());
    expect((await harness.core.ctx.schedules.get('plain-one', 'restart'))?.timeZone).toBe('Asia/Ho_Chi_Minh');

    const base = harness.core.ctx.adapters.get('fake-game');
    if (!base) throw new Error('fake-game adapter missing');
    const entries: Array<[string, AdapterManifest]> = [...harness.core.ctx.adapters];
    entries.push(['fake-game', { ...base, commands: { updateCheck: ['gw-update-check'] } }]);
    harness.core.ctx.adapters = new Map(entries);

    const savedCheck = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/update-check',
      headers: sessionHeaders(sessionToken),
      payload: { enabled: true, intervalMinutes: 30 },
    });
    expect(savedCheck.statusCode).toBe(200);
    expect(savedCheck.json<ScheduleResponse>().schedule).toMatchObject({
      kind: 'update-check',
      enabled: true,
      intervalMinutes: 30,
      nextRunAt: nextUpdateCheckTime(30, now).toISOString(),
    });

    const badInterval = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/update-check',
      headers: sessionHeaders(sessionToken),
      payload: { enabled: true, intervalMinutes: 5 },
    });
    expect(badInterval.statusCode).toBe(400);
    expect(badInterval.json<ErrorBody>().error.code).toBe('invalid');

    const disabled = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/restart',
      headers: sessionHeaders(sessionToken),
      payload: { enabled: false, timeOfDay: '05:00', timeZone: 'Asia/Ho_Chi_Minh' },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json<ScheduleResponse>().schedule.nextRunAt).toBeNull();
  });

  it('requires a session for PUT and answers 404 for an unknown instance', async () => {
    const noSession = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/restart',
      payload: { enabled: true, timeOfDay: '05:00', timeZone: 'UTC' },
    });
    expect(noSession.statusCode).toBe(401);

    const missing = await harness.app.inject({
      method: 'GET',
      url: '/api/v1/instances/nope/schedules',
      headers: sessionHeaders(sessionToken),
    });
    expect(missing.statusCode).toBe(404);
  });

  it('POST /instances/{id}/actions/update-check answers 202 with a job id and runs the check', async () => {
    await createFake();
    const base = harness.core.ctx.adapters.get('fake-game');
    if (!base) throw new Error('fake-game adapter missing');
    const entries: Array<[string, AdapterManifest]> = [...harness.core.ctx.adapters];
    entries.push(['fake-game', { ...base, commands: { updateCheck: ['gw-update-check'] } }]);
    harness.core.ctx.adapters = new Map(entries);
    harness.runtime.execResult('plain-one', ['gw-update-check'], {
      exitCode: 0,
      stdout: '{"installed":"1","available":"1"}\n',
      stderr: '',
    });
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/plain-one/actions/update-check',
      headers: sessionHeaders(sessionToken),
    });
    expect(response.statusCode).toBe(202);
    const { jobId } = response.json<JobIdResponse>();
    expect(jobId).toEqual(expect.any(String));
    await harness.drive();
    expect(await harness.core.ctx.jobs.get(jobId)).toMatchObject({ kind: 'update-check', state: 'succeeded' });
  });

  it('POST and PUT update-check are refused with 400 invalid when the adapter has no update-check command', async () => {
    const base = harness.core.ctx.adapters.get('fake-game');
    if (!base) throw new Error('fake-game adapter missing');
    const entries: Array<[string, AdapterManifest]> = [...harness.core.ctx.adapters];
    entries.push(['fake-game', { ...base, commands: undefined }]);
    harness.core.ctx.adapters = new Map(entries);
    await createFake();
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/plain-one/actions/update-check',
      headers: sessionHeaders(sessionToken),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.code).toBe('invalid');

    const put = await harness.app.inject({
      method: 'PUT',
      url: '/api/v1/instances/plain-one/schedules/update-check',
      headers: sessionHeaders(sessionToken),
      payload: { enabled: true, intervalMinutes: 30 },
    });
    expect(put.statusCode).toBe(400);
    const error = put.json<ErrorBody>().error;
    expect(error.code).toBe('invalid');
    expect(error.details).toMatchObject({ issues: [{ path: 'kind' }] });
  });
});
