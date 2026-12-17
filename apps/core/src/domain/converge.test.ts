import { describe, expect, it } from 'vitest';

import { planConverge } from './converge.ts';
import type { ConvergeInput } from './converge.ts';
import type { ContainerInfo, CrashRecord } from './types.ts';

const t = (min: number, sec = 0) => new Date(Date.UTC(2026, 11, 17, 8, min, sec));

const baseCrash = (): CrashRecord => ({
  count: 0,
  windowStart: null,
  nextRestartAt: null,
  lastExitAt: null,
  runningSince: null,
});

const makeInput = (overrides: Partial<ConvergeInput> = {}): ConvergeInput => ({
  desired: 'running',
  state: 'stopped',
  container: null,
  crash: baseCrash(),
  now: t(10, 30),
  coreStartedAt: t(5),
  readinessTimeoutSec: 900,
  specHash: 'hash-current',
  ...overrides,
});

const exitedContainer = (overrides: Partial<ContainerInfo> = {}): ContainerInfo => ({
  status: 'exited',
  health: 'none',
  startedAt: t(5),
  finishedAt: t(10),
  exitCode: 137,
  specHash: 'hash-current',
  ...overrides,
});

const runningContainer = (overrides: Partial<ContainerInfo> = {}): ContainerInfo => ({
  status: 'running',
  health: 'healthy',
  startedAt: t(5),
  finishedAt: null,
  exitCode: null,
  specHash: 'hash-current',
  ...overrides,
});

