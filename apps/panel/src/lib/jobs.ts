import type { JobSummary } from '@gamewarden/contracts';

import { errorKey, type TFunction, type TranslationKey } from '../i18n/index.ts';
import { EMPTY_VALUE } from './instance.ts';

export type JobState = JobSummary['state'];
export type JobKind = JobSummary['kind'];
export type CancellableJob = Pick<JobSummary, 'state' | 'kind' | 'step'>;

const UPDATE_IMAGE_CANCELLABLE_STEPS: readonly string[] = ['pull', 'check-contract', 'wait-healthy'];

const JOB_STATE_KEYS: Record<JobState, TranslationKey> = {
  queued: 'job.state.queued',
  running: 'job.state.running',
  succeeded: 'job.state.succeeded',
  failed: 'job.state.failed',
  cancelled: 'job.state.cancelled',
};

const JOB_STATE_COLORS: Record<JobState, 'gray' | 'blue' | 'green' | 'red'> = {
  queued: 'gray',
  running: 'blue',
  succeeded: 'green',
  failed: 'red',
  cancelled: 'gray',
};

/**
 * Queued jobs always cancel. Running jobs follow lifecycle §7: install in any step, update-image only in
 * pull/check-contract/wait-healthy, and restart only in announce.
 */
export function canCancel(job: CancellableJob): boolean {
  if (job.state === 'queued') return true;
  if (job.state !== 'running') return false;
  switch (job.kind) {
    case 'install':
      return true;
    case 'update-image':
      return job.step !== null && UPDATE_IMAGE_CANCELLABLE_STEPS.includes(job.step);
    case 'restart':
      return job.step === 'announce';
    default:
      return false;
  }
}

/** A running install or update-image stops its container when cancelled (REQ-QUAL-004), so ask first. */
export function cancelNeedsConfirm(job: CancellableJob): boolean {
  return job.state === 'running' && (job.kind === 'install' || job.kind === 'update-image') && canCancel(job);
}

export function jobStateKey(state: JobState): TranslationKey {
  return JOB_STATE_KEYS[state];
}

export function jobStateColor(state: JobState): 'gray' | 'blue' | 'green' | 'red' {
  return JOB_STATE_COLORS[state];
}

export function progressPercent(progress: number | null): number | null {
  if (progress === null || !Number.isFinite(progress)) return null;
  return Math.min(100, Math.max(0, Math.round(progress)));
}

export function durationMs(
  job: Pick<JobSummary, 'createdAt' | 'startedAt' | 'finishedAt'>,
  nowMs: number,
): number | null {
  if (job.startedAt === null) return null;
  const started = Date.parse(job.startedAt);
  if (Number.isNaN(started)) return null;
  const finished = job.finishedAt === null ? nowMs : Date.parse(job.finishedAt);
  if (Number.isNaN(finished)) return null;
  return Math.max(0, finished - started);
}

export function formatDuration(ms: number | null, t: TFunction): string {
  if (ms === null) return EMPTY_VALUE;
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${t('duration.hours', { value: hours })} ${t('duration.minutes', { value: minutes })}`;
  }
  if (minutes > 0) {
    return `${t('duration.minutes', { value: minutes })} ${t('duration.seconds', { value: seconds })}`;
  }
  return t('duration.seconds', { value: seconds });
}

export function jobErrorText(t: TFunction, error: NonNullable<JobSummary['error']>): string {
  const key = errorKey(error.code);
  if (key !== undefined) return t(key);
  return error.message.length > 0 ? error.message : error.code;
}
