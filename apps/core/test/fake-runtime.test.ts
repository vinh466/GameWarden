import { describe, expect, it } from 'vitest';
import type { ContainerSpec } from '../src/domain/types.ts';
import { FakeClock } from './fake-clock.ts';
import { FakeRuntime } from './fake-runtime.ts';

const ID = 'palworld-main';

function spec(overrides: Partial<ContainerSpec> = {}): ContainerSpec {
  return {
    image: 'gamewarden-fake-game:test',
    env: {},
    ports: [],
    volumes: [],
    memoryLimitBytes: null,
    stopTimeoutSec: 10,
    labels: {},
    ...overrides,
  };
}

describe('FakeRuntime', () => {
  it('start then advance → healthy', async () => {
    const clock = new FakeClock(new Date('2026-12-17T00:00:00.000Z'));
    const runtime = new FakeRuntime(clock);
    await runtime.ensure(ID, spec());
    await runtime.start(ID);
    const started = (await runtime.list())[0];
    expect(started?.info).toMatchObject({ status: 'running', health: 'starting' });

    clock.advance(0);
    const healthy = (await runtime.list())[0];
    expect(healthy?.info.health).toBe('healthy');
  });

  it('setStartDelay waits on the fake clock before health is healthy', async () => {
    const clock = new FakeClock(new Date('2026-12-17T00:00:00.000Z'));
    const runtime = new FakeRuntime(clock);
    runtime.setStartDelay(1000);
    await runtime.ensure(ID, spec());
    await runtime.start(ID);
    clock.advance(999);
    expect((await runtime.list())[0]?.info.health).toBe('starting');
    clock.advance(1);
    expect((await runtime.list())[0]?.info.health).toBe('healthy');
  });

  it('crash → exited with the exit code and an event', async () => {
    const clock = new FakeClock(new Date('2026-12-17T00:00:00.000Z'));
    const runtime = new FakeRuntime(clock);
    await runtime.ensure(ID, spec());
    await runtime.start(ID);
    clock.advance(0);

    const controller = new AbortController();
    const events = runtime.events(controller.signal)[Symbol.asyncIterator]();
    const pending = events.next();
    runtime.crash(ID, 137);
    const result = await pending;

    expect(result.done).toBe(false);
    expect(result.value).toEqual({ instanceId: ID, action: 'die' });
    const [instance] = await runtime.list();
    expect(instance?.info).toMatchObject({
      status: 'exited',
      health: 'none',
      exitCode: 137,
    });
    expect(instance?.info.finishedAt).toEqual(clock.now());
    controller.abort();
    await events.return?.();
  });
});
