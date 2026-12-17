import { AppError } from '../errors.ts';
import { redact } from '../../shared/redact.ts';
import type { ActivityLog } from '../activity.ts';
import type { EventBus } from '../events.ts';
import type { Clock, JobPatch, JobRecord, JobStore, Logger } from '../ports.ts';
import {
  MAX_LOG_LINES,
  PROGRESS_INTERVAL_MS,
  toJobSummary,
  type CreateJobInput,
  type JobStep,
  type RunOptions,
} from './types.ts';

export interface JobRunnerDeps {
  jobs: JobStore;
  activity: ActivityLog;
  events: EventBus;
  clock: Clock;
  newId: () => string;
  logger?: Logger;
}

export type CancelResult = 'cancelled' | 'aborting' | 'noop';

/** Per-job write queue: log lines and state changes reach the store and the bus in call order. */
class Serial {
  private chain: Promise<void> = Promise.resolve();
  private failure: unknown;

  push(fn: () => Promise<void>): void {
    this.chain = this.chain.then(fn).catch((error: unknown) => {
      this.failure ??= error;
    });
  }

  async flush(): Promise<void> {
    await this.chain;
    if (this.failure !== undefined) {
      const error = this.failure;
      this.failure = undefined;
      throw error instanceof Error ? error : new Error('job write failed', { cause: error });
    }
  }
}

interface Live {
  controller: AbortController;
  running: boolean;
}

export class JobRunner {
  private readonly deps: JobRunnerDeps;
  private readonly live = new Map<string, Live>();

  constructor(deps: JobRunnerDeps) {
    this.deps = deps;
  }

  async createJob(input: CreateJobInput): Promise<JobRecord> {
    const job: JobRecord = {
      id: this.deps.newId(),
      instanceId: input.instanceId,
      kind: input.kind,
      state: 'queued',
      step: null,
      progress: null,
      attempt: 1,
      actor: input.actor,
      errorCode: null,
      errorMessage: null,
      createdAt: this.deps.clock.now(),
      startedAt: null,
      finishedAt: null,
    };
    await this.deps.jobs.insert(job);
    this.live.set(job.id, { controller: new AbortController(), running: false });
    this.deps.events.emit({ type: 'job.updated', data: toJobSummary(job) });
    return job;
  }

  /** Runs the steps of a job made by `createJob`. Never throws for a step failure: the job row says how it ended. */
  async runJob(job: JobRecord, steps: JobStep[], opts: RunOptions = {}): Promise<JobRecord> {
    const live = this.live.get(job.id);
    if (!live || live.controller.signal.aborted) {
      // Cancelled while queued (cancel() already wrote the row), or unknown to this runner.
      return (await this.deps.jobs.get(job.id)) ?? job;
    }
    live.running = true;
    try {
      return await new Execution(this.deps, job, steps, opts, live.controller).run();
    } finally {
      this.live.delete(job.id);
    }
  }

  async cancel(jobId: string): Promise<CancelResult> {
    const live = this.live.get(jobId);
    if (!live) return 'noop';
    if (live.running) {
      live.controller.abort();
      return 'aborting';
    }
    live.controller.abort();
    this.live.delete(jobId);
    const updated = await this.deps.jobs.update(jobId, { state: 'cancelled', finishedAt: this.deps.clock.now() });
    if (updated) this.deps.events.emit({ type: 'job.updated', data: toJobSummary(updated) });
    return 'cancelled';
  }

  /** Core start: every unfinished job becomes `failed` / `core-restarted` (lifecycle §7). Returns how many. */
  async markInterrupted(): Promise<number> {
    const unfinished = await this.deps.jobs.listUnfinished();
    let count = 0;
    for (const job of unfinished) {
      const patch: JobPatch = {
        state: 'failed',
        errorCode: 'core-restarted',
        errorMessage: 'Core restarted while the job was unfinished',
        finishedAt: this.deps.clock.now(),
      };
      const updated = await this.deps.jobs.update(job.id, patch);
      if (!updated) continue;
      count += 1;
      this.deps.events.emit({ type: 'job.updated', data: toJobSummary(updated) });
      await this.deps.activity.record({
        actor: 'system',
        action: 'job.failed',
        ...(job.instanceId === null ? {} : { instanceId: job.instanceId }),
        jobId: job.id,
        result: 'failed',
        details: { kind: job.kind, errorCode: 'core-restarted' },
      });
    }
    return count;
  }
}

class Execution {
  private readonly serial = new Serial();
  private current: JobRecord;
  private seq = 0;
  private dropped = 0;
  private lastProgressAt = Number.NEGATIVE_INFINITY;
  private pendingProgress: number | null = null;
  /** Index of the step that ran last; a retry never starts after it, so a failed `pull` is pulled again. */
  private failedIndex = 0;

  private readonly deps: JobRunnerDeps;
  private readonly steps: JobStep[];
  private readonly opts: RunOptions;
  private readonly controller: AbortController;

  constructor(deps: JobRunnerDeps, job: JobRecord, steps: JobStep[], opts: RunOptions, controller: AbortController) {
    this.deps = deps;
    this.current = job;
    this.steps = steps;
    this.opts = opts;
    this.controller = controller;
  }

