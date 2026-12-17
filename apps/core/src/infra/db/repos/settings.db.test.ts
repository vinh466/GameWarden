import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type { Kysely } from 'kysely';

import { openDb } from '../db.ts';
import { migrateToLatest } from '../migrate.ts';
import type { DB } from '../schema.ts';
import { getSetting, setSetting } from './settings.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));

describe('settings repository', () => {
  let db: Kysely<DB> | undefined;

  afterEach(async () => {
    await db?.destroy();
    db = undefined;
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips an object value', async () => {
    const database = openDb(path.join(dir, 'settings', 'core.db'));
    db = database;
    await migrateToLatest(database);

    const value = { coreId: 'main', bind: '127.0.0.1', allow: ['10.0.0.0/8'], nested: { enabled: true } };
    await setSetting(database, 'core.settings', value);

    expect(await getSetting<typeof value>(database, 'core.settings')).toEqual(value);
  });
});
