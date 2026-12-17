import { AppError } from './errors.ts';
import type { Clock, NodeRuntime } from './ports.ts';

export const POLL_MS = 2000;

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new DOMException('Aborted', 'AbortError');
}

/** Settles with `promise`, or rejects at once when `signal` aborts (the underlying call may finish on its own). */
export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** Waits `ms` on the clock; an abort rejects. */
export function sleep(clock: Clock, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(abortReason(signal));
      return;
    }
    const cancel = clock.setTimer(new Date(clock.now().getTime() + ms), () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
    const onAbort = (): void => {
      cancel();
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export interface WaitHealthyOptions {
  timeoutSec: number;
  signal: AbortSignal;
  pollMs?: number;
}

/**
 * Polls `runtime.list()` until the container runs and is healthy (or has no health check). Fails early when the
 * container exits (with its exit code), and with `readiness-timeout` when `timeoutSec` passes: that is a step failure,
 * never a cancel.
 */
export async function waitHealthy(
  deps: { runtime: NodeRuntime; clock: Clock },
  instanceId: string,
  opts: WaitHealthyOptions,
): Promise<void> {
  const { runtime, clock } = deps;
  const pollMs = opts.pollMs ?? POLL_MS;
  const deadline = clock.now().getTime() + opts.timeoutSec * 1000;
  for (;;) {
    const found = (await abortable(runtime.list(), opts.signal)).find((entry) => entry.instanceId === instanceId);
    if (!found) throw new AppError('container-missing', 'The container does not exist');
    const { status, health, exitCode } = found.info;
    if (status === 'exited' || status === 'dead') {
      throw new AppError('container-exited', `The container exited with code ${exitCode ?? 'unknown'}`, { exitCode });
    }
    if ((status === 'running' || status === 'restarting') && (health === 'none' || health === 'healthy')) return;
    const remaining = deadline - clock.now().getTime();
    if (remaining <= 0) {
      throw new AppError('readiness-timeout', `The container was not healthy after ${opts.timeoutSec} s`);
    }
    await sleep(clock, Math.min(pollMs, remaining), opts.signal);
  }
}
