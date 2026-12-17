// In-memory NodeRuntime for fast app tests, with scriptable controls and a call log.
import type { Clock, ExecResult, LogLine, NodeRuntime, OwnedResource, RuntimeInstance } from '../src/app/ports.ts';
import { specHash } from '../src/domain/spec-hash.ts';
import type { ContainerSpec, ContainerStatus, Health } from '../src/domain/types.ts';
import { systemClock } from '../src/infra/clock.ts';

export interface FakeRuntimeCall {
  method: string;
  args: unknown[];
}

export interface FakeRuntimeEvent {
  instanceId: string;
  action: string;
}

export interface StopBehaviour {
  exitCode?: number;
  hang?: boolean;
}

interface FakeContainer {
  instanceId: string;
  containerId: string;
  spec: ContainerSpec;
  hash: string;
  status: ContainerStatus;
  health: Health;
  startedAt: Date | null;
  finishedAt: Date | null;
  exitCode: number | null;
  logs: LogLine[];
  logWaiters: Set<() => void>;
  healthTimer: (() => void) | null;
  stopBehaviour: StopBehaviour;
}

const cloneDate = (date: Date | null): Date | null => (date === null ? null : new Date(date.getTime()));

const RFC3339_Z = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;

/** Docker-style RFC 3339 timestamp with nine fraction digits. */
function timestamp(date: Date): string {
  return date.toISOString().replace(/Z$/, '000000Z');
}

/**
 * In-memory NodeRuntime keeping one container per instance id. Uses `clock` for start times, health delays and
 * hanging stop timeouts.
 *
 * Test controls:
 * - `crash(id, exitCode)`: the container exits with the code and emits a `die` event.
 * - `setHealth(id, health)`: sets health immediately, cancelling any pending health delay timer; emits
 *   `health_status: <health>` for `healthy` and `unhealthy` when it changes.
 * - `failNextStart(id)`: the next `start(id)` rejects.
 * - `setStartDelay(ms)`: after `start`, health is `starting` and becomes `healthy` `ms` later on the clock, emitting
 *   `health_status: healthy`.
 * - `setStopBehaviour(id, { exitCode?, hang? })`: next stops exit with `exitCode` (default 0); with `hang: true`, a
 *   stop of a running container waits the stop timeout on the clock and then kills it with exit 137.
 * - `pushLog(id, text)`: appends a stdout log line and wakes log followers.
 * - `stdinWrites(id)`: the lines written through `stdin(id)` handles so far.
 * - `failStdinWrites(id, count)`: the next `count` stdin writes for the instance reject.
 * - `execResult(id, argv, result)`: the result for `exec(id, argv, …)`; default is exit 0, empty output. `exec`
 *   rejects unless the container is running.
 * - `addOrphanResource(kind, instanceId)`: a container or volume of this Core with no row; `create` refuses its name.
 * - `addForeignPort(port, protocol, holder)`: adds a non-fake-container holder to `usedHostPorts()`.
 * - `setImageLabels(image, labels)`: labels returned by `imageLabels(image)`; default `null`.
 * - `endEvents(error?)`: ends every open `events()` stream; with `error` the stream throws it, otherwise it ends
 *   normally. New streams open afterwards work as usual.
 * - `calls`: every NodeRuntime method call, as `{ method, args }`.
 */
export class FakeRuntime implements NodeRuntime {
  readonly calls: FakeRuntimeCall[] = [];

