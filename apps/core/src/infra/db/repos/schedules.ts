import type { Kysely, Selectable, Updateable } from 'kysely';

import type { ScheduleKind, ScheduleRecord, ScheduleStore } from '../../../app/ports.ts';
import type { DB, ScheduleTable } from '../schema.ts';

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());
const date = (text: string | null): Date | null => (text === null ? null : new Date(text));

function toRecord(row: Selectable<ScheduleTable>): ScheduleRecord {
  return {
    instanceId: row.instance_id,
    kind: row.kind as ScheduleKind,
    enabled: row.enabled === 1,
    timeOfDay: row.time_of_day,
    intervalMinutes: row.interval_minutes,
    timeZone: row.time_zone,
    nextRunAt: date(row.next_run_at),
    lastRunAt: date(row.last_run_at),
  };
}

export function createScheduleStore(db: Kysely<DB>): ScheduleStore {
  return {
    async get(instanceId, kind) {
      const row = await db
        .selectFrom('schedule')
        .selectAll()
        .where('instance_id', '=', instanceId)
        .where('kind', '=', kind)
        .executeTakeFirst();
      return row ? toRecord(row) : undefined;
    },
    async list(instanceId) {
      let query = db.selectFrom('schedule').selectAll();
      if (instanceId !== undefined) query = query.where('instance_id', '=', instanceId);
      const rows = await query.orderBy('instance_id').orderBy('kind').execute();
      return rows.map(toRecord);
    },
    async upsert(schedule) {
      const values = {
        instance_id: schedule.instanceId,
        kind: schedule.kind,
        enabled: schedule.enabled ? 1 : 0,
        time_of_day: schedule.timeOfDay,
        interval_minutes: schedule.intervalMinutes,
        time_zone: schedule.timeZone,
        next_run_at: iso(schedule.nextRunAt),
        last_run_at: iso(schedule.lastRunAt),
      };
      await db
        .insertInto('schedule')
        .values(values)
        .onConflict((oc) =>
          oc.columns(['instance_id', 'kind']).doUpdateSet({
            enabled: values.enabled,
            time_of_day: values.time_of_day,
            interval_minutes: values.interval_minutes,
            time_zone: values.time_zone,
            next_run_at: values.next_run_at,
            last_run_at: values.last_run_at,
          }),
        )
        .execute();
    },
    async updateRun(instanceId, kind, patch) {
      const row: Updateable<ScheduleTable> = {};
      if (patch.lastRunAt !== undefined) row.last_run_at = iso(patch.lastRunAt);
      if (patch.nextRunAt !== undefined) row.next_run_at = iso(patch.nextRunAt);
      if (Object.keys(row).length === 0) return;
      await db
        .updateTable('schedule')
        .set(row)
        .where('instance_id', '=', instanceId)
        .where('kind', '=', kind)
        .execute();
    },
  };
}
