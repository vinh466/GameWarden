import type { AdapterManifest } from '@gamewarden/contracts';

import { ActivityLog } from './activity.ts';
import { cancelJob as cancelJobNow } from './cancel.ts';
import { createCommands } from './commands.ts';
import { attachConverge } from './converge.ts';
import { createConsole, type ConsoleService } from './console.ts';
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
  ScheduleStore,
  SecretStore,
} from './ports.ts';
import { InstanceQueues } from './queue.ts';
import { createReconciler, type Reconciler } from './reconciler.ts';
import { createScheduler, type Scheduler } from './scheduler.ts';
import { runStartup } from './startup.ts';

/** Shutdown waits this long for the running queue items (REQ-LC-008: games are never stopped meanwhile). */
export const SHUTDOWN_WAIT_MS = 10_000;

export interface CoreDeps {
  settings: AppSettings;
  adapters: ReadonlyMap<string, AdapterManifest>;
  stores: {
    instances: InstanceStore;
    secrets: SecretStore;
    jobs: JobStore;
    activity: ActivityStore;
    schedules: ScheduleStore;
  };
  runtime: NodeRuntime;
  clock: Clock;
  newId: () => string;
  generateSecret: (length: number) => string;
  probe: HostPortProbe;
  /** Read once after migrations; the same value goes to the converge plans and the reconciler. */
  coreStartedAt: Date;
  logger?: Logger;
  /** Lines kept per instance for the console (default 1000); tests lower it to exercise the gap read. */
  consoleRingSize?: number;
  /** Tests only: shorten the restart announcement window (default 10 minutes). */
  announceWindowMs?: number;
}

export interface Core {
  commands: ReturnType<typeof createCommands>;
  reconciler: Reconciler;
  scheduler: Scheduler;
  /** The only bus and activity log: whoever else needs them (access, HTTP) takes them from here. */
  events: EventBus;
  activity: ActivityLog;
  /** Live console: followers, ring buffers, resumable subscriptions and stdin. */
  console: ConsoleService;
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
  const events = new EventBus(deps.logger);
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
    schedules: deps.stores.schedules,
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
    ...(deps.announceWindowMs === undefined ? {} : { announceWindowMs: deps.announceWindowMs }),
    onPlan: (instanceId, action, at) => lateReconciler.current?.recordPlan(instanceId, action, at),
  });
  attachConverge(ctx);
  const commands = createCommands(ctx);
  const created = createReconciler(ctx, { stopInstance: (instanceId) => commands.stop(instanceId, 'system') });
  lateReconciler.current = created;
  const scheduler = createScheduler(ctx);
  ctx.scheduler = scheduler;
  const consoleService = createConsole(
    ctx,
    deps.consoleRingSize === undefined ? {} : { ringSize: deps.consoleRingSize },
  );
  const baseCommands = createCommands(ctx);
  const commands = { ...baseCommands, cancelJob: (id: string) => cancelJobNow(ctx, id) };

  return {
    commands,
    reconciler: created,
    scheduler,
    events,
    activity,
    console: consoleService,
    ctx,
    coreStartedAt: deps.coreStartedAt,
    async start() {
      await runStartup({ ctx, reconciler: created });
      await scheduler.start();
      await consoleService.start();
    },
    beginShutdown() {
      created.stop();
      scheduler.stop();
      queues.close();
      consoleService.close();
    },
    async stop() {
      created.stop();
      scheduler.stop();
      queues.close();
      consoleService.close();
      let cancelWait: () => void = () => undefined;
      const timeout = new Promise<void>((resolve) => {
        cancelWait = deps.clock.setTimer(new Date(deps.clock.now().getTime() + SHUTDOWN_WAIT_MS), resolve);
      });
      await Promise.race([queues.idle(), timeout]);
      cancelWait();
    },
  };
}
