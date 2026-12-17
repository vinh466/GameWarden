// REQ-LC-006: start then stop clicked in quick succession leaves the instance in the last state asked for.
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  InstanceResponse,
  JobDetailResponse,
  JobListResponse,
} from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, sleep, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('quick clicks against real Docker', { timeout: 90_000 }, () => {
  let core: CoreProcess | undefined;

  afterEach(async () => {
    const current = core;
    core = undefined;
    if (current) await cleanupAll([current]);
  }, 30_000);

  it('start then stop in quick succession → stopped and the container stays not running', async () => {
    core = await startCore();
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'quick-one',
      adapterId: 'fake-game',
    });
    const id = created.instance.id;
    await until(
      'the install job to succeed',
      async () => {
        const { job } = await core!.get<JobDetailResponse>(`/api/v1/jobs/${created.jobId}`);
        return job.state === 'succeeded' ? job : undefined;
      },
      30_000,
    );
    await until(
      'the installed instance to be stopped',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'stopped' && instance.activeJob === null && instance.installedAt !== null
          ? instance
          : undefined;
      },
      10_000,
    );

    // Last state wins: start then stop back to back leaves the instance stopped.
    // The coalescing of queued converges itself is covered by apps/core/src/app/jobs.test.ts (REQ-LC-006).
    await core.post<InstanceResponse>(`/api/v1/instances/${id}/actions/start`);
    await core.post<InstanceResponse>(`/api/v1/instances/${id}/actions/stop`);

    let quietSince: number | undefined;
    const quiet = await until(
      'no job queued or running and the instance stopped',
      async () => {
        const [{ instance }, jobs] = await Promise.all([
          core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`),
          core!.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`),
        ]);
        const active = jobs.jobs.some((job) => job.state === 'queued' || job.state === 'running');
        const stopped = instance.state === 'stopped' && instance.desired === 'stopped' && instance.activeJob === null;
        if (!stopped || active) {
          quietSince = undefined;
          return undefined;
        }
        quietSince ??= Date.now();
        return Date.now() - quietSince >= 500 ? { instance, jobs } : undefined;
      },
      30_000,
      100,
    );
    expect(quiet.instance.state).toBe('stopped');
    expect(quiet.jobs.jobs.filter((job) => job.state === 'queued' || job.state === 'running')).toEqual([]);

    const containerName = `gw-${core.coreId}-${id}`;
    const observeUntil = Date.now() + 5000;
    for (;;) {
      const inspect = await docker.inspectContainer(containerName);
      expect(inspect.State.Running).toBe(false);
      if (Date.now() >= observeUntil) break;
      await sleep(250);
    }
    const { instance } = await core.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
    expect(instance.state).toBe('stopped');
  });
});