  private readonly clock: Clock;
  private readonly containers = new Map<string, FakeContainer>();
  private readonly failStart = new Set<string>();
  private readonly stdinLog = new Map<string, string[]>();
  private readonly stdinFailures = new Map<string, number>();
  private readonly execResults = new Map<string, ExecResult>();
  private readonly imageLabelMap = new Map<string, Record<string, string> | null>();
  private readonly eventListeners = new Set<(event: FakeRuntimeEvent) => void>();
  private readonly eventEnders = new Set<(error?: Error) => void>();
  private readonly foreignPorts: Array<{ port: number; protocol: 'tcp' | 'udp'; holder: string }> = [];
  private readonly orphanResources: OwnedResource[] = [];
  private startDelayMs = 0;
  private nextContainerId = 1;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  list(): Promise<RuntimeInstance[]> {
    this.record('list');
    return Promise.resolve(
      [...this.containers.values()].map((container) => ({
        instanceId: container.instanceId,
        containerId: container.containerId,
        image: container.spec.image,
        info: {
          status: container.status,
          health: container.health,
          startedAt: cloneDate(container.startedAt),
          finishedAt: cloneDate(container.finishedAt),
          exitCode: this.visibleExitCode(container),
          specHash: container.hash,
        },
      })),
    );
  }

  inspect(instanceId: string): Promise<Record<string, unknown> | null> {
    this.record('inspect', instanceId);
    const container = this.containers.get(instanceId);
    if (!container) return Promise.resolve(null);
    const startedAt = container.startedAt?.toISOString();
    const finishedAt = container.finishedAt?.toISOString();
    return Promise.resolve({
      Id: container.containerId,
      Name: `/gw-fake-${instanceId}`,
      Created: this.clock.now().toISOString(),
      State: {
        Status: container.status,
        Running: container.status === 'running' || container.status === 'restarting',
        ExitCode: container.exitCode ?? 0,
        StartedAt: startedAt ?? '0001-01-01T00:00:00Z',
        FinishedAt: finishedAt ?? '0001-01-01T00:00:00Z',
        ...(container.health === 'none' ? {} : { Health: { Status: container.health } }),
      },
      Config: {
        Image: container.spec.image,
        Labels: { ...container.spec.labels },
        Env: Object.keys(container.spec.env).map((key) => `${key}=••••`),
      },
      HostConfig: { Memory: container.spec.memoryLimitBytes ?? 0 },
    });
  }

  ensure(instanceId: string, spec: ContainerSpec): Promise<{ recreated: boolean }> {
    this.record('ensure', instanceId, spec);
    const hash = specHash(spec);
    const existing = this.containers.get(instanceId);
    if (existing && existing.hash === hash) return Promise.resolve({ recreated: false });
    if (existing) {
      this.dropContainer(existing, 'destroy');
    }
    const container: FakeContainer = {
      instanceId,
      containerId: `fake-${instanceId}-${this.nextContainerId++}`,
      spec: structuredClone(spec),
      hash,
      status: 'created',
      health: 'none',
      startedAt: null,
      finishedAt: null,
      exitCode: null,
      logs: [],
      logWaiters: new Set(),
      healthTimer: null,
      stopBehaviour: {},
    };
    this.containers.set(instanceId, container);
    this.emit(instanceId, 'create');
    return Promise.resolve({ recreated: true });
  }

  start(instanceId: string): Promise<void> {
    this.record('start', instanceId);
    return this.attempt(() => {
      const container = this.requireContainer(instanceId);
      if (this.failStart.delete(instanceId)) throw new Error(`start failed for ${instanceId}`);
      if (container.status === 'running') return;
      container.status = 'running';
      container.startedAt = this.clock.now();
      // Docker resets ExitCode to 0 on start and keeps the old FinishedAt; list hides exitCode while running.
      container.exitCode = 0;
      container.health = 'starting';
      this.cancelHealthTimer(container);
      const delay = this.startDelayMs;
      const cancel = this.clock.setTimer(new Date(container.startedAt.getTime() + delay), () => {
        if (container.healthTimer !== cancel) return;
        if (this.containers.get(instanceId) !== container || container.status !== 'running') return;
        container.health = 'healthy';
        container.healthTimer = null;
        this.emit(instanceId, 'health_status: healthy');
      });
      container.healthTimer = cancel;
      this.emit(instanceId, 'start');
    });
  }

