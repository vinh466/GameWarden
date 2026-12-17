import type { JobSummary } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import { createTranslator } from '../i18n/index.ts';
import {
  canCancel,
  cancelNeedsConfirm,
  durationMs,
  formatDuration,
  jobErrorText,
  jobStateColor,
  jobStateKey,
  progressPercent,
  type CancellableJob,
} from './jobs.ts';

type JobState = JobSummary['state'];
type JobKind = JobSummary['kind'];

const STATES: readonly JobState[] = ['queued', 'running', 'succeeded', 'failed', 'cancelled'];
const KINDS: readonly JobKind[] = ['install', 'start', 'stop', 'restart', 'delete', 'update-image', 'update-check'];

describe('canCancel and cancelNeedsConfirm', () => {
  it('cancels queued jobs of any kind without asking', () => {
    for (const kind of KINDS) {
      for (const step of [null, 'pull', 'wait-healthy']) {
        const job: CancellableJob = { state: 'queued', kind, step };
        expect(canCancel(job), `queued ${kind} ${step}`).toBe(true);
        expect(cancelNeedsConfirm(job), `queued ${kind} ${step}`).toBe(false);
      }
    }
  });

  it('cancels a running install in any step and asks first', () => {
    for (const step of [null, 'pull', 'check-contract', 'container', 'start', 'wait-healthy', 'build-id', 'stop']) {
      const job: CancellableJob = { state: 'running', kind: 'install', step };
      expect(canCancel(job), `running install ${step}`).toBe(true);
      expect(cancelNeedsConfirm(job), `running install ${step}`).toBe(true);
    }
  });

  it('cancels a running update-image only in pull, check-contract and wait-healthy, and asks first', () => {
    const cancellable = ['pull', 'check-contract', 'wait-healthy'];
    for (const step of [...cancellable, 'stop', 'replace', 'start', 'rollback', 'switch', null]) {
      const job: CancellableJob = { state: 'running', kind: 'update-image', step };
      const allowed = step !== null && cancellable.includes(step);
      expect(canCancel(job), `running update-image ${step}`).toBe(allowed);
      expect(cancelNeedsConfirm(job), `running update-image ${step}`).toBe(allowed);
    }
  });

  it('cancels a running restart only in announce, without asking', () => {
    for (const step of ['announce', null, 'stop', 'start', 'wait-healthy', 'build-id']) {
      const job: CancellableJob = { state: 'running', kind: 'restart', step };
      expect(canCancel(job), `running restart ${step}`).toBe(step === 'announce');
      expect(cancelNeedsConfirm(job), `running restart ${step}`).toBe(false);
    }
  });

  it('never cancels a running job of any other kind', () => {
    for (const kind of KINDS.filter(
      (value) => value !== 'install' && value !== 'update-image' && value !== 'restart',
    )) {
      for (const step of [null, 'pull', 'announce']) {
        const job: CancellableJob = { state: 'running', kind, step };
        expect(canCancel(job), `running ${kind} ${step}`).toBe(false);
        expect(cancelNeedsConfirm(job), `running ${kind} ${step}`).toBe(false);
      }
    }
  });

  it('never cancels finished jobs', () => {
    for (const state of ['succeeded', 'failed', 'cancelled'] as const) {
      for (const kind of KINDS) {
        for (const step of [null, 'pull', 'announce']) {
          const job: CancellableJob = { state, kind, step };
          expect(canCancel(job), `${state} ${kind} ${step}`).toBe(false);
          expect(cancelNeedsConfirm(job), `${state} ${kind} ${step}`).toBe(false);
        }
      }
    }
  });

  it('covers every state and kind', () => {
    expect(STATES).toHaveLength(5);
    for (const state of STATES) {
      for (const kind of KINDS) {
        expect(typeof canCancel({ state, kind, step: 'pull' })).toBe('boolean');
      }
    }
  });
});

describe('job helpers', () => {
  it('maps every job state to a label and colour', () => {
    const t = createTranslator('en');
    for (const state of STATES) {
      expect(t(jobStateKey(state)), state).toBeTruthy();
      expect(jobStateColor(state), state).toBeTruthy();
    }
  });

  it('maps a known job error code to its localized text and keeps unknown messages', () => {
    const t = createTranslator('en');

    expect(jobErrorText(t, { code: 'image-contract', message: 'raw message' })).toBe(t('error.image-contract'));
    expect(jobErrorText(t, { code: 'core-restarted', message: '' })).toBe(t('error.core-restarted'));
    expect(jobErrorText(t, { code: 'new-job-code', message: 'Core explains it' })).toBe('Core explains it');
    expect(jobErrorText(t, { code: 'new-job-code', message: '' })).toBe('new-job-code');
    expect(jobErrorText(t, { code: 'core-restarted', message: 'Core message' })).toBe(t('error.core-restarted'));
  });

  it('computes duration from startedAt and finishedAt, or now while running', () => {
    const base = {
      createdAt: '2026-12-18T10:00:00.000Z',
      startedAt: '2026-12-18T10:00:02.000Z',
      finishedAt: null,
    };
    expect(
      durationMs({ ...base, startedAt: null, finishedAt: null }, Date.parse('2026-12-18T10:00:10.000Z')),
    ).toBeNull();
    expect(durationMs(base, Date.parse('2026-12-18T10:00:12.000Z'))).toBe(10_000);
    expect(
      durationMs({ ...base, finishedAt: '2026-12-18T10:00:05.500Z' }, Date.parse('2026-12-18T10:00:10.000Z')),
    ).toBe(3_500);
  });

  it('formats durations in the current language', () => {
    const t = createTranslator('en');
    expect(formatDuration(null, t)).toBe('—');
    expect(formatDuration(1_500, t)).toBe('1 s');
    expect(formatDuration(65_000, t)).toBe('1 min 5 s');
    expect(formatDuration(3_725_000, t)).toBe('1 h 2 min');
    expect(formatDuration(3_725_000, createTranslator('vi'))).toBe('1 giờ 2 phút');
  });

  it('clamps progress to a percentage', () => {
    expect(progressPercent(null)).toBeNull();
    expect(progressPercent(Number.NaN)).toBeNull();
    expect(progressPercent(-1)).toBe(0);
    expect(progressPercent(45.6)).toBe(46);
    expect(progressPercent(120)).toBe(100);
  });
});
