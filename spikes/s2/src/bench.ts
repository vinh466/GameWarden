// Tiny benchmark for one driver.   node src/bench.ts <node-sqlite|better-sqlite3> [rounds]
// 10k inserts in one transaction and 10k point selects, through the raw driver and through Kysely,
// plus how long the event loop is blocked while Kysely runs the 10k-insert transaction.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DRIVERS, openKysely, type DriverName, type OpenOptions } from './drivers.ts';

const name = process.argv[2] as DriverName;
if (!DRIVERS.includes(name)) throw new Error(`usage: node src/bench.ts <${DRIVERS.join('|')}> [rounds]`);
const rounds = Number(process.argv[3] ?? 5);
const N = 10_000;

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const ms = (x: number) => `${x.toFixed(1)} ms`;

async function round(opts: OpenOptions) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gw-s2-bench-'));
  const { db, raw } = openKysely(name, path.join(dir, 'bench.db'), opts);
  raw.exec('create table item (id integer primary key, n integer not null, label text not null)');
  const out: Record<string, number> = {};

  // Raw driver, one reused prepared statement.
  let t = performance.now();
  raw.exec('begin');
  const ins = raw.prepare('insert into item (n, label) values (?, ?)');
  for (let i = 0; i < N; i++) ins.run(i, `label ${i}`);
  raw.exec('commit');
  out['raw: 10k inserts, 1 tx'] = performance.now() - t;

  t = performance.now();
  const sel = raw.prepare('select id, n, label from item where id = ?');
  for (let i = 1; i <= N; i++) sel.get(i);
  out['raw: 10k point selects'] = performance.now() - t;
  raw.exec('delete from item');

  // Kysely, one awaited query per row, inside one transaction. A timer queued just before shows how long
  // the event loop is blocked: Kysely's awaits on a synchronous driver only run microtasks.
  let timerLag = -1;
  const scheduled = performance.now();
  setTimeout(() => (timerLag = performance.now() - scheduled), 0);
  t = performance.now();
  await db.transaction().execute(async (trx) => {
    for (let i = 0; i < N; i++) await trx.insertInto('item').values({ n: i, label: `label ${i}` }).execute();
  });
  out['kysely: 10k inserts, 1 tx'] = performance.now() - t;
  await new Promise((r) => setTimeout(r, 0)); // let the queued timer run if it has not yet
  out['event loop: setTimeout(0) lag during kysely tx'] = timerLag;

  t = performance.now();
  for (let i = 1; i <= N; i++) await db.selectFrom('item').select(['id', 'n', 'label']).where('id', '=', i).executeTakeFirst();
  out['kysely: 10k point selects'] = performance.now() - t;
  await db.deleteFrom('item').execute();

  // Kysely, multi-row inserts of 500 rows.
  t = performance.now();
  await db.transaction().execute(async (trx) => {
    for (let i = 0; i < N; i += 500) {
      await trx.insertInto('item').values(Array.from({ length: 500 }, (_, j) => ({ n: i + j, label: `label ${i + j}` }))).execute();
    }
  });
  out['kysely: 10k inserts as 20 x 500-row inserts, 1 tx'] = performance.now() - t;

  await db.destroy();
  rmSync(dir, { recursive: true, force: true });
  return out;
}

const variants: [string, OpenOptions][] =
  name === 'node-sqlite' ? [['', {}], [' (adapter statement cache 100)', { statementCache: 100 }]] : [['', {}]];

for (const [label, opts] of variants) {
  const all: Record<string, number[]> = {};
  await round(opts); // warm-up, not counted
  for (let r = 0; r < rounds; r++) for (const [k, v] of Object.entries(await round(opts))) (all[k] ??= []).push(v);
  console.log(`\n== ${name}${label}: median of ${rounds} rounds, file DB in ${tmpdir()}, WAL, synchronous=NORMAL ==`);
  for (const [k, v] of Object.entries(all)) console.log(`- ${k}: ${ms(median(v))} (min ${ms(Math.min(...v))}, max ${ms(Math.max(...v))})`);
}
