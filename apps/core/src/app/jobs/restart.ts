import type { AdapterManifest } from '@gamewarden/contracts';

import { isRetryable, tracked, type AppContext, type JobPlan } from '../context.ts';
import { startSteps } from './start.ts';
import { stopStep } from './stop.ts';

/** stop → acknowledge → start → wait-healthy. */
export function restartPlan(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobPlan {
  return {
    steps: [tracked(ctx, instanceId, stopStep(ctx, instanceId, adapter)), ...startSteps(ctx, instanceId, adapter)],
    opts: { isRetryable },
    // A failed restart is handled as a failed start: converge looks at what the container did (lifecycle §7).
    done: (job) => {
      if (job.state === 'failed') ctx.queues.enqueueConverge(instanceId);
      return Promise.resolve();
    },
  };
}
