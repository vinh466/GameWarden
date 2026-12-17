import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

import { openDb } from './db.ts';
import { migrateToLatest } from './migrate.ts';
import { migrations } from './migrations/index.ts';
import { snapshotBeforeMigrate } from './snapshot.ts';
import type { DB } from './schema.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));

const secondMigration: Migration = {
  up: async (db) => {
    await db.schema
      .createTable('test_only')
      .addColumn('id', 'text', (col) => col.primaryKey())
      .execute();
  },
};

const migrationsWithSecond: Record<string, Migration> = {
  ...migrations,
  '0002-test': secondMigration,
};

describe('snapshotBeforeMigrate', () => {
  let db: Kysely<DB> | undefined;

  afterEach(async () => {
    await db?.destroy();
    db = undefined;
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('does not create a snapshot for a new file', async () => {
    const dataDir = path.join(dir, 'new');
    const file = path.join(dataDir, 'core.db');
    const fileExisted = existsSync(file);
    const database = openDb(file);
    db = database;

    const snapshot = await snapshotBeforeMigrate(database, {
      dataDir,
      version: '0.1.0',
      fileExisted,
      now: new Date('2026-12-17T00:00:00Z'),
    });

    expect(snapshot).toBeNull();
    expect(existsSync(path.join(dataDir, 'backups', 'core'))).toBe(false);
  });

  it('creates a snapshot when a migration is pending on an existing file', async () => {
    const dataDir = path.join(dir, 'pending');
    const file = path.join(dataDir, 'core.db');
    const database = openDb(file);
    db = database;
    await migrateToLatest(database);

    const snapshot = await snapshotBeforeMigrate(database, {
      dataDir,
      version: '0.2.0',
      fileExisted: true,
      migrations: migrationsWithSecond,
      now: new Date('2026-12-17T03:04:05Z'),
    });

    const expected = path.join(dataDir, 'backups', 'core', 'pre-0.2.0-20261217T030405Z.db');
    expect(snapshot).toBe(expected);
    expect(existsSync(expected)).toBe(true);
    expect(statSync(expected).mode & 0o777).toBe(0o600);
    const snapshotDb = new DatabaseSync(expected, { readOnly: true });
    try {
      const row = snapshotDb.prepare("select name from sqlite_master where type = 'table' and name = 'setting'").get();
      expect(row).toEqual({ name: 'setting' });
    } finally {
      snapshotDb.close();
    }
    expect(await migrateToLatest(database, migrationsWithSecond)).toEqual(['0002-test']);
    expect(
      await snapshotBeforeMigrate(database, {
        dataDir,
        version: '0.2.0',
        fileExisted: true,
        migrations: migrationsWithSecond,
        now: new Date('2026-12-17T03:04:05Z'),
      }),
    ).toBeNull();
  });

  it('skips a snapshot when one already exists for the same version', async () => {
    const dataDir = path.join(dir, 'existing');
    const file = path.join(dataDir, 'core.db');
    const database = openDb(file);
    db = database;
    await migrateToLatest(database);

    const first = await snapshotBeforeMigrate(database, {
      dataDir,
      version: '0.2.0',
      fileExisted: true,
      migrations: migrationsWithSecond,
      now: new Date('2026-12-17T03:04:05Z'),
    });
    const logs: string[] = [];
    const second = await snapshotBeforeMigrate(database, {
      dataDir,
      version: '0.2.0',
      fileExisted: true,
      migrations: migrationsWithSecond,
      now: new Date('2026-12-17T04:05:06Z'),
      log: { info: (message) => logs.push(message) },
    });

    const expected = path.join(dataDir, 'backups', 'core', 'pre-0.2.0-20261217T030405Z.db');
    expect(first).toBe(expected);
    expect(second).toBeNull();
    expect(readdirSync(path.join(dataDir, 'backups', 'core'))).toEqual(['pre-0.2.0-20261217T030405Z.db']);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('pre-0.2.0-20261217T030405Z.db');
  });

  it('keeps only the newest 5 snapshots', async () => {
    const dataDir = path.join(dir, 'prune');
    const file = path.join(dataDir, 'core.db');
    const database = openDb(file);
    db = database;
    await migrateToLatest(database);

    for (let day = 1; day <= 6; day++) {
      await snapshotBeforeMigrate(database, {
        dataDir,
        version: `0.2.${day}`,
        fileExisted: true,
        migrations: migrationsWithSecond,
        now: new Date(`2026-12-0${day}T00:00:00Z`),
      });
    }

    const files = readdirSync(path.join(dataDir, 'backups', 'core')).sort();
    expect(files).toEqual([
      'pre-0.2.2-20261202T000000Z.db',
      'pre-0.2.3-20261203T000000Z.db',
      'pre-0.2.4-20261204T000000Z.db',
      'pre-0.2.5-20261205T000000Z.db',
      'pre-0.2.6-20261206T000000Z.db',
    ]);
  });
});
