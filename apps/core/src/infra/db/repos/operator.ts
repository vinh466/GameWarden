import type { Kysely } from 'kysely';

import type { OperatorRecord, OperatorStore } from '../../../app/access.ts';
import type { DB, OperatorTable } from '../schema.ts';

function toRecord(row: OperatorTable): OperatorRecord {
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    createdAt: new Date(row.created_at),
  };
}

export function createOperatorStore(db: Kysely<DB>): OperatorStore {
  return {
    async get() {
      const row = await db
        .selectFrom('operator')
        .selectAll()
        .orderBy('created_at')
        .orderBy('id')
        .limit(1)
        .executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async getById(id) {
      const row = await db.selectFrom('operator').selectAll().where('id', '=', id).executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async create(operator) {
      await db
        .insertInto('operator')
        .values({
          id: operator.id,
          username: operator.username,
          password_hash: operator.passwordHash,
          created_at: operator.createdAt.toISOString(),
        })
        .execute();
    },
    async createFirst(operator, setupTokenKey) {
      return db.transaction().execute(async (trx) => {
        const existing = await trx.selectFrom('operator').select('id').limit(1).executeTakeFirst();
        if (existing) return false;
        await trx.deleteFrom('setting').where('key', '=', setupTokenKey).execute();
        await trx
          .insertInto('operator')
          .values({
            id: operator.id,
            username: operator.username,
            password_hash: operator.passwordHash,
            created_at: operator.createdAt.toISOString(),
          })
          .execute();
        return true;
      });
    },
    async updatePassword(id, passwordHash) {
      await db.updateTable('operator').set({ password_hash: passwordHash }).where('id', '=', id).execute();
    },
  };
}
