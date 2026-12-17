import type { AdapterManifest } from '@gamewarden/contracts';

import type { JobKind } from '../domain/types.ts';
import { registerSecret } from '../shared/redact.ts';
import { cancelConvergeTimer } from './converge.ts';
import { emitInstance, queueJob, refreshInstance, requireAdapter, type AppContext } from './context.ts';
import { AppError } from './errors.ts';
import { toJobSummary } from './jobs/types.ts';
import { installPlan } from './jobs/install.ts';
import { deletePlan } from './jobs/delete.ts';
import { restartPlan } from './jobs/restart.ts';
import { CANCELLABLE_STEPS, updateImagePlan } from './jobs/update-image.ts';
import type { InstancePatch, InstanceRecord, JobRecord } from './ports.ts';
import { assertPortsFree, publishedPorts, suggestPorts, toInstancePorts } from './ports-check.ts';
import { validateSettings } from './settings.ts';
import { imageUpdateStatus } from '../domain/image-version.ts';
import { imageRefOf } from './spec.ts';

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{2,31}$/;
const RESERVED_NAMES: readonly string[] = ['new'];
const MIN_SECRET_LENGTH = 8;
const MEMORY_PATTERN = /^\d+[mg]$/;
/** Exclusive jobs (lifecycle §5): while one is queued or running, most commands answer `409 busy`. */
const EXCLUSIVE: readonly JobKind[] = ['install', 'restart', 'update-image', 'delete'];

export interface CreateInput {
  name: string;
  adapterId: string;
  /** Host port by adapter port name; missing ones get the default or the next free port. */
  ports?: Record<string, number>;
  settings?: Record<string, unknown>;
  /** Secret values by key; missing ones are generated when the adapter says how. */
  secrets?: Record<string, string>;
  startAfterInstall?: boolean;
  memoryLimit?: string;
}

export interface UpdateInput {
  settings?: Record<string, unknown>;
  ports?: Record<string, number>;
  /** `null` falls back to the adapter's limit. */
  memoryLimit?: string | null;
}

export interface DeleteInput {
  purge: boolean;
  /** Required with `purge`: the instance's name. */
  confirmName?: string;
}

function invalid(path: string, message: string): AppError {
  return new AppError('invalid', `${path}: ${message}`, { issues: [{ path, message }] });
}

async function requireInstance(ctx: AppContext, id: string): Promise<InstanceRecord> {
  const instance = await ctx.instances.get(id);
  if (!instance) throw new AppError('not-found', `No instance "${id}"`);
  return instance;
}

function requireLoadedAdapter(ctx: AppContext, adapterId: string): AdapterManifest {
  const adapter = ctx.adapters.get(adapterId);
  if (!adapter) throw new AppError('adapter-missing', `adapter ${adapterId} is not loaded`);
  return adapter;
}

async function assertNotBusy(ctx: AppContext, instanceId: string): Promise<void> {
  const unfinished = await ctx.jobs.list({ instanceId, state: ['queued', 'running'] });
  const exclusive = unfinished.filter((job) => EXCLUSIVE.includes(job.kind));
  const job = exclusive.find((entry) => entry.state === 'running') ?? exclusive[0];
  if (job) {
    throw new AppError('busy', `The instance is busy with a ${job.kind} job`, { jobId: job.id, kind: job.kind });
  }
}

