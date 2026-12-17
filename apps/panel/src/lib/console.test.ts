import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api/client.ts';
import {
  CONSOLE_LINE_CAP,
  CONSOLE_RECONNECT_DELAY_MS,
  appendConsoleLine,
  canSendConsoleInput,
  clearConsoleState,
  createConsoleState,
  decideConsoleClosed,
  isSendableConsoleLine,
  parseConsoleLine,
  resetConsoleState,
  sanitizeConsoleInput,
  startConsoleStream,
  type ConsoleEventSourceLike,
  type ConsoleLine,
} from './console.ts';

function line(id: string, overrides: Partial<ConsoleLine> = {}): ConsoleLine {
  return {
    id,
    at: `2026-12-18T00:00:00.${id.padStart(3, '0')}Z`,
    stream: 'stdout',
    text: `line ${id}`,
    ...overrides,
  };
}

describe('console ring', () => {
  it('R1: keeps at most 2000 lines, dropping the oldest', () => {
    expect(CONSOLE_LINE_CAP).toBe(2000);
    let state = createConsoleState();
    for (let index = 1; index <= 2005; index += 1) {
      state = appendConsoleLine(state, line(String(index)));
    }

    expect(state.lines).toHaveLength(2000);
    expect(state.lines[0]?.id).toBe('6');
    expect(state.lines[1999]?.id).toBe('2005');
    expect(state.lastEventId).toBe('2005');
  });

  it('R2: reset clears the ring and then refills it with the replayed history', () => {
    let state = appendConsoleLine(appendConsoleLine(createConsoleState(), line('old-1')), line('old-2'));

    state = resetConsoleState();
    expect(state.lines).toEqual([]);
    expect(state.lastEventId).toBeUndefined();

    state = appendConsoleLine(state, line('new-1'));
    state = appendConsoleLine(state, line('new-2'));
    expect(state.lines.map((entry) => entry.id)).toEqual(['new-1', 'new-2']);
    expect(state.lastEventId).toBe('new-2');
  });

  it('R3: ignores duplicate event ids and keeps the last event id for resume', () => {
    const first = appendConsoleLine(createConsoleState(), line('a', { text: 'first copy' }));
    const duplicate = appendConsoleLine(first, line('a', { text: 'second copy' }));

    expect(duplicate).toBe(first);
    expect(duplicate.lines).toHaveLength(1);
    expect(duplicate.lines[0]?.text).toBe('first copy');
    expect(duplicate.lastEventId).toBe('a');

    const appended = appendConsoleLine(duplicate, line('b'));
    expect(appended.lines.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(appended.lastEventId).toBe('b');
  });

  it('R4: clear is a fresh empty ring without a resume id', () => {
    const state = appendConsoleLine(createConsoleState(), line('a'));
    const cleared = clearConsoleState();

    expect(state.lines).toHaveLength(1);
    expect(cleared).toEqual({ lines: [], lastEventId: undefined });
  });
});

describe('console events and input', () => {
  it('parses line events and rejects malformed ones', () => {
    expect(parseConsoleLine('id-1', JSON.stringify({ at: 't', stream: 'stderr', text: 'oops' }))).toEqual({
      id: 'id-1',
      at: 't',
      stream: 'stderr',
      text: 'oops',
    });
    expect(parseConsoleLine(undefined, JSON.stringify({ at: 't', stream: 'stdout', text: 'x' }))).toBeNull();
    expect(parseConsoleLine('id', '{')).toBeNull();
    expect(parseConsoleLine('id', JSON.stringify({ at: 't', stream: 'other', text: 'x' }))).toBeNull();
  });

  it('sanitizes input to one line of at most 1000 characters', () => {
    expect(sanitizeConsoleInput('save\r\nworld')).toBe('saveworld');
    expect(sanitizeConsoleInput('x'.repeat(1005))).toHaveLength(1000);
    expect(isSendableConsoleLine('save')).toBe(true);
    expect(isSendableConsoleLine('')).toBe(false);
    expect(isSendableConsoleLine('   ')).toBe(false);
    expect(isSendableConsoleLine('a\nb')).toBe(false);
    expect(isSendableConsoleLine('x'.repeat(1001))).toBe(false);
  });

  it('allows input only when the adapter reads stdin and the server is running or starting', () => {
    expect(canSendConsoleInput('running', true)).toBe(true);
    expect(canSendConsoleInput('starting', true)).toBe(true);
    expect(canSendConsoleInput('stopped', true)).toBe(false);
    expect(canSendConsoleInput('running', false)).toBe(false);
  });

  it('decides reconnect, login or gone when a console source closes for good', () => {
    const unauthenticated = { ok: false as const, error: new ApiError('unauthenticated', 'No session', undefined) };
    const notFound = { ok: false as const, error: new ApiError('not-found', 'No instance', undefined) };
    const gateway = { ok: false as const, error: new ApiError('internal', 'Bad gateway', undefined) };

    expect(decideConsoleClosed({ ok: true }, { ok: true })).toBe('reconnect');
    expect(decideConsoleClosed({ ok: true }, null)).toBe('reconnect');
    expect(decideConsoleClosed({ ok: true }, gateway)).toBe('reconnect');
    expect(decideConsoleClosed({ ok: true }, notFound)).toBe('gone');
    expect(decideConsoleClosed({ ok: true }, unauthenticated)).toBe('login');
    expect(decideConsoleClosed(unauthenticated, null)).toBe('login');
    expect(decideConsoleClosed(gateway, null)).toBe('reconnect');
  });
});

type Listener = (event: { data?: string; lastEventId?: string }) => void;

class FakeConsoleSource implements ConsoleEventSourceLike {
  static instances: FakeConsoleSource[] = [];

  readonly url: string;
  readyState = 1;
  closeCount = 0;
  private readonly listeners = new Map<string, Listener[]>();

  constructor(url: string) {
    this.url = url;
    FakeConsoleSource.instances.push(this);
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

  emit(type: string, data?: unknown, lastEventId?: string): void {
    const event: { data?: string; lastEventId?: string } = {};
    if (data !== undefined) event.data = typeof data === 'string' ? data : JSON.stringify(data);
    if (lastEventId !== undefined) event.lastEventId = lastEventId;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

describe('console stream', () => {
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeConsoleSource.instances = [];
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.useRealTimers();
  });

  function start(
    instanceId: string,
    options: {
      checkSession?: () => Promise<unknown>;
      checkInstance?: () => Promise<unknown>;
      onUnauthenticated?: () => void;
      onGone?: () => void;
      onClear?: () => void;
      onReset?: () => void;
      onLine?: (entry: ConsoleLine) => void;
      onState?: (running: boolean) => void;
    } = {},
  ): {
    stop: () => void;
  } {
    const stop = startConsoleStream(instanceId, {
      createEventSource: (url) => new FakeConsoleSource(url),
      checkSession: options.checkSession ?? (() => Promise.resolve({ kind: 'operator', username: 'operator' })),
      checkInstance: options.checkInstance ?? (() => Promise.resolve({})),
      onUnauthenticated: options.onUnauthenticated ?? (() => {}),
      onGone: options.onGone ?? (() => {}),
      onClear: options.onClear ?? (() => {}),
      onReset: options.onReset ?? (() => {}),
      onLine: options.onLine ?? (() => {}),
      onState: options.onState ?? (() => {}),
    });
    cleanups.push(stop);
    return { stop };
  }

  it('opens the instance console stream and delivers lines, reset and state', () => {
    const events: string[] = [];
    let state = createConsoleState();
    start('fake-one', {
      onClear: () => {
        events.push('clear');
        state = clearConsoleState();
      },
      onReset: () => {
        events.push('reset');
        state = resetConsoleState();
      },
      onLine: (entry) => {
        events.push(`line:${entry.id}`);
        state = appendConsoleLine(state, entry);
      },
      onState: (running) => events.push(`state:${running}`),
    });

    expect(FakeConsoleSource.instances).toHaveLength(1);
    expect(FakeConsoleSource.instances[0]?.url).toBe('/api/v1/instances/fake-one/console');
    const source = FakeConsoleSource.instances[0];
    source?.emit('state', { running: true });
    source?.emit('line', { at: 't1', stream: 'stdout', text: 'ready' }, 'id-1');
    source?.emit('line', { at: 't2', stream: 'stderr', text: 'warn' }, 'id-2');
    source?.emit('reset', {});
    source?.emit('line', { at: 't3', stream: 'stdout', text: 'again' }, 'id-3');

    expect(events).toEqual(['clear', 'state:true', 'line:id-1', 'line:id-2', 'reset', 'line:id-3']);
    expect(state.lines.map((entry) => entry.id)).toEqual(['id-3']);
  });

  it('R5: clears the ring before each new EventSource, so a reconnect refills it without duplicates', async () => {
    let state = createConsoleState();
    const log: string[] = [];
    const checkSession = vi.fn(() => Promise.resolve({ kind: 'operator', username: 'operator' }));
    const checkInstance = vi.fn(() => Promise.resolve({}));
    start('fake-one', {
      checkSession,
      checkInstance,
      onClear: () => {
        log.push('clear');
        state = clearConsoleState();
      },
      onLine: (entry) => {
        log.push(`line:${entry.id}`);
        state = appendConsoleLine(state, entry);
      },
    });
    expect(log).toEqual(['clear']);

    const first = FakeConsoleSource.instances[0];
    first?.emit('line', { at: 't1', stream: 'stdout', text: 'old' }, 'old-1');
    expect(state.lines.map((entry) => entry.id)).toEqual(['old-1']);

    if (first) first.readyState = 2;
    first?.emit('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(checkSession).toHaveBeenCalledTimes(1);
    expect(checkInstance).toHaveBeenCalledTimes(1);
    expect(FakeConsoleSource.instances).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(CONSOLE_RECONNECT_DELAY_MS - 1);
    expect(FakeConsoleSource.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeConsoleSource.instances).toHaveLength(2);
    expect(log).toEqual(['clear', 'line:old-1', 'clear']);
    expect(state.lines).toEqual([]);

    FakeConsoleSource.instances[1]?.emit('line', { at: 't2', stream: 'stdout', text: 'ready' }, 'new-1');
    expect(state.lines.map((entry) => entry.id)).toEqual(['new-1']);
  });

  it('reconnects after 3 s when the session check fails for a transient reason', async () => {
    const checkSession = vi.fn(() => Promise.reject(new ApiError('internal', 'Bad gateway', undefined)));
    const onUnauthenticated = vi.fn();
    const onGone = vi.fn();
    start('fake-one', { checkSession, onUnauthenticated, onGone });
    const first = FakeConsoleSource.instances[0];
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(0);
    expect(onUnauthenticated).not.toHaveBeenCalled();
    expect(onGone).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(3_000);
    expect(FakeConsoleSource.instances).toHaveLength(2);
  });

  it('sends the user to login when the session is gone', async () => {
    const checkSession = vi.fn(() =>
      Promise.reject(new ApiError('unauthenticated', 'Authentication required', undefined)),
    );
    const onUnauthenticated = vi.fn();
    start('fake-one', { checkSession, onUnauthenticated });
    const first = FakeConsoleSource.instances[0];
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(0);

    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeConsoleSource.instances).toHaveLength(1);
  });

  it('stops and reports gone when the instance answers 404', async () => {
    const checkInstance = vi.fn(() => Promise.reject(new ApiError('not-found', 'No instance', undefined)));
    const onGone = vi.fn();
    const onUnauthenticated = vi.fn();
    start('fake-one', { checkInstance, onGone, onUnauthenticated });
    const first = FakeConsoleSource.instances[0];
    if (first) first.readyState = 2;

    first?.emit('error');
    await vi.advanceTimersByTimeAsync(0);

    expect(onGone).toHaveBeenCalledTimes(1);
    expect(onUnauthenticated).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(FakeConsoleSource.instances).toHaveLength(1);
  });

  it('leaves reconnect handling to EventSource while it is still connecting', () => {
    start('fake-one');
    const first = FakeConsoleSource.instances[0];
    if (first) first.readyState = 0;

    first?.emit('error');
    vi.advanceTimersByTime(10_000);

    expect(FakeConsoleSource.instances).toHaveLength(1);
    expect(first?.closeCount).toBe(0);
  });

  it('ignores events from a replaced source and closes the source on stop', async () => {
    const onLine = vi.fn();
    start('fake-one', { onLine });
    const first = FakeConsoleSource.instances[0];
    if (first) first.readyState = 2;
    first?.emit('error');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(FakeConsoleSource.instances).toHaveLength(2);

    first?.emit('line', { at: 't', stream: 'stdout', text: 'stale' }, 'stale');
    expect(onLine).not.toHaveBeenCalled();

    const { stop } = start('other');
    const second = FakeConsoleSource.instances[2];
    stop();
    expect(second?.closeCount).toBe(1);
    second?.emit('line', { at: 't', stream: 'stdout', text: 'after stop' }, 'after-stop');
    expect(onLine).not.toHaveBeenCalled();
  });
});
