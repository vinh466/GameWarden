// Functional checks for one driver under Kysely.   node src/run.ts <node-sqlite|better-sqlite3>
import assert from 'node:assert/strict';
import { promises as fs, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import { FileMigrationProvider, Migrator } from 'kysely/migration';
import { DRIVERS, driverVersion, openKysely, openRaw, type DriverName } from './drivers.ts';

const warnings: string[] = [];
process.on('warning', (w) => warnings.push(`${w.name}: ${w.message}`));

const name = process.argv[2] as DriverName;
if (!DRIVERS.includes(name)) throw new Error(`usage: node src/run.ts <${DRIVERS.join('|')}>`);

const dir = mkdtempSync(path.join(tmpdir(), 'gw-s2-'));
const file = path.join(dir, 'test.db');
const results: { check: string; ok: boolean; detail: string }[] = [];

async function check(check: string, fn: () => Promise<string> | string): Promise<void> {
  try {
    results.push({ check, ok: true, detail: await fn() });
  } catch (e) {
    results.push({ check, ok: false, detail: `FAILED: ${(e as Error).message}` });
  }
}

/** Runs fn and describes what it threw, or 'no error' (an observation, not a pass/fail). */
function observe(fn: () => unknown): string {
  try {
    const v = fn();
    return `no error, got ${fmt(v)}`;
  } catch (e) {
    const err = e as Error & { code?: string; errcode?: number; errstr?: string };
    return `threw ${err.constructor.name} code=${err.code ?? '-'} errcode=${err.errcode ?? '-'}: ${err.message}`;
  }
}
async function observeAsync(fn: () => Promise<unknown>): Promise<string> {
  try {
    return `no error, got ${fmt(await fn())}`;
  } catch (e) {
    const err = e as Error & { code?: string; errcode?: number };
    return `threw ${err.constructor.name} code=${err.code ?? '-'} errcode=${err.errcode ?? '-'}: ${err.message}`;
  }
}
const fmt = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));

// S2_STATEMENT_CACHE=100 runs the node-sqlite checks with the adapter's statement cache on.
const statementCache = Number(process.env.S2_STATEMENT_CACHE ?? 0);
const { db, raw } = openKysely(name, file, { statementCache });
const migrationFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
const migrator = new Migrator({ db, provider: new FileMigrationProvider({ fs, path, migrationFolder }) });

await check('versions', () => {
  const v = raw.get('select sqlite_version() as v') as { v: string };
  return `${driverVersion(name)}, SQLite ${v.v}, Node ${process.version}, ABI ${process.versions.modules}`;
});

await check('pragmas', async () => {
  const read = async (p: string) =>
    (await sql.raw<Record<string, unknown>>(`pragma ${p}`).execute(db)).rows[0];
  const out = {
    journal_mode: await read('journal_mode'),
    synchronous: await read('synchronous'),
    foreign_keys: await read('foreign_keys'),
    busy_timeout: await read('busy_timeout'),
  };
  assert.equal(Object.values(out.journal_mode!)[0], 'wal');
  assert.equal(Object.values(out.foreign_keys!)[0], 1);
  assert.equal(Object.values(out.busy_timeout!)[0], 5000);
  return fmt(out);
});

await check('migrator up/down/up (FileMigrationProvider, .ts files)', async () => {
  const up1 = await migrator.migrateToLatest();
  if (up1.error) throw up1.error;
  const down1 = await migrator.migrateDown();
  if (down1.error) throw down1.error;
  const down2 = await migrator.migrateDown();
  if (down2.error) throw down2.error;
  const tables = (await db.introspection.getTables()).map((t) => t.name);
  assert.deepEqual(tables, []);
  const up2 = await migrator.migrateToLatest();
  if (up2.error) throw up2.error;
  const names = (r: typeof up1) => r.results!.map((m) => `${m.migrationName}:${m.direction}:${m.status}`);
  return [...names(up1), ...names(down1), ...names(down2), ...names(up2)].join(', ');
});

const BIG = 2n ** 60n + 1n; // 1152921504606846977, > 2^53
const STEAM = '76561198000000001';
const now = new Date('2026-12-07T15:00:00.123Z');

