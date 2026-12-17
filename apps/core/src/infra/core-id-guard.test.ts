import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assertCoreId } from './core-id-guard.ts';
import { openDb } from './db/db.ts';
import { migrateToLatest } from './db/migrate.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('assertCoreId (REQ-OPS-007)', () => {
  it('stores the id on the first start, accepts it again and refuses another, naming both and the folder', async () => {
    const db = openDb(path.join(dir, 'core.db'));
    await migrateToLatest(db);
    await assertCoreId(db, 'dev', dir);
    await assertCoreId(db, 'dev', dir);
    const error = await assertCoreId(db, 'main', dir).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toContain('"dev"');
    expect(error?.message).toContain('"main"');
    expect(error?.message).toContain(dir);
    await db.destroy();
  });
});
