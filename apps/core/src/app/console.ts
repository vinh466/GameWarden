import { redactSecrets } from '../shared/redact.ts';
import type { AppContext } from './context.ts';
import { AppError } from './errors.ts';
import type { LogLine } from './ports.ts';
import { getInstance } from './reads.ts';

export const RING_SIZE = 1000;
export const INITIAL_TAIL = 1000;
/** A resume gap longer than this is not replayed: the client starts over (`reset`). */
export const GAP_LIMIT = 5000;
const RETRY_MS = 1000;
/** Same back-off as the reconciler's event stream; 60 s open resets it. */
const RECONNECT_SECONDS = [1, 2, 5, 10, 30];
const STABLE_MS = 60_000;

/** A console line; `id` is Docker's timestamp text, with `~n` for the n-th repeat of the same timestamp. */
export interface ConsoleEntry {
  id: string;
  at: string;
  stream: 'stdout' | 'stderr';
  text: string;
}

export type ConsoleMessage =
  | { type: 'line'; entry: ConsoleEntry }
  | { type: 'reset' }
  | { type: 'state'; running: boolean }
  /** The instance was removed: the stream ends. */
  | { type: 'end' };

export interface ConsoleSubscription {
  close(): void;
}

export interface ConsoleService {
  start(): Promise<void>;
  close(): void;
  subscribe(
    instanceId: string,
    lastEventId: string | undefined,
    send: (message: ConsoleMessage) => void,
  ): ConsoleSubscription;
  sendLine(instanceId: string, line: string, actor: string): Promise<void>;
  /** Copies of the ring's last `lines` entries; never subscribes or creates an instance state. */
  tail(instanceId: string, lines: number): ConsoleEntry[];
}

interface IdParts {
  ts: string;
  n: number;
}

const ID_PATTERN = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,9})?Z(?:~(\d+))?$/;

function parseId(id: string): IdParts | undefined {
  const match = ID_PATTERN.exec(id);
  if (!match) return undefined;
  return { ts: `${match[1]}${match[2] ?? ''}Z`, n: Number(match[3] ?? 0) };
}

const formatId = (parts: IdParts): string => (parts.n === 0 ? parts.ts : `${parts.ts}~${parts.n}`);

/** Docker trims trailing zeros of the fraction, so timestamps compare by seconds, then the padded fraction. */
function compareTs(a: string, b: string): number {
  const order = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  const fraction = (ts: string) => ts.slice(19, -1).slice(1).padEnd(9, '0');
  return order(a.slice(0, 19), b.slice(0, 19)) || order(fraction(a), fraction(b));
}

const compareId = (a: IdParts, b: IdParts): number => compareTs(a.ts, b.ts) || a.n - b.n;

/** One second earlier, keeping the fraction: Docker's `since` goes through a float (S3 fact 12). */
function oneSecondBefore(ts: string): string {
  const seconds = new Date(`${ts.slice(0, 19)}Z`).getTime() - 1000;
  return `${new Date(seconds).toISOString().slice(0, 19)}${ts.slice(19)}`;
}

interface Subscriber {
  send(message: ConsoleMessage): void;
  replaying: boolean;
  buffer: ConsoleEntry[];
  lastSent: IdParts | undefined;
  closed: boolean;
  abort: AbortController;
}

interface InstanceConsole {
  ring: ConsoleEntry[];
  newest: IdParts | undefined;
  running: boolean;
  follower: AbortController | undefined;
  stdin: Promise<{ write(line: string): Promise<void>; close(): void }> | undefined;
  subscribers: Set<Subscriber>;
}

