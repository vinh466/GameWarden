import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { InstanceRecord, JobRecord } from '../../../app/ports.ts';
import { FakeClock } from '../../../../test/fake-clock.ts';
import { openDb } from '../db.ts';
import { migrateToLatest } from '../migrate.ts';
import type { DB } from '../schema.ts';
import { createActivityStore } from './activity.ts';
import { createInstanceStore } from './instances.ts';
import { createJobStore } from './jobs.ts';
import { createScheduleStore } from './schedules.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'gw-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const at = (text: string): Date => new Date(text);

function instance(id: string, overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  return {
    id,
    name: id,
    adapterId: 'valheim',
    imageRef: 'repo:1',
    desired: 'running',
    state: 'stopped',
    flags: ['unhealthy'],
    ports: [{ name: 'game', host: 2456, container: 2456, protocol: 'udp' }],
    settings: { world: 'Dedicated', nested: { a: [1, 2] } },
    memoryLimit: '4g',
    installedAt: at('2026-01-01T00:00:00.000Z'),
    buildId: '123',
    availableBuildId: null,
    faultedReason: null,
    faultedAt: null,
    crashCount: 2,
    crashWindowStart: at('2026-01-01T01:00:00.000Z'),
    nextRestartAt: null,
    lastExitAt: at('2026-01-01T01:30:00.000Z'),
    lastExitCode: 137,
    runningSince: null,
    lastStartedAt: at('2026-01-01T01:00:00.000Z'),
    createdAt: at('2025-12-31T00:00:00.000Z'),
    updatedAt: at('2025-12-31T00:00:00.000Z'),
    ...overrides,
  };
}

function job(id: string, overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id,
    instanceId: 'a',
    kind: 'install',
    state: 'queued',
    step: null,
    progress: null,
    attempt: 1,
    actor: 'operator',
    errorCode: null,
    errorMessage: null,
    createdAt: at('2026-01-01T00:00:00.000Z'),
    startedAt: null,
    finishedAt: null,
    ...overrides,
  };
}

