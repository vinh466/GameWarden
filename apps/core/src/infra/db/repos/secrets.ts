import type { Kysely } from 'kysely';

import type { SecretStore } from '../../../app/ports.ts';
import type { DB } from '../schema.ts';

/** `instance_secret`: values in clear, protected by the database file mode (ADR-0009 D5). */
export function createSecretStore(db: Kysely<DB>): SecretStore {
  return {
    async get(instanceId, key) {
      const row = await db
        .selectFrom('instance_secret')
        .select('value')
        .where('instance_id', '=', instanceId)
        .where('key', '=', key)
        .executeTakeFirst();
      return row?.value;
    },
    async set(instanceId, key, value) {
      await db
        .insertInto('instance_secret')
        .values({ instance_id: instanceId, key, value })
        .onConflict((oc) => oc.columns(['instance_id', 'key']).doUpdateSet({ value }))
        .execute();
    },
    async list(instanceId) {
      const rows = await db
        .selectFrom('instance_secret')
        .select(['key', 'value'])
        .where('instance_id', '=', instanceId)
        .orderBy('key')
        .execute();
      return Object.fromEntries(rows.map((row) => [row.key, row.value]));
    },
  };
}
