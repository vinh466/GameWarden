import type { AdapterManifest } from '@gamewarden/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { settle } from '../../test/app-harness.ts';
import type { InstanceRecord, ScheduleRecord } from './ports.ts';
import { MISSED_RUN_WINDOW_MS, nextRestartTime, nextUpdateCheckTime, putSchedule } from './scheduler.ts';

let h: ApiHarness;

beforeEach(async () => {
  h = await createApiHarness();
});

afterEach(async () => {
  await h.close();
});

function withFakeGame(overrides: Partial<AdapterManifest>): void {
  const base = h.core.ctx.adapters.get('fake-game');
  if (!base) throw new Error('fake-game adapter missing');
  const entries: Array<[string, AdapterManifest]> = [...h.core.ctx.adapters];
  entries.push(['fake-game', { ...base, ...overrides }]);
  h.core.ctx.adapters = new Map(entries);
}

const COMMANDS = {
  updateCheck: ['gw-update-check'],
  players: ['gw-players'],
  announce: ['gw-announce'],
};

async function insertRunningWithoutDefaults(overrides: Partial<InstanceRecord> = {}): Promise<InstanceRecord> {
  const now = h.clock.now();
  const record: InstanceRecord = {
    id: 'plain-one',
    name: 'plain-one',
    adapterId: 'fake-game',
    imageRef: 'ghcr.io/vinh466/gamewarden/fake-game:0.1.0',
    desired: 'running',
    state: 'running',
    flags: [],
    ports: [{ name: 'game', host: 27900, container: 27900, protocol: 'udp' }],
    settings: {},
    memoryLimit: null,
    installedAt: now,
    buildId: null,
    availableBuildId: null,
    faultedReason: null,
    faultedAt: null,
    crashCount: 0,
    crashWindowStart: null,
    nextRestartAt: null,
    lastExitAt: null,
    lastExitCode: null,
    runningSince: now,
    lastStartedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
  await h.core.ctx.instances.insert(record);
  return record;
}

async function upsertSchedule(schedule: Partial<ScheduleRecord> & Pick<ScheduleRecord, 'kind' | 'nextRunAt'>) {
  const record: ScheduleRecord = {
    instanceId: 'plain-one',
    enabled: true,
    timeOfDay: schedule.kind === 'restart' ? '05:00' : null,
    intervalMinutes: schedule.kind === 'update-check' ? 60 : null,
    timeZone: 'UTC',
    lastRunAt: null,
    ...schedule,
  };
  await h.core.ctx.schedules.upsert(record);
  return record;
}

describe('schedule computation', () => {
  it('S1: next run of 05:00 Asia/Ho_Chi_Minh from 2026-12-17T20:00Z is 2026-12-17T22:00Z', () => {
    expect(nextRestartTime('05:00', 'Asia/Ho_Chi_Minh', new Date('2026-12-17T20:00:00.000Z'))).toEqual(
      new Date('2026-12-17T22:00:00.000Z'),
    );
  });

  it('DST: 02:30 Europe/Berlin runs once on 2027-03-28 (at 01:00Z = 03:00 local) and once on 2027-10-31 (at 00:30Z = 02:30 CEST)', () => {
    const spring: string[] = [];
    let cursor = new Date('2027-03-26T12:00:00.000Z');
    for (let i = 0; i < 5; i += 1) {
      cursor = nextRestartTime('02:30', 'Europe/Berlin', cursor);
      spring.push(cursor.toISOString());
    }
    expect(spring).toEqual([
      '2027-03-27T01:30:00.000Z',
      '2027-03-28T01:00:00.000Z',
      '2027-03-29T00:30:00.000Z',
      '2027-03-30T00:30:00.000Z',
      '2027-03-31T00:30:00.000Z',
    ]);
    const springDays = spring.map((iso) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(iso)),
    );
    expect(new Set(springDays).size).toBe(springDays.length);

    const autumn: string[] = [];
    cursor = new Date('2027-10-30T12:00:00.000Z');
    for (let i = 0; i < 4; i += 1) {
      cursor = nextRestartTime('02:30', 'Europe/Berlin', cursor);
      autumn.push(cursor.toISOString());
    }
    expect(autumn).toEqual([
      '2027-10-31T00:30:00.000Z',
      '2027-11-01T01:30:00.000Z',
      '2027-11-02T01:30:00.000Z',
      '2027-11-03T01:30:00.000Z',
    ]);
    const autumnDays = autumn.map((iso) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(iso)),
    );
    expect(new Set(autumnDays).size).toBe(autumnDays.length);
  });

  it('update-check next run is every N minutes from the last run', () => {
    const last = new Date('2026-12-17T20:00:00.000Z');
    expect(nextUpdateCheckTime(45, last)).toEqual(new Date('2026-12-17T20:45:00.000Z'));
  });
});

