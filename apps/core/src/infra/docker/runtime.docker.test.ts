import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LogLine } from '../../app/ports.ts';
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

async function until<T>(
  what: string,
  fn: () => Promise<T | undefined>,
  timeoutMs = 60_000,
  detail?: () => unknown,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() > end) {
      const extra = detail ? `; seen: ${JSON.stringify(detail())}` : '';
      throw new Error(`timed out waiting for ${what}${extra}`);
    }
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

function trackVolume(coreId: string, instanceId: string, volume: string): void {
  tracked.push({ coreId, instanceId, volumes: [volume] });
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

async function createRawContainer(coreId: string, instanceId: string, labels: Record<string, string>): Promise<string> {
  const name = `gw-${coreId}-${instanceId}`;
  tracked.push({ coreId, instanceId, volumes: [] });
  const { id } = await docker.createContainer(name, {
    Image: IMAGE,
    Labels: labels,
    OpenStdin: true,
    StdinOnce: false,
    Tty: false,
    StopTimeout: 10,
    HostConfig: { RestartPolicy: { Name: 'no' } },
  });
  return id;
}

async function drain(iterable: AsyncIterable<unknown>): Promise<void> {
  for await (const item of iterable) void item;
}

async function waitForLog(runtime: DockerRuntime, instanceId: string, includes: string): Promise<LogLine> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    for await (const line of runtime.logs(instanceId, { follow: true, signal: controller.signal })) {
      if (line.text.includes(includes)) return line;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  throw new Error(`log line "${includes}" not seen`);
}

async function collectLogs(
  runtime: DockerRuntime,
  instanceId: string,
  opts: { since?: string; tail?: number } = {},
): Promise<LogLine[]> {
  const controller = new AbortController();
  const lines: LogLine[] = [];
  for await (const line of runtime.logs(instanceId, {
    follow: false,
    signal: controller.signal,
    ...(opts.since !== undefined ? { since: opts.since } : {}),
    ...(opts.tail !== undefined ? { tail: opts.tail } : {}),
  })) {
    lines.push(line);
  }
  return lines;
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

  it('REQ-OPS-007: a memory limit sets MemorySwap equal to Memory; ownedResources lists only this Core id', async () => {
    const runtimeA = new DockerRuntime(docker, { coreId: CORE_A });
    const runtimeB = new DockerRuntime(docker, { coreId: CORE_B });
    const instanceId = 'limited';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    await runtimeA.ensure(instanceId, containerSpec);
    const inspect = await runtimeA.inspect(instanceId);
    const hostConfig = (inspect as { HostConfig: { Memory: number; MemorySwap: number } }).HostConfig;
    expect(hostConfig.Memory).toBe(256 * 1024 * 1024);
    expect(hostConfig.MemorySwap).toBe(hostConfig.Memory);

    const owned = await runtimeA.ownedResources();
    expect(owned).toContainEqual({ kind: 'container', name: `gw-${CORE_A}-${instanceId}`, instanceId });
    expect(owned).toContainEqual({ kind: 'volume', name: `gw-${CORE_A}-${instanceId}-data`, instanceId });
    expect((await runtimeB.ownedResources()).filter((resource) => resource.instanceId === instanceId)).toEqual([]);
  });

  it("runtime B's list does not show A's container and B refuses containers it does not own", async () => {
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

    const cases = [
      {
        instanceId: 'x',
        labels: {
          ...OWNER,
          'io.github.vinh466.gamewarden.core': CORE_A,
          'io.github.vinh466.gamewarden.instance': 'x',
          'io.github.vinh466.gamewarden.managed': 'true',
        },
      },
      { instanceId: 'y', labels: { ...OWNER } },
    ];
    for (const testCase of cases) {
      const name = `gw-${CORE_B}-${testCase.instanceId}`;
      const id = await createRawContainer(CORE_B, testCase.instanceId, testCase.labels);
      const signal = new AbortController().signal;

      await expect(runtimeB.ensure(testCase.instanceId, spec())).rejects.toThrow(/refusing/);
      expect((await docker.listVolumes({ ...OWNER })).map((v) => v.name)).not.toContain(
        `gw-${CORE_B}-${testCase.instanceId}-data`,
      );
      await expect(runtimeB.start(testCase.instanceId)).rejects.toThrow(/refusing/);
      await expect(runtimeB.stop(testCase.instanceId, 10)).rejects.toThrow(/refusing/);
      await expect(runtimeB.kill(testCase.instanceId)).rejects.toThrow(/refusing/);
      await expect(runtimeB.remove(testCase.instanceId, { volumes: false, volumeNames: [] })).rejects.toThrow(
        /refusing/,
      );
      await expect(runtimeB.exec(testCase.instanceId, ['true'], { timeoutSec: 10 })).rejects.toThrow(/refusing/);
      await expect(drain(runtimeB.logs(testCase.instanceId, { follow: false, signal }))).rejects.toThrow(/refusing/);
      await expect(runtimeB.stdin(testCase.instanceId)).rejects.toThrow(/refusing/);

      const inspected = await docker.inspectContainer(name);
      expect(inspected.Id).toBe(id);
    }
  });

  it('ensure refuses an unlabelled pre-existing volume with the expected name', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'theta';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    const expectedVolume = `gw-${CORE_A}-${instanceId}-data`;
    await docker.createVolume(expectedVolume, { ...OWNER });
    await expect(runtime.ensure(instanceId, containerSpec)).rejects.toThrow(
      `refusing: volume ${expectedVolume} is not labelled for core ${CORE_A} instance ${instanceId}`,
    );
    expect((await docker.listVolumes({ ...OWNER })).map((volume) => volume.name)).toContain(expectedVolume);
    expect((await runtime.list()).find((instance) => instance.instanceId === instanceId)).toBeUndefined();
  });

  it('ensure refuses a foreign-labelled pre-existing volume with the expected name', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'xi';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    const expectedVolume = `gw-${CORE_A}-${instanceId}-data`;
    await docker.createVolume(expectedVolume, {
      ...OWNER,
      'io.github.vinh466.gamewarden.core': CORE_B,
      'io.github.vinh466.gamewarden.instance': instanceId,
      'io.github.vinh466.gamewarden.managed': 'true',
    });
    await expect(runtime.ensure(instanceId, containerSpec)).rejects.toThrow(
      `refusing: volume ${expectedVolume} is not labelled for core ${CORE_A} instance ${instanceId}`,
    );
    expect((await docker.listVolumes({ ...OWNER })).map((volume) => volume.name)).toContain(expectedVolume);
    expect((await runtime.list()).find((instance) => instance.instanceId === instanceId)).toBeUndefined();
  });

  it('remove({volumes:true}) never deletes unlabelled or foreign-labelled volumes of the expected name', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });

    const unlabelled = 'iota';
    const unlabelledSpec = spec({ volumes: [] });
    track(CORE_A, unlabelled, unlabelledSpec);
    const unlabelledVolume = `gw-${CORE_A}-${unlabelled}-data`;
    trackVolume(CORE_A, unlabelled, 'data');
    await runtime.ensure(unlabelled, unlabelledSpec);
    await docker.createVolume(unlabelledVolume, { ...OWNER });
    await expect(runtime.remove(unlabelled, { volumes: true, volumeNames: ['data'] })).rejects.toThrow(
      `refusing: volume ${unlabelledVolume} is not labelled for core ${CORE_A} instance ${unlabelled}`,
    );
    expect((await docker.listVolumes({ ...OWNER })).map((volume) => volume.name)).toContain(unlabelledVolume);
    expect((await runtime.list()).find((instance) => instance.instanceId === unlabelled)).toBeUndefined();

    const foreign = 'kappa';
    const foreignSpec = spec({ volumes: [] });
    track(CORE_A, foreign, foreignSpec);
    const foreignVolume = `gw-${CORE_A}-${foreign}-data`;
    trackVolume(CORE_A, foreign, 'data');
    await runtime.ensure(foreign, foreignSpec);
    await docker.createVolume(foreignVolume, {
      ...OWNER,
      'io.github.vinh466.gamewarden.core': CORE_B,
      'io.github.vinh466.gamewarden.instance': foreign,
      'io.github.vinh466.gamewarden.managed': 'true',
    });
    await expect(runtime.remove(foreign, { volumes: true, volumeNames: ['data'] })).rejects.toThrow(
      `refusing: volume ${foreignVolume} is not labelled for core ${CORE_A} instance ${foreign}`,
    );
    expect((await docker.listVolumes({ ...OWNER })).map((volume) => volume.name)).toContain(foreignVolume);
    expect((await runtime.list()).find((instance) => instance.instanceId === foreign)).toBeUndefined();

    const owned = 'lambda';
    const ownedSpec = spec();
    track(CORE_A, owned, ownedSpec);
    const ownedVolume = `gw-${CORE_A}-${owned}-data`;
    await runtime.ensure(owned, ownedSpec);
    await runtime.remove(owned, { volumes: true, volumeNames: ['data'] });
    expect((await docker.listVolumes({ ...OWNER })).map((volume) => volume.name)).not.toContain(ownedVolume);
  });

  it('remove({volumes:true}) skips absent expected volumes silently and removes the others', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'omicron';
    const containerSpec = spec({
      volumes: [
        { name: 'data', mountPath: '/data' },
        { name: 'extra', mountPath: '/data/extra' },
      ],
    });
    track(CORE_A, instanceId, containerSpec);
    const dataVolume = `gw-${CORE_A}-${instanceId}-data`;
    const extraVolume = `gw-${CORE_A}-${instanceId}-extra`;
    await runtime.ensure(instanceId, containerSpec);
    await docker.removeContainer(`gw-${CORE_A}-${instanceId}`, { force: true });
    await docker.removeVolume(extraVolume);
    await runtime.remove(instanceId, { volumes: true, volumeNames: ['data', 'extra', 'never-created'] });
    const names = (await docker.listVolumes({ ...OWNER })).map((volume) => volume.name);
    expect(names).not.toContain(dataVolume);
    expect(names).not.toContain(extraVolume);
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

  it('stop on a never-started container returns null exitCode and finishedAt; kill does nothing', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'mu';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    await runtime.ensure(instanceId, containerSpec);
    await runtime.kill(instanceId);
    const created = (await runtime.list()).find((instance) => instance.instanceId === instanceId);
    expect(created?.info).toMatchObject({ status: 'created', exitCode: null, finishedAt: null });
    const stopped = await runtime.stop(instanceId, 10);
    expect(stopped).toEqual({ exitCode: null, finishedAt: null });
    await expect(runtime.exec(instanceId, ['true'], { timeoutSec: 10 })).rejects.toThrow();
  });

  it('logs converts an RFC 3339 cursor and returns lines from that line', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'nu';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    await runtime.ensure(instanceId, containerSpec);
    await runtime.start(instanceId);
    await waitForLog(runtime, instanceId, 'Game server ready');
    const stdin = await runtime.stdin(instanceId);
    await stdin.write('save');
    stdin.close();
    await waitForLog(runtime, instanceId, 'World saved');

    const all = await collectLogs(runtime, instanceId);
    const readyIndex = all.findIndex((line) => line.text.includes('Game server ready'));
    expect(readyIndex).toBeGreaterThan(0);
    const readyLine = all[readyIndex];
    if (!readyLine) throw new Error('ready line missing');
    const since = await collectLogs(runtime, instanceId, { since: readyLine.at });
    expect(since.length).toBeGreaterThan(0);
    expect(since[0]?.at).toBe(readyLine.at);
    expect(since.map((line) => line.text)).toEqual(all.slice(readyIndex).map((line) => line.text));
    expect(since.some((line) => line.text.includes('World saved'))).toBe(true);
    expect(since.some((line) => line.text.includes('Starting fake game server'))).toBe(false);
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

    let lastPorts: Awaited<ReturnType<DockerRuntime['usedHostPorts']>> = [];
    const seen = await until(
      'used host port from B',
      async () => {
        lastPorts = await runtimeB.usedHostPorts();
        return lastPorts.find((p) => p.port === hostPort && p.protocol === 'tcp');
      },
      60_000,
      () => lastPorts,
    );
    expect(seen).toEqual({ port: hostPort, protocol: 'tcp', holder: `gw-${CORE_A}-${instanceId}` });

    const own = await runtimeA.usedHostPorts();
    expect(own.find((p) => p.port === hostPort && p.protocol === 'tcp')).toEqual({
      port: hostPort,
      protocol: 'tcp',
      holder: instanceId,
    });
  });

  it('fake-game image commands work through exec: update check, players, announce and restart', async () => {
    const runtime = new DockerRuntime(docker, { coreId: CORE_A });
    const instanceId = 'rho';
    const containerSpec = spec();
    track(CORE_A, instanceId, containerSpec);
    await runtime.ensure(instanceId, containerSpec);
    await runtime.start(instanceId);
    await waitForLog(runtime, instanceId, 'Game server ready');

    const upToDate = await runtime.exec(instanceId, ['gw-update-check'], { timeoutSec: 180 });
    expect(upToDate.exitCode).toBe(0);
    expect(upToDate.stdout.trim()).toBe('{"installed":"1","available":"1"}');

    const writeAvailable = await runtime.exec(instanceId, ['sh', '-c', 'printf "2\\n" > /data/.available-build'], {
      timeoutSec: 10,
    });
    expect(writeAvailable.exitCode).toBe(0);
    const available = await runtime.exec(instanceId, ['gw-update-check'], { timeoutSec: 180 });
    expect(available.exitCode).toBe(10);
    expect(available.stdout.trim()).toBe('{"installed":"1","available":"2"}');

    const players = await runtime.exec(instanceId, ['gw-players'], { timeoutSec: 180 });
    expect(players.exitCode).toBe(0);
    expect(players.stdout.trim()).toBe('0');
    const writePlayers = await runtime.exec(instanceId, ['sh', '-c', 'printf "3\\n" > /data/.players'], {
      timeoutSec: 10,
    });
    expect(writePlayers.exitCode).toBe(0);
    const threePlayers = await runtime.exec(instanceId, ['gw-players'], { timeoutSec: 180 });
    expect(threePlayers.exitCode).toBe(0);
    expect(threePlayers.stdout.trim()).toBe('3');

    const announce = await runtime.exec(instanceId, ['gw-announce', 'x'], { timeoutSec: 180 });
    expect(announce.exitCode).toBe(0);
    await waitForLog(runtime, instanceId, 'announce: x');

    const before = await collectLogs(runtime, instanceId);
    const readyCount = before.filter((line) => line.text.includes('Game server ready')).length;
    await runtime.stop(instanceId, 10);
    await runtime.start(instanceId);
    await until('the restarted fake game to be ready', async () => {
      const lines = await collectLogs(runtime, instanceId);
      const count = lines.filter((line) => line.text.includes('Game server ready')).length;
      return count > readyCount ? true : undefined;
    });
    const updated = await runtime.exec(instanceId, ['gw-update-check'], { timeoutSec: 180 });
    expect(updated.exitCode).toBe(0);
    expect(updated.stdout.trim()).toBe('{"installed":"2","available":"2"}');
  });

  it("usedHostPorts from B sees A's declared port before A starts the container", async () => {
    const runtimeA = new DockerRuntime(docker, { coreId: CORE_A });
    const runtimeB = new DockerRuntime(docker, { coreId: CORE_B });
    const instanceId = 'epsilon';
    const hostPort = await freeTcpPort();
    const containerSpec = spec({
      ports: [{ host: hostPort, container: 8080, protocol: 'tcp', bindAddress: '127.0.0.1' }],
    });
    track(CORE_A, instanceId, containerSpec);
    await runtimeA.ensure(instanceId, containerSpec);

    const ports = await runtimeB.usedHostPorts();
    expect(ports.find((p) => p.port === hostPort && p.protocol === 'tcp')).toEqual({
      port: hostPort,
      protocol: 'tcp',
      holder: `gw-${CORE_A}-${instanceId}`,
    });
  });
});
