import type { Kysely } from 'kysely';

import type { DB } from '../schema.ts';

/** Reads one JSON setting; undefined when the key is absent. */
export async function getSetting<T>(db: Kysely<DB>, key: string): Promise<T | undefined> {
  const row = await db.selectFrom('setting').select('value').where('key', '=', key).executeTakeFirst();
  if (!row) return undefined;
  const parsed: unknown = JSON.parse(row.value);
  return parsed as T;
}

/** Writes one JSON setting, replacing any existing value. */
export async function setSetting<T>(db: Kysely<DB>, key: string, value: T): Promise<void> {
  const json = JSON.stringify(value);
  if (json === undefined) throw new TypeError(`Setting "${key}" is not JSON-serializable`);
  await db
    .insertInto('setting')
    .values({ key, value: json })
    .onConflict((oc) => oc.column('key').doUpdateSet({ value: json }))
    .execute();
}

/** Deletes one setting; absent keys are ignored. */
export async function deleteSetting(db: Kysely<DB>, key: string): Promise<void> {
  await db.deleteFrom('setting').where('key', '=', key).execute();
}
