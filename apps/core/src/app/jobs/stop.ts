import type { AdapterManifest } from '@gamewarden/contracts';

import { runtimeCall, type AppContext, type JobPlan } from '../context.ts';
import type { JobStep } from './types.ts';

/** Acknowledges an exit Core caused itself, so the converge plan never counts it as a crash (lifecycle §4). */
export async function acknowledgeExit(
  ctx: AppContext,
  instanceId: string,
  result: { exitCode: number | null; finishedAt: Date | null },
  log: (line: string) => void,
): Promise<void> {
  if (result.finishedAt !== null) {
    await ctx.instances.update(instanceId, { lastExitAt: result.finishedAt, lastExitCode: result.exitCode });
  }
  if (result.exitCode !== null) {
    log(result.exitCode === 0 ? 'exit code 0' : `exit code ${result.exitCode}: the world may not be saved`);
  }
}

async function hasContainer(ctx: AppContext, instanceId: string, signal: AbortSignal): Promise<boolean> {
  const all = await runtimeCall(signal, ctx.runtime.list());
  return all.some((entry) => entry.instanceId === instanceId);
}

/** `stop` with the adapter's timeout, then acknowledge the exit. */
export function stopStep(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobStep {
  return {
    name: 'stop',
    run: async (step) => {
      if (!(await hasContainer(ctx, instanceId, step.signal))) {
        step.log('no container to stop');
        return;
      }
      const timeoutSec = adapter.stop.timeoutSeconds;
      step.log(`stopping (up to ${timeoutSec} s)`);
      const result = await runtimeCall(step.signal, ctx.runtime.stop(instanceId, timeoutSec));
      await acknowledgeExit(ctx, instanceId, result, (line) => step.log(line));
    },
  };
}

/** The `stop` job made by `converge`. */
export function stopPlan(ctx: AppContext, instanceId: string, adapter: AdapterManifest): JobPlan {
  return { steps: [stopStep(ctx, instanceId, adapter)] };
}
