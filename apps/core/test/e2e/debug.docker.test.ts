// REQ-AG-004 acceptance: an instance stopped outside Core shows desired running, actual exited and the planned start.
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CreateInstanceResponse,
  DebugReconcileResponse,
  DebugRuntimeResponse,
  InstanceDetailResponse,
} from '@gamewarden/contracts';

import { createDockerClient } from '../../src/infra/docker/client.ts';
import { cleanupAll, startCore, until, type CoreProcess } from '../helpers/core-process.ts';

const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

describe('debug API against real Docker', { timeout: 90_000 }, () => {
  let core: CoreProcess | undefined;

  afterEach(async () => {
    const current = core;
    core = undefined;
    if (current) await cleanupAll([current]);
  }, 30_000);

  it('shows a hand-stopped container as exited with a planned restart, and masks non-secret env values', async () => {
    core = await startCore();
    const created = await core.post<CreateInstanceResponse>('/api/v1/instances', {
      name: 'debug-one',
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
    const rawInspect = await docker.inspectContainer(containerName);
    const rawSpecHash = rawInspect.Config.Labels['io.github.vinh466.gamewarden.spec-hash'];
    expect(rawSpecHash).toBeTruthy();

    const inspect = await core.get<DebugRuntimeResponse>(`/api/v1/debug/runtime/${id}`);
    const config = inspect.Config as { Env?: unknown; Labels?: unknown };
    expect(Array.isArray(config.Env)).toBe(true);
    const env = config.Env as string[];
    expect(env.find((entry) => entry.startsWith('FAKE_WORLD='))).toBe('FAKE_WORLD=••••');
    expect(env.join('\n')).not.toContain('FAKE_WORLD=world');
    expect(env.join('\n')).not.toContain('world');
    const labels = config.Labels as Record<string, unknown>;
    expect(labels['io.github.vinh466.gamewarden.core']).toBe(core.coreId);
    expect(labels['io.github.vinh466.gamewarden.instance']).toBe(id);
    expect(labels['io.github.vinh466.gamewarden.managed']).toBe('true');
    expect(labels['io.github.vinh466.gamewarden.spec-hash']).toBe('••••');
    if (rawSpecHash) expect(JSON.stringify(inspect)).not.toContain(rawSpecHash);

    // The same Docker Engine API call as `docker stop`, made outside Core.
    await docker.stopContainer(containerName, 10);

    const row = await until(
      'debug/reconcile to show desired running, container exited and a planned start',
      async () => {
        const rows = await core!.get<DebugReconcileResponse>('/api/v1/debug/reconcile');
        const entry = rows.find((candidate) => candidate.id === id);
        if (!entry) return undefined;
        if (entry.desired !== 'running' || entry.container?.status !== 'exited' || entry.nextRestartAt === null) {
          return undefined;
        }
        const kind = entry.lastPlan?.action.kind;
        if (kind !== 'crash' && kind !== 'wait') return undefined;
        return entry;
      },
      8_000,
      250,
    );
    expect(row.container).toMatchObject({ status: 'exited' });
    expect(['crash', 'wait']).toContain(row.lastPlan?.action.kind);
    expect(row.nextRestartAt).not.toBeNull();
    if (row.nextRestartAt) expect(Date.parse(row.nextRestartAt)).toBeGreaterThan(Date.now());
  });
});
