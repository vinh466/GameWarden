import type { ActivityRow } from '@gamewarden/contracts';
import { describe, expect, it } from 'vitest';

import lifecycle from '../../../../docs/architecture/lifecycle.md?raw';
import { en } from '../i18n/en.ts';
import { createTranslator, type Language } from '../i18n/index.ts';
import { vi } from '../i18n/vi.ts';
import { activityActionKey, activityText, actorText } from './activity.ts';

interface Sample {
  action: string;
  actor: string;
  instanceId: string | null;
  jobId?: string | null;
  details: Record<string, unknown> | null;
  result?: 'ok' | 'failed';
}

// Details copied from Core's activity.record calls (or the documented shape for actions merged later).
const SAMPLES: readonly Sample[] = [
  {
    action: 'instance.created',
    actor: 'operator',
    instanceId: 'palworld-main',
    details: { adapterId: 'palworld', ports: ['game:8211/udp', 'query:27015/udp'] },
  },
  {
    action: 'instance.deleted',
    actor: 'operator',
    instanceId: 'palworld-main',
    details: { purge: true },
  },
  {
    action: 'instance.updated',
    actor: 'operator',
    instanceId: 'palworld-main',
    details: { changed: ['settings', 'ports'] },
  },
  { action: 'instance.start', actor: 'operator', instanceId: 'palworld-main', details: null },
  { action: 'instance.stop', actor: 'operator', instanceId: 'palworld-main', details: null },
  { action: 'instance.restart', actor: 'operator', instanceId: 'palworld-main', details: null },
  { action: 'instance.install', actor: 'operator', instanceId: 'palworld-main', details: null },
  {
    action: 'instance.update-image',
    actor: 'operator',
    instanceId: 'palworld-main',
    details: { from: 'ghcr.io/x/palworld:0.1.0', to: 'ghcr.io/x/palworld:0.2.0' },
  },
  {
    action: 'instance.crashed',
    actor: 'system',
    instanceId: 'palworld-main',
    details: { reason: 'exit', exitCode: 137, nextRestartAt: '2026-12-18T10:00:10.000Z' },
    result: 'failed',
  },
  {
    action: 'instance.faulted',
    actor: 'system',
    instanceId: 'palworld-main',
    details: { reason: 'crash-limit', cause: 'exit', exitCode: 137 },
    result: 'failed',
  },
  {
    action: 'instance.recovered',
    actor: 'system',
    instanceId: 'palworld-main',
    details: { exitCode: 0, finishedAt: '2026-12-18T09:00:00.000Z' },
  },
  {
    action: 'instance.update-available',
    actor: 'scheduler',
    instanceId: 'palworld-main',
    details: { installedBuildId: '100', availableBuildId: '101' },
  },
  {
    action: 'instance.update-failed',
    actor: 'scheduler',
    instanceId: 'palworld-main',
    details: { installedBuildId: '100', availableBuildId: '101' },
    result: 'failed',
  },
  { action: 'instance.auto-stopped', actor: 'system', instanceId: 'palworld-main', details: {} },
  {
    action: 'job.failed',
    actor: 'operator',
    instanceId: 'palworld-main',
    jobId: 'job-1',
    details: { kind: 'install', errorCode: 'image-contract', message: 'image contract mismatch' },
    result: 'failed',
  },
  { action: 'secret.revealed', actor: 'operator', instanceId: 'palworld-main', details: { key: 'serverPassword' } },
  { action: 'instance.console', actor: 'operator', instanceId: 'palworld-main', details: { line: 'info' } },
  {
    action: 'token.created',
    actor: 'operator',
    instanceId: null,
    details: { id: 'tok-1', name: 'agent', scope: 'read' },
  },
  { action: 'token.revoked', actor: 'operator', instanceId: null, details: { id: 'tok-1', name: 'agent' } },
  { action: 'operator.login', actor: 'operator', instanceId: null, details: { client: '192.168.1.20' } },
  {
    action: 'operator.login-failed',
    actor: 'operator',
    instanceId: null,
    details: { username: 'operator', client: '192.168.1.20' },
    result: 'failed',
  },
  { action: 'mcp.call', actor: 'token:agent', instanceId: null, details: { tool: 'list_instances' } },
];

