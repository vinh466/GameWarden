import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Kysely } from 'kysely';

import { AccessService, type AccessSettingsStore } from './app/access.ts';
import { createCore, type Core } from './app/core.ts';
import { loadConfig } from './config.ts';
import { buildServer } from './api/server.ts';
import { loadAdapters, type LoadAdaptersResult } from './infra/adapters.ts';
import { systemClock } from './infra/clock.ts';
import { assertCoreId, CORE_ID_SETTING } from './infra/core-id-guard.ts';
import { createDockerClient } from './infra/docker/client.ts';
import { DockerRuntime } from './infra/docker/runtime.ts';
import { createLogger } from './infra/log.ts';
import { createDoctor, maxAdapterStopTimeout, systemHostInputs } from './infra/doctor.ts';
import { createHostPortProbe } from './infra/host-ports.ts';
import { openDb } from './infra/db/db.ts';
import { migrateToLatest } from './infra/db/migrate.ts';
import { createActivityStore } from './infra/db/repos/activity.ts';
import { createInstanceStore } from './infra/db/repos/instances.ts';
import { createJobStore } from './infra/db/repos/jobs.ts';
import { createOperatorStore } from './infra/db/repos/operator.ts';
import { createScheduleStore } from './infra/db/repos/schedules.ts';
import { createSecretStore } from './infra/db/repos/secrets.ts';
import { createSessionStore } from './infra/db/repos/sessions.ts';
import { deleteSetting, getSetting, setSetting } from './infra/db/repos/settings.ts';
import { createTokenStore } from './infra/db/repos/tokens.ts';
import type { DB } from './infra/db/schema.ts';
import { snapshotBeforeMigrate } from './infra/db/snapshot.ts';
import { randomId } from './infra/ids.ts';
import { generateSecret } from './infra/secrets.ts';
import {
  generateApiToken,
  generatePassword,
  generateSessionToken,
  generateSetupToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from './infra/passwords.ts';

/** Tests only (startCore): shorten the restart announcement window. Never set in production. */
function testAnnounceWindowMs(): { announceWindowMs?: number } {
  const raw = process.env.GW_TEST_ANNOUNCE_WINDOW_MS;
  if (raw === undefined || raw === '') return {};
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return {};
  return { announceWindowMs: value };
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logging = createLogger(config);
  let access: AccessService | undefined;
  let db: Kysely<DB> | undefined;
  let core: Core | undefined;
  let catalog: LoadAdaptersResult | undefined;
  let doctor: ReturnType<typeof createDoctor> | undefined;
  let closing = false;
  const app = buildServer({
    config,
    loggerOptions: logging.logger,
    access: () => access,
    core: () => core,
    catalog: () => catalog,
    logRing: logging.logRing,
    doctor: () => doctor,
  });

  async function shutdown(): Promise<void> {
    if (closing) {
      return;
    }
    closing = true;
    // Nothing may act on a game from here on: stop the reconciler and close the queues before HTTP drains.
    core?.beginShutdown();
    await app.close();
    // Waits up to 10 s for running queue items; never stops a game (REQ-LC-008).
    await core?.stop();
    await db?.destroy();
    process.exit(0);
  }

  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });

  try {
    const dbFile = path.join(config.dataDir, 'core.db');
    const fileExisted = existsSync(dbFile);
    const database = openDb(dbFile);
    db = database;
    await snapshotBeforeMigrate(database, {
      dataDir: config.dataDir,
      version: config.version,
      fileExisted,
      log: app.log,
    });
    await migrateToLatest(database);
    // A data folder started with another Core id could stop that Core's containers: refuse before anything runs.
    await assertCoreId(database, config.coreId, config.dataDir);

    const settings: AccessSettingsStore = {
      get: (key) => getSetting<string>(database, key),
      set: (key, value) => setSetting(database, key, value),
      delete: (key) => deleteSetting(database, key),
    };
    // Read once, after migrations: the plans, the reconciler and the API all use this moment.
    const coreStartedAt = systemClock.now();
    const logger = {
      warn: (fields: Record<string, unknown>, message: string) => app.log.warn(fields, message),
      error: (fields: Record<string, unknown>, message: string) => app.log.error(fields, message),
    };
    const loaded = await loadAdapters({
      builtinDir: config.adaptersDir,
      localDir: path.join(config.dataDir, 'adapters'),
    });
    catalog = loaded;
    const { adapters, errors: adapterErrors } = loaded;
    for (const error of adapterErrors) {
      app.log.warn(
        { file: error.file, source: error.source, id: error.id, issues: error.issues },
        'Adapter not loaded',
      );
    }
    const dockerClient = createDockerClient({ socketPath: config.dockerSocket });
    const runtime = new DockerRuntime(dockerClient, {
      coreId: config.coreId,
    });
    doctor = createDoctor({
      ...systemHostInputs,
      docker: dockerClient,
      clock: systemClock,
      coreId: config.coreId,
      dataDir: config.dataDir,
      maxStopTimeoutSec: maxAdapterStopTimeout(adapters),
      instanceIds: async () => (await createInstanceStore(database, systemClock).list()).map((row) => row.id),
      storedCoreId: () => getSetting<string>(database, CORE_ID_SETTING),
    });
    const instanceCore = createCore({
      settings: {
        gameBind: config.gameBind,
        defaultMemoryLimit: config.defaultMemoryLimit,
        autoStopHours: config.autoStopHours,
        publicHost: config.publicHost,
        timeZone: config.timeZone,
      },
      adapters,
      stores: {
        instances: createInstanceStore(database, systemClock),
        secrets: createSecretStore(database),
        jobs: createJobStore(database),
        activity: createActivityStore(database),
        schedules: createScheduleStore(database),
      },
      runtime,
      clock: systemClock,
      newId: randomId,
      generateSecret,
      probe: createHostPortProbe(),
      coreStartedAt,
      logger,
      ...testAnnounceWindowMs(),
    });
    core = instanceCore;
    const { activity } = instanceCore;
    const accessService = new AccessService({
      stores: {
        operator: createOperatorStore(database),
        sessions: createSessionStore(database),
        tokens: createTokenStore(database),
        settings,
      },
      activity,
      crypto: {
        hashPassword,
        verifyPassword,
        sha256Hex,
        generateSetupToken,
        generateApiToken,
        generateSessionToken,
        generatePassword,
      },
      clock: systemClock,
      logger,
      newId: randomId,
    });
    await accessService.initialize();
    access = accessService;
    // Docker being down never fails startup: converge errors are logged and the 30 s sweep retries (lifecycle §8).
    await instanceCore.start();
  } catch (error) {
    app.log.error({ err: error }, 'Database startup failed');
    await db?.destroy();
    await app.close();
    process.exit(1);
  }

  try {
    await app.listen({ host: config.bind, port: config.port });
  } catch (error) {
    // The sweep timer and the Docker event socket would keep the process alive without an API.
    app.log.error({ err: error }, 'Listen failed');
    core?.beginShutdown();
    await core?.stop();
    await db?.destroy();
    process.exit(1);
  }
  app.log.info(
    `GameWarden Core ${config.version} (${config.coreId}) listening on http://${config.bind}:${config.port}`,
  );
  // The host doctor runs after listen, never awaited: one warn line per non-ok check and Core keeps serving.
  if (doctor) {
    void doctor
      .run()
      .then((checks) => {
        for (const check of checks) {
          if (check.status === 'ok') continue;
          app.log.warn(
            {
              check: check.id,
              status: check.status,
              detail: check.detail,
              ...(check.fix === undefined ? {} : { fix: check.fix }),
            },
            'Host doctor check not ok',
          );
        }
      })
      .catch((error: unknown) => {
        app.log.warn({ err: error }, 'Host doctor failed');
      });
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
