// The real Clock, built on Node timers. Only infra may use timers; domain and app use this port.
import type { Clock } from '../app/ports.ts';

/** Node's setTimeout fires at once for delays above 2^31-1 ms; callers re-arm when it wakes. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

export const systemClock: Clock = {
  now: () => new Date(),
  setTimer(at, fn) {
    const delayMs = Math.min(Math.max(0, at.getTime() - Date.now()), MAX_TIMER_DELAY_MS);
    const timer = setTimeout(fn, delayMs);
    return () => clearTimeout(timer);
  },
};
