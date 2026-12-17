import type { CoreEvent } from '@gamewarden/contracts';
import { beforeEach, describe, expect, it } from 'vitest';

import { FakeClock } from '../../../test/fake-clock.ts';
import { MemoryActivityStore, MemoryJobStore } from '../../../test/memory-stores.ts';
import { ActivityLog } from '../activity.ts';
import { AppError } from '../errors.ts';
import { EventBus } from '../events.ts';
import { JobRunner } from './runner.ts';
import type { JobStep } from './types.ts';

/** Lets pending promise chains run; zero wall time (no timers on the fake clock are touched). */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

let clock: FakeClock;
let jobs: MemoryJobStore;
let activity: MemoryActivityStore;
let events: CoreEvent[];
let runner: JobRunner;

beforeEach(() => {
  clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
  jobs = new MemoryJobStore();
  activity = new MemoryActivityStore();
  events = [];
  const bus = new EventBus();
  bus.subscribe((event) => events.push(event));
  let n = 0;
  const newId = (): string => `id${++n}`;
  runner = new JobRunner({
    jobs,
    events: bus,
    clock,
    newId,
    activity: new ActivityLog({ store: activity, events: bus, clock, newId }),
  });
});

const states = (): string[] =>
  events.flatMap((event) => (event.type === 'job.updated' ? [`${event.data.state}:${event.data.step ?? '-'}`] : []));

const create = () => runner.createJob({ instanceId: 'valheim', kind: 'install', actor: 'operator' });

