import { sql, type Kysely } from 'kysely';

import type { ActivityEntry, ActivityFilter, ActivityStore } from '../../../app/ports.ts';
import type { ActivityTable, DB } from '../schema.ts';

function toEntry(row: ActivityTable): ActivityEntry {
  return {
    id: row.id,
    at: new Date(row.at),
    actor: row.actor,
    action: row.action,
    instanceId: row.instance_id,
    jobId: row.job_id,
    result: row.result as ActivityEntry['result'],
    details: row.details === null ? null : (JSON.parse(row.details) as Record<string, unknown>),
  };
}

export function createActivityStore(db: Kysely<DB>): ActivityStore {
  return {
    async insert(entry) {
      await db
        .insertInto('activity')
        .values({
          id: entry.id,
          at: entry.at.toISOString(),
          actor: entry.actor,
          action: entry.action,
          instance_id: entry.instanceId,
          job_id: entry.jobId,
          result: entry.result,
          details: entry.details === null ? null : JSON.stringify(entry.details),
        })
        .execute();
    },
    async list(filter: ActivityFilter = {}) {
      let query = db.selectFrom('activity').selectAll();
      if (filter.instanceId !== undefined) query = query.where('instance_id', '=', filter.instanceId);
      if (filter.before !== undefined) {
        const anchor = await db
          .selectFrom('activity')
          .select([sql<string>`at`.as('at'), sql<number>`rowid`.as('rowid')])
          .where('id', '=', filter.before)
          .executeTakeFirst();
        if (!anchor) return [];
        query = query.where(sql<boolean>`(at < ${anchor.at} or (at = ${anchor.at} and rowid < ${anchor.rowid}))`);
      }
      query = query.orderBy('at', 'desc').orderBy(sql`rowid`, 'desc');
      if (filter.limit !== undefined) query = query.limit(filter.limit);
      return (await query.execute()).map(toEntry);
    },
  };
}
