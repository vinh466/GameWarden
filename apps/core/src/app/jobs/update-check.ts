import type { AdapterManifest } from '@gamewarden/contracts';

import { runtimeCall, queueJob, type AppContext, type JobPlan } from '../context.ts';
import { AppError } from '../errors.ts';
import type { JobRecord } from '../ports.ts';
import { INSTALL_TIMEOUT_SEC, UPDATE_CHECK_TIMEOUT_SEC, availableBuildId, installedBuildId } from './install.ts';
import { restartPlan } from './restart.ts';

function stderrDetail(stderr: string, fallback: string): string {
  const text = stderr.trim();
  return text === '' ? fallback : text;
}

/** Runs the image's update check; on a newer build it stores the available id and queues an announced restart. */
export function updateCheckPlan(ctx: AppContext, instanceId: string, adapter: AdapterManifest, actor: string): JobPlan {
  const check = {
    name: 'check',
    run: async (step: { log(line: string): void; signal: AbortSignal }): Promise<void> => {
      const argv = adapter.commands?.updateCheck;
      if (!argv) throw new AppError('invalid', 'This game has no update check command');
      let result;
      try {
        result = await runtimeCall(
          step.signal,
          ctx.runtime.exec(instanceId, argv, { timeoutSec: UPDATE_CHECK_TIMEOUT_SEC, signal: step.signal }),
        );
      } catch (error) {
        if (step.signal.aborted) throw error;
        throw new AppError('update-check-failed', error instanceof Error ? error.message : String(error));
      }

      if (result.exitCode === 0) {
        const installed = installedBuildId(result.stdout);
        if (installed === null) {
          throw new AppError(
            'update-check-failed',
            stderrDetail(result.stderr, 'update check printed no installed build id'),
          );
        }
        await ctx.instances.update(instanceId, { buildId: installed });
        step.log(`build id ${installed}`);
        return;
      }

      if (result.exitCode === 10) {
        const installed = installedBuildId(result.stdout);
        const available = availableBuildId(result.stdout);
        if (installed === null || available === null) {
          throw new AppError(
            'update-check-failed',
            stderrDetail(result.stderr, 'update check printed no installed and available build ids'),
          );
        }
        const instance = await ctx.instances.get(instanceId);
        if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
        if (instance.availableBuildId === available) {
          step.log(`build ${available} was already tried; not restarting again`);
          await ctx.activity.record({
            actor,
            action: 'instance.update-failed',
            instanceId,
            result: 'failed',
            details: { installedBuildId: installed, availableBuildId: available },
          });
          return;
        }
        const existingRestarts = await ctx.jobs.list({
          instanceId,
          kind: 'restart',
          state: ['queued', 'running'],
        });
        if (existingRestarts.length > 0) {
          step.log(`a restart is already ${existingRestarts[0]?.state}; not queueing another`);
          return;
        }
        await ctx.activity.record({
          actor,
          action: 'instance.update-available',
          instanceId,
          result: 'ok',
          details: { installedBuildId: installed, availableBuildId: available },
        });
        // The restart sits behind this job in the same serial queue; queueing it and ending here avoids a deadlock.
        // `available_build_id` is stored when that restart reaches its stop step, so a cancel or Core restart during
        // the countdown does not block the build forever.
        await queueJob(
          ctx,
          instanceId,
          'restart',
          actor,
          restartPlan(ctx, instanceId, adapter, {
            announce: true,
            healthTimeoutSec: INSTALL_TIMEOUT_SEC,
            buildId: true,
            availableBuildId: available,
          }),
        );
        step.log(`update available: ${installed} -> ${available}; restart queued`);
        return;
      }

      const detail = stderrDetail(result.stderr, `update check exited with code ${result.exitCode}`);
      step.log(`update check failed: ${detail}`);
      throw new AppError('update-check-failed', detail);
    },
  };
  return { steps: [check] };
}

/** `POST /instances/{id}/actions/update-check`: validates the instance and queues the job. */
export async function queueUpdateCheck(ctx: AppContext, instanceId: string, actor: string): Promise<JobRecord> {
  const instance = await ctx.instances.get(instanceId);
  if (!instance) throw new AppError('not-found', `No instance "${instanceId}"`);
  if (instance.installedAt === null) throw new AppError('not-installed', 'The instance is not installed');
  const adapter = ctx.adapters.get(instance.adapterId);
  if (!adapter) throw new AppError('adapter-missing', `adapter ${instance.adapterId} is not loaded`);
  if (!adapter.commands?.updateCheck) {
    throw new AppError('invalid', 'This game has no update check command', {
      issues: [{ path: 'action', message: 'no update check command' }],
    });
  }
  return queueJob(ctx, instanceId, 'update-check', actor, updateCheckPlan(ctx, instanceId, adapter, actor));
}
