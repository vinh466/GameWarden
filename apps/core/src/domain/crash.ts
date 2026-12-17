import type { CrashRecord } from './types.ts';

export const CRASH_WINDOW_MS = 30 * 60 * 1000;
export const CRASH_LIMIT = 5;
export const BACKOFF_SEC = [10, 30, 60, 120, 300] as const;

export type CrashOutcome = { kind: 'restart'; at: Date } | { kind: 'fault'; reason: 'crash-limit' };

export interface CrashResult {
  record: CrashRecord;
  outcome: CrashOutcome;
}

export function resetCrashes(record: CrashRecord): CrashRecord {
  return {
    ...record,
    count: 0,
    windowStart: null,
    nextRestartAt: null,
  };
}

export function onRunning(record: CrashRecord, now: Date): CrashRecord {
  if (record.runningSince === null) {
    return { ...record, runningSince: now };
  }
  if (now.getTime() - record.runningSince.getTime() >= CRASH_WINDOW_MS) {
    return resetCrashes(record);
  }
  return record;
}

/** Applies the crash policy; the caller sets `lastExitAt` from the container's `finishedAt`. */
export function onCrash(record: CrashRecord, now: Date): CrashResult {
  const nowMs = now.getTime();
  const windowStartMs = record.windowStart?.getTime() ?? null;
  const windowExpired = windowStartMs === null || nowMs - windowStartMs > CRASH_WINDOW_MS;
  const count = (windowExpired ? 0 : record.count) + 1;
  const windowStart = windowExpired ? now : record.windowStart;

  if (count >= CRASH_LIMIT) {
    return {
      record: {
        ...record,
        count,
        windowStart,
        nextRestartAt: null,
        runningSince: null,
      },
      outcome: { kind: 'fault', reason: 'crash-limit' },
    };
  }

  const backoffSec = BACKOFF_SEC[Math.min(count - 1, BACKOFF_SEC.length - 1)] ?? 300;
  const nextRestartAt = new Date(nowMs + backoffSec * 1000);

  return {
    record: {
      ...record,
      count,
      windowStart,
      nextRestartAt,
      runningSince: null,
    },
    outcome: { kind: 'restart', at: nextRestartAt },
  };
}
