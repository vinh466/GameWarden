import type { AdapterManifest } from '@gamewarden/contracts';

import { isRetryable, runtimeCall, type AppContext, type JobPlan } from '../context.ts';
import { AppError } from '../errors.ts';
import { downloadLock } from '../locks.ts';
import { ensureDefaultSchedules } from '../scheduler.ts';
import { isPinnedImage } from '../spec.ts';
import { abortable } from '../wait-healthy.ts';
import { containerStep, startStep, waitHealthyStep } from './start.ts';
import { stopStep } from './stop.ts';
import type { JobStep, StepContext } from './types.ts';

export const INSTALL_RETRIES = 3;
export const INSTALL_BACKOFF_SEC = [15, 60, 120];
export const INSTALL_TIMEOUT_SEC = 60 * 60;
export const UPDATE_CHECK_TIMEOUT_SEC = 180;
const LOG_TAIL_LINES = 50;
export const CONTRACT_LABEL = 'io.github.vinh466.gamewarden.contract';
const CONTRACT_MAJOR = 1;

/** Refuses an image without a contract label, or whose major contract version is not 1. */
export function checkImageContract(image: string, labels: Record<string, string> | null): void {
  const value = labels?.[CONTRACT_LABEL];
  if (value === undefined) {
    throw new AppError(
      'image-contract',
      `Image ${image} is missing contract label ${CONTRACT_LABEL}; this Core requires major version ${CONTRACT_MAJOR}`,
    );
  }
  const match = /^(\d+)(?:\.\d+)*$/.exec(value.trim());
  if (match && Number(match[1]) === CONTRACT_MAJOR) return;
  throw new AppError(
    'image-contract',
    `Image ${image} has contract label ${CONTRACT_LABEL}="${value}"; this Core supports major version ${CONTRACT_MAJOR}`,
  );
}

function buildIdField(stdout: string, field: 'installed' | 'available'): string | null {
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed !== 'object' || parsed === null) continue;
      const value = (parsed as Record<string, unknown>)[field];
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
    } catch {
      // not the JSON line; try the next one
    }
  }
  return null;
}

export function installedBuildId(stdout: string): string | null {
  return buildIdField(stdout, 'installed');
}

export function availableBuildId(stdout: string): string | null {
  return buildIdField(stdout, 'available');
}

/**
 * The install `build-id` step (also the tail of a restart queued by an update check): runs the image's update check,
 * accepts exit 0 and 10, and stores the installed build id; a failure or timeout only warns.
 */