describe('planConverge', () => {
  it('R1: desired running, no container, installed → start', () => {
    const input = makeInput({ desired: 'running', state: 'stopped', container: null });

    expect(planConverge(input)).toEqual({ kind: 'start', recreate: false });
  });

  it('R2: desired running, exited 0 at 08:00, Core started 08:05 → start, count unchanged', () => {
    const crash = { ...baseCrash(), count: 2 };
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ exitCode: 0, finishedAt: t(0), startedAt: t(0) }),
      crash,
      coreStartedAt: t(5),
      now: t(10),
    });

    expect(planConverge(input)).toEqual({ kind: 'start', recreate: false });
    expect(input.crash).toEqual(crash);
  });

  it('R3: desired running, exited 137 at 08:10, Core started 08:05, lastExitAt 08:00 → crash', () => {
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ exitCode: 137, finishedAt: t(10) }),
      crash: { ...baseCrash(), lastExitAt: t(0) },
      coreStartedAt: t(5),
      now: t(10, 30),
    });

    expect(planConverge(input)).toEqual({
      kind: 'crash',
      exitCode: 137,
      finishedAt: t(10),
    });
  });

  it('R4: as R3, lastExitAt 08:10, nextRestartAt 08:10:30, now 08:10:20 → wait until 08:10:30', () => {
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ exitCode: 137, finishedAt: t(10) }),
      crash: {
        ...baseCrash(),
        count: 1,
        windowStart: t(10),
        lastExitAt: t(10),
        nextRestartAt: t(10, 30),
      },
      coreStartedAt: t(5),
      now: t(10, 20),
    });

    expect(planConverge(input)).toEqual({ kind: 'wait', until: t(10, 30) });
  });

  it('R4b: as R4, now 08:10:40 → start', () => {
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ exitCode: 137, finishedAt: t(10) }),
      crash: {
        ...baseCrash(),
        count: 1,
        windowStart: t(10),
        lastExitAt: t(10),
        nextRestartAt: t(10, 30),
      },
      coreStartedAt: t(5),
      now: t(10, 40),
    });

    expect(planConverge(input)).toEqual({ kind: 'start', recreate: false });
  });

  it('R5: desired stopped, container running healthy → stop', () => {
    const input = makeInput({
      desired: 'stopped',
      state: 'running',
      container: runningContainer(),
    });

    expect(planConverge(input)).toEqual({ kind: 'stop' });
  });

  it('R6: desired running, health starting, started 20 min ago, readiness 900 s → readiness-timeout', () => {
    const input = makeInput({
      state: 'starting',
      container: runningContainer({ health: 'starting', startedAt: t(0) }),
      now: t(20),
      readinessTimeoutSec: 900,
    });

    expect(planConverge(input)).toEqual({ kind: 'readiness-timeout' });
  });

  it('R7: desired running, faulted → none', () => {
    const input = makeInput({ state: 'faulted', container: runningContainer() });

    expect(planConverge(input)).toEqual({ kind: 'none' });
  });

  it('R8: desired running, nextRestartAt in 20 s → wait', () => {
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ finishedAt: t(10) }),
      crash: { ...baseCrash(), lastExitAt: t(10), nextRestartAt: t(10, 40) },
      now: t(10, 20),
    });

    expect(planConverge(input)).toEqual({ kind: 'wait', until: t(10, 40) });
  });

  it('P1: faulted, installing, updating or stopping → none', () => {
    for (const state of ['faulted', 'installing', 'updating', 'stopping'] as const) {
      expect(planConverge(makeInput({ state, container: runningContainer() }))).toEqual({
        kind: 'none',
      });
      expect(planConverge(makeInput({ desired: 'stopped', state, container: runningContainer() }))).toEqual({
        kind: 'none',
      });
    }
  });

  it('P2: not-installed → none for any desired state', () => {
    expect(planConverge(makeInput({ desired: 'running', state: 'not-installed' }))).toEqual({
      kind: 'none',
    });
    expect(planConverge(makeInput({ desired: 'stopped', state: 'not-installed' }))).toEqual({
      kind: 'none',
    });
  });

  it('P3: desired stopped, running or starting → stop', () => {
    expect(planConverge(makeInput({ desired: 'stopped', state: 'running', container: runningContainer() }))).toEqual({
      kind: 'stop',
    });
    expect(
      planConverge(
        makeInput({
          desired: 'stopped',
          state: 'starting',
          container: runningContainer({ health: 'starting' }),
        }),
      ),
    ).toEqual({ kind: 'stop' });
  });

  it('P4: desired stopped, stopped → none', () => {
    expect(planConverge(makeInput({ desired: 'stopped', state: 'stopped' }))).toEqual({
      kind: 'none',
    });
  });

  it('P5: desired running, running with old runningSince and count > 0 → reset-crashes', () => {
    const input = makeInput({
      state: 'running',
      container: runningContainer(),
      crash: { ...baseCrash(), count: 2, runningSince: t(0) },
      now: t(31),
    });

    expect(planConverge(input)).toEqual({ kind: 'reset-crashes' });
  });

  it('P6: desired running, running without overdue crashes → none', () => {
    const input = makeInput({
      state: 'running',
      container: runningContainer(),
      crash: { ...baseCrash(), count: 2, runningSince: t(20) },
      now: t(31),
    });

    expect(planConverge(input)).toEqual({ kind: 'none' });
  });

  it('P7: desired running, starting past readiness timeout → readiness-timeout', () => {
    const input = makeInput({
      state: 'starting',
      container: runningContainer({ health: 'starting', startedAt: t(0) }),
      now: t(16),
      readinessTimeoutSec: 900,
    });

    expect(planConverge(input)).toEqual({ kind: 'readiness-timeout' });
  });

  it('P8: desired running, starting within readiness timeout → none', () => {
    const input = makeInput({
      state: 'starting',
      container: runningContainer({ health: 'starting', startedAt: t(0) }),
      now: t(10),
      readinessTimeoutSec: 900,
    });

    expect(planConverge(input)).toEqual({ kind: 'none' });
  });

  it('P9: desired running, exited after Core start and after lastExitAt → crash', () => {
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ exitCode: 137, finishedAt: t(10) }),
      crash: { ...baseCrash(), lastExitAt: t(0) },
      coreStartedAt: t(5),
      now: t(10, 30),
    });

    expect(planConverge(input)).toEqual({
      kind: 'crash',
      exitCode: 137,
      finishedAt: t(10),
    });
  });

  it('P10: desired running, stopped with nextRestartAt in the future → wait', () => {
    const input = makeInput({
      state: 'stopped',
      container: exitedContainer({ finishedAt: t(10) }),
      crash: { ...baseCrash(), lastExitAt: t(10), nextRestartAt: t(10, 40) },
      now: t(10, 20),
    });

    expect(planConverge(input)).toEqual({ kind: 'wait', until: t(10, 40) });
  });

  it('P11: desired running, stopped → start, recreating when specHash differs', () => {
    const crash = { ...baseCrash(), lastExitAt: t(10) };
    expect(
      planConverge(
        makeInput({
          state: 'stopped',
          container: exitedContainer(),
          crash,
          specHash: 'hash-current',
        }),
      ),
    ).toEqual({ kind: 'start', recreate: false });
    expect(
      planConverge(
        makeInput({
          state: 'stopped',
          container: exitedContainer(),
          crash,
          specHash: 'hash-new',
        }),
      ),
    ).toEqual({ kind: 'start', recreate: true });
  });
});
