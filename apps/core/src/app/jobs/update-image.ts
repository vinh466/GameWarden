import type { AdapterManifest } from '@gamewarden/contracts';

import { loadSecrets, runtimeCall, type AppContext, type JobPlan } from '../context.ts';
import { AppError } from '../errors.ts';
import { downloadLock } from '../locks.ts';
import type { InstanceRecord } from '../ports.ts';
import { buildSpec, isPinnedImage } from '../spec.ts';
import { waitHealthy } from '../wait-healthy.ts';
import { CONTRACT_LABEL, checkImageContract } from './install.ts';
import { acknowledgeExit } from './stop.ts';
import type { JobStep } from './types.ts';

/** The steps in which a cancel is accepted (lifecycle §7); `switch` shows `stop`, `replace`, `start`, `wait-healthy`, `rollback`. */
export const CANCELLABLE_STEPS: readonly string[] = ['pull', 'check-contract', 'wait-healthy'];

async function requireInstance(ctx: AppContext, instanceId: string): Promise<InstanceRecord> {
  const instance = await ctx.instances.get(instanceId);
  if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
  return instance;
}

async function containerRunning(ctx: AppContext, instanceId: string, signal: AbortSignal): Promise<boolean | null> {
  const found = (await runtimeCall(signal, ctx.runtime.list())).find((entry) => entry.instanceId === instanceId);
  if (!found) return null;
  return found.info.status === 'running' || found.info.status === 'restarting';
}

/** Stops the container when there is one (also acknowledging an exit it made itself), so no crash is counted. */
async function stopAndAcknowledge(
  ctx: AppContext,
  instanceId: string,
  adapter: AdapterManifest,
  signal: AbortSignal,
  log: (line: string) => void,
): Promise<void> {
  if ((await containerRunning(ctx, instanceId, signal)) === null) return;
  log(`stopping (up to ${adapter.stop.timeoutSeconds} s)`);
  const result = await runtimeCall(signal, ctx.runtime.stop(instanceId, adapter.stop.timeoutSeconds));
  await acknowledgeExit(ctx, instanceId, result, log);
}

/**
 * Puts the previous image back: stop, make sure the image is there (a prune may have removed it), `ensure`, and start
 * when the server ran before. Runs on its own signal, so a cancel of the job never cuts it short. A failure faults the
 * instance with `rollback-failed`.
 */
async function rollback(
  ctx: AppContext,
  instanceId: string,
  adapter: AdapterManifest,
  previous: string,
  wasRunning: boolean,
  log: (line: string) => void,
): Promise<void> {
  const own = new AbortController().signal;
  try {
    log(`rolling back to ${previous}`);
    await stopAndAcknowledge(ctx, instanceId, adapter, own, log);
    if ((await runtimeCall(own, ctx.runtime.imageLabels(previous))) === null) {
      log(`image ${previous} is missing, pulling it`);
      await runtimeCall(
        own,
        ctx.runtime.pull(previous, () => undefined, own),
      );
    }
    const instance = await requireInstance(ctx, instanceId);
    const spec = buildSpec(instance, adapter, await loadSecrets(ctx, instanceId), ctx.settings);
    await runtimeCall(own, ctx.runtime.ensure(instanceId, spec));
    if (wasRunning) {
      await runtimeCall(own, ctx.runtime.start(instanceId));
      await ctx.instances.update(instanceId, { lastStartedAt: ctx.clock.now() });
      await waitHealthy(ctx, instanceId, { timeoutSec: adapter.readiness.timeoutSeconds, signal: own });
    }
    log('rollback done');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await ctx.instances.update(instanceId, { faultedReason: 'rollback-failed', faultedAt: ctx.clock.now() });
    await ctx.activity.record({
      actor: 'system',
      action: 'instance.faulted',
      instanceId,
      result: 'failed',
      details: { reason: 'rollback-failed', message },
    });
    throw new AppError('rollback-failed', `Rolling back to ${previous} failed: ${message}`);
  }
}

