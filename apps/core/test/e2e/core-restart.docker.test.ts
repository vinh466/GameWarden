// REQ-LC-008: game servers keep running while Core restarts; Core re-attaches when it comes back.
import { afterEach, describe, expect, it } from 'vitest';
import type { CreateInstanceResponse, InstanceDetailResponse } from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { sleep, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('Core restart against real Docker', { timeout: 90_000 }, () => {
  const processes: CoreProcess[] = [];

  afterEach(async () => {
    for (const process of processes.splice(0).reverse()) {
      await process.cleanup();
    }
  });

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

    await first.stop();
    const second = await startCore({ coreId: first.coreId, dataDir: first.dataDir });
    processes.push(second);

    const running = await until(
      'the second Core to report the instance running',
      async () => {
        const { instance } = await second.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      30_000,
    );
    // Give the new Core's reconciler a moment to converge before checking the container was never replaced.
    await sleep(1000);
    expect(running.desired).toBe('running');

    const after = await docker.inspectContainer(containerName);
    expect(after.State.Running).toBe(true);
    expect(after.State.StartedAt).toBe(before.State.StartedAt);
    const { instance } = await second.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
    expect(instance.state).toBe('running');
  });
});
