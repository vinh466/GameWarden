import type { AdapterManifest } from '@gamewarden/contracts';

import { planConverge } from '../domain/converge.ts';
import { onCrash, resetCrashes } from '../domain/crash.ts';
import { specHash } from '../domain/spec-hash.ts';
import type { ContainerInfo, CrashRecord } from '../domain/types.ts';
import { loadSecrets, refreshInstance, runJobNow, type AppContext } from './context.ts';
import type { InstancePatch, InstanceRecord, JobRecord } from './ports.ts';
import { startPlan } from './jobs/start.ts';
import { stopPlan } from './jobs/stop.ts';
import { buildSpec } from './spec.ts';

const SYSTEM = 'system';

export function toCrashRecord(instance: InstanceRecord): CrashRecord {
  return {
    count: instance.crashCount,
    windowStart: instance.crashWindowStart,
    nextRestartAt: instance.nextRestartAt,
    lastExitAt: instance.lastExitAt,
    runningSince: instance.runningSince,
  };
}

/** Gives the queue its `converge` handler (lifecycle §6). */
export function attachConverge(ctx: AppContext): void {
  ctx.queues.setConvergeHandler((instanceId) => converge(ctx, instanceId));
}

/** Sets the per-instance timer that queues a `converge` at `at`; a newer timer replaces the old one. */
export function scheduleConverge(ctx: AppContext, instanceId: string, at: Date): void {
  if (ctx.queues.closed) return;
  ctx.timers.get(instanceId)?.();
  const cancel = ctx.clock.setTimer(at, () => {
    ctx.timers.delete(instanceId);
    ctx.queues.enqueueConverge(instanceId);
  });
  ctx.timers.set(instanceId, cancel);
}

export function cancelConvergeTimer(ctx: AppContext, instanceId: string): void {
  ctx.timers.get(instanceId)?.();
  ctx.timers.delete(instanceId);
}

async function containerOf(ctx: AppContext, instanceId: string): Promise<ContainerInfo | null> {
  const all = await ctx.runtime.list();
  return all.find((entry) => entry.instanceId === instanceId)?.info ?? null;
}

/**
 * The handler of one `converge` item: reads the desired state now (not when it was queued, REQ-LC-006), plans, and
 * executes the action. It always ends by storing the state.
 */
export async function converge(ctx: AppContext, instanceId: string): Promise<void> {
  try {
    await convergeOnce(ctx, instanceId);
  } finally {
    await refreshInstance(ctx, instanceId);
  }
}

async function convergeOnce(ctx: AppContext, instanceId: string): Promise<void> {
  const stored = await ctx.instances.get(instanceId);
  if (!stored) return;
  const adapter = ctx.adapters.get(stored.adapterId);
  if (!adapter) {
    ctx.logger?.warn({ instanceId, adapterId: stored.adapterId }, 'converge skipped: the adapter is not loaded');
    return;
  }
  const instance = (await refreshInstance(ctx, instanceId)) ?? stored;
  const container = await containerOf(ctx, instanceId);
  const spec = buildSpec(instance, adapter, await loadSecrets(ctx, instanceId), ctx.settings);
  const action = planConverge({
    desired: instance.desired,
    state: instance.state,
    container,
    crash: toCrashRecord(instance),
    now: ctx.clock.now(),
    coreStartedAt: ctx.coreStartedAt,
    readinessTimeoutSec: adapter.readiness.timeoutSeconds,
    specHash: specHash(spec),
  });

  ctx.onPlan?.(instanceId, action, ctx.clock.now());
  // Shutdown never acts on a game: the plan is recorded, the action skipped (REQ-LC-008).
  if (ctx.queues.closed) return;

  switch (action.kind) {
    case 'none':
      return;
    case 'start': {
      const recovering = isRecovery(ctx, instance, container);
      const job = await runJobNow(ctx, instanceId, 'start', SYSTEM, startPlan(ctx, instanceId, adapter));
      if (recovering && job.state === 'succeeded') await recordRecovered(ctx, instanceId, container);
      if (job.state === 'failed') await onStartFailed(ctx, instance, adapter, job);
      return;
    }
    case 'stop':
      await runJobNow(ctx, instanceId, 'stop', SYSTEM, stopPlan(ctx, instanceId, adapter));
      return;
    case 'wait':
      scheduleConverge(ctx, instanceId, action.until);
      return;
    case 'crash':
      await countCrash(ctx, instance, { exitCode: action.exitCode, finishedAt: action.finishedAt, cause: 'exit' });
      return;
    case 'readiness-timeout':
      await onReadinessTimeout(ctx, instance, adapter);
      return;
    case 'reset-crashes':
      await storeCrashRecord(ctx, instanceId, resetCrashes(toCrashRecord(instance)));
      return;
  }
}

/**
 * A P11 start of a container that exited before this Core run and that Core had not seen exit: a host or Core
 * restart took the game down (REQ-LC-009).
 */
function isRecovery(ctx: AppContext, instance: InstanceRecord, container: ContainerInfo | null): boolean {
  if (ctx.recovered.has(instance.id) || container?.finishedAt == null) return false;
  if (container.status !== 'exited' && container.status !== 'dead') return false;
  const finished = container.finishedAt.getTime();
  return (
    finished < ctx.coreStartedAt.getTime() && (instance.lastExitAt === null || finished > instance.lastExitAt.getTime())
  );
}

