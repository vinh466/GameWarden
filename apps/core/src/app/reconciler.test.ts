import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { settle, START } from '../../test/app-harness.ts';
import { createCoreHarness, INSTANCE_ID as ID, type CoreHarness } from '../../test/core-harness.ts';
import type { InstanceRecord } from './ports.ts';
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
    await elapse(2);
    expect(core.reconciler.lastPlan(ID)?.action.kind).toBeDefined();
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
});