export function createCommands(ctx: AppContext) {
  const portDeps = {
    runtime: ctx.runtime,
    instances: ctx.instances,
    probe: ctx.probe,
    gameBind: ctx.settings.gameBind,
  };

  async function create(input: CreateInput, actor: string): Promise<{ instance: InstanceRecord; jobId: string }> {
    if (!NAME_PATTERN.test(input.name)) {
      throw invalid('name', 'must match ^[a-z0-9][a-z0-9-]{2,31}$');
    }
    if (RESERVED_NAMES.includes(input.name)) {
      throw invalid('name', `"${input.name}" is reserved`);
    }
    const adapter = requireAdapter(ctx, input.adapterId);
    if (await ctx.instances.get(input.name)) {
      throw new AppError('name-taken', `An instance named "${input.name}" already exists`);
    }
    // Resources of this Core id without a row (a lost database, a shared id): never mount or recreate them.
    const leftover = (await ctx.runtime.ownedResources()).find((resource) => resource.instanceId === input.name);
    if (leftover) {
      throw new AppError(
        'name-taken',
        `A ${leftover.kind} "${leftover.name}" of this Core already exists without an instance; remove it or pick another name`,
        { kind: leftover.kind, resource: leftover.name },
      );
    }
    const settings = validateSettings(adapter, input.settings);
    const secretKeys = new Set(adapter.secrets.map((secret) => secret.key));
    for (const [key, value] of Object.entries(input.secrets ?? {})) {
      if (!secretKeys.has(key)) throw invalid(`secrets.${key}`, 'unknown secret');
      // Shorter values are never redacted (shared/redact.ts), which would leak them (REQ-QUAL-005).
      if (value !== '' && value.length < MIN_SECRET_LENGTH) {
        throw invalid(`secrets.${key}`, `must be empty (unset) or at least ${MIN_SECRET_LENGTH} characters`);
      }
    }
    const portNames = new Set(publishedPorts(adapter).map((port) => port.name));
    for (const name of Object.keys(input.ports ?? {})) {
      if (!portNames.has(name)) throw invalid(`ports.${name}`, 'unknown port');
    }
    if (input.memoryLimit !== undefined && !MEMORY_PATTERN.test(input.memoryLimit)) {
      throw invalid('memoryLimit', 'must match ^\\d+[mg]$');
    }
    const ports = toInstancePorts(adapter, { ...(await suggestPorts(portDeps, adapter)), ...input.ports });
    await assertPortsFree(portDeps, ports);

    const now = ctx.clock.now();
    const record: InstanceRecord = {
      id: input.name,
      name: input.name,
      adapterId: adapter.id,
      imageRef: imageRefOf(adapter),
      desired: 'stopped',
      state: 'not-installed',
      flags: [],
      ports,
      settings,
      memoryLimit: input.memoryLimit ?? null,
      installedAt: null,
      buildId: null,
      faultedReason: null,
      faultedAt: null,
      crashCount: 0,
      crashWindowStart: null,
      nextRestartAt: null,
      lastExitAt: null,
      lastExitCode: null,
      runningSince: null,
      lastStartedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await ctx.instances.insert(record);
    for (const secret of adapter.secrets) {
      const given = input.secrets?.[secret.key];
      const value =
        (given === '' ? undefined : given) ??
        (secret.generate ? ctx.generateSecret(secret.generate.length) : undefined);
      if (value === undefined) continue;
      registerSecret(value);
      await ctx.secrets.set(record.id, secret.key, value);
    }
    await ctx.activity.record({
      actor,
      action: 'instance.created',
      instanceId: record.id,
      result: 'ok',
      details: { adapterId: adapter.id, ports: ports.map((port) => `${port.name}:${port.host}/${port.protocol}`) },
    });
    const job = await queueJob(
      ctx,
      record.id,
      'install',
      actor,
      installPlan(ctx, record.id, adapter, { startAfterInstall: input.startAfterInstall === true }),
    );
    const instance = (await ctx.instances.get(record.id)) ?? record;
    return { instance, jobId: job.id };
  }

  async function install(id: string, actor: string): Promise<{ jobId: string }> {
    const instance = await requireInstance(ctx, id);
    await assertNotBusy(ctx, id);
    if (instance.installedAt !== null) throw new AppError('already-installed', 'The instance is already installed');
    const adapter = requireLoadedAdapter(ctx, instance.adapterId);
    await ctx.activity.record({ actor, action: 'instance.install', instanceId: id, result: 'ok' });
    const job = await queueJob(ctx, id, 'install', actor, installPlan(ctx, id, adapter, { startAfterInstall: false }));
    return { jobId: job.id };
  }

  async function start(id: string, actor: string): Promise<InstanceRecord> {
    const instance = await requireInstance(ctx, id);
    await assertNotBusy(ctx, id);
    if (instance.installedAt === null) throw new AppError('not-installed', 'The instance is not installed');
    const updated = await ctx.instances.update(id, {
      desired: 'running',
      faultedReason: null,
      faultedAt: null,
      crashCount: 0,
      crashWindowStart: null,
      nextRestartAt: null,
      // Auto-stop counts from the operator's start, not from a start long ago (REQ-OPS-007).
      lastStartedAt: ctx.clock.now(),
    });
    cancelConvergeTimer(ctx, id);
    await ctx.activity.record({ actor, action: 'instance.start', instanceId: id, result: 'ok' });
    ctx.queues.enqueueConverge(id);
    const fresh = (await refreshInstance(ctx, id)) ?? updated ?? instance;
    await emitInstance(ctx, fresh);
    return fresh;
  }

  async function stop(id: string, actor: string): Promise<InstanceRecord> {
    const instance = await requireInstance(ctx, id);
    await assertNotBusy(ctx, id);
    if (instance.installedAt === null) throw new AppError('not-installed', 'The instance is not installed');
    const updated = await ctx.instances.update(id, { desired: 'stopped' });
    await ctx.activity.record({ actor, action: 'instance.stop', instanceId: id, result: 'ok' });
    ctx.queues.enqueueConverge(id);
    const fresh = (await refreshInstance(ctx, id)) ?? updated ?? instance;
    await emitInstance(ctx, fresh);
    return fresh;
  }

  async function restart(id: string, actor: string): Promise<{ jobId: string }> {
    await requireInstance(ctx, id);
    await assertNotBusy(ctx, id);
    const instance = (await refreshInstance(ctx, id)) ?? (await requireInstance(ctx, id));
    if (instance.state !== 'running' && instance.state !== 'starting') {
      throw new AppError('not-running', 'The instance is not running');
    }
    const adapter = requireLoadedAdapter(ctx, instance.adapterId);
    await ctx.instances.update(id, { desired: 'running' });
    await ctx.activity.record({ actor, action: 'instance.restart', instanceId: id, result: 'ok' });
    const job = await queueJob(ctx, id, 'restart', actor, restartPlan(ctx, id, adapter));
    return { jobId: job.id };
  }

  async function updateImage(id: string, actor: string): Promise<{ jobId: string }> {
    const instance = await requireInstance(ctx, id);
    await assertNotBusy(ctx, id);
    if (instance.installedAt === null) throw new AppError('not-installed', 'The instance is not installed');
    const adapter = requireLoadedAdapter(ctx, instance.adapterId);
    const newImage = imageRefOf(adapter);
    if (imageUpdateStatus(instance.imageRef, newImage) !== 'available') {
      throw new AppError('no-image-update', 'The adapter pins no newer image than the instance runs', {
        image: instance.imageRef,
        adapterImage: newImage,
      });
    }
    await ctx.activity.record({
      actor,
      action: 'instance.update-image',
      instanceId: id,
      result: 'ok',
      details: { from: instance.imageRef, to: newImage },
    });
    const job = await queueJob(ctx, id, 'update-image', actor, updateImagePlan(ctx, id, adapter, newImage));
    return { jobId: job.id };
  }

  async function update(id: string, input: UpdateInput, actor: string): Promise<InstanceRecord> {
    const instance = await requireInstance(ctx, id);
    await assertNotBusy(ctx, id);
    const adapter = requireLoadedAdapter(ctx, instance.adapterId);
    const patch: InstancePatch = {};
    const changed: string[] = [];
    if (input.settings !== undefined) {
      patch.settings = validateSettings(adapter, { ...instance.settings, ...input.settings });
      changed.push('settings');
    }
    if (input.memoryLimit !== undefined) {
      if (input.memoryLimit !== null && !MEMORY_PATTERN.test(input.memoryLimit)) {
        throw invalid('memoryLimit', 'must match ^\\d+[mg]$');
      }
      patch.memoryLimit = input.memoryLimit;
      changed.push('memoryLimit');
    }
    if (input.ports !== undefined) {
      const names = new Set(instance.ports.map((port) => port.name));
      for (const name of Object.keys(input.ports)) {
        if (!names.has(name)) throw invalid(`ports.${name}`, 'unknown port');
      }
      const ports = toInstancePorts(adapter, Object.fromEntries(instance.ports.map((p) => [p.name, p.host])));
      const next = ports.map((port) => ({ ...port, host: input.ports?.[port.name] ?? port.host }));
      await assertPortsFree(portDeps, next, { instanceId: id, previous: instance.ports });
      patch.ports = next;
      changed.push('ports');
    }
    const updated = (await ctx.instances.update(id, patch)) ?? instance;
    await ctx.activity.record({
      actor,
      action: 'instance.updated',
      instanceId: id,
      result: 'ok',
      details: { changed },
    });
    await emitInstance(ctx, updated);
    return updated;
  }

  async function remove(id: string, input: DeleteInput, actor: string): Promise<{ jobId: string }> {
    const instance = await requireInstance(ctx, id);
    if (input.purge && input.confirmName !== instance.name) {
      throw new AppError('confirm-name', 'Type the instance name to delete its data');
    }
    const adapter = ctx.adapters.get(instance.adapterId);
    if (input.purge && !adapter) {
      throw new AppError(
        'adapter-missing',
        `adapter ${instance.adapterId} is not loaded; load it or delete without purge`,
      );
    }
    const unfinished = await ctx.jobs.list({ instanceId: id, state: ['queued', 'running'] });
    const deleting = unfinished.find((job) => job.kind === 'delete');
    if (deleting) throw new AppError('busy', 'The instance is already being deleted', { jobId: deleting.id });

    // Cancel queued work, abort what runs, and make sure nothing starts it again.
    await ctx.instances.update(id, { desired: 'stopped' });
    cancelConvergeTimer(ctx, id);
    for (const dropped of ctx.queues.cancelQueued(id)) await ctx.runner.cancel(dropped.jobId);
    for (const job of unfinished) await ctx.runner.cancel(job.id);

    await ctx.activity.record({
      actor,
      action: 'instance.deleted',
      instanceId: id,
      result: 'ok',
      details: { purge: input.purge },
    });
    const job = await queueJob(ctx, id, 'delete', actor, deletePlan(ctx, id, adapter, input.purge, instance.adapterId));
    return { jobId: job.id };
  }

  async function cancelJob(id: string): Promise<JobRecord> {
    const job = await ctx.jobs.get(id);
    if (!job) throw new AppError('not-found', `No job "${id}"`);
    const cancellable =
      job.state === 'queued' ||
      (job.state === 'running' &&
        (job.kind === 'install' ||
          (job.kind === 'update-image' && job.step !== null && CANCELLABLE_STEPS.includes(job.step)) ||
          (job.kind === 'restart' && job.step === 'announce')));
    if (!cancellable) {
      throw new AppError('not-cancellable', `Job "${id}" cannot be cancelled`, { state: job.state, kind: job.kind });
    }
    const result = await ctx.runner.cancel(id);
    if (result === 'noop') {
      if (job.state === 'queued') {
        const cancelled = await ctx.jobs.update(id, { state: 'cancelled', finishedAt: ctx.clock.now() });
        if (cancelled) {
          ctx.events.emit({ type: 'job.updated', data: toJobSummary(cancelled) });
          return cancelled;
        }
      }
      throw new AppError('not-cancellable', `Job "${id}" cannot be cancelled`);
    }
    const updated = await ctx.jobs.get(id);
    if (!updated) throw new AppError('not-found', `No job "${id}"`);
    return updated;
  }

  async function revealSecret(id: string, key: string, actor: string): Promise<string> {
    await requireInstance(ctx, id);
    const value = await ctx.secrets.get(id, key);
    if (value === undefined) throw new AppError('not-found', `No secret "${key}" on instance "${id}"`);
    registerSecret(value);
    await ctx.activity.record({
      actor,
      action: 'secret.revealed',
      instanceId: id,
      result: 'ok',
      details: { key },
    });
    return value;
  }

  return { create, install, start, stop, restart, updateImage, update, delete: remove, cancelJob, revealSecret };
}

export type Commands = ReturnType<typeof createCommands>;
