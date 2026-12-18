// The repository's built-in fake-game adapter against the published 0.2.0 image (contract label and commands).
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  JobListResponse,
  ScheduleListResponse,
} from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const PUBLISHED = 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0';
const CONTRACT_LABEL = 'io.github.vinh466.gamewarden.contract';
const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('published fake-game 0.2.0 image', { timeout: 90_000 }, () => {
  let core: CoreProcess | undefined;

  beforeAll(async () => {
    await docker.ping();
    if ((await docker.inspectImage(PUBLISHED)) === null) await docker.pullImage(PUBLISHED, () => undefined);
    expect((await docker.inspectImage(PUBLISHED))?.labels).toMatchObject({ [CONTRACT_LABEL]: '1' });
  }, 120_000);

  afterEach(async () => {
    const current = core;
    core = undefined;
    if (current) await cleanupAll([current]);
  }, 30_000);

  it('installs through the built-in adapter, checks the label, starts and stores the build id from gw-update-check', async () => {
    core = await startCore({ useBuiltinAdapter: true });
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'pub-one',
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    expect(created.instance.image).toBe(PUBLISHED);
    const id = created.instance.id;
    const running = await until(
      'the instance to be running',
      async () => {
        const { instance } = await core!.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );
    expect(running).toMatchObject({ image: PUBLISHED, state: 'running', buildId: '1' });

    const jobs = await core.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`);
    expect(jobs.jobs.find((job) => job.kind === 'install')).toMatchObject({ state: 'succeeded' });
    const schedules = await core.get<ScheduleListResponse>(`/api/v1/instances/${id}/schedules`);
    expect(schedules.schedules.find((schedule) => schedule.kind === 'update-check')).toMatchObject({
      enabled: true,
      intervalMinutes: 60,
    });
  });
});
