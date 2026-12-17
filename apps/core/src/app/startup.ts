import { registerStoredSecrets, type AppContext } from './context.ts';
import type { Reconciler } from './reconciler.ts';

/**
 * Core start, after migrations (lifecycle §7 and §8): unfinished jobs become `core-restarted`, stored secrets go to
 * the redaction registry, then the reconciler converges every instance. Containers are never touched here.
 */
export async function runStartup(deps: { ctx: AppContext; reconciler: Reconciler }): Promise<void> {
  const { ctx, reconciler } = deps;
  await ctx.runner.markInterrupted();
  await registerStoredSecrets(ctx);
  reconciler.start();
}
