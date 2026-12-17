// REQ-LC-007: killing the game process leads to an automatic restart with back-off.
import { afterEach, describe, expect, it } from 'vitest';
import type { ActivityListResponse, CreateInstanceResponse, InstanceDetailResponse } from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('crash against real Docker', { timeout: 60_000 }, () => {
  let core: CoreProcess | undefined;

  afterEach(async () => {
    const current = core;
    core = undefined;
    if (current) await cleanupAll([current]);
  }, 30_000);

  it('console crash → instance.crashed in activity, back to running within 30 s', async () => {
    core = await startCore();
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'crash-one',
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const id = created.instance.id;
    await until(
      'the instance to be running',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );

    const containerName = `gw-${core.coreId}-${id}`;
    const before = await docker.inspectContainer(containerName);
    expect(before.State.Running).toBe(true);

    const crashedAt = Date.now();
    await core.post<void>(`/api/v1/instances/${id}/console`, { line: 'crash' });

    const crashedRow = await until(
      'instance.crashed in activity',
      async () => {
        const { activity } = await core!.get<ActivityListResponse>(`/api/v1/activity?instanceId=${id}&limit=200`);
        return activity.find((row) => row.action === 'instance.crashed');
      },
      10_000,
    );
    expect(crashedRow.result).toBe('failed');

    const after = await until(
      'the instance to be running again after the crash',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        if (instance.state !== 'running' || instance.activeJob !== null || instance.crash.count < 1) {
          return undefined;
        }
        const current = await docker.inspectContainer(containerName);
        return current.State.Running && current.State.StartedAt !== before.State.StartedAt
          ? { current, instance }
          : undefined;
      },
      Math.max(1000, crashedAt + 30_000 - Date.now()),
      200,
    );
    expect(Date.now() - crashedAt).toBeLessThan(30_000);
    const lastExitAt = after.instance.crash.lastExitAt;
    expect(lastExitAt).not.toBeNull();
    if (!lastExitAt) throw new Error('crash.lastExitAt is missing');
    expect(Date.parse(after.current.State.StartedAt) - Date.parse(lastExitAt)).toBeGreaterThanOrEqual(9_000);
  });
});
