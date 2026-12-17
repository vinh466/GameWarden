import { Cron } from 'croner';
import {
  isValidTimeZone,
  type ScheduleKind,
  type ScheduleView,
  type UpdateScheduleRequest,
} from '@gamewarden/contracts';

import type { JobKind } from '../domain/types.ts';
import { queueJob, refreshInstance, type AppContext } from './context.ts';
import { AppError } from './errors.ts';
import { restartPlan } from './jobs/restart.ts';
import { updateCheckPlan } from './jobs/update-check.ts';
import type { ScheduleRecord } from './ports.ts';

export const MISSED_RUN_WINDOW_MS = 60 * 60 * 1000;
/** The scheduler timer wakes at least this often to re-check the wall clock after a jump or sleep. */
export const ARM_CAP_MS = 60 * 60 * 1000;
export const DEFAULT_UPDATE_CHECK_INTERVAL_MINUTES = 60;
const EXCLUSIVE_JOB_KINDS: readonly JobKind[] = ['install', 'restart', 'update-image', 'delete'];

export interface Scheduler {
  /** Core start: default rows for installed instances with none, missed runs, then one timer for the earliest run. */
  start(): Promise<void>;
  /** Cancels the timer and refuses any further work. Must run before the queues close. */
  stop(): void;
  /** Re-arms the timer after a schedule changed. */
  refresh(): Promise<void>;
}

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

function invalid(path: string, message: string): AppError {
  return new AppError('invalid', `${path}: ${message}`, { issues: [{ path, message }] });
}

function defaultTimeZone(ctx: AppContext): string {
  return ctx.settings.timeZone ?? 'UTC';
}

/** The next daily occurrence strictly after `after` in the given IANA time zone (croner). */
export function nextRestartTime(timeOfDay: string, timeZone: string, after: Date): Date {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeOfDay);
  if (!match) throw new Error(`invalid time of day "${timeOfDay}"`);
  if (!isValidTimeZone(timeZone)) throw new Error(`invalid time zone "${timeZone}"`);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const cron = new Cron(`${minute} ${hour} * * *`, { timezone: timeZone, paused: true });
  try {
    const next = cron.nextRun(after);
    if (next === null) throw new Error('croner returned no next run');
    return next;
  } finally {
    cron.stop();
  }
}

export function nextUpdateCheckTime(intervalMinutes: number, after: Date): Date {
  return new Date(after.getTime() + intervalMinutes * 60_000);
}

/**
 * Creates each missing default schedule row for an installed instance: a restart row when the adapter recommends a
 * time (enabled only when the adapter can also announce with `players` and `announce`) and an update-check row when it
 * has the command.
 */
export async function ensureDefaultSchedules(
  ctx: AppContext,
  instanceId: string,
  now: Date = ctx.clock.now(),
): Promise<boolean> {
  const existing = await ctx.schedules.list(instanceId);
  const byKind = new Map(existing.map((record) => [record.kind, record]));
  const instance = await ctx.instances.get(instanceId);
  if (!instance || instance.installedAt === null) return false;
  const adapter = ctx.adapters.get(instance.adapterId);
  if (!adapter) return false;
  const timeZone = defaultTimeZone(ctx);
  if (!isValidTimeZone(timeZone)) throw new Error(`GW_TIME_ZONE "${timeZone}" is not a valid IANA time zone`);
  let created = false;
  const recommended = adapter.schedules?.restart?.recommendedTime;
  if (recommended !== undefined && !byKind.has('restart')) {
    const announces = adapter.commands?.players !== undefined && adapter.commands?.announce !== undefined;
    await ctx.schedules.upsert({
      instanceId,
      kind: 'restart',
      enabled: announces,
      timeOfDay: recommended,
      intervalMinutes: null,
      timeZone,
      nextRunAt: announces ? nextRestartTime(recommended, timeZone, now) : null,
      lastRunAt: null,
    });
    created = true;
  }
  if (adapter.commands?.updateCheck !== undefined && !byKind.has('update-check')) {
    const intervalMinutes = adapter.schedules?.updateCheck?.intervalMinutes ?? DEFAULT_UPDATE_CHECK_INTERVAL_MINUTES;
    await ctx.schedules.upsert({
      instanceId,
      kind: 'update-check',
      enabled: true,
      timeOfDay: null,
      intervalMinutes,
      timeZone,
      nextRunAt: nextUpdateCheckTime(intervalMinutes, now),
      lastRunAt: null,
    });
    created = true;
  }
  return created;
}

