import type { AdapterManifest } from '@gamewarden/contracts';

import { loadSecrets, requireAdapter, runtimeCall, tracked, type AppContext, type JobPlan } from '../context.ts';
import { AppError } from '../errors.ts';
import { buildSpec } from '../spec.ts';
import { waitHealthy } from '../wait-healthy.ts';
import type { JobStep } from './types.ts';

/** `ensure`: creates the container and its volumes, or recreates it when the spec hash differs. */
export function containerStep(ctx: AppContext, instanceId: string): JobStep {
  return {
    name: 'container',
    run: async (step) => {
      const instance = await ctx.instances.get(instanceId);
      if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
      const adapter = requireAdapter(ctx, instance.adapterId);
      const spec = buildSpec(instance, adapter, await loadSecrets(ctx, instanceId), ctx.settings);
      const { recreated } = await runtimeCall(step.signal, ctx.runtime.ensure(instanceId, spec));
      step.log(recreated ? 'container created' : 'container is up to date');
    },
  };
}

export function startStep(ctx: AppContext, instanceId: string): JobStep {
  return {
    name: 'start',
    run: async (step) => {
      await runtimeCall(step.signal, ctx.runtime.start(instanceId));
      await ctx.instances.update(instanceId, { lastStartedAt: ctx.clock.now() });
      step.log('container started');
    },
  };
}

export function waitHealthyStep(ctx: AppContext, instanceId: string, timeoutSec: number): JobStep {
  return {
    name: 'wait-healthy',
    run: async (step) => {
      step.log(`waiting until healthy (up to ${timeoutSec} s)`);
      await waitHealthy(ctx, instanceId, { timeoutSec, signal: step.signal });
      step.log('healthy');
    },
  };
}

/** container → start → wait-healthy with the adapter's readiness timeout (also the tail of `restart`). */
export function startSteps(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobStep[] {
  return [
    containerStep(ctx, instanceId),
    startStep(ctx, instanceId),
    waitHealthyStep(ctx, instanceId, adapter.readiness.timeoutSeconds),
  ].map((step) => tracked(ctx, instanceId, step));
}

/** The `start` job made by `converge`. */
export function startPlan(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobPlan {
  return { steps: startSteps(ctx, instanceId, adapter) };
}
