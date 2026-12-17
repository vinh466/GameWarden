import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstanceSummary, JobSummary } from '@gamewarden/contracts';

import { ApiError } from './client.ts';
import { applyEvent, startLiveEvents, type EventSourceLike } from './events.ts';
import { queryKeys } from './queryKeys.ts';

function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function summary(id: string, overrides: Partial<InstanceSummary> = {}): InstanceSummary {
  return {
    id,
    name: id,
    adapterId: 'fake',
    adapterName: 'Fake game',
    state: 'stopped',
    desired: 'stopped',
    flags: [],
    activeJob: null,
    ports: [],
    connectAddress: null,
    image: 'gamewarden-fake-game:test',
    updatedAt: '2026-12-17T00:00:00.000Z',
    ...overrides,
  };
}

function job(id: string, overrides: Partial<JobSummary> = {}): JobSummary {
  return {
    id,
    instanceId: 'a',
    kind: 'install',
    state: 'running',
    step: 'pull',
    progress: 0.25,
    error: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    startedAt: '2026-12-17T00:00:01.000Z',
    finishedAt: null,
    ...overrides,
  };
}

function activity(id: string) {
  return {
    id,
    at: '2026-12-17T00:00:00.000Z',
    actor: 'operator',
    action: 'instance.start',
    instanceId: 'a',
    jobId: null,
    result: 'ok' as const,
    details: null,
  };
}

