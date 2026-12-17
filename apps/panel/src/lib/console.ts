import { fetchMe } from '../api/auth.ts';
import { ApiError, client, loginRedirectUrl } from '../api/client.ts';
import type { InstanceState } from './actions.ts';

export const CONSOLE_LINE_CAP = 2000;
export const CONSOLE_RECONNECT_DELAY_MS = 3_000;
export const CONSOLE_INPUT_MAX_LENGTH = 1000;

const EVENT_SOURCE_CLOSED = 2;

export type ConsoleStreamKind = 'stdout' | 'stderr';

export interface ConsoleLine {
  id: string;
  at: string;
  stream: ConsoleStreamKind;
  text: string;
}

export interface ConsoleState {
  lines: ConsoleLine[];
  lastEventId: string | undefined;
}

export function createConsoleState(): ConsoleState {
  return { lines: [], lastEventId: undefined };
}

/** A new EventSource replays the ring from scratch, so the ring starts empty. */
export function clearConsoleState(): ConsoleState {
  return createConsoleState();
}

/** Core sends `reset` before refilling the ring from the beginning. */
export function resetConsoleState(): ConsoleState {
  return createConsoleState();
}

/** Adds a line, ignoring a repeated event id, and keeps the newest `cap` lines. */
export function appendConsoleLine(
  state: ConsoleState,
  line: ConsoleLine,
  cap: number = CONSOLE_LINE_CAP,
): ConsoleState {
  if (state.lines.some((existing) => existing.id === line.id)) return state;
  if (cap <= 0) return createConsoleState();
  const next = [...state.lines, line];
  const lines = next.length > cap ? next.slice(next.length - cap) : next;
  return { lines, lastEventId: line.id };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Parses one `line` event's data and SSE id; malformed events are ignored. */
export function parseConsoleLine(id: string | undefined, raw: string | undefined): ConsoleLine | null {
  if (id === undefined || id.length === 0 || raw === undefined) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const stream = data.stream;
  if (typeof data.at !== 'string' || typeof data.text !== 'string') return null;
  if (stream !== 'stdout' && stream !== 'stderr') return null;
  return { id, at: data.at, stream, text: data.text };
}

function parseStateRunning(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  try {
    const data: unknown = JSON.parse(raw) as unknown;
    if (isRecord(data) && typeof data.running === 'boolean') return data.running;
  } catch {
    // Ignore malformed state events.
  }
  return undefined;
}

export function sanitizeConsoleInput(value: string): string {
  return value.replace(/[\r\n]+/g, '').slice(0, CONSOLE_INPUT_MAX_LENGTH);
}

export function isSendableConsoleLine(line: string): boolean {
  return line.trim().length > 0 && line.length <= CONSOLE_INPUT_MAX_LENGTH && !/[\r\n]/.test(line);
}

export function canSendConsoleInput(state: InstanceState, stdin: boolean): boolean {
  return stdin && (state === 'running' || state === 'starting');
}

export interface ConsoleEventSourceLike {
  readyState: number;
  addEventListener(type: string, listener: (event: { data?: string; lastEventId?: string }) => void): void;
  close(): void;
}

function browserConsoleEventSource(url: string): ConsoleEventSourceLike {
  const source = new EventSource(url);
  return {
    get readyState() {
      return source.readyState;
    },
    addEventListener(type, listener) {
      source.addEventListener(type, (event) => {
        const message = event as MessageEvent<string>;
        listener({ data: message.data, lastEventId: message.lastEventId });
      });
    },
    close() {
      source.close();
    },
  };
}

export type ConsoleClosedAction = 'login' | 'reconnect' | 'gone';

export type CheckResult = { ok: true } | { ok: false; error: unknown };

function isApiErrorCode(error: unknown, code: string): boolean {
  return error instanceof ApiError && error.code === code;
}

/**
 * What to do when an EventSource has closed for good: a lost session goes to login (as events.ts does),
 * a missing instance stops instead of reconnecting, and anything else (502 while Core restarts) retries.
 */
export function decideConsoleClosed(session: CheckResult, instance: CheckResult | null): ConsoleClosedAction {
  if (!session.ok) {
    return isApiErrorCode(session.error, 'unauthenticated') ? 'login' : 'reconnect';
  }
  if (instance === null || instance.ok) return 'reconnect';
  if (isApiErrorCode(instance.error, 'unauthenticated')) return 'login';
  if (isApiErrorCode(instance.error, 'not-found')) return 'gone';
  return 'reconnect';
}

function redirectToLogin(): void {
  if (typeof window === 'undefined') return;
  window.location.assign(loginRedirectUrl(window.location.pathname, window.location.search));
}

async function checkInstanceExists(id: string): Promise<void> {
  const { data } = await client.GET('/api/v1/instances/{id}', { params: { path: { id } } });
  if (data === undefined) throw new ApiError('internal', 'Empty response from GET /instances/{id}', undefined);
}

export interface ConsoleStreamOptions {
  createEventSource?: (url: string) => ConsoleEventSourceLike;
  checkSession?: () => Promise<unknown>;
  checkInstance?: () => Promise<unknown>;
  onUnauthenticated?: () => void;
  onGone?: () => void;
  /** Called before every new EventSource, including reconnects: clear the ring then. */
  onClear?: () => void;
  onReset?: () => void;
  onLine?: (line: ConsoleLine) => void;
  onState?: (running: boolean) => void;
}

export function startConsoleStream(instanceId: string, options: ConsoleStreamOptions = {}): () => void {
  const createSource = options.createEventSource ?? browserConsoleEventSource;
  const checkSession = options.checkSession ?? fetchMe;
  const checkInstance = options.checkInstance ?? (() => checkInstanceExists(instanceId));
  const onUnauthenticated = options.onUnauthenticated ?? redirectToLogin;
  const onGone = options.onGone ?? (() => {});
  const onClear = options.onClear ?? (() => {});
  const onReset = options.onReset ?? (() => {});
  const onLine = options.onLine ?? (() => {});
  const onState = options.onState ?? (() => {});

  const url = `/api/v1/instances/${encodeURIComponent(instanceId)}/console`;

  let stopped = false;
  let currentSource: ConsoleEventSourceLike | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer !== null) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopped) open();
    }, CONSOLE_RECONNECT_DELAY_MS);
  };

  const handleClosed = async (source: ConsoleEventSourceLike) => {
    source.close();
    if (currentSource === source) currentSource = null;

    let session: CheckResult;
    try {
      await checkSession();
      session = { ok: true };
    } catch (error) {
      session = { ok: false, error };
    }
    if (stopped) return;

    let instance: CheckResult | null = null;
    if (session.ok) {
      try {
        await checkInstance();
        instance = { ok: true };
      } catch (error) {
        instance = { ok: false, error };
      }
      if (stopped) return;
    }

    const action = decideConsoleClosed(session, instance);
    if (action === 'login') {
      onUnauthenticated();
      return;
    }
    if (action === 'gone') {
      onGone();
      return;
    }
    scheduleReconnect();
  };

  const open = () => {
    if (stopped || currentSource !== null) return;
    onClear();
    const source = createSource(url);
    currentSource = source;

    source.addEventListener('line', (event) => {
      if (stopped || currentSource !== source) return;
      const line = parseConsoleLine(event.lastEventId, event.data);
      if (line !== null) onLine(line);
    });
    source.addEventListener('reset', () => {
      if (stopped || currentSource !== source) return;
      onReset();
    });
    source.addEventListener('state', (event) => {
      if (stopped || currentSource !== source) return;
      const running = parseStateRunning(event.data);
      if (running !== undefined) onState(running);
    });
    source.addEventListener('error', () => {
      if (stopped || currentSource !== source) return;
      if (source.readyState !== EVENT_SOURCE_CLOSED) return;
      void handleClosed(source);
    });
  };

  open();

  return () => {
    stopped = true;
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (currentSource !== null) {
      currentSource.close();
      currentSource = null;
    }
  };
}
