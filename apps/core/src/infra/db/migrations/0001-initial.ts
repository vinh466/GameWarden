import type { Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('operator')
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('username', 'text', (col) => col.notNull().unique())
    .addColumn('password_hash', 'text', (col) => col.notNull())
    .addColumn('created_at', 'text', (col) => col.notNull())
    .execute();

  await db.schema
    .createTable('session')
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('operator_id', 'text', (col) => col.notNull().references('operator.id').onDelete('cascade'))
    .addColumn('created_at', 'text', (col) => col.notNull())
    .addColumn('expires_at', 'text', (col) => col.notNull())
    .addColumn('last_seen_at', 'text', (col) => col.notNull())
    .execute();

  await db.schema
    .createTable('api_token')
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('name', 'text', (col) => col.notNull().unique())
    .addColumn('scope', 'text', (col) => col.notNull())
    .addColumn('token_hash', 'text', (col) => col.notNull().unique())
    .addColumn('created_at', 'text', (col) => col.notNull())
    .addColumn('last_used_at', 'text')
    .addColumn('revoked_at', 'text')
    .execute();

  await db.schema
    .createTable('setting')
    .addColumn('key', 'text', (col) => col.primaryKey())
    .addColumn('value', 'text', (col) => col.notNull())
    .execute();

  await db.schema
    .createTable('instance')
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('name', 'text', (col) => col.notNull().unique())
    .addColumn('adapter_id', 'text', (col) => col.notNull())
    .addColumn('image_ref', 'text', (col) => col.notNull())
    .addColumn('desired', 'text', (col) => col.notNull())
    .addColumn('state', 'text', (col) => col.notNull())
    .addColumn('flags', 'text', (col) => col.notNull())
    .addColumn('ports', 'text', (col) => col.notNull())
    .addColumn('settings', 'text', (col) => col.notNull())
    .addColumn('memory_limit', 'text')
    .addColumn('installed_at', 'text')
    .addColumn('build_id', 'text')
    .addColumn('faulted_reason', 'text')
    .addColumn('faulted_at', 'text')
    .addColumn('crash_count', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('crash_window_start', 'text')
    .addColumn('next_restart_at', 'text')
    .addColumn('last_exit_at', 'text')
    .addColumn('last_exit_code', 'integer')
    .addColumn('running_since', 'text')
    .addColumn('last_started_at', 'text')
    .addColumn('created_at', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'text', (col) => col.notNull())
    .execute();

  await db.schema
    .createTable('instance_secret')
    .addColumn('instance_id', 'text', (col) => col.notNull().references('instance.id').onDelete('cascade'))
    .addColumn('key', 'text', (col) => col.notNull())
    .addColumn('value', 'text', (col) => col.notNull())
    .addPrimaryKeyConstraint('instance_secret_pk', ['instance_id', 'key'])
    .execute();

  await db.schema
    .createTable('job')
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('instance_id', 'text')
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('state', 'text', (col) => col.notNull())
    .addColumn('step', 'text')
    .addColumn('progress', 'integer')
    .addColumn('attempt', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('actor', 'text', (col) => col.notNull())
    .addColumn('error_code', 'text')
    .addColumn('error_message', 'text')
    .addColumn('created_at', 'text', (col) => col.notNull())
    .addColumn('started_at', 'text')
    .addColumn('finished_at', 'text')
    .execute();

  await db.schema.createIndex('job_instance_created_idx').on('job').columns(['instance_id', 'created_at']).execute();

  await db.schema
    .createTable('job_log')
    .addColumn('job_id', 'text', (col) => col.notNull().references('job.id').onDelete('cascade'))
    .addColumn('seq', 'integer', (col) => col.notNull())
    .addColumn('at', 'text', (col) => col.notNull())
    .addColumn('line', 'text', (col) => col.notNull())
    .addPrimaryKeyConstraint('job_log_pk', ['job_id', 'seq'])
    .execute();

  await db.schema
    .createTable('schedule')
    .addColumn('instance_id', 'text', (col) => col.notNull().references('instance.id').onDelete('cascade'))
    .addColumn('kind', 'text', (col) => col.notNull())
    .addColumn('enabled', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('time_of_day', 'text')
    .addColumn('interval_minutes', 'integer')
    .addColumn('time_zone', 'text')
    .addColumn('next_run_at', 'text')
    .addColumn('last_run_at', 'text')
    .addPrimaryKeyConstraint('schedule_pk', ['instance_id', 'kind'])
    .execute();

  await db.schema
    .createTable('activity')
    .addColumn('id', 'text', (col) => col.primaryKey())
    .addColumn('at', 'text', (col) => col.notNull())
    .addColumn('actor', 'text', (col) => col.notNull())
    .addColumn('action', 'text', (col) => col.notNull())
    .addColumn('instance_id', 'text')
    .addColumn('job_id', 'text')
    .addColumn('result', 'text', (col) => col.notNull())
    .addColumn('details', 'text')
    .execute();

  await db.schema.createIndex('activity_at_idx').on('activity').columns(['at']).execute();
  await db.schema.createIndex('activity_instance_at_idx').on('activity').columns(['instance_id', 'at']).execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('job_log').execute();
  await db.schema.dropTable('job').execute();
  await db.schema.dropTable('activity').execute();
  await db.schema.dropTable('schedule').execute();
  await db.schema.dropTable('instance_secret').execute();
  await db.schema.dropTable('instance').execute();
  await db.schema.dropTable('session').execute();
  await db.schema.dropTable('api_token').execute();
  await db.schema.dropTable('setting').execute();
  await db.schema.dropTable('operator').execute();
}
