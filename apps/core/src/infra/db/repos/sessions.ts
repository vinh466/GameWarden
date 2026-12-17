import type { Kysely } from 'kysely';

import type { SessionRecord, SessionStore } from '../../../app/access.ts';
import type { DB, SessionTable } from '../schema.ts';

function toRecord(row: SessionTable): SessionRecord {
  return {
    id: row.id,
    operatorId: row.operator_id,
    createdAt: new Date(row.created_at),
    expiresAt: new Date(row.expires_at),
    lastSeenAt: new Date(row.last_seen_at),
  };
}

export function createSessionStore(db: Kysely<DB>): SessionStore {
  return {
    async insert(session) {
      await db
        .insertInto('session')
        .values({
          id: session.id,
          operator_id: session.operatorId,
          created_at: session.createdAt.toISOString(),
          expires_at: session.expiresAt.toISOString(),
          last_seen_at: session.lastSeenAt.toISOString(),
        })
        .execute();
    },
    async get(id) {
      const row = await db.selectFrom('session').selectAll().where('id', '=', id).executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async touch(id, lastSeenAt, expiresAt) {
      await db
        .updateTable('session')
        .set({ last_seen_at: lastSeenAt.toISOString(), expires_at: expiresAt.toISOString() })
        .where('id', '=', id)
        .execute();
    },
    async delete(id) {
      await db.deleteFrom('session').where('id', '=', id).execute();
    },
    async deleteAll() {
      await db.deleteFrom('session').execute();
    },
  };
}
