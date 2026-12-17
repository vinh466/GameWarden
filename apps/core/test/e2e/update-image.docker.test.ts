// REQ-LC-012: an image that never gets healthy is rolled back and the old image keeps running.
import { spawn } from 'node:child_process';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  InstanceDetailResponse,
  JobDetailResponse,
  JobIdResponse,
} from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });
const BASE = 'gamewarden-fake-game:test';
const BROKEN = 'gamewarden-fake-game:test-broken';
// The adapter's readyDelay setting overrides the image's delay, so the broken image fails its health check instead.
const BROKEN_DOCKERFILE = `FROM ${BASE}\nHEALTHCHECK --interval=2s --timeout=2s --start-period=0s --retries=1 CMD false\n`;

function dockerCli(args: string[], input?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`docker ${args[0]} failed: ${stderr}`))));
    child.stdin.end(input ?? '');
  });
}

describe('image update against real Docker', { timeout: 180_000 }, () => {
  const processes: CoreProcess[] = [];

  beforeAll(async () => {
    await dockerCli(
      ['build', '--label', 'io.github.vinh466.gamewarden.owner=test', '-t', BROKEN, '-'],
      BROKEN_DOCKERFILE,
    );
  }, 120_000);

  afterAll(async () => {
    await dockerCli(['rmi', BROKEN]).catch(() => undefined);
  }, 30_000);

  afterEach(async () => {
    await cleanupAll(processes.splice(0));
  }, 30_000);

  it('a broken new image is rolled back: the old image runs and is healthy, the job is failed rolled-back', async () => {
    const first = await startCore({ readinessTimeoutSec: 20 });
    processes.push(first);
    const created = await first.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'upd-one',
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
    await first.stop();

    // The next Core release pins the broken image.
    const second = await startCore({
      coreId: first.coreId,
      dataDir: first.dataDir,
      imageVersion: 'test-broken',
      readinessTimeoutSec: 20,
    });
    processes.push(second);
    const before = await second.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
    expect(before.instance).toMatchObject({ image: BASE, adapterImage: BROKEN, imageUpdateAvailable: true });

    const { jobId } = await second.post<JobIdResponse>(`/api/v1/instances/${id}/actions/update-image`);
    const job = await until(
      'the update job to end',
      async () => {
        const detail = await second.get<JobDetailResponse>(`/api/v1/jobs/${jobId}`);
        return ['succeeded', 'failed', 'cancelled'].includes(detail.job.state) ? detail : undefined;
      },
      120_000,
      500,
    );
    expect(job.job.state).toBe('failed');
    expect(job.job.error?.code).toBe('rolled-back');

    // Compare references, never image IDs (they differ between Docker 28 and 29).
    const inspect = await docker.inspectContainer(`gw-${second.coreId}-${id}`);
    expect(inspect.Config.Image).toBe(BASE);
    const after = await until(
      'the old image to be healthy again',
      async () => {
        const detail = await second.get<InstanceDetailResponse>(`/api/v1/instances/${id}`);
        return detail.instance.state === 'running' && detail.instance.activeJob === null ? detail.instance : undefined;
      },
      60_000,
    );
    expect(after).toMatchObject({ image: BASE, imageUpdateAvailable: true });
    expect(after.lastImageUpdateError?.code).toBe('rolled-back');
    expect(after.crash.count).toBe(0);
    const running = await docker.inspectContainer(`gw-${second.coreId}-${id}`);
    expect(running.State.Running).toBe(true);
    expect(running.State.Health?.Status).toBe('healthy');
  });
});
