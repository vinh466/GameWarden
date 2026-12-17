// In-memory JobStore and ActivityStore for app-level tests.
import type {
  ActivityEntry,
  ActivityStore,
  JobFilter,
  JobLogEntry,
  JobPatch,
  JobRecord,
  JobStore,
  JobWithLog,
} from '../src/app/ports.ts';

export class MemoryJobStore implements JobStore {
  readonly jobs = new Map<string, JobRecord>();
  readonly logs = new Map<string, JobLogEntry[]>();

  insert(job: JobRecord): Promise<void> {
    this.jobs.set(job.id, { ...job });
    return Promise.resolve();
  }

  update(id: string, patch: JobPatch): Promise<JobRecord | undefined> {
    const current = this.jobs.get(id);
    if (!current) return Promise.resolve(undefined);
    const next = { ...current };
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) (next as Record<string, unknown>)[key] = value;
    }
    this.jobs.set(id, next);
    return Promise.resolve({ ...next });
  }

  appendLog(entry: JobLogEntry): Promise<void> {
    const list = this.logs.get(entry.jobId) ?? [];
    list.push(entry);
    this.logs.set(entry.jobId, list);
    return Promise.resolve();
  }

  get(id: string): Promise<JobWithLog | undefined> {
    const job = this.jobs.get(id);
    return Promise.resolve(job ? { ...job, log: [...(this.logs.get(id) ?? [])] } : undefined);
  }

  list(filter: JobFilter = {}): Promise<JobRecord[]> {
    const states = filter.state === undefined ? undefined : [filter.state].flat();
    const rows = [...this.jobs.values()].filter(
      (job) =>
        (filter.instanceId === undefined || job.instanceId === filter.instanceId) &&
        (states === undefined || states.includes(job.state)) &&
        (filter.kind === undefined || job.kind === filter.kind),
    );
    return Promise.resolve(rows.slice(0, filter.limit));
  }

  listUnfinished(): Promise<JobRecord[]> {
    return this.list({ state: ['queued', 'running'] });
  }
}

export class MemoryActivityStore implements ActivityStore {
  readonly entries: ActivityEntry[] = [];

  insert(entry: ActivityEntry): Promise<void> {
    this.entries.push(entry);
    return Promise.resolve();
  }

  list(): Promise<ActivityEntry[]> {
    return Promise.resolve([...this.entries].reverse());
  }
}
