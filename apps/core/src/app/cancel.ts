import { AppError } from './errors.ts';
import { toJobSummary } from './jobs/types.ts';
import { CANCELLABLE_STEPS } from './jobs/update-image.ts';
import type { AppContext } from './context.ts';
import type { JobRecord } from './ports.ts';

/**
 * Cancels queued work, `install`, `update-image` in its cancellable steps, and `restart` while it is still in its
 * `announce` step (nothing has been stopped yet; lifecycle §7).
 */
export async function cancelJob(ctx: AppContext, id: string): Promise<JobRecord> {
  const job = await ctx.jobs.get(id);
  if (!job) throw new AppError('not-found', `No job "${id}"`);
  const cancellable =
    job.state === 'queued' ||
    (job.state === 'running' &&
      (job.kind === 'install' ||
        (job.kind === 'update-image' && job.step !== null && CANCELLABLE_STEPS.includes(job.step)) ||
        (job.kind === 'restart' && job.step === 'announce')));
  if (!cancellable) {
    throw new AppError('not-cancellable', `Job "${id}" cannot be cancelled`, { state: job.state, kind: job.kind });
  }
  const result = await ctx.runner.cancel(id);
  if (result === 'noop') {
    if (job.state === 'queued') {
      const cancelled = await ctx.jobs.update(id, { state: 'cancelled', finishedAt: ctx.clock.now() });
      if (cancelled) {
        ctx.events.emit({ type: 'job.updated', data: toJobSummary(cancelled) });
        return cancelled;
      }
    }
    throw new AppError('not-cancellable', `Job "${id}" cannot be cancelled`);
  }
  const updated = await ctx.jobs.get(id);
  if (!updated) throw new AppError('not-found', `No job "${id}"`);
  return updated;
}