function viewOf(
  ctx: AppContext,
  kind: ScheduleKind,
  record: ScheduleRecord | undefined,
  timeZone: string,
  adapter: ReturnType<AppContext['adapters']['get']>,
): ScheduleView {
  if (kind === 'restart') {
    return {
      kind,
      enabled: record?.enabled ?? false,
      timeOfDay: record?.timeOfDay ?? adapter?.schedules?.restart?.recommendedTime ?? null,
      intervalMinutes: null,
      timeZone: record?.timeZone ?? timeZone,
      nextRunAt: iso(record?.nextRunAt ?? null),
      lastRunAt: iso(record?.lastRunAt ?? null),
    };
  }
  const fallbackInterval =
    adapter?.schedules?.updateCheck?.intervalMinutes ??
    (adapter?.commands?.updateCheck === undefined ? null : DEFAULT_UPDATE_CHECK_INTERVAL_MINUTES);
  return {
    kind,
    enabled: record?.enabled ?? false,
    timeOfDay: null,
    intervalMinutes: record?.intervalMinutes ?? fallbackInterval,
    timeZone: record?.timeZone ?? timeZone,
    nextRunAt: iso(record?.nextRunAt ?? null),
    lastRunAt: iso(record?.lastRunAt ?? null),
  };
}

export async function listSchedules(ctx: AppContext, instanceId: string): Promise<ScheduleView[]> {
  const instance = await ctx.instances.get(instanceId);
  if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
  const records = await ctx.schedules.list(instanceId);
  const adapter = ctx.adapters.get(instance.adapterId);
  const timeZone = defaultTimeZone(ctx);
  const byKind = new Map(records.map((record) => [record.kind, record]));
  return [
    viewOf(ctx, 'restart', byKind.get('restart'), timeZone, adapter),
    viewOf(ctx, 'update-check', byKind.get('update-check'), timeZone, adapter),
  ];
}

/**
 * Saves a schedule from the panel and re-arms the timer. A PUT never runs a slot that has already passed: the next
 * run is always computed strictly after now (and is null while disabled).
 */
export async function putSchedule(
  ctx: AppContext,
  scheduler: Scheduler | undefined,
  instanceId: string,
  kind: ScheduleKind,
  input: UpdateScheduleRequest,
): Promise<ScheduleView> {
  const instance = await ctx.instances.get(instanceId);
  if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
  const adapter = ctx.adapters.get(instance.adapterId);
  const existing = await ctx.schedules.get(instanceId, kind);
  const now = ctx.clock.now();
  const fallbackZone = defaultTimeZone(ctx);
  let record: ScheduleRecord;

  if (kind === 'restart') {
    if (input.intervalMinutes !== undefined) throw invalid('intervalMinutes', 'not used by a restart schedule');
    if (input.timeOfDay === undefined) throw invalid('timeOfDay', 'required for a restart schedule');
    if (input.timeZone === undefined) throw invalid('timeZone', 'required for a restart schedule');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.timeOfDay)) throw invalid('timeOfDay', 'must be a 24-hour HH:MM time');
    if (!isValidTimeZone(input.timeZone)) throw invalid('timeZone', 'must be a valid IANA time zone');
    record = {
      instanceId,
      kind,
      enabled: input.enabled,
      timeOfDay: input.timeOfDay,
      intervalMinutes: null,
      timeZone: input.timeZone,
      nextRunAt: input.enabled ? nextRestartTime(input.timeOfDay, input.timeZone, now) : null,
      lastRunAt: existing?.lastRunAt ?? null,
    };
  } else {
    if (adapter?.commands?.updateCheck === undefined) {
      throw invalid('kind', 'this game has no update check command');
    }
    if (input.timeOfDay !== undefined) throw invalid('timeOfDay', 'not used by an update-check schedule');
    if (input.intervalMinutes === undefined) throw invalid('intervalMinutes', 'required for an update-check schedule');
    if (!Number.isInteger(input.intervalMinutes) || input.intervalMinutes < 15 || input.intervalMinutes > 1440) {
      throw invalid('intervalMinutes', 'must be a whole number from 15 to 1440');
    }
    if (input.timeZone !== undefined && !isValidTimeZone(input.timeZone)) {
      throw invalid('timeZone', 'must be a valid IANA time zone');
    }
    const timeZone = input.timeZone ?? existing?.timeZone ?? fallbackZone;
    record = {
      instanceId,
      kind,
      enabled: input.enabled,
      timeOfDay: null,
      intervalMinutes: input.intervalMinutes,
      timeZone,
      nextRunAt: input.enabled ? nextUpdateCheckTime(input.intervalMinutes, now) : null,
      lastRunAt: existing?.lastRunAt ?? null,
    };
  }

  await ctx.schedules.upsert(record);
  await scheduler?.refresh();
  return viewOf(ctx, kind, record, fallbackZone, adapter);
}