  async stop(instanceId: string, timeoutSec: number): Promise<{ exitCode: number | null; finishedAt: Date | null }> {
    this.record('stop', instanceId, timeoutSec);
    const container = this.requireContainer(instanceId);
    if (container.status !== 'running' && container.status !== 'restarting') {
      return { exitCode: this.visibleExitCode(container), finishedAt: cloneDate(container.finishedAt) };
    }
    if (container.stopBehaviour.hang) {
      return await new Promise<{ exitCode: number | null; finishedAt: Date | null }>((resolve) => {
        this.cancelHealthTimer(container);
        this.clock.setTimer(new Date(this.clock.now().getTime() + timeoutSec * 1000), () => {
          if (
            this.containers.get(instanceId) !== container ||
            container.status === 'exited' ||
            container.status === 'dead'
          ) {
            resolve({ exitCode: this.visibleExitCode(container), finishedAt: cloneDate(container.finishedAt) });
            return;
          }
          this.finishStop(container, 137);
          resolve({ exitCode: 137, finishedAt: cloneDate(container.finishedAt) });
        });
      });
    }
    const exitCode = container.stopBehaviour.exitCode ?? 0;
    this.finishStop(container, exitCode);
    return { exitCode: this.visibleExitCode(container), finishedAt: cloneDate(container.finishedAt) };
  }

  kill(instanceId: string): Promise<void> {
    this.record('kill', instanceId);
    return this.attempt(() => {
      const container = this.requireContainer(instanceId);
      if (container.status !== 'running' && container.status !== 'restarting') return;
      this.cancelHealthTimer(container);
      container.status = 'exited';
      container.health = 'none';
      container.exitCode = 137;
      container.finishedAt = this.clock.now();
      this.notifyLogWaiters(container);
      this.emit(instanceId, 'kill');
      this.emit(instanceId, 'die');
    });
  }

  remove(instanceId: string, opts: { volumes: boolean; volumeNames: string[] }): Promise<void> {
    this.record('remove', instanceId, opts);
    const container = this.containers.get(instanceId);
    if (container) this.dropContainer(container, 'destroy');
    return Promise.resolve();
  }

  pull(image: string, onProgress: (pct: number) => void, signal: AbortSignal): Promise<void> {
    this.record('pull', image, onProgress, signal);
    if (signal.aborted) return Promise.reject(new Error('pull aborted'));
    onProgress(100);
    return Promise.resolve();
  }

  imageLabels(image: string): Promise<Record<string, string> | null> {
    this.record('imageLabels', image);
    const labels = this.imageLabelMap.get(image);
    return Promise.resolve(labels ? { ...labels } : null);
  }

  logs(
    instanceId: string,
    opts: { since?: string; tail?: number; follow: boolean; signal: AbortSignal },
  ): AsyncIterable<LogLine> {
    this.record('logs', instanceId, opts);
    return { [Symbol.asyncIterator]: () => this.logIterator(instanceId, opts) };
  }

  stdin(instanceId: string): Promise<{ write(line: string): Promise<void>; close(): void }> {
    this.record('stdin', instanceId);
    return this.attempt(() => {
      this.requireContainer(instanceId);
      return {
        write: (line: string) => {
          const failures = this.stdinFailures.get(instanceId) ?? 0;
          if (failures > 0) {
            this.stdinFailures.set(instanceId, failures - 1);
            return Promise.reject(new Error('stdin closed'));
          }
          this.stdinLog.set(instanceId, [...(this.stdinLog.get(instanceId) ?? []), line]);
          return Promise.resolve();
        },
        close: () => undefined,
      };
    });
  }

  exec(instanceId: string, argv: string[], opts: { timeoutSec: number; signal?: AbortSignal }): Promise<ExecResult> {
    this.record('exec', instanceId, argv, opts);
    return this.attempt(() => {
      const container = this.requireContainer(instanceId);
      if (container.status !== 'running') throw new Error(`container is not running: ${instanceId}`);
      const result = this.execResults.get(this.execKey(instanceId, argv));
      return result ? { ...result } : { exitCode: 0, stdout: '', stderr: '' };
    });
  }

