import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Kysely } from 'kysely';

import { loadConfig } from './config.ts';
import { buildServer } from './api/server.ts';
import { openDb } from './infra/db/db.ts';
import { migrateToLatest } from './infra/db/migrate.ts';
import type { DB } from './infra/db/schema.ts';
import { snapshotBeforeMigrate } from './infra/db/snapshot.ts';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const app = buildServer({ config });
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