  async run(): Promise<JobRecord> {
    await this.change({ state: 'running', startedAt: this.deps.clock.now() });
    const retries = this.opts.retries ?? 0;
    let attempt = 1;
    let from = 0;
    for (;;) {
      try {
        await this.runSteps(from, attempt);
        return await this.finish({ state: 'succeeded' });
      } catch (error) {
        // A failed rollback is a fault the Operator must see: it wins over a cancel (update-image, lifecycle §7).
        if (this.controller.signal.aborted && !(error instanceof AppError && error.code === 'rollback-failed')) {
          return await this.finish({ state: 'cancelled' });
        }
        if (attempt > retries || this.opts.isRetryable?.(error) === false) return await this.fail(error);
        this.log(`attempt ${attempt} failed: ${this.messageOf(error)}`);
        const waitSec = this.backoff(attempt);
        this.log(`retrying in ${waitSec} s`);
        try {
          await this.sleep(waitSec * 1000);
        } catch {
          return await this.finish({ state: 'cancelled' });
        }
        attempt += 1;
        from = Math.min(this.failedIndex, this.retryIndex());
        await this.change({ attempt, progress: null });
      }
    }
  }

  private async runSteps(from: number, attempt: number): Promise<void> {
    const signal = this.controller.signal;
    for (const [offset, step] of this.steps.slice(from).entries()) {
      this.failedIndex = from + offset;
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      this.lastProgressAt = Number.NEGATIVE_INFINITY;
      await this.change({ step: step.name, progress: null });
      await step.run({
        log: (line) => this.log(line),
        progress: (pct) => this.progress(pct),
        signal,
        setStep: (name) => this.change({ step: name, progress: null }),
        attempt,
      });
      this.flushProgress();
      await this.serial.flush();
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    }
  }

  private retryIndex(): number {
    if (this.opts.retryFromStep === undefined) return 0;
    const index = this.steps.findIndex((step) => step.name === this.opts.retryFromStep);
    return index < 0 ? 0 : index;
  }

  private backoff(attempt: number): number {
    const list = this.opts.backoffSec ?? [];
    return list[Math.min(attempt - 1, list.length - 1)] ?? 0;
  }

  private sleep(ms: number): Promise<void> {
    const signal = this.controller.signal;
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const cancelTimer = this.deps.clock.setTimer(new Date(this.deps.clock.now().getTime() + ms), () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      });
      const onAbort = (): void => {
        cancelTimer();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private messageOf(error: unknown): string {
    return redact(error instanceof Error ? error.message : String(error));
  }

  private async fail(error: unknown): Promise<JobRecord> {
    const code = error instanceof AppError ? error.code : 'internal';
    const message = this.messageOf(error);
    const job = await this.finish({ state: 'failed', errorCode: code, errorMessage: message });
    await this.deps.activity.record({
      actor: job.actor,
      action: 'job.failed',
      ...(job.instanceId === null ? {} : { instanceId: job.instanceId }),
      jobId: job.id,
      result: 'failed',
      details: { kind: job.kind, errorCode: code, message },
    });
    return job;
  }

  private async finish(patch: JobPatch): Promise<JobRecord> {
    this.flushProgress();
    if (this.dropped > 0) {
      this.writeLog(`… ${this.dropped} lines dropped`);
      this.dropped = 0;
    }
    await this.serial.flush().catch((error: unknown) => {
      this.deps.logger?.error(
        { instanceId: this.current.instanceId, jobId: this.current.id, error: String(error) },
        'job write failed',
      );
    });
    await this.change({ ...patch, finishedAt: this.deps.clock.now() });
    return this.current;
  }

  /** Applies a patch to the job row and emits `job.updated`, in order with the log lines. */
  private change(patch: JobPatch): Promise<void> {
    this.serial.push(async () => {
      const updated = await this.deps.jobs.update(this.current.id, patch);
      if (!updated) return;
      this.current = updated;
      this.deps.events.emit({ type: 'job.updated', data: toJobSummary(updated) });
    });
    return this.serial.flush();
  }

  private progress(pct: number): void {
    const now = this.deps.clock.now().getTime();
    const value = Math.max(0, Math.min(100, Math.round(pct)));
    if (now - this.lastProgressAt < PROGRESS_INTERVAL_MS) {
      this.pendingProgress = value;
      return;
    }
    this.lastProgressAt = now;
    this.writeProgress(value);
  }

  /** Writes the last value the throttle skipped, so the final progress of a step is never lost. */
  private flushProgress(): void {
    if (this.pendingProgress === null) return;
    const value = this.pendingProgress;
    this.writeProgress(value);
  }

  private writeProgress(value: number): void {
    this.pendingProgress = null;
    this.serial.push(async () => {
      const updated = await this.deps.jobs.update(this.current.id, { progress: value });
      if (!updated) return;
      this.current = updated;
      this.deps.events.emit({ type: 'job.updated', data: toJobSummary(updated) });
    });
  }

  private log(line: string): void {
    if (this.seq >= MAX_LOG_LINES) {
      this.dropped += 1;
      return;
    }
    this.writeLog(line);
  }

  private writeLog(line: string): void {
    this.seq += 1;
    const entry = { jobId: this.current.id, seq: this.seq, at: this.deps.clock.now(), line: redact(line) };
    this.serial.push(async () => {
      await this.deps.jobs.appendLog(entry);
      this.deps.events.emit({
        type: 'job.log',
        data: { jobId: entry.jobId, seq: entry.seq, at: entry.at.toISOString(), line: entry.line },
      });
    });
  }
}