describe('applyEvent', () => {
  it('invalidates every query on hello', () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.instances, { instances: [] });
    queryClient.setQueryData(queryKeys.jobs, { jobs: [] });
    queryClient.setQueryData(queryKeys.activity, { activity: [] });
    queryClient.setQueryData(queryKeys.setup, { needed: false });
    queryClient.setQueryData(queryKeys.me, { kind: 'operator', username: 'operator' });

    applyEvent(queryClient, {
      type: 'hello',
      data: { coreId: 'core-1', version: '0.4.0', startedAt: '2026-12-17T00:00:00.000Z' },
    });

    for (const query of queryClient.getQueryCache().getAll()) {
      expect(query.state.isInvalidated, query.queryKey.join('/')).toBe(true);
    }
  });

  it('instance.updated inserts unknown instances and replaces known ones in the list', () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.instances, { instances: [summary('a')] });

    applyEvent(queryClient, { type: 'instance.updated', data: summary('b', { state: 'running' }) });
    applyEvent(queryClient, { type: 'instance.updated', data: summary('a', { state: 'starting' }) });

    expect(queryClient.getQueryData(queryKeys.instances)).toEqual({
      instances: [summary('a', { state: 'starting' }), summary('b', { state: 'running' })],
    });
  });

  it('instance.updated merges into the cached detail and invalidates it', () => {
    const queryClient = createQueryClient();
    const detail = {
      ...summary('a'),
      settings: { port: 8211 },
      secretKeys: [],
      crash: { count: 2, nextRestartAt: null, lastExitCode: 1, lastExitAt: null },
      faultedReason: 'crashed',
      installedAt: null,
      buildId: 'build-1',
      memoryLimit: null,
      imageUpdateAvailable: false,
      console: { stdin: true },
    };
    queryClient.setQueryData(queryKeys.instance('a'), { instance: detail });
    queryClient.setQueryData(queryKeys.instances, { instances: [summary('a')] });

    applyEvent(queryClient, { type: 'instance.updated', data: summary('a', { state: 'running' }) });

    expect(queryClient.getQueryData(queryKeys.instance('a'))).toMatchObject({
      instance: {
        id: 'a',
        state: 'running',
        settings: { port: 8211 },
        crash: { count: 2 },
        faultedReason: 'crashed',
      },
    });
    expect(queryClient.getQueryState(queryKeys.instance('a'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.instances)?.isInvalidated).toBe(false);
  });

  it('instance.updated does not create missing caches', () => {
    const queryClient = createQueryClient();

    applyEvent(queryClient, { type: 'instance.updated', data: summary('a') });

    expect(queryClient.getQueryData(queryKeys.instance('a'))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.instances)).toBeUndefined();
  });

  it('instance.removed removes it from the list and drops its detail cache', () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.instances, { instances: [summary('a'), summary('b')] });
    queryClient.setQueryData(queryKeys.instance('a'), { instance: summary('a') });
    queryClient.setQueryData(queryKeys.instance('b'), { instance: summary('b') });

    applyEvent(queryClient, { type: 'instance.removed', data: { id: 'a' } });

    expect(queryClient.getQueryData(queryKeys.instances)).toEqual({ instances: [summary('b')] });
    expect(queryClient.getQueryData(queryKeys.instance('a'))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.instance('b'))).toEqual({ instance: summary('b') });
  });

  it('job.updated invalidates jobs and the job detail', () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.jobs, { jobs: [job('j1')] });
    queryClient.setQueryData(queryKeys.job('j1'), { job: job('j1'), log: [] });

    applyEvent(queryClient, { type: 'job.updated', data: job('j1', { step: 'extract', progress: 0.5 }) });

    expect(queryClient.getQueryState(queryKeys.jobs)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.job('j1'))?.isInvalidated).toBe(true);
  });

  it('job.updated patches activeJob in the list and detail caches', () => {
    const queryClient = createQueryClient();
    const active = { id: 'j1', kind: 'install' as const, step: 'pull', progress: 0.25 };
    queryClient.setQueryData(queryKeys.instances, {
      instances: [summary('a', { activeJob: active }), summary('b', { activeJob: { ...active, id: 'other' } })],
    });
    const detail = {
      ...summary('a', { activeJob: active }),
      settings: {},
      secretKeys: [],
      crash: { count: 0, nextRestartAt: null, lastExitCode: null, lastExitAt: null },
      faultedReason: null,
      installedAt: null,
      buildId: null,
      memoryLimit: null,
      imageUpdateAvailable: false,
      console: { stdin: false },
    };
    queryClient.setQueryData(queryKeys.instance('a'), { instance: detail });

    applyEvent(queryClient, { type: 'job.updated', data: job('j1', { step: 'extract', progress: 0.5 }) });

    const updatedActive = { id: 'j1', kind: 'install' as const, step: 'extract', progress: 0.5 };
    expect(queryClient.getQueryData(queryKeys.instances)).toEqual({
      instances: [summary('a', { activeJob: updatedActive }), summary('b', { activeJob: { ...active, id: 'other' } })],
    });
    expect(queryClient.getQueryData(queryKeys.instance('a'))).toMatchObject({
      instance: { activeJob: updatedActive, settings: {} },
    });
  });

  it('job.updated sets activeJob when the cached one is null for a queued or running job', () => {
    for (const state of ['queued', 'running'] as const) {
      const queryClient = createQueryClient();
      queryClient.setQueryData(queryKeys.instances, { instances: [summary('a', { activeJob: null })] });
      const detail = {
        ...summary('a', { activeJob: null }),
        settings: {},
        secretKeys: [],
        crash: { count: 0, nextRestartAt: null, lastExitCode: null, lastExitAt: null },
        faultedReason: null,
        installedAt: null,
        buildId: null,
        memoryLimit: null,
        imageUpdateAvailable: false,
        console: { stdin: false },
      };
      queryClient.setQueryData(queryKeys.instance('a'), { instance: detail });

      applyEvent(queryClient, {
        type: 'job.updated',
        data: job('j1', { kind: 'restart', state, step: 'start', progress: 0.4 }),
      });

      const expected = { id: 'j1', kind: 'restart' as const, step: 'start', progress: 0.4 };
      expect(queryClient.getQueryData(queryKeys.instances)).toEqual({
        instances: [summary('a', { activeJob: expected })],
      });
      expect(queryClient.getQueryData(queryKeys.instance('a'))).toMatchObject({
        instance: { activeJob: expected, settings: {} },
      });
      expect(queryClient.getQueryState(queryKeys.instances)?.isInvalidated).toBe(false);
      expect(queryClient.getQueryState(queryKeys.instance('a'))?.isInvalidated).toBe(false);
    }
  });

  it('job.updated invalidates instances and its detail when the cached activeJob has another id', () => {
    const queryClient = createQueryClient();
    const other = { id: 'other', kind: 'install' as const, step: 'pull', progress: 0.1 };
    queryClient.setQueryData(queryKeys.instances, { instances: [summary('a', { activeJob: other })] });
    const detail = {
      ...summary('a', { activeJob: other }),
      settings: {},
      secretKeys: [],
      crash: { count: 0, nextRestartAt: null, lastExitCode: null, lastExitAt: null },
      faultedReason: null,
      installedAt: null,
      buildId: null,
      memoryLimit: null,
      imageUpdateAvailable: false,
      console: { stdin: false },
    };
    queryClient.setQueryData(queryKeys.instance('a'), { instance: detail });

    applyEvent(queryClient, { type: 'job.updated', data: job('j1', { kind: 'restart', state: 'running' }) });

    expect(queryClient.getQueryState(queryKeys.instances)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.instance('a'))?.isInvalidated).toBe(true);
  });

  it('job.updated clears activeJob when that job reaches a final state', () => {
    for (const state of ['succeeded', 'failed', 'cancelled'] as const) {
      const queryClient = createQueryClient();
      const active = { id: 'j1', kind: 'restart' as const, step: 'start', progress: null };
      queryClient.setQueryData(queryKeys.instances, { instances: [summary('a', { activeJob: active })] });
      const detail = {
        ...summary('a', { activeJob: active }),
        settings: {},
        secretKeys: [],
        crash: { count: 0, nextRestartAt: null, lastExitCode: null, lastExitAt: null },
        faultedReason: null,
        installedAt: null,
        buildId: null,
        memoryLimit: null,
        imageUpdateAvailable: false,
        console: { stdin: false },
      };
      queryClient.setQueryData(queryKeys.instance('a'), { instance: detail });

      applyEvent(queryClient, { type: 'job.updated', data: job('j1', { kind: 'restart', state }) });

      expect(queryClient.getQueryData(queryKeys.instances)).toEqual({
        instances: [summary('a', { activeJob: null })],
      });
      expect(queryClient.getQueryData(queryKeys.instance('a'))).toMatchObject({
        instance: { activeJob: null },
      });
    }
  });

  it('job.log appends to the job detail cache by seq without invalidating', () => {
    const queryClient = createQueryClient();
    const existing = { jobId: 'j1', seq: 1, at: '2026-12-17T00:00:01.000Z', line: 'one' };
    queryClient.setQueryData(queryKeys.jobs, { jobs: [job('j1')] });
    queryClient.setQueryData(queryKeys.job('j1'), { job: job('j1'), log: [existing] });

    applyEvent(queryClient, {
      type: 'job.log',
      data: { jobId: 'j1', seq: 3, at: '2026-12-17T00:00:03.000Z', line: 'three' },
    });
    applyEvent(queryClient, {
      type: 'job.log',
      data: { jobId: 'j1', seq: 2, at: '2026-12-17T00:00:02.000Z', line: 'two' },
    });
    applyEvent(queryClient, {
      type: 'job.log',
      data: { jobId: 'j1', seq: 2, at: '2026-12-17T00:00:02.000Z', line: 'two' },
    });

    expect(queryClient.getQueryData(queryKeys.job('j1'))).toMatchObject({
      log: [
        { seq: 1, line: 'one' },
        { seq: 2, line: 'two' },
        { seq: 3, line: 'three' },
      ],
    });
    expect(queryClient.getQueryState(queryKeys.job('j1'))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(queryKeys.jobs)?.isInvalidated).toBe(false);
  });

  it('job.log ignores a missing job detail cache', () => {
    const queryClient = createQueryClient();

    applyEvent(queryClient, {
      type: 'job.log',
      data: { jobId: 'missing', seq: 1, at: '2026-12-17T00:00:01.000Z', line: 'one' },
    });

    expect(queryClient.getQueryData(queryKeys.job('missing'))).toBeUndefined();
  });

  it('activity.created invalidates activity', () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.activity, { activity: [activity('a1')] });
    queryClient.setQueryData(queryKeys.instances, { instances: [] });

    applyEvent(queryClient, { type: 'activity.created', data: activity('a2') });

    expect(queryClient.getQueryState(queryKeys.activity)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.instances)?.isInvalidated).toBe(false);
  });
});

