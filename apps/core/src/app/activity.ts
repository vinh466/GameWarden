import type { ActivityRow } from '@gamewarden/contracts';

import { redact } from '../shared/redact.ts';
import type { EventBus } from './events.ts';
import type { ActivityEntry, ActivityFilter, ActivityStore, Clock } from './ports.ts';

export type ActivityListFilter = ActivityFilter & { before?: string };

export interface RecordActivity {
  actor: string;
  action: string;
  instanceId?: string;
  jobId?: string;
  result: 'ok' | 'failed';
  details?: Record<string, unknown>;
}

export function toActivityRow(entry: ActivityEntry): ActivityRow {
  return { ...entry, at: entry.at.toISOString() };
}

export class ActivityLog {
  private readonly store: ActivityStore;
  private readonly events: EventBus;
  private readonly clock: Clock;
  private readonly newId: () => string;

  constructor(deps: { store: ActivityStore; events: EventBus; clock: Clock; newId: () => string }) {
    this.store = deps.store;
    this.events = deps.events;
    this.clock = deps.clock;
    this.newId = deps.newId;
  }

  async record(input: RecordActivity): Promise<ActivityEntry> {
    const entry: ActivityEntry = {
      id: this.newId(),
      at: this.clock.now(),
      actor: input.actor,
      action: input.action,
      instanceId: input.instanceId ?? null,
      jobId: input.jobId ?? null,
      result: input.result,
      details: input.details === undefined ? null : redact(input.details),
    };
    await this.store.insert(entry);
    this.events.emit({ type: 'activity.created', data: toActivityRow(entry) });
    return entry;
  }

  async list(filter: ActivityListFilter = {}): Promise<ActivityEntry[]> {
    return this.store.list(filter);
  }
}
