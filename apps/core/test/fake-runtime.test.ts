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

  it('exit fields follow Docker: null outside exited/dead, finishedAt kept across start', async () => {
    const clock = new FakeClock(new Date('2026-12-17T00:00:00.000Z'));
    const runtime = new FakeRuntime(clock);
    await runtime.ensure(ID, spec());
    expect((await runtime.list())[0]?.info).toMatchObject({ exitCode: null, finishedAt: null });
    expect(await runtime.stop(ID, 10)).toEqual({ exitCode: null, finishedAt: null });

    await runtime.start(ID);
    clock.advance(0);
    clock.advance(5000);
    const stopped = await runtime.stop(ID, 10);
    expect(stopped.exitCode).toBe(0);
    const finishedAt = stopped.finishedAt;
    expect(finishedAt).not.toBeNull();

    await runtime.start(ID);
    const running = (await runtime.list())[0]?.info;
    expect(running).toMatchObject({ status: 'running', exitCode: null });
    expect(running?.finishedAt).toEqual(finishedAt);
  });

  it('emits health_status events and Docker-like stop/remove event order', async () => {
    const clock = new FakeClock(new Date('2026-12-17T00:00:00.000Z'));
    const runtime = new FakeRuntime(clock);
    const controller = new AbortController();
    const seen: string[] = [];
    const collecting = (async () => {
      for await (const event of runtime.events(controller.signal)) seen.push(event.action);
    })();

    await runtime.ensure(ID, spec());
    runtime.setStartDelay(1000);
    await runtime.start(ID);
    clock.advance(1000);
    runtime.setHealth(ID, 'unhealthy');
    runtime.setHealth(ID, 'none');
    runtime.setHealth(ID, 'starting');
    await runtime.stop(ID, 10);
    await runtime.remove(ID, { volumes: false, volumeNames: [] });

    await runtime.ensure(ID, spec());
    await runtime.start(ID);
    clock.advance(1000);
    await runtime.remove(ID, { volumes: false, volumeNames: [] });

    controller.abort();
    await collecting;
    expect(seen).toEqual([
      'create',
      'start',
      'health_status: healthy',
      'health_status: unhealthy',
      'kill',
      'die',
      'stop',
      'destroy',
      'create',
      'start',
      'health_status: healthy',
      'kill',
      'die',
      'destroy',
    ]);
  });

  it('setStopBehaviour, exec unless running, kill no-op and foreign ports', async () => {
    const clock = new FakeClock(new Date('2026-12-17T00:00:00.000Z'));
    const runtime = new FakeRuntime(clock);
    runtime.addForeignPort(2456, 'udp', 'other-program');
    await runtime.ensure(ID, spec());
    expect(await runtime.usedHostPorts()).toContainEqual({ port: 2456, protocol: 'udp', holder: 'other-program' });
    await expect(runtime.exec(ID, ['true'], { timeoutSec: 10 })).rejects.toThrow();
    await runtime.kill(ID);
    expect((await runtime.list())[0]?.info.status).toBe('created');

    runtime.setStopBehaviour(ID, { exitCode: 1 });
    await runtime.start(ID);
    clock.advance(0);
    expect(await runtime.exec(ID, ['true'], { timeoutSec: 10 })).toEqual({ exitCode: 0, stdout: '', stderr: '' });
    expect((await runtime.stop(ID, 10)).exitCode).toBe(1);

    runtime.setStopBehaviour(ID, { hang: true });
    await runtime.start(ID);
    clock.advance(0);
    const stopping = runtime.stop(ID, 5);
    clock.advance(5000);
    await expect(stopping).resolves.toMatchObject({ exitCode: 137 });
    expect((await runtime.list())[0]?.info).toMatchObject({ status: 'exited', exitCode: 137 });
  });

  it('logs fails on the first iteration, not when called', async () => {
    const runtime = new FakeRuntime(new FakeClock());
    const controller = new AbortController();
    const stream = runtime.logs('missing', { follow: false, signal: controller.signal });
    await expect(stream[Symbol.asyncIterator]().next()).rejects.toThrow(/no such container/);
  });

  it('logs rejects an invalid since format on the first iteration', async () => {
    const runtime = new FakeRuntime(new FakeClock());
    await runtime.ensure(ID, spec());
    const controller = new AbortController();
    const stream = runtime.logs(ID, {
      since: '2026-12-17 00:00:00',
      follow: false,
      signal: controller.signal,
    });
    const error = await stream[Symbol.asyncIterator]()
      .next()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('invalid RFC 3339');
  });

  it('endEvents ends open streams, throws the error when given, and later streams work', async () => {
    const runtime = new FakeRuntime(new FakeClock());
    const controller = new AbortController();
    const quiet = runtime.events(controller.signal)[Symbol.asyncIterator]();
    const next = quiet.next();
    runtime.endEvents();
    expect((await next).done).toBe(true);

    const failing = runtime.events(controller.signal)[Symbol.asyncIterator]();
    const pending = failing.next().catch((e: unknown) => e);
    runtime.endEvents(new Error('socket closed'));
    expect(((await pending) as Error).message).toBe('socket closed');

    await runtime.ensure(ID, spec());
    const again = runtime.events(controller.signal)[Symbol.asyncIterator]();
    await runtime.start(ID);
    expect((await again.next()).done).toBe(false);
    controller.abort();
  });
});
