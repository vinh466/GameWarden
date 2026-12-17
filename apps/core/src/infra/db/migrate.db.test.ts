import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

import { openDb } from './db.ts';
import { migrateToLatest } from './migrate.ts';
import type { DB } from './schema.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));
const mvpTables = [
  'activity',
  'api_token',
  'instance',
  'instance_secret',
  'job',
  'job_log',
  'operator',
  'schedule',
  'session',
  'setting',
];

describe('migrateToLatest', () => {
  let db: Kysely<DB> | undefined;

  afterEach(async () => {
    await db?.destroy();
    db = undefined;
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('creates every MVP table from an empty file', async () => {
    const file = path.join(dir, 'tables', 'core.db');
    const database = openDb(file);
    db = database;

    const applied = await migrateToLatest(database);

    expect(applied).toEqual(['0001-initial', '0002-scheduler']);
    const result = await sql<{ name: string }>`select name from sqlite_master where type = 'table'`.execute(database);
    const names = result.rows.map((row) => row.name);
    expect(names).toEqual(expect.arrayContaining(mvpTables));
  });

  it('applies nothing on a second run', async () => {
    const file = path.join(dir, 'again', 'core.db');
    const database = openDb(file);
    db = database;

    await migrateToLatest(database);

    expect(await migrateToLatest(database)).toEqual([]);
  });

  it('creates the data root with mode 700 and the database file with mode 600', () => {
    const dataDir = path.join(dir, 'modes');
    const file = path.join(dataDir, 'core.db');
    db = openDb(file);

    expect(statSync(dataDir).mode & 0o777).toBe(0o700);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('rolls back a migration that creates a table and then throws', async () => {
    const file = path.join(dir, 'failed', 'core.db');
    const database = openDb(file);
    db = database;
    const failingMigration: Migration = {
      up: async (trx) => {
        await trx.schema
          .createTable('partial')
          .addColumn('id', 'text', (col) => col.primaryKey())
          .execute();
        throw new Error('boom');
      },
    };

    await expect(migrateToLatest(database, { '0001-failing': failingMigration })).rejects.toThrow('boom');

    const result = await sql<{ name: string }>`
      select name from sqlite_master where type = 'table' and name = 'partial'
    `.execute(database);
    expect(result.rows).toEqual([]);
  });
});