describe('JobRunner', () => {
  it('success path: queued → running (per step) → succeeded, with events and log', async () => {
    const job = await create();
    expect(job.state).toBe('queued');
    const steps: JobStep[] = [
      {
        name: 'pull',
        run: (ctx) => {
          ctx.log('pulling');
          return Promise.resolve();
        },
      },
      { name: 'start', run: () => Promise.resolve() },
    ];
    const done = await runner.runJob(job, steps);

    expect(done.state).toBe('succeeded');
    expect(done.startedAt).toEqual(clock.now());
    expect(done.finishedAt).toEqual(clock.now());
    expect(states()).toEqual(['queued:-', 'running:-', 'running:pull', 'running:start', 'succeeded:start']);
    const stored = await jobs.get(job.id);
    expect(stored?.log.map((entry) => [entry.seq, entry.line])).toEqual([[1, 'pulling']]);
    expect(events.filter((event) => event.type === 'job.log')).toHaveLength(1);
    expect(activity.entries).toHaveLength(0);
  });

  it('retries after 15 s on the fake clock, then succeeds with attempt 2', async () => {
    const job = await create();
    const seen: Array<[string, number]> = [];
    let failures = 1;
    const steps: JobStep[] = [
      {
        name: 'pull',
        run: (ctx) => {
          seen.push(['pull', ctx.attempt]);
          return Promise.resolve();
        },
      },
      {
        name: 'container',
        run: (ctx) => {
          seen.push(['container', ctx.attempt]);
          if (failures-- > 0) return Promise.reject(new Error('flaky'));
          return Promise.resolve();
        },
      },
    ];
    const result = runner.runJob(job, steps, { retries: 3, backoffSec: [15, 60, 120], retryFromStep: 'container' });
    await settle();
    expect(seen).toEqual([
      ['pull', 1],
      ['container', 1],
    ]);
    clock.advance(14_999);
    await settle();
    expect(seen).toHaveLength(2);
    clock.advance(1);
    const done = await result;
    expect(seen).toEqual([
      ['pull', 1],
      ['container', 1],
      ['container', 2],
    ]);
    expect(done.state).toBe('succeeded');
    expect(done.attempt).toBe(2);
    expect(activity.entries).toHaveLength(0);
  });

  it('final failure: failed with the AppError code and a job.failed activity', async () => {
    const job = await create();
    const steps: JobStep[] = [{ name: 'pull', run: () => Promise.reject(new AppError('port-conflict', 'port busy')) }];
    const done = await runner.runJob(job, steps);
    expect(done).toMatchObject({ state: 'failed', errorCode: 'port-conflict', errorMessage: 'port busy' });
    expect(activity.entries).toHaveLength(1);
    expect(activity.entries[0]).toMatchObject({
      actor: 'operator',
      action: 'job.failed',
      instanceId: 'valheim',
      jobId: job.id,
      result: 'failed',
    });
    expect(events.at(-1)).toMatchObject({ type: 'activity.created' });
  });

  it('isRetryable false: fails at once without waiting or retrying', async () => {
    const job = await create();
    let calls = 0;
    const steps: JobStep[] = [
      {
        name: 'container',
        run: () => {
          calls += 1;
          return Promise.reject(new AppError('refusing', 'refusing: foreign'));
        },
      },
    ];
    const done = await runner.runJob(job, steps, {
      retries: 3,
      backoffSec: [15],
      isRetryable: (error) => !(error instanceof AppError && error.code === 'refusing'),
    });
    expect(calls).toBe(1);
    expect(done).toMatchObject({ state: 'failed', errorCode: 'refusing', attempt: 1 });
  });

  it('final failure after retries uses code internal for a plain Error', async () => {
    const job = await create();
    let calls = 0;
    const steps: JobStep[] = [
      {
        name: 'pull',
        run: () => {
          calls += 1;
          return Promise.reject(new Error('nope'));
        },
      },
    ];
    const result = runner.runJob(job, steps, { retries: 2, backoffSec: [15, 60] });
    await settle();
    clock.advance(15_000);
    await settle();
    clock.advance(60_000);
    const done = await result;
    expect(calls).toBe(3);
    expect(done).toMatchObject({ state: 'failed', errorCode: 'internal', errorMessage: 'nope', attempt: 3 });
  });

  it('cancel a queued job: it becomes cancelled and never runs', async () => {
    const job = await create();
    expect(await runner.cancel(job.id)).toBe('cancelled');
    let ran = false;
    const done = await runner.runJob(job, [
      {
        name: 'pull',
        run: () => {
          ran = true;
          return Promise.resolve();
        },
      },
    ]);
    expect(ran).toBe(false);
    expect(done.state).toBe('cancelled');
    expect((await jobs.get(job.id))?.state).toBe('cancelled');
    expect(states().at(-1)).toBe('cancelled:-');
  });

  it('cancel a running job through its signal', async () => {
    const job = await create();
    let second = false;
    const steps: JobStep[] = [
      {
        name: 'pull',
        run: (ctx) =>
          new Promise<void>((_resolve, reject) => {
            ctx.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
      },
      {
        name: 'start',
        run: () => {
          second = true;
          return Promise.resolve();
        },
      },
    ];
    const result = runner.runJob(job, steps);
    await settle();
    expect(await runner.cancel(job.id)).toBe('aborting');
    const done = await result;
    expect(done.state).toBe('cancelled');
    expect(second).toBe(false);
    expect(activity.entries).toHaveLength(0);
  });

  it('a running step that returns after abort still ends cancelled, and later steps do not run', async () => {
    const job = await create();
    let second = false;
    const steps: JobStep[] = [
      {
        name: 'pull',
        run: (ctx) => new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve())),
      },
      {
        name: 'start',
        run: () => {
          second = true;
          return Promise.resolve();
        },
      },
    ];
    const result = runner.runJob(job, steps);
    await settle();
    await runner.cancel(job.id);
    expect((await result).state).toBe('cancelled');
    expect(second).toBe(false);
  });

  it('cancel while waiting to retry ends cancelled', async () => {
    const job = await create();
    const result = runner.runJob(job, [{ name: 'pull', run: () => Promise.reject(new Error('x')) }], {
      retries: 1,
      backoffSec: [15],
    });
    await settle();
    await runner.cancel(job.id);
    expect((await result).state).toBe('cancelled');
  });

  it('keeps 2000 log lines, drops the rest and writes one dropped line', async () => {
    const job = await create();
    await runner.runJob(job, [
      {
        name: 'pull',
        run: (ctx) => {
          for (let i = 1; i <= 2001; i += 1) ctx.log(`line ${i}`);
          return Promise.resolve();
        },
      },
    ]);
    const log = (await jobs.get(job.id))?.log ?? [];
    expect(log).toHaveLength(2001);
    expect(log[1999]?.line).toBe('line 2000');
    expect(log[2000]).toMatchObject({ seq: 2001, line: '… 1 lines dropped' });
    expect(events.filter((event) => event.type === 'job.log')).toHaveLength(2001);
  });

  it('redacts secrets in log lines and error messages', async () => {
    const { registerSecret } = await import('../../shared/redact.ts');
    registerSecret('s3cr3t-value');
    const job = await create();
    const done = await runner.runJob(job, [
      {
        name: 'pull',
        run: (ctx) => {
          ctx.log('using s3cr3t-value');
          return Promise.reject(new Error('bad s3cr3t-value'));
        },
      },
    ]);
    expect((await jobs.get(job.id))?.log[0]?.line).toBe('using ••••');
    expect(done.errorMessage).toBe('bad ••••');
  });

  it('progress is stored and emitted at most once per second', async () => {
    const job = await create();
    const result = runner.runJob(job, [
      {
        name: 'pull',
        run: async (ctx) => {
          ctx.progress(10);
          ctx.progress(20);
          clock.advance(1000);
          ctx.progress(30);
          await Promise.resolve();
        },
      },
    ]);
    await result;
    const progress = events.flatMap((event) =>
      event.type === 'job.updated' && event.data.progress !== null ? [event.data.progress] : [],
    );
    expect(progress).toEqual([10, 30, 30]);
  });

  it('markInterrupted: queued and running jobs become failed core-restarted', async () => {
    const queued = await create();
    const running = await create();
    await jobs.update(running.id, { state: 'running' });
    const finished = await create();
    await jobs.update(finished.id, { state: 'succeeded' });

    expect(await runner.markInterrupted()).toBe(2);
    for (const id of [queued.id, running.id]) {
      expect(jobs.jobs.get(id)).toMatchObject({ state: 'failed', errorCode: 'core-restarted' });
    }
    expect(jobs.jobs.get(finished.id)?.state).toBe('succeeded');
    expect(activity.entries.map((entry) => entry.action)).toEqual(['job.failed', 'job.failed']);
    expect(events.filter((e) => e.type === 'job.updated' && e.data.state === 'failed')).toHaveLength(2);
  });

  it('an AbortError the job did not ask for (a step timeout) is retried, then fails', async () => {
    const job = await create();
    let calls = 0;
    const steps: JobStep[] = [
      {
        name: 'pull',
        run: () => {
          calls += 1;
          return Promise.reject(new DOMException('step timeout', 'AbortError'));
        },
      },
    ];
    const result = runner.runJob(job, steps, { retries: 3, backoffSec: [15] });
    for (let i = 0; i < 3; i += 1) {
      await settle();
      clock.advance(15_000);
    }
    const done = await result;
    expect(calls).toBe(4);
    expect(done.state).toBe('failed');
    expect(activity.entries.map((entry) => entry.action)).toEqual(['job.failed']);
  });

  it('the last progress value skipped by the throttle is written before the step ends', async () => {
    const job = await create();
    await runner.runJob(job, [
      {
        name: 'pull',
        run: (ctx) => {
          ctx.progress(10);
          ctx.progress(100);
          return Promise.resolve();
        },
      },
    ]);
    const progress = events.flatMap((event) =>
      event.type === 'job.updated' && event.data.progress !== null ? [event.data.progress] : [],
    );
    expect(progress.slice(0, 2)).toEqual([10, 100]);
  });

  it('markInterrupted counts only the jobs it updated', async () => {
    const job = await create();
    const original = jobs.update.bind(jobs);
    jobs.update = (id, patch) => (id === job.id ? Promise.resolve(undefined) : original(id, patch));
    expect(await runner.markInterrupted()).toBe(0);
  });
});