describe('repositories', () => {
  let db: Kysely<DB>;
  let n = 0;

  beforeEach(async () => {
    db = openDb(path.join(dir, `r${++n}`, 'core.db'));
    await migrateToLatest(db);
  });
  afterEach(async () => {
    await db.destroy();
  });

  it('instances: round-trips dates, JSON and update with clock', async () => {
    const clock = new FakeClock(at('2026-02-01T00:00:00.000Z'));
    const store = createInstanceStore(db, clock);
    const record = instance('a');
    await store.insert(record);
    expect(await store.get('a')).toEqual(record);
    expect(await store.get('missing')).toBeUndefined();

    const updated = await store.update('a', {
      state: 'running',
      flags: [],
      runningSince: at('2026-02-01T00:00:00.000Z'),
      lastExitCode: null,
    });
    expect(updated).toMatchObject({
      state: 'running',
      flags: [],
      runningSince: at('2026-02-01T00:00:00.000Z'),
      lastExitCode: null,
      settings: record.settings,
      updatedAt: at('2026-02-01T00:00:00.000Z'),
    });
    expect(await store.update('missing', { state: 'running' })).toBeUndefined();

    await store.insert(instance('b', { createdAt: at('2025-12-30T00:00:00.000Z') }));
    expect((await store.list()).map((i) => i.id)).toEqual(['b', 'a']);
    await store.delete('a');
    expect((await store.list()).map((i) => i.id)).toEqual(['b']);
  });

  it('jobs: round trip, log in order, patch, filters, unfinished', async () => {
    const store = createJobStore(db);
    await store.insert(job('j1', { createdAt: at('2026-01-01T00:00:01.000Z') }));
    await store.insert(job('j2', { instanceId: 'b', kind: 'stop', createdAt: at('2026-01-01T00:00:02.000Z') }));
    await store.insert(job('j3', { state: 'succeeded', createdAt: at('2026-01-01T00:00:03.000Z') }));

    const updated = await store.update('j1', {
      state: 'failed',
      step: 'pull',
      progress: 40,
      attempt: 2,
      errorCode: 'internal',
      errorMessage: 'x',
      startedAt: at('2026-01-01T00:00:05.000Z'),
      finishedAt: at('2026-01-01T00:00:06.000Z'),
    });
    expect(updated).toMatchObject({
      state: 'failed',
      progress: 40,
      attempt: 2,
      startedAt: at('2026-01-01T00:00:05.000Z'),
    });
    expect((await store.update('j1', { progress: null }))?.progress).toBeNull();

    await store.appendLog({ jobId: 'j1', seq: 2, at: at('2026-01-01T00:00:08.000Z'), line: 'two' });
    await store.appendLog({ jobId: 'j1', seq: 1, at: at('2026-01-01T00:00:07.000Z'), line: 'one' });
    const full = await store.get('j1');
    expect(full?.log.map((l) => [l.seq, l.line, l.at.toISOString()])).toEqual([
      [1, 'one', '2026-01-01T00:00:07.000Z'],
      [2, 'two', '2026-01-01T00:00:08.000Z'],
    ]);
    expect(await store.get('nope')).toBeUndefined();

    expect((await store.list()).map((j) => j.id)).toEqual(['j3', 'j2', 'j1']);
    expect((await store.list({ instanceId: 'b' })).map((j) => j.id)).toEqual(['j2']);
    expect((await store.list({ state: 'succeeded' })).map((j) => j.id)).toEqual(['j3']);
    expect((await store.list({ state: ['failed', 'queued'] })).map((j) => j.id)).toEqual(['j2', 'j1']);
    expect((await store.list({ kind: 'stop' })).map((j) => j.id)).toEqual(['j2']);
    expect((await store.list({ limit: 1 })).map((j) => j.id)).toEqual(['j3']);
    expect((await store.listUnfinished()).map((j) => j.id)).toEqual(['j2']);
  });

  it('schedules: upserts both kinds, converts enabled and dates, lists per instance', async () => {
    const instances = createInstanceStore(db, new FakeClock(at('2026-02-01T00:00:00.000Z')));
    await instances.insert(instance('a'));
    await instances.insert(instance('b'));
    const store = createScheduleStore(db);
    expect(await store.get('a', 'restart')).toBeUndefined();
    await store.upsert({
      instanceId: 'a',
      kind: 'restart',
      enabled: true,
      timeOfDay: '05:00',
      intervalMinutes: null,
      timeZone: 'Asia/Ho_Chi_Minh',
      nextRunAt: at('2026-02-01T22:00:00.000Z'),
      lastRunAt: null,
    });
    await store.upsert({
      instanceId: 'a',
      kind: 'update-check',
      enabled: false,
      timeOfDay: null,
      intervalMinutes: 60,
      timeZone: 'Asia/Ho_Chi_Minh',
      nextRunAt: null,
      lastRunAt: at('2026-02-01T01:00:00.000Z'),
    });
    await store.upsert({
      instanceId: 'b',
      kind: 'restart',
      enabled: true,
      timeOfDay: '06:00',
      intervalMinutes: null,
      timeZone: 'UTC',
      nextRunAt: at('2026-02-02T06:00:00.000Z'),
      lastRunAt: null,
    });
    expect(await store.get('a', 'restart')).toEqual({
      instanceId: 'a',
      kind: 'restart',
      enabled: true,
      timeOfDay: '05:00',
      intervalMinutes: null,
      timeZone: 'Asia/Ho_Chi_Minh',
      nextRunAt: at('2026-02-01T22:00:00.000Z'),
      lastRunAt: null,
    });
    expect(await store.list('a')).toEqual([
      expect.objectContaining({ kind: 'restart', enabled: true }),
      expect.objectContaining({ kind: 'update-check', enabled: false, intervalMinutes: 60 }),
    ]);
    await store.upsert({
      instanceId: 'a',
      kind: 'update-check',
      enabled: true,
      timeOfDay: null,
      intervalMinutes: 30,
      timeZone: 'Asia/Ho_Chi_Minh',
      nextRunAt: at('2026-02-01T01:30:00.000Z'),
      lastRunAt: at('2026-02-01T01:00:00.000Z'),
    });
    expect((await store.get('a', 'update-check'))?.intervalMinutes).toBe(30);
    expect(await store.list()).toHaveLength(3);

    await store.updateRun('a', 'update-check', {
      lastRunAt: at('2026-02-01T02:00:00.000Z'),
      nextRunAt: at('2026-02-01T02:30:00.000Z'),
    });
    expect(await store.get('a', 'update-check')).toMatchObject({
      enabled: true,
      intervalMinutes: 30,
      timeZone: 'Asia/Ho_Chi_Minh',
      lastRunAt: at('2026-02-01T02:00:00.000Z'),
      nextRunAt: at('2026-02-01T02:30:00.000Z'),
    });
    await store.updateRun('a', 'update-check', { nextRunAt: null });
    expect((await store.get('a', 'update-check'))?.lastRunAt).toEqual(at('2026-02-01T02:00:00.000Z'));
    expect((await store.get('a', 'update-check'))?.nextRunAt).toBeNull();
  });

  it('activity: round-trips JSON details, newest first, filters', async () => {
    const store = createActivityStore(db);
    await store.insert({
      id: 'a1',
      at: at('2026-01-01T00:00:01.000Z'),
      actor: 'operator',
      action: 'instance.start',
      instanceId: 'a',
      jobId: null,
      result: 'ok',
      details: null,
    });
    await store.insert({
      id: 'a2',
      at: at('2026-01-01T00:00:02.000Z'),
      actor: 'system',
      action: 'job.failed',
      instanceId: 'b',
      jobId: 'j',
      result: 'failed',
      details: { code: 'x', n: [1] },
    });
    const all = await store.list();
    expect(all.map((e) => e.id)).toEqual(['a2', 'a1']);
    expect(all[0]).toMatchObject({
      at: at('2026-01-01T00:00:02.000Z'),
      details: { code: 'x', n: [1] },
      jobId: 'j',
      result: 'failed',
    });
    expect(all[1]?.details).toBeNull();
    expect((await store.list({ instanceId: 'a' })).map((e) => e.id)).toEqual(['a1']);
    expect((await store.list({ limit: 1 })).map((e) => e.id)).toEqual(['a2']);
  });

  it('activity before cursor orders by (at, rowid), not rowid alone, when at and insertion order differ', async () => {
    const store = createActivityStore(db);
    await store.insert({
      id: 'newer-first',
      at: at('2026-01-01T00:00:02.000Z'),
      actor: 'system',
      action: 'x',
      instanceId: null,
      jobId: null,
      result: 'ok',
      details: null,
    });
    await store.insert({
      id: 'older-second',
      at: at('2026-01-01T00:00:01.000Z'),
      actor: 'system',
      action: 'x',
      instanceId: null,
      jobId: null,
      result: 'ok',
      details: null,
    });

    expect((await store.list()).map((entry) => entry.id)).toEqual(['newer-first', 'older-second']);
    expect((await store.list({ before: 'newer-first' })).map((entry) => entry.id)).toEqual(['older-second']);
    expect(await store.list({ before: 'older-second' })).toEqual([]);
  });

  it('newest first within one clock tick (rowid tie-break)', async () => {
    const tick = at('2026-01-01T00:00:00.000Z');
    const jobsStore = createJobStore(db);
    for (const id of ['zz', 'aa', 'mm']) await jobsStore.insert(job(id, { createdAt: tick }));
    expect((await jobsStore.list()).map((j) => j.id)).toEqual(['mm', 'aa', 'zz']);
    const activityStore = createActivityStore(db);
    for (const id of ['zz', 'aa', 'mm']) {
      await activityStore.insert({
        id,
        at: tick,
        actor: 'system',
        action: 'x',
        instanceId: null,
        jobId: null,
        result: 'ok',
        details: null,
      });
    }
    expect((await activityStore.list()).map((e) => e.id)).toEqual(['mm', 'aa', 'zz']);
  });
});
