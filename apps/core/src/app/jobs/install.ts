import type { AdapterManifest } from '@gamewarden/contracts';

import { isRetryable, runtimeCall, type AppContext, type JobPlan } from '../context.ts';
import { AppError } from '../errors.ts';
import { downloadLock } from '../locks.ts';
import { isPinnedImage } from '../spec.ts';
import { abortable } from '../wait-healthy.ts';
import { containerStep, startStep, waitHealthyStep } from './start.ts';
import { stopStep } from './stop.ts';
import type { JobStep, StepContext } from './types.ts';

export const INSTALL_RETRIES = 3;
export const INSTALL_BACKOFF_SEC = [15, 60, 120];
export const INSTALL_TIMEOUT_SEC = 60 * 60;
const LOG_TAIL_LINES = 50;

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
 * pull → container → start → wait-healthy → build-id → stop → mark-installed (lifecycle §7). Holds the host-wide
 * download lock from the pull step to the end of the job. The runtime creates the volumes with the container.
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

  const buildId: JobStep = {
    name: 'build-id',
    run: async (step) => {
      const argv = adapter.commands?.updateCheck;
      if (!argv) return;
      const result = await runtimeCall(
        step.signal,
        ctx.runtime.exec(instanceId, argv, { timeoutSec: 60, signal: step.signal }),
      );
      if (result.exitCode !== 0) {
        step.log(`update check exited with code ${result.exitCode}; the build id stays unknown`);
        return;
      }
      const id = result.stdout.trim().split('\n')[0]?.trim() ?? '';
      if (id !== '') await ctx.instances.update(instanceId, { buildId: id });
      step.log(id === '' ? 'update check printed no build id' : `build id ${id}`);
    },
  };

  const markInstalled: JobStep = {
    name: 'mark-installed',
    run: async (step) => {
      await ctx.instances.update(instanceId, {
        installedAt: ctx.clock.now(),
        ...(opts.startAfterInstall ? { desired: 'running' as const } : {}),
      });
      step.log('installed');
    },
  };

  const guardedSteps: JobStep[] = [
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
      isRetryable,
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
