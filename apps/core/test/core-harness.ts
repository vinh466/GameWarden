// Wires createCore to FakeRuntime, FakeClock and a temporary SQLite database, for reconciler tests.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createCore, type Core } from '../src/app/core.ts';
import { CONTRACT_LABEL } from '../src/app/jobs/install.ts';
import { imageRefOf } from '../src/app/spec.ts';
import { runStartup } from '../src/app/startup.ts';
import type { ActivityStore, InstanceRecord, InstanceStore, JobStore } from '../src/app/ports.ts';
import { openDb } from '../src/infra/db/db.ts';
import { migrateToLatest } from '../src/infra/db/migrate.ts';
import { createActivityStore } from '../src/infra/db/repos/activity.ts';
import { createInstanceStore } from '../src/infra/db/repos/instances.ts';
import { createJobStore } from '../src/infra/db/repos/jobs.ts';
import { createScheduleStore } from '../src/infra/db/repos/schedules.ts';
import { createSecretStore } from '../src/infra/db/repos/secrets.ts';
import { generateSecret } from '../src/infra/secrets.ts';
import { adapters, START } from './app-harness.ts';
import { FakeClock } from './fake-clock.ts';
import { FakeRuntime } from './fake-runtime.ts';

export const INSTANCE_ID = 'plain-one';

export interface CoreHarness {
  clock: FakeClock;
  runtime: FakeRuntime;
  instances: InstanceStore;
  jobs: JobStore;
  activity: ActivityStore;
  /** A new Core on the same database, runtime and clock (as after a Core restart). */
  newCore(coreStartedAt?: Date, options?: { consoleRingSize?: number; autoStopHours?: number }): Core;
  /** Inserts the installed instance `plain-one`, desired `running`. */
  insertRunning(): Promise<void>;
  /** Stops every Core (running the clock until the 10 s wait is over) and removes the database. */
  close(elapse: (seconds: number) => Promise<void>): Promise<void>;
}

export async function createCoreHarness(): Promise<CoreHarness> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));
  const db = openDb(path.join(dir, 'core.db'));
  await migrateToLatest(db);
  const clock = new FakeClock(START);
  const runtime = new FakeRuntime(clock);
  for (const adapter of adapters.values()) {
    runtime.setImageLabels(imageRefOf(adapter), { [CONTRACT_LABEL]: '1' });
  }
  const instances = createInstanceStore(db, clock);
  const jobs = createJobStore(db);
  const activity = createActivityStore(db);
  const schedules = createScheduleStore(db);
  const cores: Core[] = [];
  let n = 0;
  return {
    clock,
    runtime,
    instances,
    jobs,
    activity,
    newCore(coreStartedAt = clock.now(), options = {}) {
      const core = createCore({
        settings: {
          gameBind: '0.0.0.0',
          defaultMemoryLimit: '',
          publicHost: 'play.example',
          ...(options.autoStopHours === undefined ? {} : { autoStopHours: options.autoStopHours }),
        },
        adapters,
        stores: { instances, secrets: createSecretStore(db), jobs, activity, schedules },
        runtime,
        clock,
        newId: () => `rid${String(++n).padStart(5, '0')}`,
        generateSecret,
        probe: { isFree: () => Promise.resolve(true) },
        coreStartedAt,
        ...(options.consoleRingSize === undefined ? {} : { consoleRingSize: options.consoleRingSize }),
      });
      cores.push(core);
      // `start()` here runs the reconciler and scheduler only: the console watches runtime events on a stream of its
      // own, which would add to the reconciler tests' event-stream counts.
      return {
        ...core,
        start: async () => {
          await runStartup({ ctx: core.ctx, reconciler: core.reconciler });
          await core.scheduler.start();
        },
      };
    },
    async insertRunning() {
      const record: InstanceRecord = {
        id: INSTANCE_ID,
        name: INSTANCE_ID,
        adapterId: 'fake-game',
        imageRef: 'ghcr.io/vinh466/gamewarden/fake-game:0.2.0',
        desired: 'running',
        state: 'stopped',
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
    },
    async close(elapse) {
      // A running queue item may wait on the fake clock; `stop()` gives up after 10 s of it.
      await Promise.all([Promise.all(cores.map((core) => core.stop())), elapse(12)]);
      await db.destroy();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