  events(signal: AbortSignal): AsyncIterable<FakeRuntimeEvent> {
    this.record('events', signal);
    const queue: FakeRuntimeEvent[] = [];
    let wake: (() => void) | null = null;
    let closed = signal.aborted;
    let failure: Error | undefined;
    const notify = () => {
      if (wake) {
        const resolve = wake;
        wake = null;
        resolve();
      }
    };
    const listener = (event: FakeRuntimeEvent) => {
      queue.push(event);
      notify();
    };
    const end = (error?: Error) => {
      failure = error;
      closed = true;
      cleanup();
      notify();
    };
    const cleanup = () => {
      this.eventListeners.delete(listener);
      this.eventEnders.delete(end);
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      closed = true;
      cleanup();
      notify();
    };
    this.eventListeners.add(listener);
    this.eventEnders.add(end);
    if (!signal.aborted) signal.addEventListener('abort', onAbort, { once: true });
    const iterator: AsyncIterator<FakeRuntimeEvent> = {
      async next(): Promise<IteratorResult<FakeRuntimeEvent>> {
        for (;;) {
          const event = queue.shift();
          if (event !== undefined) return { value: event, done: false };
          if (closed) {
            cleanup();
            if (failure) {
              const error = failure;
              failure = undefined;
              throw error;
            }
            return { value: undefined, done: true };
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            if (closed || queue.length > 0) notify();
          });
        }
      },
      return(): Promise<IteratorResult<FakeRuntimeEvent>> {
        closed = true;
        cleanup();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
    return { [Symbol.asyncIterator]: () => iterator };
  }

  ownedResources(): Promise<OwnedResource[]> {
    this.record('ownedResources');
    const found: OwnedResource[] = [...this.containers.values()].map((container) => ({
      kind: 'container',
      name: `gw-fake-${container.instanceId}`,
      instanceId: container.instanceId,
    }));
    return Promise.resolve([...found, ...this.orphanResources]);
  }

  usedHostPorts(): Promise<Array<{ port: number; protocol: 'tcp' | 'udp'; holder: string }>> {
    this.record('usedHostPorts');
    const ports: Array<{ port: number; protocol: 'tcp' | 'udp'; holder: string }> = [];
    for (const container of this.containers.values()) {
      for (const port of container.spec.ports) {
        ports.push({ port: port.host, protocol: port.protocol, holder: container.instanceId });
      }
    }
    for (const port of this.foreignPorts) ports.push({ ...port });
    return Promise.resolve(ports);
  }

  // --- controls ---

  /** A leftover volume or container of this Core that no instance row owns (shows in `ownedResources()`). */
  addOrphanResource(kind: 'container' | 'volume', instanceId: string): void {
    this.orphanResources.push({ kind, name: `gw-fake-${instanceId}-${kind}`, instanceId });
  }

  crash(instanceId: string, exitCode: number): void {
    const container = this.requireContainer(instanceId);
    this.cancelHealthTimer(container);
    container.status = 'exited';
    container.health = 'none';
    container.exitCode = exitCode;
    container.finishedAt = this.clock.now();
    this.notifyLogWaiters(container);
    this.emit(instanceId, 'die');
  }

  endEvents(error?: Error): void {
    for (const end of [...this.eventEnders]) end(error);
  }

  setHealth(instanceId: string, health: Health): void {
    const container = this.requireContainer(instanceId);
    this.cancelHealthTimer(container);
    if (container.health === health) return;
    container.health = health;
    if (health === 'healthy' || health === 'unhealthy') this.emit(instanceId, `health_status: ${health}`);
  }

  failNextStart(instanceId: string): void {
    this.failStart.add(instanceId);
  }

  setStartDelay(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) throw new RangeError('FakeRuntime.setStartDelay: ms must not be negative');
    this.startDelayMs = ms;
  }

  setStopBehaviour(instanceId: string, opts: { exitCode?: number; hang?: boolean }): void {
    const container = this.requireContainer(instanceId);
    container.stopBehaviour = { ...opts };
  }

  pushLog(instanceId: string, text: string): void {
    const container = this.requireContainer(instanceId);
    container.logs.push({ at: timestamp(this.clock.now()), stream: 'stdout', text });
    this.notifyLogWaiters(container);
  }

