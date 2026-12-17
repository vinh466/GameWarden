import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContainerSpec } from '../../domain/types.ts';
import { createDockerClient, isNotFound } from './client.ts';
import { DockerRuntime } from './runtime.ts';

const IMAGE = 'gamewarden-fake-game:test';
const OWNER = { 'io.github.vinh466.gamewarden.owner': 'test' };
const suffix = randomBytes(3).toString('hex');
const CORE_A = `test-${suffix}a`;
const CORE_B = `test-${suffix}b`;
const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

const tracked: Array<{ coreId: string; instanceId: string; volumes: string[] }> = [];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, fn: () => Promise<T | undefined>, timeoutMs = 60_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

function spec(overrides: Partial<ContainerSpec> = {}): ContainerSpec {
  return {
    image: IMAGE,
    env: { FAKE_READY_DELAY: '1', FAKE_TICK: '2' },
    ports: [],
    volumes: [{ name: 'data', mountPath: '/data' }],
    memoryLimitBytes: 256 * 1024 * 1024,
    stopTimeoutSec: 10,
    labels: { ...OWNER },
    ...overrides,
  };
}

function track(coreId: string, instanceId: string, containerSpec: ContainerSpec): void {
  tracked.push({
    coreId,
    instanceId,
    volumes: containerSpec.volumes.map((volume) => volume.name),
  });
}

async function freeTcpPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (typeof address !== 'object' || address === null) {
        server.close(() => reject(new Error('no address from server')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  await docker.ping();
  expect(await docker.inspectImage(IMAGE), 'run `pnpm build:fake-game` first').not.toBeNull();
});

afterAll(async () => {
  const gone = (e: unknown) => {
    if (!isNotFound(e)) throw e;
  };
  const containerNames = [...new Set(tracked.map((t) => `gw-${t.coreId}-${t.instanceId}`))];
  const volumeNames = [...new Set(tracked.flatMap((t) => t.volumes.map((v) => `gw-${t.coreId}-${t.instanceId}-${v}`)))];
  // containers first: a volume in use cannot be removed
  const containerResults = await Promise.allSettled(
    containerNames.map((name) => docker.removeContainer(name, { force: true }).catch(gone)),
  );
  const volumeResults = await Promise.allSettled(volumeNames.map((name) => docker.removeVolume(name).catch(gone)));
  const failed = [...containerResults, ...volumeResults].filter((r) => r.status === 'rejected');
  if (failed.length > 0) {
    throw new Error(`cleanup failed for ${failed.length} resource(s): ${String(failed[0]?.reason)}`);
  }
});

describe('DockerRuntime against the fake-game image', () => {
  it('ensure + start → list shows it running', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'alpha';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    await runtime.ensure(instanceId, containerSpec);
    await runtime.start(instanceId);
    const found = await until('alpha running in list', async () => {
      const instance = (await runtime.list()).find((i) => i.instanceId === instanceId);
      return instance?.info.status === 'running' ? instance : undefined;
    });
    expect(found.image).toBe(IMAGE);
    expect(found.info.health).toBe('starting');
  });

  it("runtime B's list does not show A's container and B's stop throws", async () => {
    const runtimeA = new DockerRuntime(docker, { coreId: CORE_A });
    const runtimeB = new DockerRuntime(docker, { coreId: CORE_B });
    const instanceId = 'bravo';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    await runtimeA.ensure(instanceId, containerSpec);
    await runtimeA.start(instanceId);
    await until('bravo running in A list', async () => {
      const instance = (await runtimeA.list()).find((i) => i.instanceId === instanceId);
      return instance?.info.status === 'running' ? instance : undefined;
    });

    expect((await runtimeB.list()).map((i) => i.instanceId)).not.toContain(instanceId);
    await expect(runtimeB.stop(instanceId, 10)).rejects.toThrow();
  });

  it('a file written with exec survives ensure with a changed spec (recreated: true)', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'charlie';
    const firstSpec = spec();
    track(CORE_A, instanceId, firstSpec);
    await runtime.ensure(instanceId, firstSpec);
    await runtime.start(instanceId);
    const write = await runtime.exec(instanceId, ['sh', '-c', 'echo survived > /data/file.txt'], { timeoutSec: 10 });
    expect(write.exitCode).toBe(0);

    const changedSpec = spec({ env: { FAKE_READY_DELAY: '1', FAKE_TICK: '5' } });
    track(CORE_A, instanceId, changedSpec);
    const result = await runtime.ensure(instanceId, changedSpec);
    expect(result.recreated).toBe(true);
    await runtime.start(instanceId);
    const read = await runtime.exec(instanceId, ['cat', '/data/file.txt'], { timeoutSec: 10 });
    expect(read.exitCode).toBe(0);
    expect(read.stdout.trim()).toBe('survived');
  });

  it("usedHostPorts from B includes A's port with A's container name as holder", async () => {
    const runtimeA = new DockerRuntime(docker, { coreId: CORE_A });
    const runtimeB = new DockerRuntime(docker, { coreId: CORE_B });
    const instanceId = 'delta';
    const hostPort = await freeTcpPort();
    const containerSpec = spec({
      ports: [{ host: hostPort, container: 8080, protocol: 'tcp', bindAddress: '127.0.0.1' }],
    });
    track(CORE_A, instanceId, containerSpec);
    await runtimeA.ensure(instanceId, containerSpec);
    await runtimeA.start(instanceId);
    await until('delta running in A list', async () => {
      const instance = (await runtimeA.list()).find((i) => i.instanceId === instanceId);
      return instance?.info.status === 'running' ? instance : undefined;
    });

    const seen = await until('used host port from B', async () => {
      const ports = await runtimeB.usedHostPorts();
      return ports.find((p) => p.port === hostPort && p.protocol === 'tcp');
    });
    expect(seen).toEqual({ port: hostPort, protocol: 'tcp', holder: `gw-${CORE_A}-${instanceId}` });

    const own = await runtimeA.usedHostPorts();
    expect(own.find((p) => p.port === hostPort && p.protocol === 'tcp')).toEqual({
      port: hostPort,
      protocol: 'tcp',
      holder: instanceId,
    });
  });
});
