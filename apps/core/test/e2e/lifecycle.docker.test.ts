// REQ-LC-004: create (startAfterInstall) → running; console save; stop → stopped with clean exit and no warning.
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  InstanceResponse,
  JobDetailResponse,
  JobListResponse,
} from '@gamewarden/contracts';

import { cleanupAll, startCore, until, type CoreProcess } from '../helpers/core-process.ts';
import { openStream, type SseReader } from '../sse-client.ts';

describe('lifecycle against real Docker', { timeout: 90_000 }, () => {
  let core: CoreProcess | undefined;
  const readers: SseReader[] = [];

  afterEach(async () => {
    for (const reader of readers.splice(0)) reader.close();
    const current = core;
    core = undefined;
    if (current) await cleanupAll([current]);
  }, 30_000);

  it('creates with startAfterInstall → running, saves through the console, and stops cleanly', async () => {
    core = await startCore();
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'life-one',
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const id = created.instance.id;
    expect(created.instance.image).toBe('gamewarden-fake-game:test');

    const running = await until(
      'the instance to be running',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );
    expect(running.desired).toBe('running');

    const reader = await openStream(`${core.baseUrl}/api/v1/instances/${id}/console`, { cookie: core.cookie });
    readers.push(reader);
    await reader.waitFor((frame) => frame.event === 'state', 10_000);

    await core.post<void>(`/api/v1/instances/${id}/console`, { line: 'save' });
    await reader.waitFor((frame) => {
      const text = frame.event === 'line' ? (frame.data as { text?: unknown }).text : undefined;
      return typeof text === 'string' && text.includes("Saving world 'world' (command)");
    }, 10_000);

    await core.post<InstanceResponse>(`/api/v1/instances/${id}/actions/stop`);
    const stopped = await until(
      'the instance to be stopped',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'stopped' && instance.activeJob === null ? instance : undefined;
      },
      30_000,
    );
    expect(stopped.desired).toBe('stopped');
    expect(stopped.crash.lastExitCode).toBe(0);

    const jobs = await core.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`);
    const stopJob = jobs.jobs.find((job) => job.kind === 'stop');
    expect(stopJob).toBeDefined();
    if (!stopJob) throw new Error('the stop job is missing');
    expect(stopJob.state).toBe('succeeded');
    const detail = await core.get<JobDetailResponse>(`/api/v1/jobs/${stopJob.id}`);
    const log = detail.log.map((entry) => entry.line).join('\n');
    expect(log).toContain('exit code 0');
    expect(log).not.toContain('may not be saved');
  });
});