await check('typed CRUD + insert returning', async () => {
  const ins = await db
    .insertInto('player')
    .values({
      name: 'alice',
      big: BIG,
      steam_id: STEAM,
      is_admin: 1,
      settings: JSON.stringify({ lang: 'vi', slots: [1, 2], nested: { ok: true } }),
      created_at: now.toISOString(),
    })
    .returning(['id'])
    .executeTakeFirstOrThrow();
  const upd = await db.updateTable('player').set({ name: 'alice2' }).where('id', '=', ins.id).executeTakeFirst();
  const sel = await db.selectFrom('player').select(['id', 'name', 'steam_id']).where('id', '=', ins.id).executeTakeFirstOrThrow();
  assert.equal(sel.name, 'alice2');
  await db.insertInto('player').values({ name: 'bob', big: 1n, steam_id: '1', is_admin: 0, settings: '{}', created_at: now.toISOString() }).execute();
  const del = await db.deleteFrom('player').where('name', '=', 'bob').executeTakeFirst();
  assert.equal(del.numDeletedRows, 1n);
  return `insert returning id=${ins.id}; update numUpdatedRows=${upd.numUpdatedRows}; delete numDeletedRows=${del.numDeletedRows}; select ${fmt(sel)}`;
});

await check('foreign_keys enforced', async () =>
  observeAsync(() => db.insertInto('session').values({ player_id: 999, note: null }).execute()),
);

await check('unique violation error shape', async () =>
  observeAsync(() =>
    db.insertInto('player').values({ name: 'alice2', big: 1n, steam_id: '2', is_admin: 0, settings: '{}', created_at: '' }).execute(),
  ),
);

await check('transaction commit and rollback', async () => {
  await db.transaction().execute(async (trx) => {
    await trx.insertInto('item').values({ n: 1, label: 'committed' }).execute();
  });
  await db
    .transaction()
    .execute(async (trx) => {
      await trx.insertInto('item').values({ n: 2, label: 'rolled back' }).execute();
      throw new Error('boom');
    })
    .catch(() => undefined);
  const rows = await db.selectFrom('item').select('label').execute();
  assert.deepEqual(rows.map((r) => r.label), ['committed']);
  // Controlled transaction with a savepoint.
  const trx = await db.startTransaction().execute();
  await trx.insertInto('item').values({ n: 3, label: 'kept' }).execute();
  const sp = await trx.savepoint('sp1').execute();
  await sp.insertInto('item').values({ n: 4, label: 'undone' }).execute();
  await sp.rollbackToSavepoint('sp1').execute();
  await trx.commit().execute();
  const after = (await db.selectFrom('item').select('label').orderBy('id').execute()).map((r) => r.label);
  assert.deepEqual(after, ['committed', 'kept']);
  await db.deleteFrom('item').execute();
  return `commit visible, rollback invisible, savepoint rollback ok: ${fmt(after)}`;
});

await check('JSON text round trip + json_extract', async () => {
  const r = await db
    .selectFrom('player')
    .select(['settings', sql<string>`json_extract(settings, '$.lang')`.as('lang'), sql<number>`json_extract(settings, '$.nested.ok')`.as('nested_ok')])
    .executeTakeFirstOrThrow();
  assert.deepEqual(JSON.parse(r.settings), { lang: 'vi', slots: [1, 2], nested: { ok: true } });
  return `parsed ok; json_extract lang=${fmt(r.lang)} nested.ok=${fmt(r.nested_ok)} (JSON true -> ${typeof r.nested_ok})`;
});

await check('integers > 2^53, default mode', async () => {
  const how = await observeAsync(async () => (await db.selectFrom('player').select('big').executeTakeFirstOrThrow()).big);
  return `stored ${BIG}n; read without bigint mode: ${how}`;
});

await check('integers > 2^53, bigint mode', async () => {
  const k = openKysely(name, file, { bigints: true });
  const r = await k.db.selectFrom('player').select(['id', 'big']).executeTakeFirstOrThrow();
  await k.db.destroy();
  assert.equal(r.big, BIG);
  return `exact: big=${fmt(r.big)}; note id comes back as ${typeof r.id} too`;
});

