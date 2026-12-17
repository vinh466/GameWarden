import type { AdapterManifest } from '@gamewarden/contracts';

import { runtimeCall, type AppContext, type JobPlan } from '../context.ts';
import type { JobStep } from './types.ts';
import { acknowledgeExit } from './stop.ts';

function stopOrKillStep(ctx: AppContext, instanceId: string, adapter: AdapterManifest | undefined): JobStep {
  return {
    name: 'stop',
    run: async (step) => {
      const found = (await runtimeCall(step.signal, ctx.runtime.list())).find((e) => e.instanceId === instanceId);
      if (!found || (found.info.status !== 'running' && found.info.status !== 'restarting')) return;
      try {
        const result = await runtimeCall(step.signal, ctx.runtime.stop(instanceId, adapter?.stop.timeoutSeconds ?? 10));
        await acknowledgeExit(ctx, instanceId, result, (line) => step.log(line));
      } catch (error) {
        if (step.signal.aborted) throw error;
        step.log('stop failed, killing the container');
        await runtimeCall(step.signal, ctx.runtime.kill(instanceId));
      }
    },
  };
}

/** stop (or kill) → remove-container → remove-volumes (purge only) → delete the row. */
export function deletePlan(
  ctx: AppContext,
  instanceId: string,
  adapter: AdapterManifest | undefined,
  purge: boolean,
  adapterId: string,
): JobPlan {
  const steps: JobStep[] = [
    stopOrKillStep(ctx, instanceId, adapter),
    {
      name: 'remove-container',
      run: async (step) => {
        await runtimeCall(step.signal, ctx.runtime.remove(instanceId, { volumes: false, volumeNames: [] }));
        step.log('container removed');
      },
    },
  ];
  if (purge) {
    steps.push({
      name: 'remove-volumes',
      run: async (step) => {
        if (!adapter) throw new Error(`adapter ${adapterId} is not loaded; volumes were not purged`);
        const volumeNames = adapter.volumes.map((volume) => volume.name);
        await runtimeCall(step.signal, ctx.runtime.remove(instanceId, { volumes: true, volumeNames }));
        step.log(`volumes removed: ${volumeNames.join(', ')}`);
      },
    });
  }
  steps.push({
    name: 'delete-row',
    run: async (step) => {
      await ctx.instances.delete(instanceId);
      ctx.events.emit({ type: 'instance.removed', data: { id: instanceId } });
      step.log(purge ? 'instance deleted, volumes purged' : 'instance deleted, volumes kept');
    },
  });
  return { steps, opts: { isRetryable: () => false } };
}
