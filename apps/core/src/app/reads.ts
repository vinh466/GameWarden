import type {
  ActivityRow,
  AdapterDetail,
  AdapterManifest,
  AdapterSummary,
  DebugConfigResponse,
  DebugConvergeAction,
  DebugCoreConfig,
  DebugDoctorResponse,
  DebugLogLevel,
  DebugLogsQuery,
  DebugLogsResponse,
  DebugQueuesResponse,
  DebugReconcileResponse,
  DebugRuntimeResponse,
  InstanceDetail,
  InstanceSummary,
  JobLogData,
  JobSummary,
  SettingValue,
} from '@gamewarden/contracts';

import type { ConvergeAction } from '../domain/converge.ts';
import { redact } from '../shared/redact.ts';
import { toActivityRow } from './activity.ts';
import { activeJobOf, toSummary, type AppContext } from './context.ts';
import { AppError } from './errors.ts';
import { toJobSummary } from './jobs/types.ts';
import { imageRefOf } from './spec.ts';
import { imageUpdateStatus } from '../domain/image-version.ts';
import type { ActivityEntry, ActivityFilter, Doctor, InstanceRecord, JobFilter, LogRingReader } from './ports.ts';
import { autoStopAt, type Reconciler } from './reconciler.ts';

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

/** The newest finished `update-image` job's error, until a later one succeeds (REQ-LC-012). */
async function lastImageUpdateError(
  ctx: AppContext,
  instanceId: string,
): Promise<InstanceDetail['lastImageUpdateError']> {
  const finished = await ctx.jobs.list({ instanceId, kind: 'update-image', state: ['succeeded', 'failed'], limit: 1 });
  const job = finished[0];
  if (!job || job.state !== 'failed' || job.errorCode === null) return null;
  return { code: job.errorCode, message: job.errorMessage ?? '', at: iso(job.finishedAt) };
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
  const adapterImage = adapter ? imageRefOf(adapter) : null;
  const imageUpdate = adapterImage === null ? 'none' : imageUpdateStatus(instance.imageRef, adapterImage);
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
    autoStopAt: iso(autoStopAt(ctx.settings.autoStopHours, instance)),
    imageUpdateAvailable: imageUpdate === 'available',
    imageUpdate,
    adapterImage,
    lastImageUpdateError: await lastImageUpdateError(ctx, instance.id),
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

// ---- Introspection (M3-03) ----

const DEBUG_RUNTIME_TIMEOUT_MS = 5_000;
const DEBUG_RUNTIME_TIMEOUT_MESSAGE = 'Docker did not answer in 5 s';
const LOG_LEVEL_VALUES: Record<DebugLogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};

class DebugRuntimeTimeoutError extends Error {
  constructor() {
    super(DEBUG_RUNTIME_TIMEOUT_MESSAGE);
    this.name = 'DebugRuntimeTimeoutError';
  }
}

function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.length > 0 ? text : 'runtime unavailable';
}

/** Bounds a debug read's Docker call to 5 s on the Clock port (debug reads also run in tests). */
function withDebugRuntimeTimeout<T>(ctx: AppContext, promise: Promise<T>): Promise<T> {
  let cancel: () => void = () => undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    cancel = ctx.clock.setTimer(new Date(ctx.clock.now().getTime() + DEBUG_RUNTIME_TIMEOUT_MS), () => {
      reject(new DebugRuntimeTimeoutError());
    });
  });
  return Promise.race([promise, timeout]).finally(() => {
    cancel();
  });
}

function serializeAction(action: ConvergeAction): DebugConvergeAction {
  switch (action.kind) {
    case 'none':
      return { kind: 'none' };
    case 'start':
      return { kind: 'start', recreate: action.recreate };
    case 'stop':
      return { kind: 'stop' };
    case 'wait':
      return { kind: 'wait', until: action.until.toISOString() };
    case 'crash':
      return { kind: 'crash', exitCode: action.exitCode, finishedAt: action.finishedAt.toISOString() };
    case 'readiness-timeout':
      return { kind: 'readiness-timeout' };
    case 'reset-crashes':
      return { kind: 'reset-crashes' };
  }
}

export async function debugReconcile(ctx: AppContext, reconciler: Reconciler): Promise<DebugReconcileResponse> {
  const instances = await ctx.instances.list();
  let containers: Awaited<ReturnType<AppContext['runtime']['list']>> | null = null;
  let runtimeError: string | null = null;
  try {
    containers = await withDebugRuntimeTimeout(ctx, ctx.runtime.list());
  } catch (error) {
    runtimeError = redact(errorText(error));
  }
  return instances.map((instance) => {
    const info = containers?.find((entry) => entry.instanceId === instance.id)?.info ?? null;
    const plan = reconciler.lastPlan(instance.id);
    return {
      id: instance.id,
      desired: instance.desired,
      state: instance.state,
      flags: instance.flags,
      container: info
        ? {
            status: info.status,
            health: info.health,
            startedAt: iso(info.startedAt),
            finishedAt: iso(info.finishedAt),
            exitCode: info.exitCode,
          }
        : null,
      crash: {
        count: instance.crashCount,
        nextRestartAt: iso(instance.nextRestartAt),
        lastExitCode: instance.lastExitCode,
        lastExitAt: iso(instance.lastExitAt),
      },
      lastPlan: plan ? { action: serializeAction(plan.action), at: plan.at.toISOString() } : null,
      nextRestartAt: iso(instance.nextRestartAt),
      ...(runtimeError === null ? {} : { runtimeError }),
    };
  });
}

export function debugQueues(ctx: AppContext): DebugQueuesResponse {
  return ctx.queues.snapshot();
}

export async function debugRuntimeInspect(ctx: AppContext, id: string): Promise<DebugRuntimeResponse> {
  const instance = await ctx.instances.get(id);
  if (!instance) throw new AppError('not-found', `No instance "${id}"`);
  let inspect: Record<string, unknown> | null;
  try {
    inspect = await withDebugRuntimeTimeout(ctx, ctx.runtime.inspect(id));
  } catch (error) {
    throw new AppError('runtime-unavailable', redact(errorText(error)));
  }
  if (inspect === null) throw new AppError('not-found', `No container for instance "${id}"`);
  return inspect;
}

export function debugConfig(config: DebugCoreConfig, catalog: AdapterCatalog): DebugConfigResponse {
  return { config: { ...config }, adapters: listAdapters(catalog) };
}

export async function debugDoctor(doctor: Doctor): Promise<DebugDoctorResponse> {
  return await doctor.run();
}

export function debugLogs(logRing: LogRingReader, query: DebugLogsQuery): DebugLogsResponse {
  const entries = logRing.query({
    ...(query.instanceId === undefined ? {} : { instanceId: query.instanceId }),
    ...(query.jobId === undefined ? {} : { jobId: query.jobId }),
  });
  const minimum = query.level === undefined ? undefined : LOG_LEVEL_VALUES[query.level];
  const filtered =
    minimum === undefined
      ? entries
      : entries.filter((entry) => typeof entry.level === 'number' && entry.level >= minimum);
  return filtered.slice(Math.max(0, filtered.length - query.limit));
}