await check('SteamID64 as TEXT', async () => {
  const r = await db.selectFrom('player').select('steam_id').where('steam_id', '=', STEAM).executeTakeFirstOrThrow();
  assert.equal(r.steam_id, STEAM);
  return 'exact, no bigint needed';
});

await check('booleans', async () => {
  const bind = await observeAsync(() =>
    db.insertInto('player').values({ name: 'boolbind', big: 1n, steam_id: '3', is_admin: true as unknown as number, settings: '{}', created_at: '' }).execute(),
  );
  const r = await db.selectFrom('player').select('is_admin').where('name', '=', 'alice2').executeTakeFirstOrThrow();
  return `bind JS true: ${bind}; read 1 back as ${typeof r.is_admin} ${r.is_admin}`;
});

await check('dates', async () => {
  const bind = await observeAsync(() =>
    db.insertInto('player').values({ name: 'datebind', big: 1n, steam_id: '4', is_admin: 0, settings: '{}', created_at: now as unknown as string }).execute(),
  );
  const r = await db.selectFrom('player').select('created_at').where('name', '=', 'alice2').executeTakeFirstOrThrow();
  assert.equal(new Date(r.created_at).getTime(), now.getTime());
  return `bind JS Date: ${bind}; ISO text round trip exact (${r.created_at})`;
});

await check('JS number binding (typeof ?)', async () => {
  const t = await sql<{ t3: string; t35: string; tb: string }>`select typeof(${3}) as t3, typeof(${3.5}) as t35, typeof(${3n}) as tb`.execute(db);
  // Writing the number 3 into a TEXT column, then comparing a TEXT column with a number.
  await db.insertInto('item').values({ n: 1, label: 3 as unknown as string }).execute();
  const stored = await db.selectFrom('item').select('label').executeTakeFirstOrThrow();
  const lim = await db.selectFrom('item').selectAll().limit(1).offset(0).execute();
  await db.deleteFrom('item').execute();
  return `typeof(3)=${t.rows[0]!.t3}, typeof(3.5)=${t.rows[0]!.t35}, typeof(3n)=${t.rows[0]!.tb}; number 3 into TEXT column stored as ${fmt(stored.label)}; limit/offset numbers ok (${lim.length} row)`;
});

if (name === 'node-sqlite') {
  await check('node-sqlite adapter integerNumbers option', async () => {
    const k = openKysely(name, file, { integerNumbers: true });
    const t = await sql<{ t3: string }>`select typeof(${3}) as t3`.execute(k.db);
    await k.db.destroy();
    return `typeof(3)=${t.rows[0]!.t3}`;
  });
  await check('Database vs DatabaseSync export', async () => {
    const mod = (await import('node:sqlite')) as Record<string, unknown>;
    return `Database is ${typeof mod.Database}, DatabaseSync === Database: ${mod.DatabaseSync === mod.Database}`;
  });
}

await check('second connection: read during open write tx, then write -> SQLITE_BUSY', async () => {
  const other = openRaw(name, file, { busyTimeoutMs: 250 });
  const count = () => (other.get('select count(*) as c from item') as { c: number | bigint }).c;
  const trx = await db.startTransaction().execute();
  await trx.insertInto('item').values({ n: 1, label: 'in tx' }).execute(); // takes the write lock
  let t = performance.now();
  const seen = count();
  const readMs = performance.now() - t;
  t = performance.now();
  const busy = observe(() => other.run('insert into item (n, label) values (?, ?)', 9, 'other'));
  const busyMs = performance.now() - t;
  await trx.commit().execute();
  const after = count();
  other.close();
  await db.deleteFrom('item').execute();
  return `read during tx saw ${seen} rows in ${readMs.toFixed(2)} ms (snapshot, not blocked); write from second connection with busy_timeout=250: ${busy} after ${busyMs.toFixed(0)} ms (event loop blocked meanwhile); after commit saw ${after}`;
});

await db.destroy();
rmSync(dir, { recursive: true, force: true });

results.push({ check: 'process warnings', ok: true, detail: warnings.length ? warnings.join(' | ') : 'none' });
console.log(`\n== ${name}${statementCache ? ` (statement cache ${statementCache})` : ''} ==`);
for (const r of results) console.log(`- [${r.ok ? 'ok' : 'FAIL'}] ${r.check}: ${r.detail}`);
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
