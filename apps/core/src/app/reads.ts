import type {
  ActivityRow,
  AdapterDetail,
  AdapterManifest,
  AdapterSummary,
  InstanceDetail,
  InstanceSummary,
  JobLogData,
  JobSummary,
  SettingValue,
} from '@gamewarden/contracts';

import { toActivityRow } from './activity.ts';
import { activeJobOf, toSummary, type AppContext } from './context.ts';
import { AppError } from './errors.ts';
import { toJobSummary } from './jobs/types.ts';
import type { ActivityEntry, ActivityFilter, InstanceRecord, JobFilter } from './ports.ts';

export type AdapterCatalogSource = 'builtin' | 'local';

export interface AdapterCatalogEntry extends AdapterManifest {
  source: AdapterCatalogSource;
  file?: string;
}

export interface AdapterCatalogIssue {
  file: string;
  id: string;
  source: AdapterCatalogSource;
  declaredId?: string;
  issues: Array<{ path: string; message: string }>;
}

/** Structural type of `loadAdapters()`'s result; the app layer never imports infra. */
export interface AdapterCatalog {
  adapters: ReadonlyMap<string, AdapterCatalogEntry>;
  errors: AdapterCatalogIssue[];
}

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

function summaryOfAdapter(entry: AdapterCatalogEntry): AdapterSummary {
  return {
    id: entry.id,
    name: entry.name,
    supportLevel: entry.supportLevel,
    source: entry.source,
    valid: true,
    errors: [],
  };
}

function summaryOfIssue(issue: AdapterCatalogIssue): AdapterSummary {
  return {
    id: issue.id,
    name: issue.id,
    supportLevel: null,
    source: issue.source,
    valid: false,
    errors: issue.issues.map((entry) => ({ path: entry.path, message: entry.message })),
  };
}

export function listAdapters(catalog: AdapterCatalog): AdapterSummary[] {
  const valid = [...catalog.adapters.values()].map(summaryOfAdapter);
  const invalid = catalog.errors.map(summaryOfIssue);
  return [...valid, ...invalid].sort((a, b) => a.id.localeCompare(b.id) || Number(b.valid) - Number(a.valid));
}

export function getAdapter(catalog: AdapterCatalog, id: string): AdapterDetail {
  const entry = catalog.adapters.get(id);
  if (entry) {
    const manifest = { ...entry } as Record<string, unknown>;
    delete manifest.source;
    delete manifest.file;
    return { ...summaryOfAdapter(entry), manifest: manifest as unknown as AdapterManifest };
  }
  const issue = catalog.errors.find((candidate) => candidate.id === id);
  if (issue) {
    return { ...summaryOfIssue(issue), manifest: null };
  }
  throw new AppError('not-found', `No adapter "${id}"`);
}

export async function summaryOf(ctx: AppContext, instance: InstanceRecord): Promise<InstanceSummary> {
  const active = await activeJobOf(ctx, instance.id);
  return toSummary(ctx, instance, active);
}

export async function listInstances(ctx: AppContext): Promise<InstanceSummary[]> {
  const instances = await ctx.instances.list();
  const summaries: InstanceSummary[] = [];
  for (const instance of instances) summaries.push(await summaryOf(ctx, instance));
  return summaries;
}

export async function getInstance(ctx: AppContext, id: string): Promise<InstanceDetail> {
  const instance = await ctx.instances.get(id);
  if (!instance) throw new AppError('not-found', `No instance "${id}"`);
  const summary = await summaryOf(ctx, instance);
  const adapter = ctx.adapters.get(instance.adapterId);
  const stored = await ctx.secrets.list(instance.id);
  const secretKeys: Array<{ key: string; env: string | null }> = [];
  const seen = new Set<string>();
  for (const secret of adapter?.secrets ?? []) {
    if (Object.hasOwn(stored, secret.key)) {
      secretKeys.push({ key: secret.key, env: secret.env });
      seen.add(secret.key);
    }
  }
  for (const key of Object.keys(stored).sort()) {
    if (!seen.has(key)) secretKeys.push({ key, env: null });
  }
  const memoryLimit =
    instance.memoryLimit ?? adapter?.resources?.memoryLimit ?? (ctx.settings.defaultMemoryLimit || null);
  return {
    ...summary,
    settings: instance.settings as Record<string, SettingValue>,
    secretKeys,
    crash: {
      count: instance.crashCount,
      nextRestartAt: iso(instance.nextRestartAt),
      lastExitCode: instance.lastExitCode,
      lastExitAt: iso(instance.lastExitAt),
    },
    faultedReason: instance.faultedReason,
    installedAt: iso(instance.installedAt),
    buildId: instance.buildId,
    memoryLimit,
    imageUpdateAvailable: false,
    console: { stdin: adapter?.console.stdin ?? false },
  };
}

export async function listJobs(ctx: AppContext, filter: JobFilter = {}): Promise<JobSummary[]> {
  return (await ctx.jobs.list(filter)).map(toJobSummary);
}

export async function getJob(ctx: AppContext, id: string): Promise<{ job: JobSummary; log: JobLogData[] }> {
  const job = await ctx.jobs.get(id);
  if (!job) throw new AppError('not-found', `No job "${id}"`);
  return {
    job: toJobSummary(job),
    log: job.log.map((entry) => ({
      jobId: entry.jobId,
      seq: entry.seq,
      at: entry.at.toISOString(),
      line: entry.line,
    })),
  };
}

export async function listActivity(ctx: AppContext, filter: ActivityFilter = {}): Promise<ActivityRow[]> {
  const entries: ActivityEntry[] = await ctx.activity.list(filter);
  return entries.map(toActivityRow);
}