/**
 * `stop` → `replace` → `start` → `wait-healthy` and the rollback are one step (lifecycle §7). The new image reaches
 * `ensure` as a spec override and `imageRef` is written only once it is healthy, so a Core restart in the middle
 * recreates the container on the old image at the next start. Only the wait honours the job's signal; everything
 * else runs on a signal nobody aborts.
 */
function switchStep(ctx: AppContext, instanceId: string, adapter: AdapterManifest, newImage: string): JobStep {
  return {
    name: 'switch',
    run: async (step) => {
      const instance = await requireInstance(ctx, instanceId);
      const previous = instance.imageRef;
      const solo = new AbortController().signal;
      const wasRunning = (await containerRunning(ctx, instanceId, solo)) === true;
      try {
        await step.setStep('stop');
        if (wasRunning) await stopAndAcknowledge(ctx, instanceId, adapter, solo, (line) => step.log(line));
        await step.setStep('replace');
        const spec = buildSpec(instance, adapter, await loadSecrets(ctx, instanceId), ctx.settings, {
          image: newImage,
        });
        await runtimeCall(solo, ctx.runtime.ensure(instanceId, spec));
        step.log(`container replaced with ${newImage}`);
        if (wasRunning) {
          await step.setStep('start');
          await runtimeCall(solo, ctx.runtime.start(instanceId));
          await ctx.instances.update(instanceId, { lastStartedAt: ctx.clock.now() });
          step.log('container started');
          await step.setStep('wait-healthy');
          step.log(`waiting until healthy (up to ${adapter.readiness.timeoutSeconds} s)`);
          await waitHealthy(ctx, instanceId, { timeoutSec: adapter.readiness.timeoutSeconds, signal: step.signal });
          step.log('healthy');
        } else {
          step.log('the server was stopped: not started');
        }
      } catch (error) {
        const cancelled = step.signal.aborted;
        const cause = error instanceof Error ? error.message : String(error);
        step.log(cancelled ? 'cancelled: rolling back' : `failed: ${cause}`);
        // `rollback` is not cancellable (lifecycle §7): a cancel can no longer hide the rollback's outcome.
        await step.setStep('rollback');
        await rollback(ctx, instanceId, adapter, previous, wasRunning, (line) => step.log(line));
        if (cancelled) throw error;
        throw new AppError('rolled-back', `Rolled back to ${previous}: ${cause}`, { previous, image: newImage });
      }
      await ctx.instances.update(instanceId, { imageRef: newImage });
      step.log(`image is now ${newImage}`);
    },
  };
}

/**
 * pull → check-contract → switch (stop → replace → start → wait-healthy, rollback on failure). Holds the host-wide
 * download lock from the pull to the end of the job (lifecycle §7).
 */
export function updateImagePlan(
  ctx: AppContext,
  instanceId: string,
  adapter: AdapterManifest,
  newImage: string,
): JobPlan {
  let release: (() => void) | undefined;

  const pull: JobStep = {
    name: 'pull',
    run: async (step) => {
      step.log('waiting for the download slot');
      release = await downloadLock.acquire(step.signal);
      const present = (await runtimeCall(step.signal, ctx.runtime.imageLabels(newImage))) !== null;
      if (present && isPinnedImage(newImage)) {
        step.log(`image ${newImage} is already present, pull skipped`);
        return;
      }
      step.log(`pulling ${newImage}`);
      await runtimeCall(
        step.signal,
        ctx.runtime.pull(newImage, (pct) => step.progress(pct), step.signal),
      );
    },
  };

  const checkContract: JobStep = {
    name: 'check-contract',
    run: async (step) => {
      const labels = await runtimeCall(step.signal, ctx.runtime.imageLabels(newImage));
      checkImageContract(newImage, labels);
      step.log(`image contract ${labels?.[CONTRACT_LABEL] ?? '1 (no label)'} accepted`);
    },
  };

  return {
    steps: [pull, checkContract, switchStep(ctx, instanceId, adapter, newImage)],
    done: () => {
      release?.();
      release = undefined;
      // Whatever the outcome, converge looks at the container again (a rolled-back server is already running).
      ctx.queues.enqueueConverge(instanceId);
      return Promise.resolve();
    },
  };
}