describe('default schedules', () => {
  it('install success creates enabled restart and update-check rows from the adapter recommendations', async () => {
    h = await createApiHarness({ env: { GW_TIME_ZONE: 'Asia/Ho_Chi_Minh' } });
    withFakeGame({
      commands: COMMANDS,
      schedules: { restart: { recommendedTime: '05:00' }, updateCheck: { intervalMinutes: 30 } },
    });
    await h.core.commands.create({ name: 'plain-one', adapterId: 'fake-game' }, 'operator');
    await h.drive();
    const rows = await h.core.ctx.schedules.list('plain-one');
    expect(rows).toHaveLength(2);
    const restart = rows.find((row) => row.kind === 'restart');
    const update = rows.find((row) => row.kind === 'update-check');
    expect(restart).toMatchObject({
      enabled: true,
      timeOfDay: '05:00',
      timeZone: 'Asia/Ho_Chi_Minh',
      lastRunAt: null,
    });
    const installedAt = (await h.core.ctx.instances.get('plain-one'))?.installedAt;
    expect(restart?.nextRunAt).toEqual(nextRestartTime('05:00', 'Asia/Ho_Chi_Minh', installedAt ?? h.clock.now()));
    expect(update).toMatchObject({ enabled: true, intervalMinutes: 30, timeZone: 'Asia/Ho_Chi_Minh' });
    expect(update?.nextRunAt).toEqual(nextUpdateCheckTime(30, installedAt ?? h.clock.now()));
  });

  it('Core start creates default rows for installed instances that have none', async () => {
    h = await createApiHarness({ env: { GW_TIME_ZONE: 'Asia/Ho_Chi_Minh' } });
    withFakeGame({
      commands: COMMANDS,
      schedules: { restart: { recommendedTime: '05:00' }, updateCheck: { intervalMinutes: 60 } },
    });
    await insertRunningWithoutDefaults({ state: 'stopped', desired: 'stopped' });
    await h.core.start();
    const rows = await h.core.ctx.schedules.list('plain-one');
    expect(rows.map((row) => row.kind).sort()).toEqual(['restart', 'update-check']);
    expect(rows.every((row) => row.enabled && row.timeZone === 'Asia/Ho_Chi_Minh')).toBe(true);
  });

  it('creates neither row when the adapter has no recommendation and no update-check command', async () => {
    await insertRunningWithoutDefaults();
    await h.core.start();
    expect(await h.core.ctx.schedules.list('plain-one')).toEqual([]);
  });
});

