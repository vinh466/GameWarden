// REQ-BK-004: a newer build triggers an announced restart and the update is installed against the real fake game.
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ActivityListResponse,
  CreateInstanceResponse,
  InstanceDetailResponse,
  JobIdResponse,
  JobListResponse,
  ScheduleListResponse,
} from '@gamewarden/contracts';

import { createDockerClient } from '../src/infra/docker/client.ts';
import { DockerRuntime } from '../src/infra/docker/runtime.ts';
import { cleanupAll, startCore, until, type CoreProcess } from './helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

async function collectLogs(runtime: DockerRuntime, instanceId: string): Promise<string[]> {
  const controller = new AbortController();
  const lines: string[] = [];
  for await (const line of runtime.logs(instanceId, { follow: false, signal: controller.signal })) {
    lines.push(line.text);
  }
  return lines;
}

describe('scheduler against real Docker', { timeout: 180_000 }, () => {
  const processes: CoreProcess[] = [];

  afterEach(async () => {
    await cleanupAll(processes.splice(0));
  }, 30_000);

  it('an available build queues an announced restart, shows announce: lines for 2 players and installs the build', async () => {
    const core = await startCore({
      localAdapter: {
        commands: {
          updateCheck: ['gw-update-check'],
          players: ['gw-players'],
          announce: ['gw-announce'],
        },
        schedules: { updateCheck: { intervalMinutes: 15 } },
      },
      announceWindowMs: 60_000,
    });
    processes.push(core);
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'sched-one',
      adapterId: 'fake-game',
      startAfterInstall: true,
    });
    const id = created.instance.id;
    await until(
      'the instance to be running',
      async () => {
        const { instance } = await core.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return instance.state === 'running' && instance.activeJob === null ? instance : undefined;
      },
      60_000,
    );

    const schedules = await core.get<ScheduleListResponse>(`/api/v1/instances/${id}/schedules`);
    expect(schedules.schedules.find((schedule) => schedule.kind === 'update-check')).toMatchObject({
      enabled: true,
      intervalMinutes: 15,
    });

    const runtime = new DockerRuntime(docker, { coreId: core.coreId });
    for (const [file, content] of [
      ['.players', '2'],
      ['.available-build', '2'],
    ] as const) {
      const written = await runtime.exec(id, ['sh', '-c', `printf "${content}\\n" > /data/${file}`], {
        timeoutSec: 10,
      });
      expect(written.exitCode).toBe(0);
    }

    const { jobId } = await core.post<JobIdResponse>(`/api/v1/instances/${id}/actions/update-check`);
    const result = await until(
      'the update check and announced restart to finish',
      async () => {
        const jobs = await core.get<JobListResponse>(`/api/v1/jobs?instanceId=${id}&limit=200`);
        const check = jobs.jobs.find((job) => job.id === jobId);
        const restart = jobs.jobs.find((job) => job.kind === 'restart' && job.state === 'succeeded');
        if (check?.state !== 'succeeded' || restart === undefined) return undefined;
        const { instance } = await core.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        if (instance.state !== 'running' || instance.activeJob !== null) return undefined;
        return { check, restart, instance };
      },
      120_000,
      500,
    );

    expect(result.check.state).toBe('succeeded');
    expect(result.restart.step).toBe('build-id');
    expect(result.instance.buildId).toBe('2');
    expect(result.instance.state).toBe('running');

    const activity = await core.get<ActivityListResponse>(`/api/v1/activity?instanceId=${id}&limit=50`);
    expect(activity.activity.find((row) => row.action === 'instance.update-available')).toMatchObject({
      actor: 'operator',
      details: { installedBuildId: '1', availableBuildId: '2' },
    });

    const logs = await collectLogs(runtime, id);
    const announceLines = logs.filter((line) => line.startsWith('announce:'));
    expect(announceLines.length).toBeGreaterThanOrEqual(2);
    expect(announceLines.some((line) => line.includes('Server restarts in 1 min.'))).toBe(true);
    expect(announceLines.some((line) => line.includes('Server restarting now.'))).toBe(true);
    for (const line of announceLines) {
      expect(Array.from(line.slice('announce: '.length)).length).toBeLessThanOrEqual(200);
    }
  });
});
