import type { Insertable, Kysely, Selectable, Updateable } from 'kysely';

import type { Clock, InstancePatch, InstanceRecord, InstanceStore } from '../../../app/ports.ts';
import type { DB, InstanceTable } from '../schema.ts';

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());
const date = (text: string | null): Date | null => (text === null ? null : new Date(text));

function toRecord(row: Selectable<InstanceTable>): InstanceRecord {
  return {
    id: row.id,
    name: row.name,
    adapterId: row.adapter_id,
    imageRef: row.image_ref,
    desired: row.desired as InstanceRecord['desired'],
    state: row.state as InstanceRecord['state'],
    flags: JSON.parse(row.flags) as InstanceRecord['flags'],
    ports: JSON.parse(row.ports) as InstanceRecord['ports'],
    settings: JSON.parse(row.settings) as InstanceRecord['settings'],
    memoryLimit: row.memory_limit,
    installedAt: date(row.installed_at),
    buildId: row.build_id,
    availableBuildId: row.available_build_id,
    faultedReason: row.faulted_reason,
    faultedAt: date(row.faulted_at),
    crashCount: row.crash_count,
    crashWindowStart: date(row.crash_window_start),
    nextRestartAt: date(row.next_restart_at),
    lastExitAt: date(row.last_exit_at),
    lastExitCode: row.last_exit_code,
    runningSince: date(row.running_since),
    lastStartedAt: date(row.last_started_at),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

function toRow(instance: InstanceRecord): Insertable<InstanceTable> {
  return {
    id: instance.id,
    name: instance.name,
    adapter_id: instance.adapterId,
    image_ref: instance.imageRef,
    desired: instance.desired,
    state: instance.state,
    flags: JSON.stringify(instance.flags),
    ports: JSON.stringify(instance.ports),
    settings: JSON.stringify(instance.settings),
    memory_limit: instance.memoryLimit,
    installed_at: iso(instance.installedAt),
    build_id: instance.buildId,
    available_build_id: instance.availableBuildId ?? null,
    faulted_reason: instance.faultedReason,
    faulted_at: iso(instance.faultedAt),
    crash_count: instance.crashCount,
    crash_window_start: iso(instance.crashWindowStart),
    next_restart_at: iso(instance.nextRestartAt),
    last_exit_at: iso(instance.lastExitAt),
    last_exit_code: instance.lastExitCode,
    running_since: iso(instance.runningSince),
    last_started_at: iso(instance.lastStartedAt),
    created_at: instance.createdAt.toISOString(),
    updated_at: instance.updatedAt.toISOString(),
  };
}

/** Maps only the keys present in the patch (`undefined` means "leave"). */
function toPatchRow(patch: InstancePatch): Updateable<InstanceTable> {
  const full: Record<string, unknown> = toRow({ ...EMPTY, ...patch });
  const entries: Array<[string, unknown]> = [];
  const columns: Record<keyof InstancePatch, keyof InstanceTable> = {
    name: 'name',
    adapterId: 'adapter_id',
    imageRef: 'image_ref',
    desired: 'desired',
    state: 'state',
    flags: 'flags',
    ports: 'ports',
    settings: 'settings',
    memoryLimit: 'memory_limit',
    installedAt: 'installed_at',
    buildId: 'build_id',
    availableBuildId: 'available_build_id',
    faultedReason: 'faulted_reason',
    faultedAt: 'faulted_at',
    crashCount: 'crash_count',
    crashWindowStart: 'crash_window_start',
    nextRestartAt: 'next_restart_at',
    lastExitAt: 'last_exit_at',
    lastExitCode: 'last_exit_code',
    runningSince: 'running_since',
    lastStartedAt: 'last_started_at',
    updatedAt: 'updated_at',
  };
  for (const key of Object.keys(patch) as Array<keyof InstancePatch>) {
    if (patch[key] === undefined) continue;
    const column = columns[key];
    entries.push([column, full[column]]);
  }
  return Object.fromEntries(entries);
}

const EMPTY: InstanceRecord = {
  id: '',
  name: '',
  adapterId: '',
  imageRef: '',
  desired: 'stopped',
  state: 'not-installed',
  flags: [],
  ports: [],
  settings: {},
  memoryLimit: null,
  installedAt: null,
  buildId: null,
  availableBuildId: null,
  faultedReason: null,
  faultedAt: null,
  crashCount: 0,
  crashWindowStart: null,
  nextRestartAt: null,
  lastExitAt: null,
  lastExitCode: null,
  runningSince: null,
  lastStartedAt: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

export function createInstanceStore(db: Kysely<DB>, clock: Clock): InstanceStore {
  const get = async (id: string): Promise<InstanceRecord | undefined> => {
    const row = await db.selectFrom('instance').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? toRecord(row) : undefined;
  };
  return {
    get,
    async list() {
      const rows = await db.selectFrom('instance').selectAll().orderBy('created_at').orderBy('id').execute();
      return rows.map(toRecord);
    },
    async insert(instance) {
      await db.insertInto('instance').values(toRow(instance)).execute();
    },
    async update(id, patch) {
      const row = toPatchRow({ updatedAt: clock.now(), ...patch });
      await db.updateTable('instance').set(row).where('id', '=', id).execute();
      return get(id);
    },
    async delete(id) {
      await db.deleteFrom('instance').where('id', '=', id).execute();
    },
  };
}
