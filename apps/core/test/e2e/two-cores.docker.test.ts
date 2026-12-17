// REQ-OPS-007: two Cores on one host; each lists and changes only its own containers and volumes.
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  InstanceResponse,
  JobDetailResponse,
} from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, isOwnedDataDir, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const CORE_LABEL = 'io.github.vinh466.gamewarden.core';
const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('two Cores against real Docker', { timeout: 120_000 }, () => {
  const processes: CoreProcess[] = [];

  afterEach(async () => {
    const started = processes.splice(0);
    await cleanupAll(started);
    // `cleanupAll` removes one data folder per Core id; a second Core of the same id leaves its own.
    for (const process of started)
      if (isOwnedDataDir(process.dataDir)) rmSync(process.dataDir, { recursive: true, force: true });
  }, 30_000);

  it('B stops and purges its instance: A keeps running and its volume still exists', async () => {
    const coreA = await startCore();
    processes.push(coreA);
    const coreB = await startCore();
    processes.push(coreB);

    // The dev/prod case: the same instance name exists in both Cores; Core-id labels keep them apart.
    const name = 'shared-one';
    const createdA = await coreA.post<CreateInstanceResponse>('/api/v1/instances', {
      name,
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const idA = createdA.instance.id;
    expect(idA).toBe(name);
    await until(
      'A instance to be running',
      async () => {
        const { instance } = await coreA.get<InstanceDetailResponse>(`/api/v1/instances/${idA}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );

    const createdB = await coreB.post<CreateInstanceResponse>('/api/v1/instances', {
      name,
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const idB = createdB.instance.id;
    expect(idB).toBe(name);
    await until(
      'B instance to be running',
      async () => {
        const { instance } = await coreB.get<InstanceDetailResponse>(`/api/v1/instances/${idB}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );

    const containerA = `gw-${coreA.coreId}-${idA}`;
    const volumeA = `gw-${coreA.coreId}-${idA}-data`;
    const volumeB = `gw-${coreB.coreId}-${idB}-data`;
    const before = await docker.inspectContainer(containerA);
    expect(before.State.Running).toBe(true);
    expect((await docker.listVolumes({ [CORE_LABEL]: coreA.coreId })).map((volume) => volume.name)).toContain(volumeA);

    await coreB.post<InstanceResponse>(`/api/v1/instances/${idB}/actions/stop`);
    await until(
      'B instance to be stopped',
      async () => {
        const { instance } = await coreB.get<InstanceDetailResponse>(`/api/v1/instances/${idB}`);
        return instance.state === 'stopped' && instance.activeJob === null ? instance : undefined;
      },
      30_000,
    );

    const deleted = await coreB.del<{ jobId: string }>(`/api/v1/instances/${idB}`, {
      purge: true,
      confirmName: idB,
    });
    await until(
      'the purge job to succeed',
      async () => {
        const { job } = await coreB.get<JobDetailResponse>(`/api/v1/jobs/${deleted.jobId}`);
        return job.state === 'succeeded' ? job : undefined;
      },
      30_000,
    );
    const gone = await until(
      'B instance to be gone',
      async () => {
        const result = await coreB.request('GET', `/api/v1/instances/${idB}`);
        return result.status === 404 ? result : undefined;
      },
      10_000,
    );
    expect(gone.status).toBe(404);

    const { instance: instanceA } = await coreA.get<InstanceDetailResponse>(`/api/v1/instances/${idA}`);
    expect(instanceA.state).toBe('running');
    expect(instanceA.activeJob).toBeNull();
    const after = await docker.inspectContainer(containerA);
    expect(after.State.Running).toBe(true);
    expect(after.State.StartedAt).toBe(before.State.StartedAt);
    expect((await docker.listVolumes({ [CORE_LABEL]: coreA.coreId })).map((volume) => volume.name)).toContain(volumeA);
    expect((await docker.listVolumes({ [CORE_LABEL]: coreB.coreId })).map((volume) => volume.name)).not.toContain(
      volumeB,
    );
  });

  it('a Core with the same id and a lost database refuses the name: the running container is not touched', async () => {
    const coreA = await startCore();
    processes.push(coreA);
    const name = 'orphan-one';
    const created = await coreA.post<CreateInstanceResponse>('/api/v1/instances', {
      name,
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const id = created.instance.id;
    await until(
      'the instance to be running',
      async () => {
        const { instance } = await coreA.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );
    const container = `gw-${coreA.coreId}-${id}`;
    const before = await docker.inspectContainer(container);

    // The same Core id with an empty data folder: the container and volume have no row there.
    const lost = await startCore({ coreId: coreA.coreId });
    processes.push(lost);
    const refused = await lost.request('POST', '/api/v1/instances', { name, adapterId: 'fake-game' });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: { code: 'name-taken' } });
    const doctor = await lost.get<Array<{ id: string; status: string }>>('/api/v1/debug/doctor');
    expect(doctor.find((check) => check.id === 'orphan-resources')?.status).toBe('fail');

    const after = await docker.inspectContainer(container);
    expect(after.State.Running).toBe(true);
    expect(after.Id).toBe(before.Id);
    expect(after.State.StartedAt).toBe(before.State.StartedAt);
  });

  it('a data folder started with another Core id is refused: the other Core keeps running', async () => {
    const coreA = await startCore();
    processes.push(coreA);
    const created = await coreA.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'wrong-id',
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    await until(
      'the instance to be running',
      async () => {
        const { instance } = await coreA.get<InstanceDetailResponse>(`/api/v1/instances/${created.instance.id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );
    const container = `gw-${coreA.coreId}-${created.instance.id}`;
    const before = await docker.inspectContainer(container);
    await coreA.stop();

    // The folder of Core A, but another Core id: Core refuses to start and touches nothing.
    const outcome = await startCore({ coreId: 'test-wrongid1', dataDir: coreA.dataDir, healthTimeoutMs: 15_000 }).then(
      (started) => {
        processes.push(started);
        return 'started';
      },
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(outcome).toContain('exited before becoming healthy');
    // The log line is JSON, so the quotes in the message are escaped.
    expect(outcome).toContain(`belongs to Core \\"${coreA.coreId}\\"`);
    const after = await docker.inspectContainer(container);
    expect(after.State.Running).toBe(true);
    expect(after.State.StartedAt).toBe(before.State.StartedAt);
  });
});
