import type { InstanceSummary } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/client.ts';
import { createTranslator, type TranslationKey } from '../i18n/index.ts';
import {
  ACTION_NAMES,
  actionErrorText,
  actionReasonText,
  availableActions,
  jobKindKey,
  type ActionAvailability,
  type ActionSummary,
  type InstanceAction,
} from './actions.ts';

type InstanceState = InstanceSummary['state'];
type Desired = InstanceSummary['desired'];
type JobKind = NonNullable<InstanceSummary['activeJob']>['kind'];

const STATES: readonly InstanceState[] = [
  'not-installed',
  'installing',
  'stopped',
  'starting',
  'running',
  'stopping',
  'updating',
  'faulted',
];
const DESIRES: readonly Desired[] = ['stopped', 'running'];
const JOB_KINDS: readonly JobKind[] = ['install', 'start', 'stop', 'restart', 'delete', 'update-image', 'update-check'];
const EXCLUSIVE_JOB_KINDS = new Set<JobKind>(['install', 'restart', 'update-image', 'delete']);

interface BaseRow {
  state: InstanceState;
  desired: Desired;
  enabled: readonly InstanceAction[];
  reasons?: Partial<Record<InstanceAction, TranslationKey>>;
}

// Lifecycle §5 and M4-03 Preflight additions: the actions that make sense with no exclusive job running.
const BASE_TABLE: readonly BaseRow[] = [
  {
    state: 'not-installed',
    desired: 'stopped',
    enabled: ['install'],
    reasons: { start: 'action.notInstalled', stop: 'action.notInstalled', restart: 'action.notInstalled' },
  },
  {
    state: 'not-installed',
    desired: 'running',
    enabled: ['install'],
    reasons: { start: 'action.notInstalled', stop: 'action.notInstalled', restart: 'action.notInstalled' },
  },
  { state: 'installing', desired: 'stopped', enabled: [] },
  { state: 'installing', desired: 'running', enabled: [] },
  { state: 'stopped', desired: 'stopped', enabled: ['start'] },
  { state: 'stopped', desired: 'running', enabled: ['start', 'stop'] },
  { state: 'starting', desired: 'stopped', enabled: ['stop', 'restart'] },
  { state: 'starting', desired: 'running', enabled: ['stop', 'restart'] },
  { state: 'running', desired: 'stopped', enabled: ['stop', 'restart'] },
  { state: 'running', desired: 'running', enabled: ['stop', 'restart'] },
  { state: 'stopping', desired: 'stopped', enabled: [] },
  { state: 'stopping', desired: 'running', enabled: [] },
  { state: 'updating', desired: 'stopped', enabled: [] },
  { state: 'updating', desired: 'running', enabled: [] },
  { state: 'faulted', desired: 'stopped', enabled: ['start'] },
  { state: 'faulted', desired: 'running', enabled: ['start'] },
];

function expectedAvailability(row: BaseRow, action: InstanceAction): ActionAvailability {
  const enabled = row.enabled.includes(action);
  const reasonKey = row.reasons?.[action];
  return reasonKey === undefined ? { enabled } : { enabled, reasonKey };
}

describe('availableActions', () => {
  it('covers every state and desired state combination', () => {
    for (const state of STATES) {
      for (const desired of DESIRES) {
        expect(
          BASE_TABLE.some((row) => row.state === state && row.desired === desired),
          `${state}/${desired}`,
        ).toBe(true);
      }
    }
  });

  it('follows §5 for every state × desired state × active job kind', () => {
    const t = createTranslator('en');
    for (const row of BASE_TABLE) {
      for (const jobKind of [null, ...JOB_KINDS]) {
        const activeJob = jobKind === null ? null : { id: 'job-1', kind: jobKind, step: null, progress: null };
        const summary: ActionSummary = { state: row.state, desired: row.desired, activeJob };
        const actions = availableActions(summary);
        const label = `${row.state}/${row.desired}/${jobKind ?? 'none'}`;
        const busy = jobKind !== null && EXCLUSIVE_JOB_KINDS.has(jobKind);

        for (const action of ACTION_NAMES) {
          const expected: ActionAvailability = busy
            ? { enabled: false, reasonKey: 'action.busy' }
            : expectedAvailability(row, action);
          expect(actions[action], `${label} ${action}`).toEqual(expected);
        }

        if (jobKind !== null && busy) {
          const busyText = t('action.busy', { kind: t(jobKindKey(jobKind)) });
          for (const action of ACTION_NAMES) {
            expect(actionReasonText(t, actions[action], summary), `${label} ${action} reason`).toBe(busyText);
          }
        } else {
          for (const action of ACTION_NAMES) {
            const reasonKey = actions[action].reasonKey;
            const expectedReason = reasonKey === undefined ? undefined : t(reasonKey);
            expect(actionReasonText(t, actions[action], summary), `${label} ${action} reason`).toBe(expectedReason);
          }
        }
      }
    }
  });
});

describe('actionErrorText', () => {
  const t = createTranslator('en');
  const idle: ActionSummary = { state: 'stopped', desired: 'stopped', activeJob: null };

  it('names the job kind from the error details, preferring it over the cached active job', () => {
    const summary: ActionSummary = {
      ...idle,
      activeJob: { id: 'job-2', kind: 'delete', step: null, progress: null },
    };
    const error = new ApiError('busy', 'busy', { jobId: 'job-1', kind: 'update-image' });

    expect(actionErrorText(t, error, summary)).toBe(t('action.busy', { kind: t('job.kind.update-image') }));
  });

  it('names the job kind from the summary active job when the details have none', () => {
    const summary: ActionSummary = {
      ...idle,
      activeJob: { id: 'job-1', kind: 'delete', step: null, progress: null },
    };
    const error = new ApiError('busy', 'busy', { jobId: 'job-1' });

    expect(actionErrorText(t, error, summary)).toBe(t('action.busy', { kind: t('job.kind.delete') }));
  });

  it('falls back to error.busy when neither source names a valid job kind', () => {
    const error = new ApiError('busy', 'busy', { kind: 'not-a-kind' });

    expect(actionErrorText(t, error, idle)).toBe(t('error.busy'));
  });

  it('sends other errors through errorText', () => {
    const error = new ApiError('not-installed', 'The instance is not installed', undefined);

    expect(actionErrorText(t, error, idle)).toBe(t('error.not-installed'));
    expect(actionErrorText(t, new TypeError('Failed to fetch'), idle)).toBe(t('error.internal'));
  });
});
