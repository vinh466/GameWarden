import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { settle, START } from '../../test/app-harness.ts';
import { createCoreHarness, INSTANCE_ID as ID, type CoreHarness } from '../../test/core-harness.ts';
import type { InstanceRecord } from './ports.ts';
import { getInstance } from './reads.ts';
import { runStartup } from './startup.ts';

let h: CoreHarness;

beforeEach(async () => {
  h = await createCoreHarness();
});
afterEach(async () => {
  await h.close(elapse);
});

/** Runs `seconds` of fake time; pending promise chains run between 1 s steps. */
async function elapse(seconds: number): Promise<void> {
  for (let i = 0; i < seconds; i += 1) {
    for (let k = 0; k < 3; k += 1) await settle();
    h.clock.advance(1000);
  }
  for (let k = 0; k < 3; k += 1) await settle();
}

const calls = (method: string): number => h.runtime.calls.filter((call) => call.method === method).length;
const instance = (): Promise<InstanceRecord | undefined> => h.instances.get(ID);
const actions = async (): Promise<string[]> => (await h.activity.list()).map((row) => row.action);

describe('reconciler', () => {
  it('REQ-LC-007: a crash restarts after 10 s; the fifth crash faults with crash-limit', async () => {
    await h.insertRunning();
    const core = h.newCore();
    await core.start();
    await elapse(2);
    expect((await instance())?.state).toBe('running');
    expect(calls('start')).toBe(1);

    h.runtime.crash(ID, 137);
    await elapse(9);
    expect(calls('start')).toBe(1);
    await elapse(2);
    expect(calls('start')).toBe(2);
    await elapse(3);
    expect((await instance())?.state).toBe('running');

    for (const wait of [30, 60, 120]) {
      h.runtime.crash(ID, 137);
      await elapse(wait + 5);
      expect((await instance())?.state).toBe('running');
    }
    expect(calls('start')).toBe(5);
    h.runtime.crash(ID, 137);
    await elapse(5);
    const stored = await instance();
    expect(stored?.state).toBe('faulted');
    expect(stored?.faultedReason).toBe('crash-limit');
    expect(await actions()).toContain('instance.faulted');
    expect(calls('start')).toBe(5);
  });

  it('a faulted instance stays faulted across a Core restart', async () => {
    await h.insertRunning();
    await h.instances.update(ID, {
      faultedReason: 'crash-limit',
      faultedAt: START,
      state: 'faulted',
    });
    await h.newCore().start();
    await elapse(35);
    expect(calls('start')).toBe(0);
    expect((await instance())?.state).toBe('faulted');
  });

  it('REQ-LC-008: a new Core next to a running container makes no start or stop call', async () => {
    await h.insertRunning();
    const first = h.newCore();
    await first.start();
    await elapse(2);
    await first.stop();
    const before = h.runtime.calls.filter((call) => call.method === 'start' || call.method === 'stop').length;
    await elapse(60);

    const second = h.newCore();
    await second.start();
    await elapse(35);
    expect(h.runtime.calls.filter((call) => call.method === 'start' || call.method === 'stop')).toHaveLength(before);
    expect((await instance())?.state).toBe('running');
  });

  it('REQ-LC-009: a container that exited before Core started is started, uncounted, and recovered', async () => {
    await h.insertRunning();
    const first = h.newCore();
    await first.start();
    await elapse(2);
    await first.stop();
    h.runtime.crash(ID, 0);
    await elapse(60);

    const second = h.newCore();
    await second.start();
    await elapse(5);
    const stored = await instance();
    expect(stored?.state).toBe('running');
    expect(stored?.crashCount).toBe(0);
    expect(calls('start')).toBe(2);
    const rows = await h.activity.list();
    expect(rows.filter((row) => row.action === 'instance.recovered')).toHaveLength(1);
    expect(rows.find((row) => row.action === 'instance.recovered')?.actor).toBe('system');
    expect(rows.some((row) => row.action === 'instance.crashed')).toBe(false);
  });

  it('a readiness timeout stops the container and counts a crash', async () => {
    await h.insertRunning();
    h.runtime.setStartDelay(3_600_000);
    await h.newCore().start();
    await elapse(70);
    const crashed = (await h.activity.list()).find((row) => row.action === 'instance.crashed');
    expect(crashed?.details?.reason).toBe('readiness-timeout');
    expect(calls('stop')).toBeGreaterThanOrEqual(1);
    expect((await instance())?.crashCount).toBe(1);
  });

  it('a crash is found by the 30 s sweep when the event stream is silent', async () => {
    await h.insertRunning();
    const core = h.newCore();
    await core.start();
    await elapse(2);
    await core.stop();
    // A stream that never reports anything: the reconnect path stays quiet too.
    h.runtime.events = (signal: AbortSignal) => ({
      [Symbol.asyncIterator]: () => ({
        next: () =>
          new Promise<IteratorResult<{ instanceId: string; action: string }>>((resolve) => {
            signal.addEventListener('abort', () => resolve({ value: undefined, done: true }), { once: true });
          }),
      }),
    });
    const second = h.newCore();
    await second.start();
    await elapse(2);
    h.runtime.crash(ID, 137);
    await elapse(5);
    expect((await instance())?.crashCount).toBe(0);
    await elapse(30);
    expect((await instance())?.crashCount).toBe(1);
    expect(await actions()).toContain('instance.crashed');
  });

  it('an ended event stream reconnects after 1 s and reconciles everything', async () => {
    await h.insertRunning();
    await h.newCore().start();
    await elapse(2);
    const opened = calls('events');
    h.runtime.endEvents(new Error('socket closed'));
    h.runtime.crash(ID, 137);
    await elapse(1);
    expect(calls('events')).toBe(opened + 1);
    await elapse(12);
    expect((await instance())?.crashCount).toBe(1);
    expect(calls('start')).toBe(2);
  });

  it('only state-changing container events queue a converge', async () => {
    await h.insertRunning();
    const pending: Array<{ instanceId: string; action: string }> = [];
    let wake: (() => void) | null = null;
    h.runtime.events = (signal: AbortSignal) => ({
      [Symbol.asyncIterator]: () => ({
        async next(): Promise<IteratorResult<{ instanceId: string; action: string }>> {
          for (;;) {
            const event = pending.shift();
            if (event) return { value: event, done: false };
            if (signal.aborted) return { value: undefined, done: true };
            await new Promise<void>((resolve) => {
              wake = resolve;
              signal.addEventListener('abort', () => resolve(), { once: true });
            });
          }
        },
      }),
    });
    const push = (action: string): void => {
      pending.push({ instanceId: ID, action });
      wake?.();
    };
    await h.newCore().start();
    await elapse(5);
    const lists = calls('list');
    push('exec_start: sh');
    push('attach');
    push('detach');
    await elapse(3);
    expect(calls('list')).toBe(lists);
    push('health_status: unhealthy');
    await elapse(1);
    expect(calls('list')).toBeGreaterThan(lists);
    const afterHealth = calls('list');
    push('die');
    await elapse(1);
    expect(calls('list')).toBeGreaterThan(afterHealth);
  });

  it('lastPlan is kept per instance from the converge executor', async () => {
    await h.insertRunning();
    const core = h.newCore();
    expect(core.reconciler.lastPlan(ID)).toBeUndefined();
    await core.start();
    for (let k = 0; k < 3; k += 1) await settle();
    expect(core.reconciler.lastPlan(ID)?.action).toEqual({ kind: 'start', recreate: false });
    await elapse(3);
    expect(core.reconciler.lastPlan(ID)?.action).toEqual({ kind: 'none' });
    expect(core.reconciler.lastPlan(ID)?.at.getTime()).toBeGreaterThan(START.getTime() - 1);
  });

  it('stop() cancels the sweep and per-instance timers and never touches the game', async () => {
    await h.insertRunning();
    const core = h.newCore();
    await core.start();
    await elapse(2);
    h.runtime.crash(ID, 137);
    await elapse(2);
    await core.stop();
    const before = calls('start') + calls('stop') + calls('kill');
    await elapse(120);
    expect(calls('start') + calls('stop') + calls('kill')).toBe(before);
  });

  it('markInterrupted runs before the first converge', async () => {
    await h.insertRunning();
    const core = h.newCore();
    const order: string[] = [];
    const ctx = {
      ...core.ctx,
      runner: {
        markInterrupted: () => {
          order.push('markInterrupted');
          return Promise.resolve(0);
        },
      },
    } as unknown as typeof core.ctx;
    await runStartup({
      ctx,
      reconciler: {
        ...core.reconciler,
        start: () => {
          order.push('start');
        },
      },
    });
    expect(order).toEqual(['markInterrupted', 'start']);
  });

  it('startup marks unfinished jobs failed with core-restarted', async () => {
    await h.insertRunning();
    const jobs = h.jobs;
    await jobs.insert({
      id: 'old-job',
      instanceId: ID,
      kind: 'start',
      state: 'running',
      step: null,
      progress: null,
      attempt: 1,
      actor: 'system',
      errorCode: null,
      errorMessage: null,
      createdAt: START,
      startedAt: START,
      finishedAt: null,
    });
    await h.newCore().start();
    expect((await jobs.get('old-job'))?.errorCode).toBe('core-restarted');
  });

  it('shutdown while a converge is in flight starts, stops and counts nothing', async () => {
    await h.insertRunning();
    const first = h.newCore();
    await first.start();
    await elapse(2);
    await first.stop();
    const second = h.newCore();
    h.runtime.crash(ID, 137);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = h.runtime.list.bind(h.runtime);
    h.runtime.list = async () => {
      await gate;
      return list();
    };
    const before = calls('start') + calls('stop') + calls('kill');
    await second.start();
    for (let k = 0; k < 3; k += 1) await settle();
    second.beginShutdown();
    release();
    await elapse(40);
    expect(calls('start') + calls('stop') + calls('kill')).toBe(before);
    expect((await instance())?.crashCount).toBe(0);
    expect(await actions()).not.toContain('instance.crashed');
  });

  it('an Operator stop then a Core restart then an Operator start is not a recovery', async () => {
    await h.insertRunning();
    const first = h.newCore();
    await first.start();
    await elapse(3);
    await first.commands.stop(ID, 'operator');
    await elapse(5);
    expect((await instance())?.state).toBe('stopped');
    await first.stop();
    await elapse(30);

    const second = h.newCore();
    await second.start();
    await elapse(3);
    await second.commands.start(ID, 'operator');
    await elapse(5);
    expect((await instance())?.state).toBe('running');
    expect(await actions()).not.toContain('instance.recovered');
  });

  it('instance.recovered is written once per Core run', async () => {
    await h.insertRunning();
    const first = h.newCore();
    await first.start();
    await elapse(3);
    await first.stop();
    h.runtime.crash(ID, 0);
    await elapse(30);
    const second = h.newCore();
    await second.start();
    await elapse(5);
    h.runtime.crash(ID, 137);
    await elapse(15);
    expect(calls('start')).toBe(3);
    expect((await actions()).filter((action) => action === 'instance.recovered')).toHaveLength(1);
  });

  it('the event stream reconnects after 1, 2, 5, 10, 30, 30 s and a 60 s stream resets the delay', async () => {
    await h.newCore().start();
    await elapse(1);
    let opened = calls('events');
    for (const delay of [1, 2, 5, 10, 30, 30]) {
      h.runtime.endEvents();
      await elapse(delay - 1);
      expect(calls('events')).toBe(opened);
      await elapse(1);
      expect(calls('events')).toBe(opened + 1);
      opened += 1;
    }
    await elapse(61);
    h.runtime.endEvents();
    await elapse(1);
    expect(calls('events')).toBe(opened + 1);
  });
});

