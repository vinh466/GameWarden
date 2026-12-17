// The real Clock, built on Node timers. Only infra may use timers; domain and app use this port.
import type { Clock } from '../app/ports.ts';

export const systemClock: Clock = {
  now: () => new Date(),
  setTimer(at, fn) {
    const delayMs = Math.max(0, at.getTime() - Date.now());
    const timer = setTimeout(fn, delayMs);
    return () => clearTimeout(timer);
  },
};