type Listener = (event: { data?: string }) => void;

class FakeEventSource implements EventSourceLike {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readyState = 1;
  closeCount = 0;
  private readonly listeners = new Map<string, Listener[]>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  close(): void {
    this.readyState = 2;
    this.closeCount += 1;
  }

  emit(type: string, data?: unknown): void {
    const event = data === undefined ? {} : { data: JSON.stringify(data) };
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

describe('live events connection', () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.useRealTimers();
  });

  function start(
    options: {
      queryClient?: QueryClient;
      checkSession?: () => Promise<unknown>;
      onUnauthenticated?: () => void;
      onBannerChange?: (visible: boolean) => void;
    } = {},
  ): { queryClient: QueryClient; stop: () => void } {
    const queryClient = options.queryClient ?? createQueryClient();
    const stop = startLiveEvents(queryClient, {
      createEventSource: (url) => new FakeEventSource(url),
      checkSession: options.checkSession ?? (() => Promise.resolve({ kind: 'operator', username: 'operator' })),
      onUnauthenticated: options.onUnauthenticated ?? (() => {}),
      onBannerChange: options.onBannerChange ?? (() => {}),
    });
    cleanups.push(stop);
    return { queryClient, stop };
  }

  it('opens one EventSource on /api/v1/events', () => {
    start();

    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0]?.url).toBe('/api/v1/events');
  });

  it('shows the connection banner after 2 s in error and hides it on the next hello', async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.instances, { instances: [] });
    const onBannerChange = vi.fn<(visible: boolean) => void>();
    const checkSession = vi.fn(() => Promise.resolve({ kind: 'operator', username: 'operator' }));
    start({ queryClient, onBannerChange, checkSession });
    const source = FakeEventSource.instances[0];
    expect(source).toBeDefined();

    source?.emit('error');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(onBannerChange).not.toHaveBeenCalled();
    expect(checkSession).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onBannerChange.mock.calls).toEqual([[true]]);

    source?.emit('hello', { coreId: 'core-1', version: '0.4.0', startedAt: '2026-12-17T00:00:00.000Z' });
    expect(onBannerChange.mock.calls).toEqual([[true], [false]]);
    expect(queryClient.getQueryState(queryKeys.instances)?.isInvalidated).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('reopens the stream after 3 s when the closed source still has a valid session', async () => {
    const checkSession = vi.fn(() => Promise.resolve({ kind: 'operator', username: 'operator' }));
    const onUnauthenticated = vi.fn();
    start({ checkSession, onUnauthenticated });
    const first = FakeEventSource.instances[0];
    expect(first).toBeDefined();
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(checkSession).toHaveBeenCalledTimes(1);
    expect(onUnauthenticated).not.toHaveBeenCalled();
    expect(first?.closeCount).toBe(1);

    await vi.advanceTimersByTimeAsync(2_999);
    expect(FakeEventSource.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1]?.url).toBe('/api/v1/events');
  });

  it('sends the user to login when the session check answers 401', async () => {
    const checkSession = vi.fn(() =>
      Promise.reject(new ApiError('unauthenticated', 'Authentication required', undefined)),
    );
    const onUnauthenticated = vi.fn();
    start({ checkSession, onUnauthenticated });
    const first = FakeEventSource.instances[0];
    expect(first).toBeDefined();
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(0);

    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('keeps retrying when the session check fails for another reason', async () => {
    const checkSession = vi.fn(() => Promise.reject(new ApiError('internal', 'Bad gateway', undefined)));
    const onUnauthenticated = vi.fn();
    start({ checkSession, onUnauthenticated });
    const first = FakeEventSource.instances[0];
    expect(first).toBeDefined();
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(3_000);

    expect(onUnauthenticated).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it('ignores events from a replaced source', async () => {
    const queryClient = createQueryClient();
    queryClient.setQueryData(queryKeys.instances, { instances: [summary('a')] });
    const checkSession = vi.fn(() => Promise.resolve({ kind: 'operator', username: 'operator' }));
    start({ queryClient, checkSession });
    const first = FakeEventSource.instances[0];
    expect(first).toBeDefined();
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(FakeEventSource.instances).toHaveLength(2);

    first?.emit('instance.updated', summary('a', { state: 'running' }));
    first?.emit('hello', { coreId: 'core-1', version: '0.4.0', startedAt: '2026-12-17T00:00:00.000Z' });

    expect(queryClient.getQueryData(queryKeys.instances)).toEqual({ instances: [summary('a')] });
    expect(queryClient.getQueryState(queryKeys.instances)?.isInvalidated).toBe(false);
  });

  it('closes the source and cancels timers on stop', async () => {
    const onBannerChange = vi.fn();
    const { stop } = start({ onBannerChange });
    const source = FakeEventSource.instances[0];
    expect(source).toBeDefined();

    source?.emit('error');
    stop();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(source?.closeCount).toBe(1);
    expect(onBannerChange).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});
