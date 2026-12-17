import { describe, expect, it } from 'vitest';

import { BACKOFF_SEC, CRASH_LIMIT, CRASH_WINDOW_MS, onCrash, onRunning, resetCrashes } from './crash.ts';
import type { CrashRecord } from './types.ts';

const t = (min: number, sec = 0) => new Date(Date.UTC(2026, 11, 17, 8, min, sec));

const emptyRecord = (): CrashRecord => ({
  count: 0,
  windowStart: null,
  nextRestartAt: null,
  lastExitAt: null,
  runningSince: null,
});

describe('crash policy', () => {
  it('exports the documented constants', () => {
    expect(CRASH_WINDOW_MS).toBe(30 * 60 * 1000);
    expect(CRASH_LIMIT).toBe(5);
    expect(BACKOFF_SEC).toEqual([10, 30, 60, 120, 300]);
  });

  it('C1: crash at 0:00 → count 1, restart at 0:10', () => {
    const result = onCrash(emptyRecord(), t(0));

    expect(result.outcome).toEqual({ kind: 'restart', at: t(0, 10) });
    expect(result.record).toEqual({
      count: 1,
      windowStart: t(0),
      nextRestartAt: t(0, 10),
      lastExitAt: null,
      runningSince: null,
    });
    expect(result.record.lastExitAt).toBeNull();
  });

  it('C2: crashes at 0:00, 0:20, 1:00 → count 3, restart at 2:00', () => {
    let record = emptyRecord();
    record = onCrash(record, t(0, 0)).record;
    record = onCrash(record, t(0, 20)).record;
    const result = onCrash(record, t(1, 0));

    expect(result.record.count).toBe(3);
    expect(result.outcome).toEqual({ kind: 'restart', at: t(2, 0) });
    expect(result.record.nextRestartAt).toEqual(t(2, 0));
  });

  it('C3: crashes at 0:00, 1:00, 2:00, 3:00, 4:00 → 5th crash faults with crash-limit', () => {
    let record = emptyRecord();
    record = onCrash(record, t(0)).record;
    record = onCrash(record, t(1)).record;
    record = onCrash(record, t(2)).record;
    record = onCrash(record, t(3)).record;
    const result = onCrash(record, t(4));

    expect(result.record.count).toBe(5);
    expect(result.record.nextRestartAt).toBeNull();
    expect(result.outcome).toEqual({ kind: 'fault', reason: 'crash-limit' });
  });

  it('C4: crash at 0:00 then 31:00 → window restarts, count 1, restart at 31:10', () => {
    const first = onCrash(emptyRecord(), t(0));
    const result = onCrash(first.record, t(31));

    expect(result.record.count).toBe(1);
    expect(result.record.windowStart).toEqual(t(31));
    expect(result.outcome).toEqual({ kind: 'restart', at: t(31, 10) });
  });

  it('C5: crash at 0:00, running from 0:10 to 40:10, crash at 40:20 → count 1', () => {
    let record = onCrash(emptyRecord(), t(0)).record;
    record = onRunning(record, t(0, 10));
    expect(record.runningSince).toEqual(t(0, 10));
    record = onRunning(record, t(40, 10));
    expect(record.count).toBe(0);
    const result = onCrash(record, t(40, 20));

    expect(result.record.count).toBe(1);
    expect(result.outcome).toEqual({ kind: 'restart', at: t(40, 30) });
  });

  it('C6: crashes 0:00–3:00, Operator start at 3:30, crash at 4:00 → count 1, not faulted', () => {
    let record = emptyRecord();
    record = onCrash(record, t(0)).record;
    record = onCrash(record, t(1)).record;
    record = onCrash(record, t(2)).record;
    record = onCrash(record, t(3)).record;
    record = resetCrashes(record);
    expect(record.count).toBe(0);
    expect(record.windowStart).toBeNull();
    expect(record.nextRestartAt).toBeNull();
    const result = onCrash(record, t(4));

    expect(result.record.count).toBe(1);
    expect(result.outcome).toEqual({ kind: 'restart', at: t(4, 10) });
  });
});
