import type { ConvergeAction } from '../domain/converge.ts';
import type { AppContext } from './context.ts';

/** Container events that can change a plan; health checks and attaches also send `exec_*`, `attach`, `detach`. */
const TRIGGER_ACTIONS = new Set([
  'create',
  'start',
  'restart',
  'die',
  'kill',
  'stop',
  'oom',
  'destroy',
  'pause',
  'unpause',
]);

const RECONNECT_SECONDS = [1, 2, 5, 10, 30];
const SWEEP_MS = 30_000;
/** A stream that stayed open this long resets the back-off. */
const STABLE_MS = 60_000;

export interface LastPlan {
  action: ConvergeAction;
  at: Date;
}

export interface Reconciler {
  /** Queues a `converge` for every instance, subscribes to Docker events and starts the 30 s sweep. */
  start(): void;
  /** Cancels timers and the event stream. Never stops a game. */
  stop(): void;
  /** Called by the converge executor for every plan (`ctx.onPlan`). */
  recordPlan(instanceId: string, action: ConvergeAction, at: Date): void;
  lastPlan(instanceId: string): LastPlan | undefined;
  /** Queues a `converge` for every instance. */
  reconcileAll(): Promise<void>;
}

const isTrigger = (action: string): boolean => TRIGGER_ACTIONS.has(action) || action.startsWith('health_status');

export function createReconciler(ctx: AppContext): Reconciler {
  const plans = new Map<string, LastPlan>();
  let running = false;
  let abort: AbortController | null = null;
  const cancels = new Set<() => void>();

  function timer(delayMs: number, fn: () => void): () => void {
    const cancel = ctx.clock.setTimer(new Date(ctx.clock.now().getTime() + delayMs), () => {
      cancels.delete(cancel);
      fn();
    });
    cancels.add(cancel);
    return () => {
      cancels.delete(cancel);
      cancel();
    };
  }

  function sleep(delayMs: number): Promise<void> {
    // `stop()` cancels the timer and the promise stays pending; the loop never resumes after that.
    return new Promise((resolve) => {
      timer(delayMs, resolve);
    });
  }

  async function reconcileAll(): Promise<void> {
    try {
      for (const instance of await ctx.instances.list()) {
        if (running) ctx.queues.enqueueConverge(instance.id);
      }
    } catch (error) {
      ctx.logger?.error({ error: String(error) }, 'reconcile: listing instances failed');
    }
  }

  function scheduleSweep(): void {
    timer(SWEEP_MS, () => {
      void reconcileAll();
      scheduleSweep();
    });
  }

  async function watchEvents(): Promise<void> {
    let attempt = 0;
    let reconnected = false;
    while (running) {
      const controller = new AbortController();
      abort = controller;
      const stable = timer(STABLE_MS, () => {
        attempt = 0;
      });
      try {
        const stream = ctx.runtime.events(controller.signal)[Symbol.asyncIterator]();
        let next = stream.next();
        // The full reconcile after a reconnect is queued once the new stream is open (no event can be missed).
        if (reconnected) void reconcileAll();
        for (;;) {
          const result = await next;
          if (result.done) break;
          if (isTrigger(result.value.action)) ctx.queues.enqueueConverge(result.value.instanceId);
          next = stream.next();
        }
      } catch (error) {
        if (running) ctx.logger?.warn({ error: String(error) }, 'Docker event stream failed; reconnecting');
      }
      stable();
      if (!running) return;
      const wait = RECONNECT_SECONDS[Math.min(attempt, RECONNECT_SECONDS.length - 1)] ?? 30;
      attempt += 1;
      await sleep(wait * 1000);
      reconnected = true;
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      void reconcileAll();
      scheduleSweep();
      void watchEvents();
    },
    stop() {
      running = false;
      abort?.abort();
      abort = null;
      for (const cancel of [...cancels]) cancel();
      cancels.clear();
      for (const cancel of ctx.timers.values()) cancel();
      ctx.timers.clear();
    },
    recordPlan(instanceId, action, at) {
      plans.set(instanceId, { action, at });
    },
    lastPlan: (instanceId) => plans.get(instanceId),
    reconcileAll,
  };
}
