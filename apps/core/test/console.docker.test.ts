// The console service against real Docker (fake-game image): history, input, resume through the gap read, restart.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { adapters, START } from './app-harness.ts';
import { createDockerClient, isNotFound } from '../src/infra/docker/client.ts';
import { DockerRuntime } from '../src/infra/docker/runtime.ts';
import { systemClock } from '../src/infra/clock.ts';
import { openDb } from '../src/infra/db/db.ts';
import { migrateToLatest } from '../src/infra/db/migrate.ts';
import { createActivityStore } from '../src/infra/db/repos/activity.ts';
import { createInstanceStore } from '../src/infra/db/repos/instances.ts';
import { createJobStore } from '../src/infra/db/repos/jobs.ts';
import { createScheduleStore } from '../src/infra/db/repos/schedules.ts';
import { createSecretStore } from '../src/infra/db/repos/secrets.ts';
import { generateSecret } from '../src/infra/secrets.ts';
import type { ConsoleEntry, ConsoleMessage } from '../src/app/console.ts';
import { createCore, type Core } from '../src/app/core.ts';
import type { InstanceRecord } from '../src/app/ports.ts';

const IMAGE = 'gamewarden-fake-game:test';
const OWNER = { 'io.github.vinh466.gamewarden.owner': 'test' };
const CORE_ID = `test-${randomBytes(3).toString('hex')}`;
const ID = 'console-one';
const RING = 5;
const docker = createDockerClient({ socketPath: process.env.DOCKER_SOCKET ?? '/var/run/docker.sock' });
const runtime = new DockerRuntime(docker, { coreId: CORE_ID });

const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-console-'));
let core: Core;
let closeDb: () => Promise<void>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, fn: () => T | undefined, timeoutMs = 30_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = fn();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

function watch(lastEventId?: string) {
  const messages: ConsoleMessage[] = [];
  const subscription = core.console.subscribe(ID, lastEventId, (message) => messages.push(message));
  const entries = (): ConsoleEntry[] => messages.flatMap((m) => (m.type === 'line' ? [m.entry] : []));
  return { messages, entries, close: () => subscription.close() };
}

const hasText = (entries: ConsoleEntry[], text: string) => entries.some((entry) => entry.text.includes(text));

beforeAll(async () => {
  const db = openDb(path.join(dir, 'core.db'));
  closeDb = () => db.destroy();
  await migrateToLatest(db);
  const instances = createInstanceStore(db, systemClock);
  core = createCore({
    settings: { gameBind: '127.0.0.1', defaultMemoryLimit: '', publicHost: 'localhost' },
    adapters,
    stores: {
      instances,
      secrets: createSecretStore(db),
      jobs: createJobStore(db),
      activity: createActivityStore(db),
      schedules: createScheduleStore(db),
    },
    runtime,
    clock: systemClock,
    newId: () => randomBytes(6).toString('hex'),
    generateSecret,
    probe: { isFree: () => Promise.resolve(true) },
    coreStartedAt: new Date(),
    consoleRingSize: RING,
  });
  const record: InstanceRecord = {
    id: ID,
    name: ID,
    adapterId: 'fake-game',
    imageRef: IMAGE,
    desired: 'running',
    state: 'running',
    flags: [],
    ports: [{ name: 'game', host: 27900, container: 27900, protocol: 'udp' }],
    settings: {},
    memoryLimit: null,
    installedAt: START,
    buildId: null,
    faultedReason: null,
    faultedAt: null,
    crashCount: 0,
    crashWindowStart: null,
    nextRestartAt: null,
    lastExitAt: null,
    lastExitCode: null,
    runningSince: null,
    lastStartedAt: null,
    createdAt: START,
    updatedAt: START,
  };
  await instances.insert(record);
  // Only the console service runs: the reconciler would try to manage the container.
  await core.console.start();
  await runtime.ensure(ID, {
    image: IMAGE,
    env: { FAKE_READY_DELAY: '1', FAKE_TICK: '1' },
    ports: [],
    volumes: [{ name: 'data', mountPath: '/data' }],
    memoryLimitBytes: 256 * 1024 * 1024,
    stopTimeoutSec: 10,
    labels: { ...OWNER },
  });
});

afterAll(async () => {
  core?.console.close();
  const gone = (error: unknown) => {
    if (!isNotFound(error)) throw error;
  };
  await docker.removeContainer(`gw-${CORE_ID}-${ID}`, { force: true }).catch(gone);
  await docker.removeVolume(`gw-${CORE_ID}-${ID}-data`).catch(gone);
  await closeDb?.();
  rmSync(dir, { recursive: true, force: true });
});

describe('console against real Docker', () => {
  it('shows the ready line, takes input, resumes through the gap read without a gap or a duplicate, survives a restart', async () => {
    const reference = watch();
    await runtime.start(ID);
    await until('the ready line', () => hasText(reference.entries(), 'Game server ready') || undefined);
    expect(reference.messages).toContainEqual({ type: 'state', running: true });

    await core.console.sendLine(ID, 'save', 'operator');
    await until('the save line', () => hasText(reference.entries(), "Saving world 'world' (command)") || undefined);

    // Disconnect after the first session; the game keeps logging while nobody listens.
    const first = watch();
    await until('first session lines', () => (first.entries().length >= RING ? true : undefined));
    const lastSeen = first.entries().at(-1)?.id;
    first.close();
    expect(lastSeen).toBeDefined();
    for (let i = 0; i < 4; i += 1) await core.console.sendLine(ID, 'save', 'operator');
    await until('eight more lines', () =>
      reference.entries().filter((e) => e.text.includes('World saved')).length >= 5 ? true : undefined,
    );

    const resumed = watch(lastSeen);
    await until('the resumed state', () => resumed.messages.find((m) => m.type === 'state'));
    await until('the resumed stream to catch up', () =>
      resumed.entries().at(-1)?.id === reference.entries().at(-1)?.id ? true : undefined,
    );
    const all = reference.entries();
    const after = all.slice(all.findIndex((entry) => entry.id === lastSeen) + 1);
    expect(after.length).toBeGreaterThan(RING); // more than the ring holds: the rest came from Docker's log
    expect(resumed.messages.some((m) => m.type === 'reset')).toBe(false);
    expect(resumed.entries().map((e) => e.id)).toEqual(after.map((e) => e.id));
    expect(resumed.entries().map((e) => e.text)).toEqual(after.map((e) => e.text));
    resumed.close();

    // Restart, then input again: the stdin handle of the old container is dropped.
    await core.console.sendLine(ID, 'save', 'operator');
    await runtime.stop(ID, 10);
    await until('the stopped state', () => reference.messages.findLast((m) => m.type === 'state' && !m.running));
    const before = reference.entries().length;
    await runtime.start(ID);
    await until(
      'the restarted ready line',
      () =>
        reference
          .entries()
          .slice(before)
          .some((e) => e.text.includes('Game server ready')) || undefined,
    );
    await core.console.sendLine(ID, 'save', 'operator');
    await until(
      'a save line after the restart',
      () =>
        reference
          .entries()
          .slice(before)
          .some((e) => e.text.includes('(command)')) || undefined,
    );
    const ids = reference.entries().map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    reference.close();
  });
});
