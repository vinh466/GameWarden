// REQ-LC-008: game servers keep running while Core restarts; Core re-attaches when it comes back.
import { afterEach, describe, expect, it } from 'vitest';
import type { CreateInstanceResponse, InstanceDetailResponse, JobListResponse } from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, sleep, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('Core restart against real Docker', { timeout: 90_000 }, () => {
  const processes: CoreProcess[] = [];

  afterEach(async () => {
    await cleanupAll(processes.splice(0));
  }, 30_000);

  it('stop and start Core: the container StartedAt is unchanged and the state is running', async () => {
    const first = await startCore();
    processes.push(first);
    const created = await first.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'restart-one',
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const id = created.instance.id;
    await until(
      'the instance to be running',
      async () => {
        const { instance } = await first.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );

    const containerName = `gw-${first.coreId}-${id}`;
    const before = await docker.inspectContainer(containerName);
    expect(before.State.Running).toBe(true);
    const jobsBefore = await first.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`);
    const knownJobIds = new Set(jobsBefore.jobs.map((job) => job.id));

    await first.stop();
    const second = await startCore({ coreId: first.coreId, dataDir: first.dataDir });
    processes.push(second);

    // The new Core must not stop, replace or restart the running container: observe it for 4 s.
    const observeUntil = Date.now() + 4000;
    for (;;) {
      const current = await docker.inspectContainer(containerName);
      expect(current.State.Running).toBe(true);
      expect(current.State.StartedAt).toBe(before.State.StartedAt);
      if (Date.now() >= observeUntil) break;
      await sleep(500);
    }
    const jobsAfter = await second.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`);
    const newStartOrStop = jobsAfter.jobs.filter(
      (job) => !knownJobIds.has(job.id) && (job.kind === 'start' || job.kind === 'stop'),
    );
    expect(newStartOrStop).toEqual([]);
    const { instance } = await second.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
    expect(instance.state).toBe('running');
    expect(instance.desired).toBe('running');
  });
});
