import type { JobSummary } from '@gamewarden/contracts';

import type { JobKind } from '../../domain/types.ts';
import type { JobRecord } from '../ports.ts';

export interface StepContext {
  log(line: string): void;
  /** 0 to 100; persisted and emitted at most once per second. */
  progress(pct: number): void;
  signal: AbortSignal;
  /** Renames the job's current step, for a step that is several phases (`update-image`'s switch). */
  setStep(name: string): Promise<void>;
  /** 1 on the first attempt. */
  attempt: number;
}

/**
 * Every long call in `run` must take `ctx.signal`: a step that ignores it keeps the job running after a cancel and
 * blocks the instance's queue.
 */
export interface JobStep {
  name: string;
  run(ctx: StepContext): Promise<void>;
}

export interface RunOptions {
  /** Retries after the first attempt. Default 0. */
  retries?: number;
  /** Wait before retry n (index n-1); the last value repeats. */
  backoffSec?: number[];
  /** Step name a retry restarts from. Default: the first step. */
  retryFromStep?: string;
  /** Return false for an error a retry cannot fix; the job then fails at once. Default: every error is retryable. */
  isRetryable?: (error: unknown) => boolean;
}

export interface CreateJobInput {
  instanceId: string | null;
  kind: JobKind;
  actor: string;
}

export const MAX_LOG_LINES = 2000;
export const PROGRESS_INTERVAL_MS = 1000;

export function toJobSummary(job: JobRecord): JobSummary {
  return {
    id: job.id,
    instanceId: job.instanceId,
    kind: job.kind,
    state: job.state,
    step: job.step,
    progress: job.progress,
    error: job.errorCode === null ? null : { code: job.errorCode, message: job.errorMessage ?? '' },
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt === null ? null : job.startedAt.toISOString(),
    finishedAt: job.finishedAt === null ? null : job.finishedAt.toISOString(),
  };
}
