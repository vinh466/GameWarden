import type { AdapterManifest } from '@gamewarden/contracts';

import { announceStep } from '../announce.ts';
import { isRetryable, tracked, type AppContext, type JobPlan } from '../context.ts';
import { buildIdStep } from './install.ts';
import { containerStep, startStep, waitHealthyStep } from './start.ts';
import { stopStep } from './stop.ts';
import type { JobStep } from './types.ts';

export interface RestartOptions {
  /** `true` for scheduled and update-check restarts: count down when players are online. Manual restarts never announce. */
  announce?: boolean;
  /** Overrides the adapter readiness timeout (an update-check restart waits up to the install timeout). */
  healthTimeoutSec?: number;
  /** Ends with install's `build-id` step (a restart queued by an update check). */
  buildId?: boolean;
  /** The available build id that triggered this restart; stored only once the job reaches its `stop` step. */
  availableBuildId?: string;
}

/**
 * announce (only announced restarts on adapters with players and announce commands) → stop → acknowledge → start →
 * wait-healthy → optional build-id. A failed restart is handled as a failed start: converge looks at the container
 * (lifecycle §7).
 */
export function restartPlan(
  ctx: AppContext,
  instanceId: string,
  adapter: AdapterManifest,
  opts: RestartOptions = {},
): JobPlan {
  const steps: JobStep[] = [];
  if (opts.announce === true && adapter.commands?.players !== undefined && adapter.commands?.announce !== undefined) {
    steps.push(tracked(ctx, instanceId, announceStep(ctx, instanceId, adapter)));
  }
  const rawStop = stopStep(ctx, instanceId, adapter);
  const availableBuildId = opts.availableBuildId;
  const stop: JobStep =
    availableBuildId === undefined
      ? rawStop
      : {
          name: 'stop',
          run: async (step) => {
            await ctx.instances.update(instanceId, { availableBuildId });
            await rawStop.run(step);
          },
        };
  steps.push(tracked(ctx, instanceId, stop));
  const timeoutSec = opts.healthTimeoutSec ?? adapter.readiness.timeoutSeconds;
  steps.push(
    tracked(ctx, instanceId, containerStep(ctx, instanceId)),
    tracked(ctx, instanceId, startStep(ctx, instanceId)),
    tracked(ctx, instanceId, waitHealthyStep(ctx, instanceId, timeoutSec)),
  );
  if (opts.buildId === true) steps.push(tracked(ctx, instanceId, buildIdStep(ctx, instanceId, adapter)));
  return {
    steps,
    opts: { isRetryable },
    done: (job) => {
      if (job.state === 'failed') ctx.queues.enqueueConverge(instanceId);
      return Promise.resolve();
    },
  };
}