interface DueContext {
  now: Date;
  /** Startup missed runs additionally skip a restart when recovery already started the server after its slot. */
  startup: boolean;
  dueAt: Date;
}

export function createScheduler(ctx: AppContext): Scheduler {
  let timerCancel: (() => void) | null = null;
  let started = false;
  let stopped = false;
  let tail: Promise<void> = Promise.resolve();

  function serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = tail.then(fn, fn);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  function disarm(): void {
    if (timerCancel !== null) {
      timerCancel();
      timerCancel = null;
    }
  }

  async function arm(): Promise<void> {
    disarm();
    if (stopped || !started) return;
    const schedules = await ctx.schedules.list();
    let earliest: Date | null = null;
    for (const schedule of schedules) {
      if (!schedule.enabled || schedule.nextRunAt === null) continue;
      if (earliest === null || schedule.nextRunAt.getTime() < earliest.getTime()) earliest = schedule.nextRunAt;
    }
    if (earliest === null || stopped) return;
    // Wake at least hourly so a wall-clock jump or a suspend does not leave a stale timer; the tick re-arms.
    const now = ctx.clock.now();
    const delayMs = Math.min(Math.max(earliest.getTime() - now.getTime(), 0), ARM_CAP_MS);
    timerCancel = ctx.clock.setTimer(new Date(now.getTime() + delayMs), () => {
      timerCancel = null;
      requestTick();
    });
  }

  function nextAfter(schedule: ScheduleRecord, now: Date): Date | null {
    if (schedule.kind === 'restart') {
      const timeOfDay = schedule.timeOfDay;
      const timeZone = schedule.timeZone ?? defaultTimeZone(ctx);
      if (timeOfDay === null) return null;
      return nextRestartTime(timeOfDay, timeZone, now);
    }
    return nextUpdateCheckTime(schedule.intervalMinutes ?? DEFAULT_UPDATE_CHECK_INTERVAL_MINUTES, now);
  }

  async function skipOrRun(schedule: ScheduleRecord, due: DueContext): Promise<void> {
    if (stopped) return;
    let instance = await ctx.instances.get(schedule.instanceId);
    if (!instance) return;
    let runtimeKnown = true;
    if (due.startup) {
      // The stored state can be stale after a power cut; derive it from the runtime before deciding. Docker being
      // down never fails Core start (lifecycle §8): the missed run is then skipped to its next time.
      try {
        const refreshed = await refreshInstance(ctx, schedule.instanceId);
        if (!refreshed) return;
        instance = refreshed;
      } catch (error) {
        runtimeKnown = false;
        ctx.logger?.warn(
          { instanceId: instance.id, kind: schedule.kind, error: String(error) },
          'scheduler skipped a missed run: the runtime could not be read',
        );
      }
    }
    const adapter = ctx.adapters.get(instance.adapterId);
    let shouldRun = runtimeKnown && instance.state === 'running' && adapter !== undefined;
    if (shouldRun && due.startup && schedule.kind === 'restart' && instance.lastStartedAt !== null) {
      if (instance.lastStartedAt.getTime() > due.dueAt.getTime()) shouldRun = false;
    }
    if (shouldRun) {
      const unfinished = await ctx.jobs.list({ instanceId: instance.id, state: ['queued', 'running'] });
      if (unfinished.some((job) => EXCLUSIVE_JOB_KINDS.includes(job.kind))) shouldRun = false;
    }
    if (stopped) return;

    let queued = false;
    if (shouldRun && adapter !== undefined) {
      try {
        if (schedule.kind === 'restart') {
          await queueJob(
            ctx,
            instance.id,
            'restart',
            'scheduler',
            restartPlan(ctx, instance.id, adapter, { announce: true }),
          );
        } else {
          await queueJob(
            ctx,
            instance.id,
            'update-check',
            'scheduler',
            updateCheckPlan(ctx, instance.id, adapter, 'scheduler'),
          );
        }
        queued = true;
      } catch (error) {
        ctx.logger?.error(
          { instanceId: instance.id, kind: schedule.kind, error: String(error) },
          'scheduler failed to queue work',
        );
      }
    }

    const fresh = (await ctx.schedules.get(schedule.instanceId, schedule.kind)) ?? schedule;
    await ctx.schedules.updateRun(schedule.instanceId, schedule.kind, {
      ...(queued ? { lastRunAt: due.now } : {}),
      nextRunAt: nextAfter(fresh, due.now),
    });
  }

  async function processDue(now: Date): Promise<void> {
    const schedules = await ctx.schedules.list();
    const dueSchedules = schedules
      .filter(
        (schedule) => schedule.enabled && schedule.nextRunAt !== null && schedule.nextRunAt.getTime() <= now.getTime(),
      )
      .sort((a, b) => (a.nextRunAt?.getTime() ?? 0) - (b.nextRunAt?.getTime() ?? 0));
    for (const schedule of dueSchedules) {
      if (stopped) return;
      const nowAt = ctx.clock.now();
      const fresh = (await ctx.schedules.get(schedule.instanceId, schedule.kind)) ?? schedule;
      if (!fresh.enabled || fresh.nextRunAt === null || fresh.nextRunAt.getTime() > nowAt.getTime()) continue;
      const dueAt = fresh.nextRunAt;
      const missedBy = nowAt.getTime() - dueAt.getTime();
      if (missedBy >= MISSED_RUN_WINDOW_MS) {
        await ctx.schedules.updateRun(schedule.instanceId, schedule.kind, { nextRunAt: nextAfter(fresh, nowAt) });
        ctx.logger?.warn(
          { instanceId: schedule.instanceId, kind: schedule.kind, missedByMs: missedBy },
          'scheduler skipped a missed run older than 1 h',
        );
        continue;
      }
      await skipOrRun(fresh, { now: nowAt, startup: false, dueAt });
    }
  }

  async function processStartupMissed(): Promise<void> {
    const schedules = await ctx.schedules.list();
    for (const schedule of schedules) {
      if (stopped) return;
      if (!schedule.enabled) continue;
      const now = ctx.clock.now();
      if (schedule.nextRunAt === null) {
        await ctx.schedules.updateRun(schedule.instanceId, schedule.kind, { nextRunAt: nextAfter(schedule, now) });
        continue;
      }
      const dueAt = schedule.nextRunAt;
      if (dueAt.getTime() > now.getTime()) continue;
      const missedBy = now.getTime() - dueAt.getTime();
      if (missedBy >= MISSED_RUN_WINDOW_MS) {
        await ctx.schedules.updateRun(schedule.instanceId, schedule.kind, { nextRunAt: nextAfter(schedule, now) });
        continue;
      }
      try {
        await skipOrRun(schedule, { now, startup: true, dueAt });
      } catch (error) {
        // One schedule's failure must not stop the scheduler or Core start; the tick retries it later.
        ctx.logger?.error(
          { instanceId: schedule.instanceId, kind: schedule.kind, error: String(error) },
          'scheduler failed to process a missed run at start',
        );
      }
    }
  }

  function requestTick(): void {
    if (stopped) return;
    void serialize(async () => {
      if (stopped || !started) return;
      try {
        await processDue(ctx.clock.now());
      } finally {
        if (!stopped) await arm();
      }
    }).catch((error: unknown) => {
      ctx.logger?.error({ error: String(error) }, 'scheduler tick failed');
    });
  }

  return {
    start() {
      return serialize(async () => {
        if (started || stopped) return;
        started = true;
        try {
          const now = ctx.clock.now();
          for (const instance of await ctx.instances.list()) {
            if (instance.installedAt !== null) await ensureDefaultSchedules(ctx, instance.id, now);
          }
          await processStartupMissed();
          await arm();
        } catch (error) {
          stopped = true;
          disarm();
          throw error;
        }
      });
    },
    stop() {
      stopped = true;
      disarm();
    },
    refresh() {
      return serialize(async () => {
        if (started && !stopped) await arm();
      });
    },
  };
}