function lifecycleActions(markdown: string): string[] {
  const section = markdown.split(/^## 10\. Events and activity$/m)[1]?.split(/^## /m)[0] ?? '';
  const actions = new Set<string>();
  for (const line of section.split('\n')) {
    if (!line.startsWith('|')) continue;
    const firstCell = line.split('|')[1] ?? '';
    for (const match of firstCell.matchAll(/`([^`]+)`/g)) {
      const value = match[1];
      if (value !== undefined && value.includes('.')) actions.add(value);
    }
  }
  return [...actions];
}

function makeRow(sample: Sample): ActivityRow {
  return {
    id: `activity-${sample.action}`,
    at: '2026-12-18T10:00:00.000Z',
    actor: sample.actor,
    action: sample.action,
    instanceId: sample.instanceId,
    jobId: sample.jobId ?? null,
    result: sample.result ?? 'ok',
    details: sample.details,
  };
}

function render(language: Language, sample: Sample): string {
  return activityText(createTranslator(language), makeRow(sample), {
    language,
    instanceName: sample.instanceId === 'palworld-main' ? 'Palworld Main' : null,
  });
}

describe('activity mapping', () => {
  it('covers every action of lifecycle §10 with a sample', () => {
    const actions = lifecycleActions(lifecycle);
    expect(actions.length).toBeGreaterThan(0);
    expect([...new Set(SAMPLES.map((sample) => sample.action))].sort()).toEqual(actions.sort());
  });

  it('has a sentence key in en and vi and leaves no placeholder for every action', () => {
    const placeholders = /\{[^}]+\}/;
    for (const sample of SAMPLES) {
      const key = activityActionKey(sample.action);
      expect(key, sample.action).toBeDefined();
      if (key === undefined) continue;
      expect(en[key], `en ${key}`).toBeTruthy();
      expect(vi[key], `vi ${key}`).toBeTruthy();

      for (const language of ['en', 'vi'] as const) {
        const text = render(language, sample);
        expect(text, `${language} ${sample.action}`).not.toMatch(placeholders);
        expect(text, `${language} ${sample.action}`).not.toBe(sample.action);
      }
    }
  });

  it('renders details from Core in the sentence', () => {
    const byAction = new Map(SAMPLES.map((sample) => [sample.action, sample]));
    const renderAction = (action: string, language: Language = 'en') => {
      const sample = byAction.get(action);
      if (sample === undefined) throw new Error(`Missing sample ${action}`);
      return render(language, sample);
    };

    expect(renderAction('instance.created')).toContain('palworld');
    expect(renderAction('instance.created')).toContain('8211/udp');
    expect(renderAction('instance.deleted')).toContain('its data');
    expect(renderAction('instance.deleted', 'vi')).toContain('dữ liệu');
    expect(renderAction('instance.crashed')).toContain('137');
    expect(renderAction('instance.faulted')).toContain('too many crashes');
    expect(renderAction('instance.faulted', 'vi')).toContain('quá nhiều lần treo');
    expect(renderAction('instance.update-image')).toContain('0.1.0 → ghcr.io/x/palworld:0.2.0');
    expect(renderAction('instance.update-image', 'vi')).toContain('cập nhật image');
    expect(renderAction('instance.update-available')).toContain('100');
    expect(renderAction('instance.update-available')).toContain('101');
    expect(renderAction('instance.update-failed')).toContain('100');
    expect(renderAction('instance.update-failed')).toContain('101');
    expect(renderAction('job.failed')).toContain('Install');
    expect(renderAction('secret.revealed')).toContain('serverPassword');
    expect(renderAction('mcp.call')).toContain('list_instances');
    expect(renderAction('operator.login-failed')).toContain('operator');
  });

  it('handles the no-purge delete and refusing fault shapes', () => {
    const keep = render('en', {
      action: 'instance.deleted',
      actor: 'operator',
      instanceId: 'palworld-main',
      details: { purge: false },
    });
    expect(keep).not.toContain('its data');
    expect(keep).not.toMatch(/\{[^}]+\}/);

    const refusing = render('vi', {
      action: 'instance.faulted',
      actor: 'system',
      instanceId: 'palworld-main',
      details: { reason: 'refusing', message: 'refusing to touch a foreign container' },
      result: 'failed',
    });
    expect(refusing).toContain('môi trường chạy từ chối container');
    expect(refusing).not.toMatch(/\{[^}]+\}/);

    const rollback = (language: Language) =>
      render(language, {
        action: 'instance.faulted',
        actor: 'system',
        instanceId: 'palworld-main',
        details: { reason: 'rollback-failed', message: 'disk full' },
        result: 'failed',
      });
    expect(rollback('en')).toContain('the rollback failed too');
    expect(rollback('vi')).toContain('quay lại bản cũ cũng lỗi');
  });

  it('falls back to the raw action for an unknown action', () => {
    const unknown = render('en', {
      action: 'future.thing-happened',
      actor: 'operator',
      instanceId: 'palworld-main',
      details: { value: 1 },
    });
    expect(activityActionKey('future.thing-happened')).toBeUndefined();
    expect(unknown).toBe('future.thing-happened');
  });

  it('maps actors and keeps unknown actors raw', () => {
    const tEn = createTranslator('en');
    const tVi = createTranslator('vi');
    expect(actorText(tEn, 'operator')).toBe(tEn('activity.actor.operator'));
    expect(actorText(tEn, 'system')).toBe(tEn('activity.actor.system'));
    expect(actorText(tEn, 'scheduler')).toBe(tEn('activity.actor.scheduler'));
    expect(actorText(tEn, 'token:agent')).toBe('Token agent');
    expect(actorText(tVi, 'token:agent')).toBe('Mã truy cập agent');
    expect(actorText(tEn, 'something-else')).toBe('something-else');
  });
});
