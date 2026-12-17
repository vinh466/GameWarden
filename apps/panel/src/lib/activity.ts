import type { ActivityRow } from '@gamewarden/contracts';

import { en } from '../i18n/en.ts';
import { errorKey, type Language, type TFunction, type TranslationKey } from '../i18n/index.ts';
import { jobKindKey, type JobKind } from './actions.ts';
import { EMPTY_VALUE, faultedReasonText, formatTimestamp } from './instance.ts';

export interface ActivityTextContext {
  language: Language;
  instanceName?: string | null;
}

const JOB_KINDS: readonly string[] = ['install', 'start', 'stop', 'restart', 'delete', 'update-image', 'update-check'];

export function activityActionKey(action: string): TranslationKey | undefined {
  const key = `activity.${action}`;
  return key in en ? (key as TranslationKey) : undefined;
}

export function actorText(t: TFunction, actor: string): string {
  switch (actor) {
    case 'operator':
      return t('activity.actor.operator');
    case 'system':
      return t('activity.actor.system');
    case 'scheduler':
      return t('activity.actor.scheduler');
    default:
      if (actor.startsWith('token:') && actor.length > 'token:'.length) {
        return t('activity.actor.token', { name: actor.slice('token:'.length) });
      }
      return actor;
  }
}

function text(value: unknown, fallback: string = EMPTY_VALUE): string {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function listText(value: unknown): string {
  if (!Array.isArray(value)) return EMPTY_VALUE;
  const items = value.map((entry) => text(entry, '')).filter((entry) => entry.length > 0);
  return items.length > 0 ? items.join(', ') : EMPTY_VALUE;
}

function firstText(details: Record<string, unknown> | null, keys: readonly string[]): string {
  for (const key of keys) {
    const value = text(details?.[key], '');
    if (value.length > 0) return value;
  }
  return EMPTY_VALUE;
}

function exitCodeText(value: unknown, t: TFunction): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return t('activity.noExitCode');
}

function crashReasonText(t: TFunction, reason: string): string {
  const key = `activity.crashReason.${reason}`;
  return key in en ? t(key as TranslationKey) : reason;
}

function kindText(t: TFunction, value: unknown): string {
  if (typeof value === 'string' && JOB_KINDS.includes(value)) {
    return t(jobKindKey(value as JobKind));
  }
  return text(value);
}

function errorFromDetails(t: TFunction, details: Record<string, unknown> | null): string {
  const code = text(details?.errorCode, '');
  if (code.length > 0) {
    const key = errorKey(code);
    if (key !== undefined) return t(key);
  }
  const message = text(details?.message, '');
  if (message.length > 0) return message;
  return code.length > 0 ? code : EMPTY_VALUE;
}

function timestampText(t: TFunction, value: unknown, language: Language): string {
  if (typeof value !== 'string' || value.length === 0) return EMPTY_VALUE;
  return formatTimestamp(value, language);
}

/** The localized sentence for one activity row; unknown actions fall back to the raw action text. */
export function activityText(t: TFunction, row: ActivityRow, context: ActivityTextContext): string {
  const key = activityActionKey(row.action);
  if (key === undefined) return row.action;

  const details = row.details;
  const language = context.language;
  const instance = text(context.instanceName ?? row.instanceId);

  switch (row.action) {
    case 'instance.created':
      return t('activity.instance.created', {
        instance,
        adapter: text(details?.adapterId),
        ports: listText(details?.ports),
      });
    case 'instance.deleted':
      return t('activity.instance.deleted', {
        instance,
        mode: details?.purge === true ? t('activity.instance.deleted.purge') : '',
      });
    case 'instance.updated':
      return t('activity.instance.updated', { instance, changed: listText(details?.changed) });
    case 'instance.start':
    case 'instance.stop':
    case 'instance.restart':
    case 'instance.install':
      return t(key, { instance });
    case 'instance.update-image':
      return t('activity.instance.update-image', { instance, from: text(details?.from), to: text(details?.to) });
    case 'instance.crashed':
      return t('activity.instance.crashed', {
        instance,
        reason: crashReasonText(t, text(details?.reason)),
        exitCode: exitCodeText(details?.exitCode, t),
        nextRestart: timestampText(t, details?.nextRestartAt, language),
      });
    case 'instance.faulted':
      return t('activity.instance.faulted', {
        instance,
        reason: faultedReasonText(t, text(details?.reason)),
      });
    case 'instance.recovered':
      return t('activity.instance.recovered', {
        instance,
        exitCode: exitCodeText(details?.exitCode, t),
      });
    case 'instance.update-available':
    case 'instance.update-failed':
      return t(key, {
        instance,
        installed: firstText(details, ['installedBuildId', 'installed', 'currentBuildId', 'current']),
        available: firstText(details, ['availableBuildId', 'available', 'latestBuildId', 'latest']),
      });
    case 'instance.auto-stopped':
      return t('activity.instance.auto-stopped', { instance });
    case 'job.failed':
      return t('activity.job.failed', {
        instance,
        kind: kindText(t, details?.kind),
        error: errorFromDetails(t, details),
      });
    case 'secret.revealed':
      return t('activity.secret.revealed', { instance, key: text(details?.key) });
    case 'instance.console':
      return t('activity.instance.console', { instance, line: text(details?.line) });
    case 'token.created':
      return t('activity.token.created', {
        name: text(details?.name),
        scope: text(details?.scope, 'read'),
      });
    case 'token.revoked':
      return t('activity.token.revoked', { name: text(details?.name) });
    case 'operator.login':
      return t('activity.operator.login', { client: text(details?.client) });
    case 'operator.login-failed':
      return t('activity.operator.login-failed', {
        username: text(details?.username),
        client: text(details?.client),
      });
    case 'mcp.call':
      return t('activity.mcp.call', { tool: text(details?.tool) });
    default:
      return t(key, { instance });
  }
}