describe('startup missed runs and skips', () => {
  it('a missed run within 1 h runs at start (scheduled by the scheduler actor)', async () => {
    await insertRunningWithoutDefaults();
    await upsertSchedule({ kind: 'restart', nextRunAt: new Date(h.clock.now().getTime() - 30 * 60_000) });
    await h.core.start();
    await h.drive();
    const jobs = await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ actor: 'scheduler', state: 'succeeded' });
    const stored = await h.core.ctx.schedules.get('plain-one', 'restart');
    expect(stored?.lastRunAt).not.toBeNull();
    expect(stored?.nextRunAt?.getTime()).toBeGreaterThan(h.clock.now().getTime());
  });

  it('a missed run older than 1 h is skipped to its next time', async () => {
    await insertRunningWithoutDefaults();
    await upsertSchedule({
      kind: 'restart',
      nextRunAt: new Date(h.clock.now().getTime() - MISSED_RUN_WINDOW_MS - 60_000),
    });
    await h.core.start();
    await h.drive();
    expect(await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
    const stored = await h.core.ctx.schedules.get('plain-one', 'restart');
    expect(stored?.lastRunAt).toBeNull();
    expect(stored?.nextRunAt?.getTime()).toBeGreaterThan(h.clock.now().getTime());
  });

  it('a missed restart is skipped when lastStartedAt is after its slot (recovery already started it)', async () => {
    await insertRunningWithoutDefaults({ lastStartedAt: new Date(h.clock.now().getTime() - 10 * 60_000) });
    await upsertSchedule({ kind: 'restart', nextRunAt: new Date(h.clock.now().getTime() - 30 * 60_000) });
    await h.core.start();
    await h.drive();
    expect(await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
    expect(await h.core.ctx.schedules.get('plain-one', 'restart')).toMatchObject({ lastRunAt: null });
  });

  it('a missed restart still runs when lastStartedAt is before its slot', async () => {
    await insertRunningWithoutDefaults({ lastStartedAt: new Date(h.clock.now().getTime() - 60 * 60_000) });
    await upsertSchedule({ kind: 'restart', nextRunAt: new Date(h.clock.now().getTime() - 30 * 60_000) });
    await h.core.start();
    await h.drive();
    expect(await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toHaveLength(1);
  });

  it('a scheduled run is skipped when the state is not running: no job, no activity, next run moves on', async () => {
    await insertRunningWithoutDefaults({ state: 'stopped', desired: 'stopped' });
    const due = new Date(h.clock.now().getTime() + 60_000);
    await upsertSchedule({ kind: 'restart', nextRunAt: due });
    await h.core.start();
    await h.elapse(61);
    await settle();
    await h.drive();
    expect(await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
    expect(await h.activityRows()).toEqual([]);
    const stored = await h.core.ctx.schedules.get('plain-one', 'restart');
    expect(stored?.lastRunAt).toBeNull();
    expect(stored?.nextRunAt?.getTime()).toBeGreaterThan(due.getTime());
  });

  it('a scheduled run is skipped while an exclusive job is queued or running', async () => {
    await insertRunningWithoutDefaults();
    const due = new Date(h.clock.now().getTime() + 60_000);
    await upsertSchedule({ kind: 'update-check', nextRunAt: due });
    await h.core.start();
    await h.core.ctx.jobs.insert({
      id: 'exclusive-1',
      instanceId: 'plain-one',
      kind: 'update-image',
      state: 'queued',
      step: null,
      progress: null,
      attempt: 1,
      actor: 'operator',
      errorCode: null,
      errorMessage: null,
      createdAt: h.clock.now(),
      startedAt: null,
      finishedAt: null,
    });
    await h.elapse(61);
    await settle();
    expect(await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'update-check' })).toEqual([]);
    expect((await h.core.ctx.schedules.get('plain-one', 'update-check'))?.nextRunAt?.getTime()).toBeGreaterThan(
      due.getTime(),
    );
  });

  it('a PUT never runs a slot that has already passed', async () => {
    h.clock.advance(5 * 60 * 60 * 1000);
    await insertRunningWithoutDefaults();
    await h.core.start();
    const now = h.clock.now();
    const view = await putSchedule(h.core.ctx, h.core.scheduler, 'plain-one', 'restart', {
      enabled: true,
      timeOfDay: '05:00',
      timeZone: 'UTC',
    });
    expect(view.nextRunAt).toBe(nextRestartTime('05:00', 'UTC', now).toISOString());
    expect(new Date(view.nextRunAt ?? '').getTime()).toBeGreaterThan(now.getTime());
    await settle();
    await h.drive();
    expect(await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'restart' })).toEqual([]);
  });

  it('a scheduled restart is queued with the scheduler actor and last_run_at only after queueing', async () => {
    await insertRunningWithoutDefaults();
    const due = new Date(h.clock.now().getTime() + 60_000);
    await upsertSchedule({ kind: 'update-check', intervalMinutes: 15, nextRunAt: due });
    withFakeGame({ commands: COMMANDS });
    h.runtime.execResult('plain-one', ['gw-update-check'], {
      exitCode: 0,
      stdout: '{"installed":"1","available":"1"}\n',
      stderr: '',
    });
    await h.core.start();
    await h.elapse(61);
    await settle();
    await h.drive();
    const jobs = await h.core.ctx.jobs.list({ instanceId: 'plain-one', kind: 'update-check' });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.actor).toBe('scheduler');
    const stored = await h.core.ctx.schedules.get('plain-one', 'update-check');
    expect(stored?.lastRunAt).not.toBeNull();
    expect(stored?.nextRunAt).toEqual(nextUpdateCheckTime(15, stored?.lastRunAt ?? due));
  });
});

describe('shutdown order', () => {
  it('scheduler.stop runs before queues.close', async () => {
    await insertRunningWithoutDefaults({ state: 'stopped', desired: 'stopped' });
    await h.core.start();
    const order: string[] = [];
    const originalStop = h.core.scheduler.stop.bind(h.core.scheduler);
    const originalClose = h.core.ctx.queues.close.bind(h.core.ctx.queues);
    h.core.scheduler.stop = () => {
      order.push('scheduler');
      originalStop();
    };
    h.core.ctx.queues.close = () => {
      order.push('queues');
      originalClose();
    };
    h.core.beginShutdown();
    expect(order).toEqual(['scheduler', 'queues']);
  });
});
