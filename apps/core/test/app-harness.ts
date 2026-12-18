// Wires the app layer to FakeRuntime, FakeClock and a temporary SQLite database, for command and job tests.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CoreEvent } from '@gamewarden/contracts';

import { ActivityLog } from '../src/app/activity.ts';
import { createCommands } from '../src/app/commands.ts';
import { attachConverge } from '../src/app/converge.ts';
import { createContext, type AppContext } from '../src/app/context.ts';
import { EventBus } from '../src/app/events.ts';
import { CONTRACT_LABEL } from '../src/app/jobs/install.ts';
import { JobRunner } from '../src/app/jobs/runner.ts';
import type { ActivityEntry, HostPortProbe, InstanceRecord } from '../src/app/ports.ts';
import { InstanceQueues } from '../src/app/queue.ts';
import { imageRefOf } from '../src/app/spec.ts';
import { loadAdapters } from '../src/infra/adapters.ts';
import { openDb } from '../src/infra/db/db.ts';
import { migrateToLatest } from '../src/infra/db/migrate.ts';
import { createActivityStore } from '../src/infra/db/repos/activity.ts';
import { createInstanceStore } from '../src/infra/db/repos/instances.ts';
import { createJobStore } from '../src/infra/db/repos/jobs.ts';
import { createScheduleStore } from '../src/infra/db/repos/schedules.ts';
import { createSecretStore } from '../src/infra/db/repos/secrets.ts';
import { generateSecret } from '../src/infra/secrets.ts';
import { FakeClock } from './fake-clock.ts';
import { FakeRuntime } from './fake-runtime.ts';

export const START = new Date('2026-01-01T00:00:00.000Z');

const adaptersDir = path.resolve(import.meta.dirname, '../../../adapters');
const loaded = await loadAdapters({ builtinDir: adaptersDir, localDir: path.join(adaptersDir, '.none') });

/** The repository's built-in adapters (fake-game, palworld). */
export const adapters = loaded.adapters;

/** Lets pending promise chains run; no fake-clock timer is touched. */
export const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export interface Harness {
  ctx: AppContext;
  commands: ReturnType<typeof createCommands>;
  clock: FakeClock;
  runtime: FakeRuntime;
  events: CoreEvent[];
  /** Newest first. */
  activityRows(): Promise<ActivityEntry[]>;
  takenPorts: Set<string>;
  /** Moves the fake clock in 1 s steps until every queue is empty. */
  drive(maxSeconds?: number): Promise<void>;
  /** Runs `seconds` of fake time (queues keep working). */
  elapse(seconds: number): Promise<void>;
  insertInstance(overrides?: Partial<InstanceRecord>): Promise<InstanceRecord>;
  close(): Promise<void>;
}

export async function createHarness(): Promise<Harness> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));
  const db = openDb(path.join(dir, 'core.db'));
  await migrateToLatest(db);
  const clock = new FakeClock(START);
  const runtime = new FakeRuntime(clock);
  for (const adapter of loaded.adapters.values()) {
    runtime.setImageLabels(imageRefOf(adapter), { [CONTRACT_LABEL]: '1' });
  }
  const bus = new EventBus();
  const events: CoreEvent[] = [];
  bus.subscribe((event) => events.push(event));
  let n = 0;
  const newId = (): string => `id${String(++n).padStart(4, '0')}`;
  const instances = createInstanceStore(db, clock);
  const jobs = createJobStore(db);
  const activityStore = createActivityStore(db);
  const activity = new ActivityLog({ store: activityStore, events: bus, clock, newId });
  const takenPorts = new Set<string>();
  const probe: HostPortProbe = {
    isFree: (port, protocol) => Promise.resolve(!takenPorts.has(`${port}/${protocol}`)),
  };
  const ctx = createContext({
    settings: { gameBind: '0.0.0.0', defaultMemoryLimit: '', publicHost: 'play.example' },
    adapters: loaded.adapters,
    instances,
    secrets: createSecretStore(db),
    jobs,
    schedules: createScheduleStore(db),
    runtime,
    runner: new JobRunner({ jobs, activity, events: bus, clock, newId }),
    queues: new InstanceQueues(),
    events: bus,
    activity,
    clock,
    newId,
    generateSecret,
    probe,
    coreStartedAt: START,
  });
  attachConverge(ctx);

  async function drive(maxSeconds = 4000): Promise<void> {
    let idle = false;
    void ctx.queues.idle().then(() => {
      idle = true;
    });
    for (let i = 0; i < maxSeconds && !idle; i += 1) {
      await settle();
      if (idle) break;
      clock.advance(1000);
    }
    await settle();
    if (!idle) throw new Error(`queues still busy after ${maxSeconds} fake seconds`);
  }

  async function elapse(seconds: number): Promise<void> {
    for (let i = 0; i < seconds; i += 1) {
      await settle();
      clock.advance(1000);
    }
    await settle();
  }

  return {
    ctx,
    commands: createCommands(ctx),
    clock,
    runtime,
    events,
    activityRows: () => activityStore.list(),
    takenPorts,
    drive,
    elapse,
    async insertInstance(overrides = {}) {
      const adapter = loaded.adapters.get('fake-game');
      if (!adapter) throw new Error('fake-game adapter missing');
      const record: InstanceRecord = {
        id: 'plain-one',
        name: 'plain-one',
        adapterId: 'fake-game',
        imageRef: 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0',
        desired: 'stopped',
        state: 'not-installed',
        flags: [],
        ports: [{ name: 'game', host: 27900, container: 27900, protocol: 'udp' }],
        settings: {},
        memoryLimit: null,
        installedAt: null,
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
        createdAt: clock.now(),
        updatedAt: clock.now(),
        ...overrides,
      };
      await instances.insert(record);
      return record;
    },
    async close() {
      await db.destroy();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