describe('auto-stop (REQ-OPS-007)', () => {
  const HOUR = 3600;

  /** An instance running since START, started 10:00 on the fake clock; the reconciler sweeps every 30 s. */
  async function runningCore(autoStopHours: number) {
    await h.insertRunning();
    const core = h.newCore(undefined, { autoStopHours });
    await core.start();
    await elapse(2);
    expect((await instance())?.state).toBe('running');
    return core;
  }

  it('4 h: not stopped at 3:59:59 after the start, stopped by the sweep at 4:00:00, activity by system', async () => {
    const core = await runningCore(4);
    const startedAt = (await instance())?.lastStartedAt;
    expect(startedAt).toBeTruthy();
    const due = new Date((startedAt?.getTime() ?? 0) + 4 * HOUR * 1000).toISOString();
    expect((await getInstance(core.ctx, ID)).autoStopAt).toBe(due);
    // The clock is 2 s past the reconciler start; the start itself happened at START + 0..1 s.
    const untilDue = (startedAt?.getTime() ?? 0) + 4 * HOUR * 1000 - h.clock.now().getTime();
    await elapse(untilDue / 1000 - 1);
    expect(h.clock.now().getTime()).toBe((startedAt?.getTime() ?? 0) + 4 * HOUR * 1000 - 1000);
    expect((await instance())?.desired).toBe('running');
    expect(calls('stop')).toBe(0);
    await elapse(31);
    expect((await instance())?.desired).toBe('stopped');
    expect((await instance())?.state).toBe('stopped');
    expect(calls('stop')).toBe(1);
    expect((await getInstance(core.ctx, ID)).autoStopAt).toBeNull();
    const rows = await h.activity.list();
    expect(rows.filter((row) => row.action === 'instance.auto-stopped')).toMatchObject([
      { actor: 'system', instanceId: ID },
    ]);
    expect(rows.find((row) => row.action === 'instance.stop')).toMatchObject({ actor: 'system' });
  });

  it('0: never stops, however long it runs', async () => {
    const core = await runningCore(0);
    expect((await getInstance(core.ctx, ID)).autoStopAt).toBeNull();
    await elapse(5 * HOUR);
    expect((await instance())?.desired).toBe('running');
    expect(calls('stop')).toBe(0);
  });

  it('a start resets the clock: a restart after 3 h keeps the server up past the first 4 h', async () => {
    await runningCore(4);
    await elapse(3 * HOUR);
    await h.instances.update(ID, { lastStartedAt: h.clock.now() });
    await elapse(2 * HOUR);
    expect((await instance())?.desired).toBe('running');
    await elapse(2 * HOUR + 60);
    expect((await instance())?.desired).toBe('stopped');
  });

  it('a fresh start after a long stop counts from the operator start, at once', async () => {
    await h.insertRunning();
    await h.instances.update(ID, {
      desired: 'stopped',
      lastStartedAt: new Date(h.clock.now().getTime() - 5 * HOUR * 1000),
    });
    const core = h.newCore(undefined, { autoStopHours: 4 });
    await core.start();
    await elapse(5);
    await core.commands.start(ID, 'operator');
    // Before the start job has run: the old start time must not make the next sweep stop it.
    expect((await instance())?.lastStartedAt?.getTime()).toBe(h.clock.now().getTime());
    await elapse(100);
    expect((await instance())?.state).toBe('running');
    expect(await actions()).not.toContain('instance.auto-stopped');
  });

  it('a server waiting for its crash restart is left to the crash policy, however old lastStartedAt is', async () => {
    await h.insertRunning();
    const core = h.newCore(undefined, { autoStopHours: 4 });
    await core.start();
    await elapse(23);
    expect((await instance())?.state).toBe('running');
    h.runtime.crash(ID, 137);
    await h.instances.update(ID, { lastStartedAt: new Date(h.clock.now().getTime() - 5 * HOUR * 1000) });
    // The sweep at 30 s lands inside the 10 s restart wait.
    await elapse(8);
    expect((await instance())?.state).not.toBe('running');
    expect(await actions()).not.toContain('instance.auto-stopped');
    expect((await instance())?.desired).toBe('running');
  });

  it('is skipped while a job is active for the instance, then done by the next sweep', async () => {
    await runningCore(1);
    const now = h.clock.now();
    await h.jobs.insert({
      id: 'busy-job',
      instanceId: ID,
      kind: 'update-image',
      state: 'running',
      step: 'pull',
      progress: null,
      attempt: 1,
      actor: 'operator',
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      startedAt: now,
      finishedAt: null,
    });
    await elapse(HOUR + 60);
    expect((await instance())?.desired).toBe('running');
    expect(await actions()).not.toContain('instance.auto-stopped');
    await h.jobs.update('busy-job', { state: 'succeeded', finishedAt: h.clock.now() });
    await elapse(60);
    expect((await instance())?.desired).toBe('stopped');
  });
});
