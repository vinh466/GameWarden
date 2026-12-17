import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Kysely } from 'kysely';

import { AccessService, type AccessSettingsStore } from './app/access.ts';
import { ActivityLog } from './app/activity.ts';
import { EventBus } from './app/events.ts';
import { loadConfig } from './config.ts';
import { buildServer } from './api/server.ts';
import { systemClock } from './infra/clock.ts';
import { openDb } from './infra/db/db.ts';
import { migrateToLatest } from './infra/db/migrate.ts';
import { createActivityStore } from './infra/db/repos/activity.ts';
import { createOperatorStore } from './infra/db/repos/operator.ts';
import { createSessionStore } from './infra/db/repos/sessions.ts';
import { deleteSetting, getSetting, setSetting } from './infra/db/repos/settings.ts';
import { createTokenStore } from './infra/db/repos/tokens.ts';
import type { DB } from './infra/db/schema.ts';
import { snapshotBeforeMigrate } from './infra/db/snapshot.ts';
import { randomId } from './infra/ids.ts';
import {
  generateApiToken,
  generatePassword,
  generateSessionToken,
  generateSetupToken,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from './infra/passwords.ts';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  let access: AccessService | undefined;
  const app = buildServer({ config, access: () => access });
  let db: Kysely<DB> | undefined;
  let closing = false;

  async function shutdown(): Promise<void> {
    if (closing) {
      return;
    }
    closing = true;
    await app.close();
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

    const settings: AccessSettingsStore = {
      get: (key) => getSetting<string>(database, key),
      set: (key, value) => setSetting(database, key, value),
      delete: (key) => deleteSetting(database, key),
    };
    const activity = new ActivityLog({
      store: createActivityStore(database),
      events: new EventBus(),
      clock: systemClock,
      newId: randomId,
    });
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
      logger: {
        warn: (fields, message) => app.log.warn(fields, message),
        error: (fields, message) => app.log.error(fields, message),
      },
      newId: randomId,
    });
    await accessService.initialize();
    access = accessService;
  } catch (error) {
    app.log.error({ err: error }, 'Database startup failed');
    await db?.destroy();
    await app.close();
    process.exit(1);
  }

  await app.listen({ host: config.bind, port: config.port });
  app.log.info(
    `GameWarden Core ${config.version} (${config.coreId}) listening on http://${config.bind}:${config.port}`,
  );
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
