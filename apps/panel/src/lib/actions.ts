import type { InstanceSummary } from '@gamewarden/contracts';

import { ApiError } from '../api/client.ts';
import { errorText, type TFunction, type TranslationKey } from '../i18n/index.ts';

export type InstanceAction = 'start' | 'stop' | 'restart' | 'install';
export type InstanceState = InstanceSummary['state'];
export type JobKind = NonNullable<InstanceSummary['activeJob']>['kind'];

/** The fields of an instance summary that decide which actions are available. */
export type ActionSummary = Pick<InstanceSummary, 'state' | 'desired' | 'activeJob'>;

export interface ActionAvailability {
  enabled: boolean;
  reasonKey?: TranslationKey;
}

export type AvailableActions = Record<InstanceAction, ActionAvailability>;

export const ACTION_NAMES: readonly InstanceAction[] = ['start', 'stop', 'restart', 'install'];

const EXCLUSIVE_JOB_KINDS: readonly JobKind[] = ['install', 'restart', 'update-image', 'delete'];
const ALL_JOB_KINDS: readonly JobKind[] = [
  'install',
  'start',
  'stop',
  'restart',
  'delete',
  'update-image',
  'update-check',
];

const JOB_KIND_LABEL_KEYS: Record<JobKind, TranslationKey> = {
  install: 'job.kind.install',
  start: 'job.kind.start',
  stop: 'job.kind.stop',
  restart: 'job.kind.restart',
  delete: 'job.kind.delete',
  'update-image': 'job.kind.update-image',
  'update-check': 'job.kind.update-check',
};

function enabled(): ActionAvailability {
  return { enabled: true };
}

function disabled(reasonKey?: TranslationKey): ActionAvailability {
  return reasonKey === undefined ? { enabled: false } : { enabled: false, reasonKey };
}

export function isExclusiveJob(kind: JobKind): boolean {
  return EXCLUSIVE_JOB_KINDS.includes(kind);
}

export function jobKindKey(kind: JobKind): TranslationKey {
  return JOB_KIND_LABEL_KEYS[kind];
}

/**
 * The actions that make sense for an instance now (lifecycle §5 and M4-03 Preflight additions).
 * Only exclusive jobs disable actions; start, stop and update-check jobs still show their badge.
 */
export function availableActions(summary: ActionSummary): AvailableActions {
  if (summary.activeJob !== null && isExclusiveJob(summary.activeJob.kind)) {
    return {
      start: disabled('action.busy'),
      stop: disabled('action.busy'),
      restart: disabled('action.busy'),
      install: disabled('action.busy'),
    };
  }

  const notInstalled = summary.state === 'not-installed';
  const installedReason: TranslationKey | undefined = notInstalled ? 'action.notInstalled' : undefined;
  const canStart = summary.state === 'stopped' || summary.state === 'faulted';
  const canStop =
    summary.state === 'running' ||
    summary.state === 'starting' ||
    (summary.state === 'stopped' && summary.desired === 'running');
  const canRestart = summary.state === 'running' || summary.state === 'starting';
  const canInstall = notInstalled;

  return {
    start: canStart ? enabled() : disabled(installedReason),
    stop: canStop ? enabled() : disabled(installedReason),
    restart: canRestart ? enabled() : disabled(installedReason),
    install: canInstall ? enabled() : disabled(),
  };
}

/** Reasons for disabled actions; a busy reason names the active job kind. */
export function actionReasonText(
  t: TFunction,
  availability: ActionAvailability,
  summary: ActionSummary,
): string | undefined {
  if (availability.enabled || availability.reasonKey === undefined) return undefined;
  if (availability.reasonKey === 'action.busy') {
    const kind = summary.activeJob?.kind;
    return kind === undefined ? t('error.busy') : t('action.busy', { kind: t(jobKindKey(kind)) });
  }
  return t(availability.reasonKey);
}

function isJobKind(value: unknown): value is JobKind {
  return typeof value === 'string' && (ALL_JOB_KINDS as readonly string[]).includes(value);
}

function jobKindFromDetails(details: unknown): JobKind | undefined {
  if (typeof details !== 'object' || details === null) return undefined;
  const kind = (details as { kind?: unknown }).kind;
  return isJobKind(kind) ? kind : undefined;
}

function busyJobKind(error: unknown, summary: ActionSummary): JobKind | undefined {
  if (!(error instanceof ApiError) || error.code !== 'busy') return undefined;
  return jobKindFromDetails(error.details) ?? summary.activeJob?.kind;
}

/** Text for an action error notification; a busy error names the job kind from details or the summary. */
export function actionErrorText(t: TFunction, error: unknown, summary: ActionSummary): string {
  const kind = busyJobKind(error, summary);
  if (kind !== undefined) return t('action.busy', { kind: t(jobKindKey(kind)) });
  return errorText(t, error);
}