export function buildIdStep(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobStep {
  return {
    name: 'build-id',
    run: async (step) => {
      const argv = adapter.commands?.updateCheck;
      if (!argv) return;
      const warn = (reason: string): void => {
        const message = `update check failed: ${reason}; the build id stays unchanged`;
        step.log(`WARNING: ${message}`);
        ctx.logger?.warn({ instanceId, error: reason }, message);
      };
      let result;
      try {
        result = await runtimeCall(
          step.signal,
          ctx.runtime.exec(instanceId, argv, { timeoutSec: UPDATE_CHECK_TIMEOUT_SEC, signal: step.signal }),
        );
      } catch (error) {
        if (step.signal.aborted) throw error;
        warn(error instanceof Error ? error.message : String(error));
        return;
      }
      if (result.exitCode !== 0 && result.exitCode !== 10) {
        const detail = result.stderr.trim().split('\n').at(-1)?.trim() ?? '';
        warn(`update check exited with code ${result.exitCode}${detail === '' ? '' : `: ${detail}`}`);
        return;
      }
      const id = installedBuildId(result.stdout);
      if (id === null) {
        warn('update check printed no installed build id');
        return;
      }
      await ctx.instances.update(instanceId, { buildId: id });
      step.log(result.exitCode === 10 ? `build id ${id} (an update is available)` : `build id ${id}`);
    },
  };
}

async function containerLogTail(ctx: AppContext, instanceId: string, signal: AbortSignal): Promise<string> {
  const lines: string[] = [];
  try {
    const stream = ctx.runtime.logs(instanceId, { tail: LOG_TAIL_LINES, follow: false, signal });
    await abortable(
      (async () => {
        for await (const line of stream) {
          lines.push(line.text);
          if (lines.length > LOG_TAIL_LINES) lines.shift();
        }
      })(),
      signal,
    );
  } catch {
    // no container, or its logs are gone: the error stands on its own
  }
  return lines.join('\n');
}

/** On the last attempt (or a failure no retry can fix) the error carries the container's last log lines. */
function withLogTail(ctx: AppContext, instanceId: string, step: JobStep): JobStep {
  return {
    name: step.name,
    run: async (stepCtx: StepContext) => {
      try {
        await step.run(stepCtx);
      } catch (error) {
        const final = stepCtx.attempt > INSTALL_RETRIES || !isRetryable(error);
        if (!final || stepCtx.signal.aborted || !(error instanceof Error)) throw error;
        const tail = await containerLogTail(ctx, instanceId, stepCtx.signal);
        if (tail === '') throw error;
        const code = error instanceof AppError ? error.code : 'install-failed';
        throw new AppError(code, `${error.message}\n--- last ${LOG_TAIL_LINES} container log lines ---\n${tail}`);
      }
    },
  };
}

/**
 * pull → check-contract → container → start → wait-healthy → build-id → stop → mark-installed (lifecycle §7). Holds
 * the host-wide download lock from the pull step to the end of the job. The runtime creates the volumes with the
 * container.
 */
export function installPlan(
  ctx: AppContext,
  instanceId: string,
  adapter: AdapterManifest,
  opts: { startAfterInstall: boolean },
): JobPlan {
  let release: (() => void) | undefined;

  const pull: JobStep = {
    name: 'pull',
    run: async (step) => {
      // A retry of this step already holds the slot.
      if (release === undefined) {
        step.log('waiting for the download slot');
        release = await downloadLock.acquire(step.signal);
      }
      const instance = await ctx.instances.get(instanceId);
      if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
      const image = instance.imageRef;
      const present = (await runtimeCall(step.signal, ctx.runtime.imageLabels(image))) !== null;
      if (present && isPinnedImage(image)) {
        step.log(`image ${image} is already present, pull skipped`);
        return;
      }
      step.log(`pulling ${image}`);
      await runtimeCall(
        step.signal,
        ctx.runtime.pull(image, (pct) => step.progress(pct), step.signal),
      );
    },
  };

  const checkContract: JobStep = {
    name: 'check-contract',
    run: async (step) => {
      const instance = await ctx.instances.get(instanceId);
      if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
      const labels = await runtimeCall(step.signal, ctx.runtime.imageLabels(instance.imageRef));
      checkImageContract(instance.imageRef, labels);
      step.log(`image contract ${labels?.[CONTRACT_LABEL] ?? ''} accepted`);
    },
  };

  const buildId = buildIdStep(ctx, instanceId, adapter);

  const markInstalled: JobStep = {
    name: 'mark-installed',
    run: async (step) => {
      const now = ctx.clock.now();
      await ctx.instances.update(instanceId, {
        installedAt: now,
        ...(opts.startAfterInstall ? { desired: 'running' as const } : {}),
      });
      await ensureDefaultSchedules(ctx, instanceId, now);
      await ctx.scheduler?.refresh();
      step.log('installed');
    },
  };

  const guardedSteps: JobStep[] = [
    checkContract,
    containerStep(ctx, instanceId),
    startStep(ctx, instanceId),
    waitHealthyStep(ctx, instanceId, INSTALL_TIMEOUT_SEC),
    buildId,
    stopStep(ctx, instanceId, adapter),
  ].map((step) => withLogTail(ctx, instanceId, step));

  return {
    steps: [pull, ...guardedSteps, markInstalled],
    opts: {
      retries: INSTALL_RETRIES,
      backoffSec: INSTALL_BACKOFF_SEC,
      retryFromStep: 'container',
      isRetryable: (error) => isRetryable(error) && !(error instanceof AppError && error.code === 'image-contract'),
    },
    done: async (job) => {
      release?.();
      release = undefined;
      if (job.state === 'succeeded') {
        if (opts.startAfterInstall) ctx.queues.enqueueConverge(instanceId);
        return;
      }
      // A failed or cancelled install must not leave a game server running.
      await ctx.runtime.kill(instanceId).catch(() => undefined);
    },
  };
}
