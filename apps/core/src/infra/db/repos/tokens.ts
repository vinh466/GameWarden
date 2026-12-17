import type { Kysely } from 'kysely';

import type { TokenRecord, TokenStore } from '../../../app/access.ts';
import type { ApiTokenTable, DB } from '../schema.ts';

function toRecord(row: ApiTokenTable): TokenRecord {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope as TokenRecord['scope'],
    tokenHash: row.token_hash,
    createdAt: new Date(row.created_at),
    lastUsedAt: row.last_used_at === null ? null : new Date(row.last_used_at),
    revokedAt: row.revoked_at === null ? null : new Date(row.revoked_at),
  };
}

export function createTokenStore(db: Kysely<DB>): TokenStore {
  return {
    async insert(token) {
      await db
        .insertInto('api_token')
        .values({
          id: token.id,
          name: token.name,
          scope: token.scope,
          token_hash: token.tokenHash,
          created_at: token.createdAt.toISOString(),
          last_used_at: token.lastUsedAt === null ? null : token.lastUsedAt.toISOString(),
          revoked_at: token.revokedAt === null ? null : token.revokedAt.toISOString(),
        })
        .execute();
    },
    async getById(id) {
      const row = await db.selectFrom('api_token').selectAll().where('id', '=', id).executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async getByName(name) {
      const row = await db.selectFrom('api_token').selectAll().where('name', '=', name).executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async getByHash(tokenHash) {
      const row = await db.selectFrom('api_token').selectAll().where('token_hash', '=', tokenHash).executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async list() {
      const rows = await db
        .selectFrom('api_token')
        .selectAll()
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .execute();
      return rows.map(toRecord);
    },
    async touchLastUsed(id, at) {
      await db.updateTable('api_token').set({ last_used_at: at.toISOString() }).where('id', '=', id).execute();
    },
    async revoke(id, at) {
      await db
        .updateTable('api_token')
        .set({ revoked_at: at.toISOString() })
        .where('id', '=', id)
        .where('revoked_at', 'is', null)
        .execute();
    },
  };
}
