import type { AdapterManifest, InstanceSummary } from '@gamewarden/contracts';

import type { ConvergeAction } from '../domain/converge.ts';
import { deriveState } from '../domain/state.ts';
import { registerSecret } from '../shared/redact.ts';
import type { ActivityLog } from './activity.ts';
import { AppError } from './errors.ts';
import type { EventBus } from './events.ts';
import type { JobRunner } from './jobs/runner.ts';
import type { JobStep, RunOptions } from './jobs/types.ts';
import type { InstanceQueues } from './queue.ts';
import type {
  Clock,
  HostPortProbe,
  InstancePatch,
  InstanceRecord,
  InstanceStore,
  JobRecord,
  JobStore,
  Logger,
  NodeRuntime,
  ScheduleStore,
  SecretStore,
} from './ports.ts';
import type { JobKind } from '../domain/types.ts';
import type { Scheduler } from './scheduler.ts';
import { abortable } from './wait-healthy.ts';

export interface AppSettings {
  gameBind: string;
  /** `GW_DEFAULT_MEMORY_LIMIT`; empty means none. */
  defaultMemoryLimit: string;
  /** `GW_AUTO_STOP_HOURS`; 0 or missing means off. */
  autoStopHours?: number;
  /** `GW_PUBLIC_HOST`; empty means the connect address is unknown. */
  publicHost: string;
  /** `GW_TIME_ZONE`; the default time zone for new schedules (UTC when omitted in tests). */
  timeZone?: string;
}

export interface AppDeps {
  settings: AppSettings;
  adapters: ReadonlyMap<string, AdapterManifest>;
  instances: InstanceStore;
  secrets: SecretStore;
  jobs: JobStore;
  schedules: ScheduleStore;
  runtime: NodeRuntime;
  runner: JobRunner;
  queues: InstanceQueues;
  events: EventBus;
  activity: ActivityLog;
  clock: Clock;
  newId: () => string;
  generateSecret: (length: number) => string;
  probe: HostPortProbe;
  /** Core's start time: exits before it are never counted as crashes (lifecycle §4, P9). */
  coreStartedAt: Date;
  logger?: Logger;
  /** Told every plan the converge executor made (the reconciler keeps `lastPlan` from it). */
  onPlan?: (instanceId: string, action: ConvergeAction, at: Date) => void;
  /** Tests only: shorten the restart announcement window (default 10 minutes). */
  announceWindowMs?: number;
}

export interface AppContext extends AppDeps {
  /** One pending `wait` timer per instance (lifecycle §6); a newer one replaces it. */
  timers: Map<string, () => void>;
  /** Instances whose `instance.recovered` was already written in this Core run. */
  recovered: Set<string>;
  /** Set once by createCore so install success can re-arm the scheduler timer. */
  scheduler?: Scheduler;
}

export function createContext(deps: AppDeps): AppContext {
  return { ...deps, timers: new Map(), recovered: new Set() };
}

export function requireAdapter(ctx: AppContext, adapterId: string): AdapterManifest {
  const adapter = ctx.adapters.get(adapterId);
  if (!adapter)
    throw new AppError('invalid', `Unknown adapter "${adapterId}"`, {
      issues: [{ path: 'adapterId', message: 'unknown adapter' }],
    });
  return adapter;
}

// ---- secrets ----

/** Reads an instance's secrets and registers each value for redaction. */
export async function loadSecrets(ctx: AppContext, instanceId: string): Promise<Record<string, string>> {
  const secrets = await ctx.secrets.list(instanceId);
  for (const value of Object.values(secrets)) registerSecret(value);
  return secrets;
}

/** Core start: every stored secret goes to the redaction registry (REQ-QUAL-005). */
export async function registerStoredSecrets(ctx: AppContext): Promise<void> {
  for (const instance of await ctx.instances.list()) await loadSecrets(ctx, instance.id);
}

// ---- runtime errors ----

/** A runtime "refusing: …" error (a foreign container or volume) becomes `AppError('refusing')`. */
export async function guarded<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('refusing')) throw new AppError('refusing', error.message);
    throw error;
  }
}

/** A runtime call that surfaces ownership refusals and gives up when the job's signal aborts. */
export function runtimeCall<T>(signal: AbortSignal, promise: Promise<T>): Promise<T> {
  return abortable(guarded(promise), signal);
}

/** Refusals are never retried (lifecycle §7, ADR-0007). */
export function isRetryable(error: unknown): boolean {
  return !(error instanceof AppError && error.code === 'refusing');
}

// ---- state ----

export async function activeJobOf(ctx: AppContext, instanceId: string): Promise<JobRecord | undefined> {
  const unfinished = await ctx.jobs.list({ instanceId, state: ['queued', 'running'] });
  const running = unfinished.find((job) => job.state === 'running');
  // `list` is newest first: the last queued job is the oldest.
  return running ?? unfinished.at(-1);
}

