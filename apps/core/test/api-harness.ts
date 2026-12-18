// Wires Core and Access to FakeRuntime, FakeClock, a temporary database and the API server for inject() tests.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import type { CoreEvent } from '@gamewarden/contracts';

import { AccessService, type AccessSettingsStore } from '../src/app/access.ts';
import { createCore, type Core } from '../src/app/core.ts';
import { CONTRACT_LABEL } from '../src/app/jobs/install.ts';
import type { ActivityEntry, Doctor } from '../src/app/ports.ts';
import type { AdapterCatalog } from '../src/app/reads.ts';
import { imageRefOf } from '../src/app/spec.ts';
import { buildServer } from '../src/api/server.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { loadAdapters } from '../src/infra/adapters.ts';
import { LogRing } from '../src/infra/log.ts';
import { openDb } from '../src/infra/db/db.ts';
import { migrateToLatest } from '../src/infra/db/migrate.ts';
import { createActivityStore } from '../src/infra/db/repos/activity.ts';
import { createInstanceStore } from '../src/infra/db/repos/instances.ts';
import { createJobStore } from '../src/infra/db/repos/jobs.ts';
import { createOperatorStore } from '../src/infra/db/repos/operator.ts';
import { createScheduleStore } from '../src/infra/db/repos/schedules.ts';
import { createSecretStore } from '../src/infra/db/repos/secrets.ts';
import { createSessionStore } from '../src/infra/db/repos/sessions.ts';
import { deleteSetting, getSetting, setSetting } from '../src/infra/db/repos/settings.ts';
import { createTokenStore } from '../src/infra/db/repos/tokens.ts';
import type { DB } from '../src/infra/db/schema.ts';
import { randomId } from '../src/infra/ids.ts';
import {
  generateApiToken,
  generatePassword,
  generateSessionToken,
  generateSetupToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../src/infra/passwords.ts';
import { generateSecret } from '../src/infra/secrets.ts';
import { FakeClock } from './fake-clock.ts';
import { FakeRuntime } from './fake-runtime.ts';

const START = new Date('2026-01-01T00:00:00.000Z');
const adaptersDir = path.resolve(import.meta.dirname, '../../../adapters');

const silentLogger: FastifyBaseLogger = {
  level: 'silent',
  trace: () => undefined,
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  fatal: () => undefined,
  silent: () => undefined,
  child: () => silentLogger,
};

export interface CapturedLog {
  fields: Record<string, unknown>;
  message: string;
}

export interface ApiHarness {
  dir: string;
  db: Kysely<DB>;
  app: FastifyInstance;
  access: AccessService;
  core: Core;
  catalog: AdapterCatalog;
  clock: FakeClock;
  config: Config;
  runtime: FakeRuntime;
  logRing: LogRing;
  doctor: Doctor;
  events: CoreEvent[];
  logs: CapturedLog[];
  drive(maxSeconds?: number): Promise<void>;
  elapse(seconds: number): Promise<void>;
  activityRows(): ReturnType<Core['activity']['list']>;
  /** Inserts an activity row straight into the store, bypassing ActivityLog's command-side redaction. */
  insertRawActivity(entry: ActivityEntry): Promise<void>;
  close(): Promise<void>;
}

export interface ApiHarnessOptions {
  env?: Record<string, string>;
  builtinAdaptersDir?: string;
  localAdaptersDir?: string;
  publicHost?: string;
  logRing?: LogRing;
  doctor?: Doctor;
  /** Tests only: shorten the restart announcement window. */
  announceWindowMs?: number;
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function createApiHarness(options: ApiHarnessOptions = {}): Promise<ApiHarness> {
  const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-api-'));
  const config = loadConfig({
    GW_LOG_LEVEL: 'error',
    GW_PUBLIC_HOST: options.publicHost ?? 'play.example',
    ...options.env,
  });
  const clock = new FakeClock(START);
  const db = openDb(path.join(dir, 'core.db'));
  await migrateToLatest(db);
  const loaded = await loadAdapters({
    builtinDir: options.builtinAdaptersDir ?? adaptersDir,
    localDir: options.localAdaptersDir ?? path.join(adaptersDir, '.none'),
  });
  const catalog: AdapterCatalog = loaded;
  const runtime = new FakeRuntime(clock);
  for (const adapter of loaded.adapters.values()) {
    runtime.setImageLabels(imageRefOf(adapter), { [CONTRACT_LABEL]: '1' });
  }
  const logRing = options.logRing ?? new LogRing();
  const doctor: Doctor = options.doctor ?? {
    run: () => Promise.resolve([{ id: 'docker-api', status: 'ok', detail: 'test' }]),
  };
  const logs: CapturedLog[] = [];
  const events: CoreEvent[] = [];
  const activityStore = createActivityStore(db);
  const core = createCore({
    settings: {
      gameBind: '0.0.0.0',
      defaultMemoryLimit: '',
      publicHost: config.publicHost,
      timeZone: config.timeZone,
    },
    adapters: loaded.adapters,
    stores: {
      instances: createInstanceStore(db, clock),
      secrets: createSecretStore(db),
      jobs: createJobStore(db),
      activity: activityStore,
      schedules: createScheduleStore(db),
    },
    runtime,
    clock,
    newId: randomId,
    generateSecret,
    probe: { isFree: () => Promise.resolve(true) },
    coreStartedAt: clock.now(),
    ...(options.announceWindowMs === undefined ? {} : { announceWindowMs: options.announceWindowMs }),
  });
  core.events.subscribe((event) => events.push(event));
  const settings: AccessSettingsStore = {
    get: (key) => getSetting<string>(db, key),
    set: (key, value) => setSetting(db, key, value),
    delete: (key) => deleteSetting(db, key),
  };
  const access = new AccessService({
    stores: {
      operator: createOperatorStore(db),
      sessions: createSessionStore(db),
      tokens: createTokenStore(db),
      settings,
    },
    activity: core.activity,
    crypto: {
      hashPassword,
      verifyPassword,
      sha256Hex,
      generateSetupToken,
      generateApiToken,
      generateSessionToken,
      generatePassword,
    },
    clock,
    logger: {
      warn: (fields, message) => {
        logs.push({ fields, message });
      },
      error: (fields, message) => {
        logs.push({ fields, message });
      },
    },
    newId: randomId,
  });
  const app = buildServer({
    config,
    logger: silentLogger,
    access,
    core,
    catalog,
    logRing,
    doctor,
  });

  async function drive(maxSeconds = 4000): Promise<void> {
    let idle = false;
    void core.ctx.queues.idle().then(() => {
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
    dir,
    db,
    app,
    access,
    core,
    catalog,
    clock,
    config,
    runtime,
    logRing,
    doctor,
    events,
    logs,
    drive,
    elapse,
    activityRows: () => core.activity.list(),
    insertRawActivity: (entry) => activityStore.insert(entry),
    async close() {
      // Let an install or command left pending by a test finish so it does not hold the host download lock.
      await drive().catch(() => undefined);
      core.beginShutdown();
      await app.close();
      await db.destroy();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
