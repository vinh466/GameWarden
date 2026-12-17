import type { AdapterManifest } from '@gamewarden/contracts';

import { ActivityLog } from './activity.ts';
import { createCommands } from './commands.ts';
import { attachConverge } from './converge.ts';
import { createContext, type AppContext, type AppSettings } from './context.ts';
import { EventBus } from './events.ts';
import { JobRunner } from './jobs/runner.ts';
import type {
  ActivityStore,
  Clock,
  HostPortProbe,
  InstanceStore,
  JobStore,
  Logger,
  NodeRuntime,
  SecretStore,
} from './ports.ts';
import { InstanceQueues } from './queue.ts';
import { createReconciler, type Reconciler } from './reconciler.ts';
import { runStartup } from './startup.ts';

/** Shutdown waits this long for the running queue items (REQ-LC-008: games are never stopped meanwhile). */
export const SHUTDOWN_WAIT_MS = 10_000;

export interface CoreDeps {
  settings: AppSettings;
  adapters: ReadonlyMap<string, AdapterManifest>;
  stores: { instances: InstanceStore; secrets: SecretStore; jobs: JobStore; activity: ActivityStore };
  runtime: NodeRuntime;
  clock: Clock;
  newId: () => string;
  generateSecret: (length: number) => string;
  probe: HostPortProbe;
  /** Read once after migrations; the same value goes to the converge plans and the reconciler. */
  coreStartedAt: Date;
  logger?: Logger;
}

export interface Core {
  commands: ReturnType<typeof createCommands>;
  reconciler: Reconciler;
  /** The only bus and activity log: whoever else needs them (access, HTTP) takes them from here. */
  events: EventBus;
  activity: ActivityLog;
  ctx: AppContext;
  coreStartedAt: Date;
  /** Core start: interrupted jobs, secrets, then the reconciler. */
  start(): Promise<void>;
  /** Shutdown step 1: stops the reconciler and closes the queues, so nothing new starts. Idempotent. */
  beginShutdown(): void;
  /** Shutdown step 2: `beginShutdown()`, then waits up to 10 s for running items. Never stops a game. */
  stop(): Promise<void>;
}

/** Wires stores, runtime, clock, bus, queues, jobs, commands and the reconciler once (overview, Core start). */
export function createCore(deps: CoreDeps): Core {
  const events = new EventBus();
  const activity = new ActivityLog({
    store: deps.stores.activity,
    events,
    clock: deps.clock,
    newId: deps.newId,
  });
  const runner = new JobRunner({
    jobs: deps.stores.jobs,
    activity,
    events,
    clock: deps.clock,
    newId: deps.newId,
    ...(deps.logger ? { logger: deps.logger } : {}),
  });
  const queues = new InstanceQueues(deps.logger);
  const lateReconciler: { current?: Reconciler } = {};
  const ctx = createContext({
    settings: deps.settings,
    adapters: deps.adapters,
    instances: deps.stores.instances,
    secrets: deps.stores.secrets,
    jobs: deps.stores.jobs,
    runtime: deps.runtime,
    runner,
    queues,
    events,
    activity,
    clock: deps.clock,
    newId: deps.newId,
    generateSecret: deps.generateSecret,
    probe: deps.probe,
    coreStartedAt: deps.coreStartedAt,
    ...(deps.logger ? { logger: deps.logger } : {}),
    onPlan: (instanceId, action, at) => lateReconciler.current?.recordPlan(instanceId, action, at),
  });
  attachConverge(ctx);
  const created = createReconciler(ctx);
  lateReconciler.current = created;

  return {
    commands: createCommands(ctx),
    reconciler: created,
    events,
    activity,
    ctx,
    coreStartedAt: deps.coreStartedAt,
    start: () => runStartup({ ctx, reconciler: created }),
    beginShutdown() {
      created.stop();
      queues.close();
    },
    async stop() {
      created.stop();
      queues.close();
      let cancelWait: () => void = () => undefined;
      const timeout = new Promise<void>((resolve) => {
        cancelWait = deps.clock.setTimer(new Date(deps.clock.now().getTime() + SHUTDOWN_WAIT_MS), resolve);
      });
      await Promise.race([queues.idle(), timeout]);
      cancelWait();
    },
  };
}