/** Console service (lifecycle §9): one follower and one ring buffer per instance, resumable subscriptions, stdin. */
export function createConsole(ctx: AppContext, options: { ringSize?: number } = {}): ConsoleService {
  const ringSize = options.ringSize ?? RING_SIZE;
  const instances = new Map<string, InstanceConsole>();
  const lifetime = new AbortController();
  const cancelTimers = new Set<() => void>();
  let unsubscribeBus: (() => void) | undefined;

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      const cancel = ctx.clock.setTimer(new Date(ctx.clock.now().getTime() + ms), () => {
        cancelTimers.delete(cancel);
        resolve();
      });
      cancelTimers.add(cancel);
    });

  function consoleOf(instanceId: string): InstanceConsole {
    let found = instances.get(instanceId);
    if (!found) {
      found = {
        ring: [],
        newest: undefined,
        running: false,
        follower: undefined,
        stdin: undefined,
        subscribers: new Set(),
      };
      instances.set(instanceId, found);
    }
    return found;
  }

  // ---- delivery ----

  function sendEntry(sub: Subscriber, entry: ConsoleEntry): void {
    const parts = parseId(entry.id);
    if (sub.closed || !parts) return;
    if (sub.lastSent && compareId(parts, sub.lastSent) <= 0) return;
    sub.lastSent = parts;
    sub.send({ type: 'line', entry });
  }

  function push(state: InstanceConsole, line: LogLine): void {
    const same = state.newest !== undefined && compareTs(state.newest.ts, line.at) === 0;
    state.newest = { ts: line.at, n: same && state.newest ? state.newest.n + 1 : 0 };
    const entry: ConsoleEntry = {
      id: formatId(state.newest),
      at: line.at,
      stream: line.stream,
      text: redactSecrets(line.text),
    };
    state.ring.push(entry);
    if (state.ring.length > ringSize) state.ring.shift();
    for (const sub of state.subscribers) {
      if (sub.replaying) sub.buffer.push(entry);
      else sendEntry(sub, entry);
    }
  }

  function setRunning(state: InstanceConsole, running: boolean): void {
    state.running = running;
    for (const sub of state.subscribers) if (!sub.replaying && !sub.closed) sub.send({ type: 'state', running });
  }

  // ---- follower ----

  function follow(instanceId: string, state: InstanceConsole): void {
    state.follower?.abort();
    const controller = new AbortController();
    state.follower = controller;
    void runFollower(instanceId, state, controller);
  }

  async function runFollower(instanceId: string, state: InstanceConsole, controller: AbortController): Promise<void> {
    const { signal } = controller;
    const seen = state.newest;
    let skip = seen ? seen.n + 1 : 0;
    try {
      const lines = ctx.runtime.logs(
        instanceId,
        seen ? { since: oneSecondBefore(seen.ts), follow: true, signal } : { tail: INITIAL_TAIL, follow: true, signal },
      );
      for await (const line of lines) {
        if (signal.aborted) break;
        if (seen) {
          // A restarted container keeps its old log: drop what the ring already holds (ids up to the newest).
          const order = compareTs(line.at, seen.ts);
          if (order < 0) continue;
          if (order === 0 && skip > 0) {
            skip -= 1;
            continue;
          }
        }
        push(state, line);
      }
    } catch (error) {
      if (!signal.aborted) ctx.logger?.warn({ instanceId, error: String(error) }, 'Console follower failed');
    }
    if (state.follower !== controller) return;
    state.follower = undefined;
    if (signal.aborted || lifetime.signal.aborted || !state.running) return;
    await sleep(RETRY_MS);
    if (!lifetime.signal.aborted && state.running && state.follower === undefined) follow(instanceId, state);
  }

  // ---- stdin ----

  function dropStdin(state: InstanceConsole): void {
    const open = state.stdin;
    state.stdin = undefined;
    open?.then((handle) => handle.close()).catch(() => undefined);
  }

  function stdinOf(instanceId: string, state: InstanceConsole) {
    if (!state.stdin) {
      const opening = ctx.runtime.stdin(instanceId);
      state.stdin = opening;
      opening.catch(() => {
        if (state.stdin === opening) state.stdin = undefined;
      });
    }
    return state.stdin;
  }

  async function writeLine(instanceId: string, line: string): Promise<void> {
    const state = consoleOf(instanceId);
    let failed: Promise<unknown> | undefined;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const opening = stdinOf(instanceId, state);
        failed = opening;
        const handle = await opening;
        await handle.write(line);
        return;
      } catch {
        // Concurrent writers share one handle: only the first to fail drops it.
        if (state.stdin === failed) dropStdin(state);
      }
    }
    throw new AppError('not-running', 'The game is not accepting console input');
  }

  // ---- runtime events ----

  function onRuntimeEvent(instanceId: string, action: string): void {
    if (action === 'start') {
      const state = consoleOf(instanceId);
      dropStdin(state);
      setRunning(state, true);
      follow(instanceId, state);
    } else if (action === 'die' || action === 'destroy') {
      const state = instances.get(instanceId);
      if (!state) return;
      dropStdin(state);
      setRunning(state, false);
    }
  }

  async function sync(): Promise<void> {
    for (const container of await ctx.runtime.list()) {
      const state = consoleOf(container.instanceId);
      const running = container.info.status === 'running' || container.info.status === 'restarting';
      if (state.running !== running) setRunning(state, running);
      if (state.follower === undefined) follow(container.instanceId, state);
    }
  }

  async function watchRuntime(): Promise<void> {
    let attempt = 0;
    for (let first = true; !lifetime.signal.aborted; first = false) {
      const stable = ctx.clock.setTimer(new Date(ctx.clock.now().getTime() + STABLE_MS), () => {
        attempt = 0;
      });
      try {
        const stream = ctx.runtime.events(lifetime.signal)[Symbol.asyncIterator]();
        let next = stream.next();
        next.catch(() => undefined); // a failure here surfaces below; never unhandled while sync() waits
        if (!first) await sync();
        for (;;) {
          const result = await next;
          if (result.done) break;
          onRuntimeEvent(result.value.instanceId, result.value.action);
          next = stream.next();
        }
      } catch (error) {
        if (!lifetime.signal.aborted) ctx.logger?.warn({ error: String(error) }, 'Console event stream failed');
      }
      stable();
      if (lifetime.signal.aborted) return;
      const wait = RECONNECT_SECONDS[Math.min(attempt, RECONNECT_SECONDS.length - 1)] ?? 30;
      attempt += 1;
      await sleep(wait * 1000);
    }
  }

  function dispose(instanceId: string): void {
    const state = instances.get(instanceId);
    if (!state) return;
    instances.delete(instanceId);
    state.running = false;
    state.follower?.abort();
    dropStdin(state);
    state.ring = [];
    for (const sub of [...state.subscribers]) {
      sub.abort.abort();
      if (!sub.closed) sub.send({ type: 'end' });
      sub.closed = true;
    }
    state.subscribers.clear();
  }

  // ---- resume ----

  async function readGap(
    instanceId: string,
    from: IdParts,
    until: IdParts,
    signal: AbortSignal,
  ): Promise<ConsoleEntry[] | undefined> {
    const found: ConsoleEntry[] = [];
    let current: IdParts | undefined;
    try {
      const lines = ctx.runtime.logs(instanceId, { since: oneSecondBefore(from.ts), follow: false, signal });
      for await (const line of lines) {
        const same = current !== undefined && compareTs(current.ts, line.at) === 0;
        current = { ts: line.at, n: same && current ? current.n + 1 : 0 };
        if (compareId(current, until) >= 0) break;
        if (compareId(current, from) <= 0) continue;
        if (found.length >= GAP_LIMIT) return undefined;
        found.push({ id: formatId(current), at: line.at, stream: line.stream, text: redactSecrets(line.text) });
      }
    } catch {
      return undefined;
    }
    return found;
  }

  async function replay(
    instanceId: string,
    state: InstanceConsole,
    sub: Subscriber,
    lastEventId: string | undefined,
  ): Promise<void> {
    const sendAll = (entries: ConsoleEntry[]) => {
      for (const entry of entries) sendEntry(sub, entry);
    };
    if (lastEventId === undefined) {
      sendAll(state.ring);
      return;
    }
    const wanted = parseId(lastEventId);
    // The ring shifts in place while the gap is read: send this snapshot (the buffer holds the lines that follow it).
    const snapshot = state.ring.slice();
    const first = snapshot[0] ? parseId(snapshot[0].id) : undefined;
    const last = state.newest;
    if (!wanted || !first || !last || compareId(wanted, last) > 0) {
      sub.send({ type: 'reset' });
      sendAll(snapshot);
      return;
    }
    if (compareId(wanted, first) < 0) {
      const gap = await readGap(instanceId, wanted, first, sub.abort.signal);
      if (sub.closed) return;
      if (gap === undefined) sub.send({ type: 'reset' });
      else sendAll(gap);
      sendAll(snapshot);
      return;
    }
    sub.lastSent = wanted;
    sendAll(snapshot);
  }

  return {
    async start() {
      unsubscribeBus = ctx.events.subscribe((event) => {
        if (event.type === 'instance.removed') dispose(event.data.id);
      });
      void watchRuntime();
      try {
        await sync();
      } catch (error) {
        ctx.logger?.warn({ error: String(error) }, 'Console sync failed; waiting for runtime events');
      }
    },

    close() {
      lifetime.abort();
      for (const cancel of [...cancelTimers]) cancel();
      unsubscribeBus?.();
      for (const state of instances.values()) {
        state.follower?.abort();
        dropStdin(state);
        for (const sub of state.subscribers) sub.abort.abort();
      }
    },

    subscribe(instanceId, lastEventId, send) {
      const state = consoleOf(instanceId);
      const sub: Subscriber = {
        send,
        replaying: true,
        buffer: [],
        lastSent: undefined,
        closed: false,
        abort: new AbortController(),
      };
      state.subscribers.add(sub);
      void (async () => {
        try {
          await replay(instanceId, state, sub, lastEventId);
        } catch (error) {
          ctx.logger?.warn({ instanceId, error: String(error) }, 'Console replay failed');
          if (!sub.closed) sub.send({ type: 'reset' });
        }
        if (sub.closed) return;
        sub.replaying = false;
        for (const entry of sub.buffer.splice(0)) sendEntry(sub, entry);
        sub.send({ type: 'state', running: state.running });
      })();
      return {
        close() {
          sub.closed = true;
          sub.abort.abort();
          state.subscribers.delete(sub);
        },
      };
    },

    async sendLine(instanceId, line, actor) {
      const detail = await getInstance(ctx, instanceId);
      if (!detail.console.stdin) throw new AppError('invalid', 'This game has no console input');
      if (detail.state !== 'running' && detail.state !== 'starting') {
        throw new AppError('not-running', `The server is ${detail.state}, not running`);
      }
      await writeLine(instanceId, line);
      await ctx.activity.record({ actor, action: 'instance.console', instanceId, result: 'ok', details: { line } });
    },

    tail(instanceId, lines) {
      const state = instances.get(instanceId);
      if (!state) return [];
      const count = Number.isFinite(lines) ? Math.max(0, Math.trunc(lines)) : 0;
      if (count === 0) return [];
      return state.ring.slice(-count).map((entry) => ({ ...entry }));
    },
  };
}
