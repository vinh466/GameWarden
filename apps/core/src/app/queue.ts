import type { JobKind } from '../domain/types.ts';
import type { Logger } from './ports.ts';

export interface QueuedJob {
  jobId: string;
  kind: JobKind;
  run(): Promise<void>;
}

type Item = { type: 'converge' } | { type: 'job'; job: QueuedJob };

export type ItemDescription = { type: 'converge' } | { type: 'job'; jobId: string; kind: JobKind };

export interface QueueSnapshot {
  instanceId: string;
  running: ItemDescription | null;
  waiting: ItemDescription[];
}

interface InstanceQueue {
  running: Item | null;
  waiting: Item[];
  /** Set synchronously when a loop starts, so an item that enqueues before its first await cannot start a second one. */
  busy: boolean;
  draining: Promise<void> | null;
}

export type ConvergeHandler = (instanceId: string) => Promise<void>;

function describe(item: Item): ItemDescription {
  return item.type === 'converge' ? { type: 'converge' } : { type: 'job', jobId: item.job.jobId, kind: item.job.kind };
}

/** One serialized queue per instance (lifecycle §6); different instances run in parallel. */
export class InstanceQueues {
  private readonly queues = new Map<string, InstanceQueue>();
  private readonly logger: Logger | undefined;
  private convergeHandler: ConvergeHandler | undefined;
  private isClosed = false;

  constructor(logger?: Logger) {
    this.logger = logger;
  }

  setConvergeHandler(fn: ConvergeHandler): void {
    this.convergeHandler = fn;
  }

  /** Adds a `converge` unless one is already waiting for this instance. */
  enqueueConverge(instanceId: string): void {
    if (this.isClosed) return;
    const queue = this.queueFor(instanceId);
    if (queue.waiting.some((item) => item.type === 'converge')) return;
    queue.waiting.push({ type: 'converge' });
    this.drain(instanceId, queue);
  }

  enqueueJob(instanceId: string, job: QueuedJob): void {
    if (this.isClosed) return;
    const queue = this.queueFor(instanceId);
    queue.waiting.push({ type: 'job', job });
    this.drain(instanceId, queue);
  }

  /** Drops every waiting item (the running one is not touched). Returns the dropped jobs so the caller can cancel them. */
  cancelQueued(instanceId: string): QueuedJob[] {
    const queue = this.queues.get(instanceId);
    if (!queue) return [];
    const dropped = queue.waiting.splice(0);
    return dropped.flatMap((item) => (item.type === 'job' ? [item.job] : []));
  }

  /** True once `close()` ran: shutdown is under way and nothing may start or stop a game. */
  get closed(): boolean {
    return this.isClosed;
  }

  /** Shutdown: refuses new items and drops the waiting ones; running items finish (see `idle`). */
  close(): void {
    this.isClosed = true;
    for (const queue of this.queues.values()) queue.waiting.splice(0);
  }

  snapshot(): QueueSnapshot[] {
    return [...this.queues.entries()].map(([instanceId, queue]) => ({
      instanceId,
      running: queue.running ? describe(queue.running) : null,
      waiting: queue.waiting.map(describe),
    }));
  }

  /** Resolves when every queue is empty and nothing runs. */
  async idle(): Promise<void> {
    for (;;) {
      const active = [...this.queues.values()].flatMap((queue) => (queue.draining ? [queue.draining] : []));
      if (active.length === 0) return;
      await Promise.all(active);
    }
  }

  private queueFor(instanceId: string): InstanceQueue {
    let queue = this.queues.get(instanceId);
    if (!queue) {
      queue = { running: null, waiting: [], busy: false, draining: null };
      this.queues.set(instanceId, queue);
    }
    return queue;
  }

  private drain(instanceId: string, queue: InstanceQueue): void {
    if (queue.busy) return;
    queue.busy = true;
    queue.draining = this.loop(instanceId, queue);
  }

  private async loop(instanceId: string, queue: InstanceQueue): Promise<void> {
    // Takes the first item synchronously, so an item that starts at once is "running", not "waiting" (coalescing).
    for (let item = queue.waiting.shift(); item !== undefined; item = queue.waiting.shift()) {
      queue.running = item;
      try {
        await this.execute(instanceId, item);
      } catch (error) {
        const jobId = item.type === 'job' ? item.job.jobId : undefined;
        this.logger?.error(
          { instanceId, ...(jobId === undefined ? {} : { jobId }), item: describe(item), error: String(error) },
          'queue item failed',
        );
      }
      queue.running = null;
    }
    queue.busy = false;
    queue.draining = null;
    this.queues.delete(instanceId);
  }

  private async execute(instanceId: string, item: Item): Promise<void> {
    if (item.type === 'job') {
      await item.job.run();
      return;
    }
    if (!this.convergeHandler) throw new Error('no converge handler set');
    await this.convergeHandler(instanceId);
  }
}
