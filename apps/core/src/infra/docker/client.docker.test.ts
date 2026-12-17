import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDockerClient, DockerError, isNotFound } from './client.ts';
import type { DockerClient, LogLine } from './types.ts';

const IMAGE = 'gamewarden-fake-game:test';
const OWNER = { 'io.github.vinh466.gamewarden.owner': 'test' };
const run = randomBytes(4).toString('hex');
const RUN_LABELS = { ...OWNER, 'gw-test-run': run };
const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });

const containers: string[] = [];
const volumes: string[] = [];
let counter = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function ownName(): string {
  counter += 1;
  return `gw-test-${run}-${counter}`;
}

async function spawn(env: Record<string, string> = {}, opts: { start?: boolean } = {}) {
  const name = ownName();
  await docker.createVolume(name, RUN_LABELS);
  volumes.push(name);
  const { id } = await docker.createContainer(name, {
    Image: IMAGE,
    Labels: RUN_LABELS,
    Env: Object.entries({ FAKE_READY_DELAY: '1', FAKE_TICK: '2', ...env }).map(([k, v]) => `${k}=${v}`),
    OpenStdin: true,
    StdinOnce: false,
    Tty: false,
    HostConfig: { Mounts: [{ Type: 'volume', Source: name, Target: '/data' }] },
  });
  containers.push(id);
  if (opts.start ?? true) await docker.startContainer(id);
  return { id, name };
}

async function until<T>(what: string, fn: () => Promise<T | undefined>, timeoutMs = 60_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

async function waitForLog(client: DockerClient, id: string, includes: string): Promise<LogLine> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    for await (const line of client.logs(id, { follow: true, tail: 'all', signal: controller.signal })) {
      if (line.text.includes(includes)) return line;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  throw new Error(`log line "${includes}" not seen`);
}

beforeAll(async () => {
  await docker.ping();
  expect(await docker.inspectImage(IMAGE), 'run `pnpm build:fake-game` first').not.toBeNull();
});

afterAll(async () => {
  const gone = (e: unknown) => {
    if (!isNotFound(e)) throw e;
  };
  // containers first: a volume in use cannot be removed
  const results = [
    ...(await Promise.allSettled(containers.map((id) => docker.removeContainer(id, { force: true }).catch(gone)))),
    ...(await Promise.allSettled(volumes.map((name) => docker.removeVolume(name).catch(gone)))),
  ];
  const failed = results.filter((r) => r.status === 'rejected');
  if (failed.length > 0)
    throw new Error(`cleanup failed for ${failed.length} resource(s): ${String(failed[0]?.reason)}`);
});

describe('docker client against the fake-game image', () => {
  it('reports the daemon, lists by label and inspects without Env', async () => {
    const info = await docker.info();
    expect(info.ServerVersion).toBeTruthy();
    expect(info.ApiVersion).toBeTruthy();
    expect(info.MemTotal).toBeGreaterThan(0);
    const { id } = await spawn();
    const listed = await docker.listContainers({ all: true, labels: RUN_LABELS });
    expect(listed.map((c) => c.Id)).toContain(id);
    const inspected = await docker.inspectContainer(id);
    expect(inspected.Config.Labels['gw-test-run']).toBe(run);
    expect(inspected.Config).not.toHaveProperty('Env');
    const vols = await docker.listVolumes(RUN_LABELS);
    expect(vols.length).toBeGreaterThan(0);
  });

  it('creates with a labelled volume, starts, and health becomes healthy', async () => {
    const { id } = await spawn();
    const health = await until('healthy', async () => {
      const state = (await docker.inspectContainer(id)).State;
      return state.Health?.Status === 'healthy' ? state.Health.Status : undefined;
    });
    expect(health).toBe('healthy');
  });

  it('logs with follow yields "Game server ready"', async () => {
    const { id } = await spawn();
    const line = await waitForLog(docker, id, 'Game server ready');
    expect(line.at).toMatch(/^\d{4}-\d\d-\d\dT[\d:]+\.\d{9}Z$/);
    expect(line.stream).toBe('stdout');
  });

  it('attachStdin "save" shows the save line in the logs', async () => {
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    const stdin = await docker.attachStdin(id);
    await stdin.write('save');
    stdin.close();
    const line = await waitForLog(docker, id, 'World saved');
    expect(line.text).toContain('/data/worlds/world.world');
  });

  it('exec returns the exit code and output', async () => {
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    const failed = await docker.exec(id, ['sh', '-c', 'exit 3'], { timeoutSec: 10 });
    expect(failed.exitCode).toBe(3);
    const ok = await docker.exec(id, ['sh', '-c', 'echo out; echo err >&2'], { timeoutSec: 10 });
    expect(ok).toEqual({ exitCode: 0, stdout: 'out\n', stderr: 'err\n' });
  });

  it('events yields start and die', async () => {
    const since = String(Math.floor(Date.now() / 1000) - 1);
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    await docker.stopContainer(id, 10);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    const seen: string[] = [];
    for await (const e of docker.events({ since, labels: RUN_LABELS, signal: controller.signal })) {
      if (e.id !== id) continue;
      seen.push(e.action);
      if (e.action === 'die') {
        expect(e.timeNano).toMatch(/^\d{19}$/);
        expect(e.labels['gw-test-run']).toBe(run);
        break;
      }
    }
    clearTimeout(timer);
    controller.abort();
    expect(seen).toContain('start');
    expect(seen).toContain('die');
  });

  it('aborting a running logs follow ends the loop without an error', async () => {
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    const controller = new AbortController();
    let count = 0;
    for await (const line of docker.logs(id, { follow: true, tail: 'all', signal: controller.signal })) {
      expect(line.at).toBeTruthy();
      count += 1;
      if (count === 2) setTimeout(() => controller.abort(), 50);
    }
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it('stopContainer(id, 10) ends with exit 0; a second stop is accepted (304)', async () => {
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    await docker.stopContainer(id, 10);
    expect((await docker.waitContainer(id)).exitCode).toBe(0);
    expect((await docker.inspectContainer(id)).State.ExitCode).toBe(0);
    await docker.stopContainer(id, 10);
  });

  it('after hang, stopContainer(id, 2) ends with exit 137', async () => {
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    const stdin = await docker.attachStdin(id);
    await stdin.write('hang');
    stdin.close();
    await waitForLog(docker, id, 'Hanging');
    await docker.stopContainer(id, 2);
    expect((await docker.waitContainer(id)).exitCode).toBe(137);
  });

  it('kills a running container', async () => {
    const { id } = await spawn();
    await waitForLog(docker, id, 'Game server ready');
    await docker.killContainer(id);
    expect((await docker.waitContainer(id)).exitCode).toBe(137);
  });

  it('inspectContainer of a missing id is isNotFound', async () => {
    const error = await docker.inspectContainer(`gw-test-${run}-missing`).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DockerError);
    expect(isNotFound(error)).toBe(true);
    expect(await docker.inspectImage(`gw-test-${run}-missing:none`)).toBeNull();
  });
});