async function recordRecovered(ctx: AppContext, instanceId: string, container: ContainerInfo | null): Promise<void> {
  ctx.recovered.add(instanceId);
  await ctx.activity.record({
    actor: SYSTEM,
    action: 'instance.recovered',
    instanceId,
    result: 'ok',
    details: { exitCode: container?.exitCode ?? null, finishedAt: container?.finishedAt?.toISOString() ?? null },
  });
}

function crashPatch(record: CrashRecord): InstancePatch {
  return {
    crashCount: record.count,
    crashWindowStart: record.windowStart,
    nextRestartAt: record.nextRestartAt,
    runningSince: record.runningSince,
  };
}

async function storeCrashRecord(ctx: AppContext, instanceId: string, record: CrashRecord): Promise<void> {
  await ctx.instances.update(instanceId, crashPatch(record));
}

interface CrashInput {
  exitCode: number | null;
  /** null when the container never ran: nothing to acknowledge. */
  finishedAt: Date | null;
  cause: 'exit' | 'readiness-timeout' | 'start-failed';
}

/** Applies the crash policy (lifecycle §3) and stores the result; the exit is acknowledged from `finishedAt`. */
async function countCrash(ctx: AppContext, instance: InstanceRecord, input: CrashInput): Promise<void> {
  const now = ctx.clock.now();
  const { record, outcome } = onCrash(toCrashRecord(instance), now);
  const patch: InstancePatch = {
    ...crashPatch(record),
    ...(input.finishedAt === null ? {} : { lastExitAt: input.finishedAt, lastExitCode: input.exitCode }),
  };
  if (outcome.kind === 'fault') {
    patch.faultedReason = outcome.reason;
    patch.faultedAt = now;
  }
  await ctx.instances.update(instance.id, patch);
  if (outcome.kind === 'fault') {
    await ctx.activity.record({
      actor: SYSTEM,
      action: 'instance.faulted',
      instanceId: instance.id,
      result: 'failed',
      details: { reason: outcome.reason, cause: input.cause, exitCode: input.exitCode },
    });
    return;
  }
  await ctx.activity.record({
    actor: SYSTEM,
    action: 'instance.crashed',
    instanceId: instance.id,
    result: 'failed',
    details: {
      reason: input.cause,
      exitCode: input.exitCode,
      nextRestartAt: outcome.at.toISOString(),
    },
  });
  scheduleConverge(ctx, instance.id, outcome.at);
}

async function fault(ctx: AppContext, instanceId: string, reason: string, message: string): Promise<void> {
  await ctx.instances.update(instanceId, { faultedReason: reason, faultedAt: ctx.clock.now() });
  await ctx.activity.record({
    actor: SYSTEM,
    action: 'instance.faulted',
    instanceId,
    result: 'failed',
    details: { reason, message },
  });
}

/** The Operator stopped the instance while it was starting: stop and acknowledge, count nothing. */
async function stopInstead(ctx: AppContext, instance: InstanceRecord, adapter: AdapterManifest): Promise<void> {
  await runJobNow(ctx, instance.id, 'stop', SYSTEM, stopPlan(ctx, instance.id, adapter));
}

/** Stops a container that never became healthy, then counts a crash (lifecycle §4, P7). */
async function onReadinessTimeout(ctx: AppContext, instance: InstanceRecord, adapter: AdapterManifest): Promise<void> {
  if (instance.desired === 'stopped') {
    await stopInstead(ctx, instance, adapter);
    return;
  }
  await runJobNow(ctx, instance.id, 'stop', SYSTEM, stopPlan(ctx, instance.id, adapter));
  const after = await containerOf(ctx, instance.id);
  const current = (await ctx.instances.get(instance.id)) ?? instance;
  await countCrash(ctx, current, {
    exitCode: after?.exitCode ?? null,
    finishedAt: after?.finishedAt ?? null,
    cause: 'readiness-timeout',
  });
}

/**
 * A failed `start` job. A container that exited or is still starting is handled by the next plan (P9, P7); a
 * refusal faults the instance (never retried); a start that never got a container running counts as a crash, so
 * the back-off and the crash limit stop a tight restart loop.
 */
async function onStartFailed(
  ctx: AppContext,
  instance: InstanceRecord,
  adapter: AdapterManifest,
  job: JobRecord,
): Promise<void> {
  const instanceId = instance.id;
  const current = await ctx.instances.get(instanceId);
  if (!current) return;
  if (job.errorCode === 'refusing') {
    await fault(ctx, instanceId, 'refusing', job.errorMessage ?? 'refusing');
    return;
  }
  if (current.desired === 'stopped') {
    await stopInstead(ctx, current, adapter);
    return;
  }
  if (job.errorCode === 'readiness-timeout') {
    await onReadinessTimeout(ctx, current, adapter);
    return;
  }
  const container = await containerOf(ctx, instanceId);
  const exitedNew =
    container?.finishedAt != null &&
    (container.status === 'exited' || container.status === 'dead') &&
    (current.lastExitAt === null || container.finishedAt.getTime() > current.lastExitAt.getTime());
  const active = container?.status === 'running' || container?.status === 'restarting';
  if (exitedNew || active) {
    ctx.queues.enqueueConverge(instanceId);
    return;
  }
  await countCrash(ctx, current, { exitCode: null, finishedAt: null, cause: 'start-failed' });
}
