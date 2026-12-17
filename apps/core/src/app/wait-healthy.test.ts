import { beforeEach, describe, expect, it } from 'vitest';

import { FakeClock } from '../../test/fake-clock.ts';
import { FakeRuntime } from '../../test/fake-runtime.ts';
import { AppError } from './errors.ts';
import { abortable, waitHealthy } from './wait-healthy.ts';

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const spec = {
  image: 'img:1',
  env: {},
  ports: [],
  volumes: [],
  memoryLimitBytes: null,
  stopTimeoutSec: 5,
  labels: {},
};

let clock: FakeClock;
let runtime: FakeRuntime;
beforeEach(async () => {
  clock = new FakeClock(new Date('2026-01-01T00:00:00.000Z'));
  runtime = new FakeRuntime(clock);
  await runtime.ensure('a', spec);
  await runtime.start('a');
});

async function advanceUntil(done: Promise<unknown>, seconds: number): Promise<void> {
  let finished = false;
  void done.then(
    () => (finished = true),
    () => (finished = true),
  );
  for (let i = 0; i < seconds && !finished; i += 1) {
    await settle();
    clock.advance(1000);
  }
  await settle();
}

describe('waitHealthy', () => {
  it('resolves once the container is healthy, polling every 2 s', async () => {
    runtime.setHealth('a', 'starting');
    const done = waitHealthy({ runtime, clock }, 'a', { timeoutSec: 60, signal: new AbortController().signal });
    await settle();
    const polls = (): number => runtime.calls.filter((call) => call.method === 'list').length;
    expect(polls()).toBe(1);
    clock.advance(1999);
    await settle();
    expect(polls()).toBe(1);
    clock.advance(1);
    await settle();
    expect(polls()).toBe(2);
    runtime.setHealth('a', 'healthy');
    clock.advance(2000);
    await expect(done).resolves.toBeUndefined();
  });

  it('a container without a health check is ready when running', async () => {
    runtime.setHealth('a', 'none');
    await expect(
      waitHealthy({ runtime, clock }, 'a', { timeoutSec: 60, signal: new AbortController().signal }),
    ).resolves.toBeUndefined();
  });

  it('fails early when the container exits, with its exit code', async () => {
    runtime.setHealth('a', 'starting');
    const done = waitHealthy({ runtime, clock }, 'a', { timeoutSec: 600, signal: new AbortController().signal });
    const failure = done.catch((error: unknown) => error);
    await settle();
    runtime.crash('a', 3);
    await advanceUntil(failure, 5);
    const error = await failure;
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'container-exited', details: { exitCode: 3 } });
  });

  it('its own timeout fails the step (readiness-timeout) and is not an abort', async () => {
    runtime.setHealth('a', 'starting');
    const controller = new AbortController();
    const failure = waitHealthy({ runtime, clock }, 'a', { timeoutSec: 10, signal: controller.signal }).catch(
      (error: unknown) => error,
    );
    await advanceUntil(failure, 30);
    expect(await failure).toMatchObject({ code: 'readiness-timeout' });
    expect(controller.signal.aborted).toBe(false);
  });

  it('an abort stops the wait at once', async () => {
    runtime.setHealth('a', 'starting');
    const controller = new AbortController();
    const failure = waitHealthy({ runtime, clock }, 'a', { timeoutSec: 600, signal: controller.signal }).catch(
      (error: unknown) => error,
    );
    await settle();
    controller.abort();
    expect(await failure).toBeInstanceOf(DOMException);
  });
});

describe('abortable', () => {
  it('rejects when the signal aborts before the promise settles', async () => {
    const controller = new AbortController();
    const slow = new Promise<number>(() => undefined);
    const result = abortable(slow, controller.signal).catch((error: unknown) => error);
    controller.abort();
    expect(await result).toBeInstanceOf(DOMException);
    await expect(abortable(Promise.resolve(1), new AbortController().signal)).resolves.toBe(1);
  });
});
