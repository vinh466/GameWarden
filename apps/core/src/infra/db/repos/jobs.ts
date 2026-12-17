import { sql, type Kysely, type Selectable, type Updateable } from 'kysely';

import type { JobFilter, JobLogEntry, JobPatch, JobRecord, JobStore, JobWithLog } from '../../../app/ports.ts';
import type { DB, JobTable } from '../schema.ts';

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());
const date = (text: string | null): Date | null => (text === null ? null : new Date(text));

function toRecord(row: Selectable<JobTable>): JobRecord {
  return {
    id: row.id,
    instanceId: row.instance_id,
    kind: row.kind as JobRecord['kind'],
    state: row.state as JobRecord['state'],
    step: row.step,
    progress: row.progress,
    attempt: row.attempt,
    actor: row.actor,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: new Date(row.created_at),
    startedAt: date(row.started_at),
    finishedAt: date(row.finished_at),
  };
}

function toPatchRow(patch: JobPatch): Updateable<JobTable> {
  const row: Updateable<JobTable> = {};
  if (patch.instanceId !== undefined) row.instance_id = patch.instanceId;
  if (patch.kind !== undefined) row.kind = patch.kind;
  if (patch.state !== undefined) row.state = patch.state;
  if (patch.step !== undefined) row.step = patch.step;
  if (patch.progress !== undefined) row.progress = patch.progress;
  if (patch.attempt !== undefined) row.attempt = patch.attempt;
  if (patch.actor !== undefined) row.actor = patch.actor;
  if (patch.errorCode !== undefined) row.error_code = patch.errorCode;
  if (patch.errorMessage !== undefined) row.error_message = patch.errorMessage;
  if (patch.startedAt !== undefined) row.started_at = iso(patch.startedAt);
  if (patch.finishedAt !== undefined) row.finished_at = iso(patch.finishedAt);
  return row;
}

export function createJobStore(db: Kysely<DB>): JobStore {
  const getRecord = async (id: string): Promise<JobRecord | undefined> => {
    const row = await db.selectFrom('job').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? toRecord(row) : undefined;
  };
  return {
    async insert(job) {
      await db
        .insertInto('job')
        .values({
          id: job.id,
          instance_id: job.instanceId,
          kind: job.kind,
          state: job.state,
          step: job.step,
          progress: job.progress,
          attempt: job.attempt,
          actor: job.actor,
          error_code: job.errorCode,
          error_message: job.errorMessage,
          created_at: job.createdAt.toISOString(),
          started_at: iso(job.startedAt),
          finished_at: iso(job.finishedAt),
        })
        .execute();
    },
    async update(id, patch) {
      const row = toPatchRow(patch);
      if (Object.keys(row).length > 0) {
        await db.updateTable('job').set(row).where('id', '=', id).execute();
      }
      return getRecord(id);
    },
    async appendLog(entry: JobLogEntry) {
      await db
        .insertInto('job_log')
        .values({ job_id: entry.jobId, seq: entry.seq, at: entry.at.toISOString(), line: entry.line })
        .execute();
    },
    async get(id): Promise<JobWithLog | undefined> {
      const job = await getRecord(id);
      if (!job) return undefined;
      const rows = await db.selectFrom('job_log').selectAll().where('job_id', '=', id).orderBy('seq').execute();
      return {
        ...job,
        log: rows.map((row) => ({ jobId: row.job_id, seq: row.seq, at: new Date(row.at), line: row.line })),
      };
    },
    async list(filter: JobFilter = {}) {
      let query = db.selectFrom('job').selectAll();
      if (filter.instanceId !== undefined) query = query.where('instance_id', '=', filter.instanceId);
      if (filter.kind !== undefined) query = query.where('kind', '=', filter.kind);
      if (filter.state !== undefined) {
        query = Array.isArray(filter.state)
          ? query.where('state', 'in', filter.state)
          : query.where('state', '=', filter.state);
      }
      query = query.orderBy('created_at', 'desc').orderBy(sql`rowid`, 'desc');
      if (filter.limit !== undefined) query = query.limit(filter.limit);
      return (await query.execute()).map(toRecord);
    },
    async listUnfinished() {
      const rows = await db
        .selectFrom('job')
        .selectAll()
        .where('state', 'in', ['queued', 'running'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(toRecord);
    },
  };
}
