import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';

import { systemClock } from './clock.ts';
import { createDockerClient } from './docker/client.ts';
import { runDoctor, systemHostInputs } from './doctor.ts';

describe('doctor against the real Docker daemon', () => {
  it('reports docker-api ok and a live-restore result on the dev machine', async () => {
    const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });
    const checks = await runDoctor({
      ...systemHostInputs,
      docker,
      clock: systemClock,
      coreId: 'test-doctor-read',
      dataDir: tmpdir(),
      maxStopTimeoutSec: 150,
    });

    const api = checks.find((entry) => entry.id === 'docker-api');
    expect(api?.status).toBe('ok');

    const liveRestore = checks.find((entry) => entry.id === 'live-restore');
    expect(liveRestore).toBeDefined();
    expect(['ok', 'fail']).toContain(liveRestore?.status);
  });
});