export function toSummary(ctx: AppContext, instance: InstanceRecord, active: JobRecord | undefined): InstanceSummary {
  const gamePort = instance.ports[0];
  return {
    id: instance.id,
    name: instance.name,
    adapterId: instance.adapterId,
    adapterName: ctx.adapters.get(instance.adapterId)?.name ?? instance.adapterId,
    state: instance.state,
    desired: instance.desired,
    flags: instance.flags,
    activeJob: active ? { id: active.id, kind: active.kind, step: active.step, progress: active.progress } : null,
    ports: instance.ports,
    connectAddress: ctx.settings.publicHost !== '' && gamePort ? `${ctx.settings.publicHost}:${gamePort.host}` : null,
    image: instance.imageRef,
    updatedAt: instance.updatedAt.toISOString(),
  };
}

export async function emitInstance(ctx: AppContext, instance: InstanceRecord): Promise<void> {
  const active = await activeJobOf(ctx, instance.id);
  ctx.events.emit({ type: 'instance.updated', data: toSummary(ctx, instance, active) });
}

/**
 * Derives the state from the row, the active job and the container, stores it with `flags` and `runningSince`, and
 * emits `instance.updated` when the state or flags changed. Returns the fresh row (undefined once deleted).
 */
export async function refreshInstance(ctx: AppContext, instanceId: string): Promise<InstanceRecord | undefined> {
  const instance = await ctx.instances.get(instanceId);
  if (!instance) return undefined;
  const [containers, active] = await Promise.all([ctx.runtime.list(), activeJobOf(ctx, instanceId)]);
  const container = containers.find((entry) => entry.instanceId === instanceId)?.info ?? null;
  const derived = deriveState({
    installed: instance.installedAt !== null,
    faulted: instance.faultedReason !== null,
    activeJob: active ? { kind: active.kind, step: active.step ?? '' } : null,
    container,
  });
  const patch: InstancePatch = {};
  const changed = derived.state !== instance.state || JSON.stringify(derived.flags) !== JSON.stringify(instance.flags);
  if (derived.state !== instance.state) patch.state = derived.state;
  if (JSON.stringify(derived.flags) !== JSON.stringify(instance.flags)) patch.flags = derived.flags;
  if (derived.state === 'running' && instance.runningSince === null) patch.runningSince = ctx.clock.now();
  if (derived.state !== 'running' && instance.runningSince !== null) patch.runningSince = null;
  if (Object.keys(patch).length === 0) return instance;
  const updated = (await ctx.instances.update(instanceId, patch)) ?? instance;
  if (changed) ctx.events.emit({ type: 'instance.updated', data: toSummary(ctx, updated, active) });
  return updated;
}

// ---- jobs ----

export interface JobPlan {
  steps: JobStep[];
  opts?: RunOptions;
  /** Runs after the job ended in any state (also when it was cancelled while queued). */
  done?: (job: JobRecord) => Promise<void>;
}

async function execute(ctx: AppContext, job: JobRecord, plan: JobPlan): Promise<JobRecord> {
  if (job.instanceId !== null) await refreshInstance(ctx, job.instanceId);
  let result = job;
  try {
    result = await ctx.runner.runJob(job, plan.steps, plan.opts);
  } finally {
    await plan.done?.(result);
    if (job.instanceId !== null) await refreshInstance(ctx, job.instanceId);
  }
  return result;
}

/** Creates the job row and puts the job in the instance's queue. */
export async function queueJob(
  ctx: AppContext,
  instanceId: string,
  kind: JobKind,
  actor: string,
  plan: JobPlan,
): Promise<JobRecord> {
  const job = await ctx.runner.createJob({ instanceId, kind, actor });
  ctx.queues.enqueueJob(instanceId, {
    jobId: job.id,
    kind,
    run: async () => {
      await execute(ctx, job, plan);
    },
  });
  await refreshInstance(ctx, instanceId);
  return job;
}

/** Runs a job inside the item that is running now (the `converge` handler); resolves when it ended. */
export async function runJobNow(
  ctx: AppContext,
  instanceId: string,
  kind: JobKind,
  actor: string,
  plan: JobPlan,
): Promise<JobRecord> {
  const job = await ctx.runner.createJob({ instanceId, kind, actor });
  return await execute(ctx, job, plan);
}

/** Wraps a step so the stored state follows the job's step (for example `restart` in its `stop` step is `stopping`). */
export function tracked(ctx: AppContext, instanceId: string, step: JobStep): JobStep {
  return {
    name: step.name,
    run: async (stepCtx) => {
      await refreshInstance(ctx, instanceId);
      await step.run(stepCtx);
      await refreshInstance(ctx, instanceId);
    },
  };
}