  stdinWrites(instanceId: string): string[] {
    return [...(this.stdinLog.get(instanceId) ?? [])];
  }

  failStdinWrites(instanceId: string, count: number): void {
    this.stdinFailures.set(instanceId, count);
  }

  execResult(instanceId: string, argv: string[], result: ExecResult): void {
    this.execResults.set(this.execKey(instanceId, argv), { ...result });
  }

  addForeignPort(port: number, protocol: 'tcp' | 'udp', holder: string): void {
    this.foreignPorts.push({ port, protocol, holder });
  }

  setImageLabels(image: string, labels: Record<string, string> | null): void {
    this.imageLabelMap.set(image, labels === null ? null : { ...labels });
  }

  // --- internals ---

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args });
  }

  private attempt<T>(fn: () => T): Promise<T> {
    try {
      return Promise.resolve(fn());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private requireContainer(instanceId: string): FakeContainer {
    const container = this.containers.get(instanceId);
    if (!container) throw new Error(`no such container: ${instanceId}`);
    return container;
  }

  private visibleExitCode(container: FakeContainer): number | null {
    return container.status === 'exited' || container.status === 'dead' ? container.exitCode : null;
  }

  private finishStop(container: FakeContainer, exitCode: number): void {
    this.cancelHealthTimer(container);
    container.status = 'exited';
    container.health = 'none';
    container.exitCode = exitCode;
    container.finishedAt = this.clock.now();
    this.notifyLogWaiters(container);
    this.emit(container.instanceId, 'kill');
    this.emit(container.instanceId, 'die');
    this.emit(container.instanceId, 'stop');
  }

  private dropContainer(container: FakeContainer, action: string): void {
    this.cancelHealthTimer(container);
    const wasRunning = container.status === 'running' || container.status === 'restarting';
    if (this.containers.get(container.instanceId) === container) {
      this.containers.delete(container.instanceId);
    }
    this.notifyLogWaiters(container);
    if (wasRunning) {
      this.emit(container.instanceId, 'kill');
      this.emit(container.instanceId, 'die');
    }
    this.emit(container.instanceId, action);
  }

  private cancelHealthTimer(container: FakeContainer): void {
    if (container.healthTimer) {
      container.healthTimer();
      container.healthTimer = null;
    }
  }

  private emit(instanceId: string, action: string): void {
    for (const listener of this.eventListeners) listener({ instanceId, action });
  }

  private notifyLogWaiters(container: FakeContainer): void {
    for (const wake of [...container.logWaiters]) wake();
  }

  private execKey(instanceId: string, argv: string[]): string {
    return `${instanceId}\0${argv.join('\0')}`;
  }

  private async *logIterator(
    instanceId: string,
    opts: { since?: string; tail?: number; follow: boolean; signal: AbortSignal },
  ): AsyncGenerator<LogLine> {
    const container = this.requireContainer(instanceId);
    if (opts.since !== undefined && !RFC3339_Z.test(opts.since)) {
      throw new Error(`invalid RFC 3339 log timestamp: ${opts.since}`);
    }
    let history = container.logs.slice();
    if (opts.since !== undefined) {
      const since = opts.since;
      history = history.filter((line) => line.at >= since);
    }
    if (opts.tail !== undefined) {
      history = opts.tail <= 0 ? [] : history.slice(-opts.tail);
    }
    for (const line of history) yield { ...line };
    if (!opts.follow) return;
    let index = container.logs.length;
    while (!opts.signal.aborted) {
      if (index < container.logs.length) {
        const line = container.logs[index];
        index += 1;
        if (line) yield { ...line };
        continue;
      }
      if (this.containers.get(container.instanceId) !== container) return;
      if (container.status !== 'running' && container.status !== 'restarting') return;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          container.logWaiters.delete(finish);
          opts.signal.removeEventListener('abort', finish);
          resolve();
        };
        container.logWaiters.add(finish);
        opts.signal.addEventListener('abort', finish, { once: true });
        if (opts.signal.aborted) finish();
      });
    }
  }
}
